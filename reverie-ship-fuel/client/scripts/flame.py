# -*- coding: utf-8 -*-
# Reverie's Ship Fuel, the client's half (Python 2.7). The server sends this at login through
# Reverie's login scripts.
#
# A ship's thrusters burn in the colour of the fuel its reactor is burning. The server knows the
# fuel of every pilot's ship (server/lib/flame.js), and this script asks it every few seconds
# while the pilot is in space:
#
#   ReverieShipFuelFlames() on dynamicItemService ->
#     { ok, enabled, tint, colours: { typeID: [r, g, b, brightness] }, ships: { shipID: typeID } }
#
# Each ship in the ballpark that the answer lists is painted in its fuel's colour. A ship listed
# with 0 (dry), a ship that is not listed (an NPC), and every ship when the setting is off keep
# CCP's colours, and a painted ship gets them back.
#
# How: a ship's model carries one booster set (trinity.EveBoosterSet2). Its flame is two effects
# (effect, effectFar) with the constants Color0 and Color1, its trail is trails.effect with
# TrailColor, and the set itself has glowColor, haloColor and lightColor. The warp colours are
# left as CCP made them. Every value is set from the model's own first-seen numbers (the hue
# changes, the model's own brightness stays, times the fuel's brightness), never scaled in place.
#
# A model cannot be marked, so a ship counts as painted while its glowColor still reads what this
# script last wrote there. A ship whose model was rebuilt (a new skin, a jump back into range)
# reads CCP's numbers again, and is recorded and painted afresh.
#
# STATE lives on sys, so a second run of this script (a later login) replaces the first one's loop
# and never runs two. STATE['hooks'] lets the client agent read what is painted and try a fuel on
# a ship. Errors go to the client log under "reverie.shipfuel".
import sys
import json
import logging

_log = logging.getLogger('reverie.shipfuel')

STATE = getattr(sys, '_reverie_shipfuel_flame', None)
if STATE is None:
    STATE = {'generation': 0}
    sys._reverie_shipfuel_flame = STATE
STATE.setdefault('painted', {})    # shipID -> {'base': {...}, 'wrote': (r, g, b, a), 'key': (...)}
STATE.setdefault('answer', None)   # the server's last answer
STATE.setdefault('override', {})   # shipID -> typeID, set through the hooks, over the answer
STATE.setdefault('errors', 0)

POLL_SECONDS = 5.0
PAINT_MS = 1000
FLAME_CONSTANTS = ('Color0', 'Color1')
TRAIL_CONSTANTS = ('TrailColor',)
SET_COLOURS = ('glowColor', 'haloColor', 'lightColor')


def _sm():
    import __builtin__
    return getattr(__builtin__, 'sm', None)


def _fail(where):
    STATE['errors'] = STATE.get('errors', 0) + 1
    if STATE['errors'] <= 20:
        _log.exception('reverie ship fuel flame: %s', where)


# ------------------------------------------------------------------ the model's values

def _constants(effect, names):
    """{name: (index, value)} for the named constants of an effect."""
    out = {}
    if effect is None:
        return out
    params = effect.constParameters
    for index in range(len(params)):
        entry = params[index]
        if entry[0] in names:
            out[entry[0]] = (index, tuple(entry[1]))
    return out


def _effects(boosters):
    """[(slot, effect, constant names)] for the effects that carry a flame or trail colour."""
    out = [('effect', getattr(boosters, 'effect', None), FLAME_CONSTANTS),
           ('effectFar', getattr(boosters, 'effectFar', None), FLAME_CONSTANTS)]
    trails = getattr(boosters, 'trails', None)
    out.append(('trail', getattr(trails, 'effect', None) if trails is not None else None, TRAIL_CONSTANTS))
    return [row for row in out if row[1] is not None]


def read_base(boosters):
    """The model's own colours, as it has them now."""
    base = {'set': {}, 'effects': {}}
    for name in SET_COLOURS:
        base['set'][name] = tuple(getattr(boosters, name))
    for slot, effect, names in _effects(boosters):
        base['effects'][slot] = dict((name, value) for name, (index, value) in _constants(effect, names).items())
    return base


def tinted(value, colour, tint):
    """value with its hue moved to colour by tint (0..1); the value's own brightness is kept and
    multiplied by the colour's brightness."""
    r, g, b = float(value[0]), float(value[1]), float(value[2])
    peak = max(r, g, b)
    bright = float(colour[3]) if len(colour) > 3 else 1.0
    target = (colour[0] * peak * bright, colour[1] * peak * bright, colour[2] * peak * bright)
    out = [r + (target[0] - r) * tint, g + (target[1] - g) * tint, b + (target[2] - b) * tint]
    return tuple(out) + tuple(value[3:])


def write(boosters, base, colour, tint):
    """Sets every colour from base. colour None writes base back. Returns the glowColor written."""
    def shade(value):
        return tuple(value) if colour is None else tinted(value, colour, tint)
    for name, value in base['set'].items():
        setattr(boosters, name, shade(value))
    for slot, effect, names in _effects(boosters):
        own = base['effects'].get(slot) or {}
        now = _constants(effect, names)
        changed = False
        for name, value in own.items():
            if name in now:
                effect.constParameters[now[name][0]] = (name, shade(value))
                changed = True
        if changed:
            try:
                effect.RebuildCachedData()
            except Exception:
                pass
    return tuple(boosters.glowColor)


def _same(a, b):
    if a is None or b is None or len(a) != len(b):
        return False
    for i in range(len(a)):
        if abs(float(a[i]) - float(b[i])) > 1e-5:
            return False
    return True


# ------------------------------------------------------------------ painting

def _ballpark():
    sm = _sm()
    if sm is None:
        return None
    try:
        return sm.GetService('michelle').GetBallpark()
    except Exception:
        return None


def _boosters(ballpark, shipID):
    try:
        ball = ballpark.GetBall(shipID)
    except Exception:
        ball = None
    model = getattr(ball, 'model', None) if ball is not None else None
    return getattr(model, 'boosters', None) if model is not None else None


def wanted():
    """shipID -> (typeID, colour, tint) for the ships to paint now."""
    answer = STATE.get('answer') or {}
    colours = answer.get('colours') or {}
    tint = float(answer.get('tint') or 0)
    ships = {}
    if answer.get('enabled'):
        for key, typeID in (answer.get('ships') or {}).items():
            ships[int(key)] = int(typeID or 0)
    for shipID, typeID in STATE.get('override', {}).items():
        ships[int(shipID)] = int(typeID or 0)
    out = {}
    for shipID, typeID in ships.items():
        colour = colours.get(str(typeID)) or colours.get(typeID)
        if typeID and colour and (tint > 0 or shipID in STATE.get('override', {})):
            out[shipID] = (typeID, tuple(float(c) for c in colour), tint if tint > 0 else 0.85)
    return out


def paint():
    """One pass over the ballpark. Returns how many ships carry a fuel's colour."""
    painted = STATE['painted']
    ballpark = _ballpark()
    if ballpark is None:
        painted.clear()
        return 0
    want = wanted()
    for shipID in list(painted.keys()):
        boosters = _boosters(ballpark, shipID)
        record = painted[shipID]
        if boosters is None or not _same(tuple(boosters.glowColor), record['wrote']):
            # the ship left, or its model was rebuilt and reads CCP's colours again
            del painted[shipID]
            continue
        if shipID not in want:
            try:
                write(boosters, record['base'], None, 0)
            except Exception:
                _fail('restore')
            del painted[shipID]
    for shipID, (typeID, colour, tint) in want.items():
        key = (typeID, colour, tint)
        record = painted.get(shipID)
        if record is not None and record['key'] == key:
            continue
        boosters = _boosters(ballpark, shipID)
        if boosters is None:
            continue
        try:
            base = record['base'] if record is not None else read_base(boosters)
            wrote = write(boosters, base, colour, tint)
            painted[shipID] = {'base': base, 'wrote': wrote, 'key': key}
        except Exception:
            _fail('paint')
    return len(painted)


def ask():
    """Asks the server, in space only. Returns its answer, or None when there is nothing to ask."""
    import __builtin__
    sm = _sm()
    session = getattr(__builtin__, 'session', None)
    if sm is None or session is None:
        return None
    if not getattr(session, 'solarsystemid', None) or not getattr(session, 'charid', None):
        return None
    raw = sm.RemoteSvc('dynamicItemService').ReverieShipFuelFlames()
    answer = json.loads(raw) if isinstance(raw, basestring) else None
    if isinstance(answer, dict) and answer.get('ok'):
        STATE['answer'] = answer
    return answer


def loop(generation):
    import blue
    last_ask = 0.0
    while STATE.get('generation') == generation:
        try:
            blue.pyos.synchro.SleepWallclock(PAINT_MS)
            if STATE.get('generation') != generation:
                return
            now = blue.os.GetWallclockTime() / 10000000.0
            if now - last_ask >= POLL_SECONDS:
                last_ask = now
                try:
                    if ask() is None:
                        STATE['answer'] = None
                except Exception:
                    _fail('ask')
            paint()
        except Exception:
            _fail('loop')


# ------------------------------------------------------------------ hooks for the client agent

def describe():
    """What the server last said and which ships are painted."""
    answer = STATE.get('answer') or {}
    return {
        'enabled': bool(answer.get('enabled')),
        'tint': answer.get('tint'),
        'ships': answer.get('ships') or {},
        'override': dict(STATE.get('override', {})),
        'painted': dict((shipID, {'typeID': record['key'][0], 'glowColor': record['wrote']}) for shipID, record in STATE['painted'].items()),
        'errors': STATE.get('errors', 0),
    }


def hook_try(shipID, typeID):
    """Paints a ship as if it burned typeID, until typeID is None. Returns describe()."""
    if typeID is None:
        STATE['override'].pop(int(shipID), None)
    else:
        STATE['override'][int(shipID)] = int(typeID)
    paint()
    return describe()


def hook_refresh():
    ask()
    paint()
    return describe()


STATE['hooks'] = {'describe': describe, 'try': hook_try, 'refresh': hook_refresh}


def _reverie_shipfuel_flame_start():
    STATE['generation'] = STATE.get('generation', 0) + 1
    loop(STATE['generation'])


try:
    import uthread
    uthread.new(_reverie_shipfuel_flame_start)
except Exception:
    _fail('start')
