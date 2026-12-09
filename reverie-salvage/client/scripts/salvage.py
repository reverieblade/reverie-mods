# -*- coding: utf-8 -*-
# Reverie Salvage, the client's half (Python 2.7). The server sends this at login through
# Reverie's login scripts (reverie-core/lib/loginScripts.js), after a preamble that sets
# REVERIE_MOD and REVERIE_DATA (this mod's clientData from defs/layer.js):
#
#   REVERIE_DATA['panels']       {typeID: [graphicID, model radius in m]}
#   REVERIE_DATA['cutters']      [typeID, ...] every cutter type
#   REVERIE_DATA['cutterGroup']  the Hull Cutter group
#   REVERIE_DATA['reclamation']  {typeID: style} every reclamation charge
#
# It runs before character selection, so the work waits in a tasklet until the client modules
# it patches have loaded. Each patch keeps the client's original on the function it replaces
# (evejs_original) and wraps that, so a second login never stacks them. Errors go to the client
# log under "reverie.salvage" and never reach the player.
#
# Three things need the client's help:
#   Hull panels are wrecks whose type has a model from CCP's ship debris set, which is hundreds
#   of metres across. The client never scales a wreck, so this scales a panel's model to its
#   ball radius (the server sizes the ball from the alloys in the panel).
#   The client fits a turret only for modules in const.turretModuleGroups. The cutters have their
#   own group, which this adds, or a cutter would fire no beam.
#   A cutter fires CCP's mining beam, which throws rocks off the target. A cutter's turret gets
#   its own copy of the effect without them.
# It also draws reclamation warheads at work on a wreck, and tells Reverie's Missile Rework how a
# reclamation missile looks in flight.
import sys
import logging

_log = logging.getLogger('reverie.salvage')

try:
    _DATA = REVERIE_DATA
except NameError:
    _DATA = {}

STATE = getattr(sys, '_reverie_salvage', None)
if STATE is None:
    STATE = {}
    sys._reverie_salvage = STATE

PANELS = {}
for _key, _value in (_DATA.get('panels') or {}).items():
    PANELS[int(_key)] = (int(_value[0]), float(_value[1]))
CUTTERS = frozenset(int(_id) for _id in (_DATA.get('cutters') or []))
CUTTER_GROUP = int(_DATA.get('cutterGroup') or 0)
MIN_RADIUS = 2.0
ROCK_PARTS = ('dest_ps_rocks',)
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


def original_of(current):
    return getattr(current, 'evejs_original', None) or current


# ------------------------------------------------------------------ hull panels

def client_graphic(type_id):
    try:
        import evetypes
        return evetypes.GetGraphicID(type_id)
    except Exception:
        log_once('graphic', 'evetypes.GetGraphicID')
        return None


def panel_scale(space_object):
    """Uniform scale for a panel's model, or None when the ball is not a panel."""
    try:
        type_id = space_object.GetTypeID()
    except Exception:
        return None
    entry = PANELS.get(type_id)
    if entry is None:
        return None
    graphic_id, model_radius = entry
    # A client whose type data was put back has CCP's graphic again; leave it alone.
    if client_graphic(type_id) != graphic_id or model_radius <= 0:
        return None
    radius = float(getattr(space_object, 'radius', 0) or 0)
    if radius <= 0:
        return None
    return max(MIN_RADIUS, radius) / model_radius


def scale_panel(space_object):
    """Sizes a panel's model to its ball. The debris models are SOF objects, sized by
    modelScale as the client's ScalableSpaceObject does. Returns the scale set, or None."""
    scale = panel_scale(space_object)
    model = getattr(space_object, 'model', None)
    if scale is None or model is None:
        return None
    model.modelScale = scale
    return scale


def patch_wreck():
    from eve.client.script.environment.spaceObject import wreck as wreck_module
    klass = wreck_module.Wreck
    original = original_of(klass.Assemble)

    def Assemble(self):
        result = original(self)
        try:
            scale_panel(self)
        except Exception:
            log_once('assemble', 'scale panel model')
        return result

    Assemble.evejs_original = original
    klass.Assemble = Assemble


def ballpark():
    try:
        return sm.GetService('michelle').GetBallpark()
    except Exception:
        return None


def rescale_present():
    bp = ballpark()
    if bp is None:
        return 0
    count = 0
    for ball in list(bp.balls.values()):
        try:
            if scale_panel(ball) is not None:
                count += 1
        except Exception:
            log_once('rescale', 'rescale present panel')
    return count


# ------------------------------------------------------------------ cutter turrets and beams

def patch_turret_groups():
    from eve.client.script.environment.model import turretSet as turret_module
    const = turret_module.const
    original = STATE.get('turret_groups_original')
    if original is None:
        original = const.turretModuleGroups
        STATE['turret_groups_original'] = original
    if not CUTTER_GROUP or CUTTER_GROUP in original:
        return
    if isinstance(original, (set, frozenset)):
        widened = type(original)(set(original) | set([CUTTER_GROUP]))
    elif isinstance(original, list):
        widened = list(original) + [CUTTER_GROUP]
    else:
        widened = tuple(original) + (CUTTER_GROUP,)
    const.turretModuleGroups = widened
    log('turret groups: added the cutter group %s' % CUTTER_GROUP)


def strip_rocks(container, removed):
    objects = getattr(container, 'objects', None)
    if objects is None:
        return
    for child in list(objects):
        name = (getattr(child, 'name', '') or '').lower()
        if name in ROCK_PARTS:
            try:
                objects.remove(child)
                removed.append(name)
            except Exception:
                child.display = False
                removed.append(name + ' (hidden)')
            continue
        strip_rocks(child, removed)


def strip_turret(turret):
    """Gives each turret set of a cutter its own rock-free firing effect. Idempotent."""
    if getattr(turret, 'evejs_no_rocks', False):
        return False
    if int(getattr(turret, 'turretTypeID', 0) or 0) not in CUTTERS:
        return False
    import trinity
    removed = []
    for turret_set in list(getattr(turret, 'turretSets', None) or []):
        path = getattr(turret_set, 'firingEffectResPath', None)
        if not path:
            continue
        effect = trinity.Load(path)
        if effect is None:
            continue
        for stretch in list(getattr(effect, 'stretch', None) or []):
            strip_rocks(getattr(stretch, 'destObject', None), removed)
        turret_set.firingEffect = effect
    turret.evejs_no_rocks = True
    return True


def patch_turrets():
    from eve.client.script.environment.model import turretSet as turret_module
    klass = turret_module.TurretSet
    # A staticmethod read through the class is the plain function (Python 2).
    original = original_of(klass.FitTurret)

    def FitTurret(*args, **kwargs):
        turret = original(*args, **kwargs)
        try:
            if turret is not None:
                strip_turret(turret)
        except Exception:
            log_once('fit', 'strip cutter beam rocks')
        return turret

    FitTurret.evejs_original = original
    klass.FitTurret = staticmethod(FitTurret)


def refit_present():
    bp = ballpark()
    if bp is None:
        return 0
    count = 0
    for ball_id, ball in list(bp.balls.items()):
        slim = bp.GetInvItem(ball_id)
        modules = getattr(slim, 'modules', None) if slim is not None else None
        if not modules or not hasattr(ball, 'FitHardpoints'):
            continue
        if not any(int(entry[1]) in CUTTERS for entry in modules):
            continue
        try:
            ball.FitHardpoints()
            count += 1
        except Exception:
            log_once('refit', 'refit hardpoints')
    return count


def strip_present():
    bp = ballpark()
    if bp is None:
        return 0
    count = 0
    for ball in list(bp.balls.values()):
        for turret in list((getattr(ball, 'modules', None) or {}).values()):
            try:
                if not getattr(turret, 'isShooting', False) and strip_turret(turret):
                    count += 1
            except Exception:
                log_once('present-turret', 'strip present cutter')
    return count


# ------------------------------------------------------------------ reclamation missiles in flight

# Every reclamation charge's warhead style, from defs/layer.js.
RECLAMATION = {}
for _key, _value in (_DATA.get('reclamation') or {}).items():
    RECLAMATION[int(_key)] = str(_value)

# Reverie's Missile Rework asks each mod that answers for a missile how it should look
# (sys._reverie_salvage['look']). A capture warhead burns teal and leaves a long ribbon with a bright
# core: a heavy warhead (Fury, Rage) flares larger and wider, and a fine one (Precision, Javelin)
# flies straighter with a longer, narrower ribbon. Without the Missile Rework nothing asks.
TEAL = (0.22, 0.95, 0.72)
FLIGHT = {
    'standard': {'exhaust': TEAL, 'glow': 1.3, 'core': 0.9, 'weave': 0.4, 'trailLength': 1.4, 'impact': 0.6},
    'heavy': {'exhaust': (0.36, 1.0, 0.6), 'glow': 1.8, 'core': 0.7, 'weave': 0.6, 'trailLength': 1.2,
              'trailWidth': 1.5, 'impact': 0.9},
    'fine': {'exhaust': (0.2, 0.88, 0.95), 'glow': 1.1, 'core': 1.5, 'weave': 0.15, 'trailLength': 2.0,
             'trailWidth': 0.75, 'impact': 0.5},
}


def look(type_id):
    style = RECLAMATION.get(int(type_id))
    if style is None:
        return None
    return dict(FLIGHT.get(style) or FLIGHT['standard'])


STATE['look'] = look


# ------------------------------------------------------------------ reclamation warheads at work

# The server tells every pilot in the system when a warhead takes hold of a wreck and when it lets
# go (OnReverieSalvageCapture, server/lib/reclamationCaptures.js). A client with the wreck on its
# grid draws the warhead at work in a line set of its own: four hooked claws grow over the hull from
# the point the warhead struck, a cutting ring sweeps across the wreck for the whole work time with
# sparks thrown off it, the work pulses faster as it nears its end, and when the warhead lets go
# the rings burst outward and a flash runs back toward the ship that launched it.
#
# Each style draws its own way. A heavy warhead takes hold with three broad claws and a wide ring
# that throws many sparks; a fine one takes hold with six thin claws, and two rings start from
# either end of the wreck and meet in the middle.
CAPTURE_LOOK = {
    'standard': {'colour': TEAL, 'claws': 4, 'rings': 1, 'width': 1.0, 'bright': 1.0, 'sparks': 5},
    'heavy': {'colour': (0.36, 1.0, 0.6), 'claws': 3, 'rings': 1, 'width': 1.6, 'bright': 1.25, 'sparks': 11},
    'fine': {'colour': (0.2, 0.88, 0.95), 'claws': 6, 'rings': 2, 'width': 0.7, 'bright': 0.95, 'sparks': 2},
}
CAPTURE_SET = 'reverie_salvage_captures'
CLAW_SECONDS = 1.2         # the claws take hold
BURST_SECONDS = 0.9        # the end
LATE_SECONDS = 6.0         # a capture whose end never came is let go this long after its time
LINE_TEXTURE = 'res:/texture/global/lineSolid.dds'
TAU = 6.283185307179586


def v_add(a, b):
    return (a[0] + b[0], a[1] + b[1], a[2] + b[2])


def v_sub(a, b):
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def v_mul(a, k):
    return (a[0] * k, a[1] * k, a[2] * k)


def v_cross(a, b):
    return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])


def v_unit(a):
    length = (a[0] * a[0] + a[1] * a[1] + a[2] * a[2]) ** 0.5
    return (a[0] / length, a[1] / length, a[2] / length) if length > 1e-9 else (0.0, 0.0, 1.0)


def basis(facing):
    """Two unit vectors square to facing and to each other."""
    other = (1.0, 0.0, 0.0) if abs(facing[1]) > 0.9 else (0.0, 1.0, 0.0)
    across = v_unit(v_cross(facing, other))
    return across, v_cross(facing, across)


def on_sphere(capture, polar, azimuth, lift=1.0):
    """A point on the wreck's sphere, polar radians from the point the warhead struck."""
    import math
    facing, across, up = capture['facing'], capture['across'], capture['up']
    ring = v_add(v_mul(across, math.cos(azimuth)), v_mul(up, math.sin(azimuth)))
    way = v_add(v_mul(facing, math.cos(polar)), v_mul(ring, math.sin(polar)))
    return v_add(capture['centre'], v_mul(way, capture['radius'] * lift))


def ball_position(ball):
    import blue
    at = ball.GetVectorAt(blue.os.GetSimTime())
    return (at.x, at.y, at.z)


def capture_set():
    import trinity
    scene = sm.GetService('sceneManager').GetRegisteredScene('default')
    if scene is None:
        return None
    lines = STATE.get('captureSet')
    if lines is None or STATE.get('captureScene') is not scene:
        lines = trinity.EveCurveLineSet()
        lines.name = CAPTURE_SET
        texture = trinity.TriTextureParameter()
        texture.name = 'TexMap'
        texture.resourcePath = LINE_TEXTURE
        lines.lineEffect.resources.append(texture)
        lines.additive = True
        scene.objects.append(lines)
        STATE['captureSet'] = lines
        STATE['captureScene'] = scene
    return lines


def ego_position(bp):
    ball = bp.GetBall(bp.ego) if bp is not None else None
    return ball_position(ball) if ball is not None else None


def on_capture(body):
    import json
    import blue
    if isinstance(body, str):
        body = body.decode('utf-8')
    event = json.loads(body)
    captures = STATE.setdefault('captures', {})
    capture_id = int(event.get('captureID') or 0)
    if event.get('event') == 'end':
        capture = captures.get(capture_id)
        if capture is not None and capture.get('ended') is None:
            capture['ended'] = blue.os.GetWallclockTime()
        return
    bp = ballpark()
    wreck = bp.GetBall(int(event.get('wreckID') or 0)) if bp is not None else None
    if wreck is None:
        return  # not on this pilot's grid
    style = event.get('style') if event.get('style') in CAPTURE_LOOK else 'standard'
    captures[capture_id] = {
        'id': capture_id, 'wreckID': int(event.get('wreckID') or 0), 'shipID': int(event.get('shipID') or 0),
        'seconds': max(0.5, float(event.get('seconds') or 0)), 'size': max(0.3, float(event.get('size') or 1)),
        'style': style, 'born': blue.os.GetWallclockTime(), 'ended': None, 'centre': ball_position(wreck),
        'radius': max(10.0, float(getattr(wreck, 'radius', 0) or 0)), 'facing': (0.0, 0.0, 1.0),
        'twist': (capture_id * 0.618) % 1.0,
    }
    aim(captures[capture_id], bp)
    if STATE.get('captureLoop') != STATE['generation']:
        STATE['captureLoop'] = STATE['generation']
        import uthread
        uthread.new(capture_loop, STATE['generation'])


def aim(capture, bp):
    """Keeps the capture on its wreck and facing the ship that launched it, while both are there."""
    wreck = bp.GetBall(capture['wreckID'])
    if wreck is not None:
        capture['centre'] = ball_position(wreck)
    ship = bp.GetBall(capture['shipID'])
    if ship is not None:
        toward = v_sub(ball_position(ship), capture['centre'])
        if toward != (0.0, 0.0, 0.0):
            capture['facing'] = v_unit(toward)
    capture['across'], capture['up'] = basis(capture['facing'])


def line(lines, ego, a, b, colour_a, colour_b, width):
    lines.AddStraightLine(v_sub(a, ego), colour_a + (1.0,), v_sub(b, ego), colour_b + (1.0,), width)


def path(lines, ego, points, colour, bright_from, bright_to, width):
    count = len(points)
    for i in range(count - 1):
        near, further = i / float(count - 1), (i + 1) / float(count - 1)
        k_a = bright_from + (bright_to - bright_from) * near
        k_b = bright_from + (bright_to - bright_from) * further
        line(lines, ego, points[i], points[i + 1], v_mul(colour, k_a), v_mul(colour, k_b), width)


def ring(lines, ego, capture, polar, colour, bright, width, steps=40):
    points = [on_sphere(capture, polar, TAU * i / steps, 1.03) for i in range(steps + 1)]
    path(lines, ego, points, colour, bright, bright, width)


def draw_capture(lines, ego, capture, now):
    """Draws one warhead at work; returns False once it has finished and faded."""
    import math
    import random
    look_ = CAPTURE_LOOK[capture['style']]
    colour = look_['colour']
    width = look_['width'] * capture['size'] ** 0.5
    elapsed = (now - capture['born']) / 1e7
    work = min(1.0, elapsed / capture['seconds'])
    if capture['ended'] is None and elapsed > capture['seconds'] + LATE_SECONDS:
        capture['ended'] = now
    hot = (0.85, 1.0, 0.95)

    if capture['ended'] is not None:
        burst = (now - capture['ended']) / 1e7 / BURST_SECONDS
        if burst >= 1.0:
            return False
        fade = (1.0 - burst) ** 2
        for polar in (math.pi * 0.5, math.pi * 0.3, math.pi * 0.7):
            steps = 40
            points = [on_sphere(capture, polar, TAU * i / steps, 1.03 + 0.7 * burst) for i in range(steps + 1)]
            path(lines, ego, points, colour, 2.2 * fade, 2.2 * fade, width * 6.0 * (1.0 - burst * 0.5))
        start = on_sphere(capture, 0.0, 0.0, 1.03)
        reach = capture['radius'] * (0.6 + 5.0 * burst)
        line(lines, ego, start, v_add(start, v_mul(capture['facing'], reach)),
             v_mul(hot, 2.5 * fade), v_mul(colour, 0.0), width * 5.0)
        return True

    # The work pulses, faster as it nears its end.
    pulse = 0.72 + 0.28 * math.sin(elapsed * TAU * (1.1 + 2.4 * work))
    bright = look_['bright'] * pulse

    # The anchor: a star where the warhead struck.
    anchor = on_sphere(capture, 0.0, 0.0, 1.04)
    arm = capture['radius'] * (0.1 + 0.04 * pulse)
    for k in range(4):
        angle = TAU * (k / 8.0 + capture['twist'])
        way = v_add(v_mul(capture['across'], math.cos(angle)), v_mul(capture['up'], math.sin(angle)))
        line(lines, ego, v_sub(anchor, v_mul(way, arm)), v_add(anchor, v_mul(way, arm)),
             v_mul(hot, 0.4 * bright), v_mul(hot, 0.4 * bright), width * 4.0)

    # The claws grow over the hull from the anchor, each ending in a hooked barb.
    grip = min(1.0, elapsed / CLAW_SECONDS)
    grip = 1.0 - (1.0 - grip) ** 3
    reach = 1.05 * grip
    for k in range(look_['claws']):
        azimuth = TAU * (k / float(look_['claws']) + capture['twist'])
        points = []
        for s in range(11):
            share = s / 10.0
            hook = 0.45 * share ** 4 * grip
            points.append(on_sphere(capture, reach * share, azimuth + hook, 1.035))
        path(lines, ego, points, colour, 1.4 * bright, 0.7 * bright, width * 3.0)
        path(lines, ego, points, hot, 0.5 * bright, 0.25 * bright, width * 1.2)

    # The cutting ring sweeps across the wreck, with its afterglow behind it and sparks off it.
    sweeps = [0.22 + work * (math.pi - 0.44)]
    if look_['rings'] > 1:
        sweeps = [0.22 + work * (math.pi * 0.5 - 0.22), math.pi - 0.22 - work * (math.pi * 0.5 - 0.22)]
    for index, polar in enumerate(sweeps):
        behind = -1.0 if index == 1 else 1.0
        ring(lines, ego, capture, polar, colour, 0.35 * bright, width * 9.0)
        ring(lines, ego, capture, polar, hot, 1.1 * bright, width * 2.2)
        for trail in range(1, 4):
            ring(lines, ego, capture, polar - behind * 0.07 * trail, colour, 0.5 * bright * 0.55 ** trail, width * 3.0)
        for spark in range(look_['sparks']):
            azimuth = random.random() * TAU
            root = on_sphere(capture, polar, azimuth, 1.03)
            tip = on_sphere(capture, polar - behind * random.uniform(0.02, 0.12), azimuth, 1.12 + random.random() * 0.2)
            line(lines, ego, root, tip, v_mul(hot, 1.6 * bright), v_mul(colour, 0.0), width * 1.8)
    return True


def capture_loop(generation):
    """Runs once a frame while any warhead is at work on this pilot's grid."""
    import blue
    lines = None
    try:
        while STATE.get('captures') and STATE['generation'] == generation:
            bp = ballpark()
            lines = capture_set()
            ego = ego_position(bp)
            if lines is None or ego is None:
                STATE['captures'] = {}
                break
            now = blue.os.GetWallclockTime()
            lines.ClearLines()
            for capture_id, capture in list(STATE['captures'].items()):
                try:
                    aim(capture, bp)
                    keep = draw_capture(lines, ego, capture, now)
                except Exception:
                    log_once('capture draw', 'drawing a capture')
                    keep = False
                if not keep:
                    STATE['captures'].pop(capture_id, None)
            lines.SubmitChanges()
            blue.synchro.Yield()
    except Exception:
        log_once('capture loop', 'the capture loop')
        STATE['captures'] = {}
    try:
        if lines is not None:
            lines.ClearLines()
            lines.SubmitChanges()
    except Exception:
        pass
    if STATE.get('captureLoop') == generation:
        STATE['captureLoop'] = None


class CaptureListener(object):
    __notifyevents__ = ['OnReverieSalvageCapture']

    def OnReverieSalvageCapture(self, body, *args):
        try:
            on_capture(body)
        except Exception:
            log_once('capture event', 'a capture event')


def patch_capture_listener():
    old = STATE.get('listener')
    if old is not None:
        try:
            sm.UnregisterNotify(old)
        except Exception:
            pass
    listener = CaptureListener()
    sm.RegisterNotify(listener)
    STATE['listener'] = listener


# ------------------------------------------------------------------ install

PATCHES = (('wreck panels', patch_wreck), ('cutter turret group', patch_turret_groups), ('cutter beams', patch_turrets),
           ('capture listener', patch_capture_listener))


def install():
    generation = STATE.get('generation', 0) + 1
    STATE['generation'] = generation

    def attempt():
        import blue
        done = set()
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
                for name, present in (('rescale present panels', rescale_present),
                                      ('refit present cutters', refit_present),
                                      ('strip present cutters', strip_present)):
                    try:
                        present()
                    except Exception:
                        log_once(name, name)
                log('installed for %d panel types and %d cutter types' % (len(PANELS), len(CUTTERS)))
                break
            blue.pyos.synchro.SleepWallclock(2000)

    import uthread
    uthread.new(attempt)


try:
    install()
except Exception:
    log_once('install', 'install')
