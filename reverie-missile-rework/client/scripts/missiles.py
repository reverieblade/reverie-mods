# -*- coding: utf-8 -*-
# Reverie's Missile Rework, the client's half (Python 2.7). The server sends this at login through
# Reverie's login scripts, after a preamble that sets REVERIE_DATA (this mod's clientData from
# defs/layer.js): {look: {...}}, or nothing when the look is turned off.
#
# It changes how a missile looks in flight and when it lands, and nothing about what it does:
#
#   - Each missile's exhaust takes the colour of the damage it deals most of and burns as a long
#     tapered streak behind it.
#   - The warhead carries a flare in the same colour, which shows from several kilometres away.
#   - A thin ribbon of the same colour follows the warhead's path and fades behind it.
#   - The smoke is thinner and clears sooner, so a ship that sits still and fires is not wrapped in
#     a cloud of its own.
#   - Missiles leave the launcher faster and weave more on the way in.
#   - The explosion is larger.
#   - One charge fired is one missile in flight, where some launchers drew one for every muzzle.
#
# How: the client builds every missile from a model file (one per missile size) with a single
# warhead that it copies once per launcher. MissileGraphics.LoadModel is wrapped to record the
# model's own first-seen numbers (STATE['base']), and MissileGraphics.Start is wrapped to dress
# every warhead once the copies are made. Warheads are recycled with whatever the last missile left
# on them, so each one is dressed at every launch, and every value is set from the first-seen
# numbers times a factor, never scaled in place. Missile.PlaceMissileImpact is wrapped the same way
# for the explosion.
#
# The flare is the warhead's own two sprites, made larger and recoloured. The ribbon is drawn by
# one loop for all missiles into one line set in the scene, from each warhead's own position every
# frame, because the missile's ball runs well ahead of the warhead the player sees. Tried on
# 2026-12-05 and never drew: a line set or a point light attached to the warhead, to the missile
# model or to a container on it, and a point light anywhere, the ship's own light list included.
#
# Particle lifetimes and densities are held under LIMITS. On 2026-12-05 smoke set to live 12 to 15
# seconds at eight times the density left a cloud at the launch point that never cleared until the
# scene changed; nothing lingered at the values below.
#
# STATE lives on sys, so a second run of this script (a later login) replaces the first one's
# functions and never stacks a wrapper on a wrapper. STATE['hooks'] lets the client agent read and
# change the look while the game runs. Errors go to the client log under "reverie.missiles".
import sys
import logging

_log = logging.getLogger('reverie.missiles')

try:
    _DATA = REVERIE_DATA
except NameError:
    _DATA = {}

STATE = getattr(sys, '_reverie_missiles', None)
if STATE is None:
    STATE = {'base': {}, 'orig': {}, 'generation': 0}
    sys._reverie_missiles = STATE
STATE.setdefault('base', {})
STATE.setdefault('orig', {})
STATE.setdefault('trails', [])

# Sizes are per missile class. CCP's models do not share a shape: a rocket's exhaust is 7.5 m wide
# at mid life where a heavy missile's is 0.3 m, so one factor on each model's own numbers gave a
# rocket an exhaust 150 m wide (seen on 2026-12-06). The exhaust, the smoke and the flare are
# therefore built from the heavy missile's numbers (REFERENCE, the model the look was tuned on),
# times the look's factors, times the size of the missile's class (LOOK['classSizes'], keyed by
# the model's folder name). The ribbon's length takes the same size and its width a gentler one,
# because a width in pixels does not shrink with distance. Colours, turbulence, weave and launch
# keep each model's own numbers.
REFERENCE = {
    'flame': {'sizes': (18.0, 0.3, 0.3), 'emissionDensity': 0.333, 'minLifeTime': 0.2, 'maxLifeTime': 0.5},
    'smoke': {'sizes': (10.0, 80.0, 20.0), 'emissionDensity': 0.13, 'minLifeTime': 0.425, 'maxLifeTime': 3.0},
    'sprites': ((1.582, 3.164), (0.949, 1.898)),
}
CLASS_SIZES = {
    'rocket': 0.4, 'light': 0.55, 'heavyassault': 0.75, 'heavy': 1.0, 'cruise': 1.3, 'torpedo': 1.6,
    'citadelcruise': 2.4, 'citadeltorpedo': 3.0, 'bomb': 1.6, 'breacherlight': 0.6, 'breacherheavy': 1.0,
    'festival': 0.5, 'holiday': 0.5,
}

# Every other number is a factor on what CCP's model has.
LOOK = {
    'classSizes': dict(CLASS_SIZES),
    'enabled': True,
    'tint': 0.75,                    # 0..1: how far the exhaust moves from CCP's colour to the damage colour
    'flameSizes': [1.2, 20.0, 5.0],  # the exhaust's size at birth, mid life and death
    'flameLife': 2.0,
    'flameDensity': 1.5,
    'flameBright': 0.6,
    'glowSize': 3.5,                 # the warhead's flare; 1 leaves CCP's sprites as they are
    'glowBright': 0.6,
    'trail': 1.0,                    # the ribbon's brightness; 0 draws none
    'trailLength': 1200.0,           # metres, for a heavy missile
    'trailWidth': 6.0,               # pixels at a heavy missile's warhead; it tapers to a third
    'trailPoints': 14,
    'trailMost': 60,                 # missiles that may have a ribbon at once
    'smokeSizes': [0.5, 0.25, 0.6],  # the smoke's size at birth, mid life and death
    'smokeLife': 1.5,
    'smokeDensity': 1.0,
    'smokeTurbulence': 0.3,
    'smokeAlpha': 0.6,
    'weave': 1.5,
    'ejectSpeed': 1.6,
    'ejectTime': 1.4,
    'impactSize': 1.6,
    'oneWarhead': True,              # one charge fired is one missile in flight
}
_sent = _DATA.get('look')
if isinstance(_sent, dict):
    for _key, _value in _sent.items():
        if _key == 'classSizes' and isinstance(_value, dict):
            LOOK['classSizes'].update(_value)
        elif _key in LOOK:
            LOOK[_key] = _value
else:
    # No look in the mod's data means the setting is off, or the client data is older than it.
    LOOK['enabled'] = False

# The most a particle may live, in seconds, and the most its density may be multiplied by.
LIMITS = {'flameSeconds': 1.5, 'smokeSeconds': 4.5, 'density': 3.0}

# Damage attribute -> the colour its missiles burn.
DAMAGE_COLOURS = {
    114: (0.35, 0.65, 1.0),    # EM
    116: (1.0, 0.72, 0.25),    # explosive
    117: (0.85, 0.9, 1.0),     # kinetic
    118: (1.0, 0.38, 0.12),    # thermal
}
DEFAULT_COLOUR = (1.0, 0.7, 0.4)
EMITTER_FIELDS = ('sizes', 'emissionDensity', 'minLifeTime', 'maxLifeTime', 'color0', 'color1', 'color2',
                  'turbulenceAmplitude')
WARHEAD_FIELDS = ('pathOffsetNoiseScale', 'startEjectVelocity', 'durationEjectPhase')
IMPACT_MARK = '~reverie'

_warned = set()


def log_once(key, where):
    if key in _warned:
        return
    _warned.add(key)
    try:
        _log.exception('[reverie.missiles] %s failed', where)
    except Exception:
        pass


def number(key, low, high):
    try:
        return min(high, max(low, float(LOOK[key])))
    except Exception:
        return 1.0


def three(key):
    try:
        values = [float(x) for x in LOOK[key]][:3]
    except Exception:
        values = []
    return values + [1.0] * (3 - len(values))


def class_size(fileName):
    """-> the size of a missile model's class, 1 for a heavy missile and for a model nobody sized.
    The class is the model's folder: res:/dx9/model/turret/launcher/rocket/rocket_missile.red."""
    try:
        parts = str(fileName).replace('\\', '/').lower().split('/')
        name = parts[-2] if len(parts) > 1 else ''
        return min(6.0, max(0.1, float(LOOK['classSizes'].get(name, 1.0))))
    except Exception:
        return 1.0


def measured(kind, was, size):
    """An emitter's first-seen numbers with the sizes, density and life of the reference missile
    at this class size. A smaller missile's particles also live a little shorter."""
    ref = REFERENCE[kind]
    life = min(1.3, max(0.6, size ** 0.5))
    made = dict(was)
    made['sizes'] = tuple(part * size for part in ref['sizes'])
    made['emissionDensity'] = ref['emissionDensity']
    made['minLifeTime'] = ref['minLifeTime'] * life
    made['maxLifeTime'] = ref['maxLifeTime'] * life
    return made


def damage_colour(typeID):
    try:
        static = sm.GetService('clientDogmaIM').GetDogmaLocation().dogmaStaticMgr
        best, colour = 0, None
        for attributeID, candidate in DAMAGE_COLOURS.items():
            value = static.GetTypeAttribute(typeID, attributeID, 0) or 0
            if value > best:
                best, colour = value, candidate
        return colour or DEFAULT_COLOUR
    except Exception:
        log_once('colour', 'reading a missile\'s damage')
        return DEFAULT_COLOUR


# A missile's own style: factors on the look above for one type of missile, given by another mod.
# Reverie's Field Ammunition answers for the missiles a pilot designs (sys._reverie_ammo['look']),
# so that a designed missile shows its parts: a pulse warhead flares and bursts larger, each
# thruster leaves a ribbon of its own length and colour, and every designed missile's ribbon has a
# bright core. Reverie Salvage answers for its reclamation missiles (sys._reverie_salvage['look']),
# which burn teal. Each number is held between the limits below, and a type nobody answers for has none.
STYLE_LIMITS = {'glow': (0.3, 3.0), 'impact': (0.5, 2.5), 'flame': (0.3, 3.0), 'smoke': (0.0, 2.0),
                'weave': (0.0, 3.0), 'trailLength': (0.25, 4.0), 'trailWidth': (0.4, 3.0), 'core': (0.0, 2.0)}
STYLE_SOURCES = ('_reverie_ammo', '_reverie_salvage')


def style_of(typeID):
    """-> a dict of factors for this missile type, or None when it has the common look."""
    for name in STYLE_SOURCES:
        try:
            ask = (getattr(sys, name, None) or {}).get('look')
            found = ask(int(typeID)) if ask is not None else None
        except Exception:
            log_once('style ' + name, 'asking %s for a missile\'s style' % name)
            found = None
        if isinstance(found, dict):
            return found
    return None


def styled(style, key):
    """One factor of a style, 1 when the style has none (0 for the core, which is an extra)."""
    low, high = STYLE_LIMITS[key]
    default = 0.0 if key == 'core' else 1.0
    try:
        return min(high, max(low, float((style or {}).get(key, default))))
    except Exception:
        return default


def style_colour(style, key, fallback):
    try:
        value = (style or {}).get(key)
        if value is not None:
            return tuple(min(1.0, max(0.0, float(part))) for part in value)[:3]
    except Exception:
        pass
    return fallback


def base_of(fileName, warhead):
    base = STATE['base'].get(fileName)
    if base is None:
        base = {'emitters': {}, 'warhead': {}, 'sprites': []}
        for emitter in list(warhead.particleEmitters):
            base['emitters'][emitter.name] = dict((field, getattr(emitter, field)) for field in EMITTER_FIELDS)
        for field in WARHEAD_FIELDS:
            base['warhead'][field] = getattr(warhead, field)
        for sprite in sprites_of(warhead):
            base['sprites'].append((sprite.minScale, sprite.maxScale, tuple(sprite.color)))
        STATE['base'][fileName] = base
    return base


def sprites_of(warhead):
    try:
        return list(warhead.spriteSet.sprites)
    except Exception:
        return []


def record(fileName, model):
    """Keeps a freshly loaded model's numbers, before anything of ours has touched it."""
    warheads = list(model.warheads)
    if warheads:
        base_of(fileName, warheads[0])


def set_glow(warhead, base, colour, factor=1.0, size=1.0):
    """Sizes and colours the warhead's own sprites; colour None puts CCP's back. The flare is the
    reference missile's at this class size when the warhead has the usual two sprites."""
    sprites = sprites_of(warhead)
    was = base.get('sprites') or []
    if not sprites or len(sprites) != len(was):
        return
    scales = [(low, high) for low, high, _ in was]
    grow = 1.0
    if colour:
        grow = number('glowSize', 0.2, 12.0) * factor
        if len(sprites) == len(REFERENCE['sprites']):
            scales = [(low * size, high * size) for low, high in REFERENCE['sprites']]
    bright = number('glowBright', 0.0, 3.0)
    for sprite, (low, high), (_, _, rgba) in zip(sprites, scales, was):
        sprite.minScale = low * grow
        sprite.maxScale = high * grow
        sprite.color = (colour[0] * bright, colour[1] * bright, colour[2] * bright, 1.0) if colour else rgba
    warhead.spriteSet.Rebuild()


def set_life(emitter, was, factor, most):
    longest = min(most, was['maxLifeTime'] * factor) if factor > 1.0 else was['maxLifeTime'] * factor
    share = longest / was['maxLifeTime'] if was['maxLifeTime'] else 1.0
    emitter.minLifeTime = was['minLifeTime'] * share
    emitter.maxLifeTime = longest


def dress(fileName, model, typeID, style=None):
    """Sets the look of every warhead of a missile model from its first-seen numbers, LOOK and
    the missile's own style."""
    warheads = list(model.warheads)
    if not warheads:
        return
    base = base_of(fileName, warheads[0])
    colour = damage_colour(typeID) if LOOK.get('enabled') else None
    size = class_size(fileName)
    for warhead in warheads:
        dress_warhead(warhead, base, colour, style, size)
    return colour


def dress_warhead(warhead, base, colour, style=None, size=1.0):
    if colour is None:
        for emitter in list(warhead.particleEmitters):
            was = base['emitters'].get(emitter.name)
            for field in (EMITTER_FIELDS if was else ()):
                setattr(emitter, field, was[field])
        for field in WARHEAD_FIELDS:
            setattr(warhead, field, base['warhead'][field])
        set_glow(warhead, base, None)
        return

    share = number('tint', 0.0, 1.0)
    bright = number('flameBright', 0.0, 4.0) * styled(style, 'flame')
    alpha = number('smokeAlpha', 0.0, 4.0)
    # The exhaust burns in the damage colour unless the missile's thruster has a colour of its own.
    exhaust = style_colour(style, 'exhaust', colour)

    def tinted(rgba):
        peak = max(rgba[0], rgba[1], rgba[2])
        return tuple((rgba[i] * (1.0 - share) + exhaust[i] * peak * share) * bright for i in range(3)) + (rgba[3],)

    for emitter in list(warhead.particleEmitters):
        was = base['emitters'].get(emitter.name)
        if not was:
            continue
        if 'flame' in emitter.name:
            was = measured('flame', was, size)
            factors = three('flameSizes')
            emitter.sizes = tuple(was['sizes'][i] * factors[i] for i in range(3))
            emitter.emissionDensity = was['emissionDensity'] * number('flameDensity', 0.1, LIMITS['density'])
            set_life(emitter, was, number('flameLife', 0.1, 10.0), LIMITS['flameSeconds'])
            for field in ('color0', 'color1', 'color2'):
                setattr(emitter, field, tinted(was[field]))
        elif 'smoke' in emitter.name:
            was = measured('smoke', was, size)
            factors = three('smokeSizes')
            emitter.sizes = tuple(was['sizes'][i] * factors[i] for i in range(3))
            emitter.emissionDensity = was['emissionDensity'] * min(
                LIMITS['density'], number('smokeDensity', 0.1, LIMITS['density']) * styled(style, 'smoke'))
            set_life(emitter, was, number('smokeLife', 0.1, 10.0), LIMITS['smokeSeconds'])
            emitter.turbulenceAmplitude = was['turbulenceAmplitude'] * number('smokeTurbulence', 0.0, 4.0)
            for field in ('color0', 'color1', 'color2'):
                c = was[field]
                setattr(emitter, field, (c[0], c[1], c[2], min(1.0, c[3] * alpha)))

    was = base['warhead']
    warhead.pathOffsetNoiseScale = was['pathOffsetNoiseScale'] * number('weave', 0.0, 5.0) * styled(style, 'weave')
    warhead.startEjectVelocity = was['startEjectVelocity'] * number('ejectSpeed', 0.2, 5.0)
    warhead.durationEjectPhase = was['durationEjectPhase'] * number('ejectTime', 0.2, 5.0)
    set_glow(warhead, base, colour, styled(style, 'glow'), size)


# The ribbons. Each entry of STATE['trails'] is one missile in flight: its model, its colour and,
# for each warhead, the points it has passed. Points are kept in the solar system's own
# coordinates, because the scene is centred on the pilot's ship and moves with it.
TRAIL_TEXTURE = 'res:/texture/global/lineSolid.dds'
TRAIL_STILL = 4000000      # 0.4 s in blue time: a warhead that has not moved for this long has hit
TRAIL_OLDEST = 900000000   # 90 s: no missile flies longer


def trail_set():
    """The one line set the ribbons are drawn into, made again when the scene changes."""
    import trinity
    scene = sm.GetService('sceneManager').GetRegisteredScene('default')
    if scene is None:
        return None
    lines = STATE.get('trailSet')
    if lines is None or STATE.get('trailScene') is not scene:
        lines = trinity.EveCurveLineSet()
        lines.name = 'reverie_missile_trails'
        texture = trinity.TriTextureParameter()
        texture.name = 'TexMap'
        texture.resourcePath = TRAIL_TEXTURE
        lines.lineEffect.resources.append(texture)
        lines.additive = True
        scene.objects.append(lines)
        STATE['trailSet'] = lines
        STATE['trailScene'] = scene
    return lines


def ego_position():
    import blue
    ballpark = sm.GetService('michelle').GetBallpark()
    ball = ballpark.GetBall(ballpark.ego) if ballpark is not None else None
    if ball is None:
        return None
    at = ball.GetVectorAt(blue.os.GetSimTime())
    return (at.x, at.y, at.z)


def track(model, colour, style=None, size=1.0):
    """Starts a ribbon for a missile that has just been launched, as long and as wide as its
    class calls for."""
    import blue
    if colour is None or number('trail', 0.0, 4.0) <= 0.0:
        return
    colour = style_colour(style, 'exhaust', colour)
    trails = [t for t in STATE['trails'] if t['model'] is not model]
    if len(trails) >= int(number('trailMost', 0, 200)):
        STATE['trails'] = trails
        return
    now = blue.os.GetWallclockTime()
    trails.append({'model': model, 'colour': colour, 'points': {}, 'heads': {}, 'first': {}, 'seen': {}, 'moved': now,
                   'born': now, 'done': False, 'length': styled(style, 'trailLength') * size,
                   'width': styled(style, 'trailWidth') * size ** 0.75, 'core': styled(style, 'core')})
    STATE['trails'] = trails
    if STATE.get('trailLoop') != STATE['generation']:
        STATE['trailLoop'] = STATE['generation']
        import uthread
        uthread.new(trail_loop, STATE['generation'])


def far(a, b, distance):
    return (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2 > distance * distance


def trail_sample(trail, ego, now, step, keep):
    """Adds each warhead's position to its ribbon and marks the missile done once it has stopped."""
    try:
        warheads = list(trail['model'].warheads)
    except Exception:
        warheads = []
    for index, warhead in enumerate(warheads):
        at = warhead.worldTransform[3]
        seen = (at[0], at[1], at[2])
        here = (at[0] + ego[0], at[1] + ego[1], at[2] + ego[2])
        # A recycled warhead still reports where its last flight ended until this one begins. Both
        # this and the test for a hit compare what the warhead reports, which stands still in the
        # scene while the pilot's own ship may be moving.
        first = trail['first'].setdefault(index, seen)
        if first is not None:
            if not far(seen, first, 1.0):
                continue
            trail['first'][index] = None
        last = trail['seen'].get(index)
        if last is None or far(seen, last, 1.0):
            trail['moved'] = now
        trail['seen'][index] = seen
        trail['heads'][index] = here
        points = trail['points'].setdefault(index, [])
        if not points or far(here, points[-1], step * trail.get('length', 1.0)):
            points.append(here)
            if len(points) > keep:
                del points[0]
    if not warheads or now - trail['moved'] > TRAIL_STILL or now - trail['born'] > TRAIL_OLDEST:
        trail['done'] = True
        trail['heads'] = {}


def trail_draw(lines, trail, ego, bright, width):
    """Draws one missile's ribbons, dark and thin at the tail; returns whether anything was drawn."""
    colour = trail['colour']
    width = width * trail.get('width', 1.0)
    core = trail.get('core', 0.0) * bright
    drawn = False
    for index, points in trail['points'].items():
        path = list(points)
        head = trail['heads'].get(index)
        if head is not None:
            path.append(head)
        count = len(path)
        if count < 2:
            continue
        drawn = True
        for i in range(count - 1):
            near, further = i / float(count - 1), (i + 1) / float(count - 1)
            a = (path[i][0] - ego[0], path[i][1] - ego[1], path[i][2] - ego[2])
            b = (path[i + 1][0] - ego[0], path[i + 1][1] - ego[1], path[i + 1][2] - ego[2])
            lines.AddStraightLine(
                a, (colour[0] * bright * near, colour[1] * bright * near, colour[2] * bright * near, 1.0),
                b, (colour[0] * bright * further, colour[1] * bright * further, colour[2] * bright * further, 1.0),
                width * (0.33 + 0.67 * further))
            if core > 0.0:
                # A designed missile's ribbon has a narrow white core along the same path.
                lines.AddStraightLine(a, (core * near, core * near, core * near, 1.0),
                                      b, (core * further, core * further, core * further, 1.0),
                                      width * 0.3 * (0.33 + 0.67 * further))
    return drawn


def trail_loop(generation):
    """Runs while any missile has a ribbon, once a frame, and ends when the last one has faded."""
    import blue
    lines = None
    try:
        while STATE['trails'] and STATE['generation'] == generation:
            lines = trail_set()
            ego = ego_position()
            if lines is None or ego is None:
                STATE['trails'] = []
                break
            now = blue.os.GetWallclockTime()
            keep = int(number('trailPoints', 4, 24))
            step = number('trailLength', 100.0, 6000.0) / keep
            bright = number('trail', 0.0, 4.0)
            width = number('trailWidth', 1.0, 20.0)
            lines.ClearLines()
            flying = []
            for trail in STATE['trails']:
                if trail['done']:
                    for points in trail['points'].values():
                        del points[:1]
                else:
                    trail_sample(trail, ego, now, step, keep)
                if trail_draw(lines, trail, ego, bright, width) or not trail['done']:
                    flying.append(trail)
            STATE['trails'] = flying
            lines.SubmitChanges()
            blue.synchro.Yield()
    except Exception:
        log_once('trail', 'drawing the missile ribbons')
        STATE['trails'] = []
    try:
        if lines is not None:
            lines.ClearLines()
            lines.SubmitChanges()
    except Exception:
        pass
    if STATE.get('trailLoop') == generation:
        STATE['trailLoop'] = None


def launched(graphics):
    """Called after the client has made a missile's warheads: dresses them and starts the ribbon."""
    model = graphics._model
    if model is None:
        return
    typeID = graphics._missileController.typeID
    style = style_of(typeID) if LOOK.get('enabled') else None
    colour = dress(graphics._missileFileName, model, typeID, style)
    track(model, colour, style, class_size(graphics._missileFileName))


def grow_impact(impactModel, typeID=None):
    """Scales an explosion. The mark on its name holds the factor it was last scaled by, so that
    a pooled explosion used again is scaled from its own size and never grows twice."""
    if impactModel is None or not LOOK.get('enabled') or not hasattr(impactModel, 'scaling'):
        return
    factor = number('impactSize', 0.2, 5.0)
    if typeID:
        factor *= styled(style_of(typeID), 'impact')
    name = getattr(impactModel, 'name', '') or ''
    was = 1.0
    if IMPACT_MARK in name:
        name, _, mark = name.rpartition(IMPACT_MARK)
        try:
            was = float(mark) or 1.0
        except Exception:
            was = number('impactSize', 0.2, 5.0)  # a mark from before the factor was kept in it
    if abs(factor - was) < 0.001:
        return
    s = impactModel.scaling
    impactModel.scaling = (s[0] * factor / was, s[1] * factor / was, s[2] * factor / was)
    impactModel.name = '%s%s%.3f' % (name, IMPACT_MARK, factor)


def one_warhead(wrapper):
    """One charge is one missile. A launcher that fires all its muzzles at once (the client's
    MissileTurretWrapper, maxCyclingFirePos 1) draws a warhead for every muzzle of its firing
    effect, so a single charge left as several missiles. The count is put back to 1; launchers
    fired as a group still send one missile each, because each has a wrapper of its own."""
    if LOOK.get('enabled') and LOOK.get('oneWarhead') and wrapper.warheadCount > 1:
        wrapper.warheadCount = 1


def one_turret(turrets):
    """A launcher module the ship draws as several turrets (Missile._GetModelTurret answers with
    a list) launched a missile from each. The first one launches the module's one missile."""
    if LOOK.get('enabled') and LOOK.get('oneWarhead') and isinstance(turrets, list) and len(turrets) > 1:
        return turrets[:1]
    return turrets


STATE['one_turret'] = one_turret
STATE['one_warhead'] = one_warhead
STATE['record'] = record
STATE['launched'] = launched
STATE['dress'] = dress
STATE['grow_impact'] = grow_impact


def install():
    import eveSpaceObject.missile as graphics
    from eve.client.script.environment.spaceObject import missile as spaceobject
    orig = STATE['orig']

    cls = graphics.MissileGraphics
    if 'LoadModel' not in orig:
        orig['LoadModel'] = cls.LoadModel.im_func

        def LoadModel(self, *args, **kwargs):
            result = sys._reverie_missiles['orig']['LoadModel'](self, *args, **kwargs)
            try:
                if self._model is not None:
                    sys._reverie_missiles['record'](self._missileFileName, self._model)
            except Exception:
                log_once('record', 'reading a missile model')
            return result
        cls.LoadModel = LoadModel

    if 'Start' not in orig:
        orig['Start'] = cls.Start.im_func

        def Start(self, *args, **kwargs):
            result = sys._reverie_missiles['orig']['Start'](self, *args, **kwargs)
            try:
                sys._reverie_missiles['launched'](self)
            except Exception:
                log_once('dress', 'dressing a missile')
            return result
        cls.Start = Start

    cls = graphics.MissileTurretWrapper
    if 'TurretInit' not in orig:
        orig['TurretInit'] = cls.__init__.im_func

        def __init__(self, *args, **kwargs):
            sys._reverie_missiles['orig']['TurretInit'](self, *args, **kwargs)
            try:
                sys._reverie_missiles['one_warhead'](self)
            except Exception:
                log_once('warheads', 'setting a launcher to one missile')
        cls.__init__ = __init__

    cls = spaceobject.Missile
    if 'ModelTurret' not in orig:
        orig['ModelTurret'] = cls._GetModelTurret.im_func

        def _GetModelTurret(self, *args, **kwargs):
            turrets = sys._reverie_missiles['orig']['ModelTurret'](self, *args, **kwargs)
            try:
                return sys._reverie_missiles['one_turret'](turrets)
            except Exception:
                log_once('turrets', 'choosing a launcher\'s one turret')
                return turrets
        cls._GetModelTurret = _GetModelTurret

    if 'PlaceMissileImpact' not in orig:
        orig['PlaceMissileImpact'] = cls.PlaceMissileImpact.im_func

        def PlaceMissileImpact(self, impactModel, *args, **kwargs):
            try:
                sys._reverie_missiles['grow_impact'](impactModel, getattr(self, 'typeID', None))
            except Exception:
                log_once('impact', 'growing an explosion')
            return sys._reverie_missiles['orig']['PlaceMissileImpact'](self, impactModel, *args, **kwargs)
        cls.PlaceMissileImpact = PlaceMissileImpact


def describe():
    return {'look': dict(LOOK), 'models': sorted(STATE['base'].keys()), 'wrapped': sorted(STATE['orig'].keys()),
            'ribbons': len(STATE['trails'])}


def hook_set(values):
    """Changes the look while the game runs; it shows on the next missile launched."""
    for key, value in (values or {}).items():
        if key == 'classSizes' and isinstance(value, dict):
            LOOK['classSizes'].update(value)
        elif key in LOOK:
            LOOK[key] = value
    return dict(LOOK)


STATE['hooks'] = {'describe': describe, 'set': hook_set}
STATE['generation'] = STATE.get('generation', 0) + 1


def _reverie_missiles_start():
    try:
        install()
    except Exception:
        log_once('install', 'installing the missile look')


try:
    import uthread
    uthread.new(_reverie_missiles_start)
except Exception:
    log_once('start', 'starting')
