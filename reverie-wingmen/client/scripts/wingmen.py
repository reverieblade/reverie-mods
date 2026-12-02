# -*- coding: utf-8 -*-
# Reverie's Wingmen, the client's half (Python 2.7). The server sends this at login through
# Reverie's login scripts (reverie-core/lib/loginScripts.js); during development it is also run
# in a live client with the client agent's exec, so running it twice must be safe.
#
# What it draws:
#   The HUD row: one card per crew member, in the style of CCP's squadron cards
#   (eve/client/script/ui/inflight/squadrons/fightersHealthGaugeCont.py): the ship's icon in
#   the fighter card art, with shield, armour and hull arcs drawn by CCP's
#   FighterHealthGaugeLine, then the pilot's name, what they are doing, and their distance.
#   Clicking a card selects it, and right-clicking gives its orders. Beside the cards are
#   Launch All, Recall All and a button for the Wingmen window. The row sits to the left of the
#   ship HUD's button cluster and goes when the HUD does.
#   The Wingmen window, from the Neocom: the crew aboard with the ship each one flies from the
#   maintenance bay, and while docked the pilots in the station who can be hired.
#
# The server is asked through ReverieWingmen* calls on dynamicItemService, which answer JSON
# text, and it pushes OnReverieWingmenState whenever the crew changes.
#
# Test hooks: sys._reverie_wingmen['hooks'] has describe() and press(control, **kw), which go
# through the same handlers the buttons and menus use. The client agent's `wingmen` action and
# its client_wingmen tool call them.
import sys
import json
import logging

_log = logging.getLogger('reverie.wingmen')

STATE = getattr(sys, '_reverie_wingmen', None)
if STATE is None:
    STATE = {}
    sys._reverie_wingmen = STATE

WINDOW_ID = 'ReverieWingmen'
NEOCOM_BTN_ID = 'reverieWingmen'
WINDOW_ICON = 'res:/UI/Texture/WindowIcons/fleet.png'
FIGHTER_TEX = 'res:/UI/Texture/classes/ShipUI/Fighters/'

CARD_WIDTH = 96
CARD_HEIGHT = 142
CARD_GAP = 4
GAUGE_SIZE = 86
# The hold meter: a row of DASHES dashes between the gauge and the name.
METER_DASH = 5
METER_GAP = 1
METER_HEIGHT = 3
METER_SPACE = 6
CONTROLS_WIDTH = 92
GAP_LEFT_OF_BUTTONS = 12
DASHES = 10
POLL_SECONDS = 1.0
PLACE_SECONDS = 0.5

_warned = set()


def log(message):
    try:
        _log.warning('[reverie.wingmen] %s', message)
    except Exception:
        pass


def log_once(key, where):
    if key in _warned:
        return
    _warned.add(key)
    try:
        _log.exception('[reverie.wingmen] %s failed', where)
    except Exception:
        pass


def builtin(name):
    import __builtin__
    return getattr(__builtin__, name, None)


def alive(element):
    return element is not None and not getattr(element, 'destroyed', False)


# ------------------------------------------------------------------ server

def call(name, *args):
    try:
        raw = getattr(builtin('sm').RemoteSvc('dynamicItemService'), 'ReverieWingmen' + name)(*args)
        if isinstance(raw, str):
            raw = raw.decode('utf-8')
        return json.loads(raw)
    except Exception:
        log_once('call ' + name, 'server call %s' % name)
        return {'ok': False, 'message': u'Your crew did not answer.'}


def notify(text):
    def show():
        from eveexceptions import UserError
        raise UserError('CustomNotify', {'notify': text})
    try:
        import uthread
        uthread.new(show)
    except Exception:
        log_once('notify', 'notify')


def answer(reply):
    """Shows a refusal, keeps a new state and redraws."""
    if not reply:
        return reply
    if reply.get('ok') is False and reply.get('message'):
        notify(reply['message'])
    elif reply.get('message'):
        STATE['last_message'] = reply['message']
    return reply


def refresh_state():
    reply = call('State')
    if reply.get('ok') is not False:
        set_state(reply)
    return reply


def bind_fleet():
    # The playerbots add-on forms the fleet on the server when a pilot is hired, so the client
    # never runs CreateFleet or accepts an invite and its fleet service keeps no moniker while
    # session.fleetid is set (fleetSvc.UpdateFleetInfoThread then fails on None). This binds it
    # the way OnFleetInvite does.
    try:
        import sys
        sess = builtin('session')
        if not getattr(sess, 'fleetid', None):
            return False
        svc = builtin('sm').GetService('fleet')
        if getattr(svc, 'fleet', None) is not None:
            return False
        module = sys.modules[type(svc).__module__]
        svc.fleet = module.GetFleet(sess.fleetid)
        svc.InitFleet()
        log('bound the fleet service to fleet %s' % (sess.fleetid,))
        return True
    except Exception:
        log_once('bind fleet', 'bind fleet')
        return False


def set_state(state):
    STATE['state'] = state
    bind_fleet()
    try:
        refresh_row(force=True)
    except Exception:
        log_once('row after state', 'row after state')
    try:
        window = WingmenWindow.GetIfOpen(windowID=WINDOW_ID) if UI_ERROR is None else None
        if window is not None:
            window.Reload(state)
    except Exception:
        log_once('window after state', 'window after state')


def crew():
    return list((STATE.get('state') or {}).get('crew') or [])


def crew_member(botID):
    for member in crew():
        if int(member.get('botID') or 0) == int(botID or 0):
            return member
    return None


# ------------------------------------------------------------------ orders (the handlers every button, menu and hook uses)

def do_launch(botID):
    return answer(call('Launch', int(botID)))


def do_order(botID, order, targetID=None):
    if order == 'engage' and not targetID:
        targetID = active_target()
    return answer(call('Order', int(botID), str(order), int(targetID or 0)))


def do_launch_all():
    replies = []
    for member in crew():
        if member.get('state') == 'aboard' and member.get('hullID'):
            replies.append(do_launch(member['botID']))
    return replies


def do_recall_all():
    replies = []
    for member in crew():
        if member.get('state') in ('flying', 'lost'):
            replies.append(do_order(member['botID'], 'return'))
    return replies


def do_hire(botID):
    reply = answer(call('Hire', int(botID)))
    reload_hireable()
    return reply


def do_dismiss(botID):
    reply = answer(call('Dismiss', int(botID)))
    reload_hireable()
    return reply


def do_assign(botID, hullID):
    reply = answer(call('Assign', int(botID), int(hullID or 0)))
    refresh_state()
    return reply


def do_open_window():
    if UI_ERROR is not None:
        return False
    if WingmenWindow.GetIfOpen(windowID=WINDOW_ID) is None:
        WingmenWindow.Open(windowID=WINDOW_ID)
    return True


def reload_hireable():
    window = WingmenWindow.GetIfOpen(windowID=WINDOW_ID) if UI_ERROR is None else None
    if window is not None:
        window.LoadHireable()


def active_target():
    try:
        return builtin('sm').GetService('target').GetActiveTargetID()
    except Exception:
        return None


def run(func, *args):
    import uthread
    uthread.new(func, *args)


# ------------------------------------------------------------------ what the client can see of a wingman

def ball_info(ballID):
    """(shield, armour, hull fractions or None, distance in metres or None)."""
    if not ballID:
        return None, None
    try:
        bp = builtin('sm').GetService('michelle').GetBallpark()
        if bp is None:
            return None, None
        health = None
        state = bp.GetDamageState(int(ballID))
        if state:
            health = tuple(max(0.0, min(1.0, float(part or 0.0))) for part in list(state)[:3])
        distance = None
        ship = getattr(builtin('session'), 'shipid', None)
        if ship and bp.GetBall(int(ballID)) is not None:
            distance = bp.DistanceBetween(ship, int(ballID))
        return health, distance
    except Exception:
        log_once('ball', 'ball info')
        return None, None


def format_distance(metres):
    if metres is None:
        return u''
    metres = max(0.0, float(metres))
    if metres < 10000.0:
        return u'{:,} m'.format(int(round(metres)))
    if metres < 1.0e7:
        return u'{:,.1f} km'.format(metres / 1000.0)
    return u'{:,} km'.format(int(round(metres / 1000.0)))


def format_isk(value):
    try:
        return u'{:,} ISK'.format(int(round(float(value))))
    except Exception:
        return u'%s ISK' % value


# ------------------------------------------------------------------ UI basics

UI_ERROR = None
try:
    from carbonui import uiconst
    from carbonui.primitives.container import Container
    from carbonui.primitives.fill import Fill
    from carbonui.primitives.sprite import Sprite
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


def _fighter_const(name):
    from eve.common.script.mgt import fighterConst
    return getattr(fighterConst, name)


COLOR_TEXT = color_of(lambda: _text_color('NORMAL'), (1.0, 1.0, 1.0, 0.75))
COLOR_BRIGHT = color_of(lambda: _text_color('HIGHLIGHT'), (1.0, 1.0, 1.0, 0.9))
COLOR_DIM = color_of(lambda: _text_color('SECONDARY'), (1.0, 1.0, 1.0, 0.5))
COLOR_LINE = (1.0, 1.0, 1.0, 0.10)
COLOR_PANEL = (0.0, 0.0, 0.0, 0.25)
DASH_LIT = color_of(lambda: _fighter_const('HEALTHY_FIGHTER_SPACE'), (0.6, 0.85, 1.0, 1.0))
DASH_OUT = color_of(lambda: _fighter_const('DEAD_FIGHTER'), (1.0, 1.0, 1.0, 0.15))
DASH_LOW = color_of(lambda: _fighter_const('DAMAGED_FIGHTER_HIGH'), (0.9, 0.2, 0.2, 1.0))
# The hold meter lights as CCP's ring meter for the ore hold does: white, the last dashes orange,
# and every dash orange when the hold is full.
METER_LIT = COLOR_BRIGHT
METER_FULL = color_of(lambda: _text_color('WARNING'), (1.0, 0.6, 0.15, 1.0))
METER_ORANGE_FROM = 0.8
METER_FULL_AT = 0.99


def meter_colors(fraction):
    if fraction is None:
        return [DASH_OUT] * DASHES
    fraction = max(0.0, min(1.0, fraction))
    lit = int(round(fraction * DASHES))
    if fraction >= METER_FULL_AT:
        return [METER_FULL] * DASHES
    out = []
    for index in range(DASHES):
        if index >= lit:
            out.append(DASH_OUT)
        elif float(index + 1) / DASHES > METER_ORANGE_FROM:
            out.append(METER_FULL)
        else:
            out.append(METER_LIT)
    return out


def label_class(name, fallback='EveLabelMedium'):
    try:
        return getattr(eveLabel, name)
    except Exception:
        return getattr(eveLabel, fallback)


def text(parent, value, cls='EveLabelMedium', color=None, align=None, **kw):
    return label_class(cls)(parent=parent, text=value, align=uiconst.TOPLEFT if align is None else align,
                            color=COLOR_TEXT if color is None else color, state=uiconst.UI_DISABLED, **kw)


def header(parent, value):
    head = Container(parent=parent, align=uiconst.TOTOP, height=24, padTop=12, padBottom=4, state=uiconst.UI_DISABLED)
    Fill(parent=head, align=uiconst.TOLEFT, width=2, color=(1.0, 1.0, 1.0, 0.75), state=uiconst.UI_DISABLED)
    text(head, value, cls='EveHeaderMedium', color=COLOR_BRIGHT, align=uiconst.CENTERLEFT, left=10)
    return head


def type_icon(parent, typeID, size, **layout):
    try:
        from eve.client.script.ui.control.itemIcon import ItemIcon
        return ItemIcon(parent=parent, typeID=int(typeID), width=size, height=size, state=uiconst.UI_NORMAL, **layout)
    except Exception:
        log_once('icon', 'item icon')
        return None


def dash_colors(fraction):
    if fraction is None:
        return [DASH_OUT] * DASHES
    lit = int(round(max(0.0, min(1.0, fraction)) * DASHES))
    color = DASH_LOW if fraction < 0.34 else DASH_LIT
    return [color] * lit + [DASH_OUT] * (DASHES - lit)


# ------------------------------------------------------------------ the HUD row

if UI_ERROR is None:
    class WingmanCard(Container):
        default_width = CARD_WIDTH
        default_height = CARD_HEIGHT
        default_align = uiconst.TOPLEFT
        default_state = uiconst.UI_NORMAL

        def ApplyAttributes(self, attributes):
            Container.ApplyAttributes(self, attributes)
            self.botID = int(attributes.get('botID') or 0)
            self.typeID = None
            gauge = Container(parent=self, align=uiconst.CENTERTOP, width=GAUGE_SIZE, height=GAUGE_SIZE,
                              state=uiconst.UI_DISABLED)
            self.arcs = []
            try:
                from eve.client.script.ui.inflight.squadrons.fightersHealthGaugeCont import FighterHealthGaugeLine
                # Shield outermost, then armour, then hull, as the ship HUD orders them.
                for radius in (38, 34, 30):
                    self.arcs.append(FighterHealthGaugeLine(parent=gauge, align=uiconst.CENTER, radius=radius,
                                                            lineWidth=2.0, dashColors=dash_colors(None)))
            except Exception:
                log_once('arcs', 'health arcs')
            Sprite(parent=gauge, align=uiconst.CENTER, width=GAUGE_SIZE, height=GAUGE_SIZE,
                   texturePath=FIGHTER_TEX + 'fighterItemOverlay.png', state=uiconst.UI_DISABLED)
            self.icon = None
            try:
                import trinity
                from eve.client.script.ui.control.eveIcon import Icon
                self.icon = Icon(parent=gauge, align=uiconst.CENTER, width=52, height=52, state=uiconst.UI_DISABLED,
                                 blendMode=1, textureSecondaryPath=FIGHTER_TEX + 'fighterItemMask.png',
                                 spriteEffect=trinity.TR2_SFX_MODULATE)
            except Exception:
                log_once('card icon', 'card icon')
            Sprite(parent=gauge, align=uiconst.CENTER, width=GAUGE_SIZE, height=GAUGE_SIZE,
                   texturePath=FIGHTER_TEX + 'fighterItemUnderlay.png', state=uiconst.UI_DISABLED)
            self.hilite = Sprite(parent=gauge, align=uiconst.CENTER, width=GAUGE_SIZE, height=GAUGE_SIZE,
                                 texturePath=FIGHTER_TEX + 'fighterItemUnderlayOver.png', state=uiconst.UI_DISABLED)
            self.hilite.display = False
            # The hold meter. It takes the mouse only for its hint, "<hold name> NN%" as CCP's ring
            # meter shows, and passes a click on to the card.
            self.meter = Container(parent=self, align=uiconst.CENTERTOP, top=GAUGE_SIZE,
                                   width=DASHES * (METER_DASH + METER_GAP) - METER_GAP, height=METER_SPACE,
                                   state=uiconst.UI_NORMAL)
            self.meter.OnClick = self.OnClick
            self.meter.GetMenu = self.GetMenu
            self.meterDashes = [Fill(parent=self.meter, align=uiconst.TOPLEFT, left=index * (METER_DASH + METER_GAP),
                                     top=(METER_SPACE - METER_HEIGHT) // 2, width=METER_DASH, height=METER_HEIGHT,
                                     color=DASH_OUT, state=uiconst.UI_DISABLED)
                                for index in range(DASHES)]
            self.meterColors = [DASH_OUT] * DASHES
            self.meter.display = False
            self.nameLabel = text(self, u'', cls='EveLabelSmall', color=COLOR_BRIGHT, align=uiconst.CENTERTOP,
                                  top=GAUGE_SIZE + METER_SPACE + 2, maxLines=1)
            self.statusLabel = text(self, u'', cls='EveLabelSmall', align=uiconst.CENTERTOP,
                                    top=GAUGE_SIZE + METER_SPACE + 17)
            self.distanceLabel = text(self, u'', cls='EveLabelSmall', color=COLOR_DIM, align=uiconst.CENTERTOP,
                                      top=GAUGE_SIZE + METER_SPACE + 31)
            self.shown = {}

        def Load(self, member):
            typeID = int(member.get('typeID') or 0)
            if typeID != self.typeID and self.icon is not None:
                # A pilot with no ship shows an empty card, as an empty fighter tube does.
                if typeID:
                    try:
                        self.icon.LoadIconByTypeID(typeID=typeID)
                        self.icon.display = True
                        self.typeID = typeID
                    except Exception:
                        log_once('card type', 'card type icon')
                else:
                    self.icon.display = False
                    self.typeID = 0
            self.nameLabel.text = member.get('name') or u''
            self.statusLabel.text = member.get('status') or u''
            health, distance = ball_info(member.get('ballID'))
            for index, arc in enumerate(self.arcs):
                fraction = health[index] if health else None
                try:
                    arc.UpdateFighterColors(dash_colors(fraction))
                except Exception:
                    log_once('arc %d' % index, 'arc update')
            self.distanceLabel.text = format_distance(distance) if member.get('state') != 'aboard' else u''
            cargo = self.LoadMeter(member.get('cargo'))
            self.hilite.display = self.botID in selection()
            self.shown = {'botID': self.botID, 'name': member.get('name'), 'status': member.get('status'),
                          'state': member.get('state'), 'order': member.get('order'), 'typeID': typeID,
                          'ballID': member.get('ballID'), 'health': list(health) if health else None,
                          'distance': distance, 'cargo': cargo}

        def LoadMeter(self, cargo):
            """Light the hold meter from the server's {name, used, capacity}; hidden without one."""
            try:
                capacity = float((cargo or {}).get('capacity') or 0.0)
            except Exception:
                capacity = 0.0
            if capacity <= 0.0:
                self.meter.display = False
                return None
            fraction = max(0.0, min(1.0, float(cargo.get('used') or 0.0) / capacity))
            colors = meter_colors(fraction)
            if colors != self.meterColors:
                for dash, color in zip(self.meterDashes, colors):
                    dash.color = color
                self.meterColors = colors
            name = cargo.get('name') or u'Cargo Hold'
            self.meter.hint = u'%s %d%%' % (name, int(round(fraction * 100)))
            self.meter.display = True
            return {'name': name, 'fraction': round(fraction, 3), 'hint': self.meter.hint}

        def OnClick(self, *args):
            # Ctrl-click or Shift-click adds a card to the selection or takes it out, as the
            # fighter HUD does; a plain click selects that card alone.
            add = False
            try:
                from carbonui.uicore import uicore
                add = bool(uicore.uilib.Key(uiconst.VK_CONTROL) or uicore.uilib.Key(uiconst.VK_SHIFT))
            except Exception:
                log_once('click keys', 'click modifier keys')
            select(self.botID, add=add)

        def GetMenu(self):
            return card_menu(self.botID)

        def OnMouseEnter(self, *args):
            self.hilite.display = True

        def OnMouseExit(self, *args):
            self.hilite.display = self.botID in selection()


def selection():
    """The botIDs of the selected cards, in the order they were picked."""
    on_row = set(int(m['botID']) for m in row_crew())
    return [int(b) for b in (STATE.get('selection') or []) if int(b) in on_row]


def select(botID, add=False):
    botID = int(botID or 0)
    chosen = selection()
    if add:
        if botID in chosen:
            chosen.remove(botID)
        elif botID:
            chosen.append(botID)
    else:
        chosen = [botID] if botID else []
    STATE['selection'] = chosen
    refresh_row(force=True)
    return chosen


def select_all():
    STATE['selection'] = [int(m['botID']) for m in row_crew()]
    refresh_row(force=True)
    return STATE['selection']


def group_menu(botIDs):
    """Orders for several pilots at once. Each order goes to the pilots it suits: Launch to those
    aboard with a ship, work orders to those flying a ship, Follow and Return to everyone out."""
    members = [m for m in (crew_member(b) for b in botIDs) if m is not None]
    aboard = [m['botID'] for m in members if m.get('state') == 'aboard' and m.get('hullID')]
    flying = [m['botID'] for m in members if m.get('state') == 'flying']
    out = [m['botID'] for m in members if m.get('state') in ('flying', 'lost')]

    def each(func, ids, *args):
        def go():
            return [func(b, *args) for b in ids]
        return go

    entries = []
    if aboard:
        entries.append((u'Launch', run, (each(do_launch, aboard),)))
    if flying:
        entries.append((u'Engage Target', run, (each(do_order, flying, 'engage'),)))
        entries.append((u'Guard Me', run, (each(do_order, flying, 'guard'),)))
        entries.append((u'Mine', run, (each(do_order, flying, 'mine'),)))
        entries.append((u'Salvage Wrecks', run, (each(do_order, flying, 'salvage'),)))
        entries.append((u'Loot Wrecks', run, (each(do_order, flying, 'loot'),)))
        entries.append(None)
    if out:
        entries.append((u'Follow Me', run, (each(do_order, out, 'follow'),)))
        entries.append((u'Return to Ship', run, (each(do_order, out, 'return'),)))
    return entries


def helm_entries(member):
    """The orders for a crew member at the helm of one of your ships. Align and warp are given
    from the right-click menu of the object in space."""
    botID = member['botID']
    entries = [
        (u'Come to Me', run, (do_order, botID, 'helmcome')),
        (u'Hold Position', run, (do_order, botID, 'helmhold')),
    ]
    if member.get('helmCloak'):
        entries.append((u'Drop Cloak', run, (do_order, botID, 'helmuncloak')))
    else:
        entries.append((u'Cloak', run, (do_order, botID, 'helmcloak')))
    entries.append((u'Dock at Nearest Station', run, (do_order, botID, 'helmdock')))
    entries.append(None)
    entries.append((u'Take the Helm Back', run, (do_order, botID, 'helmback')))
    return entries


def card_menu(botID):
    """The orders a card's right-click menu gives, as (label, function, args) entries and
    (label, [entries]) submenus. On a card that is part of a selection of several, the orders go
    to the whole selection."""
    chosen = selection()
    if int(botID or 0) in chosen and len(chosen) > 1:
        entries = group_menu(chosen)
        if entries:
            entries.append(None)
        if len(chosen) < len(row_crew()):
            entries.append((u'Select All', select_all, ()))
        entries.append((u'Clear Selection', select, (0,)))
        entries.append(None)
        entries.append((u'Open Wingmen', do_open_window, ()))
        return entries
    member = crew_member(botID)
    if member is None:
        return []
    entries = []
    everyone = [int(m['botID']) for m in row_crew()]
    if len(everyone) > 1:
        whole = group_menu(everyone)
        if whole:
            entries.append((u'All Wingmen', whole))
            entries.append(None)
    state = member.get('state')
    if state == 'helm':
        entries.extend(helm_entries(member))
    elif state == 'aboard':
        if member.get('hullID'):
            entries.append((u'Launch', run, (do_launch, botID)))
    elif state in ('flying', 'lost'):
        if state == 'flying':
            entries.append((u'Engage Target', run, (do_order, botID, 'engage')))
            entries.append((u'Guard Me', run, (do_order, botID, 'guard')))
            entries.append((u'Mine', run, (do_order, botID, 'mine')))
            entries.append((u'Salvage Wrecks', run, (do_order, botID, 'salvage')))
            entries.append((u'Loot Wrecks', run, (do_order, botID, 'loot')))
            entries.append(None)
        entries.append((u'Follow Me', run, (do_order, botID, 'follow')))
        entries.append((u'Return to Ship', run, (do_order, botID, 'return')))
    if entries and entries[-1] is not None:
        entries.append(None)
    if len(everyone) > 1:
        entries.append((u'Select All', select_all, ()))
    entries.append((u'Open Wingmen', do_open_window, ()))
    return entries


def menu_tree(entries):
    out = []
    for entry in entries:
        if entry is None:
            continue
        if isinstance(entry[1], list):
            out.append({entry[0]: menu_tree(entry[1])})
        else:
            out.append(entry[0])
    return out


def menu_labels(botID):
    return menu_tree(card_menu(botID))


def press_path(entries, path):
    """Presses an entry of a menu given as labels joined by '/', such as 'Guard Me' or
    'All Wingmen/Guard Me'."""
    parts = [p for p in (path or u'').split('/') if p]
    for part in parts:
        found = None
        for entry in entries:
            if entry is not None and entry[0].lower() == part.lower():
                found = entry
                break
        if found is None:
            return {'ok': False, 'message': 'no entry %r; this level has %r' % (part, menu_tree(entries))}
        if isinstance(found[1], list):
            entries = found[1]
            continue
        func, args = found[1], found[2]
        if func is run:
            return args[0](*args[1:])
        return func(*args)
    return {'ok': False, 'message': 'path %r ends at a submenu' % (path,)}


# ------------------------------------------------------------------ the Wingmen entry of the right-click menu in space

CATEGORY_SHIP = 6
CATEGORY_ENTITY = 11
CATEGORY_DRONE = 18
CATEGORY_ASTEROID = 25
CATEGORY_STATION = 3
GROUP_WRECK = 186
GROUP_CARGO_CONTAINER = 12
GROUP_GAS_CLOUD = 711


def slim_of(itemID):
    try:
        ballpark = builtin('sm').GetService('michelle').GetBallpark()
        return ballpark.GetInvItem(itemID) if ballpark is not None else None
    except Exception:
        return None


def target_menu(itemID, slimItem=None):
    """The Wingmen submenu for an object in space, as a list of (label, func, args) entries and
    (label, [entries]) submenus, or [] when it has none."""
    itemID = int(itemID or 0)
    if not itemID or itemID == getattr(builtin('session'), 'shipid', None):
        return []
    members = crew()
    for member in members:
        if int(member.get('ballID') or 0) == itemID and member.get('state') in ('flying', 'lost', 'helm'):
            kept = []
            for entry in card_menu(member['botID']):
                if entry is not None and entry[0] in (u'Open Wingmen', u'Select All', u'Clear Selection'):
                    continue
                if entry is None and (not kept or kept[-1] is None):
                    continue
                kept.append(entry)
            while kept and kept[-1] is None:
                kept.pop()
            return kept
    slim = slimItem or slim_of(itemID)
    categoryID = int(getattr(slim, 'categoryID', 0) or 0)
    groupID = int(getattr(slim, 'groupID', 0) or 0)
    # A crew member at the helm of one of your ships aligns, warps or docks it to this object.
    helm = []
    for member in [m for m in members if m.get('state') == 'helm']:
        ship = member.get('typeName') or u'Ship'
        helm.append((u'Align the %s Here' % ship, run, (do_order, member['botID'], 'helmalign', itemID)))
        helm.append((u'Warp the %s Here' % ship, run, (do_order, member['botID'], 'helmwarp', itemID)))
        if categoryID == CATEGORY_STATION:
            helm.append((u'Dock the %s Here' % ship, run, (do_order, member['botID'], 'helmdock', itemID)))
    flying = [m for m in members if m.get('state') == 'flying']
    if not flying:
        return helm
    if categoryID in (CATEGORY_SHIP, CATEGORY_ENTITY, CATEGORY_DRONE):
        order, label = 'engage', u'Engage'
    elif groupID in (GROUP_WRECK, GROUP_CARGO_CONTAINER):
        order, label = None, None
    elif categoryID == CATEGORY_ASTEROID or groupID == GROUP_GAS_CLOUD:
        order, label = 'mine', u'Mine'
    else:
        return helm

    def every(order):
        def go():
            return [do_order(m['botID'], order, itemID) for m in flying]
        return go

    entries = []
    if order is None:
        entries.append((u'Salvage', run, (every('salvage'),)))
        entries.append((u'Loot', run, (every('loot'),)))
        orders = [('salvage', u'Salvage'), ('loot', u'Loot')]
    else:
        entries.append((label, run, (every(order),)))
        orders = [(order, label)]
    if len(flying) > 1:
        entries.append(None)
        for member in sorted(flying, key=lambda m: m.get('name') or u''):
            sub = [(text_, run, (do_order, member['botID'], name_, itemID)) for name_, text_ in orders]
            entries.append((member.get('name') or u'Wingman', sub))
    if helm:
        entries.append(None)
        entries.extend(helm)
    return entries


def target_menu_labels(itemID):
    def walk(entries):
        out = []
        for entry in entries:
            if entry is None:
                continue
            if isinstance(entry[1], list):
                out.append({entry[0]: walk(entry[1])})
            else:
                out.append(entry[0])
        return out
    return walk(target_menu(itemID))


def press_target_menu(itemID, path):
    """path is the labels below Wingmen, joined by '/', such as 'Engage' or 'Daemi Endashi/Engage'."""
    return press_path(target_menu(itemID), path)


def patch_space_menu():
    """Adds Wingmen to the right-click menu of objects in space. The wrapper of an older load of
    this script passes straight through, so loading twice never adds the entry twice."""
    import eve.client.script.ui.services.menusvc as menusvc
    MenuSvc = menusvc.MenuSvc
    generation = STATE.get('generation')
    current = MenuSvc.CelestialMenu

    def CelestialMenu(self, itemID, *args, **kwargs):
        menu = current(self, itemID, *args, **kwargs)
        if STATE.get('generation') != generation:
            return menu
        try:
            slim = kwargs.get('slimItem') if 'slimItem' in kwargs else (args[1] if len(args) > 1 else None)
            entries = target_menu(itemID, slim)
            if entries:
                entry = (u'Wingmen', entries)
                if isinstance(menu, list):
                    menu.insert(0, entry)
                elif hasattr(menu, 'entrylist'):
                    menu.entrylist.insert(0, entry)
        except Exception:
            log_once('space menu', 'space menu')
        return menu

    CelestialMenu.reverie_wingmen = generation
    MenuSvc.CelestialMenu = CelestialMenu


def hud_parts():
    current = builtin('session')
    if not getattr(current, 'shipid', None) or not getattr(current, 'solarsystemid', None):
        return None, None
    from carbonui.uicore import uicore
    shipui = getattr(uicore.layer, 'shipui', None)
    if not alive(shipui):
        return None, None
    buttons = getattr(shipui, 'hudButtons', None)
    if not alive(buttons):
        return shipui, None
    return shipui, buttons


STATE.setdefault('row', None)
STATE.setdefault('cards', {})
STATE.setdefault('signature', None)
STATE.setdefault('buttons', None)


def row_crew():
    """Crew who live aboard the active ship, who are out flying, who hold the helm of a ship of
    yours, or who live aboard a ship another crew member flies for you."""
    state = STATE.get('state') or {}
    mother = (state.get('mother') or {}).get('itemID')
    return [member for member in crew()
            if member.get('motherID') == mother or member.get('motherFlown')
            or member.get('state') != 'aboard']


def make_row(shipui, members):
    count = max(1, len(members))
    row = Container(name='reverieWingmenRow', parent=shipui, align=uiconst.TOPLEFT,
                    width=count * (CARD_WIDTH + CARD_GAP) + CONTROLS_WIDTH, height=CARD_HEIGHT,
                    state=uiconst.UI_PICKCHILDREN, idx=0)
    controls = Container(parent=row, align=uiconst.TOLEFT, width=CONTROLS_WIDTH, padRight=CARD_GAP,
                         state=uiconst.UI_PICKCHILDREN)
    STATE['controls'] = {
        'launch_all': Button(parent=controls, align=uiconst.TOTOP, label=u'Launch All', padBottom=4,
                             func=lambda *a: run(do_launch_all)),
        'recall_all': Button(parent=controls, align=uiconst.TOTOP, label=u'Recall All', padBottom=4,
                             func=lambda *a: run(do_recall_all)),
        'window': Button(parent=controls, align=uiconst.TOTOP, label=u'Wingmen', func=lambda *a: do_open_window()),
    }
    cards = {}
    for index, member in enumerate(members):
        card = WingmanCard(parent=row, botID=member['botID'], left=CONTROLS_WIDTH + index * (CARD_WIDTH + CARD_GAP))
        card.Load(member)
        cards[int(member['botID'])] = card
    STATE['cards'] = cards
    return row


def place_row():
    row = STATE.get('row')
    buttons = STATE.get('buttons')
    if not alive(row) or not alive(buttons):
        return
    parent = getattr(row, 'parent', None)
    if not alive(parent):
        return
    bx, by, bw, bh = buttons.GetAbsolute()
    px, py, _pw, _ph = parent.GetAbsolute()
    left = max(0, int(bx - px - row.width - GAP_LEFT_OF_BUTTONS))
    top = max(0, int(by - py + bh - row.height))
    if row.left != left:
        row.left = left
    if row.top != top:
        row.top = top


def close_row():
    row = STATE.get('row')
    STATE['row'] = None
    STATE['cards'] = {}
    STATE['signature'] = None
    STATE['buttons'] = None
    STATE['controls'] = {}
    if alive(row):
        try:
            row.Close()
        except Exception:
            log_once('close', 'close row')


def refresh_row(force=False):
    if UI_ERROR is not None:
        return
    shipui, buttons = hud_parts()
    members = row_crew()
    if buttons is None or not members:
        if STATE.get('row') is not None:
            close_row()
        return
    signature = (getattr(builtin('session'), 'shipid', None), tuple(int(m['botID']) for m in members))
    if alive(STATE.get('row')) and STATE.get('signature') == signature and STATE.get('buttons') is buttons:
        cards = STATE.get('cards') or {}
        for member in members:
            card = cards.get(int(member['botID']))
            if alive(card):
                card.Load(member)
        return
    close_row()
    STATE['row'] = make_row(shipui, members)
    STATE['signature'] = signature
    STATE['buttons'] = buttons
    place_row()


# ------------------------------------------------------------------ the Wingmen window

if UI_ERROR is None:
    class WingmenWindow(Window):
        default_windowID = WINDOW_ID
        default_name = WINDOW_ID
        default_caption = u'Wingmen'
        default_width = 520
        default_height = 560
        default_minSize = (440, 360)
        default_isStackable = False
        default_iconNum = WINDOW_ICON

        def ApplyAttributes(self, attributes):
            super(WingmenWindow, self).ApplyAttributes(attributes)
            self.rows = {'crew': [], 'hire': []}
            self.hireable = None
            try:
                self.SetMinSize(self.default_minSize)
            except Exception:
                pass
            self.scroll = ScrollContainer(parent=self.content, align=uiconst.TOALL, padding=(8, 4, 8, 8))
            self.Reload(STATE.get('state'))
            run(self.LoadAll)

        def LoadAll(self):
            refresh_state()
            self.LoadHireable()

        def LoadHireable(self):
            self.hireable = call('Hireable')
            self.Reload(STATE.get('state'))

        def Reload(self, state):
            # Building the rows can yield (icons, combos), and a state push and the hireable reply
            # can both ask for a reload meanwhile. Two builds at once each flush and fill the
            # scroll, so the rows came out twice. One build runs at a time, and a reload asked for
            # during it builds once more from the newest state when it finishes.
            self.reloadState = state
            self.reloadWanted = True
            if getattr(self, 'reloading', False):
                return
            self.reloading = True
            try:
                while self.reloadWanted and not self.destroyed:
                    self.reloadWanted = False
                    self.Build(self.reloadState)
            finally:
                self.reloading = False

        def Build(self, state):
            if self.destroyed:
                return
            self.scroll.Flush()
            self.rows = {'crew': [], 'hire': []}
            STATE['row_buttons'] = {}
            state = state or {}
            mother = state.get('mother') or {}
            header(self.scroll, u'Crew')
            if not state.get('addon', True):
                self.Para(u'No bot pilots fly on this server, so there is nobody to hire.')
            members = list(state.get('crew') or [])
            if not members:
                if mother and mother.get('hasBay'):
                    self.Para(u'Nobody lives aboard your %s yet. Pilots docked in your station can be hired below.' % mother.get('name', u'ship'))
                else:
                    self.Para(u'A ship needs a Ship Maintenance Bay to carry crew. Board one, such as an Orca or an Odysseus, to hire pilots for it.')
            bay = list(state.get('bay') or [])
            for member in members:
                self.CrewRow(member, bay, mother)
            header(self.scroll, u'Pilots for Hire')
            hireable = self.hireable or {}
            pilots = list(hireable.get('pilots') or [])
            if hireable.get('reason'):
                self.Para(hireable['reason'])
            elif self.hireable is None:
                self.Para(u'Asking the station who is looking for work.')
            elif not pilots:
                self.Para(u'No pilot docked here is looking for work.')
            else:
                self.Para(u'Each pilot asks a signing fee of %s, paid once when they sign on.' % format_isk(hireable.get('fee', state.get('fee', 0))))
                for pilot in pilots:
                    self.HireRow(pilot)

        def Para(self, value):
            label_class('EveLabelMedium')(parent=self.scroll, text=value, align=uiconst.TOTOP, color=COLOR_TEXT,
                                          padTop=2, padBottom=6, padLeft=12, state=uiconst.UI_NORMAL)

        def CrewRow(self, member, bay, mother):
            row = Container(parent=self.scroll, align=uiconst.TOTOP, height=48, padBottom=2, bgColor=COLOR_PANEL)
            if member.get('typeID'):
                type_icon(row, member['typeID'], 40, align=uiconst.CENTERLEFT, left=4)
            text(row, member.get('name') or u'', cls='EveLabelMediumBold', color=COLOR_BRIGHT, left=52, top=6)
            state = member.get('state')
            here = int(member.get('motherID') or 0) == int(mother.get('itemID') or 0)
            status = member.get('status') or u''
            if state == 'aboard' and not here and member.get('motherName'):
                status = u'Aboard your %s' % member['motherName']
            text(row, status, left=52, top=24)
            buttons = {}
            right = Container(parent=row, align=uiconst.TORIGHT, width=240, padRight=6, state=uiconst.UI_PICKCHILDREN)
            session = builtin('session')
            stationID = int(getattr(session, 'stationid', None) or getattr(session, 'structureid', None) or 0)
            can_move = bool(stationID and mother.get('hasBay') and not here and (
                (state == 'aboard' and int(member.get('motherStationID') or 0) == stationID)
                or (state == 'docked' and int(member.get('stationID') or 0) == stationID)))
            if state == 'helm' and stationID:
                # From a station the pilot brings the ship in to dock beside you.
                buttons['helmdock'] = Button(parent=right, align=uiconst.CENTERRIGHT, label=u'Dock Here',
                                             func=lambda *a: run(do_order, member['botID'], 'helmdock'))
            elif state == 'helm':
                buttons['helmback'] = Button(parent=right, align=uiconst.CENTERRIGHT, label=u'Take the Helm Back',
                                             func=lambda *a: run(do_order, member['botID'], 'helmback'))
            elif can_move:
                # A pilot aboard another of your ships in this station, or waiting here, can move
                # aboard the ship you are in.
                buttons['move'] = Button(parent=right, align=uiconst.CENTERRIGHT, label=u'Move Aboard',
                                         func=lambda *a: run(do_order, member['botID'], 'move'))
                buttons['dismiss'] = Button(parent=right, align=uiconst.CENTERRIGHT, left=110, label=u'Dismiss',
                                            func=lambda *a: run(do_dismiss, member['botID']))
            elif state == 'aboard' and not here:
                if member.get('motherFlown') and member.get('hullID'):
                    buttons['launch'] = Button(parent=right, align=uiconst.CENTERRIGHT, label=u'Launch',
                                               func=lambda *a: run(do_launch, member['botID']))
            elif state == 'docked':
                pass
            elif state == 'aboard':
                buttons['dismiss'] = Button(parent=right, align=uiconst.CENTERRIGHT, label=u'Dismiss',
                                            func=lambda *a: run(do_dismiss, member['botID']))
                options = [(u'No ship', 0)]
                for ship in bay:
                    owner = int(ship.get('assignedTo') or 0)
                    if owner and owner != int(member['botID']):
                        continue
                    options.append((ship.get('name') or ship.get('typeName') or u'Ship', int(ship['itemID'])))
                try:
                    from carbonui.control.combo import Combo
                    buttons['ship'] = Combo(parent=right, align=uiconst.CENTERRIGHT, left=84, width=140, options=options,
                                            select=int(member.get('hullID') or 0),
                                            callback=lambda combo, key, value: run(do_assign, member['botID'], value))
                except Exception:
                    log_once('combo', 'ship combo')
            else:
                buttons['return'] = Button(parent=right, align=uiconst.CENTERRIGHT, label=u'Return to Ship',
                                           func=lambda *a: run(do_order, member['botID'], 'return'))
            self.rows['crew'].append({'botID': member['botID'], 'name': member.get('name'), 'status': status,
                                      'hullID': member.get('hullID'), 'controls': sorted(buttons.keys())})
            STATE.setdefault('row_buttons', {})[int(member['botID'])] = buttons

        def HireRow(self, pilot):
            row = Container(parent=self.scroll, align=uiconst.TOTOP, height=30, padBottom=2, bgColor=COLOR_PANEL)
            text(row, pilot.get('name') or u'', align=uiconst.CENTERLEFT, left=12)
            Button(parent=row, align=uiconst.CENTERRIGHT, left=6, label=u'Hire',
                   func=lambda *a: run(do_hire, pilot['botID']))
            self.rows['hire'].append({'botID': pilot['botID'], 'name': pilot.get('name')})


# ------------------------------------------------------------------ Neocom button

def install_neocom_button():
    from eve.client.script.ui.shared.neocom.neocom import fixedButtonExtension as fbe
    from eve.client.script.ui.shared.neocom.neocom.btnData.btnDataNode import BtnDataNode
    from eve.client.script.ui.shared.neocom.neocom import neocomButtonClasses, neocomConst
    from eve.client.script.ui.shared.neocom.neocom.buttons.buttonWindow import ButtonWindow

    class WingmenButtonData(BtnDataNode):
        def __init__(self, parent):
            BtnDataNode.__init__(self, parent=parent, btnType=neocomConst.BTNTYPE_WINDOW, wndCls=WingmenWindow,
                                 btnID=NEOCOM_BTN_ID, label=u'Wingmen', iconPath=WINDOW_ICON,
                                 isRemovable=False, isDraggable=False, analyticID='reverie_wingmen')

        def RemoveChildWindow(self, wnd):
            for child in list(self.children):
                child.Remove()
            self.SetClosed()

    class WingmenButton(ButtonWindow):
        def OnClickCommand(self):
            if WingmenWindow.GetIfOpen(windowID=WINDOW_ID) is None:
                WingmenWindow.Open(windowID=WINDOW_ID)
                return
            try:
                ButtonWindow.OnClickCommand(self)
            except Exception:
                WingmenWindow.CloseIfOpen(windowID=WINDOW_ID)

    try:
        signal = fbe.signals.Signal(signalName='on_visible_changed')
    except Exception:
        signal = fbe.signals.Signal()

    class WingmenExtension(fbe.FixedButtonExtension):
        sort_priority = 3

        @property
        def is_visible(self):
            return True

        @property
        def on_visible_changed(self):
            return signal

        def create_button_data(self, parent):
            return WingmenButtonData(parent)

    neocomButtonClasses.NEOCOM_BUTTON_CLASSES_BY_ID[NEOCOM_BTN_ID] = WingmenButton
    neocom = builtin('sm').GetService('neocom')
    old = STATE.get('neocom')
    if old is not None:
        try:
            neocom.UnregisterFixedButtonExtension(old)
        except Exception:
            log_once('neocom unregister', 'neocom unregister')
    extension = WingmenExtension()
    neocom.RegisterFixedButtonExtension(extension)
    STATE['neocom'] = extension
    try:
        if getattr(neocom, 'fixedButtonDataRoot', None) is not None:
            neocom._ReconstructFixedButtonDataRoot()
    except Exception:
        log_once('neocom rebuild', 'neocom rebuild')


# ------------------------------------------------------------------ events

class WingmenListener(object):
    __notifyevents__ = ['OnReverieWingmenState', 'OnSessionChanged']

    def OnReverieWingmenState(self, body, *args):
        try:
            if isinstance(body, str):
                body = body.decode('utf-8')
            state = json.loads(body)
            if state.get('ok') is not False:
                set_state(state)
        except Exception:
            log_once('push', 'state push')

    def OnSessionChanged(self, isRemote, sess, change):
        if 'fleetid' in change:
            run(bind_fleet)
        if 'charid' in change or 'stationid' in change or 'solarsystemid' in change or 'shipid' in change:
            run(refresh_state)


def install_listener():
    old = STATE.get('listener')
    if old is not None:
        try:
            builtin('sm').UnregisterNotify(old)
        except Exception:
            pass
    listener = WingmenListener()
    builtin('sm').RegisterNotify(listener)
    STATE['listener'] = listener


# ------------------------------------------------------------------ test hooks

def describe():
    row = STATE.get('row')
    window = WingmenWindow.GetIfOpen(windowID=WINDOW_ID) if UI_ERROR is None else None
    cards = []
    for botID, card in sorted((STATE.get('cards') or {}).items()):
        if alive(card):
            entry = dict(card.shown)
            entry['menu'] = menu_labels(botID)
            cards.append(entry)
    return {
        'hud': {'shown': alive(row), 'cards': cards, 'selected': selection(),
                'controls': sorted((STATE.get('controls') or {}).keys()),
                'position': [row.left, row.top, row.width, row.height] if alive(row) else None},
        'window': {'open': window is not None,
                   'crew': list(window.rows.get('crew') or []) if window is not None else [],
                   'hire': list(window.rows.get('hire') or []) if window is not None else []},
        'state': STATE.get('state'),
        'lastMessage': STATE.get('last_message'),
        'version': STATE.get('generation'),
    }


def press_crew_button(botID, name):
    """Clicks a button on a crew row of the open Wingmen window, the same object a player clicks."""
    buttons = (STATE.get('row_buttons') or {}).get(int(botID or 0)) or {}
    button = buttons.get(name)
    if button is None or getattr(button, 'destroyed', False):
        return {'ok': False, 'message': 'no %r button on that row' % (name,), 'controls': sorted(buttons.keys())}
    func = getattr(button, 'func', None)
    if func is None:
        return {'ok': False, 'message': '%r is not a button' % (name,)}
    func(button)
    return {'ok': True, 'pressed': name}


def press(control, **kw):
    """Works a control the way a click would. control is one of: card (botID, add=True for a
    Ctrl-click), menu (botID, entry such as 'Guard Me' or 'All Wingmen/Guard Me'; on a card in a
    selection of several the menu is the selection's), target_menu (itemID, entry 'Engage' or
    'Pilot Name/Engage'; no entry lists it), launch_all, recall_all, window, close_window,
    hire (botID), dismiss (botID), assign (botID, hullID), crew_button (botID, button: one of the
    row's controls in describe(), such as 'move', 'helmback', 'launch' or 'return'), refresh."""
    botID = kw.get('botID')
    if control == 'card':
        return {'selected': select(botID, add=bool(kw.get('add')))}
    if control == 'menu':
        if not kw.get('entry'):
            return {'botID': botID, 'menu': menu_labels(botID)}
        return press_path(card_menu(botID), kw.get('entry'))
    if control == 'target_menu':
        # entry None lists the Wingmen submenu of that object; a path presses one entry
        if not kw.get('entry'):
            return {'itemID': kw.get('itemID'), 'menu': target_menu_labels(kw.get('itemID'))}
        return press_target_menu(kw.get('itemID'), kw.get('entry'))
    if control == 'launch_all':
        return do_launch_all()
    if control == 'recall_all':
        return do_recall_all()
    if control == 'window':
        return do_open_window()
    if control == 'close_window':
        return WingmenWindow.CloseIfOpen(windowID=WINDOW_ID) if UI_ERROR is None else False
    if control == 'hire':
        return do_hire(botID)
    if control == 'dismiss':
        return do_dismiss(botID)
    if control == 'assign':
        return do_assign(botID, kw.get('hullID'))
    if control == 'crew_button':
        return press_crew_button(botID, kw.get('button'))
    if control == 'refresh':
        reply = refresh_state()
        reload_hireable()
        return reply
    return {'ok': False, 'message': 'unknown control %r' % (control,)}


STATE['hooks'] = {'describe': describe, 'press': press}


# ------------------------------------------------------------------ install

def start_loops(generation):
    import blue
    import uthread

    def poll():
        ticks = 0
        while STATE.get('generation') == generation:
            try:
                if ticks % 10 == 0 and getattr(builtin('session'), 'charid', None):
                    refresh_state()
                else:
                    refresh_row()
            except Exception:
                log_once('poll', 'row poll')
            ticks += 1
            blue.pyos.synchro.SleepWallclock(int(POLL_SECONDS * 1000))
        close_row()

    def keep_in_place():
        while STATE.get('generation') == generation:
            try:
                place_row()
            except Exception:
                log_once('place', 'row place')
            blue.pyos.synchro.SleepWallclock(int(PLACE_SECONDS * 1000))

    uthread.new(poll)
    uthread.new(keep_in_place)


def install():
    generation = STATE.get('generation', 0) + 1
    STATE['generation'] = generation
    close_row()

    def attempt():
        import blue
        done = set()
        tries = -1
        while STATE.get('generation') == generation:
            tries += 1
            sm = builtin('sm')
            try:
                if 'listener' not in done and sm is not None:
                    install_listener()
                    done.add('listener')
            except Exception:
                if tries in (0, 119):
                    log_once('listener %d' % tries, 'listener (try %d)' % (tries + 1))
            try:
                if 'neocom' not in done and UI_ERROR is None and sm is not None and sm.IsServiceRunning('neocom'):
                    install_neocom_button()
                    done.add('neocom')
            except Exception:
                if tries in (0, 119):
                    log_once('neocom %d' % tries, 'neocom button (try %d)' % (tries + 1))
            try:
                if 'spacemenu' not in done:
                    patch_space_menu()
                    done.add('spacemenu')
            except Exception:
                if tries in (0, 119):
                    log_once('spacemenu %d' % tries, 'space menu (try %d)' % (tries + 1))
            if 'loops' not in done and getattr(builtin('session'), 'charid', None):
                start_loops(generation)
                done.add('loops')
            if len(done) == 4:
                log('installed')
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
