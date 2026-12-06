# -*- coding: utf-8 -*-
# Reverie's Field Assemblers, the client's half (Python 2.7), ported from Scarlet's
# tools/ClientMods/ingame/evejs_assembler.py. The server sends this at login through Reverie's
# login scripts, after a preamble that sets REVERIE_DATA (this mod's clientData from defs/layer.js):
#
#   REVERIE_DATA['assemblers']  {kinds: [{key, name, typeID, activity, blueprintGroups, ...}],
#                                loadedFlag: 152, scarlet: {assemblers, processing}}
#
# A field assembler holds a blueprint, not a charge. The server (server/lib/assembler.js) parks
# the blueprint item in the ship under flag 152, so the client never sees anything in the module.
# This script gives the module button what a charge would have given it:
#   - drag a blueprint onto the module to load that very blueprint (OnDropData);
#   - right-click: "Load blueprint" lists every blueprint of the module's kind in reach (the
#     client's own ammo list stops at chargeGroup5 and lumps copies with originals), then the
#     loaded blueprint (show info), the job under way, and "Unload blueprint" (GetMenu);
#   - the button keeps the module's own icon, so its cycle shows, and puts in its corner the runs
#     left on a copy, or the time left while it builds (Setup, plus a refresh each second).
# Loading and unloading are the ordinary dogma LoadAmmo and UnloadAmmo calls, which the mod's
# server half takes over for these modules. What is loaded and the jobs under way come from
# ReverieFieldAssemblersState on dynamicItemService, asked every few seconds while an assembler
# button is on screen and straight after a load or unload.
#
# In a Scarlet tree its own evejs_assembler.py does all of this, and this script stays idle.
# Each patch keeps the client's original on the function (reverie_original) and wraps that, so a
# second login never stacks. Errors go to the client log under "reverie.assemblers" and never
# reach the player.
import sys
import json
import time
import logging

_log = logging.getLogger('reverie.assemblers')

try:
    _DATA = REVERIE_DATA
except NameError:
    _DATA = {}

STATE = getattr(sys, '_reverie_assemblers', None)
if STATE is None:
    STATE = {}
    sys._reverie_assemblers = STATE

_ASSEMBLERS = _DATA.get('assemblers') or {}
KINDS = {}
for _kind in (_ASSEMBLERS.get('kinds') or []):
    try:
        KINDS[int(_kind.get('typeID'))] = _kind
    except Exception:
        pass
SCARLET = bool((_ASSEMBLERS.get('scarlet') or {}).get('assemblers'))
FLAG_LOADED = int(_ASSEMBLERS.get('loadedFlag') or 152)

CATEGORY_BLUEPRINT = 9
FLAG_HANGAR = 4
# Cargo Container, Secure Cargo Container, Audit Log Secure Container, Freight Container.
CONTAINER_GROUPS = (12, 340, 448, 649)
COPY_SINGLETON = 2
MENU_FLAT_LIMIT = 15
REFRESH_SECONDS = 1.0
POLL_SECONDS = 4.0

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


def builtin(name):
    import __builtin__
    return getattr(__builtin__, name, None)


def original_of(current):
    return getattr(current, 'reverie_original', None) or current


def kind_of(type_id):
    try:
        return KINDS.get(int(type_id))
    except Exception:
        return None


def is_assembler(module_info):
    try:
        return kind_of(module_info.typeID) is not None
    except Exception:
        return False


def is_reaction(kind):
    return (kind or {}).get('activity') == 'reaction'


def word(kind):
    return 'formula' if is_reaction(kind) else 'blueprint'


# ------------------------------------------------------------------ server state

STATE.setdefault('view', {'shipID': None, 'modules': {}, 'at': 0.0})


def ship_id():
    try:
        return int(builtin('session').shipid or 0)
    except Exception:
        return 0


def fetch():
    """Asks the server what is loaded in this ship's assemblers."""
    ship = ship_id()
    if not ship:
        return
    try:
        raw = builtin('sm').RemoteSvc('dynamicItemService').ReverieFieldAssemblersState(ship)
        if isinstance(raw, str):
            raw = raw.decode('utf-8')
        answer = json.loads(raw)
    except Exception:
        log_once('fetch', 'ReverieFieldAssemblersState')
        return
    if not answer.get('ok'):
        return
    STATE['view'] = {'shipID': ship, 'modules': answer.get('modules') or {}, 'at': time.time()}


def fetch_soon(delay=0.75):
    def later():
        import blue
        blue.pyos.synchro.SleepWallclock(int(delay * 1000))
        fetch()
        refresh_all()
    import uthread
    uthread.new(later)


def loaded_view(module_id):
    view = STATE['view']
    if view.get('shipID') != ship_id():
        return None
    return (view.get('modules') or {}).get(str(int(module_id)))


def build_left_ms(view):
    build = view.get('build') if view else None
    if not build:
        return None
    elapsed = (time.time() - STATE['view'].get('at', 0.0)) * 1000.0
    return float(build.get('leftMs') or 0) - elapsed


# ------------------------------------------------------------------ text

def type_name(type_id):
    try:
        import evetypes
        return evetypes.GetName(int(type_id))
    except Exception:
        return 'type %s' % type_id


def group_name(group_id):
    try:
        import evetypes
        return evetypes.GetGroupNameByGroup(int(group_id))
    except Exception:
        return 'group %s' % group_id


def clock(ms):
    seconds = max(0, int((ms + 999) // 1000))
    if seconds >= 3600:
        return '%d:%02d:%02d' % (seconds // 3600, (seconds // 60) % 60, seconds % 60)
    return '%d:%02d' % (seconds // 60, seconds % 60)


def describe_blueprint(view, kind):
    parts = []
    if not is_reaction(kind):
        if 'materialEfficiency' in view:
            parts.append('ME %s' % view.get('materialEfficiency'))
            parts.append('TE %s' % view.get('timeEfficiency'))
        if view.get('original'):
            parts.append('original')
        elif 'runsRemaining' in view:
            runs = int(view.get('runsRemaining') or 0)
            parts.append('%d run%s left' % (runs, '' if runs == 1 else 's'))
    text = type_name(view.get('typeID'))
    return '%s (%s)' % (text, ', '.join(parts)) if parts else text


# ------------------------------------------------------------------ server calls

def remote_dogma():
    return builtin('sm').GetService('clientDogmaIM').GetDogmaLocation().remoteDogmaLM


def call_server(what, func, *args):
    """A UserError reaches the player as usual; anything else goes to the log."""
    try:
        from eveexceptions import UserError
    except Exception:
        UserError = None
    try:
        return func(*args)
    except Exception as error:
        if UserError is not None and isinstance(error, UserError):
            raise
        log_once(what, what)
    finally:
        fetch_soon()


def load_blueprints(module_id, item_ids, location_id):
    try:
        from carbon.client.script.environment.AudioUtil import PlaySound
        import carbonui.const as uiconst
        PlaySound(uiconst.SOUND_ADD_OR_USE)
    except Exception:
        pass
    ship = ship_id()
    call_server('LoadAmmo', remote_dogma().LoadAmmo, ship, int(module_id), [int(i) for i in item_ids], int(location_id))


def unload_blueprint(module_id):
    ship = ship_id()
    call_server('UnloadAmmo', remote_dogma().UnloadAmmo, ship, int(module_id), ship)


# ------------------------------------------------------------------ blueprints in reach

def is_open_container(row):
    """An assembled cargo container, which can be opened where it stands."""
    try:
        import evetypes
        if int(getattr(row, 'singleton', 0) or 0) == 0:
            return False
        return evetypes.GetGroupID(int(row.typeID)) in CONTAINER_GROUPS
    except Exception:
        return False


def container_name(row):
    try:
        name = builtin('cfg').evelocations.Get(int(row.itemID)).name
        if name:
            return name
    except Exception:
        pass
    return type_name(row.typeID)


def inventory_rows():
    """(row, locationID, place) for everything in reach: every bay of the ship, the contents of
    any assembled container in its bays, and the hangar where the ship is docked. A container's
    blueprints name the container as their location, which the server's reach rule takes, as it
    does for charges in a container."""
    out = []
    sm = builtin('sm')
    session = builtin('session')
    inv_cache = sm.GetService('invCache')
    containers = []
    ship = ship_id()
    try:
        for row in inv_cache.GetInventoryFromId(ship).List():
            if int(getattr(row, 'flagID', 0) or 0) == FLAG_LOADED:
                continue
            out.append((row, ship, 'ship'))
            if is_open_container(row):
                containers.append(row)
    except Exception:
        log_once('ship list', 'list ship')
    for box in containers:
        try:
            place = container_name(box)
            for row in inv_cache.GetInventoryFromId(int(box.itemID)).List():
                out.append((row, int(box.itemID), place))
        except Exception:
            log_once('container list %s' % box.itemID, 'list container %s' % box.itemID)
    try:
        if getattr(session, 'stationid', None):
            for row in inv_cache.GetInventory(builtin('const').containerHangar).List(FLAG_HANGAR):
                out.append((row, row.locationID, 'hangar'))
        elif getattr(session, 'structureid', None):
            for row in inv_cache.GetInventoryFromId(session.structureid).List(FLAG_HANGAR):
                if int(getattr(row, 'ownerID', 0) or 0) == int(session.charid or 0):
                    out.append((row, row.locationID, 'hangar'))
    except Exception:
        log_once('hangar list', 'list hangar')
    return out


def blueprints_for(kind):
    """{(typeID, isCopy, locationID, place): [itemIDs]} of the blueprints this kind takes."""
    import evetypes
    groups = set(int(g) for g in kind.get('blueprintGroups') or [])
    found = {}
    for row, location_id, place in inventory_rows():
        try:
            type_id = int(row.typeID)
            if evetypes.GetCategoryID(type_id) != CATEGORY_BLUEPRINT:
                continue
            if evetypes.GetGroupID(type_id) not in groups:
                continue
            is_copy = int(getattr(row, 'singleton', 0) or 0) == COPY_SINGLETON
            found.setdefault((type_id, is_copy, int(location_id), place), []).append(int(row.itemID))
        except Exception:
            log_once('blueprint row', 'read blueprint row')
    return found


def do_nothing(*args):
    return None


def load_menu(module_id, kind):
    import evetypes
    found = blueprints_for(kind)
    if not found:
        return [('No %s for this module is within reach' % word(kind), do_nothing, ())]
    several_places = len(set(place for (_, _, _, place) in found)) > 1
    entries = []
    for (type_id, is_copy, location_id, place), item_ids in found.items():
        if is_reaction(kind):
            what = '' if len(item_ids) == 1 else '%d formulas' % len(item_ids)
        elif is_copy:
            what = 'copy' if len(item_ids) == 1 else '%d copies' % len(item_ids)
        else:
            what = 'original' if len(item_ids) == 1 else '%d originals' % len(item_ids)
        details = [part for part in (what, place if several_places else '') if part]
        label = '%s (%s)' % (type_name(type_id), ', '.join(details)) if details else type_name(type_id)
        entries.append((evetypes.GetGroupID(type_id), label, (load_blueprints, (module_id, item_ids, location_id))))
    entries.sort(key=lambda entry: entry[1].lower())
    if len(entries) <= MENU_FLAT_LIMIT:
        return [(label, func, args) for (_, label, (func, args)) in entries]
    by_group = {}
    for group_id, label, (func, args) in entries:
        by_group.setdefault(group_id, []).append((label, func, args))
    return [(group_name(group_id), sub) for group_id, sub in sorted(by_group.items(), key=lambda item: group_name(item[0]))]


def assembler_menu(button):
    module_id = button.moduleinfo.itemID
    kind = kind_of(button.moduleinfo.typeID)
    info = builtin('sm').GetService('info')
    menu = [('Load %s' % word(kind), load_menu(module_id, kind))]
    view = loaded_view(module_id)
    # Entries another mod's script adds for this kind of assembler (the Ammunition Workbench).
    for extra in list(STATE.get('menuExtras') or []):
        try:
            menu.extend(extra(module_id, kind, view) or [])
        except Exception:
            log_once('menu extra %s' % getattr(extra, '__name__', extra), 'menu extra')
    if view and view.get('design'):
        # A design from another mod stands in the blueprint's place.
        menu.append(('Loaded: %s' % view.get('name'), info.ShowInfo, (int(view['typeID']),)))
        left = build_left_ms(view)
        if left is not None:
            build = view['build']
            menu.append(('Building %s x %s, %s left' % (build.get('quantity'), type_name(build.get('productTypeID')), clock(left)),
                         info.ShowInfo, (int(build.get('productTypeID')),)))
        menu.append(('Clear design', unload_blueprint, (module_id,)))
    elif view:
        menu.append(('Loaded: %s' % describe_blueprint(view, kind), info.ShowInfo,
                     (int(view['typeID']), int(view['blueprintItemID']))))
        left = build_left_ms(view)
        if left is not None:
            build = view['build']
            menu.append(('Building %s x %s, %s left' % (build.get('quantity'), type_name(build.get('productTypeID')), clock(left)),
                         info.ShowInfo, (int(build.get('productTypeID')),)))
        menu.append(('Unload %s' % word(kind), unload_blueprint, (module_id,)))
    menu.append(None)
    return menu


class _NoAmmoMenu(object):
    """The button's dogma location with no ammo list, while our own menu stands in for it."""

    def __init__(self, inner):
        self._inner = inner

    def GetAmmoMenu(self, *args, **kwargs):
        return []

    def __getattr__(self, name):
        return getattr(self._inner, name)


# ------------------------------------------------------------------ the button

def buttons():
    return STATE.setdefault('buttons', {})


def remember(button):
    try:
        buttons()[int(button.moduleinfo.itemID)] = button
    except Exception:
        log_once('remember', 'remember button')


def refresh(button):
    """Runs or time left in the button's corner. The module keeps its own icon, so its cycle ring
    stays visible."""
    import carbonui.const as uiconst
    if getattr(button, 'destroyed', False) or button.moduleinfo is None or button.charge is not None:
        return
    view = loaded_view(button.moduleinfo.itemID)
    text = ''
    if view:
        left = build_left_ms(view)
        if left is not None:
            text = clock(left)
        elif not view.get('original') and 'runsRemaining' in view and int(view.get('runsRemaining') or 0) > 0:
            text = '%d' % int(view.get('runsRemaining') or 0)
    if text:
        button.InitQuantityLabel()
        button.sr.qtylabel.text = text
        button.sr.qtylabel.parent.state = uiconst.UI_DISABLED
    elif button.sr.qtylabel:
        button.sr.qtylabel.parent.state = uiconst.UI_HIDDEN


def refresh_all():
    registry = buttons()
    for module_id, button in list(registry.items()):
        if getattr(button, 'destroyed', False) or getattr(button, 'moduleinfo', None) is None:
            registry.pop(module_id, None)
            continue
        try:
            refresh(button)
        except Exception:
            log_once('refresh %s' % module_id, 'refresh button')


def module_button_class():
    from eve.client.script.ui.inflight.shipModuleButton import shipmodulebutton
    return shipmodulebutton.ModuleButton


def patch_setup():
    klass = module_button_class()
    original = original_of(klass.Setup)

    def Setup(self, moduleinfo, *args, **kwargs):
        result = original(self, moduleinfo, *args, **kwargs)
        try:
            if is_assembler(moduleinfo):
                remember(self)
                refresh(self)
                fetch_soon(0.1)
        except Exception:
            log_once('setup', 'Setup')
        return result

    Setup.reverie_original = original
    klass.Setup = Setup


def patch_menu():
    klass = module_button_class()
    original = original_of(klass.GetMenu)

    def GetMenu(self, *args, **kwargs):
        try:
            assembler = self.moduleinfo is not None and is_assembler(self.moduleinfo)
        except Exception:
            assembler = False
        if not assembler:
            return original(self, *args, **kwargs)
        ours = []
        try:
            ours = assembler_menu(self)
        except Exception:
            log_once('menu', 'assembler menu')
        # Our "Load blueprint" lists every group; the client's ammo list would repeat some.
        real = self.dogmaLocation
        if ours:
            self.dogmaLocation = _NoAmmoMenu(real)
        try:
            menu = original(self, *args, **kwargs)
        finally:
            self.dogmaLocation = real
        return ours + list(menu or [])

    GetMenu.reverie_original = original
    klass.GetMenu = GetMenu


def patch_drop():
    klass = module_button_class()
    original = original_of(klass.OnDropData)

    def OnDropData(self, dragObj, nodes):
        try:
            if self.moduleinfo is not None and is_assembler(self.moduleinfo) \
                    and drop_blueprints(self.moduleinfo.itemID, self.moduleinfo.typeID, dragObj, nodes):
                return None
        except Exception:
            log_once('drop', 'OnDropData')
        return original(self, dragObj, nodes)

    OnDropData.reverie_original = original
    klass.OnDropData = OnDropData


def patch_godma_flag():
    """godma tracks the ship's items for dogma and skips the bays in its FLAGS_TO_IGNORE_ITEM_CHANGES.
    A blueprint parked under flag 152 is not a dogma item either, but without the flag on that list
    godma logs "Godma location received unexpected and unwanted item" for every load, and the
    client sends that to the server as a stack trace. The list is read on each item change."""
    from eve.client.script.environment import godma
    ignored = godma.FLAGS_TO_IGNORE_ITEM_CHANGES
    if FLAG_LOADED in ignored:
        return
    if isinstance(ignored, list):
        ignored.append(FLAG_LOADED)
    else:
        godma.FLAGS_TO_IGNORE_ITEM_CHANGES = tuple(ignored) + (FLAG_LOADED,)


def fitting_slot_class():
    from eve.client.script.ui.shared.fittingScreen.fittingSlotController import ShipFittingSlotController
    return ShipFittingSlotController


def patch_fitting_drop():
    """Docked, the ship has no module buttons, so a blueprint dropped on the assembler in the
    Fitting window loads it, from the hangar or from any of the ship's holds. The stock window
    takes only charges, and a blueprint is not one."""
    klass = fitting_slot_class()
    original = original_of(klass.OnDropData)

    def OnDropData(self, dragObj, nodes):
        try:
            module = None if self.IsSimulated() else self.GetModule()
            if module is not None and kind_of(module.typeID) is not None \
                    and drop_blueprints(int(module.itemID), module.typeID, dragObj, nodes):
                return None
        except Exception:
            log_once('fitting drop', 'Fitting window OnDropData')
        return original(self, dragObj, nodes)

    OnDropData.reverie_original = original
    klass.OnDropData = OnDropData


def drop_blueprints(module_id, module_type_id, drag_object, nodes):
    """Loads the dropped blueprints of one type. True when the drop was ours."""
    import evetypes
    try:
        from eve.common.script.sys.eveCfg import IsDocked
        if not IsDocked() and getattr(drag_object, '__guid__', None) == 'listentry.InvAssetItem':
            return False
    except Exception:
        pass
    kind = kind_of(module_type_id) or {}
    groups = set(int(g) for g in kind.get('blueprintGroups') or [])
    chosen_type = None
    item_ids = []
    location_id = None
    for node in nodes or []:
        row = getattr(node, 'rec', None) or getattr(node, 'item', None)
        if row is None:
            continue
        try:
            type_id = int(row.typeID)
        except Exception:
            continue
        if evetypes.GetCategoryID(type_id) != CATEGORY_BLUEPRINT:
            continue
        if groups and evetypes.GetGroupID(type_id) not in groups:
            continue
        if chosen_type is None:
            chosen_type = type_id
            location_id = int(row.locationID)
        if type_id == chosen_type and int(row.locationID) == location_id:
            item_ids.append(int(row.itemID))
    if not item_ids:
        return False
    load_blueprints(module_id, item_ids, location_id)
    return True


def find_present_buttons():
    """The module buttons already on screen, for a login that comes after the ship UI."""
    klass = module_button_class()
    from carbonui.uicore import uicore
    root = getattr(uicore.layer, 'shipui', None)
    if root is None:
        return 0
    found = [0]

    def walk(node, depth):
        if depth > 14 or node is None:
            return
        if isinstance(node, klass):
            try:
                if node.moduleinfo is not None and is_assembler(node.moduleinfo):
                    remember(node)
                    found[0] += 1
            except Exception:
                pass
            return
        for child in list(getattr(node, 'children', None) or []):
            walk(child, depth + 1)

    walk(root, 0)
    return found[0]


# ------------------------------------------------------------------ test hooks

def describe():
    """What the script sees, for the client agent."""
    return {
        'kinds': sorted(KINDS.keys()),
        'scarlet': SCARLET,
        'buttons': sorted(buttons().keys()),
        'view': STATE.get('view'),
        'patched': sorted(STATE.get('patched') or []),
    }


def menu_for(module_id):
    button = buttons().get(int(module_id))
    if button is None:
        return None
    return [entry[0] if entry else None for entry in assembler_menu(button)]


STATE['hooks'] = {'describe': describe, 'menu': menu_for, 'fetch': fetch, 'load': load_blueprints, 'unload': unload_blueprint}
# For another mod's script: what a module holds, and a refresh after it changed something.
STATE['api'] = {'loaded_view': loaded_view, 'fetch_soon': fetch_soon, 'kind_of': kind_of}
STATE.setdefault('menuExtras', [])


# ------------------------------------------------------------------ install

PATCHES = (('setup', patch_setup), ('menu', patch_menu), ('drop', patch_drop), ('fitting drop', patch_fitting_drop),
           ('godma flag', patch_godma_flag))


def install():
    """Patches once the client modules import (login scripts run before character selection)."""
    if SCARLET or not KINDS:
        log('idle: %s' % ('this tree runs its own assemblers' if SCARLET else 'no assembler kinds sent'))
        return
    generation = STATE.get('generation', 0) + 1
    STATE['generation'] = generation
    STATE['patched'] = set()

    def attempt():
        import blue
        done = STATE['patched']
        for tries in range(90):
            if STATE.get('generation') != generation:
                return
            for name, patch in PATCHES:
                if name in done:
                    continue
                try:
                    patch()
                    done.add(name)
                except Exception:
                    if tries in (0, 89):
                        log_once('%s %d' % (name, tries), '%s patch (try %d)' % (name, tries + 1))
            if len(done) == len(PATCHES):
                log('module button patched for %d assembler kinds' % len(KINDS))
                break
            blue.pyos.synchro.SleepWallclock(2000)
        # Counters follow the server: a job counts down each second, and the server is asked again
        # every few seconds while an assembler button is on screen.
        last_fetch = 0.0
        last_ship = None
        while STATE.get('generation') == generation:
            try:
                blue.pyos.synchro.SleepWallclock(int(REFRESH_SECONDS * 1000))
                ship = ship_id()
                if not buttons() and (ship != last_ship or time.time() - last_fetch >= POLL_SECONDS):
                    last_ship = ship
                    last_fetch = time.time()
                    try:
                        find_present_buttons()
                    except Exception:
                        pass
                    if buttons():
                        last_fetch = 0.0
                if not buttons():
                    continue
                if ship != last_ship or time.time() - last_fetch >= POLL_SECONDS:
                    last_ship = ship
                    last_fetch = time.time()
                    fetch()
                refresh_all()
            except Exception:
                log_once('refresh loop', 'refresh loop')

    import uthread
    uthread.new(attempt)


try:
    install()
except Exception:
    log_once('install', 'install')
