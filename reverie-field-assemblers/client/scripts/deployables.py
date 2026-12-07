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
import logging

_log = logging.getLogger('reverie.deployables')

try:
    _DATA = REVERIE_DATA
except NameError:
    _DATA = {}

STATE = getattr(sys, '_reverie_deployables', None)
if STATE is None:
    STATE = {}
    sys._reverie_deployables = STATE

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


def install():
    if not ALIAS:
        return
    generation = STATE.get('generation', 0) + 1
    STATE['generation'] = generation

    def attempt():
        import blue
        for tries in range(90):
            if STATE.get('generation') != generation:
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

WINDOW_ID = 'ReverieRefinery'
WINDOW_ICON = 'res:/UI/Texture/WindowIcons/reprocess.png'
POLL_SECONDS = 2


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


def refinery_at(itemID):
    """The refinery's typeID if this ball is one of ours, else None."""
    try:
        bp = builtin('sm').GetService('michelle').GetBallpark()
        slim = bp.GetInvItem(int(itemID)) if bp is not None else None
        typeID = int(getattr(slim, 'typeID', 0) or 0)
        return typeID if typeID in REFINERY_TYPES else None
    except Exception:
        return None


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
            STATE['window_generation'] = STATE.get('window_generation', 0) + 1
            run(self.Poll, STATE['window_generation'])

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
            while not self.destroyed and STATE.get('window_generation') == generation:
                if ticks % POLL_SECONDS == 0:
                    self.Fetch()
                else:
                    self.UpdateLive()
                ticks += 1
                blue.synchro.SleepWallclock(1000)

        def Fetch(self):
            if self.destroyed or not self.itemID:
                return
            reply = call('Refinery', self.itemID)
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
                self.signature = signature
                self.Build(reply)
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

        def BuildBottom(self, parent, data):
            fuelSide = Container(parent=parent, align=uiconst.TOLEFT_PROP, width=0.5, padRight=12, padTop=8)
            cargoSide = Container(parent=parent, align=uiconst.TOALL, padLeft=12, padTop=8)
            caption(fuelSide, u'Fuel', align=uiconst.TOTOP, padBottom=8)
            fuel = list(data.get('fuel') or [])
            numbers = Container(parent=fuelSide, align=uiconst.TOBOTTOM, height=48)
            if data.get('gjPerHour') is not None:
                burn = u'%s GJ per hour' % format_amount(data.get('gjPerHour'))
            else:
                burn = u'%s isotopes per hour' % format_amount(data.get('isotopesPerHour'))
            self.ValueRow(numbers, u'Burn Rate').text = burn
            self.live['fuel'] = self.ValueRow(numbers, u'Lasts')
            if fuel:
                grid = Container(parent=fuelSide, align=uiconst.TOTOP, height=TILE + 24)
                for index, row in enumerate(fuel[:4]):
                    hint = u'%s x %s' % (format_amount(row.get('quantity')), row.get('name') or u'')
                    tile = self.Tile(grid, 0, row, hint)
                    tile.left = index * (TILE + 16)
            elif data.get('burnsShipFuel'):
                para(fuelSide, u'The refinery burns isotopes or ship fuel from its cargo bay, '
                               u'and the isotopes it refines from ice keep it going.', color=COLOR_WARN)
            else:
                para(fuelSide, u'The refinery burns Helium, Hydrogen, Nitrogen or Oxygen Isotopes from its cargo bay, '
                               u'and the isotopes it refines from ice keep it going.', color=COLOR_WARN)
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
                reply = call('RefineryRun', self.itemID, 0 if self.refinery.get('running') else 1)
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
                open_cargo(self.itemID, data.get('typeID') or refinery_at(self.itemID))
            except Exception:
                log_once('open cargo', 'open cargo')

        def OnDropData(self, dragObj, nodes):
            typeID = (self.refinery or {}).get('typeID') or refinery_at(self.itemID)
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


def patch_space_menu():
    """Adds Open Refinery to the right-click menu of our refineries in space. The wrapper of an
    older load of this script passes straight through, so loading twice never adds it twice."""
    import eve.client.script.ui.services.menusvc as menusvc
    MenuSvc = menusvc.MenuSvc
    generation = STATE.get('menu_generation', 0) + 1
    STATE['menu_generation'] = generation
    current = MenuSvc.CelestialMenu

    def CelestialMenu(self, itemID, *args, **kwargs):
        menu = current(self, itemID, *args, **kwargs)
        if STATE.get('menu_generation') != generation or UI_ERROR is not None:
            return menu
        try:
            slim = kwargs.get('slimItem') if 'slimItem' in kwargs else (args[1] if len(args) > 1 else None)
            typeID = int(getattr(slim, 'typeID', 0) or 0) if slim is not None else (refinery_at(itemID) or 0)
            if typeID in REFINERY_TYPES:
                entry = (u'Open Refinery', lambda *a: open_window(itemID))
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
    return {'open': window is not None, 'window': window.Describe() if window is not None else None,
            'refineryTypes': sorted(REFINERY_TYPES), 'aliases': len(ALIAS)}


def press(control, **kw):
    window = RefineryWindow.GetIfOpen(windowID=WINDOW_ID) if UI_ERROR is None else None
    if control == 'open':
        return open_window(kw.get('itemID'))
    if window is None:
        return {'ok': False, 'message': 'the refinery window is not open'}
    if control == 'run':
        return window.ToggleRunning()
    if control == 'cargo':
        window.OpenCargo()
        return True
    if control == 'close':
        window.Close()
        return True
    return {'ok': False, 'message': 'unknown control %r' % (control,)}


STATE['hooks'] = {'describe': describe, 'press': press, 'open': open_window}


def install_menu():
    if not REFINERY_TYPES:
        return

    def attempt():
        import blue
        for tries in range(90):
            try:
                patch_space_menu()
                log('Open Refinery added to the space menu')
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
