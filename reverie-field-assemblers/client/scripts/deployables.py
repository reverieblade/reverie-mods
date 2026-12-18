# -*- coding: utf-8 -*-
# Reverie Deployables, the client's half (Python 2.7). The server sends this at login through
# Reverie's login scripts (reverie-core/lib/loginScripts.js), after a preamble that sets
# REVERIE_MOD and REVERIE_DATA (this mod's clientData from defs/layer.js):
#
#   REVERIE_DATA['spaceComponents']  {typeID: typeID it was cloned from}
#
# The client decides what can be launched ("Launch for Self"), opened, scooped and reinforced
# from its space-components data (spacecomponents.common.data), a static table keyed by typeID.
# Our deployables have no row there, so the client offers no launch entry for them. This lends
# each one the components of the CCP type it was cloned from (the Mobile Field Refinery gets the
# Mobile Depot's). The server never reads that table, so only the client needs it.
#
# It runs before character selection, so the work waits in a tasklet until the module has
# loaded. The client's loader is kept on the module (_reverie_orig_by_type) and wrapped, so a
# second login never stacks the wrapper. Errors go to the client log under "reverie.deployables"
# and never reach the player.
import sys
import math
import logging

_log = logging.getLogger('reverie.deployables')

try:
    _DATA = REVERIE_DATA
except NameError:
    _DATA = {}

# Reverie Core joins a mod's scripts into one source, so assemblers.py, which comes after this
# file, shares its globals. Names the two would both define at run time (the state dict, the poll
# interval) are spelt differently here, because a function reads its globals when it runs.
DEPLOYABLES_STATE = getattr(sys, '_reverie_deployables', None)
if DEPLOYABLES_STATE is None:
    DEPLOYABLES_STATE = {}
    sys._reverie_deployables = DEPLOYABLES_STATE

ALIAS = {}
for _key, _value in (_DATA.get('spaceComponents') or {}).items():
    ALIAS[int(_key)] = int(_value)
_warned = set()


def log(message):
    try:
        _log.info(message)
    except Exception:
        pass


def log_once(key, where):
    if key in _warned:
        return
    _warned.add(key)
    try:
        _log.exception('%s failed', where)
    except Exception:
        pass


class AliasedComponents(object):
    """The client's components table, answering for each aliased typeID with the row of the
    type it was cloned from. Anything the table has itself is returned unchanged."""

    def __init__(self, base, alias):
        self._base = base
        self._alias = alias

    def get(self, key, default=None):
        value = self._base.get(key)
        if value is None and key in self._alias:
            value = self._base.get(self._alias[key])
        return default if value is None else value

    def __getitem__(self, key):
        value = self.get(key)
        if value is None:
            raise KeyError(key)
        return value

    def __contains__(self, key):
        return self.get(key) is not None

    def keys(self):
        extra = [key for key in self._alias if key not in self._base and self._base.get(self._alias[key]) is not None]
        return list(self._base.keys()) + extra

    def __iter__(self):
        return iter(self.keys())

    def iterkeys(self):
        return iter(self.keys())

    def items(self):
        return [(key, self[key]) for key in self.keys()]

    def iteritems(self):
        return iter(self.items())

    def values(self):
        return [self[key] for key in self.keys()]

    def itervalues(self):
        return iter(self.values())

    def __len__(self):
        return len(self.keys())


def patch_components():
    import spacecomponents.common.data as data
    original = getattr(data, '_reverie_orig_by_type', None) or data._get_space_components_by_type
    data._reverie_orig_by_type = original
    alias = dict(ALIAS)

    def _get_space_components_by_type():
        return AliasedComponents(original(), alias)

    data._get_space_components_by_type = _get_space_components_by_type
    data.clear_space_component_cache()


def scale_model(space_object):
    """Shrinks a planetary deployable's starbase model to its own ball. The client draws the
    array at starbase size (a Reprocessing Array's model is near 390 m across its bounding
    sphere), so its EveMobile model takes modelScale = ball radius / bounding sphere radius, which
    the client reports unscaled. The layer's modelScale is the fallback. Returns the scale set."""
    typeID = int(getattr(space_object, 'typeID', 0) or 0)
    if not typeID:
        try:
            typeID = int(space_object.GetTypeID() or 0)
        except Exception:
            typeID = 0
    entry = PLANETARY.get(typeID) or INDUSTRY.get(typeID)
    if entry is None:
        return None
    model = getattr(space_object, 'model', None)
    if model is None:
        return None
    scale = None
    try:
        sphere = float(model.boundingSphereRadius or 0)
        radius = float(getattr(space_object, 'radius', 0) or 0)
        if sphere > 0 and radius > 0:
            scale = radius / sphere
    except Exception:
        scale = None
    if scale is None:
        scale = float(entry.get('modelScale') or 1.0)
    model.modelScale = scale
    DEPLOYABLES_STATE.setdefault('scaled', {})[typeID] = round(scale, 4)
    return scale


def patch_model_scale():
    from eve.client.script.environment.spaceObject import DeployableSpaceObject as module
    klass = module.DeployableSpaceObject
    original = getattr(klass, '_reverie_orig_assemble', None) or klass.Assemble
    klass._reverie_orig_assemble = original

    def Assemble(self, *args, **kwargs):
        result = original(self, *args, **kwargs)
        try:
            scale_model(self)
        except Exception:
            log_once('scale', 'planetary model scale')
        return result

    klass.Assemble = Assemble
    # Deployables already in space when this loads are scaled now.
    try:
        ballpark = builtin('sm').GetService('michelle').GetBallpark()
        for ball in (ballpark.balls.values() if ballpark is not None else []):
            if isinstance(ball, klass):
                scale_model(ball)
    except Exception:
        log_once('scale existing', 'planetary model scale of balls in space')


def install():
    if PLANETARY or INDUSTRY:
        def attempt_scale():
            import blue
            for tries in range(90):
                try:
                    patch_model_scale()
                    log('planetary deployable models scaled to their balls')
                    return
                except Exception:
                    if tries in (0, 89):
                        log_once('scale %d' % tries, 'model scale patch (try %d)' % (tries + 1))
                blue.pyos.synchro.SleepWallclock(2000)

        import uthread
        uthread.new(attempt_scale)
    if not ALIAS:
        return
    generation = DEPLOYABLES_STATE.get('generation', 0) + 1
    DEPLOYABLES_STATE['generation'] = generation

    def attempt():
        import blue
        for tries in range(90):
            if DEPLOYABLES_STATE.get('generation') != generation:
                return
            try:
                patch_components()
                log('space components lent to %d deployable types' % len(ALIAS))
                return
            except Exception:
                if tries in (0, 89):
                    log_once('patch %d' % tries, 'space components patch (try %d)' % (tries + 1))
            blue.pyos.synchro.SleepWallclock(2000)

    import uthread
    uthread.new(attempt)


# ------------------------------------------------------------------ the refinery window
#
# "Open Refinery" on a refinery's right-click menu in space opens a window laid out after the
# client's Industry window, as Field Modifications' workbench is: the input in Industry tiles on
# the left, the refining run in the middle with its progress and time left, the output on the
# right, and the fuel and cargo bay below. Items dropped on the window go into the refinery's
# cargo bay through the game's own depot inventory controller. The server is asked through
# ReverieDeployables* calls on dynamicItemService, which answer JSON text.
#
# Test hooks: sys._reverie_deployables['hooks'] has describe(), open(itemID) and press(control),
# which go through the same handlers the buttons use.

import json

REFINERY_TYPES = set()
for _entry in (_DATA.get('deployables') or []):
    try:
        if _entry.get('key') == 'refinery':
            REFINERY_TYPES.add(int(_entry.get('typeID')))
    except Exception:
        pass
if not REFINERY_TYPES:
    # An older layer sent only the components table, and the refinery is its only deployable.
    REFINERY_TYPES = set(ALIAS)

# The planetary deployables: typeID -> {'menuLabel', 'modelScale', 'name', 'facility'}.
PLANETARY = {}
for _entry in (_DATA.get('deployables') or []):
    try:
        if _entry.get('key') == 'planetary':
            PLANETARY[int(_entry.get('typeID'))] = dict(_entry)
    except Exception:
        pass

# The manufacturing deployables: typeID -> {'menuLabel', 'modelScale', 'name', 'role', 'radius'}.
INDUSTRY = {}
for _entry in (_DATA.get('deployables') or []):
    try:
        if _entry.get('key') == 'industry':
            INDUSTRY[int(_entry.get('typeID'))] = dict(_entry)
    except Exception:
        pass
SHIPYARDS = set(typeID for typeID, entry in INDUSTRY.items() if entry.get('role') == 'shipyard')

WINDOW_ID = 'ReverieRefinery'
WINDOW_ICON = 'res:/UI/Texture/WindowIcons/reprocess.png'
PLANETARY_WINDOW_ID = 'ReveriePlanetary'
PLANETARY_WINDOW_ICON = 'res:/UI/Texture/WindowIcons/planets.png'
INDUSTRY_WINDOW_ID = 'ReverieIndustry'
INDUSTRY_WINDOW_ICON = 'res:/UI/Texture/WindowIcons/industry.png'
REFINERY_POLL_SECONDS = 2


def builtin(name):
    import __builtin__
    return getattr(__builtin__, name, None)


def call(name, *args):
    try:
        raw = getattr(builtin('sm').RemoteSvc('dynamicItemService'), 'ReverieDeployables' + name)(*args)
        if isinstance(raw, str):
            raw = raw.decode('utf-8')
        return json.loads(raw)
    except Exception:
        log_once('call ' + name, 'server call %s' % name)
        return {'ok': False, 'message': u'The refinery did not answer.'}


def notify(text):
    def show():
        from eveexceptions import UserError
        raise UserError('CustomNotify', {'notify': text})
    try:
        import uthread
        uthread.new(show)
    except Exception:
        log_once('notify', 'notify')


def run(func, *args):
    import uthread
    uthread.new(func, *args)


def now_seconds():
    import time
    return time.time()


def format_amount(value):
    try:
        return u'{:,}'.format(int(value))
    except Exception:
        return u'%s' % value


def format_volume(value):
    try:
        return u'{:,.1f} m\xb3'.format(float(value))
    except Exception:
        return u'%s m\xb3' % value


def format_time(seconds):
    if seconds is None:
        return u''
    seconds = max(0, int(round(seconds)))
    days, rest = divmod(seconds, 86400)
    hours, rest = divmod(rest, 3600)
    minutes, secs = divmod(rest, 60)
    if days:
        return u'%dd %02d:%02d:%02d' % (days, hours, minutes, secs)
    return u'%02d:%02d:%02d' % (hours, minutes, secs)


def format_percent(fraction):
    try:
        return u'%.1f%%' % (float(fraction) * 100.0)
    except Exception:
        return u''


UI_ERROR = None
try:
    from carbonui import uiconst
    from carbonui.primitives.container import Container
    from carbonui.primitives.fill import Fill
    from carbonui.control.window import Window
    from carbonui.control.button import Button
    from eve.client.script.ui.control import eveLabel
except Exception as _error:
    UI_ERROR = _error
    log('ui unavailable: %r' % (_error,))


def ui_color(read, fallback):
    try:
        value = read()
        value = getattr(value, 'rgba', value)
        return tuple(float(part) for part in value)[:4]
    except Exception:
        return fallback


def _text_color(name):
    from carbonui import TextColor
    return getattr(TextColor, name)


def _theme_color(name):
    from eve.client.script.ui import eveThemeColor
    return getattr(eveThemeColor, name)


COLOR_TEXT = ui_color(lambda: _text_color('NORMAL'), (1.0, 1.0, 1.0, 0.75))
COLOR_BRIGHT = ui_color(lambda: _text_color('HIGHLIGHT'), (1.0, 1.0, 1.0, 0.9))
COLOR_DIM = ui_color(lambda: _text_color('SECONDARY'), (1.0, 1.0, 1.0, 0.5))
COLOR_ACCENT = ui_color(lambda: _theme_color('THEME_ACCENT'), (0.345, 0.655, 0.749, 1.0))
COLOR_DANGER = ui_color(lambda: _text_color('DANGER'), (1.0, 0.271, 0.294, 1.0))
COLOR_WARN = ui_color(lambda: _text_color('WARNING'), (0.953, 0.565, 0.345, 1.0))
COLOR_BAR = (0.2, 0.2, 0.2, 1.0)
COLOR_LINE = (1.0, 1.0, 1.0, 0.10)

TILE = 56
TILE_BG = 'res:/UI/Texture/Classes/Industry/Input/bg.png'
TILE_SHORT = 'res:/UI/Texture/Classes/Industry/Input/bgNotReady.png'
TILE_VALUE = 'res:/UI/Texture/Classes/Industry/Input/valueBg.png'
RING = 'res:/UI/Texture/classes/DynamicItem/bgCircle.png'
RING_GLOW = 'res:/UI/Texture/classes/DynamicItem/bgGlowRing.png'
SLOT_BG = 'res:/UI/Texture/classes/DynamicItem/inputBackground.png'
STAGE_HEIGHT = 300

# Status words the server sends that mean the refinery has stopped for a reason the pilot can fix.
WARN_STATUSES = ('fuel', 'full', 'reinforced')


def label_class(name, fallback='EveLabelMedium'):
    try:
        return getattr(eveLabel, name)
    except Exception:
        return getattr(eveLabel, fallback)


def text(parent, value, cls='EveLabelMedium', color=None, align=None, **kw):
    return label_class(cls)(parent=parent, text=value, align=uiconst.TOPLEFT if align is None else align,
                            color=COLOR_TEXT if color is None else color, state=uiconst.UI_DISABLED, **kw)


def para(parent, value, color=None, **kw):
    return label_class('EveLabelMedium')(parent=parent, text=value, align=uiconst.TOTOP,
                                         color=COLOR_DIM if color is None else color, state=uiconst.UI_NORMAL, **kw)


def caption(parent, value, **kw):
    """A small upper-case caption, as the Industry window labels its parts."""
    try:
        from eve.client.script.ui.shared.industry.views.industryCaptionLabel import IndustryCaptionLabel
        return IndustryCaptionLabel(parent=parent, text=value, state=uiconst.UI_DISABLED, **kw)
    except Exception:
        return label_class('EveLabelSmall')(parent=parent, text=value.upper(), color=COLOR_DIM,
                                            state=uiconst.UI_DISABLED, **kw)


def sprite(parent, texturePath, **kw):
    from carbonui.primitives.sprite import Sprite
    kw.setdefault('state', uiconst.UI_DISABLED)
    return Sprite(parent=parent, texturePath=texturePath, **kw)


def item_icon(parent, typeID, size, **layout):
    try:
        from eve.client.script.ui.control.itemIcon import ItemIcon
        return ItemIcon(parent=parent, typeID=int(typeID), width=size, height=size, state=uiconst.UI_DISABLED, **layout)
    except Exception:
        log_once('icon', 'item icon')
        return None


def rule(parent):
    Fill(parent=Container(parent=parent, align=uiconst.TOTOP, height=1, padTop=6, padBottom=6, state=uiconst.UI_DISABLED),
         align=uiconst.TOALL, color=COLOR_LINE, state=uiconst.UI_DISABLED)


class Bar(object):
    """A thin bar on the Industry window's dark track, filled from the left."""

    def __init__(self, parent, height=6, color=None, **layout):
        self.track = Container(parent=parent, height=height, state=uiconst.UI_DISABLED, **layout)
        layer = Container(parent=self.track, align=uiconst.TOALL, state=uiconst.UI_DISABLED)
        self.fill = Fill(parent=layer, align=uiconst.TOLEFT_PROP, width=0.0,
                         color=COLOR_ACCENT if color is None else color, state=uiconst.UI_DISABLED)
        Fill(parent=self.track, align=uiconst.TOALL, color=COLOR_BAR, state=uiconst.UI_DISABLED)

    def set(self, fraction, color=None):
        fraction = max(0.0, min(1.0, float(fraction or 0.0)))
        if abs(self.fill.width - fraction) > 1e-4:
            self.fill.width = fraction
        if color is not None:
            self.fill.color = color


def type_at(itemID):
    """The typeID of a ball in the ballpark, or 0."""
    try:
        bp = builtin('sm').GetService('michelle').GetBallpark()
        slim = bp.GetInvItem(int(itemID)) if bp is not None else None
        return int(getattr(slim, 'typeID', 0) or 0)
    except Exception:
        return 0


def refinery_at(itemID):
    """The refinery's typeID if this ball is one of ours, else None."""
    typeID = type_at(itemID)
    return typeID if typeID in REFINERY_TYPES else None


def planetary_at(itemID):
    typeID = type_at(itemID)
    return typeID if typeID in PLANETARY else None


def open_industry(itemID):
    if UI_ERROR is not None:
        return False
    window = IndustryWindow.GetIfOpen(windowID=INDUSTRY_WINDOW_ID)
    if window is not None:
        window.ShowRefinery(int(itemID))
        try:
            window.Maximize()
        except Exception:
            pass
    else:
        IndustryWindow.Open(windowID=INDUSTRY_WINDOW_ID, itemID=int(itemID))
    return True


def open_window(itemID):
    if UI_ERROR is not None:
        return False
    window = RefineryWindow.GetIfOpen(windowID=WINDOW_ID)
    if window is not None:
        window.ShowRefinery(int(itemID))
        try:
            window.Maximize()
        except Exception:
            pass
    else:
        RefineryWindow.Open(windowID=WINDOW_ID, itemID=int(itemID))
    return True


def open_planetary(itemID):
    if UI_ERROR is not None:
        return False
    window = PlanetaryWindow.GetIfOpen(windowID=PLANETARY_WINDOW_ID)
    if window is not None:
        window.ShowRefinery(int(itemID))
        try:
            window.Maximize()
        except Exception:
            pass
    else:
        PlanetaryWindow.Open(windowID=PLANETARY_WINDOW_ID, itemID=int(itemID))
    return True


def open_cargo(itemID, typeID):
    import spacecomponents.client.components.cargobay as cargobay
    cargobay.OpenCargoWindow(int(itemID), int(typeID), builtin('sm').GetService('menu'))


if UI_ERROR is None:
    class RefineryWindow(Window):
        default_windowID = WINDOW_ID
        default_name = WINDOW_ID
        default_caption = u'Mobile Field Refinery'
        default_width = 780
        default_height = 600
        default_minSize = (720, 560)
        default_isStackable = False
        default_iconNum = WINDOW_ICON
        CALL = 'Refinery'

        def ApplyAttributes(self, attributes):
            super(RefineryWindow, self).ApplyAttributes(attributes)
            try:
                self.SetMinSize(self.default_minSize)
            except Exception:
                pass
            self.itemID = int(attributes.get('itemID') or 0)
            self.refinery = None
            self.signature = None
            self.anchors = {}
            self.live = {}
            self.busy = False
            self.topStrip = Container(parent=self.content, align=uiconst.TOTOP, height=40, padding=(12, 6, 12, 0))
            self.statusLabel = text(self.topStrip, u'', cls='EveLabelLargeBold', color=COLOR_BRIGHT, align=uiconst.CENTERLEFT)
            self.runButton = Button(parent=self.topStrip, align=uiconst.CENTERRIGHT, label=u'Stop Refining', fixedwidth=130,
                                    func=lambda *args: run(self.ToggleRunning))
            self.cargoButton = Button(parent=self.topStrip, align=uiconst.CENTERRIGHT, left=140, label=u'Open Cargo',
                                      func=lambda *args: self.OpenCargo())
            rule(self.content)
            self.stageArea = Container(parent=self.content, align=uiconst.TOTOP, height=STAGE_HEIGHT, state=uiconst.UI_NORMAL)
            self.stageArea.OnDropData = self.OnDropData
            rule(self.content)
            self.footArea = Container(parent=self.content, align=uiconst.TOALL, padding=(12, 0, 12, 10), state=uiconst.UI_NORMAL)
            self.footArea.OnDropData = self.OnDropData
            self.BuildTopButtons()
            # Each kind of window keeps its own count, so opening one never stops the other's polling.
            key = 'window_generation:' + self.default_windowID
            DEPLOYABLES_STATE[key] = DEPLOYABLES_STATE.get(key, 0) + 1
            run(self.Poll, DEPLOYABLES_STATE[key])

        def BuildTopButtons(self):
            pass

        # ---------------------------------------------------------------- data

        def ShowRefinery(self, itemID):
            if int(itemID) == self.itemID:
                run(self.Fetch)
                return
            self.itemID = int(itemID)
            self.refinery = None
            self.signature = None
            self.anchors = {}
            run(self.Fetch)

        def Poll(self, generation):
            import blue
            ticks = 0
            key = 'window_generation:' + self.default_windowID
            while not self.destroyed and DEPLOYABLES_STATE.get(key) == generation:
                # One failed pass is logged and the window keeps polling.
                try:
                    if ticks % REFINERY_POLL_SECONDS == 0:
                        self.Fetch()
                    else:
                        self.UpdateLive()
                except Exception:
                    log_once('poll ' + self.default_windowID, 'window poll')
                ticks += 1
                blue.synchro.SleepWallclock(1000)

        def Fetch(self):
            if self.destroyed or not self.itemID:
                return
            reply = call(self.CALL, self.itemID)
            if self.destroyed:
                return
            self.Apply(reply)

        def Apply(self, reply):
            if reply.get('ok') is False:
                self.refinery = None
                self.signature = ('refused', reply.get('message'))
                self.statusLabel.text = u''
                self.stageArea.Flush()
                self.footArea.Flush()
                para(self.stageArea, reply.get('message') or u'', color=COLOR_DIM, padTop=16, padLeft=16, padRight=16)
                return
            self.refinery = reply
            try:
                self.SetCaption(reply.get('name') or self.default_caption)
            except Exception:
                pass
            self.Anchor('input', reply.get('inputSeconds'))
            self.Anchor('fuel', reply.get('fuelSeconds'))
            self.Anchor('online', reply.get('onlineInSeconds'))
            self.Anchor('reinforced', reply.get('reinforcedForSeconds'))
            signature = self.Signature(reply)
            if signature != self.signature:
                # Kept only once the build has finished, so a build that failed is tried again.
                self.signature = None
                self.Build(reply)
                self.signature = signature
            self.UpdateLive()

        def Anchor(self, key, seconds):
            """Server times move only when the refinery ticks, so the window counts down between
            ticks from the moment a new value arrives."""
            if seconds is None:
                self.anchors[key] = None
                return
            current = self.anchors.get(key)
            if current is None or current[0] != seconds:
                self.anchors[key] = (seconds, now_seconds())

        def Left(self, key, counting=True):
            anchor = self.anchors.get(key)
            if anchor is None:
                return None
            seconds, at = anchor
            return max(0.0, seconds - (now_seconds() - at)) if counting else float(seconds)

        def Signature(self, data):
            rows = lambda key: tuple((int(row.get('typeID')), int(row.get('quantity') or 0)) for row in data.get(key) or [])
            current = data.get('current') or {}
            return (self.itemID, data.get('status'), bool(data.get('running')), int(current.get('typeID') or 0),
                    rows('inputs'), rows('outputs'), rows('fuel'), round(float(data.get('used') or 0), 2))

        # ---------------------------------------------------------------- layout

        def Build(self, data):
            self.stageArea.Flush()
            self.footArea.Flush()
            self.live = {}
            left = Container(parent=self.stageArea, align=uiconst.TOLEFT, width=232, padding=(12, 10, 0, 0))
            right = Container(parent=self.stageArea, align=uiconst.TORIGHT, width=232, padding=(0, 10, 12, 0))
            centre = Container(parent=self.stageArea, align=uiconst.TOALL)
            self.BuildInputs(left, data)
            self.BuildCentre(centre, data)
            self.BuildOutputs(right, data)
            self.BuildBottom(self.footArea, data)
            self.runButton.SetLabel(u'Stop Refining' if data.get('running') else u'Start Refining')

        def BuildInputs(self, parent, data):
            caption(parent, u'Input', align=uiconst.TOTOP, padBottom=8)
            inputs = list(data.get('inputs') or [])
            if not inputs:
                para(parent, u'Ore, ice, alloys and scrap put in the cargo bay are refined here. Drop them on this window '
                             u'to load them.', padTop=4)
                return
            grid = Container(parent=parent, align=uiconst.TOTOP, height=((len(inputs) + 2) // 3) * (TILE + 24))
            for index, row in enumerate(inputs):
                lines = [u'%s x %s' % (format_amount(row.get('quantity')), row.get('name') or u'')]
                if row.get('refinable'):
                    lines.append(u'Yield %s' % format_percent(row.get('yield')))
                    for product in row.get('products') or []:
                        lines.append(u'Makes %s x %s' % (format_amount(product.get('quantity')), product.get('name') or u''))
                else:
                    lines.append(u'It refines in portions of %s units.' % format_amount(row.get('portionSize')))
                self.Tile(grid, index, row, u'<br>'.join(lines), short=not row.get('refinable'))

        def BuildOutputs(self, parent, data):
            caption(parent, u'Output', align=uiconst.TOTOP, padBottom=8)
            outputs = list(data.get('outputs') or [])
            if not outputs:
                para(parent, u'Refined materials collect in the cargo bay.', padTop=4)
                return
            grid = Container(parent=parent, align=uiconst.TOTOP, height=((len(outputs) + 2) // 3) * (TILE + 24))
            for index, row in enumerate(outputs):
                hint = u'%s x %s<br>%s' % (format_amount(row.get('quantity')), row.get('name') or u'',
                                           format_volume(row.get('volume')))
                self.Tile(grid, index, row, hint)

        def Tile(self, parent, index, row, hint, short=False):
            tile = Container(parent=parent, align=uiconst.TOPLEFT, width=TILE + 14, height=TILE + 20,
                             left=(index % 3) * (TILE + 16), top=(index // 3) * (TILE + 24), state=uiconst.UI_NORMAL)
            tile.hint = hint
            box = Container(parent=tile, align=uiconst.CENTERTOP, width=TILE, height=TILE, state=uiconst.UI_DISABLED)
            item_icon(box, row.get('typeID'), TILE - 8, align=uiconst.CENTER)
            # The Industry textures are white and take their colour from the window, as Industry does.
            sprite(box, TILE_SHORT if short else TILE_BG, align=uiconst.TOALL,
                   color=(COLOR_DANGER if short else COLOR_ACCENT)[:3] + (0.3,))
            value = Container(parent=tile, align=uiconst.CENTERBOTTOM, width=TILE, height=18, state=uiconst.UI_DISABLED)
            text(value, format_amount(row.get('quantity')), cls='EveLabelSmall',
                 color=COLOR_DANGER if short else COLOR_TEXT, align=uiconst.CENTER)
            sprite(value, TILE_VALUE, align=uiconst.TOALL, color=(1.0, 1.0, 1.0, 0.5))
            return tile

        def BuildCentre(self, parent, data):
            column = Container(parent=parent, align=uiconst.CENTER, width=250, height=STAGE_HEIGHT - 20)
            caption(column, u'Refining', align=uiconst.TOTOP, padBottom=2)
            current = data.get('current') or {}
            name = current.get('name') or u''
            text(column, name or u' ', cls='EveLabelLargeBold', color=COLOR_BRIGHT, align=uiconst.TOTOP, padBottom=4)
            rows = Container(parent=column, align=uiconst.TOBOTTOM, height=96)
            ring = Container(parent=column, align=uiconst.TOALL)
            holder = Container(parent=ring, align=uiconst.CENTER, width=130, height=130)
            slot = Container(parent=holder, align=uiconst.CENTER, width=76, height=76, state=uiconst.UI_DISABLED)
            item_icon(slot, current.get('typeID') or data.get('typeID'), 64, align=uiconst.CENTER)
            sprite(slot, SLOT_BG, align=uiconst.TOALL, color=(1.0, 1.0, 1.0, 0.5))
            sprite(holder, RING, align=uiconst.TOALL, color=(1.0, 1.0, 1.0, 0.35))
            glow = sprite(holder, RING_GLOW, align=uiconst.TOALL, color=COLOR_ACCENT[:3] + (0.0,))
            self.live['glow'] = glow
            self.live['progress'] = Bar(rows, align=uiconst.TOTOP, height=6, padTop=4, padBottom=8)
            self.live['time'] = self.ValueRow(rows, u'Time Left')
            self.ValueRow(rows, u'Yield').text = format_percent(current.get('yield')) if current else u''
            self.ValueRow(rows, u'Rate').text = u'%s per hour' % format_volume(data.get('m3PerHour'))

        def ValueRow(self, parent, name):
            row = Container(parent=parent, align=uiconst.TOTOP, height=22, state=uiconst.UI_DISABLED)
            caption(row, name, align=uiconst.CENTERLEFT)
            return text(row, u'', cls='EveLabelMediumBold', color=COLOR_BRIGHT, align=uiconst.CENTERRIGHT)

        def FuelNote(self, data):
            if data.get('burnsShipFuel'):
                return (u'The refinery burns isotopes or ship fuel from its cargo bay, '
                        u'and the isotopes it refines from ice keep it going.')
            return (u'The refinery burns Helium, Hydrogen, Nitrogen or Oxygen Isotopes from its cargo bay, '
                    u'and the isotopes it refines from ice keep it going.')

        def BuildBottom(self, parent, data):
            fuelSide = Container(parent=parent, align=uiconst.TOLEFT_PROP, width=0.5, padRight=12, padTop=8)
            cargoSide = Container(parent=parent, align=uiconst.TOALL, padLeft=12, padTop=8)
            caption(fuelSide, u'Fuel', align=uiconst.TOTOP, padBottom=8)
            fuel = list(data.get('fuel') or [])
            numbers = Container(parent=fuelSide, align=uiconst.TOBOTTOM, height=48)
            if data.get('gjPerHour') is not None:
                burn = u'%s GJ per hour' % format_amount(data.get('gjPerHour'))
            else:
                perHour = data.get('isotopesPerHour')
                burn = u'%s isotopes per hour' % format_amount(data.get('fuelPerHour') if perHour is None else perHour)
            self.ValueRow(numbers, u'Burn Rate').text = burn
            self.live['fuel'] = self.ValueRow(numbers, u'Lasts')
            if fuel:
                grid = Container(parent=fuelSide, align=uiconst.TOTOP, height=TILE + 24)
                for index, row in enumerate(fuel[:4]):
                    hint = u'%s x %s' % (format_amount(row.get('quantity')), row.get('name') or u'')
                    tile = self.Tile(grid, 0, row, hint)
                    tile.left = index * (TILE + 16)
            else:
                para(fuelSide, self.FuelNote(data), color=COLOR_WARN)
            caption(cargoSide, u'Cargo Bay', align=uiconst.TOTOP, padBottom=8)
            used = float(data.get('used') or 0)
            capacity = float(data.get('capacity') or 0)
            fraction = used / capacity if capacity > 0 else 0.0
            text(cargoSide, u'%s/%s' % (format_volume(used).replace(u' m\xb3', u''), format_volume(capacity)),
                 cls='EveLabelMediumBold', color=COLOR_BRIGHT, align=uiconst.TOTOP, padBottom=6)
            Bar(cargoSide, align=uiconst.TOTOP, height=6).set(fraction, COLOR_WARN if fraction >= 0.99 else None)

        # ---------------------------------------------------------------- the numbers that move every second

        def UpdateLive(self):
            data = self.refinery
            if self.destroyed or not data:
                return
            status = data.get('status')
            refining = status == 'refining'
            line = data.get('statusText') or u''
            online = self.Left('online')
            reinforced = self.Left('reinforced')
            if status == 'activating' and online:
                line = u'%s in %s' % (line, format_time(online))
            elif status == 'reinforced' and reinforced:
                line = u'%s until %s from now' % (line, format_time(reinforced))
            self.statusLabel.text = line
            self.statusLabel.color = COLOR_WARN if status in WARN_STATUSES else COLOR_BRIGHT
            inputLeft = self.Left('input', counting=refining)
            fuelLeft = self.Left('fuel', counting=refining)
            time = self.live.get('time')
            if time is not None:
                if inputLeft is None:
                    time.text = u''
                else:
                    left = inputLeft if fuelLeft is None else min(inputLeft, fuelLeft)
                    time.text = format_time(left) if left > 0 else u''
            fuel = self.live.get('fuel')
            if fuel is not None:
                fuel.text = format_time(fuelLeft) if fuelLeft else u''
            bar = self.live.get('progress')
            if bar is not None:
                load = float(data.get('loadSeconds') or 0)
                done = 1.0 - (inputLeft or 0.0) / load if load > 0 else 0.0
                bar.set(done, COLOR_WARN if status in WARN_STATUSES else None)
            glow = self.live.get('glow')
            if glow is not None:
                glow.opacity = 1.0
                glow.color = COLOR_ACCENT[:3] + (0.25 if refining else 0.0,)

        # ---------------------------------------------------------------- what the buttons do

        def ToggleRunning(self):
            if self.busy or not self.refinery:
                return None
            self.busy = True
            try:
                reply = call(self.CALL + 'Run', self.itemID, 0 if self.refinery.get('running') else 1)
                if reply.get('ok') is False and reply.get('message'):
                    notify(reply['message'])
                else:
                    self.Apply(reply)
                return reply
            finally:
                self.busy = False

        def OpenCargo(self):
            data = self.refinery or {}
            try:
                open_cargo(self.itemID, data.get('typeID') or type_at(self.itemID))
            except Exception:
                log_once('open cargo', 'open cargo')

        def OnDropData(self, dragObj, nodes):
            typeID = (self.refinery or {}).get('typeID') or type_at(self.itemID)
            if not typeID:
                return

            def drop():
                try:
                    from eve.client.script.environment.invControllers import SpaceComponentInventory
                    SpaceComponentInventory(itemID=self.itemID, typeID=int(typeID)).OnDropData(nodes)
                except Exception:
                    log_once('drop', 'drop on the refinery window')
                import blue
                blue.synchro.SleepWallclock(500)
                self.Fetch()
            run(drop)

        def Describe(self):
            data = self.refinery or {}
            rows = lambda key: [(int(row.get('typeID')), int(row.get('quantity') or 0)) for row in data.get(key) or []]
            live = self.live
            return {
                'itemID': self.itemID,
                'status': self.statusLabel.text,
                'running': data.get('running'),
                'button': self.runButton.label if hasattr(self.runButton, 'label') else None,
                'current': (data.get('current') or {}).get('name'),
                'timeLeft': live['time'].text if live.get('time') is not None else None,
                'fuelLasts': live['fuel'].text if live.get('fuel') is not None else None,
                'progress': round(live['progress'].fill.width, 3) if live.get('progress') is not None else None,
                'inputs': rows('inputs'),
                'outputs': rows('outputs'),
                'fuel': rows('fuel'),
                'cargo': (data.get('used'), data.get('capacity')),
            }

    # -------------------------------------------------------------- the planetary window
    #
    # "Open Planetary Refinery" (or Factory, or Assembly Plant) opens a window built on the
    # refinery's, with the schematics the structure can run in a sidebar down its left side. The
    # schematics whose materials are already in the cargo bay come first (those with enough for a
    # whole cycle at the very top), then the rest by the tier of what they make. A click on one sets
    # it, after asking when that would end a cycle in progress. To the right of the list sit the
    # inputs one cycle needs (red when the bay holds too few), the cycle with its progress and time
    # left, and the output, with fuel and the cargo bay below, as in the refinery's window.

    TIER_WORDS = {0: u'Raw Planetary Resources', 1: u'Basic Commodities', 2: u'Refined Commodities', 3: u'Specialized Commodities',
                  4: u'Advanced Commodities'}
    PLANETARY_WARN = ('fuel', 'full', 'reinforced', 'input', 'unavailable')
    ROW_HEIGHT = 44
    SIDEBAR_WIDTH = 320

    def held_share(row):
        """How much of one cycle's inputs the cargo bay holds, from 0 to 1, averaged over the inputs."""
        inputs = row.get('inputs') or []
        if not inputs:
            return 0.0
        total = 0.0
        for part in inputs:
            needed = max(1, int(part.get('quantity') or 0))
            total += min(1.0, float(int(part.get('held') or 0)) / needed)
        return total / len(inputs)

    def schematic_order(rows):
        """-> (loaded, rest): the schematics with any of their materials in the cargo bay, fullest
        first and otherwise in the server's order, and every other schematic in the server's order."""
        loaded = []
        rest = []
        for index, row in enumerate(rows):
            share = held_share(row)
            if share > 0:
                loaded.append((-share, index, row))
            else:
                rest.append(row)
        loaded.sort(key=lambda entry: entry[:2])
        return [entry[2] for entry in loaded], rest

    class PlanetaryWindow(RefineryWindow):
        default_windowID = PLANETARY_WINDOW_ID
        default_name = PLANETARY_WINDOW_ID
        default_caption = u'Mobile Planetary Refinery'
        default_iconNum = PLANETARY_WINDOW_ICON
        default_width = 1010
        default_height = 720
        default_minSize = (960, 620)
        CALL = 'Planetary'

        def BuildTopButtons(self):
            self.runButton.SetLabel(u'Stop Production')
            self.rows = {}
            self.order = []
            self.loaded = []
            self.sideSignature = None
            self.sideItemID = None
            self.sideScroll = None
            # The list runs the height of the window below the top strip and its rule (children 0
            # and 1 of the content), so the production view, fuel and cargo bay sit to its right.
            self.sideArea = Container(parent=self.content, align=uiconst.TOLEFT, width=SIDEBAR_WIDTH, idx=2,
                                      padding=(12, 0, 0, 10))
            line = Container(parent=self.content, align=uiconst.TOLEFT, width=13, idx=3, padding=(12, 0, 0, 10),
                             state=uiconst.UI_DISABLED)
            Fill(parent=line, align=uiconst.TOALL, color=COLOR_LINE, state=uiconst.UI_DISABLED)

        def Apply(self, reply):
            if reply.get('ok') is not False:
                cycle = float(reply.get('cycleSeconds') or 0)
                left = cycle - float(reply.get('progressSeconds') or 0) if reply.get('schematic') else None
                self.Anchor('cycle', left)
            RefineryWindow.Apply(self, reply)
            self.UpdateSidebar(reply)

        def Signature(self, data):
            chosen = data.get('schematic') or {}
            rows = lambda items: tuple((int(row.get('typeID')), int(row.get('quantity') or 0), int(row.get('held') or 0))
                                       for row in items or [])
            simple = lambda key: tuple((int(row.get('typeID')), int(row.get('quantity') or 0)) for row in data.get(key) or [])
            return (self.itemID, data.get('status'), bool(data.get('running')),
                    bool(data.get('available')), int(chosen.get('schematicID') or 0), rows(chosen.get('inputs')),
                    rows([chosen['output']] if chosen.get('output') else []), int(data.get('cyclesInBay') or 0),
                    int(data.get('cyclesDone') or 0), simple('fuel'), simple('other'),
                    round(float(data.get('used') or 0), 2))

        # ---------------------------------------------------------------- layout

        def Build(self, data):
            self.stageArea.Flush()
            self.footArea.Flush()
            self.live = {}
            self.runButton.SetLabel(u'Stop Production' if data.get('running') else u'Start Production')
            if not data.get('available'):
                para(self.stageArea, data.get('message') or u'', color=COLOR_WARN, padTop=16, padLeft=16, padRight=16)
            elif not data.get('schematic'):
                para(self.stageArea, u'Choose a schematic from the list to start production.', padTop=16, padLeft=16,
                     padRight=16)
            else:
                left = Container(parent=self.stageArea, align=uiconst.TOLEFT, width=232, padding=(12, 10, 0, 0))
                right = Container(parent=self.stageArea, align=uiconst.TORIGHT, width=170, padding=(0, 10, 12, 0))
                centre = Container(parent=self.stageArea, align=uiconst.TOALL)
                self.BuildSchematicInputs(left, data)
                self.BuildCycle(centre, data)
                self.BuildSchematicOutput(right, data)
            self.BuildBottom(self.footArea, data)

        def UpdateSidebar(self, data):
            """Rebuilds the list only when what it shows has changed, and keeps its scroll position
            while the same structure is shown."""
            usable = data.get('ok') is not False and bool(data.get('available'))
            schematics = (data.get('schematics') or []) if usable else []
            chosen = int((data.get('schematic') or {}).get('schematicID') or 0) if usable else 0
            signature = (self.itemID, usable, chosen,
                         tuple((int(row.get('schematicID')), tuple(int(part.get('held') or 0) for part in row.get('inputs') or []))
                               for row in schematics))
            if signature == self.sideSignature:
                return
            position = None
            if self.sideItemID == self.itemID and self.sideScroll is not None:
                try:
                    position = self.sideScroll.GetPositionVertical()
                except Exception:
                    position = None
            self.sideSignature = None
            self.BuildSidebar(schematics, chosen)
            self.sideItemID = self.itemID
            self.sideSignature = signature
            if position and self.sideScroll is not None:
                try:
                    self.sideScroll.ScrollToVertical(position)
                except Exception:
                    log_once('sidebar scroll', 'sidebar scroll position')

        def BuildSidebar(self, schematics, chosenID):
            from carbonui.control.scrollContainer import ScrollContainer
            self.sideArea.Flush()
            self.sideScroll = None
            self.rows = {}
            self.order = []
            self.loaded = []
            if not schematics:
                return
            head = Container(parent=self.sideArea, align=uiconst.TOTOP, height=26, padTop=4)
            caption(head, u'Schematics', align=uiconst.CENTERLEFT)
            scroll = ScrollContainer(parent=self.sideArea, align=uiconst.TOALL, padTop=2)
            self.sideScroll = scroll
            loaded, rest = schematic_order(schematics)
            if loaded:
                caption(scroll, u'Materials in Cargo Bay', align=uiconst.TOTOP, padTop=4, padBottom=4)
                for row in loaded:
                    self.SchematicRow(scroll, row, int(row.get('schematicID')) == chosenID)
                self.loaded = [int(row.get('schematicID')) for row in loaded]
            tiers = []
            for row in rest:
                tier = int(row.get('tier') or 0)
                if tier not in tiers:
                    tiers.append(tier)
            for tier in sorted(tiers):
                caption(scroll, TIER_WORDS.get(tier, u'Tier %d' % tier), align=uiconst.TOTOP, padTop=6, padBottom=4)
                for row in rest:
                    if int(row.get('tier') or 0) == tier:
                        self.SchematicRow(scroll, row, int(row.get('schematicID')) == chosenID)

        def SchematicRow(self, parent, row, chosen):
            schematicID = int(row.get('schematicID'))
            self.order.append(schematicID)
            box = Container(parent=parent, align=uiconst.TOTOP, height=ROW_HEIGHT, padBottom=2, padRight=4,
                            state=uiconst.UI_NORMAL)
            inputs = row.get('inputs') or []
            ready = held_share(row) >= 1.0
            box.hint = u'<br>'.join([u'%s x %s' % (format_amount(row['output'].get('quantity')), row['output'].get('name') or u'')]
                                    + [u'%s x %s, %s in the cargo bay' % (format_amount(part.get('quantity')), part.get('name') or u'',
                                                                         format_amount(part.get('held') or 0)) for part in inputs])
            item_icon(box, row['output'].get('typeID'), 32, align=uiconst.CENTERLEFT, left=6)
            # Long input lists are cut at the row's edge, and the row's hint gives them in full.
            words = Container(parent=box, align=uiconst.TOALL, padLeft=48, padRight=6, clipChildren=True,
                              state=uiconst.UI_DISABLED)
            text(words, row.get('name') or u'', cls='EveLabelMediumBold', color=COLOR_BRIGHT, align=uiconst.TOPLEFT, top=5)
            parts = u', '.join(u'%s %s' % (format_amount(part.get('quantity')), part.get('name') or u'') for part in inputs)
            text(words, parts, cls='EveLabelSmall', color=COLOR_TEXT if ready else COLOR_DIM, align=uiconst.TOPLEFT, top=23)
            hover = Fill(parent=box, align=uiconst.TOALL, color=COLOR_ACCENT[:3] + (0.18 if chosen else 0.0,),
                         state=uiconst.UI_DISABLED)
            Fill(parent=box, align=uiconst.TOALL, color=(1.0, 1.0, 1.0, 0.03), state=uiconst.UI_DISABLED)
            rest = 0.18 if chosen else 0.0

            def enter(*args):
                hover.color = COLOR_ACCENT[:3] + (max(rest, 0.10),)

            def leave(*args):
                hover.color = COLOR_ACCENT[:3] + (rest,)

            box.OnMouseEnter = enter
            box.OnMouseExit = leave
            box.OnClick = lambda *args: run(self.Choose, schematicID)
            self.rows[schematicID] = box

        def BuildSchematicInputs(self, parent, data):
            schematic = data.get('schematic') or {}
            tier = int(schematic.get('tier') or 0)
            # A high-tech schematic mixes tiers, so it keeps the facility's own words.
            word = TIER_WORDS.get(tier - 1) if 1 <= tier <= 3 else data.get('inputsWord')
            caption(parent, word or u'Input', align=uiconst.TOTOP, padBottom=8)
            inputs = list(schematic.get('inputs') or [])
            grid = Container(parent=parent, align=uiconst.TOTOP, height=((len(inputs) + 2) // 3) * (TILE + 24))
            for index, row in enumerate(inputs):
                held = int(row.get('held') or 0)
                needed = int(row.get('quantity') or 0)
                hint = u'%s<br>%s per cycle<br>%s in the cargo bay' % (row.get('name') or u'', format_amount(needed), format_amount(held))
                self.Tile(grid, index, row, hint, short=held < needed)
            para(parent, u'Drop materials on this window to load them into the cargo bay.', padTop=8)

        def BuildSchematicOutput(self, parent, data):
            schematic = data.get('schematic') or {}
            output = schematic.get('output') or {}
            caption(parent, TIER_WORDS.get(int(schematic.get('tier') or 0)) or data.get('outputsWord') or u'Output',
                    align=uiconst.TOTOP, padBottom=8)
            if output:
                grid = Container(parent=parent, align=uiconst.TOTOP, height=TILE + 24)
                hint = u'%s<br>%s per cycle<br>%s in the cargo bay' % (output.get('name') or u'', format_amount(output.get('quantity')),
                                                                   format_amount(output.get('held') or 0))
                self.Tile(grid, 0, output, hint)
                self.ValueRow(parent, u'In Cargo Bay').text = format_amount(output.get('held') or 0)

        def BuildCycle(self, parent, data):
            schematic = data.get('schematic') or {}
            column = Container(parent=parent, align=uiconst.CENTER, width=250, height=STAGE_HEIGHT - 20)
            caption(column, u'Producing', align=uiconst.TOTOP, padBottom=2)
            text(column, schematic.get('name') or u' ', cls='EveLabelLargeBold', color=COLOR_BRIGHT, align=uiconst.TOTOP, padBottom=4)
            rows = Container(parent=column, align=uiconst.TOBOTTOM, height=96)
            ring = Container(parent=column, align=uiconst.TOALL)
            holder = Container(parent=ring, align=uiconst.CENTER, width=130, height=130)
            slot = Container(parent=holder, align=uiconst.CENTER, width=76, height=76, state=uiconst.UI_DISABLED)
            item_icon(slot, (schematic.get('output') or {}).get('typeID') or data.get('typeID'), 64, align=uiconst.CENTER)
            sprite(slot, SLOT_BG, align=uiconst.TOALL, color=(1.0, 1.0, 1.0, 0.5))
            sprite(holder, RING, align=uiconst.TOALL, color=(1.0, 1.0, 1.0, 0.35))
            self.live['glow'] = sprite(holder, RING_GLOW, align=uiconst.TOALL, color=COLOR_ACCENT[:3] + (0.0,))
            self.live['progress'] = Bar(rows, align=uiconst.TOTOP, height=6, padTop=4, padBottom=8)
            self.live['time'] = self.ValueRow(rows, u'Time Left')
            self.ValueRow(rows, u'Cycle Time').text = format_time(data.get('cycleSeconds'))
            self.ValueRow(rows, u'Cycles Loaded').text = format_amount(data.get('cyclesInBay') or 0)

        def FuelNote(self, data):
            if data.get('burnsShipFuel'):
                return u'The structure burns isotopes or ship fuel from its cargo bay.'
            return u'The structure burns Helium, Hydrogen, Nitrogen or Oxygen Isotopes from its cargo bay.'

        # ---------------------------------------------------------------- the numbers that move every second

        def UpdateLive(self):
            data = self.refinery
            if self.destroyed or not data:
                return
            status = data.get('status')
            working = status == 'working'
            line = data.get('statusText') or u''
            online = self.Left('online')
            reinforced = self.Left('reinforced')
            if status == 'activating' and online:
                line = u'%s in %s' % (line, format_time(online))
            elif status == 'reinforced' and reinforced:
                line = u'%s until %s from now' % (line, format_time(reinforced))
            self.statusLabel.text = line
            self.statusLabel.color = COLOR_WARN if status in PLANETARY_WARN else COLOR_BRIGHT
            cycle = float(data.get('cycleSeconds') or 0)
            left = self.Left('cycle', counting=working)
            time = self.live.get('time')
            if time is not None:
                time.text = format_time(left) if left is not None and working else u''
            fuel = self.live.get('fuel')
            if fuel is not None:
                fuelLeft = self.Left('fuel', counting=working)
                fuel.text = format_time(fuelLeft) if fuelLeft else u''
            bar = self.live.get('progress')
            if bar is not None:
                done = 1.0 - (left or 0.0) / cycle if cycle > 0 and left is not None else 0.0
                bar.set(done, COLOR_WARN if status in PLANETARY_WARN else None)
            glow = self.live.get('glow')
            if glow is not None:
                glow.opacity = 1.0
                glow.color = COLOR_ACCENT[:3] + (0.25 if working else 0.0,)

        # ---------------------------------------------------------------- what the buttons do

        def CycleUnderway(self):
            # The server counts progress at its own tick, so a cycle that has just begun still shows
            # none, and the status says it is under way.
            data = self.refinery or {}
            return bool(data.get('schematic')) and (data.get('status') == 'working'
                                                    or float(data.get('progressSeconds') or 0) > 0)

        def ConfirmChange(self, name):
            current = (self.refinery.get('schematic') or {}).get('name') or u''
            question = (u'Changing the schematic to %s will end the %s cycle in progress, and the time it has already '
                        u'run will be lost. No materials are taken from the cargo bay.' % (name, current))
            # This client has no `eve` builtin for eve.Message, so the question goes through the
            # player messaging prompt the client's own dialogs use.
            try:
                from player_messaging.client.ui_message import prompt_player, PromptResult
                answer = prompt_player(question, title=u'Change Schematic', options=uiconst.YESNO, icon=uiconst.QUESTION)
                return answer == PromptResult.YES
            except Exception:
                log_once('confirm change', 'schematic change question')
                return True

        def Choose(self, schematicID, ask=True):
            if self.busy or not self.refinery:
                return None
            schematicID = int(schematicID)
            current = int((self.refinery.get('schematic') or {}).get('schematicID') or 0)
            if schematicID == current:
                return {'ok': True, 'unchanged': True}
            if ask and self.CycleUnderway():
                names = dict((int(row.get('schematicID')), row.get('name')) for row in self.refinery.get('schematics') or [])
                if not self.ConfirmChange(names.get(schematicID) or u''):
                    return {'ok': False, 'message': 'kept the current schematic'}
            self.busy = True
            try:
                reply = call('PlanetarySchematic', self.itemID, schematicID)
                if reply.get('ok') is False and reply.get('message'):
                    notify(reply['message'])
                else:
                    self.Apply(reply)
                return reply
            finally:
                self.busy = False

        def Describe(self):
            data = self.refinery or {}
            schematic = data.get('schematic') or {}
            live = self.live
            return {
                'itemID': self.itemID,
                'status': self.statusLabel.text,
                'running': data.get('running'),
                'button': self.runButton.label if hasattr(self.runButton, 'label') else None,
                'schematic': schematic.get('name'),
                'schematicID': schematic.get('schematicID'),
                'schematics': [(int(row.get('schematicID')), row.get('name')) for row in data.get('schematics') or []],
                'sidebarOrder': list(self.order),
                'sidebarLoaded': list(self.loaded),
                'sidebarWidth': self.sideArea.width,
                'windowSize': (self.width, self.height),
                'inputs': [(int(row.get('typeID')), int(row.get('quantity') or 0), int(row.get('held') or 0))
                           for row in schematic.get('inputs') or []],
                'output': schematic.get('output'),
                'cyclesInBay': data.get('cyclesInBay'),
                'cyclesDone': data.get('cyclesDone'),
                'timeLeft': live['time'].text if live.get('time') is not None else None,
                'fuelLasts': live['fuel'].text if live.get('fuel') is not None else None,
                'progress': round(live['progress'].fill.width, 3) if live.get('progress') is not None else None,
                'fuel': [(int(row.get('typeID')), int(row.get('quantity') or 0)) for row in data.get('fuel') or []],
                'cargo': (data.get('used'), data.get('capacity')),
            }

    # -------------------------------------------------------------- the manufacturing window
    #
    # "Open Manufacturing Plant" and "Open Shipyard" open a window built on the planetary one. The
    # sidebar lists the blueprints in the structure's cargo bay, those whose materials are there
    # first, and those it cannot build at the end with the reason in their hint. A click on one
    # sets it, after asking when that would end a run or stop a ship under way. To the right of
    # the list sit the materials (red when the bay is short), the product with the build's
    # progress, and the blueprint's numbers, with fuel and the cargo bay below. At a shipyard a
    # material's tile counts what is already worked into the hull with what is in the bay.

    INDUSTRY_WARN = ('fuel', 'full', 'reinforced', 'input', 'blueprint', 'launch')

    def blueprint_words(row):
        if row.get('original'):
            runs = u'Original'
        else:
            left = int(row.get('runsRemaining') or 0)
            runs = u'%s run%s left' % (format_amount(left), u'' if left == 1 else u's')
        return u'%s, ME %d, TE %d' % (runs, int(row.get('materialEfficiency') or 0), int(row.get('timeEfficiency') or 0))

    class IndustryWindow(PlanetaryWindow):
        default_windowID = INDUSTRY_WINDOW_ID
        default_name = INDUSTRY_WINDOW_ID
        default_caption = u'Mobile Manufacturing Plant'
        default_iconNum = INDUSTRY_WINDOW_ICON
        CALL = 'Industry'

        def Shipyard(self, data=None):
            return ((data if data is not None else self.refinery) or {}).get('role') == 'shipyard'

        def Apply(self, reply):
            if reply.get('ok') is not False:
                build = float(reply.get('buildSeconds') or 0)
                left = build - float(reply.get('progressSeconds') or 0) if reply.get('blueprint') else None
                self.Anchor('cycle', left)
            RefineryWindow.Apply(self, reply)
            self.UpdateSidebar(reply)

        def Signature(self, data):
            chosen = data.get('blueprint') or {}
            parts = tuple((int(row.get('typeID')), int(row.get('quantity') or 0), int(row.get('held') or 0), int(row.get('delivered') or 0))
                          for row in chosen.get('materials') or [])
            simple = lambda key: tuple((int(row.get('typeID')), int(row.get('quantity') or 0)) for row in data.get(key) or [])
            return (self.itemID, data.get('status'), bool(data.get('running')), int(chosen.get('itemID') or 0), parts,
                    int(chosen.get('runsRemaining') or 0), int(chosen.get('runsInBay') or 0), int(data.get('runsDone') or 0),
                    simple('fuel'), simple('other'), round(float(data.get('used') or 0), 2))

        # ---------------------------------------------------------------- layout

        def Build(self, data):
            self.stageArea.Flush()
            self.footArea.Flush()
            self.live = {}
            self.runButton.SetLabel(u'Stop Production' if data.get('running') else u'Start Production')
            if not data.get('blueprint'):
                if data.get('blueprints'):
                    words = u'Choose a blueprint from the list to start production.'
                elif self.Shipyard(data):
                    words = u'Put a ship blueprint in the cargo bay and choose it from the list to start building. Drop it on this window to load it.'
                else:
                    words = u'Put a blueprint in the cargo bay and choose it from the list to start production. Drop it on this window to load it.'
                para(self.stageArea, words, padTop=16, padLeft=16, padRight=16)
            else:
                left = Container(parent=self.stageArea, align=uiconst.TOLEFT, width=232, padding=(12, 10, 0, 0))
                right = Container(parent=self.stageArea, align=uiconst.TORIGHT, width=200, padding=(0, 10, 12, 0))
                centre = Container(parent=self.stageArea, align=uiconst.TOALL)
                self.BuildMaterials(left, data)
                self.BuildJob(centre, data)
                self.BuildBlueprint(right, data)
            self.BuildBottom(self.footArea, data)

        def UpdateSidebar(self, data):
            usable = data.get('ok') is not False
            blueprints = (data.get('blueprints') or []) if usable else []
            refused = (data.get('refused') or []) if usable else []
            chosen = int((data.get('blueprint') or {}).get('itemID') or 0) if usable else 0
            signature = (self.itemID, usable, chosen,
                         tuple((int(row.get('itemID')), bool(row.get('ready')), int(row.get('runsRemaining') or 0),
                                tuple(int(part.get('held') or 0) for part in row.get('materials') or [])) for row in blueprints),
                         tuple(int(row.get('itemID')) for row in refused))
            if signature == self.sideSignature:
                return
            position = None
            if self.sideItemID == self.itemID and self.sideScroll is not None:
                try:
                    position = self.sideScroll.GetPositionVertical()
                except Exception:
                    position = None
            self.sideSignature = None
            self.BuildBlueprintList(blueprints, refused, chosen)
            self.sideItemID = self.itemID
            self.sideSignature = signature
            if position and self.sideScroll is not None:
                try:
                    self.sideScroll.ScrollToVertical(position)
                except Exception:
                    log_once('sidebar scroll', 'sidebar scroll position')

        def BuildBlueprintList(self, blueprints, refused, chosenID):
            from carbonui.control.scrollContainer import ScrollContainer
            self.sideArea.Flush()
            self.sideScroll = None
            self.rows = {}
            self.order = []
            self.loaded = []
            head = Container(parent=self.sideArea, align=uiconst.TOTOP, height=26, padTop=4)
            caption(head, u'Blueprints', align=uiconst.CENTERLEFT)
            if not blueprints and not refused:
                para(self.sideArea, u'Blueprints in the cargo bay are listed here.', padTop=4)
                return
            scroll = ScrollContainer(parent=self.sideArea, align=uiconst.TOALL, padTop=2)
            self.sideScroll = scroll
            ready = [row for row in blueprints if row.get('ready')]
            rest = [row for row in blueprints if not row.get('ready')]
            if ready:
                caption(scroll, u'Materials in Cargo Bay', align=uiconst.TOTOP, padTop=4, padBottom=4)
                for row in ready:
                    self.BlueprintRow(scroll, row, int(row.get('itemID')) == chosenID)
                self.loaded = [int(row.get('itemID')) for row in ready]
            if rest:
                caption(scroll, u'Materials Needed', align=uiconst.TOTOP, padTop=6, padBottom=4)
                for row in rest:
                    self.BlueprintRow(scroll, row, int(row.get('itemID')) == chosenID)
            if refused:
                caption(scroll, u'Cannot Be Built Here', align=uiconst.TOTOP, padTop=6, padBottom=4)
                for row in refused:
                    self.RefusedRow(scroll, row)

        def BlueprintRow(self, parent, row, chosen):
            itemID = int(row.get('itemID'))
            self.order.append(itemID)
            box = Container(parent=parent, align=uiconst.TOTOP, height=ROW_HEIGHT, padBottom=2, padRight=4,
                            state=uiconst.UI_NORMAL)
            shipyard = self.Shipyard()
            lines = [row.get('name') or u'', blueprint_words(row)]
            for part in row.get('materials') or []:
                have = int(part.get('held') or 0) + (int(part.get('delivered') or 0) if shipyard else 0)
                lines.append(u'%s x %s, %s in the cargo bay' % (format_amount(part.get('quantity')), part.get('name') or u'',
                                                               format_amount(have)))
            box.hint = u'<br>'.join(lines)
            item_icon(box, row.get('productTypeID') or row.get('typeID'), 32, align=uiconst.CENTERLEFT, left=6)
            words = Container(parent=box, align=uiconst.TOALL, padLeft=48, padRight=6, clipChildren=True,
                              state=uiconst.UI_DISABLED)
            text(words, row.get('productName') or row.get('name') or u'', cls='EveLabelMediumBold', color=COLOR_BRIGHT,
                 align=uiconst.TOPLEFT, top=5)
            text(words, blueprint_words(row), cls='EveLabelSmall', color=COLOR_TEXT if row.get('ready') else COLOR_DIM,
                 align=uiconst.TOPLEFT, top=23)
            hover = Fill(parent=box, align=uiconst.TOALL, color=COLOR_ACCENT[:3] + (0.18 if chosen else 0.0,),
                         state=uiconst.UI_DISABLED)
            Fill(parent=box, align=uiconst.TOALL, color=(1.0, 1.0, 1.0, 0.03), state=uiconst.UI_DISABLED)
            rest = 0.18 if chosen else 0.0

            def enter(*args):
                hover.color = COLOR_ACCENT[:3] + (max(rest, 0.10),)

            def leave(*args):
                hover.color = COLOR_ACCENT[:3] + (rest,)

            box.OnMouseEnter = enter
            box.OnMouseExit = leave
            box.OnClick = lambda *args: run(self.Choose, itemID)
            self.rows[itemID] = box

        def RefusedRow(self, parent, row):
            box = Container(parent=parent, align=uiconst.TOTOP, height=ROW_HEIGHT, padBottom=2, padRight=4,
                            state=uiconst.UI_NORMAL)
            box.hint = row.get('why') or u''
            item_icon(box, row.get('typeID'), 32, align=uiconst.CENTERLEFT, left=6)
            words = Container(parent=box, align=uiconst.TOALL, padLeft=48, padRight=6, clipChildren=True,
                              state=uiconst.UI_DISABLED)
            text(words, row.get('name') or u'', cls='EveLabelMedium', color=COLOR_DIM, align=uiconst.CENTERLEFT)

        def BuildMaterials(self, parent, data):
            chosen = data.get('blueprint') or {}
            shipyard = self.Shipyard(data)
            caption(parent, u'Materials', align=uiconst.TOTOP, padBottom=8)
            materials = list(chosen.get('materials') or [])
            grid = Container(parent=parent, align=uiconst.TOTOP, height=((len(materials) + 2) // 3) * (TILE + 24))
            for index, row in enumerate(materials):
                needed = int(row.get('quantity') or 0)
                held = int(row.get('held') or 0)
                if shipyard:
                    delivered = int(row.get('delivered') or 0)
                    hint = u'%s<br>%s for the ship<br>%s worked into the hull<br>%s in the cargo bay' % (
                        row.get('name') or u'', format_amount(needed), format_amount(delivered), format_amount(held))
                    short = delivered + held < needed
                else:
                    hint = u'%s<br>%s per run<br>%s in the cargo bay' % (row.get('name') or u'', format_amount(needed), format_amount(held))
                    short = held < needed
                self.Tile(grid, index, row, hint, short=short)
            if shipyard:
                para(parent, u'The yard builds as far as the materials in its cargo bay allow, and goes on when more are '
                             u'delivered. Drop materials on this window to load them.', padTop=8)
            else:
                para(parent, u'Drop materials on this window to load them into the cargo bay.', padTop=8)

        def BuildJob(self, parent, data):
            chosen = data.get('blueprint') or {}
            shipyard = self.Shipyard(data)
            # The blueprint column is wider than the planetary output column, so this one fills the
            # space between the two instead of taking a fixed width that would run under both.
            column = Container(parent=parent, align=uiconst.TOALL, padding=(20, 10, 20, 10))
            caption(column, u'Building' if shipyard else u'Producing', align=uiconst.TOTOP, padBottom=2)
            name = chosen.get('productName') or u''
            if not shipyard and int(chosen.get('productQuantity') or 1) > 1:
                name = u'%s x %s' % (format_amount(chosen.get('productQuantity')), name)
            text(column, name or u' ', cls='EveLabelLargeBold', color=COLOR_BRIGHT, align=uiconst.TOTOP, padBottom=4)
            rows = Container(parent=column, align=uiconst.TOBOTTOM, height=96)
            ring = Container(parent=column, align=uiconst.TOALL)
            holder = Container(parent=ring, align=uiconst.CENTER, width=130, height=130)
            slot = Container(parent=holder, align=uiconst.CENTER, width=76, height=76, state=uiconst.UI_DISABLED)
            item_icon(slot, chosen.get('productTypeID') or data.get('typeID'), 64, align=uiconst.CENTER)
            sprite(slot, SLOT_BG, align=uiconst.TOALL, color=(1.0, 1.0, 1.0, 0.5))
            sprite(holder, RING, align=uiconst.TOALL, color=(1.0, 1.0, 1.0, 0.35))
            self.live['glow'] = sprite(holder, RING_GLOW, align=uiconst.TOALL, color=COLOR_ACCENT[:3] + (0.0,))
            self.live['progress'] = Bar(rows, align=uiconst.TOTOP, height=6, padTop=4, padBottom=8)
            self.live['time'] = self.ValueRow(rows, u'Time Left')
            self.ValueRow(rows, u'Build Time').text = format_time(data.get('buildSeconds'))
            if shipyard:
                self.live['built'] = self.ValueRow(rows, u'Built')
            else:
                self.ValueRow(rows, u'Runs Loaded').text = format_amount(chosen.get('runsInBay') or 0)

        def BuildBlueprint(self, parent, data):
            chosen = data.get('blueprint') or {}
            caption(parent, u'Blueprint', align=uiconst.TOTOP, padBottom=8)
            grid = Container(parent=parent, align=uiconst.TOTOP, height=TILE + 24)
            tile = dict(chosen)
            tile['quantity'] = 1
            self.Tile(grid, 0, tile, u'%s<br>%s' % (chosen.get('name') or u'', blueprint_words(chosen)))
            runs = u'Original' if chosen.get('original') else format_amount(chosen.get('runsRemaining') or 0)
            self.ValueRow(parent, u'Runs Left').text = runs
            self.ValueRow(parent, u'Material Efficiency').text = u'%d%%' % int(chosen.get('materialEfficiency') or 0)
            self.ValueRow(parent, u'Time Efficiency').text = u'%d%%' % int(chosen.get('timeEfficiency') or 0)
            self.ValueRow(parent, u'Built Here').text = format_amount(data.get('runsDone') or 0)

        # ---------------------------------------------------------------- the numbers that move every second

        def UpdateLive(self):
            data = self.refinery
            if self.destroyed or not data:
                return
            status = data.get('status')
            working = status == 'working'
            line = data.get('statusText') or u''
            online = self.Left('online')
            reinforced = self.Left('reinforced')
            if status == 'activating' and online:
                line = u'%s in %s' % (line, format_time(online))
            elif status == 'reinforced' and reinforced:
                line = u'%s until %s from now' % (line, format_time(reinforced))
            self.statusLabel.text = line
            self.statusLabel.color = COLOR_WARN if status in INDUSTRY_WARN else COLOR_BRIGHT
            build = float(data.get('buildSeconds') or 0)
            left = self.Left('cycle', counting=working)
            time = self.live.get('time')
            if time is not None:
                time.text = format_time(left) if left is not None and working else u''
            fuel = self.live.get('fuel')
            if fuel is not None:
                fuelLeft = self.Left('fuel', counting=working)
                fuel.text = format_time(fuelLeft) if fuelLeft else u''
            done = 1.0 - (left or 0.0) / build if build > 0 and left is not None else 0.0
            bar = self.live.get('progress')
            if bar is not None:
                bar.set(done, COLOR_WARN if status in INDUSTRY_WARN else None)
            built = self.live.get('built')
            if built is not None:
                built.text = format_percent(max(0.0, min(1.0, done)))
            glow = self.live.get('glow')
            if glow is not None:
                glow.opacity = 1.0
                glow.color = COLOR_ACCENT[:3] + (0.25 if working else 0.0,)

        # ---------------------------------------------------------------- what the buttons do

        def ConfirmBlueprint(self, name):
            data = self.refinery or {}
            current = (data.get('blueprint') or {}).get('productName') or u''
            if self.Shipyard():
                question = (u'Changing the blueprint to %s will stop work on the %s under construction, and the materials '
                            u'already worked into its hull will be returned to the cargo bay.' % (name, current))
            else:
                question = (u'Changing the blueprint to %s will end the run of %s in progress, and the time it has already '
                            u'run will be lost. No materials are taken from the cargo bay.' % (name, current))
            try:
                from player_messaging.client.ui_message import prompt_player, PromptResult
                answer = prompt_player(question, title=u'Change Blueprint', options=uiconst.YESNO, icon=uiconst.QUESTION)
                return answer == PromptResult.YES
            except Exception:
                log_once('confirm blueprint', 'blueprint change question')
                return True

        def WorkUnderway(self):
            data = self.refinery or {}
            if not data.get('blueprint'):
                return False
            if self.Shipyard():
                return bool(data.get('delivered')) or float(data.get('progress') or 0) > 0
            return data.get('status') == 'working' or float(data.get('progressSeconds') or 0) > 0

        def Choose(self, blueprintItemID, ask=True):
            if self.busy or not self.refinery:
                return None
            blueprintItemID = int(blueprintItemID)
            current = int((self.refinery.get('blueprint') or {}).get('itemID') or 0)
            if blueprintItemID == current:
                return {'ok': True, 'unchanged': True}
            if ask and self.WorkUnderway():
                names = dict((int(row.get('itemID')), row.get('productName')) for row in self.refinery.get('blueprints') or [])
                if not self.ConfirmBlueprint(names.get(blueprintItemID) or u''):
                    return {'ok': False, 'message': 'kept the current blueprint'}
            self.busy = True
            try:
                reply = call('IndustryBlueprint', self.itemID, blueprintItemID)
                if reply.get('ok') is False and reply.get('message'):
                    notify(reply['message'])
                else:
                    self.Apply(reply)
                return reply
            finally:
                self.busy = False

        def Describe(self):
            data = self.refinery or {}
            chosen = data.get('blueprint') or {}
            live = self.live
            return {
                'itemID': self.itemID,
                'role': data.get('role'),
                'status': self.statusLabel.text,
                'running': data.get('running'),
                'button': self.runButton.label if hasattr(self.runButton, 'label') else None,
                'blueprint': chosen.get('name'),
                'blueprintItemID': chosen.get('itemID'),
                'product': chosen.get('productName'),
                'blueprints': [(int(row.get('itemID')), row.get('productName'), bool(row.get('ready'))) for row in data.get('blueprints') or []],
                'refused': [(int(row.get('itemID')), row.get('why')) for row in data.get('refused') or []],
                'sidebarOrder': list(self.order),
                'sidebarLoaded': list(self.loaded),
                'materials': [(int(row.get('typeID')), int(row.get('quantity') or 0), int(row.get('held') or 0), int(row.get('delivered') or 0))
                              for row in chosen.get('materials') or []],
                'progress': data.get('progress'),
                'bar': round(live['progress'].fill.width, 3) if live.get('progress') is not None else None,
                'built': live['built'].text if live.get('built') is not None else None,
                'timeLeft': live['time'].text if live.get('time') is not None else None,
                'fuelLasts': live['fuel'].text if live.get('fuel') is not None else None,
                'runsDone': data.get('runsDone'),
                'fuel': [(int(row.get('typeID')), int(row.get('quantity') or 0)) for row in data.get('fuel') or []],
                'cargo': (data.get('used'), data.get('capacity')),
                'windowSize': (self.width, self.height),
            }


# ------------------------------------------------------------------ hulls under construction
#
# Every client in a system draws the ship each Mobile Shipyard has under way, beside the yard at
# the spot where the finished ship will be launched (the server's offset, lib/manufacturing.js
# hullOffset). The hull is the ship's own model, built by the client's space object factory and
# anchored to a client-side ball, since a model placed by absolute coordinates loses its offset to
# float precision this far from the sun. A clip sphere at one end of the hull hides what has not
# been built yet, and shrinks as the build goes on, so the hull grows from that end. A poll every
# few seconds asks the server about the yards in the ballpark, and a hull goes when its yard
# stops answering (the ship launched, the yard scooped or out of sight).

HULL_POLL_SECONDS = 5
# The clip sphere hides everything within (factor x this x the model's bounding sphere radius) of
# its centre, in the model's own units. The number was measured in the client on 2026-12-13 with
# a Rifter and a Rupture side on: a hull built to half its length showed half its length on both.
HULL_CLIP_UNIT = math.pi


def hull_state():
    return DEPLOYABLES_STATE.setdefault('hulls', {})


def remove_hull(yardID):
    entry = hull_state().pop(yardID, None)
    if not entry:
        return
    try:
        scene = entry.get('scene')
        if scene is not None and entry.get('model') in scene.objects:
            scene.objects.remove(entry['model'])
    except Exception:
        log_once('hull remove', 'hull removal from the scene')
    try:
        bp = builtin('sm').GetService('michelle').GetBallpark()
        if bp is not None and bp is entry.get('ballpark') and entry.get('ballID') is not None:
            bp.RemoveBall(entry['ballID'])
    except Exception:
        log_once('hull ball', 'hull ball removal')


def clip_hull(entry, progress):
    # The clip sphere sits a metre past the hull's +z end. At no progress its radius reaches the
    # farthest corner of the hull's box, and it shrinks in step with the build until it no longer
    # touches the hull, so the hull fills in from the -z end along its length.
    model = entry['model']
    try:
        radius = float(model.boundingSphereRadius or 0)
        low, high = model.GetLocalBoundingBox()
    except Exception:
        return
    if radius <= 0:
        return
    centre = ((low[0] + high[0]) / 2.0, (low[1] + high[1]) / 2.0, high[2] + 1.0)
    far = 0.0
    for x in (low[0], high[0]):
        for y in (low[1], high[1]):
            for z in (low[2], high[2]):
                far = max(far, math.sqrt((x - centre[0]) ** 2 + (y - centre[1]) ** 2 + (z - centre[2]) ** 2))
    done = max(0.0, min(1.0, float(progress)))
    reach = far - done * (far - 1.0)
    model.clipSphereCenter = centre
    # A factor of 0 turns the clip off, which shows the whole hull.
    model.clipSphereFactor = 0.0 if done >= 1.0 else max(1e-4, reach / (HULL_CLIP_UNIT * radius))
    entry['factor'] = round(model.clipSphereFactor, 4)


def build_hull(bp, yardID, typeID, offset):
    sm = builtin('sm')
    yard = bp.GetBall(yardID) if bp is not None else None
    if yard is None:
        return None
    import evegraphics.utils as graphics_utils
    sof = sm.GetService('sofService').spaceObjectFactory
    model = sof.BuildFromDNA(graphics_utils.BuildSOFDNAFromTypeID(int(typeID)))
    if model is None:
        return None
    model.name = 'reverie_hull_%d' % yardID
    ball = bp.AddClientSideBall((yard.x + offset[0], yard.y + offset[1], yard.z + offset[2]))
    model.translationCurve = ball
    scene = sm.GetService('sceneManager').GetRegisteredScene('default')
    scene.objects.append(model)
    return {'typeID': int(typeID), 'model': model, 'ballID': ball.id, 'ballpark': bp, 'scene': scene, 'factor': None}


def update_hulls():
    sm = builtin('sm')
    session = builtin('session')
    # Before a character is in space there is nothing to draw.
    if sm is None or session is None or not getattr(session, 'solarsystemid', None):
        return
    bp = sm.GetService('michelle').GetBallpark()
    hulls = hull_state()
    # A new ballpark (a jump, a dock) took the old client balls with it.
    for yardID in list(hulls):
        if hulls[yardID].get('ballpark') is not bp:
            remove_hull(yardID)
    if bp is None:
        return
    yards = [int(itemID) for itemID, slim in list(bp.slimItems.items())
             if int(getattr(slim, 'typeID', 0) or 0) in SHIPYARDS]
    answer = call('IndustryHulls', yards) if yards else {'ok': True, 'hulls': {}}
    if answer.get('ok') is False:
        return
    seen = set()
    for key, hull in (answer.get('hulls') or {}).items():
        yardID = int(key)
        typeID = int(hull.get('typeID') or 0)
        if not typeID:
            continue
        seen.add(yardID)
        entry = hulls.get(yardID)
        if entry is not None and entry.get('typeID') != typeID:
            remove_hull(yardID)
            entry = None
        if entry is None:
            entry = build_hull(bp, yardID, typeID, hull.get('offset') or (0, 0, 0))
            if entry is None:
                continue
            hulls[yardID] = entry
        entry['progress'] = float(hull.get('progress') or 0)
        clip_hull(entry, entry['progress'])
    for yardID in list(hulls):
        if yardID not in seen:
            remove_hull(yardID)


def install_hulls():
    if not SHIPYARDS:
        return
    generation = DEPLOYABLES_STATE.get('hull_generation', 0) + 1
    DEPLOYABLES_STATE['hull_generation'] = generation
    # A reload starts again from no hulls, so none is left behind by the older loop.
    for yardID in list(hull_state()):
        remove_hull(yardID)

    def loop():
        import blue
        while DEPLOYABLES_STATE.get('hull_generation') == generation:
            try:
                update_hulls()
            except Exception:
                log_once('hulls', 'hull update')
            blue.pyos.synchro.SleepWallclock(HULL_POLL_SECONDS * 1000)

    import uthread
    uthread.new(loop)


def describe_hulls():
    return dict((yardID, {'typeID': entry.get('typeID'), 'progress': entry.get('progress'), 'factor': entry.get('factor')})
                for yardID, entry in hull_state().items())


def patch_space_menu():
    """Adds Open Refinery to the right-click menu of our refineries in space. The wrapper of an
    older load of this script passes straight through, so loading twice never adds it twice."""
    import eve.client.script.ui.services.menusvc as menusvc
    MenuSvc = menusvc.MenuSvc
    generation = DEPLOYABLES_STATE.get('menu_generation', 0) + 1
    DEPLOYABLES_STATE['menu_generation'] = generation
    current = MenuSvc.CelestialMenu

    def CelestialMenu(self, itemID, *args, **kwargs):
        menu = current(self, itemID, *args, **kwargs)
        if DEPLOYABLES_STATE.get('menu_generation') != generation or UI_ERROR is not None:
            return menu
        try:
            slim = kwargs.get('slimItem') if 'slimItem' in kwargs else (args[1] if len(args) > 1 else None)
            typeID = int(getattr(slim, 'typeID', 0) or 0) if slim is not None else (refinery_at(itemID) or 0)
            entry = None
            if typeID in REFINERY_TYPES:
                entry = (u'Open Refinery', lambda *a: open_window(itemID))
            elif typeID in PLANETARY:
                entry = (PLANETARY[typeID].get('menuLabel') or u'Open Planetary Refinery', lambda *a: open_planetary(itemID))
            elif typeID in INDUSTRY:
                entry = (INDUSTRY[typeID].get('menuLabel') or u'Open Manufacturing Plant', lambda *a: open_industry(itemID))
            if entry is not None:
                if isinstance(menu, list):
                    menu.insert(0, entry)
                elif hasattr(menu, 'entrylist'):
                    menu.entrylist.insert(0, entry)
        except Exception:
            log_once('space menu', 'space menu')
        return menu

    MenuSvc.CelestialMenu = CelestialMenu


def describe():
    window = RefineryWindow.GetIfOpen(windowID=WINDOW_ID) if UI_ERROR is None else None
    planetary = PlanetaryWindow.GetIfOpen(windowID=PLANETARY_WINDOW_ID) if UI_ERROR is None else None
    industry = IndustryWindow.GetIfOpen(windowID=INDUSTRY_WINDOW_ID) if UI_ERROR is None else None
    return {'open': window is not None, 'window': window.Describe() if window is not None else None,
            'planetaryOpen': planetary is not None, 'planetary': planetary.Describe() if planetary is not None else None,
            'industryOpen': industry is not None, 'industry': industry.Describe() if industry is not None else None,
            'refineryTypes': sorted(REFINERY_TYPES), 'planetaryTypes': sorted(PLANETARY), 'industryTypes': sorted(INDUSTRY),
            'aliases': len(ALIAS), 'scaled': dict(DEPLOYABLES_STATE.get('scaled') or {}), 'hulls': describe_hulls()}


def press(control, **kw):
    """Presses a control on the refinery window, or on the planetary or manufacturing window when
    window='planetary' or window='industry'. The planetary window also takes 'pick' with
    schematicID, and the manufacturing window 'pick' with blueprintItemID. A pick runs as a click
    does, in its own tasklet, so a question about ending a cycle waits for an answer without
    holding the caller."""
    planetary = kw.get('window') == 'planetary'
    industry = kw.get('window') == 'industry'
    if UI_ERROR is not None:
        window = None
    elif planetary:
        window = PlanetaryWindow.GetIfOpen(windowID=PLANETARY_WINDOW_ID)
    elif industry:
        window = IndustryWindow.GetIfOpen(windowID=INDUSTRY_WINDOW_ID)
    else:
        window = RefineryWindow.GetIfOpen(windowID=WINDOW_ID)
    if control == 'open':
        if industry:
            return open_industry(kw.get('itemID'))
        return open_planetary(kw.get('itemID')) if planetary else open_window(kw.get('itemID'))
    if window is None:
        return {'ok': False, 'message': 'the window is not open'}
    if planetary and control == 'pick':
        run(window.Choose, kw.get('schematicID'))
        return True
    if industry and control == 'pick':
        run(window.Choose, kw.get('blueprintItemID'))
        return True
    if control == 'run':
        return window.ToggleRunning()
    if control == 'cargo':
        window.OpenCargo()
        return True
    if control == 'close':
        window.Close()
        return True
    return {'ok': False, 'message': 'unknown control %r' % (control,)}


DEPLOYABLES_STATE['hooks'] = {'describe': describe, 'press': press, 'open': open_window, 'openPlanetary': open_planetary,
                               'openIndustry': open_industry, 'updateHulls': update_hulls}


def install_menu():
    if not REFINERY_TYPES and not PLANETARY and not INDUSTRY:
        return

    def attempt():
        import blue
        for tries in range(90):
            try:
                patch_space_menu()
                log('deployable entries added to the space menu')
                return
            except Exception:
                if tries in (0, 89):
                    log_once('menu %d' % tries, 'space menu patch (try %d)' % (tries + 1))
            blue.pyos.synchro.SleepWallclock(2000)

    import uthread
    uthread.new(attempt)


try:
    install()
except Exception:
    log_once('install', 'install')

try:
    install_menu()
except Exception:
    log_once('install menu', 'install menu')

try:
    install_hulls()
except Exception:
    log_once('install hulls', 'install hulls')
