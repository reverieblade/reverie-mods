# -*- coding: utf-8 -*-
# Reverie's Ship Fuel, the client's half (Python 2.7). The server sends this at login through
# Reverie's login scripts.
#
# A ship's thrusters burn in the colour of the fuel its reactor is burning. The server knows the
# fuel of every pilot's ship (server/lib/flame.js), and this script asks it every few seconds
# while the pilot is in space:
#
#   ReverieShipFuelFlames() on dynamicItemService ->
#     { ok, enabled, tint, colours: { typeID: [r, g, b, brightness] },
#       gradients: { typeID: { stops, fade, level } }, ships: { shipID: typeID } }
#
# A fuel listed in gradients burns with a flame that changes colour from the nozzle to the tip
# (see "gradient textures" below). Its glow, halo, light and trail take the fuel's colour.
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
FLAME_SLOTS = ('effect', 'effectFar')
GRADIENT_MAP = 'GradientMap0'
MAP_WIDTH = 256
MAP_HEIGHT = 8
ALPHAS = {}     # res path of a model's own gradient texture -> rows of alpha, or None
TEXTURES = {}   # (res path, stops, fade) -> the file written for it, or None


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


def _gradient_map(effect):
    """The flame effect's gradient texture parameter, or None."""
    for resource in effect.resources:
        if resource.name == GRADIENT_MAP:
            return resource
    return None


def read_base(boosters):
    """The model's own colours and gradient textures, as it has them now."""
    base = {'set': {}, 'effects': {}, 'maps': {}}
    for name in SET_COLOURS:
        base['set'][name] = tuple(getattr(boosters, name))
    for slot, effect, names in _effects(boosters):
        base['effects'][slot] = dict((name, value) for name, (index, value) in _constants(effect, names).items())
        if slot in FLAME_SLOTS:
            resource = _gradient_map(effect)
            if resource is not None:
                base['maps'][slot] = resource.resourcePath
    return base


# ------------------------------------------------------------------ gradient textures
#
# The flame's shader reads its colour from a gradient texture (GradientMap0, 256 by 8): x runs
# from the nozzle to the tip, each hull's flame reads one row, the colour is multiplied by Color0
# and the alpha gives the flame its taper. A fuel with a gradient gets a texture of its own: the
# fuel's colour stops along x in every row, dimmed towards the tip, with the alpha of the model's
# own texture so that the flame keeps its shape. The file is written once into the client's cache
# folder and named after what it holds.

def _own_alpha(respath):
    """The alpha of the model's own gradient texture as rows of 0..255, or None."""
    if respath in ALPHAS:
        return ALPHAS[respath]
    rows = None
    try:
        import blue
        import struct
        res = blue.ResFile()
        if res.Open(respath):
            data = res.Read()
            res.Close()
            if data[:4] == 'DDS ' and data[84:88] == 'DXT5':
                height, width = struct.unpack_from('<II', data, 12)
                if width == MAP_WIDTH and height == MAP_HEIGHT:
                    rows = [[0] * width for _ in range(height)]
                    at = 128
                    for blockY in range(height // 4):
                        for blockX in range(width // 4):
                            a0 = ord(data[at])
                            a1 = ord(data[at + 1])
                            bits = struct.unpack_from('<Q', data[at:at + 8])[0] >> 16
                            if a0 > a1:
                                table = [a0, a1] + [((7 - i) * a0 + i * a1) // 7 for i in range(1, 7)]
                            else:
                                table = [a0, a1] + [((5 - i) * a0 + i * a1) // 5 for i in range(1, 5)] + [0, 255]
                            for i in range(16):
                                rows[blockY * 4 + i // 4][blockX * 4 + i % 4] = table[(bits >> (3 * i)) & 7]
                            at += 16
    except Exception:
        _fail('alpha')
        rows = None
    ALPHAS[respath] = rows
    return rows


def _ramp(stops, t):
    pos = t * (len(stops) - 1)
    index = min(int(pos), len(stops) - 2)
    part = pos - index
    a, b = stops[index], stops[index + 1]
    return [a[k] + (b[k] - a[k]) * part for k in range(3)]


def gradient_file(respath, gradient):
    """The path of the gradient texture for (stops, fade, level, span) over the model's own texture
    at respath, written if it is not there yet. None when it cannot be made. The stops are spread
    over the first `span` of the flame's length, and the last stop holds from there to the tip."""
    stops, fade, span = gradient[0], gradient[1], gradient[3]
    key = (respath, stops, fade, span)
    if key in TEXTURES:
        return TEXTURES[key]
    path = None
    try:
        import os
        import struct
        import zlib
        import blue
        if len(stops) >= 2:
            folder = blue.paths.ResolvePath(u'cache:/') + u'reverie_shipfuel'
            if not os.path.isdir(folder):
                os.makedirs(folder)
            name = u'flame_%08x.dds' % (zlib.crc32(repr(key)) & 0xffffffff)
            target = folder + u'/' + name
            if not os.path.isfile(target):
                alpha = _own_alpha(respath)
                body = bytearray()
                for y in range(MAP_HEIGHT):
                    for x in range(MAP_WIDTH):
                        t = x / float(MAP_WIDTH - 1)
                        dim = (1.0 - t) ** fade
                        r, g, b = [max(0, min(255, int(round(c * dim * 255)))) for c in _ramp(stops, min(1.0, t / span))]
                        a = alpha[y][x] if alpha is not None else int(round(255 - 200 * t))
                        body.extend((b, g, r, a))
                # an uncompressed 32-bit BGRA .dds with no mipmaps
                header = struct.pack('<4sIIIIIII', 'DDS ', 124, 0x100f, MAP_HEIGHT, MAP_WIDTH, MAP_WIDTH * 4, 0, 0) + '\x00' * 44
                header += struct.pack('<II4sIIIII', 32, 0x41, '\x00' * 4, 32, 0x00ff0000, 0x0000ff00, 0x000000ff, 0xff000000)
                header += struct.pack('<IIIII', 0x1000, 0, 0, 0, 0)
                part = target + u'.part'
                with open(part, 'wb') as handle:
                    handle.write(header + str(body))
                if os.path.isfile(target):
                    os.remove(part)
                else:
                    os.rename(part, target)
            path = target
    except Exception:
        _fail('gradient texture')
        path = None
    TEXTURES[key] = path
    return path


def tinted(value, colour, tint):
    """value with its hue moved to colour by tint (0..1); the value's own brightness is kept and
    multiplied by the colour's brightness."""
    r, g, b = float(value[0]), float(value[1]), float(value[2])
    peak = max(r, g, b)
    bright = float(colour[3]) if len(colour) > 3 else 1.0
    target = (colour[0] * peak * bright, colour[1] * peak * bright, colour[2] * peak * bright)
    out = [r + (target[0] - r) * tint, g + (target[1] - g) * tint, b + (target[2] - b) * tint]
    return tuple(out) + tuple(value[3:])


def write(boosters, base, colour, tint, gradient=None):
    """Sets every colour from base. colour None writes base back. gradient (stops, fade, level)
    gives the flame the fuel's gradient texture, and the flame's own colour then becomes a plain
    brightness. Returns the glowColor written."""
    def shade(value):
        return tuple(value) if colour is None else tinted(value, colour, tint)
    for name, value in base['set'].items():
        setattr(boosters, name, shade(value))
    maps = base.get('maps') or {}
    for slot, effect, names in _effects(boosters):
        own = base['effects'].get(slot) or {}
        now = _constants(effect, names)
        changed = False
        texture = None
        if slot in maps:
            resource = _gradient_map(effect)
            if colour is not None and gradient is not None:
                texture = gradient_file(maps[slot], gradient)
            path = texture or maps[slot]
            if resource is not None and resource.resourcePath != path:
                resource.resourcePath = path
        for name, value in own.items():
            if name in now:
                if texture is not None:
                    level = float(gradient[2])
                    effect.constParameters[now[name][0]] = (name, (level, level, level) + tuple(value[3:]))
                else:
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
    """shipID -> (typeID, colour, tint, gradient) for the ships to paint now. gradient is
    (stops, fade, level) or None."""
    answer = STATE.get('answer') or {}
    colours = answer.get('colours') or {}
    gradients = answer.get('gradients') or {}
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
            out[shipID] = (typeID, tuple(float(c) for c in colour), tint if tint > 0 else 0.85,
                           _gradient(gradients.get(str(typeID)) or gradients.get(typeID)))
    return out


def _gradient(spec):
    """The server's {stops, fade, level, span} as a tuple that can be compared, or None."""
    try:
        if not spec:
            return None
        stops = tuple(tuple(float(c) for c in stop[:3]) for stop in spec.get('stops') or ())
        if len(stops) < 2:
            return None
        span = min(1.0, max(0.05, float(spec.get('span') or 1)))
        return (stops, float(spec.get('fade') or 0), float(spec.get('level') or 4), span)
    except Exception:
        return None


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
    for shipID, (typeID, colour, tint, gradient) in want.items():
        key = (typeID, colour, tint, gradient)
        record = painted.get(shipID)
        if record is not None and record['key'] == key:
            continue
        boosters = _boosters(ballpark, shipID)
        if boosters is None:
            continue
        try:
            base = record['base'] if record is not None else read_base(boosters)
            if 'maps' not in base:
                # recorded by an earlier version of this script, which left the textures alone
                base['maps'] = read_base(boosters)['maps']
            wrote = write(boosters, base, colour, tint, gradient)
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
        'painted': dict((shipID, {'typeID': record['key'][0], 'glowColor': record['wrote'], 'gradient': len(record['key']) > 3 and record['key'][3] is not None}) for shipID, record in STATE['painted'].items()),
        'textures': dict((repr(key[1:]), path) for key, path in TEXTURES.items()),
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
