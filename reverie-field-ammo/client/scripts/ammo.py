# -*- coding: utf-8 -*-
# Reverie's Field Ammunition, the client's half (Python 2.7). The server sends this at login
# through Reverie's login scripts, after a preamble that sets REVERIE_DATA (this mod's clientData
# from defs/layer.js): {groupID, schematics: [typeIDs]}.
#
#   - The Munitions Field Assembler's right-click menu gains "Design Ammunition", through the menu
#     extras the Field Assemblers script keeps on sys._reverie_assemblers.
#   - That opens the Ammunition Workbench, laid out as Reverie's Modify Module window is: the kinds
#     of ammunition and their sizes down the left, a stage with what one batch takes on tiles, the
#     round in a ring and its numbers on cards, "Load Design" beneath it, and tabs below for the
#     parts the pilot knows (with a search), the attributes and the materials. Everything shown
#     comes from ReverieAmmoBench on dynamicItemService, asked again at each pick and whenever the
#     pilot's items change.
#   - An ammunition schematic's menu gains "Learn Schematic" (ReverieAmmoLearn).
#
# The window uses EVE's label classes and theme colours and shows numbers only. Errors go to the
# client log under "reverie.ammo" and never reach the player. STATE['hooks'] lets the client agent
# drive the window.
import sys
import json
import logging

_log = logging.getLogger('reverie.ammo')

try:
    _DATA = REVERIE_DATA
except NameError:
    _DATA = {}

STATE = getattr(sys, '_reverie_ammo', None)
if STATE is None:
    STATE = {'generation': 0}
    sys._reverie_ammo = STATE

SCHEMATIC_TYPES = set(int(t) for t in (_DATA.get('schematics') or []))
WINDOW_ID = 'ReverieAmmoWorkbench'
WINDOW_ICON = 'res:/UI/Texture/WindowIcons/industry.png'
ASSEMBLER_KIND = 'munitions'
LEARN_LABEL = u'Learn Schematic'
DESIGN_LABEL = 'Design Ammunition'

_warned = set()


def log(message):
    try:
        _log.warning('[reverie.ammo] %s', message)
    except Exception:
        pass


def log_once(key, where):
    if key in _warned:
        return
    _warned.add(key)
    try:
        _log.exception('[reverie.ammo] %s failed', where)
    except Exception:
        pass


# ------------------------------------------------------------------ server

def call(name, *args):
    """One of the mod's calls on dynamicItemService, answered as JSON text."""
    try:
        raw = getattr(sm.RemoteSvc('dynamicItemService'), name)(*args)
        if isinstance(raw, str):
            raw = raw.decode('utf-8')
        return json.loads(raw)
    except Exception:
        log_once('call ' + name, 'server call %s' % name)
        return {'ok': False, 'message': u'The workbench did not answer.'}


def notify(text):
    """A floating notice, shown the way the client shows a server's CustomNotify."""
    def show():
        from eveexceptions import UserError
        raise UserError('CustomNotify', {'notify': text})
    try:
        import uthread
        uthread.new(show)
    except Exception:
        log_once('notify', 'notify')


def assemblers_state():
    state = getattr(sys, '_reverie_assemblers', None)
    if state is None:
        state = {}
        sys._reverie_assemblers = state
    return state


def refresh_assemblers():
    try:
        api = assemblers_state().get('api') or {}
        if api.get('fetch_soon'):
            api['fetch_soon'](0.2)
    except Exception:
        log_once('refresh assemblers', 'refresh assemblers')


# ------------------------------------------------------------------ menus

def ammo_menu_extra(module_id, kind, view):
    if (kind or {}).get('key') != ASSEMBLER_KIND:
        return []
    return [(DESIGN_LABEL, WorkbenchOpen, (int(module_id),))]


def install_menu_extra():
    state = assemblers_state()
    extras = [extra for extra in (state.get('menuExtras') or []) if getattr(extra, '__name__', '') != 'ammo_menu_extra']
    extras.append(ammo_menu_extra)
    state['menuExtras'] = extras


def learn(item_id):
    def run():
        reply = call('ReverieAmmoLearn', int(item_id))
        notify(reply.get('message') or u'The schematic could not be learned.')
        if reply.get('ok'):
            WorkbenchReload()
    import uthread
    uthread.new(run)


def entry_label(entry):
    """A menu entry's label. Most entries are lists that start with it, but some are objects
    (a GM's "GM / WM Extras" is a MenuEntryData), which cannot be indexed."""
    try:
        return entry[0]
    except Exception:
        return getattr(entry, 'text', None)


def patch_item_menu():
    from eve.client.script.ui.services.menusvc import MenuSvc
    current = MenuSvc.__dict__['_InvItemMenu']
    original = getattr(current, 'reverie_ammo_original', None) or current

    def _InvItemMenu(self, invItem, viewOnly, unparsed=0, allInvItems=None):
        entries = original(self, invItem, viewOnly, unparsed, allInvItems)
        try:
            if viewOnly or (allInvItems and len(allInvItems) > 1):
                return entries
            if int(invItem.typeID) in SCHEMATIC_TYPES and invItem.ownerID == session.charid:
                # Another mod's wrapper may sit between two copies of this one after a second login.
                if not any(entry_label(entry) == LEARN_LABEL for entry in entries):
                    entries.append([LEARN_LABEL, learn, (invItem.itemID,)])
        except Exception:
            log_once('_InvItemMenu', '_InvItemMenu')
        return entries

    _InvItemMenu.reverie_ammo_original = original
    # Kept so that a mod which unwraps to "evejs_original" still finds the client's own function.
    inner = getattr(original, 'evejs_original', None)
    if inner is not None:
        _InvItemMenu.evejs_original = inner
    MenuSvc._InvItemMenu = _InvItemMenu


# ------------------------------------------------------------------ the window

UI_ERROR = None
try:
    from carbonui import uiconst
    from carbonui.primitives.container import Container
    from carbonui.primitives.containerAutoSize import ContainerAutoSize
    from carbonui.primitives.fill import Fill
    from carbonui.control.window import Window
    from carbonui.control.button import Button
    from carbonui.control.scrollContainer import ScrollContainer
    from eve.client.script.ui.control import eveLabel
except Exception as _error:
    UI_ERROR = _error
    log('ui unavailable: %r' % (_error,))


def color_of(read, fallback):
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


COLOR_TEXT = color_of(lambda: _text_color('NORMAL'), (1.0, 1.0, 1.0, 0.75))
COLOR_BRIGHT = color_of(lambda: _text_color('HIGHLIGHT'), (1.0, 1.0, 1.0, 0.9))
COLOR_DIM = color_of(lambda: _text_color('SECONDARY'), (1.0, 1.0, 1.0, 0.5))
COLOR_ACCENT = color_of(lambda: _theme_color('THEME_ACCENT'), (0.345, 0.655, 0.749, 1.0))
COLOR_SHORT = color_of(lambda: _text_color('DANGER'), (1.0, 0.271, 0.294, 1.0))
COLOR_LINE = (1.0, 1.0, 1.0, 0.10)
COLOR_PANEL = (0.0, 0.0, 0.0, 0.25)
COLOR_WARN = color_of(lambda: _text_color('WARNING'), (0.953, 0.565, 0.345, 1.0))
SIDE_WIDTH = 230
STAGE_HEIGHT = 336
TILE = 56
PART_ROW = 52
MATERIAL_LEFT = 400  # where a schematic's materials start on its row
MATERIAL_CHIP = 230  # the width one material takes there
# The stage's drawing of the round: the canvas, the round's box in it and a part's callout.
DIAGRAM = (440, 236)
DIAGRAM_ROUND = (320, 112)
CALLOUT = (200, 40)
# Two colours tell the halves of the window apart at a glance: the stage is the blueprint of the
# round being made, in a blueprint's light blue, and the list beneath it is schematics, in the
# gold of a schematic.
COLOR_BLUEPRINT = (0.55, 0.80, 1.0, 1.0)
COLOR_SCHEMATIC = (1.0, 0.76, 0.28, 1.0)
COLOR_STAGE = (0.10, 0.24, 0.40, 0.35)
COLOR_WIRE = COLOR_BLUEPRINT[:3] + (0.55,)
# How each kind of round is drawn, lying on its side with its nose to the right. Every slot has
# the outlines of its section, in units of the round's box (x from 0 to 1 along its length, y from
# -0.5 to 0.5 across it), and the point where its callout's line ends: x, and how far from the
# round's axis. The keys are the families' and slots' own (defs/catalog.js, checked by the tests).


def ring_points(x, radius, count):
    """A ring of `count` corners around (x, 0), `radius` pixels across in both directions, in the
    round's units. The box is wider than it is tall, so the two axes scale apart."""
    import math
    turn = 2.0 * math.pi / count
    return tuple((x + radius * math.cos(turn * step) / DIAGRAM_ROUND[0],
                  radius * math.sin(turn * step) / DIAGRAM_ROUND[1]) for step in range(count))


ROUND_SHAPES = {
    'missile': {
        'thruster': {'at': (0.07, 0.22),
                     'loops': (((0.0, -0.30), (0.13, -0.18), (0.13, 0.18), (0.0, 0.30)),
                               ((0.04, -0.26), (0.04, 0.26)))},
        'casing': {'at': (0.45, 0.20),
                   'loops': (((0.13, -0.20), (0.62, -0.20), (0.62, 0.20), (0.13, 0.20)),
                             ((0.15, -0.20), (0.10, -0.48), (0.24, -0.48), (0.34, -0.20)),
                             ((0.15, 0.20), (0.10, 0.48), (0.24, 0.48), (0.34, 0.20)))},
        'warhead': {'at': (0.72, 0.20),
                    'loops': (((0.62, -0.20), (0.82, -0.20), (0.82, 0.20), (0.62, 0.20)),
                              ((0.66, -0.12), (0.78, -0.12), (0.78, 0.12), (0.66, 0.12)))},
        'seeker': {'at': (0.93, 0.14),
                   'loops': (((0.82, -0.20), (0.91, -0.17), (1.0, -0.04), (1.0, 0.04), (0.91, 0.17), (0.82, 0.20)),
                             ((0.91, -0.17), (0.91, 0.17)))},
    },
    'projectile': {
        'cartridge': {'at': (0.12, 0.28),
                      'loops': (((0.0, -0.34), (0.04, -0.34), (0.04, -0.28), (0.60, -0.28), (0.66, -0.20),
                                 (0.66, 0.20), (0.60, 0.28), (0.04, 0.28), (0.04, 0.34), (0.0, 0.34)),)},
        'charge': {'at': (0.36, 0.18),
                   'loops': (((0.10, -0.18), (0.56, -0.18), (0.56, 0.18), (0.10, 0.18)),)},
        'filler': {'at': (0.84, 0.17),
                   'loops': (((0.66, -0.20), (0.80, -0.20), (0.94, -0.10), (1.0, 0.0), (0.94, 0.10), (0.80, 0.20),
                              (0.66, 0.20)),
                             ((0.72, -0.10), (0.86, -0.10), (0.86, 0.10), (0.72, 0.10)))},
    },
    # A hybrid charge is a squat canister, not a pointed round: the jacket is the canister and
    # its two end caps, the sabot is the pair of bands around it, and the core sits in the middle.
    'hybrid': {
        'sabot': {'at': (0.30, 0.50),
                  'loops': (((0.27, -0.50), (0.33, -0.50), (0.33, 0.50), (0.27, 0.50)),
                            ((0.67, -0.50), (0.73, -0.50), (0.73, 0.50), (0.67, 0.50)))},
        'core': {'at': (0.50, 0.24),
                 'loops': (((0.40, -0.12), (0.44, -0.24), (0.56, -0.24), (0.60, -0.12), (0.60, 0.12), (0.56, 0.24),
                            (0.44, 0.24), (0.40, 0.12)),
                           ((0.45, -0.08), (0.55, -0.08), (0.55, 0.08), (0.45, 0.08)))},
        'jacket': {'at': (0.78, 0.42),
                   'loops': (((0.20, -0.42), (0.80, -0.42), (0.80, 0.42), (0.20, 0.42)),
                             ((0.16, -0.30), (0.20, -0.30), (0.20, 0.30), (0.16, 0.30)),
                             ((0.80, -0.30), (0.84, -0.30), (0.84, 0.30), (0.80, 0.30)))},
    },
    # A frequency crystal is seen face on: a ring for the mount with a lug on either side, the
    # cut lattice inside it, and the dopant at its centre. The points come from ring_points.
    'crystal': {
        'mount': {'at': (0.345, 0.16),
                  'loops': (ring_points(0.5, 54, 16),
                            ((0.29, -0.10), (0.335, -0.10), (0.335, 0.10), (0.29, 0.10)),
                            ((0.665, -0.10), (0.71, -0.10), (0.71, 0.10), (0.665, 0.10)))},
        'dopant': {'at': (0.50, 0.12),
                   'loops': (ring_points(0.5, 14, 6),)},
        'lattice': {'at': (0.55, 0.25),
                    'loops': (ring_points(0.5, 40, 6),) + tuple(
                        (inner, outer) for inner, outer in zip(ring_points(0.5, 14, 6), ring_points(0.5, 40, 6)))},
    },
}
VALUE_COLUMN = 110  # the right edge of the first value column, from the row's right
CHANGE_COLUMN = 90  # the width of the Change column, when a table has one
# Built from its number: the server sends this script as text and the client compiles it without
# the coding line, so a character outside ASCII in a literal would arrive garbled.
MINUS = unichr(0x2212)
# The Industry window's input tiles and the Mutate Item window's ring, as Reverie's Modify Module
# window uses them. The textures are white and take their colour from the window.
RING = 'res:/UI/Texture/classes/DynamicItem/bgCircle.png'
RING_GLOW = 'res:/UI/Texture/classes/DynamicItem/bgGlowRing.png'
SLOT_BG = 'res:/UI/Texture/classes/DynamicItem/inputBackground.png'
TILE_BG = 'res:/UI/Texture/Classes/Industry/Input/bg.png'
TILE_SHORT = 'res:/UI/Texture/Classes/Industry/Input/bgNotReady.png'
TILE_VALUE = 'res:/UI/Texture/Classes/Industry/Input/valueBg.png'


def label(name, fallback='EveLabelMedium'):
    try:
        return getattr(eveLabel, name)
    except Exception:
        return getattr(eveLabel, fallback)


def text(parent, value, cls='EveLabelMedium', color=None, align=None, **kw):
    return label(cls)(parent=parent, text=value, align=uiconst.TOPLEFT if align is None else align,
                      color=COLOR_TEXT if color is None else color, state=uiconst.UI_DISABLED, **kw)


def para(parent, value, color=None, **kw):
    return label('EveLabelMedium')(parent=parent, text=value, align=uiconst.TOTOP,
                                   color=COLOR_TEXT if color is None else color, state=uiconst.UI_NORMAL, **kw)


def header(parent, value):
    """A section head as carbonui's section Header draws one: a 2 px bar and a title."""
    head = Container(parent=parent, align=uiconst.TOTOP, height=24, padTop=12, padBottom=4, state=uiconst.UI_DISABLED)
    Fill(parent=head, align=uiconst.TOLEFT, width=2, color=(1.0, 1.0, 1.0, 0.75), state=uiconst.UI_DISABLED)
    text(head, value, cls='EveHeaderMedium', color=COLOR_BRIGHT, align=uiconst.CENTERLEFT, left=10)
    return head


def caption(parent, value, **kw):
    """A small upper-case caption, as the Industry window labels its parts."""
    try:
        from eve.client.script.ui.shared.industry.views.industryCaptionLabel import IndustryCaptionLabel
        return IndustryCaptionLabel(parent=parent, text=value, state=uiconst.UI_DISABLED, **kw)
    except Exception:
        return label('EveLabelSmall')(parent=parent, text=value.upper(), color=COLOR_DIM,
                                      state=uiconst.UI_DISABLED, **kw)


def sprite(parent, texturePath, **kw):
    from carbonui.primitives.sprite import Sprite
    kw.setdefault('state', uiconst.UI_DISABLED)
    return Sprite(parent=parent, texturePath=texturePath, **kw)


def icon(parent, typeID, size, **layout):
    """A type's icon, which shows the type's information when it is hovered or clicked."""
    try:
        if not int(typeID or 0):
            return None
        from eve.client.script.ui.control.itemIcon import ItemIcon
        layout.setdefault('state', uiconst.UI_NORMAL)
        return ItemIcon(parent=parent, typeID=int(typeID), width=size, height=size, **layout)
    except Exception:
        log_once('icon', 'item icon')
        return None


def attr_icon(parent, attr, **layout):
    """The attribute's own icon, as Show Info draws it beside each attribute."""
    try:
        import dogma.data as dogma_data
        iconID = getattr(dogma_data.get_attribute(int(attr)), 'iconID', None)
        if not iconID:
            return None
        from eve.client.script.ui.control import eveIcon
        return eveIcon.Icon(parent=parent, icon=iconID, width=20, height=20, ignoreSize=True,
                            state=uiconst.UI_DISABLED, **layout)
    except Exception:
        log_once('attr icon', 'attribute icon')
        return None


def columns(parent, first, second, third=None):
    """One small header row naming the value columns, so the rows below need no captions."""
    row = Container(parent=parent, align=uiconst.TOTOP, height=16, state=uiconst.UI_DISABLED)
    shift = CHANGE_COLUMN if third else 0
    if third:
        text(row, third, cls='EveLabelSmall', color=COLOR_DIM, align=uiconst.CENTERRIGHT, left=8)
    text(row, second, cls='EveLabelSmall', color=COLOR_DIM, align=uiconst.CENTERRIGHT, left=8 + shift)
    text(row, first, cls='EveLabelSmall', color=COLOR_DIM, align=uiconst.CENTERRIGHT, left=VALUE_COLUMN + shift)
    return row


def amount(value):
    try:
        return u'{:,}'.format(int(value))
    except Exception:
        return unicode(value)


def percent(fraction):
    """A change as a signed percentage, with a decimal only when the change is under one percent."""
    value = abs(float(fraction)) * 100.0
    shown = u'%.1f' % value if value < 0.95 else u'%d' % round(value)
    return u'%s%s%%' % (u'+' if fraction > 0 else MINUS, shown)


def clock(seconds):
    seconds = max(0, int(seconds))
    if seconds >= 3600:
        return u'%d:%02d:%02d' % (seconds // 3600, (seconds // 60) % 60, seconds % 60)
    return u'%d:%02d' % (seconds // 60, seconds % 60)


def change_color(stat):
    better = stat.get('better')
    if better is None:
        return COLOR_TEXT
    return COLOR_ACCENT if better else COLOR_SHORT


def show_info(type_id):
    sm.GetService('info').ShowInfo(int(type_id))


def show_info_label():
    """EVE's own "Show Info" menu entry, so it sits and reads as it does on an item."""
    try:
        from menu import MenuLabel
    except Exception:
        return u'Show Info'
    return MenuLabel('UI/Commands/ShowInfo')


def WorkbenchOpen(module_id):
    if UI_ERROR is not None:
        return
    window = WorkbenchWindow.GetIfOpen(windowID=WINDOW_ID)
    if window is not None:
        window.ShowModule(module_id)
        try:
            window.Maximize()
        except Exception:
            pass
    else:
        WorkbenchWindow.Open(windowID=WINDOW_ID, moduleID=module_id)


def WorkbenchReload():
    if UI_ERROR is not None:
        return
    window = WorkbenchWindow.GetIfOpen(windowID=WINDOW_ID)
    if window is not None:
        window.Reload()


if UI_ERROR is None:
    # The Ammunition Workbench, laid out as Reverie's Modify Module window is (after the client's
    # Industry window): the kinds of ammunition and their sizes down the left, a stage with what one
    # batch takes on tiles running into a ring with the round at its centre and the round's numbers
    # on cards to the right, the button beneath it, and tabs below for the parts, the attributes and
    # the materials. It shows numbers only: values, the plain round's values and signed changes.
    class WorkbenchWindow(Window):
        default_windowID = WINDOW_ID
        default_name = WINDOW_ID
        default_caption = u'Ammunition Workbench'
        default_width = 1200
        default_height = 760
        default_minSize = (1100, 640)
        default_isStackable = False
        default_iconNum = WINDOW_ICON

        __notifyevents__ = ['OnItemChange']

        def ApplyAttributes(self, attributes):
            super(WorkbenchWindow, self).ApplyAttributes(attributes)
            self.moduleID = int(attributes.get('moduleID') or 0)
            self.info = None
            self.selection = None
            # The parts last chosen for each kind of ammunition, so that looking at another kind
            # and coming back loses nothing.
            self.partsOf = {}
            self.busy = False
            self.again = False
            self.reloadPending = False
            # The slot whose schematics the list shows.
            self.slotIndex = 0
            self.button = None
            # How many batches the next load asks for. None until the server has said what the
            # module is set to.
            self.batches = None
            self.batchEdit = None
            try:
                self.SetMinSize(self.default_minSize)
            except Exception:
                pass
            content = self.content
            side = Container(parent=content, align=uiconst.TOLEFT, width=SIDE_WIDTH)
            Fill(parent=Container(parent=content, align=uiconst.TOLEFT, width=1, state=uiconst.UI_DISABLED),
                 align=uiconst.TOALL, color=COLOR_LINE, state=uiconst.UI_DISABLED)
            Container(parent=content, align=uiconst.TOLEFT, width=10, state=uiconst.UI_DISABLED)
            caption(side, u'Ammunition', align=uiconst.TOTOP, padBottom=6, padTop=4)
            self.sideList = ScrollContainer(parent=side, align=uiconst.TOALL, padRight=8)
            self.headBar = Container(parent=content, align=uiconst.TOTOP, height=48, padBottom=6)
            self.stage = Container(parent=content, align=uiconst.TOTOP, height=STAGE_HEIGHT, bgColor=COLOR_STAGE)
            self.tabs = None
            self.panels = {}
            body = Container(parent=content, align=uiconst.TOALL, padTop=8)
            for key in ('parts', 'attributes', 'materials'):
                self.panels[key] = Container(parent=body, align=uiconst.TOALL, padTop=4)
            try:
                from carbonui.control.tabGroup import TabGroup
                self.tabs = TabGroup(parent=body, align=uiconst.TOTOP, idx=0, groupID='reverieAmmoTabs')
                self.tabs.AddTab(u'Schematics', self.panels['parts'], tabID='parts')
                self.tabs.AddTab(u'Attributes', self.panels['attributes'], tabID='attributes')
                self.tabs.AddTab(u'Materials', self.panels['materials'], tabID='materials')
                self.tabs.AutoSelect()
            except Exception:
                log_once('tabs', 'workbench tabs')
            # The schematics the pilot knows for the slot chosen on the stage's drawing.
            self.partHead = Container(parent=self.panels['parts'], align=uiconst.TOTOP, height=26, padTop=4,
                                      state=uiconst.UI_DISABLED)
            self.partList = ScrollContainer(parent=self.panels['parts'], align=uiconst.TOALL)
            self.attrScroll = ScrollContainer(parent=self.panels['attributes'], align=uiconst.TOALL)
            self.materialScroll = ScrollContainer(parent=self.panels['materials'], align=uiconst.TOALL)
            try:
                sm.RegisterNotify(self)
            except Exception:
                log_once('notify events', 'workbench notify events')
            self.Reload()

        # -------------------------------------------------- data

        def OnItemChange(self, item, *args):
            """Materials arriving in the holds or leaving them change what the window shows, so it
            reloads, once for a burst of changes."""
            if getattr(item, 'ownerID', None) != session.charid:
                return
            self.ReloadSoon()

        def ReloadSoon(self):
            if self.destroyed:
                try:
                    sm.UnregisterNotify(self)
                except Exception:
                    pass
                return
            if self.reloadPending:
                return
            self.reloadPending = True

            def later():
                import blue
                blue.pyos.synchro.SleepWallclock(500)
                self.reloadPending = False
                if not self.destroyed:
                    self._Reload()
            import uthread
            uthread.new(later)

        def ShowModule(self, module_id):
            if int(module_id) != self.moduleID:
                self.moduleID = int(module_id)
                self.selection = None
                self.partsOf = {}
            self.Reload()

        def Reload(self):
            import uthread
            uthread.new(self._Reload)

        def _Reload(self):
            if getattr(self, 'destroyed', False):
                return
            if self.busy:
                # A pick made while the server was being asked is asked about next.
                self.again = True
                return
            self.busy = True
            try:
                while True:
                    self.again = False
                    reply = call('ReverieAmmoBench', self.moduleID, json.dumps(self.selection) if self.selection else '')
                    if not self.again:
                        break
            finally:
                self.busy = False
            if getattr(self, 'destroyed', False):
                return
            self.info = reply
            if reply.get('ok'):
                self.selection = reply.get('selection')
                self.partsOf[self.selection.get('family')] = list(self.selection.get('parts') or [])
            try:
                self.Build()
            except Exception:
                log_once('build', 'workbench build')

        def Family(self, key=None):
            wanted = key or (self.selection or {}).get('family')
            for family in (self.info or {}).get('families') or []:
                if family.get('key') == wanted:
                    return family
            return None

        def Round(self):
            return (self.info or {}).get('round') or {}

        def Lines(self):
            """What one batch takes: the Tech I rounds it is rebuilt from, then the materials."""
            round_info = self.Round()
            lines = []
            if round_info.get('input'):
                lines.append(round_info.get('input'))
            lines.extend(round_info.get('bill') or [])
            return lines

        def Short(self):
            return any(int(line.get('have') or 0) < int(line.get('quantity') or 0) for line in self.Lines())

        # -------------------------------------------------- picks

        def PickRound(self, family_key, size_key=None):
            """Chooses a kind of ammunition and a size. The parts are the ones last chosen for that
            kind, or else the first part the pilot knows in each slot."""
            family = self.Family(family_key)
            if family is None:
                return
            sizes = [size.get('key') for size in family.get('sizes') or []]
            current = self.selection or {}
            if size_key not in sizes:
                size_key = current.get('size') if current.get('family') == family_key else None
            if size_key not in sizes:
                size_key = sizes[0] if sizes else None
            parts = self.partsOf.get(family_key)
            if not parts:
                parts = []
                for slot in family.get('slots') or []:
                    known = [part for part in slot.get('parts') or [] if part.get('known')]
                    parts.append((known or slot.get('parts'))[0].get('key'))
            if current.get('family') != family_key:
                self.slotIndex = 0
            self.selection = {'family': family_key, 'size': size_key, 'parts': list(parts)}
            self.Reload()

        def PickFamily(self, key):
            self.PickRound(key)

        def PickSize(self, key):
            if self.selection:
                self.PickRound(self.selection.get('family'), key)

        def PickPart(self, index, key):
            if self.selection:
                parts = list(self.selection.get('parts') or [])
                if index < len(parts) and parts[index] != key:
                    parts[index] = key
                    self.selection = dict(self.selection, parts=parts)
                    self.partsOf[self.selection.get('family')] = parts
                    self.Reload()

        def MostBatches(self):
            return max(1, int((self.info or {}).get('mostBatches') or 1000))

        def Batches(self):
            """The batches the next load asks for: what the pilot typed, else what the module is
            set to, else one."""
            if self.batches is None:
                loaded = (self.info or {}).get('loaded') or {}
                return min(self.MostBatches(), max(1, int(loaded.get('batches') or 1)))
            return self.batches

        def OnBatches(self, *args):
            try:
                value = int(self.batchEdit.GetValue())
            except Exception:
                return
            self.batches = min(self.MostBatches(), max(1, value))

        def SetBatches(self, value):
            """Sets the field as typing in it does (the agent's hook)."""
            self.batches = min(self.MostBatches(), max(1, int(value)))
            if self.batchEdit is not None:
                try:
                    self.batchEdit.SetValue(self.batches)
                except Exception:
                    log_once('set batches', 'workbench batches field')

        def LoadDesign(self):
            def run():
                self.OnBatches()
                reply = call('ReverieAmmoLoad', self.moduleID, json.dumps(dict(self.selection or {}, batches=self.Batches())))
                notify(reply.get('message') or u'The design could not be loaded.')
                refresh_assemblers()
                self._Reload()
            import uthread
            uthread.new(run)

        def ShowSlot(self, index):
            """Chooses the slot whose schematics the list shows."""
            if int(index) != self.slotIndex:
                self.slotIndex = int(index)
                try:
                    self.BuildStage()
                    self.BuildParts()
                except Exception:
                    log_once('slot', 'workbench slot list')

        # -------------------------------------------------- building

        def Build(self):
            info = self.info or {}
            if not info.get('ok'):
                for part in (self.sideList, self.headBar, self.stage, self.partHead, self.partList,
                             self.attrScroll, self.materialScroll):
                    part.Flush()
                para(self.stage, info.get('message') or u'The workbench is not available.', padTop=12, padLeft=12,
                     padRight=12)
                return
            self.BuildSide()
            self.BuildHeader()
            self.BuildStage()
            self.BuildParts()
            self.BuildAttributes()
            self.BuildMaterials()

        def BuildSide(self):
            """Every kind of ammunition under a bar of its own with its sizes beneath, the chosen
            size marked with an accent edge."""
            parent = self.sideList
            parent.Flush()
            selection = self.selection or {}
            for family in (self.info or {}).get('families') or []:
                head = Container(parent=parent, align=uiconst.TOTOP, height=24, padTop=4, bgColor=COLOR_PANEL,
                                 state=uiconst.UI_DISABLED)
                text(head, family.get('label') or u'', cls='EveLabelMediumBold', color=COLOR_BRIGHT,
                     align=uiconst.CENTERLEFT, left=8)
                for size in family.get('sizes') or []:
                    chosen = family.get('key') == selection.get('family') and size.get('key') == selection.get('size')
                    self.BuildSideRow(parent, family.get('key'), size, chosen)

        def BuildSideRow(self, parent, family_key, size, chosen):
            row = Container(parent=parent, align=uiconst.TOTOP, height=36, padTop=1, state=uiconst.UI_NORMAL)
            if chosen:
                Fill(parent=Container(parent=row, align=uiconst.TOLEFT_NOPUSH, width=3, state=uiconst.UI_DISABLED),
                     align=uiconst.TOALL, color=COLOR_ACCENT, state=uiconst.UI_DISABLED)
            icon(row, size.get('typeID'), 32, align=uiconst.CENTERLEFT, left=8, state=uiconst.UI_DISABLED)
            label('EveLabelMedium')(parent=row, text=size.get('name') or u'', align=uiconst.CENTERLEFT, left=46,
                                    width=SIDE_WIDTH - 64, maxLines=2, state=uiconst.UI_DISABLED,
                                    color=COLOR_BRIGHT if chosen else COLOR_TEXT)
            if chosen:
                Fill(parent=row, align=uiconst.TOALL, color=COLOR_ACCENT[:3] + (0.15,), state=uiconst.UI_DISABLED)
            over = Fill(parent=row, align=uiconst.TOALL, color=(1.0, 1.0, 1.0, 0.05), state=uiconst.UI_DISABLED)
            over.Hide()
            size_key = size.get('key')
            row.OnClick = lambda *args: self.PickRound(family_key, size_key)
            row.OnMouseEnter = lambda *args: over.Show()
            row.OnMouseExit = lambda *args: over.Hide()

        def BuildHeader(self):
            round_info = self.Round()
            self.headBar.Flush()
            icon(self.headBar, round_info.get('typeID'), 48, align=uiconst.CENTERLEFT)
            text(self.headBar, round_info.get('name') or u'', cls='EveCaptionSmall', color=COLOR_BRIGHT,
                 align=uiconst.CENTERLEFT, left=60)
            loaded = (self.info or {}).get('loaded')
            if loaded:
                # The design the assembler holds now, which stays until another is loaded.
                box = ContainerAutoSize(parent=self.headBar, align=uiconst.TORIGHT, padRight=10)
                held = ContainerAutoSize(parent=box, align=uiconst.TORIGHT)
                text(held, loaded.get('name') or u'', color=COLOR_TEXT, align=uiconst.CENTERLEFT)
                tag = ContainerAutoSize(parent=box, align=uiconst.TORIGHT, padRight=8)
                caption(tag, u'Loaded Design', align=uiconst.CENTERLEFT)

        def Notice(self):
            info = self.info or {}
            round_info = self.Round()
            if not info.get('enabled'):
                return u'Ammunition designs are switched off on this server.'
            if not int(round_info.get('typeID') or 0):
                return u'This server does not have this round yet. Its client data needs to be applied.'
            if round_info.get('unknown'):
                return u'You have not learned every part of this design.'
            if self.Short():
                return u'Insufficient materials'
            return None

        def BuildStage(self):
            stage = self.stage
            stage.Flush()
            info = self.info or {}
            round_info = self.Round()
            # The strip along the bottom: what stands in the way, and the button.
            strip = Container(parent=stage, align=uiconst.TOBOTTOM, height=48, padLeft=12, padRight=12)
            self.button = Button(parent=strip, label=u'Load Design', align=uiconst.CENTERRIGHT, fixedwidth=140,
                                 func=lambda *args: self.LoadDesign())
            try:
                from carbonui import ButtonVariant
                self.button.variant = ButtonVariant.PRIMARY
            except Exception:
                pass
            # What one job makes and how long it takes, beside the button.
            for title, value, left in ((u'Build Time', clock(round_info.get('timeSeconds') or 0), 164),
                                       (u'Batch Size', amount(round_info.get('batch') or 0), 264)):
                block = Container(parent=strip, align=uiconst.CENTERRIGHT, left=left, width=90, height=36,
                                  state=uiconst.UI_DISABLED)
                caption(block, title, align=uiconst.TOPLEFT)
                text(block, value, cls='EveLabelLarge', color=COLOR_BRIGHT, align=uiconst.TOPLEFT, top=16)
            # How many batches the module builds each time it is activated, as the Industry
            # window's job runs.
            self.batchEdit = None
            try:
                from carbonui.control.singlelineedits.singleLineEditInteger import SingleLineEditInteger
                block = Container(parent=strip, align=uiconst.CENTERRIGHT, left=364, width=84, height=44)
                caption(block, u'Batches', align=uiconst.TOPLEFT)
                self.batchEdit = SingleLineEditInteger(parent=block, align=uiconst.TOPLEFT, top=16, width=72, height=24,
                                                       minValue=1, maxValue=self.MostBatches(),
                                                       setvalue=self.Batches(), OnChange=self.OnBatches)
                self.batchEdit.hint = u'The number of batches the module builds each time you activate it.'
            except Exception:
                log_once('batches', 'workbench batches field')
            notice = self.Notice()
            if notice:
                label('EveLabelMedium')(parent=strip, text=notice, align=uiconst.CENTERLEFT, color=COLOR_WARN,
                                        width=480, state=uiconst.UI_NORMAL)
            # A design can be loaded before its materials are aboard: the assembler asks for them
            # when a job starts.
            if not (round_info.get('ready') and info.get('enabled')):
                try:
                    self.button.Disable()
                except Exception:
                    pass
                self.button.hint = notice or u''
            left = Container(parent=stage, align=uiconst.TOLEFT, width=232, padding=(12, 10, 0, 0))
            right = Container(parent=stage, align=uiconst.TORIGHT, width=330, padding=(0, 10, 10, 0))
            centre = Container(parent=stage, align=uiconst.TOALL)
            self.BuildTiles(left)
            try:
                self.BuildDiagram(centre)
            except Exception:
                log_once('diagram', 'workbench drawing')
            self.BuildOutcome(right)

        def BuildTiles(self, parent):
            caption(parent, u'Materials', align=uiconst.TOTOP, padBottom=8)
            lines = self.Lines()
            rows = (len(lines) + 2) // 3
            holder = parent
            if rows > 3:
                # More than the stage has room for: the tiles scroll, as the Industry window's do.
                holder = ScrollContainer(parent=parent, align=uiconst.TOALL)
            grid = Container(parent=holder, align=uiconst.TOTOP, height=rows * (TILE + 24))
            for index, line in enumerate(lines):
                self.BuildTile(grid, index, line)

        def BuildTile(self, parent, index, line):
            need = int(line.get('quantity') or 0)
            have = int(line.get('have') or 0)
            short = have < need
            tile = Container(parent=parent, align=uiconst.TOPLEFT, width=TILE + 14, height=TILE + 20,
                             left=(index % 3) * (TILE + 16), top=(index // 3) * (TILE + 24), state=uiconst.UI_NORMAL)
            tile.hint = u'%s x %s<br>You have %s.' % (amount(need), line.get('name') or u'', amount(have))
            box = Container(parent=tile, align=uiconst.CENTERTOP, width=TILE, height=TILE, state=uiconst.UI_PICKCHILDREN)
            icon(box, line.get('typeID'), TILE - 8, align=uiconst.CENTER)
            sprite(box, TILE_SHORT if short else TILE_BG, align=uiconst.TOALL,
                   color=(COLOR_SHORT if short else COLOR_ACCENT)[:3] + (0.3,))
            value = Container(parent=tile, align=uiconst.CENTERBOTTOM, width=TILE, height=18, state=uiconst.UI_DISABLED)
            text(value, amount(need), cls='EveLabelSmall', color=COLOR_SHORT if short else COLOR_TEXT,
                 align=uiconst.CENTER)
            sprite(value, TILE_VALUE, align=uiconst.TOALL, color=(1.0, 1.0, 1.0, 0.5))

        def PartOf(self, index):
            """-> the part the design has in a slot."""
            slots = (self.Family() or {}).get('slots') or []
            chosen = list((self.selection or {}).get('parts') or [])
            if index >= len(slots) or index >= len(chosen):
                return {}
            for part in slots[index].get('parts') or []:
                if part.get('key') == chosen[index]:
                    return part
            return {}

        def BuildDiagram(self, parent):
            """The round drawn in outline on its side, one section for each slot. A line runs from
            every section to a callout with the part the design has there, and a click on either
            lists that slot's schematics below. The chosen slot is drawn in the accent colour."""
            from carbonui.primitives.vectorline import VectorLine
            from carbonui.primitives.vectorlinetrace import VectorLineTrace
            family = self.Family() or {}
            slots = family.get('slots') or []
            shapes = ROUND_SHAPES.get(family.get('key')) or {}
            width, height = DIAGRAM
            canvas = Container(parent=parent, align=uiconst.CENTER, width=width, height=height)
            left = (width - DIAGRAM_ROUND[0]) / 2.0
            middle = height / 2.0

            def point(x, y):
                return (left + x * DIAGRAM_ROUND[0], middle + y * DIAGRAM_ROUND[1])

            # Callouts go above and below by turns along the round, so their lines do not cross.
            order = sorted((index for index, slot in enumerate(slots) if slot.get('key') in shapes),
                           key=lambda index: shapes[slots[index].get('key')]['at'][0])
            rows = (order[0::2], order[1::2])
            lines = Container(parent=canvas, align=uiconst.TOALL, state=uiconst.UI_DISABLED)
            areas = []
            for above, row in ((True, rows[0]), (False, rows[1])):
                for place, index in enumerate(row):
                    slot = slots[index]
                    shape = shapes[slot.get('key')]
                    chosen = index == self.slotIndex
                    color = COLOR_BLUEPRINT if chosen else COLOR_WIRE
                    end = point(shape['at'][0], -shape['at'][1] if above else shape['at'][1])
                    if len(row) == 1:
                        x = min(max(end[0] - CALLOUT[0] / 2.0, 0), width - CALLOUT[0])
                    else:
                        x = place * (width - CALLOUT[0]) / float(len(row) - 1)
                    y = 0 if above else height - CALLOUT[1]
                    self.BuildCallout(canvas, index, slot, x, y, chosen)
                    start = (min(max(end[0], x + 14), x + CALLOUT[0] - 14), CALLOUT[1] if above else y)
                    VectorLine(parent=lines, align=uiconst.TOPLEFT, translationFrom=start, translationTo=end,
                               widthFrom=1.0, widthTo=1.0, colorFrom=color, colorTo=color, state=uiconst.UI_DISABLED)
                    for loop in shape['loops']:
                        places = [point(x_, y_) for x_, y_ in loop]
                        xs = [place_[0] for place_ in places]
                        ys = [place_[1] for place_ in places]
                        if len(places) >= 3:
                            # Each outline answers a click by itself, so the gap between two
                            # outlines of one section belongs to whatever is drawn there.
                            areas.append(((max(xs) - min(xs)) * (max(ys) - min(ys)), index, min(xs), min(ys),
                                          max(xs) - min(xs), max(ys) - min(ys)))
                        if len(places) < 3:
                            # A single stroke. A closed trace of two points has no corner to turn
                            # at, and the client draws it as a line across the whole window.
                            VectorLine(parent=lines, align=uiconst.TOPLEFT, translationFrom=places[0],
                                       translationTo=places[-1], widthFrom=1.6 if chosen else 1.0,
                                       widthTo=1.6 if chosen else 1.0, colorFrom=color, colorTo=color,
                                       state=uiconst.UI_DISABLED)
                            continue
                        trace = VectorLineTrace(parent=lines, align=uiconst.TOPLEFT, left=0, top=0, width=width,
                                                height=height, lineWidth=1.6 if chosen else 1.0, isLoop=True,
                                                state=uiconst.UI_DISABLED)
                        for where in places:
                            trace.AddPoint(where, color)
            # A section answers a click as its callout does. The smallest is added first, so a part
            # drawn inside another is the one the pointer finds.
            for area, index, x, y, wide, tall in sorted(areas):
                spot = Container(parent=canvas, align=uiconst.TOPLEFT, left=int(x), top=int(y), width=int(wide) + 1,
                                 height=int(tall) + 1, state=uiconst.UI_NORMAL, idx=0)
                spot.hint = slots[index].get('name') or u''
                spot.OnClick = self.SlotClick(index)

        def SlotClick(self, index):
            return lambda *args: self.ShowSlot(index)

        def BuildCallout(self, parent, index, slot, left, top, chosen):
            part = self.PartOf(index)
            box = Container(parent=parent, align=uiconst.TOPLEFT, left=int(left), top=int(top), width=CALLOUT[0],
                            height=CALLOUT[1], state=uiconst.UI_NORMAL,
                            bgColor=COLOR_BLUEPRINT[:3] + (0.18,) if chosen else COLOR_PANEL)
            if chosen:
                Fill(parent=box, align=uiconst.TOLEFT, width=2, color=COLOR_BLUEPRINT, state=uiconst.UI_DISABLED)
            shows = part.get('typeID') or (self.Round().get('input') or {}).get('typeID')
            icon(box, shows, 32, align=uiconst.CENTERLEFT, left=6, state=uiconst.UI_DISABLED)
            caption(box, slot.get('name') or u'', align=uiconst.TOPLEFT, left=44, top=4)
            label('EveLabelMedium')(parent=box, text=part.get('name') or u'', align=uiconst.TOPLEFT, left=44, top=19,
                                    width=CALLOUT[0] - 48, maxLines=1, state=uiconst.UI_DISABLED,
                                    color=COLOR_BRIGHT if chosen else COLOR_TEXT)
            cost = part.get('cost') or []
            if cost:
                box.hint = u'<br>'.join(u'%s x %s' % (amount(line.get('quantity')), line.get('name') or u'')
                                        for line in cost)
            over = Fill(parent=box, align=uiconst.TOALL, color=(1.0, 1.0, 1.0, 0.05), state=uiconst.UI_DISABLED)
            over.Hide()
            box.OnClick = lambda *args: self.ShowSlot(index)
            box.OnMouseEnter = lambda *args: over.Show()
            box.OnMouseExit = lambda *args: over.Hide()

        def BuildOutcome(self, parent):
            """A card for each of the round's numbers. One that differs from the plain round's
            shows the change and both values."""
            caption(parent, u'Outcome', align=uiconst.TOTOP, padBottom=6)
            stats = self.Round().get('stats') or []
            scroll = ScrollContainer(parent=parent, align=uiconst.TOALL)
            for stat in stats:
                changed = stat.get('better') is not None
                card = Container(parent=scroll, align=uiconst.TOTOP, height=44 if changed else 30, padBottom=4,
                                 bgColor=COLOR_PANEL, state=uiconst.UI_DISABLED)
                if changed:
                    attr_icon(card, stat.get('attr'), align=uiconst.TOPLEFT, left=12, top=6)
                    text(card, stat.get('name') or u'', align=uiconst.TOPLEFT, left=44, top=5)
                    text(card, percent(float(stat.get('delta') or 0)), cls='EveLabelMediumBold',
                         color=change_color(stat), align=uiconst.TOPRIGHT, left=10, top=5)
                    text(card, u'%s  >  %s' % (stat.get('standard') or u'', stat.get('value') or u''), color=COLOR_DIM,
                         align=uiconst.TOPLEFT, left=44, top=23)
                else:
                    attr_icon(card, stat.get('attr'), align=uiconst.CENTERLEFT, left=12)
                    text(card, stat.get('name') or u'', align=uiconst.CENTERLEFT, left=44)
                    text(card, stat.get('value') or u'', cls='EveLabelMediumBold', color=COLOR_BRIGHT,
                         align=uiconst.CENTERRIGHT, left=10)

        # -------------------------------------------------- tabs

        def BuildParts(self):
            """The schematics the pilot knows for the slot chosen on the drawing, each with what it
            changes and everything it takes. The one in the design has an accent edge."""
            parent = self.partList
            parent.Flush()
            self.partHead.Flush()
            slots = (self.Family() or {}).get('slots') or []
            if not slots:
                return
            index = min(max(int(self.slotIndex), 0), len(slots) - 1)
            self.slotIndex = index
            slot = slots[index]
            chosen = list((self.selection or {}).get('parts') or [])
            current = chosen[index] if index < len(chosen) else None
            # One head for the list: the slot, and what the columns of every row hold.
            Fill(parent=self.partHead, align=uiconst.TOLEFT, width=2, color=COLOR_SCHEMATIC, state=uiconst.UI_DISABLED)
            text(self.partHead, u'%s Schematics' % (slot.get('name') or u''), cls='EveHeaderMedium',
                 color=COLOR_SCHEMATIC,
                 align=uiconst.CENTERLEFT, left=10)
            caption(self.partHead, u'Materials', align=uiconst.CENTERLEFT, left=MATERIAL_LEFT)
            row = 0
            for part in slot.get('parts') or []:
                if part.get('known') or part.get('key') == current:
                    self.BuildPartRow(parent, index, part, part.get('key') == current, row % 2 == 1)
                    row += 1
            para(parent, u'More schematics are recovered from the wrecks of NPC ships, in their cargo and by salvaging '
                         u'them. A schematic in your cargo is learned from its right-click menu.',
                 color=COLOR_DIM, padTop=10, padLeft=10, padRight=10)

        def BuildMaterialChip(self, row, place, line):
            """One material of a schematic: its icon and name, and how much a batch takes, which
            is red when the ship's holds have less."""
            need = int(line.get('quantity') or 0)
            have = int(line.get('have') or 0)
            chip = Container(parent=row, align=uiconst.TOPLEFT, left=MATERIAL_LEFT + place * MATERIAL_CHIP, top=0,
                             width=MATERIAL_CHIP - 8, height=PART_ROW, state=uiconst.UI_PICKCHILDREN)
            icon(chip, line.get('typeID'), 32, align=uiconst.CENTERLEFT)
            label('EveLabelMedium')(parent=chip, text=line.get('name') or u'', align=uiconst.TOPLEFT, left=40, top=8,
                                    width=MATERIAL_CHIP - 52, maxLines=1, state=uiconst.UI_DISABLED,
                                    color=COLOR_TEXT)
            count = label('EveLabelMediumBold')(parent=chip, text=amount(need), align=uiconst.TOPLEFT, left=40, top=26,
                                                state=uiconst.UI_NORMAL,
                                                color=COLOR_BRIGHT if have >= need else COLOR_SHORT)
            count.hint = u'Your ship\'s holds have %s.' % amount(have)

        def BuildPartRow(self, parent, index, part, chosen, striped):
            known = bool(part.get('known'))
            cost = part.get('cost') or []
            changes = part.get('changes') or []
            row = Container(parent=parent, align=uiconst.TOTOP, height=PART_ROW, padBottom=2, state=uiconst.UI_NORMAL,
                            bgColor=COLOR_SCHEMATIC[:3] + (0.24 if chosen else (0.13 if striped else 0.09),))
            if chosen:
                Fill(parent=Container(parent=row, align=uiconst.TOLEFT_NOPUSH, width=3, state=uiconst.UI_DISABLED),
                     align=uiconst.TOALL, color=COLOR_SCHEMATIC, state=uiconst.UI_DISABLED)
            # A part is named for its material, and that material's icon stands for it. A stock
            # part is the one the standard round already has, so it shows that round.
            shows = part.get('typeID') or (self.Round().get('input') or {}).get('typeID')
            icon(row, shows, 36, align=uiconst.CENTERLEFT, left=10, state=uiconst.UI_DISABLED)
            color = COLOR_BRIGHT if known else COLOR_DIM
            if changes:
                text(row, part.get('name') or u'', cls='EveLabelMediumBold', color=color, align=uiconst.TOPLEFT,
                     left=58, top=8)
                label('EveLabelMedium')(parent=row, text=u',  '.join(u'%s %s' % (name, value) for name, value in changes),
                                        align=uiconst.TOPLEFT, left=58, top=26, width=MATERIAL_LEFT - 70, maxLines=1,
                                        color=COLOR_TEXT, state=uiconst.UI_DISABLED)
            else:
                text(row, part.get('name') or u'', cls='EveLabelMediumBold', color=color, align=uiconst.CENTERLEFT,
                     left=58)
            # A stock part takes nothing, and its materials are left empty.
            for place, line in enumerate(cost):
                self.BuildMaterialChip(row, place, line)
            # A right-click on a schematic's row gives its menu, as an item's does.
            schematic = part.get('schematicTypeID')
            if schematic:
                row.GetMenu = lambda *args: [(show_info_label(), show_info, (schematic,))]
            if not known:
                row.hint = u'You have not learned the %s Schematic.' % (part.get('name') or u'')
                return
            over = Fill(parent=row, align=uiconst.TOALL, color=(1.0, 1.0, 1.0, 0.05), state=uiconst.UI_DISABLED)
            over.Hide()
            key = part.get('key')
            row.OnClick = lambda *args: self.PickPart(index, key)
            row.OnMouseEnter = lambda *args: over.Show()
            row.OnMouseExit = lambda *args: over.Hide()

        def BuildAttributes(self):
            parent = self.attrScroll
            parent.Flush()
            stats = self.Round().get('stats') or []
            changed = any(stat.get('better') is not None for stat in stats)
            if changed:
                columns(parent, u'Standard', u'Design', u'Change')
            shift = CHANGE_COLUMN if changed else 0
            for stat in stats:
                differs = stat.get('better') is not None
                row = Container(parent=parent, align=uiconst.TOTOP, height=22, state=uiconst.UI_DISABLED)
                attr_icon(row, stat.get('attr'), align=uiconst.CENTERLEFT, left=6)
                text(row, stat.get('name') or u'', align=uiconst.CENTERLEFT, left=30)
                color = change_color(stat)
                if differs:
                    text(row, percent(float(stat.get('delta') or 0)), cls='EveLabelMediumBold', color=color,
                         align=uiconst.CENTERRIGHT, left=8)
                    text(row, stat.get('standard') or u'', color=COLOR_DIM, align=uiconst.CENTERRIGHT,
                         left=VALUE_COLUMN + shift)
                text(row, stat.get('value') or u'', cls='EveLabelMediumBold', color=color, align=uiconst.CENTERRIGHT,
                     left=8 + shift)

        def BuildMaterials(self):
            parent = self.materialScroll
            parent.Flush()
            columns(parent, u'Required', u'In holds')
            for line in self.Lines():
                need = int(line.get('quantity') or 0)
                have = int(line.get('have') or 0)
                row = Container(parent=parent, align=uiconst.TOTOP, height=28, state=uiconst.UI_PICKCHILDREN)
                icon(row, line.get('typeID'), 24, align=uiconst.CENTERLEFT, left=4)
                text(row, line.get('name') or u'', align=uiconst.CENTERLEFT, left=36)
                text(row, amount(have), cls='EveLabelMediumBold', color=COLOR_BRIGHT if have >= need else COLOR_SHORT,
                     align=uiconst.CENTERRIGHT, left=8)
                text(row, amount(need), color=COLOR_TEXT, align=uiconst.CENTERRIGHT, left=VALUE_COLUMN)


# ------------------------------------------------------------------ how a designed missile looks

# Reverie's Missile Rework draws every missile's exhaust, flare and ribbon, and asks this script
# (STATE['look']) whether a missile type has a style of its own. A designed missile answers with
# what its parts do to that look, each number a factor on the rework's own: every designed missile
# has a bright core in its ribbon, a pulse warhead flares and bursts larger, and each thruster
# leaves a ribbon of its own length, width or colour. Without the rework nothing asks.
# One dict for each of a missile's slots in order, by part key (defs/catalog.js, checked by the tests).
ROUND_TYPES = (976000, 985799)
MISSILE_GROUPS = (89, 384, 385, 386, 387, 772)
MISSILE_STYLE = {'core': 0.8}
MISSILE_PART_STYLES = (
    {'EP': {'glow': 1.6, 'impact': 1.35}, 'PP': {'glow': 1.6, 'impact': 1.35},
     'GP': {'glow': 1.6, 'impact': 1.35}, 'NP': {'glow': 1.6, 'impact': 1.35}},
    {'1': {'trailLength': 1.6, 'trailWidth': 1.4, 'flame': 1.5},
     '2': {'trailLength': 2.4, 'trailWidth': 0.8},
     '3': {'exhaust': (0.62, 0.5, 1.0), 'trailLength': 1.3},
     '4': {'trailLength': 0.5, 'smoke': 0.3, 'flame': 0.7},
     '5': {'trailLength': 1.2},
     '6': {'trailLength': 1.4, 'flame': 1.2},
     '7': {'exhaust': (0.45, 0.9, 1.0), 'trailLength': 1.6, 'flame': 1.4}},
    {},
    {'R': {'weave': 0.4}, 'G': {'weave': 1.8}},
)
_styles = {}


def round_look(type_id):
    """-> the style of a designed missile, or None for any other type."""
    type_id = int(type_id)
    if not ROUND_TYPES[0] <= type_id <= ROUND_TYPES[1]:
        return None
    if type_id not in _styles:
        style = None
        try:
            import evetypes
            if evetypes.GetGroupID(type_id) in MISSILE_GROUPS:
                # "Heavy Missile IS-0-T-0": the code is one part key for each slot.
                keys = unicode(evetypes.GetName(type_id)).split(u' ')[-1].split(u'-')
                if len(keys) == len(MISSILE_PART_STYLES):
                    style = dict(MISSILE_STYLE)
                    for table, key in zip(MISSILE_PART_STYLES, keys):
                        for name, value in (table.get(key) or {}).items():
                            if isinstance(value, tuple):
                                style[name] = value
                            else:
                                style[name] = style.get(name, 1.0) * value
        except Exception:
            log_once('round look', 'reading a round\'s parts')
        _styles[type_id] = style
    return _styles[type_id]


STATE['look'] = round_look


# ------------------------------------------------------------------ test hooks

def describe():
    """What the window shows, for the client agent."""
    out = {'schematics': len(SCHEMATIC_TYPES), 'patched': sorted(STATE.get('patched') or []), 'window': None}
    if UI_ERROR is None:
        window = WorkbenchWindow.GetIfOpen(windowID=WINDOW_ID)
        if window is not None:
            out['window'] = {'moduleID': window.moduleID, 'selection': window.selection, 'info': window.info}
    return out


def hook_pick(family=None, size=None, slot=None, part=None):
    window = WorkbenchWindow.GetIfOpen(windowID=WINDOW_ID)
    if window is None:
        return False
    if family is not None:
        window.PickRound(family, size)
    elif size is not None:
        window.PickSize(size)
    elif slot is not None:
        # A slot alone shows its schematics, as a click on the drawing does.
        window.ShowSlot(int(slot))
        if part is not None:
            window.PickPart(int(slot), part)
    return True


def hook_load(batches=None):
    window = WorkbenchWindow.GetIfOpen(windowID=WINDOW_ID)
    if window is None:
        return False
    if batches is not None:
        window.SetBatches(batches)
    window.LoadDesign()
    return True


STATE['hooks'] = {'describe': describe, 'open': WorkbenchOpen, 'pick': hook_pick, 'load': hook_load, 'learn': learn}


# ------------------------------------------------------------------ install

PATCHES = (('menu extra', install_menu_extra), ('item menu', patch_item_menu))


def install():
    generation = STATE.get('generation', 0) + 1
    STATE['generation'] = generation
    STATE['patched'] = set()

    def attempt():
        import blue
        done = STATE['patched']
        tries = -1
        # The script runs at account login and a pilot may wait at character selection for as long
        # as they like, so this keeps trying until everything is in or a newer copy takes over.
        while True:
            tries += 1
            if STATE.get('generation') != generation:
                return
            for name, patch in PATCHES:
                if name in done:
                    continue
                try:
                    patch()
                    done.add(name)
                except Exception:
                    if tries in (0, 119):
                        log_once('%s %d' % (name, tries), '%s patch (try %d)' % (name, tries + 1))
            if len(done) == len(PATCHES):
                log('installed, %d schematics' % len(SCHEMATIC_TYPES))
                return
            blue.pyos.synchro.SleepWallclock(2000)

    import uthread
    uthread.new(attempt)


try:
    if UI_ERROR is None:
        try:
            Window.CloseIfOpen(windowID=WINDOW_ID)
        except Exception:
            pass
    install()
except Exception:
    log_once('install', 'install')
