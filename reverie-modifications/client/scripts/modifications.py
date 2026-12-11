# -*- coding: utf-8 -*-
# Reverie's Field Modifications, the client's half (Python 2.7). The server sends this at login
# through Reverie's login scripts (reverie-core/lib/loginScripts.js), after a preamble that sets
# REVERIE_MOD and REVERIE_DATA (this mod's clientData from defs/layer.js):
#
#   REVERIE_DATA = {groupID, firstTypeID, ceilings, families: [{key, name, kind, groups,
#                   schematics}], kinds: [{key, name, iconID}]}
#
# A modified module keeps its own type, so the client's code for abyssal modules (which keys on
# evetypes.IsDynamicType) never sees it. This script gives the client the module's values itself:
#
#   dogma       BaseDogmaLocation.GetAttributesForItem is where client dogma (the ship, the
#               fitting window, the simulator, tooltips) reads an item's base attributes when it
#               loads it, so a modified module's values are laid over its type's there
#   Show Info   Info.GetAttributeDictForItem returns the type's values and the item's, and the
#               Attributes tab marks every value that differs, so the item's side gets ours
#   menus       Learn Schematic on a schematic, Modify Module on any module a schematic can work
#               on, and no Sell This Item or Repackage on a modified module
#   windows     Modify Module (one module and the schematics the pilot knows for it) and
#               Modification Schematics (every schematic the pilot knows), with a Neocom button
#
# The values come from the server (dynamicItemService.ReverieModMine) at login and after each
# session change, and from the reply to each modification. Every wrapper keeps the client's own
# function in `evejs_original`, so a second login replaces it instead of stacking. Errors go to
# the "reverie.modifications" log and never reach the player.
import sys
import json
import logging

_log = logging.getLogger('reverie.modifications')

try:
    _DATA = REVERIE_DATA
except NameError:
    _DATA = {}

MOD_STATE = getattr(sys, '_reverie_modifications', None)
if MOD_STATE is None:
    MOD_STATE = {'values': {}, 'generation': 0}
    sys._reverie_modifications = MOD_STATE

SCHEMATIC_GROUP_ID = int(_DATA.get('groupID') or 990060)
FAMILIES = list(_DATA.get('families') or [])
SCHEMATIC_TYPES = {}
MODULE_GROUPS = set()
for _family in FAMILIES:
    for _index, _typeID in enumerate(_family.get('schematics') or []):
        SCHEMATIC_TYPES[int(_typeID)] = (_family.get('key'), _index + 1)
    for _groupID in _family.get('groups') or []:
        MODULE_GROUPS.add(int(_groupID))
FAMILY_SCHEMATICS = dict((_family.get('key'), list(_family.get('schematics') or [])) for _family in FAMILIES)
MODULE_CATEGORY_ID = 7
MODIFY_WINDOW_ID = 'ReverieModifyModule'
BOOK_WINDOW_ID = 'ReverieModSchematics'
NEOCOM_BTN_ID = 'reverieModSchematics'
MODIFY_ICON = 'res:/UI/Texture/WindowIcons/industry.png'
BOOK_ICON = 'res:/UI/Texture/WindowIcons/research.png'
ROMAN = (u'', u'I', u'II', u'III', u'IV', u'V')

_warned = set()


def mod_log(message):
    try:
        _log.warning('[reverie.modifications] %s', message)
    except Exception:
        pass


def mod_log_once(key, where):
    if key in _warned:
        return
    _warned.add(key)
    try:
        _log.exception('[reverie.modifications] %s failed', where)
    except Exception:
        pass


def mod_original(current):
    return getattr(current, 'evejs_original', None) or current


# ------------------------------------------------------------------ server

def mod_call(name, *args):
    """One of the mod's calls on dynamicItemService, answered as JSON text."""
    try:
        raw = getattr(sm.RemoteSvc('dynamicItemService'), name)(*args)
        if isinstance(raw, str):
            raw = raw.decode('utf-8')
        return json.loads(raw)
    except Exception:
        mod_log_once('call ' + name, 'server call %s' % name)
        return {'ok': False, 'message': u'The modification service did not answer.'}


def mod_notify(text):
    """A floating notice, shown the way the client shows a server's CustomNotify: a UserError
    raised in a tasklet of its own (this client has no `eve.Message`), so the caller goes on."""
    def show():
        from eveexceptions import UserError
        raise UserError('CustomNotify', {'notify': text})
    try:
        import uthread
        uthread.new(show)
    except Exception:
        mod_log_once('notify', 'notify')


def mod_store(items):
    """Keeps a reply's values: {itemID: {attributeID: value}}."""
    values = MOD_STATE['values']
    for key, entry in (items or {}).items():
        try:
            values[int(key)] = dict((int(attr), float(value)) for attr, value in (entry.get('attributes') or {}).items())
        except Exception:
            mod_log_once('store', 'store values')


def mod_is_module_type(typeID):
    try:
        import evetypes
        return evetypes.GetGroupID(typeID) in MODULE_GROUPS
    except Exception:
        return False


def mod_ask(itemIDs):
    """Asks the server about modules the client holds no values for, such as one bought on
    contract, traded or looted from a wreck, and keeps the answer. A module the server says is
    unmodified is not asked about again until the next refresh."""
    asked = MOD_STATE.setdefault('asked', set())
    values = MOD_STATE['values']
    wanted = [itemID for itemID in itemIDs
              if isinstance(itemID, (int, long)) and itemID > 0 and itemID not in values and itemID not in asked]
    if not wanted:
        return
    reply = mod_call('ReverieModAttributes', wanted)
    if reply.get('ok') is False:
        return
    items = reply.get('items') or {}
    mod_store(items)
    for itemID in wanted:
        if itemID in values:
            mod_push_to_dogma(itemID, values[itemID])
        else:
            asked.add(itemID)


def mod_refresh_mine():
    reply = mod_call('ReverieModMine')
    if reply.get('ok') is False:
        return
    MOD_STATE['values'] = {}
    MOD_STATE['asked'] = set()
    mod_store(reply.get('items'))
    # The server's matched module groups replace the list built into this script.
    groups = reply.get('groups')
    if isinstance(groups, list) and groups:
        try:
            fresh = set(int(groupID) for groupID in groups)
        except Exception:
            fresh = None
        if fresh:
            MODULE_GROUPS.clear()
            MODULE_GROUPS.update(fresh)


def mod_item_id(itemID):
    """A real item ID for a dogma item key (the fitting simulator gives its items keys of its own)."""
    if isinstance(itemID, (int, long)):
        return itemID
    try:
        from eve.client.script.ui.shared.fittingScreen.ghostFittingUtil import GetOriganlItemIDFromItemKey
        return GetOriganlItemIDFromItemKey(itemID)
    except Exception:
        return None


def mod_values(itemID):
    if not itemID:
        return None
    values = MOD_STATE['values']
    found = values.get(itemID) if isinstance(itemID, (int, long)) else None
    if found is None and not isinstance(itemID, (int, long)):
        real = mod_item_id(itemID)
        found = values.get(real) if real else None
    return found


def mod_schematic_type(family, tier):
    try:
        return int(FAMILY_SCHEMATICS.get(family)[int(tier) - 1])
    except Exception:
        return None


def mod_is_modified(itemID):
    return bool(mod_values(itemID))


def mod_push_to_dogma(itemID, values):
    """A loaded module (fitted to the ship) takes its new base values at once."""
    try:
        location = sm.GetService('clientDogmaIM').GetDogmaLocation()
        if not location.IsItemLoaded(itemID):
            return
        for attr, value in values.items():
            location.SetAttributeValue(itemID, attr, value)
    except Exception:
        mod_log_once('push', 'update the fitted module in client dogma')


# ------------------------------------------------------------------ dogma and Show Info

def mod_patch_dogma():
    from eve.common.script.dogma.baseDogmaLocation import BaseDogmaLocation
    original = mod_original(BaseDogmaLocation.__dict__['GetAttributesForItem'])

    def GetAttributesForItem(self, itemID, typeID):
        attributes = original(self, itemID, typeID)
        try:
            values = mod_values(itemID)
            if values:
                attributes = dict(attributes)
                attributes.update(values)
        except Exception:
            mod_log_once('GetAttributesForItem', 'GetAttributesForItem')
        return attributes

    GetAttributesForItem.evejs_original = original
    BaseDogmaLocation.GetAttributesForItem = GetAttributesForItem


def mod_patch_info():
    from eve.client.script.ui.shared.info.infosvc import Info
    original = mod_original(Info.__dict__['GetAttributeDictForItem'])

    def GetAttributeDictForItem(self, itemID, typeID):
        typeValues, itemValues = original(self, itemID, typeID)
        try:
            values = mod_values(itemID)
            if not values and isinstance(itemID, (int, long)) and mod_is_module_type(typeID):
                # Someone else's module, or one that reached this pilot without a refresh.
                mod_ask([itemID])
                values = mod_values(itemID)
            if values:
                itemValues = dict(itemValues)
                for attr, value in values.items():
                    # A fitted module's value already comes from client dogma, which has ours
                    # under the pilot's skills, so only a value still at its type's is replaced.
                    if attr not in itemValues or itemValues[attr] == typeValues.get(attr):
                        itemValues[attr] = value
        except Exception:
            mod_log_once('GetAttributeDictForItem', 'GetAttributeDictForItem')
        return typeValues, itemValues

    GetAttributeDictForItem.evejs_original = original
    Info.GetAttributeDictForItem = GetAttributeDictForItem


def mod_patch_info_tabs():
    """Show Info gives a schematic the Requirements tab. The schematics are commodities, a
    category the window has no layout for, so it shows a description and nothing of the type's
    required skills. Naming the group a generic item (the layout of implants and accessories)
    makes the window read the skills the type layer wrote and list them with the pilot's levels."""
    import eve.client.script.ui.shared.info.infoConst as infoConst
    infoConst.infoTypeByGroupID[SCHEMATIC_GROUP_ID] = infoConst.TYPE_GENERICITEM


# ------------------------------------------------------------------ menus

def mod_patch_checkers():
    import menucheckers.baseCheckers as checkmod
    import menucheckers.itemCheckers  # noqa: F401  (loads ItemChecker so it is a subclass below)
    classes, pending = [], [checkmod._BaseItemChecker]
    while pending:
        klass = pending.pop()
        if klass not in classes:
            classes.append(klass)
            pending.extend(klass.__subclasses__())

    def wrap(klass, name):
        current = klass.__dict__.get(name)
        if current is None:
            return
        original = mod_original(current)

        def checker(self):
            try:
                if mod_is_modified(getattr(self.item, 'itemID', None)):
                    return False
            except Exception:
                mod_log_once(name, name)
            return original(self)

        checker.evejs_original = original
        checker.__name__ = name
        setattr(klass, name, checker)

    for klass in classes:
        wrap(klass, 'OfferSellThisItem')
        wrap(klass, 'OfferRepackage')


def mod_owned(invItem):
    try:
        return invItem.ownerID == session.charid
    except Exception:
        return False


def mod_entries(invItem, viewOnly):
    # The classic [label, func, args] form: InvItemMenu passes every menu through MergeMenus,
    # which drops a MenuEntryData whose text is not a MenuLabel path.
    entries = []
    if viewOnly or not mod_owned(invItem):
        return entries
    typeID = int(invItem.typeID)
    if typeID in SCHEMATIC_TYPES:
        entries.append([u'Learn Schematic', mod_learn, (invItem.itemID,)])
    elif getattr(invItem, 'categoryID', None) == MODULE_CATEGORY_ID and int(invItem.groupID) in MODULE_GROUPS:
        entries.append([u'Modify Module', ModifyWindowOpen, (invItem.itemID,)])
    return entries


def mod_patch_menu():
    from eve.client.script.ui.services.menusvc import MenuSvc
    original = mod_original(MenuSvc.__dict__['_InvItemMenu'])

    def _InvItemMenu(self, invItem, viewOnly, unparsed=0, allInvItems=None):
        entries = original(self, invItem, viewOnly, unparsed, allInvItems)
        try:
            if not (allInvItems and len(allInvItems) > 1):
                extra = mod_entries(invItem, viewOnly)
                if extra:
                    entries.extend(extra)
        except Exception:
            mod_log_once('_InvItemMenu', '_InvItemMenu')
        return entries

    _InvItemMenu.evejs_original = original
    MenuSvc._InvItemMenu = _InvItemMenu


def mod_patch_hud():
    """Modify Module on the module buttons of the ship's HUD, which build their own menu."""
    from eve.client.script.ui.inflight.shipModuleButton.shipmodulebutton import ModuleButton
    original = mod_original(ModuleButton.__dict__['GetMenu'])

    def GetMenu(self):
        entries = original(self)
        try:
            info = getattr(self, 'moduleinfo', None)
            import evetypes
            if info is not None and evetypes.GetGroupID(info.typeID) in MODULE_GROUPS and isinstance(entries, list):
                entries = list(entries) + [None, [u'Modify Module', ModifyWindowOpen, (info.itemID,)]]
        except Exception:
            mod_log_once('ModuleButton.GetMenu', 'ModuleButton.GetMenu')
        return entries

    GetMenu.evejs_original = original
    ModuleButton.GetMenu = GetMenu


def mod_patch_fitting():
    """Modify Module on the slots of the fitting window, which build their own short menu (Show
    Info, Unfit, Put Offline). A simulated fit has no real items, so it gets no entry."""
    from eve.client.script.ui.shared.fitting.baseSlot import FittingSlotBase
    original = mod_original(FittingSlotBase.__dict__['GetMenu'])

    def GetMenu(self):
        entries = original(self)
        try:
            controller = self.controller
            itemID = controller.GetModuleID()
            typeID = controller.GetModuleTypeID()
            simulated = controller.IsSimulated() if hasattr(controller, 'IsSimulated') else False
            if itemID and typeID and not simulated and not controller.IsRigSlot() and isinstance(entries, list):
                import evetypes
                if evetypes.GetGroupID(typeID) in MODULE_GROUPS:
                    entries = list(entries) + [None, [u'Modify Module', ModifyWindowOpen, (itemID,)]]
        except Exception:
            mod_log_once('FittingSlotBase.GetMenu', 'FittingSlotBase.GetMenu')
        return entries

    GetMenu.evejs_original = original
    FittingSlotBase.GetMenu = GetMenu


BADGE_TEXTURE = 'res:/UI/Texture/eveicon/category_icons/industry_16px.png'


def mod_badge(entry):
    """A small industry mark in the corner of a modified module's inventory icon, where the
    client puts its contraband mark; the hint says what it means."""
    item = getattr(entry, 'rec', None)
    modified = item is not None and mod_is_modified(getattr(item, 'itemID', None))
    badge = getattr(entry, '_reverie_mod_badge', None)
    if not modified:
        if badge is not None and not badge.destroyed:
            badge.display = False
        return
    if badge is None or badge.destroyed:
        from carbonui.primitives.sprite import Sprite
        entry.ConstructFlagsCont()
        flags = getattr(entry.sr, 'flags', None)
        if flags is not None:
            badge = Sprite(parent=flags, name='reverieModBadge', pos=(0, 0, 15, 0), align=uiconst.TORIGHT,
                           texturePath=BADGE_TEXTURE, state=uiconst.UI_NORMAL)
        else:
            badge = Sprite(parent=entry.iconCont, idx=0, name='reverieModBadge', pos=(2, 2, 15, 15),
                           align=uiconst.TOPRIGHT, texturePath=BADGE_TEXTURE, state=uiconst.UI_NORMAL)
        badge.hint = u'Modified'
        entry._reverie_mod_badge = badge
    badge.display = True


def mod_patch_badge():
    from eve.client.script.ui.shared.item import InvItem
    original = mod_original(InvItem.__dict__['Load'])

    def Load(self, node):
        result = original(self, node)
        try:
            mod_badge(self)
        except Exception:
            mod_log_once('InvItem.Load', 'InvItem.Load')
        return result

    Load.evejs_original = original
    InvItem.Load = Load


def mod_learn(itemID):
    def run():
        reply = mod_call('ReverieModLearn', itemID)
        mod_notify(reply.get('message') or u'The schematic could not be learned.')
        if reply.get('ok'):
            BookWindowRefresh()
    import uthread
    uthread.new(run)


# ------------------------------------------------------------------ formatting

def mod_attr_name(attr):
    try:
        from dogma.attributes.format import GetDisplayName
        return GetDisplayName(int(attr))
    except Exception:
        return u'Attribute %s' % attr


def mod_attr_value(attr, value):
    try:
        import dogma.data as dogma_data
        from dogma.attributes.format import GetFormatAndValue
        return unicode(GetFormatAndValue(dogma_data.get_attribute(int(attr)), value))
    except Exception:
        return u'%.4g' % value


def mod_shows_zero(attr, value):
    """Whether the client's own format shows this value as zero."""
    import re
    found = re.search(r'\d[\d,]*(?:\.\d+)?', mod_attr_value(attr, value))
    return found is not None and float(found.group(0).replace(',', '')) == 0


def mod_display_line(attr, text):
    """How the client's format turns a value into the number it shows, as (offset, scale), read
    from the attribute's unit as dogma.attributes.format.FormatValue does it. A distance's unit
    depends on its size, so it is read from the shown text. None when the shown number is not a
    plain line of the value (a time over a minute, a name, a date)."""
    try:
        import dogma.data as dogma_data
        import dogma.const as dc
        unitID = getattr(dogma_data.get_attribute(int(attr)), 'unitID', None)
    except Exception:
        return 0.0, 1.0
    unit = lambda name: getattr(dc, name, object())
    if unitID == unit('unitLength'):
        stripped = text.strip()
        if stripped.endswith('AU'):
            return 0.0, 1.0 / 149597870700.0
        if stripped.endswith('km'):
            return 0.0, 0.001
        return 0.0, 1.0
    if unitID in (unit('unitInverseAbsolutePercent'), unit('unitInversedModifierPercent')):
        return 100.0, -100.0
    if unitID == unit('unitModifierPercent'):
        return -100.0, 100.0
    if unitID == unit('unitAbsolutePercent'):
        return 0.0, 100.0
    if unitID == unit('unitMilliseconds'):
        return (0.0, 0.001) if ':' not in text and 'm' not in text.replace('ms', '') else None
    if unitID in (unit('unitTime'), unit('unitDatetime'), unit('unitHour'), unit('unitGroupID'),
                  unit('unitTypeID'), unit('unitAttributeID'), unit('unitBoolean'), unit('unitGender'),
                  unit('unitSizeclass')):
        return None
    return 0.0, 1.0


def mod_attr_pair(attr, before, after):
    """Both values as the client formats them. When the client's rounding would show a real change
    as no change ("2s" to "2.0s"), the number in each is rewritten with enough decimals to show it,
    keeping the client's unit and scale."""
    first, second = mod_attr_value(attr, before), mod_attr_value(attr, after)
    if abs(after - before) < 1e-9 or not before:
        return first, second
    import re
    number = re.compile(r'-?\d[\d,]*(?:\.\d+)?')

    def shown(text):
        found = number.search(text)
        return float(found.group(0).replace(',', '')) if found else None

    one, two = shown(first), shown(second)
    if one is None or two is None or (one != two and abs(two - one) >= abs(one) * 0.001):
        return first, second
    # The client's unit and scale, measured on a large value, since the shown value has already
    # been rounded (7.28 m shows as "7 m", and 7 / 7.28 would shrink both numbers).
    line = mod_display_line(attr, first)
    if line is None:
        return first, second
    offset, scale = line
    # Enough decimals that rounding stays within a tenth of the change.
    change = abs(after - before) * abs(scale)
    digits = 1
    while digits < 6 and 0.5 * 10 ** -digits > change * 0.1:
        digits += 1

    def rewrite(text, value):
        return number.sub(lambda match: (u'%.*f' % (digits, value)), text, count=1)

    return rewrite(first, offset + before * scale), rewrite(second, offset + after * scale)


def mod_percent(fraction, signed=True):
    """A fraction as a percentage with no more decimals than it needs: +4.5%, -2%, 35%."""
    value = round(float(fraction) * 100, 2)
    text = (u'%.2f' % abs(value)).rstrip(u'0').rstrip(u'.')
    if signed:
        text = (u'+' if value > 0 else (u'-' if value < 0 else u'')) + text
    return text + u'%'


def mod_type_name(typeID):
    try:
        import evetypes
        return evetypes.GetName(int(typeID))
    except Exception:
        return u''


# Module groups folded into the kinds a pilot thinks in (the README's table), so a schematic that
# works on fourteen launcher groups reads "missile launchers". A group not here keeps its name.
GROUP_WORDS = {}
for _ids, _words in (
        ((53, 55, 74), u'turrets'),
        ((506, 507, 508, 509, 510, 511, 524, 771, 1245, 1673, 1674), u'missile launchers'),
        ((46,), u'afterburners and microwarpdrives'),
        ((40, 1156), u'shield boosters'),
        ((62, 1199), u'armor repairers'),
        ((65,), u'stasis webifiers'),
        ((52,), u'warp scramblers and disruptors'),
        ((71,), u'energy neutralizers'),
        ((68,), u'energy nosferatu'),
        ((54, 464, 483), u'mining lasers and strip miners'),
        ((1986,), u'entropic disintegrators'),
        ((4060,), u'vorton projectors'),
        ((862,), u'bomb launchers'),
        ((1672,), u'stasis grapplers'),
        ((737, 4138), u'gas harvesters'),
        ((2018,), u'remote armor repairers')):
    for _id in _ids:
        GROUP_WORDS[_id] = _words


def mod_group_words(groups):
    words = []
    for group in groups or []:
        word = group.get('word') or GROUP_WORDS.get(int(group.get('groupID') or 0)) or unicode(group.get('name') or u'').lower()
        if word and word not in words:
            words.append(word)
    return words


def mod_and_list(parts):
    parts = [unicode(part) for part in parts if part]
    if len(parts) <= 1:
        return parts[0] if parts else u''
    return u'%s and %s' % (u', '.join(parts[:-1]), parts[-1])


# ------------------------------------------------------------------ windows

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
    mod_log('ui unavailable: %r' % (_error,))


def mod_color(read, fallback):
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


COLOR_TEXT = mod_color(lambda: _text_color('NORMAL'), (1.0, 1.0, 1.0, 0.75))
COLOR_BRIGHT = mod_color(lambda: _text_color('HIGHLIGHT'), (1.0, 1.0, 1.0, 0.9))
COLOR_DIM = mod_color(lambda: _text_color('SECONDARY'), (1.0, 1.0, 1.0, 0.5))
COLOR_BETTER = mod_color(lambda: _theme_color('THEME_ACCENT'), (0.345, 0.655, 0.749, 1.0))
COLOR_WORSE = mod_color(lambda: _text_color('DANGER'), (1.0, 0.271, 0.294, 1.0))
COLOR_WARN = mod_color(lambda: _text_color('WARNING'), (0.953, 0.565, 0.345, 1.0))
COLOR_LINE = (1.0, 1.0, 1.0, 0.10)
COLOR_PANEL = (0.0, 0.0, 0.0, 0.25)


def mod_label(name, fallback='EveLabelMedium'):
    try:
        return getattr(eveLabel, name)
    except Exception:
        return getattr(eveLabel, fallback)


def mod_text(parent, text, cls='EveLabelMedium', color=None, align=None, **kw):
    return mod_label(cls)(parent=parent, text=text, align=uiconst.TOPLEFT if align is None else align,
                          color=COLOR_TEXT if color is None else color, state=uiconst.UI_DISABLED, **kw)


def mod_para(parent, text, color=None, **kw):
    return mod_label('EveLabelMedium')(parent=parent, text=text, align=uiconst.TOTOP,
                                       color=COLOR_TEXT if color is None else color, state=uiconst.UI_NORMAL, **kw)


def mod_header(parent, text):
    """A section head the way carbonui.control.section.Header draws one: a 2 px bar and an
    EveHeaderMedium title (as the Stellar Log draws its sections)."""
    head = Container(parent=parent, align=uiconst.TOTOP, height=24, padTop=12, padBottom=4, state=uiconst.UI_DISABLED)
    Fill(parent=head, align=uiconst.TOLEFT, width=2, color=(1.0, 1.0, 1.0, 0.75), state=uiconst.UI_DISABLED)
    mod_text(head, text, cls='EveHeaderMedium', color=COLOR_BRIGHT, align=uiconst.CENTERLEFT, left=10)
    return head


def mod_rule(parent):
    Fill(parent=Container(parent=parent, align=uiconst.TOTOP, height=1, padTop=4, padBottom=4,
                          state=uiconst.UI_DISABLED),
         align=uiconst.TOALL, color=COLOR_LINE, state=uiconst.UI_DISABLED)


def mod_icon(parent, typeID, size, itemID=None, **layout):
    try:
        from eve.client.script.ui.control.itemIcon import ItemIcon
        return ItemIcon(parent=parent, typeID=int(typeID), itemID=itemID, width=size, height=size,
                        state=uiconst.UI_NORMAL, **layout)
    except Exception:
        mod_log_once('icon', 'item icon')
        return None


VALUE_COLUMN = 110  # the right edge of the first value column, from the row's right


def mod_attr_icon_path(attr):
    """The attribute's icon as a texture path, for tooltip rows that take a path."""
    try:
        import dogma.data as dogma_data
        from eve.client.script.ui.control import eveIcon
        iconID = getattr(dogma_data.get_attribute(int(attr)), 'iconID', None)
        return eveIcon.GetIconFile(iconID) if iconID else None
    except Exception:
        return None


def mod_attr_icon(parent, attr, **layout):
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
        mod_log_once('attr icon', 'attribute icon')
        return None


CHANGE_COLUMN = 90  # the width of the Change column, when a table has one


def mod_columns(parent, first, second, third=None):
    """One small header row naming the value columns, so the rows below need no captions."""
    row = Container(parent=parent, align=uiconst.TOTOP, height=16, state=uiconst.UI_DISABLED)
    shift = CHANGE_COLUMN if third else 0
    if third:
        mod_text(row, third, cls='EveLabelSmall', color=COLOR_DIM, align=uiconst.CENTERRIGHT, left=8)
    mod_text(row, second, cls='EveLabelSmall', color=COLOR_DIM, align=uiconst.CENTERRIGHT, left=8 + shift)
    mod_text(row, first, cls='EveLabelSmall', color=COLOR_DIM, align=uiconst.CENTERRIGHT, left=VALUE_COLUMN + shift)
    return row


def mod_stat_row(parent, attr, standard, now, better, show_standard=True, change=None, columns=2):
    """A stat: its icon and name, its standard value, what it is now, and in a three-column table
    the change from standard as a signed percentage, coloured by which way it went."""
    row = Container(parent=parent, align=uiconst.TOTOP, height=22, state=uiconst.UI_DISABLED)
    mod_attr_icon(row, attr, align=uiconst.CENTERLEFT, left=6)
    mod_text(row, mod_attr_name(attr), align=uiconst.CENTERLEFT, left=30)
    color = COLOR_TEXT if better is None else (COLOR_BETTER if better else COLOR_WORSE)
    shift = CHANGE_COLUMN if columns == 3 else 0
    if change:
        mod_text(row, change, cls='EveLabelMediumBold', color=color, align=uiconst.CENTERRIGHT, left=8)
    mod_text(row, now, cls='EveLabelMediumBold', color=color, align=uiconst.CENTERRIGHT, left=8 + shift)
    if show_standard:
        mod_text(row, standard, color=COLOR_DIM, align=uiconst.CENTERRIGHT, left=VALUE_COLUMN + shift)
    return row


def ModifyWindowOpen(itemID):
    if UI_ERROR is not None:
        return
    window = ModifyWindow.GetIfOpen(windowID=MODIFY_WINDOW_ID)
    if window is not None:
        window.ShowModule(itemID)
        try:
            window.Maximize()
        except Exception:
            pass
    else:
        ModifyWindow.Open(windowID=MODIFY_WINDOW_ID, itemID=itemID)


def BookWindowRefresh():
    if UI_ERROR is not None:
        return
    window = BookWindow.GetIfOpen(windowID=BOOK_WINDOW_ID)
    if window is not None:
        window.Reload()


if UI_ERROR is None:
    # The Modify Module window, laid out after the client's Industry window (materials on the left
    # running into a ring with the item at its centre, the outcome on the right, the start button
    # beneath it, and a browser of tabs below) and its Mutate Item window (a card for each attribute
    # with a bar showing where the value sits in its range). It shows numbers only: values, signed
    # changes and limits, coloured as Show Info colours a changed value.
    STAGE_HEIGHT = 330
    TILE = 56
    RING = 'res:/UI/Texture/classes/DynamicItem/bgCircle.png'
    RING_GLOW = 'res:/UI/Texture/classes/DynamicItem/bgGlowRing.png'
    SLOT_BG = 'res:/UI/Texture/classes/DynamicItem/inputBackground.png'
    TILE_BG = 'res:/UI/Texture/Classes/Industry/Input/bg.png'
    TILE_SHORT = 'res:/UI/Texture/Classes/Industry/Input/bgNotReady.png'
    TILE_VALUE = 'res:/UI/Texture/Classes/Industry/Input/valueBg.png'
    TILE_OPTIONAL = 'res:/UI/Texture/Classes/Industry/Input/bgOptional.png'
    COLOR_BAR = (0.2, 0.2, 0.2, 1.0)

    def mod_caption(parent, text, **kw):
        """A small upper-case caption, as the Industry window labels its parts."""
        try:
            from eve.client.script.ui.shared.industry.views.industryCaptionLabel import IndustryCaptionLabel
            return IndustryCaptionLabel(parent=parent, text=text, state=uiconst.UI_DISABLED, **kw)
        except Exception:
            return mod_label('EveLabelSmall')(parent=parent, text=text.upper(), color=COLOR_DIM,
                                              state=uiconst.UI_DISABLED, **kw)

    def mod_sprite(parent, texturePath, **kw):
        from carbonui.primitives.sprite import Sprite
        kw.setdefault('state', uiconst.UI_DISABLED)
        return Sprite(parent=parent, texturePath=texturePath, **kw)

    def mod_bar(parent, now, after, limit, color):
        """A thin bar from the standard value (empty) to the limit (full): the part the module has
        already moved is filled dim, and the part this application adds is filled bright."""
        bar = Container(parent=parent, align=uiconst.TOBOTTOM, height=4, padLeft=44, padRight=10, padBottom=6,
                        state=uiconst.UI_DISABLED)
        limit = abs(float(limit)) or 1.0

        def part(value):
            return max(0.0, min(1.0, abs(float(value)) / limit))
        low, high = sorted((part(now), part(after)))
        # Each fill in a layer of its own: two TOLEFT fills in one container would sit side by side.
        for width, alpha in ((low, 0.35), (high, 0.9)):
            if width <= 0:
                continue
            layer = Container(parent=bar, align=uiconst.TOALL, state=uiconst.UI_DISABLED)
            Fill(parent=layer, align=uiconst.TOLEFT_PROP, width=width, color=color[:3] + (alpha,),
                 state=uiconst.UI_DISABLED)
        Fill(parent=bar, align=uiconst.TOALL, color=COLOR_BAR, state=uiconst.UI_DISABLED)
        return bar

    FIT_WIDTH = 230
    SLOT_NAMES = ((u'high', u'High Slots'), (u'med', u'Medium Slots'), (u'low', u'Low Slots'))

    def mod_choose_spares(options, need, picks):
        """The spare modules an application takes, as the server works them out: the pilot's picks
        while they last, then the cheapest others. One entry per module."""
        left = dict((int(option.get('itemID')), int(option.get('quantity') or 0)) for option in options)
        chosen = []
        for itemID in picks or []:
            if len(chosen) >= need:
                break
            if left.get(int(itemID), 0) > 0:
                chosen.append(int(itemID))
                left[int(itemID)] -= 1
        for option in options:
            itemID = int(option.get('itemID'))
            while len(chosen) < need and left.get(itemID, 0) > 0:
                chosen.append(itemID)
                left[itemID] -= 1
        return chosen

    def mod_choose_slot(slot, pick):
        """The type a choice slot will use: the pilot's pick while there is enough of it, else the
        type held in the largest amount (the server sends the options in that order)."""
        options = slot.get('options') or []
        for option in options:
            if pick and int(option.get('typeID')) == int(pick) and int(option.get('have') or 0) >= int(slot.get('quantity') or 0):
                return option
        return options[0] if options else None

    def mod_picker(tooltipPanel, title, entries, callback):
        """A list to choose from, laid out as the Industry window's decryptor picker: a line saying
        what is wanted and a scroll of what the pilot has, the chosen one marked."""
        try:
            from eve.client.script.ui.control.entries.util import GetFromClass
            from eve.client.script.ui.control.eveScroll import Scroll
            from eve.client.script.ui.shared.industry.views.material import OptionalMaterialEntry
            tooltipPanel.margin = 8
            tooltipPanel.state = uiconst.UI_NORMAL
            # One column, title over list: the panel lays cells side by side by default.
            tooltipPanel.columns = 1
            tooltipPanel.cellSpacing = (0, 4)
            tooltipPanel.AddCell(mod_label('EveLabelMedium')(align=uiconst.TOPLEFT, width=300, text=title))
            if not entries:
                tooltipPanel.AddCell(mod_label('EveLabelMedium')(align=uiconst.TOPLEFT, width=300,
                                                                 text=u'You have none.', color=COLOR_WORSE))
                return
            nodes = []
            for entry in entries:
                node = GetFromClass(OptionalMaterialEntry, {
                    'typeID': int(entry.get('typeID')), 'label': entry.get('label'), 'getIcon': True,
                    'isSelected': bool(entry.get('selected')), 'isItemOwned': bool(entry.get('usable', True)),
                    'hint': entry.get('hint') or u'', 'OnDblClick': lambda node, *args: tooltipPanel.Close()})
                node.choiceKey = entry.get('key')
                nodes.append(node)
            scroll = Scroll(align=uiconst.TOPLEFT, width=300)

            def changed(selected):
                if selected:
                    callback(getattr(selected[0], 'choiceKey', None))
            scroll.OnSelectionChange = changed
            scroll.Load(contentList=nodes)
            scroll.height = min(len(nodes) * 29 + 2, 236)
            tooltipPanel.AddCell(scroll)
        except Exception:
            mod_log_once('picker', 'picker')

    class ModifyWindow(Window):
        default_windowID = MODIFY_WINDOW_ID
        default_name = MODIFY_WINDOW_ID
        default_caption = u'Modify Module'
        default_width = 1200
        default_height = 760
        default_minSize = (1100, 640)
        default_isStackable = False
        default_iconNum = MODIFY_ICON

        def ApplyAttributes(self, attributes):
            super(ModifyWindow, self).ApplyAttributes(attributes)
            self.itemID = attributes.get('itemID')
            self.info = {}
            self.busy = False
            self.reloadPending = False
            # The family and tier chosen, and the order of the families for each module, all kept
            # while the window is open so a reload never moves them.
            self.selected = {}
            self.tierChoice = {}
            self.order = {}
            self.query = u''
            self.rows = {}
            # What the pilot picked for each module, schematic and tier: spare item IDs and the
            # type for each choice slot. The server works out the rest the same way.
            self.picks = {}
            try:
                self.SetMinSize(self.default_minSize)
            except Exception:
                pass
            content = self.content
            # The ship's fit down the left, the full height of the window, as the Fitting window's
            # module list sits beside its ship.
            side = Container(parent=content, align=uiconst.TOLEFT, width=FIT_WIDTH)
            Fill(parent=Container(parent=content, align=uiconst.TOLEFT, width=1, padRight=0, state=uiconst.UI_DISABLED),
                 align=uiconst.TOALL, color=COLOR_LINE, state=uiconst.UI_DISABLED)
            Container(parent=content, align=uiconst.TOLEFT, width=10, state=uiconst.UI_DISABLED)
            mod_caption(side, u'Fitted Modules', align=uiconst.TOTOP, padBottom=6, padTop=4)
            self.fitList = ScrollContainer(parent=side, align=uiconst.TOALL, padRight=8)
            self.headBar = Container(parent=content, align=uiconst.TOTOP, height=48, padBottom=6)
            self.stage = Container(parent=content, align=uiconst.TOTOP, height=STAGE_HEIGHT, bgColor=COLOR_PANEL)
            self.tabs = None
            self.panels = {}
            body = Container(parent=content, align=uiconst.TOALL, padTop=8)
            for key in ('schematics', 'attributes', 'modifications'):
                self.panels[key] = Container(parent=body, align=uiconst.TOALL, padTop=4)
            try:
                from carbonui.control.tabGroup import TabGroup
                self.tabs = TabGroup(parent=body, align=uiconst.TOTOP, idx=0, groupID='reverieModifyTabs')
                self.tabs.AddTab(u'Schematics', self.panels['schematics'], tabID='schematics')
                self.tabs.AddTab(u'Attributes', self.panels['attributes'], tabID='attributes')
                self.tabs.AddTab(u'Modifications', self.panels['modifications'], tabID='modifications')
                self.tabs.AutoSelect()
            except Exception:
                mod_log_once('modify tabs', 'modify tabs')
            self.search = None
            try:
                from carbonui.control.singlelineedits.singleLineEditText import SingleLineEditText
                self.search = SingleLineEditText(parent=self.panels['schematics'], align=uiconst.TOTOP, padBottom=6,
                                                 hintText=u'Search', OnChange=self.OnSearch)
            except Exception:
                mod_log_once('modify search', 'modify search field')
            self.list = ScrollContainer(parent=self.panels['schematics'], align=uiconst.TOALL)
            self.attrScroll = ScrollContainer(parent=self.panels['attributes'], align=uiconst.TOALL)
            self.appliedScroll = ScrollContainer(parent=self.panels['modifications'], align=uiconst.TOALL)
            try:
                sm.RegisterNotify(self)
            except Exception:
                mod_log_once('ModifyWindow notify', 'ModifyWindow notify')
            self.ShowModule(self.itemID)

        __notifyevents__ = ['OnItemChange', 'OnGodmaShipEffect']

        def OnItemChange(self, item, *args):
            """Components arriving or leaving change what the window can offer, so it reloads,
            once for a burst of changes."""
            if getattr(item, 'ownerID', None) != session.charid:
                return
            self.ReloadSoon()

        def OnGodmaShipEffect(self, itemID, effectID, *args):
            """Putting a fitted module online or offline (effect 16) lifts or sets the block on
            modifying it, and the sidebar shows the state, so the window reloads."""
            if effectID != 16:
                return
            fitted = [row.get('itemID') for row in (getattr(self, 'info', None) or {}).get('fit') or []]
            if itemID == self.itemID or itemID in fitted:
                self.ReloadSoon()

        def ReloadSoon(self):
            if self.destroyed:
                try:
                    sm.UnregisterNotify(self)
                except Exception:
                    pass
                return
            if self.busy or self.reloadPending:
                return
            self.reloadPending = True

            def later():
                import blue
                blue.pyos.synchro.SleepWallclock(500)
                self.reloadPending = False
                if not self.destroyed and not self.busy:
                    self.Reload()
            import uthread
            uthread.new(later)

        def ShowModule(self, itemID):
            self.itemID = itemID
            import uthread
            uthread.new(self.Reload)

        def Reload(self):
            reply = mod_call('ReverieModInfo', self.itemID)
            if self.destroyed:
                return
            try:
                self.Build(reply)
            except Exception:
                mod_log_once('ModifyWindow.Build', 'ModifyWindow.Build')

        # ---------------------------------------------------------------- data

        def Families(self):
            """The families the pilot knows for this module, in the order they first had for it:
            those that can still change it first."""
            info = self.info
            families = list(info.get('families') or [])
            order = self.order.setdefault(self.itemID, [])
            if not order:
                ranked = sorted(families, key=lambda family: (
                    not any(recipe.get('ok') for recipe in family.get('recipes') or []),
                    unicode(family.get('name') or u'')))
                order.extend(family.get('family') for family in ranked)
            for family in families:
                if family.get('family') not in order:
                    order.append(family.get('family'))
            return sorted(families, key=lambda family: order.index(family.get('family')))

        def Views(self, family):
            return dict((int(recipe.get('tier')), recipe) for recipe in family.get('recipes') or [])

        def TierOf(self, family):
            views = self.Views(family)
            known = sorted(views)
            tier = self.tierChoice.get(family.get('family'))
            if tier not in views:
                # The highest tier that can still do something, or else the highest known.
                tier = max([t for t in known if views[t].get('canApply')] or
                           [t for t in known if views[t].get('ok')] or known)
            return tier

        def SelectedFamily(self):
            families = self.Families()
            if not families:
                return None
            key = self.selected.get(self.itemID)
            for family in families:
                if family.get('family') == key:
                    return family
            return families[0]

        def SelectedRecipe(self):
            family = self.SelectedFamily()
            if family is None:
                return None
            return self.Views(family).get(self.TierOf(family))

        # ---------------------------------------------------------------- building

        def Build(self, info):
            self.info = info
            if not info.get('ok', True) and info.get('message'):
                self.headBar.Flush()
                self.stage.Flush()
                mod_para(self.stage, info.get('message'), padTop=12, padLeft=12, padRight=12)
                return
            self.BuildFit()
            self.BuildHeader()
            self.BuildStage()
            self.BuildList()
            self.BuildAttributes()
            self.BuildApplied()

        def BuildFit(self):
            """The modules fitted to the active ship by slot, the one being modified marked with an
            accent edge. A module that no schematic works on is shown dim and cannot be chosen."""
            parent = self.fitList
            parent.Flush()
            fit = self.info.get('fit') or []
            if not fit:
                mod_para(parent, u'Your ship has no modules fitted.', color=COLOR_DIM, padTop=4)
                return
            current = int(self.itemID or 0)
            for slot, title in SLOT_NAMES:
                modules = [entry for entry in fit if entry.get('slot') == slot]
                if not modules:
                    continue
                head = Container(parent=parent, align=uiconst.TOTOP, height=24, padTop=4, bgColor=COLOR_PANEL,
                                 state=uiconst.UI_DISABLED)
                mod_text(head, title, cls='EveLabelMediumBold', color=COLOR_BRIGHT, align=uiconst.CENTERLEFT, left=8)
                for entry in modules:
                    self.BuildFitRow(parent, entry, int(entry.get('itemID') or 0) == current)

        def BuildFitRow(self, parent, entry, chosen):
            usable = bool(entry.get('modifiable'))
            row = Container(parent=parent, align=uiconst.TOTOP, height=36, padTop=1,
                            state=uiconst.UI_NORMAL if usable else uiconst.UI_DISABLED)
            if chosen:
                Fill(parent=Container(parent=row, align=uiconst.TOLEFT_NOPUSH, width=3, state=uiconst.UI_DISABLED),
                     align=uiconst.TOALL, color=COLOR_BETTER, state=uiconst.UI_DISABLED)
            icon = mod_icon(row, entry.get('typeID'), 32, itemID=entry.get('itemID'), align=uiconst.CENTERLEFT, left=8)
            if icon is not None:
                icon.state = uiconst.UI_DISABLED
                if not usable:
                    icon.opacity = 0.4
            if entry.get('modified'):
                badge = mod_sprite(row, BADGE_TEXTURE, align=uiconst.CENTERRIGHT, left=6, width=15, height=15)
                badge.opacity = 0.8
            mod_label('EveLabelMedium')(parent=row, text=entry.get('name') or u'', align=uiconst.CENTERLEFT, left=46,
                                        width=FIT_WIDTH - 80, maxLines=2, state=uiconst.UI_DISABLED,
                                        color=COLOR_BRIGHT if chosen else (COLOR_TEXT if usable else COLOR_DIM))
            lines = [entry.get('name') or u'']
            if entry.get('modified'):
                lines.append(u'Modified')
            lines.append(u'Online' if entry.get('online') else u'Offline')
            if not usable:
                lines.append(u'No schematic works on this module.')
            row.hint = u'<br>'.join(lines)
            if usable:
                mod_hover(row, COLOR_BETTER)
                if chosen and getattr(row, 'wash', None) is not None:
                    row.wash.Show()
                itemID = int(entry.get('itemID') or 0)
                row.OnClick = lambda *args: self.ChooseModule(itemID)
                row.OnMouseEnter = lambda *args: row.over.Show()
                row.OnMouseExit = lambda *args: row.over.Hide()

        def ChooseModule(self, itemID):
            if self.busy or int(itemID) == int(self.itemID or 0):
                return
            self.ShowModule(itemID)

        def BuildHeader(self):
            info = self.info
            self.headBar.Flush()
            mod_icon(self.headBar, info.get('typeID'), 48, itemID=info.get('itemID'), align=uiconst.CENTERLEFT)
            mod_text(self.headBar, info.get('name') or u'', cls='EveCaptionSmall', color=COLOR_BRIGHT,
                     align=uiconst.CENTERLEFT, left=60)

        def BuildStage(self):
            stage = self.stage
            stage.Flush()
            family = self.SelectedFamily()
            recipe = self.SelectedRecipe()
            if family is None or recipe is None:
                mod_para(stage, u'You have not learned a schematic that works on this module. Schematics turn up '
                                u'in wrecks and loot containers, and other pilots sell the ones they find.',
                         color=COLOR_DIM, padTop=16, padLeft=16, padRight=16)
                return
            # The strip along the bottom: what stops the schematic, and the button.
            strip = Container(parent=stage, align=uiconst.TOBOTTOM, height=48, padLeft=12, padRight=12)
            self.button = Button(parent=strip, label=u'Apply', align=uiconst.CENTERRIGHT, fixedwidth=140,
                                 func=lambda *args: self.ApplySelected())
            try:
                from carbonui import ButtonVariant
                self.button.variant = ButtonVariant.PRIMARY
            except Exception:
                pass
            notice = self.Notice(recipe)
            if notice:
                mod_label('EveLabelMedium')(parent=strip, text=notice, align=uiconst.CENTERLEFT, color=COLOR_WARN,
                                            width=560, state=uiconst.UI_NORMAL)
            self.SetButton(recipe)
            left = Container(parent=stage, align=uiconst.TOLEFT, width=232, padding=(12, 10, 0, 0))
            right = Container(parent=stage, align=uiconst.TORIGHT, width=360, padding=(0, 10, 10, 0))
            centre = Container(parent=stage, align=uiconst.TOALL)
            self.BuildComponents(left, recipe)
            self.BuildCentre(centre, family, recipe)
            self.BuildOutcome(right, recipe)

        def Notice(self, recipe):
            if recipe.get('blocked'):
                return recipe.get('blocked')
            if recipe.get('refusal'):
                return None  # the outcome panel says it in full
            if not self.Resolve(recipe)['enough']:
                return u'You do not have all the components this schematic needs.'
            return None

        # ---------------------------------------------------------------- choices

        def PicksFor(self, recipe):
            key = (self.itemID, recipe.get('family'), int(recipe.get('tier') or 0))
            return self.picks.setdefault(key, {'spares': [], 'slots': {}})

        def Resolve(self, recipe):
            """What this application would take with the pilot's picks, worked out as the server
            works it out: the spare modules, the type for each choice slot, and whether all is there."""
            picks = self.PicksFor(recipe)
            spare = recipe.get('spare') or {}
            need = int(spare.get('need') or 0)
            spares = mod_choose_spares(spare.get('options') or [], need, picks['spares']) if need else []
            slots = [(slot, mod_choose_slot(slot, picks['slots'].get(slot.get('key'))))
                     for slot in recipe.get('slots') or []]
            enough = (all(int(entry.get('have') or 0) >= int(entry.get('quantity') or 0)
                          for entry in recipe.get('components') or []) and len(spares) >= need and
                      all(option is not None and int(option.get('have') or 0) >= int(slot.get('quantity') or 0)
                          for slot, option in slots))
            return {'spares': spares, 'slots': slots, 'enough': enough,
                    'canApply': bool(recipe.get('ok')) and enough and not recipe.get('blocked')}

        def Choices(self, recipe):
            resolved = self.Resolve(recipe)
            return {'spares': resolved['spares'],
                    'slots': dict((slot.get('key'), int(option.get('typeID')))
                                  for slot, option in resolved['slots'] if option is not None)}

        def PickSlot(self, recipe, key, typeID):
            if self.busy or typeID is None:
                return
            picks = self.PicksFor(recipe)
            if picks['slots'].get(key) == int(typeID):
                return
            picks['slots'][key] = int(typeID)
            import uthread
            uthread.new(self.Rebuild)

        def PickSpare(self, recipe, index, itemID):
            """Puts a module in one spare place. A module the pilot has only one of that already
            sits in another place swaps over, so every place keeps a module."""
            if self.busy or itemID is None:
                return
            itemID = int(itemID)
            options = (recipe.get('spare') or {}).get('options') or []
            held = dict((int(option.get('itemID')), int(option.get('quantity') or 0)) for option in options)
            chosen = list(self.Resolve(recipe)['spares'])
            if index < len(chosen) and chosen[index] == itemID:
                return
            old = chosen[index] if index < len(chosen) else None
            if chosen.count(itemID) >= held.get(itemID, 0):
                for other, value in enumerate(chosen):
                    if other != index and value == itemID:
                        if old is None:
                            chosen.pop(other)
                        else:
                            chosen[other] = old
                        break
            if index < len(chosen):
                chosen[index] = itemID
            else:
                chosen.append(itemID)
            self.PicksFor(recipe)['spares'] = chosen
            import uthread
            uthread.new(self.Rebuild)

        # ---------------------------------------------------------------- components

        def BuildComponents(self, parent, recipe):
            mod_caption(parent, u'Components', align=uiconst.TOTOP, padBottom=8)
            resolved = self.Resolve(recipe)
            tiles = []
            for need in recipe.get('components') or []:
                tiles.append({'typeID': need.get('typeID'), 'quantity': int(need.get('quantity') or 0),
                              'have': int(need.get('have') or 0),
                              'name': need.get('name') or mod_type_name(need.get('typeID'))})
            for slot, option in resolved['slots']:
                tiles.append({'typeID': option.get('typeID') if option else slot.get('typeID'),
                              'quantity': int(slot.get('quantity') or 0),
                              'have': int(option.get('have') or 0) if option else 0,
                              'name': slot.get('rule') or slot.get('name') or u'',
                              'loader': self.SlotLoader(recipe, slot, option)})
            spare = recipe.get('spare') or {}
            need = int(spare.get('need') or 0)
            byID = dict((int(option.get('itemID')), option) for option in spare.get('options') or [])
            for index in range(need):
                option = byID.get(resolved['spares'][index]) if index < len(resolved['spares']) else None
                tiles.append({'typeID': option.get('typeID') if option else self.info.get('typeID'),
                              'quantity': 1, 'have': 1 if option else 0,
                              'name': spare.get('rule') or spare.get('label') or u'Spare Module',
                              'loader': self.SpareLoader(recipe, index, option)})
            rows = (len(tiles) + 2) // 3
            holder = parent
            if rows > 3:
                # More than the stage has room for: the tiles scroll, as the Industry window's do.
                holder = ScrollContainer(parent=parent, align=uiconst.TOALL)
            grid = Container(parent=holder, align=uiconst.TOTOP, height=rows * (TILE + 24))
            for index, tile in enumerate(tiles):
                self.BuildTile(grid, index, tile['typeID'], tile['quantity'], tile['have'], tile['name'],
                               loader=tile.get('loader'))

        def SlotLoader(self, recipe, slot, option):
            quantity = int(slot.get('quantity') or 0)
            title = u'%s<br>This application takes %s.' % (slot.get('rule') or slot.get('name') or u'',
                                                          format_amount(quantity))
            chosen = int(option.get('typeID')) if option else 0
            entries = [{'typeID': entry.get('typeID'), 'key': int(entry.get('typeID')),
                        'label': u'%s x %s' % (format_amount(int(entry.get('have') or 0)), entry.get('name') or u''),
                        'selected': int(entry.get('typeID')) == chosen,
                        'usable': int(entry.get('have') or 0) >= quantity}
                       for entry in slot.get('options') or []]
            key = slot.get('key')

            def load(tooltipPanel, *args):
                mod_picker(tooltipPanel, title, entries, lambda typeID: self.PickSlot(recipe, key, typeID))
            return load

        def SpareLoader(self, recipe, index, option):
            spare = recipe.get('spare') or {}
            title = u'%s<br>Choose the module this application uses up.' % (spare.get('rule') or u'')
            chosen = int(option.get('itemID')) if option else 0
            entries = [{'typeID': entry.get('typeID'), 'key': int(entry.get('itemID')),
                        'label': u'%s x %s' % (format_amount(int(entry.get('quantity') or 0)), entry.get('name') or u''),
                        'selected': int(entry.get('itemID')) == chosen, 'usable': True,
                        'hint': entry.get('place') or u''}
                       for entry in spare.get('options') or []]

            def load(tooltipPanel, *args):
                mod_picker(tooltipPanel, title, entries, lambda itemID: self.PickSpare(recipe, index, itemID))
            return load

        def BuildTile(self, parent, index, typeID, quantity, have, name, loader=None):
            short = have < quantity
            tile = Container(parent=parent, align=uiconst.TOPLEFT, width=TILE + 14, height=TILE + 20,
                             left=(index % 3) * (TILE + 16), top=(index // 3) * (TILE + 24), state=uiconst.UI_NORMAL)
            tile.hint = u'%s x %s<br>You have %s.' % (format_amount(quantity), name, format_amount(have))
            if loader is not None:
                # A choice: hovering opens the list to choose from, as a decryptor slot does.
                tile.LoadTooltipPanel = loader
            box = Container(parent=tile, align=uiconst.CENTERTOP, width=TILE, height=TILE, state=uiconst.UI_PICKCHILDREN)
            icon = mod_icon(box, typeID, TILE - 8, align=uiconst.CENTER)
            if icon is not None and loader is not None:
                icon.state = uiconst.UI_DISABLED  # so the hover reaches the tile and its list
            if loader is not None:
                mod_sprite(box, TILE_OPTIONAL, align=uiconst.TOALL, opacity=0.4)
            # The Industry textures are white and take their colour from the window, as Industry does.
            mod_sprite(box, TILE_SHORT if short else TILE_BG, align=uiconst.TOALL,
                       color=(COLOR_WORSE if short else COLOR_BETTER)[:3] + (0.3,))
            value = Container(parent=tile, align=uiconst.CENTERBOTTOM, width=TILE, height=18, state=uiconst.UI_DISABLED)
            mod_text(value, format_amount(quantity), cls='EveLabelSmall', color=COLOR_WORSE if short else COLOR_TEXT,
                     align=uiconst.CENTER)
            mod_sprite(value, TILE_VALUE, align=uiconst.TOALL, color=(1.0, 1.0, 1.0, 0.5))

        def BuildCentre(self, parent, family, recipe):
            column = Container(parent=parent, align=uiconst.CENTER, width=300, height=STAGE_HEIGHT - 58)
            top = Container(parent=column, align=uiconst.TOTOP, height=40)
            mod_caption(top, u'Applications', align=uiconst.CENTERTOP)
            mod_text(top, format_amount(int(self.info.get('count') or 0)), cls='EveLabelLarge', color=COLOR_BRIGHT,
                     align=uiconst.CENTERTOP, top=16)
            tiers = Container(parent=column, align=uiconst.TOBOTTOM, height=26, padLeft=20, padRight=20)
            ring = Container(parent=column, align=uiconst.TOALL, padBottom=8)
            size = 190
            holder = Container(parent=ring, align=uiconst.CENTER, width=size, height=size)
            slot = Container(parent=holder, align=uiconst.CENTER, width=84, height=84, state=uiconst.UI_PICKCHILDREN)
            mod_icon(slot, self.info.get('typeID'), 64, itemID=self.info.get('itemID'), align=uiconst.CENTER)
            mod_sprite(slot, SLOT_BG, align=uiconst.TOALL, color=(1.0, 1.0, 1.0, 0.5))
            schematic = Container(parent=holder, align=uiconst.CENTERBOTTOM, width=36, height=36, top=4,
                                  state=uiconst.UI_PICKCHILDREN)
            mod_icon(schematic, recipe.get('schematicTypeID'), 32, align=uiconst.CENTER)
            mod_sprite(holder, RING, align=uiconst.TOALL, color=(1.0, 1.0, 1.0, 0.35))
            mod_sprite(holder, RING_GLOW, align=uiconst.TOALL, color=COLOR_BETTER[:3] + (0.25,))
            self.BuildTiers(tiers, family)

        def BuildTiers(self, parent, family):
            views = self.Views(family)
            names = dict((int(entry.get('tier')), entry.get('name')) for entry in family.get('schematics') or [])
            key = family.get('family')
            try:
                from eve.client.script.ui.control.toggleButtonGroup import ToggleButtonGroup
                group = ToggleButtonGroup(parent=parent, align=uiconst.TOTOP, height=24,
                                          callback=lambda btnID, *args: self.ChooseTier(key, btnID))
                for t in range(1, len(ROMAN)):
                    name = names.get(t) or u'%s Schematic %s' % (family.get('name') or u'', ROMAN[t])
                    if t in views:
                        group.AddButton(t, ROMAN[t], hint=name)
                    else:
                        group.AddButton(t, ROMAN[t], hint=u'You have not learned the %s.' % name, isDisabled=True)
                self.choosing = True
                group.SelectByID(self.TierOf(family))
            except Exception:
                mod_log_once('tier buttons', 'tier buttons')
            finally:
                self.choosing = False

        def BuildOutcome(self, parent, recipe):
            mod_caption(parent, u'Outcome', align=uiconst.TOTOP, padBottom=4)
            mod_text(parent, recipe.get('schematicName') or u'', cls='EveLabelLargeBold', color=COLOR_BRIGHT,
                     align=uiconst.TOTOP, padBottom=6)
            if recipe.get('refusal'):
                mod_para(parent, recipe.get('refusal'), color=COLOR_DIM)
                return
            scroll = ScrollContainer(parent=parent, align=uiconst.TOALL)
            ceiling = float(recipe.get('ceiling') or 0) or 1.0
            costLimit = float(recipe.get('costLimit') or 0) or 1.0
            for change in recipe.get('changes') or []:
                attr = int(change.get('attr'))
                before_value = float(change.get('valueBefore') or 0)
                after_value = float(change.get('valueAfter') or 0)
                if mod_shows_zero(attr, before_value) and mod_shows_zero(attr, after_value):
                    continue
                benefit = bool(change.get('benefit'))
                card = Container(parent=scroll, align=uiconst.TOTOP, height=50, padBottom=4, bgColor=COLOR_PANEL)
                mod_attr_icon(card, attr, align=uiconst.TOPLEFT, left=12, top=8)
                mod_text(card, mod_attr_name(attr), align=uiconst.TOPLEFT, left=44, top=5)
                step = float(change.get('deltaAfter') or 0) - float(change.get('deltaBefore') or 0)
                mod_text(card, mod_percent(step), cls='EveLabelMediumBold',
                         color=COLOR_BETTER if benefit else COLOR_WORSE, align=uiconst.TOPRIGHT, left=10, top=5)
                before, after = mod_attr_pair(attr, before_value, after_value)
                mod_text(card, u'%s  >  %s' % (before, after), color=COLOR_DIM, align=uiconst.TOPLEFT, left=44, top=23)
                mod_bar(card, float(change.get('deltaBefore') or 0), float(change.get('deltaAfter') or 0),
                        ceiling if benefit else costLimit, COLOR_BETTER if benefit else COLOR_WORSE)

        def BuildList(self):
            self.list.Flush()
            self.rows = {}
            families = self.Families()
            if not families:
                mod_para(self.list, u'You have not learned a schematic that works on this module.', color=COLOR_DIM,
                         padTop=4)
                return
            shown = [family for family in families if self.Matches(family)]
            if not shown:
                mod_para(self.list, u'None of the schematics you know for this module matches that search.',
                         color=COLOR_DIM, padTop=4)
                return
            selected = self.SelectedFamily()
            for family in shown:
                self.BuildRow(family, selected is not None and family.get('family') == selected.get('family'))

        def Matches(self, family):
            if not self.query:
                return True
            words = [family.get('name') or u'']
            for recipe in family.get('recipes') or []:
                words.extend(mod_attr_name(change.get('attr')) for change in recipe.get('changes') or [])
            text = u' '.join(unicode(word) for word in words).lower()
            return all(part in text for part in self.query.split())

        def BuildRow(self, family, selected):
            key = family.get('family')
            views = self.Views(family)
            recipe = views.get(self.TierOf(family)) or {}
            row = Container(parent=self.list, align=uiconst.TOTOP, height=52, padBottom=2, state=uiconst.UI_NORMAL,
                            bgColor=COLOR_BETTER[:3] + (0.15,) if selected else COLOR_PANEL)
            row.OnClick = lambda *args: self.SelectFamily(key)
            if selected:
                Fill(parent=row, align=uiconst.TOLEFT, width=2, color=COLOR_BETTER, state=uiconst.UI_DISABLED)
            usable = any(view.get('ok') for view in views.values())
            mod_icon(row, recipe.get('schematicTypeID'), 40, align=uiconst.CENTERLEFT, left=10)
            mod_text(row, family.get('name') or u'', cls='EveLabelLargeBold',
                     color=COLOR_BRIGHT if usable else COLOR_DIM, align=uiconst.TOPLEFT, left=60, top=7)
            # The known tiers, the chosen one brightest.
            left = 60
            for tier in range(1, len(ROMAN)):
                if tier not in views:
                    continue
                label = mod_text(row, ROMAN[tier], cls='EveLabelSmall',
                                 color=COLOR_BRIGHT if tier == self.TierOf(family) else COLOR_DIM,
                                 align=uiconst.TOPLEFT, left=left, top=29)
                left += 22
            parts = []
            for change in recipe.get('changes') or []:
                step = float(change.get('deltaAfter') or 0) - float(change.get('deltaBefore') or 0)
                parts.append(u'%s %s' % (mod_attr_name(change.get('attr')), mod_percent(step)))
            if parts:
                mod_text(row, u',  '.join(parts), cls='EveLabelSmall', color=COLOR_DIM, align=uiconst.TOPLEFT,
                         left=max(left + 12, 180), top=29)
            if recipe.get('refusal'):
                row.hint = recipe.get('refusal')
            self.rows[key] = row

        def BuildAttributes(self):
            parent = self.attrScroll
            parent.Flush()
            stats = self.info.get('stats') or []
            if not stats:
                return
            # The Change column is the same share of standard that the tier limits and the server's
            # notices count in ("a change of 5% from standard").
            changed = any(abs(float(stat.get('delta') or 0)) >= 1e-9 for stat in stats)
            if changed:
                mod_columns(parent, u'Standard', u'Now', u'Change')
            for stat in stats:
                attr = int(stat.get('attr'))
                if mod_shows_zero(attr, float(stat.get('base') or 0)) and \
                        mod_shows_zero(attr, float(stat.get('value') or 0)):
                    continue  # a placeholder such as a civilian gun's reload time
                delta = float(stat.get('delta') or 0)
                better = None if abs(delta) < 1e-9 else bool(stat.get('better'))
                standard, now = mod_attr_pair(attr, float(stat.get('base') or 0), float(stat.get('value') or 0))
                mod_stat_row(parent, attr, standard, now, better, show_standard=better is not None,
                             change=mod_percent(delta) if better is not None else None,
                             columns=3 if changed else 2)

        def BuildApplied(self):
            parent = self.appliedScroll
            parent.Flush()
            applied = self.info.get('applied') or []
            if not applied:
                mod_para(parent, u'This module has not been modified.', color=COLOR_DIM, padTop=4)
                return
            for entry in applied:
                self.BuildAppliedRow(parent, entry)

        def BuildAppliedRow(self, parent, entry):
            """One schematic and tier applied to the module: how many times, and under it what those
            applications changed, as shares of standard. Hovering shows the same with icons."""
            title = u'%d x %s Schematic %s' % (int(entry.get('count') or 0), entry.get('name') or u'',
                                               entry.get('roman') or u'')
            # Left out, as on the other tabs: a stat the client shows as zero (a civilian gun's reload time).
            hidden = set(int(stat.get('attr')) for stat in self.info.get('stats') or []
                         if mod_shows_zero(int(stat.get('attr')), float(stat.get('base') or 0)) and
                         mod_shows_zero(int(stat.get('attr')), float(stat.get('value') or 0)))
            changes = [change for change in entry.get('changes') or []
                       if abs(float(change.get('delta') or 0)) >= 1e-9 and int(change.get('attr')) not in hidden]
            row = Container(parent=parent, align=uiconst.TOTOP, height=44 if changes else 32, padBottom=2,
                            bgColor=COLOR_PANEL, state=uiconst.UI_NORMAL)
            schematic = mod_schematic_type(entry.get('family'), entry.get('tier'))
            if schematic:
                mod_icon(row, schematic, 32, align=uiconst.CENTERLEFT, left=6)
            if not changes:
                mod_text(row, title, align=uiconst.CENTERLEFT, left=46)
                return row
            mod_text(row, title, align=uiconst.TOPLEFT, left=46, top=5)
            parts = [u'%s %s' % (mod_attr_name(change.get('attr')), mod_percent(float(change.get('delta') or 0)))
                     for change in changes]
            mod_text(row, u',  '.join(parts), cls='EveLabelSmall', color=COLOR_DIM, align=uiconst.TOPLEFT, left=46, top=24)

            def load_tooltip(tooltipPanel, *args):
                try:
                    tooltipPanel.LoadGeneric3ColumnTemplate()
                    tooltipPanel.AddLabelMedium(text=title, colSpan=3, color=COLOR_BRIGHT)
                    for change in changes:
                        delta = float(change.get('delta') or 0)
                        color = COLOR_BETTER if change.get('benefit') else COLOR_WORSE
                        icon = mod_attr_icon_path(change.get('attr'))
                        # CCP's AddIconLabelValue returns (icon, label, value) and leaves the value
                        # label empty for the caller to fill, so the text is set on what comes back.
                        if icon:
                            made = tooltipPanel.AddIconLabelValue(icon, mod_attr_name(change.get('attr')), mod_percent(delta),
                                                                  valueColor=color, iconSize=20)
                        else:
                            tooltipPanel.AddSpacer(width=20, height=20)
                            made = tooltipPanel.AddLabelValue(mod_attr_name(change.get('attr')), mod_percent(delta),
                                                              valueColor=color)
                        if isinstance(made, tuple) and made and not getattr(made[-1], 'text', u''):
                            made[-1].text = mod_percent(delta)
                except Exception:
                    mod_log_once('applied tooltip', 'applied tooltip')
            row.LoadTooltipPanel = load_tooltip
            return row

        # ---------------------------------------------------------------- actions

        def OnSearch(self, *args):
            try:
                query = unicode(self.search.GetValue() or u'').strip().lower()
            except Exception:
                return
            if query != self.query:
                self.query = query
                self.BuildList()

        def SelectFamily(self, key):
            if self.busy:
                return
            self.selected[self.itemID] = key
            self.BuildStage()
            self.BuildList()

        def ChooseTier(self, key, tier):
            if getattr(self, 'choosing', False):
                return
            try:
                tier = int(tier)
            except Exception:
                return
            if self.tierChoice.get(key) == tier:
                return
            self.tierChoice[key] = tier
            import uthread
            # Rebuilt in a tasklet of its own: the buttons that called this are part of the stage.
            uthread.new(self.Rebuild)

        def Rebuild(self):
            if not self.destroyed:
                self.BuildStage()
                self.BuildList()

        def SetButton(self, recipe):
            button = getattr(self, 'button', None)
            if button is None or button.destroyed:
                return
            hint = u''
            resolved = self.Resolve(recipe)
            if not resolved['canApply']:
                hint = recipe.get('blocked') or recipe.get('refusal') or u''
                if not hint and not resolved['enough']:
                    hint = u'You do not have all the components this schematic needs.'
            try:
                if resolved['canApply'] and not self.busy:
                    button.Enable()
                else:
                    button.Disable()
            except Exception:
                pass
            button.hint = hint

        def ApplySelected(self):
            recipe = self.SelectedRecipe()
            if recipe is not None:
                self.Apply(recipe)

        def Apply(self, recipe):
            if self.busy:
                return
            self.busy = True
            try:
                self.button.Disable()
            except Exception:
                pass

            choices = json.dumps(self.Choices(recipe))

            def run():
                try:
                    reply = mod_call('ReverieModApply', self.itemID, recipe.get('family'), int(recipe.get('tier')), choices)
                    mod_notify(reply.get('message') or u'The modification could not be completed.')
                    if reply.get('ok'):
                        previous = reply.get('previousItemID')
                        if previous and previous != reply.get('itemID'):
                            MOD_STATE['values'].pop(int(previous), None)
                        values = reply.get('values') or {}
                        mod_store({reply.get('itemID'): values})
                        stored = MOD_STATE['values'].get(int(reply.get('itemID')))
                        if stored:
                            mod_push_to_dogma(int(reply.get('itemID')), stored)
                        self.itemID = reply.get('itemID') or self.itemID
                        # A split stack gives the module a new ID, and it keeps its order and choice.
                        if previous and previous != self.itemID:
                            if previous in self.order:
                                self.order[self.itemID] = self.order.pop(previous)
                            if previous in self.selected:
                                self.selected[self.itemID] = self.selected.pop(previous)
                            for key in [key for key in self.picks if key[0] == previous]:
                                self.picks[(self.itemID,) + key[1:]] = self.picks.pop(key)
                finally:
                    self.busy = False
                if not self.destroyed:
                    self.Reload()

            import uthread
            uthread.new(run)

    # The Modification Schematics window, laid out as the Stellar Log lays out its log (after
    # Starlight Vega's lists): the schematics the pilot has learned down the left under a bar for
    # each kind, the chosen row tinted with an accent edge, and a page on the right for the chosen
    # family, with its schematic, the I to V buttons and three tabs (what it changes, what each
    # application takes, and the modules it works on).
    BOOK_LIST_WIDTH = 300
    BOOK_SIZE_COLUMN = 76
    SIZE_NAMES = {1: u'Small', 2: u'Medium', 4: u'Large', 8: u'X-Large'}
    COLOR_STRIPE = (1.0, 1.0, 1.0, 0.02)

    def mod_group_sample(groupID):
        """A published module of the group, for the group's icon."""
        try:
            import evetypes
            found = sorted(typeID for typeID in evetypes.GetTypeIDsByGroup(int(groupID)) if evetypes.IsPublished(typeID))
            # A plain Tech I module where the group has one, so the icon carries no meta tag.
            for typeID in found:
                try:
                    if evetypes.GetMetaGroupID(typeID) in (None, 0, 1):
                        return typeID
                except Exception:
                    break
            return found[0] if found else None
        except Exception:
            return None

    def mod_hover(row, chosenColor=None):
        """The chosen and hovered shades of a list row, as EVE's lists show them, behind its content."""
        row.wash = None
        if chosenColor is not None:
            row.wash = Fill(parent=row, align=uiconst.TOALL, color=chosenColor[:3] + (0.15,), state=uiconst.UI_DISABLED)
            row.wash.Hide()
        row.over = Fill(parent=row, align=uiconst.TOALL, color=(1.0, 1.0, 1.0, 0.05), state=uiconst.UI_DISABLED)
        row.over.Hide()

    class BookKindBar(Container):
        """The bar over a kind's schematics in the list."""
        default_height = 26
        default_align = uiconst.TOTOP
        default_state = uiconst.UI_DISABLED

        def ApplyAttributes(self, attributes):
            attributes['bgColor'] = COLOR_PANEL
            super(BookKindBar, self).ApplyAttributes(attributes)
            mod_caption(self, unicode(attributes.get('label') or u''), align=uiconst.CENTERLEFT, left=12)
            Fill(parent=self, align=uiconst.TOBOTTOM_NOPUSH, height=1, color=COLOR_LINE, state=uiconst.UI_DISABLED)

    class BookFamilyRow(Container):
        """One family in the list: the icon of its highest learned schematic, its name, and a pip
        for each tier, lit for the tiers the pilot has learned."""
        default_height = 46
        default_align = uiconst.TOTOP
        default_state = uiconst.UI_NORMAL

        def ApplyAttributes(self, attributes):
            super(BookFamilyRow, self).ApplyAttributes(attributes)
            self.family = attributes.get('family') or {}
            self.pick = attributes.get('pick')
            family = self.family
            known = sorted(int(tier) for tier in family.get('tiers') or [])
            entries = dict((int(entry.get('tier')), entry) for entry in family.get('schematics') or [])
            self.edge = Fill(parent=Container(parent=self, align=uiconst.TOLEFT_NOPUSH, width=3, state=uiconst.UI_DISABLED),
                             align=uiconst.TOALL, padding=(0, 8, 0, 8), color=COLOR_BETTER, state=uiconst.UI_DISABLED)
            self.edge.Hide()
            top = entries.get(known[-1] if known else 1) or {}
            if top.get('typeID'):
                icon = mod_icon(self, top.get('typeID'), 32, align=uiconst.CENTERLEFT, left=12)
                if icon is not None:
                    icon.state = uiconst.UI_DISABLED
            mod_text(self, family.get('name') or u'', cls='EveLabelMediumBold', color=COLOR_BRIGHT,
                     align=uiconst.TOPLEFT, left=54, top=8)
            for tier in range(1, len(ROMAN)):
                lit = tier in known
                Fill(parent=self, align=uiconst.TOPLEFT, left=54 + (tier - 1) * 9, top=29, width=6, height=6,
                     color=COLOR_BETTER[:3] + (0.9,) if lit else (1.0, 1.0, 1.0, 0.14), state=uiconst.UI_DISABLED)
            self.hint = u'<br>'.join(entries[tier].get('name') or u'' for tier in known if tier in entries)
            Fill(parent=Container(parent=self, align=uiconst.TOBOTTOM_NOPUSH, height=1, state=uiconst.UI_DISABLED),
                 align=uiconst.TOALL, color=(1.0, 1.0, 1.0, 0.06), state=uiconst.UI_DISABLED)
            mod_hover(self, COLOR_BETTER)

        def OnClick(self, *args):
            if self.pick is not None:
                self.pick(self.family.get('family'))

        def OnMouseEnter(self, *args):
            self.over.Show()

        def OnMouseExit(self, *args):
            self.over.Hide()

        def mark(self, chosen):
            if chosen:
                self.edge.Show()
                self.wash.Show()
            else:
                self.edge.Hide()
                self.wash.Hide()

    class BookWindow(Window):
        default_windowID = BOOK_WINDOW_ID
        default_name = BOOK_WINDOW_ID
        default_caption = u'Modification Schematics'
        default_width = 940
        default_height = 640
        default_minSize = (780, 480)
        default_isStackable = False
        default_iconNum = BOOK_ICON

        def ApplyAttributes(self, attributes):
            super(BookWindow, self).ApplyAttributes(attributes)
            self.book = None
            self.query = u''
            self.tierChoice = {}
            self.chosen = None
            self.rows = []
            self.scrolls = {}
            self.headInfo = None
            self.limitLabel = None
            try:
                self.SetMinSize(self.default_minSize)
            except Exception:
                pass
            try:
                self.Layout()
            except Exception:
                mod_log_once('BookWindow.Layout', 'BookWindow.Layout')
            self.Reload()

        # -------------------------------------------------- layout

        def Layout(self):
            left = Container(parent=self.content, align=uiconst.TOLEFT, width=BOOK_LIST_WIDTH)
            Fill(parent=Container(parent=self.content, align=uiconst.TOLEFT, width=1, state=uiconst.UI_DISABLED),
                 align=uiconst.TOALL, color=COLOR_LINE, state=uiconst.UI_DISABLED)
            page = Container(parent=self.content, align=uiconst.TOALL, padLeft=12)

            head = Container(parent=left, align=uiconst.TOTOP, height=36, bgColor=COLOR_PANEL, state=uiconst.UI_DISABLED)
            mod_text(head, u'Learned Schematics', cls='EveLabelLargeBold', color=COLOR_BRIGHT, align=uiconst.CENTERLEFT,
                     left=12)
            self.countLabel = mod_text(head, u'', cls='EveLabelMedium', color=COLOR_DIM, align=uiconst.CENTERRIGHT, left=12)
            Fill(parent=head, align=uiconst.TOBOTTOM_NOPUSH, height=1, color=COLOR_LINE, state=uiconst.UI_DISABLED)
            self.search = None
            try:
                from carbonui.control.singlelineedits.singleLineEditText import SingleLineEditText
                self.search = SingleLineEditText(parent=left, align=uiconst.TOTOP, padding=(8, 8, 8, 8),
                                                 hintText=u'Search', OnChange=self.OnSearch)
            except Exception:
                mod_log_once('book search', 'book search field')
            scroll = ScrollContainer(parent=left, align=uiconst.TOALL)
            self.list = ContainerAutoSize(parent=scroll, align=uiconst.TOTOP)

            # Not `self.header`, which is the Window's own.
            self.pageHead = Container(parent=page, align=uiconst.TOTOP, height=88, bgColor=COLOR_PANEL)
            body = Container(parent=page, align=uiconst.TOALL, padTop=10)
            panels = {}
            for key in ('effects', 'materials', 'modules'):
                panels[key] = Container(parent=body, align=uiconst.TOALL, padTop=6)
                self.scrolls[key] = ScrollContainer(parent=panels[key], align=uiconst.TOALL, padRight=4)
            try:
                from carbonui.control.tabGroup import TabGroup
                tabs = TabGroup(parent=body, align=uiconst.TOTOP, idx=0, groupID='reverieBookTabs')
                tabs.AddTab(u'Effects', panels['effects'], tabID='effects')
                tabs.AddTab(u'Materials', panels['materials'], tabID='materials')
                tabs.AddTab(u'Modules', panels['modules'], tabID='modules')
                tabs.AutoSelect()
            except Exception:
                mod_log_once('book tabs', 'book tabs')

        # -------------------------------------------------- data

        def OnSearch(self, *args):
            try:
                query = unicode(self.search.GetValue() or u'').strip().lower()
            except Exception:
                return
            if query == self.query:
                return
            self.query = query
            if self.book is not None:
                try:
                    self.Build(self.book)
                except Exception:
                    mod_log_once('BookWindow.Build', 'BookWindow.Build')

        def Matches(self, family):
            if not self.query:
                return True
            words = [family.get('name') or u'', family.get('works') or u'']
            words.extend(stat.get('name') or u'' for stat in family.get('stats') or [])
            words.extend(mod_attr_name(stat.get('attr')) for stat in family.get('stats') or [] if stat.get('attr'))
            words.extend(group.get('name') or u'' for group in family.get('groups') or [])
            words.extend(group.get('word') or u'' for group in family.get('groups') or [])
            text = u' '.join(unicode(word) for word in words).lower()
            return all(part in text for part in self.query.split())

        def Reload(self):
            import uthread
            uthread.new(self.Fill)

        def Fill(self):
            reply = mod_call('ReverieModBook')
            if self.destroyed:
                return
            self.book = reply
            try:
                self.Build(reply)
            except Exception:
                mod_log_once('BookWindow.Build', 'BookWindow.Build')

        def Known(self):
            return [family for family in (self.book or {}).get('families') or [] if family.get('tiers')]

        def Family(self):
            for family in self.Known():
                if family.get('family') == self.chosen:
                    return family
            return None

        def KindName(self, key):
            for kind in (self.book or {}).get('kinds') or []:
                if kind.get('key') == key:
                    return kind.get('name') or u''
            return unicode(key or u'').title()

        def Build(self, book):
            self.list.Flush()
            self.rows = []
            if not book.get('ok', True) and book.get('message'):
                self.ClearPage()
                mod_para(self.scrolls['effects'], book.get('message'), padTop=8)
                return
            known = self.Known()
            count = sum(len(family.get('tiers') or []) for family in known)
            self.countLabel.text = unicode(count) if count else u''
            if not known:
                self.ClearPage()
                mod_para(self.list, u'You have not learned any modification schematics yet. Schematics turn up in '
                                    u'wrecks and loot containers, and you learn one by choosing Learn Schematic '
                                    u'from its menu.', color=COLOR_DIM, padding=(12, 4, 12, 0))
                return
            shown = [family for family in known if self.Matches(family)]
            # The families under their kinds, in the market's order; a kind the server does not
            # name goes last under its own key.
            kinds = [kind.get('key') for kind in book.get('kinds') or []]
            for family in shown:
                if family.get('kind') not in kinds:
                    kinds.append(family.get('kind'))
            listed = []
            for kindKey in kinds:
                members = sorted([family for family in shown if family.get('kind') == kindKey],
                                 key=lambda family: unicode(family.get('name') or u''))
                if not members:
                    continue
                BookKindBar(parent=self.list, label=self.KindName(kindKey))
                for family in members:
                    self.rows.append(BookFamilyRow(parent=self.list, family=family, pick=self.Choose))
                    listed.append(family.get('family'))
            if not shown:
                mod_para(self.list, u'None of the schematics you know matches that search.', color=COLOR_DIM,
                         padding=(12, 4, 12, 0))
            if self.chosen not in [family.get('family') for family in known]:
                self.chosen = listed[0] if listed else known[0].get('family')
            self.ShowFamily()

        def Choose(self, key):
            if key == self.chosen:
                return
            self.chosen = key
            self.ShowFamily()

        def ClearPage(self):
            self.pageHead.Flush()
            self.headInfo = None
            for scroll in self.scrolls.values():
                scroll.Flush()

        # -------------------------------------------------- the page

        def ShowFamily(self):
            for row in self.rows:
                row.mark(row.family.get('family') == self.chosen)
            self.ClearPage()
            family = self.Family()
            if family is None:
                return
            key = family.get('family')
            known = sorted(int(tier) for tier in family.get('tiers') or [])
            tier = self.tierChoice.get(key)
            if tier not in known:
                tier = known[-1]
            self.tierChoice[key] = tier
            self.BuildHeader(family, tier, known)
            self.FillTier(family, tier)
            try:
                self.BuildModules(family)
            except Exception:
                mod_log_once('book modules', 'book modules page')

        def BuildHeader(self, family, tier, known):
            names = dict((int(entry.get('tier')), entry.get('name')) for entry in family.get('schematics') or [])
            side = Container(parent=self.pageHead, align=uiconst.TORIGHT, width=210, padRight=12)
            self.headInfo = Container(parent=self.pageHead, align=uiconst.TOALL, padLeft=12)
            key = family.get('family')
            try:
                from eve.client.script.ui.control.toggleButtonGroup import ToggleButtonGroup
                group = ToggleButtonGroup(parent=side, align=uiconst.TOTOP, height=26, padTop=16,
                                          callback=lambda btnID, *args: self.ChooseTier(key, btnID))
                for t in range(1, len(ROMAN)):
                    name = names.get(t) or u'%s Schematic %s' % (family.get('name') or u'', ROMAN[t])
                    if t in known:
                        group.AddButton(t, ROMAN[t], hint=name)
                    else:
                        group.AddButton(t, ROMAN[t], hint=u'You have not learned the %s.' % name, isDisabled=True)
                group.SelectByID(tier)
            except Exception:
                mod_log_once('book tier buttons', 'book tier buttons')
            self.limitLabel = mod_text(side, u'', color=COLOR_DIM, align=uiconst.TOPRIGHT, top=50)

        def ChooseTier(self, key, tier):
            try:
                tier = int(tier)
            except Exception:
                return
            family = self.Family()
            if family is None or family.get('family') != key or self.tierChoice.get(key) == tier:
                return
            self.tierChoice[key] = tier
            self.FillTier(family, tier)

        def FillTier(self, family, tier):
            """The parts of the page that follow the chosen tier."""
            entry = dict((int(e.get('tier')), e) for e in family.get('schematics') or []).get(tier) or {}
            if self.headInfo is not None and not self.headInfo.destroyed:
                self.headInfo.Flush()
                if entry.get('typeID'):
                    mod_icon(self.headInfo, entry.get('typeID'), 64, align=uiconst.CENTERLEFT)
                mod_text(self.headInfo, entry.get('name') or family.get('name') or u'', cls='EveCaptionMedium',
                         color=COLOR_BRIGHT, align=uiconst.TOPLEFT, left=78, top=18)
                mod_text(self.headInfo, self.KindName(family.get('kind')), color=COLOR_DIM, align=uiconst.TOPLEFT,
                         left=78, top=48)
            ceilings = (self.book or {}).get('ceilings') or []
            if self.limitLabel is not None and not self.limitLabel.destroyed:
                self.limitLabel.text = (u'Up to %s from standard' % mod_percent(float(ceilings[tier - 1]), signed=False)
                                        if tier <= len(ceilings) else u'')
            for key, build in (('effects', self.BuildEffects), ('materials', self.BuildMaterials)):
                scroll = self.scrolls.get(key)
                if scroll is None or scroll.destroyed:
                    continue
                scroll.Flush()
                try:
                    build(family, tier, entry)
                except Exception:
                    mod_log_once('book %s' % key, 'book %s page' % key)

        def BuildEffects(self, family, tier, entry):
            """What one application changes at this tier, as signed shares of the module's own value."""
            parent = self.scrolls['effects']
            descriptions = family.get('descriptions') or []
            text = descriptions[tier - 1] if tier - 1 < len(descriptions) else u''
            if text:
                mod_para(parent, text, padTop=4, padRight=8, padBottom=4)
            mod_header(parent, u'Each Application')
            for index, stat in enumerate(family.get('stats') or []):
                steps = stat.get('steps') or []
                step = steps[tier - 1] if tier - 1 < len(steps) else None
                row = Container(parent=parent, align=uiconst.TOTOP, height=26, state=uiconst.UI_NORMAL)
                if stat.get('main'):
                    name = u'Main function'
                    row.hint = (u'The work the module is built to do, which is its damage, repair amount, range '
                                u'or bonus, whichever it gives.')
                elif stat.get('penalty'):
                    name = u'Drawback'
                    row.hint = (u'The drawback the module already carries, such as the signature radius a shield '
                                u'extender adds or the mass an armor plate adds.')
                else:
                    mod_attr_icon(row, stat.get('attr'), align=uiconst.CENTERLEFT, left=6)
                    name = mod_attr_name(stat.get('attr'))
                    if stat.get('optional'):
                        row.hint = u'Changed only on modules that have this attribute.'
                if step is None:
                    mod_text(row, name, color=COLOR_DIM, align=uiconst.CENTERLEFT, left=34)
                    mod_text(row, u'From tier %s' % ROMAN[int(stat.get('fromTier') or 4)], color=COLOR_DIM,
                             align=uiconst.CENTERRIGHT, left=10)
                else:
                    mod_text(row, name, align=uiconst.CENTERLEFT, left=34)
                    value = float(step)
                    # A main-function or drawback entry is signed by what happens to it: the main
                    # function grows or shrinks, the drawback grows or shrinks.
                    if stat.get('main'):
                        value = abs(value) if stat.get('benefit') else -abs(value)
                    elif stat.get('penalty'):
                        value = -abs(value) if stat.get('benefit') else abs(value)
                    color = COLOR_BETTER if stat.get('benefit') else COLOR_WORSE
                    mod_text(row, mod_percent(value, signed=True), cls='EveLabelMediumBold', color=color,
                             align=uiconst.CENTERRIGHT, left=10)
                if index % 2 == 1:
                    Fill(parent=row, align=uiconst.TOALL, color=COLOR_STRIPE, state=uiconst.UI_DISABLED)
            mod_para(parent, u'Each application moves the module by these shares of its standard value, until the '
                             u'change reaches the limit of the tier.', color=COLOR_DIM, padTop=10, padRight=8)

        def BuildMaterials(self, family, tier, entry):
            """What one application takes at this tier, for each size of module."""
            parent = self.scrolls['materials']
            materials = dict((int(m.get('tier')), m) for m in family.get('materials') or []).get(tier) or {}
            sizes = [int(size) for size in (self.book or {}).get('sizes') or [1, 2, 4, 8]]
            mod_para(parent, u'Each application of the %s takes the materials below, in amounts that depend on '
                             u'the size of the module being modified.' % (entry.get('name') or u'schematic'),
                     padTop=4, padRight=8, padBottom=4)
            mod_header(parent, u'Materials')
            heads = Container(parent=parent, align=uiconst.TOTOP, height=18, state=uiconst.UI_DISABLED)
            for column, size in enumerate(reversed(sizes)):
                mod_text(heads, SIZE_NAMES.get(size, u'Size %d' % size), cls='EveLabelSmall', color=COLOR_DIM,
                         align=uiconst.CENTERRIGHT, left=10 + column * BOOK_SIZE_COLUMN)
            for index, item in enumerate(materials.get('items') or []):
                row = Container(parent=parent, align=uiconst.TOTOP, height=34)
                mod_icon(row, item.get('typeID'), 26, align=uiconst.CENTERLEFT, left=4)
                mod_text(row, item.get('name') or u'', align=uiconst.CENTERLEFT, left=40)
                for column, size in enumerate(reversed(sizes)):
                    mod_text(row, format_amount(int(item.get('quantity') or 0) * size), cls='EveLabelMediumBold',
                             color=COLOR_BRIGHT, align=uiconst.CENTERRIGHT, left=10 + column * BOOK_SIZE_COLUMN)
                if index % 2 == 1:
                    Fill(parent=row, align=uiconst.TOALL, color=COLOR_STRIPE, state=uiconst.UI_DISABLED)
            slots = materials.get('slots') or []
            if slots:
                mod_header(parent, u'Materials of Your Choice')
                mod_para(parent, u'For each of these you choose which of your items the application uses up, and '
                                 u'the items you choose make no difference to the outcome.', padRight=8, padBottom=4)
                for index, slot in enumerate(slots):
                    row = Container(parent=parent, align=uiconst.TOTOP, height=34, state=uiconst.UI_NORMAL)
                    if slot.get('typeID'):
                        icon = mod_icon(row, slot.get('typeID'), 26, align=uiconst.CENTERLEFT, left=4)
                        if icon is not None:
                            icon.state = uiconst.UI_DISABLED
                    mod_text(row, slot.get('rule') or slot.get('name') or u'', align=uiconst.CENTERLEFT, left=40)
                    for column, size in enumerate(reversed(sizes)):
                        mod_text(row, format_amount(int(slot.get('quantity') or 0) * size), cls='EveLabelMediumBold',
                                 color=COLOR_BRIGHT, align=uiconst.CENTERRIGHT, left=10 + column * BOOK_SIZE_COLUMN)
                    if index % 2 == 1:
                        Fill(parent=row, align=uiconst.TOALL, color=COLOR_STRIPE, state=uiconst.UI_DISABLED)
            spare = int(materials.get('spare') or 0)
            if spare:
                mod_header(parent, u'Spare Modules')
                mod_para(parent, (u'This tier also takes %s, which can be any version of the module being modified, '
                                  u'from the Tech I module to a faction one. You choose which of yours is used up in '
                                  u'the Modify Module window. Fitted modules and modules that have been modified or '
                                  u'mutated are never used up as spares.')
                         % (u'one spare module' if spare == 1 else u'%d spare modules' % spare), padRight=8)
            mod_para(parent, u'A module\'s size is read from the charges it takes, or from the powergrid it needs '
                             u'when it takes none.', color=COLOR_DIM, padTop=10, padRight=8)

        def BuildModules(self, family):
            """The kinds of module the family works on, each with the icon of one of its modules."""
            parent = self.scrolls['modules']
            works = family.get('works') or mod_and_list(mod_group_words(family.get('groups')))
            if works:
                mod_para(parent, u'Works on %s.' % works, padTop=4, padRight=8, padBottom=6)
            kinds = {}
            for group in family.get('groups') or []:
                word = group.get('word') or GROUP_WORDS.get(int(group.get('groupID') or 0)) or unicode(group.get('name') or u'').lower()
                if word:
                    kinds.setdefault(word, []).append(group)
            for index, word in enumerate(sorted(kinds, key=lambda w: w.lower())):
                groups = kinds[word]
                row = Container(parent=parent, align=uiconst.TOTOP, height=36, state=uiconst.UI_NORMAL)
                sample = None
                for group in groups:
                    sample = mod_group_sample(group.get('groupID'))
                    if sample:
                        break
                if sample:
                    icon = mod_icon(row, sample, 28, align=uiconst.CENTERLEFT, left=4)
                    if icon is not None:
                        icon.state = uiconst.UI_DISABLED
                mod_text(row, word[:1].upper() + word[1:], align=uiconst.CENTERLEFT, left=42)
                row.hint = u'<br>'.join(unicode(group.get('name') or u'') for group in groups)
                if index % 2 == 1:
                    Fill(parent=row, align=uiconst.TOALL, color=COLOR_STRIPE, state=uiconst.UI_DISABLED)


def format_amount(value):
    try:
        from localization.formatters import FormatNumeric
        return FormatNumeric(int(value), useGrouping=True)
    except Exception:
        return u'{:,}'.format(int(value))


# ------------------------------------------------------------------ Neocom button

def mod_install_neocom_button():
    from eve.client.script.ui.shared.neocom.neocom import fixedButtonExtension as fbe
    from eve.client.script.ui.shared.neocom.neocom.btnData.btnDataNode import BtnDataNode
    from eve.client.script.ui.shared.neocom.neocom import neocomButtonClasses, neocomConst
    from eve.client.script.ui.shared.neocom.neocom.buttons.buttonWindow import ButtonWindow

    class SchematicsButtonData(BtnDataNode):
        def __init__(self, parent):
            BtnDataNode.__init__(self, parent=parent, btnType=neocomConst.BTNTYPE_WINDOW, wndCls=BookWindow,
                                 btnID=NEOCOM_BTN_ID, label=u'Modification Schematics', iconPath=BOOK_ICON,
                                 isRemovable=False, isDraggable=False, analyticID='reverie_mod_schematics')

        def RemoveChildWindow(self, wnd):
            # The client's own version drops a fixed button from its row once its window closes.
            for child in list(self.children):
                child.Remove()
            self.SetClosed()

    class SchematicsButton(ButtonWindow):
        def OnClickCommand(self):
            if BookWindow.GetIfOpen(windowID=BOOK_WINDOW_ID) is None:
                BookWindow.Open(windowID=BOOK_WINDOW_ID)
                return
            try:
                ButtonWindow.OnClickCommand(self)
            except Exception:
                BookWindow.CloseIfOpen(windowID=BOOK_WINDOW_ID)

    try:
        signal = fbe.signals.Signal(signalName='on_visible_changed')
    except Exception:
        signal = fbe.signals.Signal()

    class SchematicsExtension(fbe.FixedButtonExtension):
        sort_priority = 2

        @property
        def is_visible(self):
            return True

        @property
        def on_visible_changed(self):
            return signal

        def create_button_data(self, parent):
            return SchematicsButtonData(parent)

    neocomButtonClasses.NEOCOM_BUTTON_CLASSES_BY_ID[NEOCOM_BTN_ID] = SchematicsButton
    neocom = sm.GetService('neocom')
    old = MOD_STATE.get('neocom')
    if old is not None:
        try:
            neocom.UnregisterFixedButtonExtension(old)
        except Exception:
            mod_log_once('neocom unregister', 'neocom unregister')
    extension = SchematicsExtension()
    neocom.RegisterFixedButtonExtension(extension)
    MOD_STATE['neocom'] = extension
    try:
        if getattr(neocom, 'fixedButtonDataRoot', None) is not None:
            neocom._ReconstructFixedButtonDataRoot()
    except Exception:
        mod_log_once('neocom rebuild', 'neocom rebuild')


# ------------------------------------------------------------------ events

class ModListener(object):
    __notifyevents__ = ['OnSessionChanged', 'OnItemChange']

    def __init__(self):
        self.arrived = set()

    def OnSessionChanged(self, isRemote, sess, change):
        if 'charid' in change or 'stationid' in change or 'solarsystemid' in change or 'shipid' in change:
            import uthread
            uthread.new(mod_refresh_mine)

    def OnItemChange(self, item, change, *args):
        """A module that becomes the pilot's by a trade, a contract or a wreck may carry
        modifications the client has not heard of, so the server is asked, once for a burst."""
        try:
            itemID = getattr(item, 'itemID', None)
            if getattr(item, 'ownerID', None) != session.charid or not getattr(item, 'singleton', 0):
                return
            if not isinstance(itemID, (int, long)) or itemID in MOD_STATE['values']:
                return
            if itemID in MOD_STATE.setdefault('asked', set()) or not mod_is_module_type(item.typeID):
                return
        except Exception:
            mod_log_once('listener item', 'listener OnItemChange')
            return
        first = not self.arrived
        self.arrived.add(itemID)
        if not first:
            return

        def later():
            import blue
            blue.pyos.synchro.SleepWallclock(400)
            itemIDs, self.arrived = list(self.arrived), set()
            mod_ask(itemIDs)
        import uthread
        uthread.new(later)


def mod_install_listener():
    old = MOD_STATE.get('listener')
    if old is not None:
        try:
            sm.UnregisterNotify(old)
        except Exception:
            pass
    listener = ModListener()
    sm.RegisterNotify(listener)
    MOD_STATE['listener'] = listener


# ------------------------------------------------------------------ install

MOD_PATCHES = (
    ('dogma', mod_patch_dogma),
    ('info', mod_patch_info),
    ('infoTabs', mod_patch_info_tabs),
    ('checkers', mod_patch_checkers),
    ('menu', mod_patch_menu),
    ('hud', mod_patch_hud),
    ('fitting', mod_patch_fitting),
    ('badge', mod_patch_badge),
    ('listener', mod_install_listener),
)


def mod_install():
    generation = MOD_STATE.get('generation', 0) + 1
    MOD_STATE['generation'] = generation

    def attempt():
        import blue
        done = set()
        tries = -1
        # The script runs at account login, and a pilot may wait at character selection for as
        # long as they like, so this keeps trying (every 2 s) until everything is in or a newer
        # copy of the script takes over.
        while True:
            tries += 1
            if MOD_STATE.get('generation') != generation:
                return
            for name, patch in MOD_PATCHES:
                if name in done:
                    continue
                try:
                    patch()
                    done.add(name)
                except Exception:
                    if tries in (0, 119):
                        mod_log_once('%s %d' % (name, tries), '%s patch (try %d)' % (name, tries + 1))
            # The Neocom and the pilot's values need a character, which a login script runs before.
            try:
                if 'neocom' not in done and UI_ERROR is None and sm.IsServiceRunning('neocom'):
                    mod_install_neocom_button()
                    done.add('neocom')
            except Exception:
                if tries in (0, 119):
                    mod_log_once('neocom %d' % tries, 'neocom button (try %d)' % (tries + 1))
            try:
                if 'values' not in done and session.charid:
                    mod_refresh_mine()
                    done.add('values')
            except Exception:
                if tries in (0, 119):
                    mod_log_once('values %d' % tries, 'values (try %d)' % (tries + 1))
            if len(done) == len(MOD_PATCHES) + 2:
                mod_log('installed, %d modified modules known' % len(MOD_STATE['values']))
                return
            blue.pyos.synchro.SleepWallclock(2000)

    import uthread
    uthread.new(attempt)


try:
    if UI_ERROR is None:
        for _window_id in (MODIFY_WINDOW_ID, BOOK_WINDOW_ID):
            try:
                Window.CloseIfOpen(windowID=_window_id)
            except Exception:
                pass
    mod_install()
except Exception:
    mod_log_once('install', 'install')
