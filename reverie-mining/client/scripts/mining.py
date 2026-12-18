# -*- coding: utf-8 -*-
# Reverie's Mining, the client's half (Python 2.7). The server sends this at login through
# Reverie's login scripts (reverie-core/lib/loginScripts.js), after a preamble that sets
# REVERIE_MOD and REVERIE_DATA (this mod's clientData from defs/layer.js):
#
#   REVERIE_DATA['group']  the Trace Ore group
#   REVERIE_DATA['looks']  {typeID: {'key', 'lookOf', 'ramp', 'accent'}} for every trace ore,
#                          where only a compound has an accent
#
# A rock that a trace ore has taken over is sent as that trace ore, which CCP's files give no
# model. Three things make it draw and show:
#   Asteroid._GetGraphicID picks a rock's model from its type's group and size. A trace ore rock
#   takes the models of the ore its icon was painted from (lookOf), so a Galena rock has
#   Bistot's shapes.
#   Asteroid.GetDNA names the rock's SOF hull and faction, which carry its colours. Each trace ore
#   gets its own faction, cloned at login from that ore's faction, whose materials take the
#   icon's body colour, and its own copy of each hull its rocks use, whose crystal detail colours
#   take it too. A trace ore rock is drawn with both.
#   The overview shows only the groups its preset lists. Wherever a preset shows asteroids, the
#   Trace Ore group and CCP's moon ore groups are shown with them.
#
# It runs before character selection, so the work waits in a tasklet until the client modules
# it patches have loaded. Each patch keeps the client's original on the function it replaces
# (evejs_original) and wraps that, so a second login never stacks them. Errors go to the client
# log under "reverie.mining" and never reach the player.
import sys
import logging

_log = logging.getLogger('reverie.mining')

try:
    _DATA = REVERIE_DATA
except NameError:
    _DATA = {}

STATE = getattr(sys, '_reverie_mining', None)
if STATE is None:
    STATE = {}
    sys._reverie_mining = STATE

GROUP = int(_DATA.get('group') or 0)
LOOKS = {}
for _key, _value in (_DATA.get('looks') or {}).items():
    try:
        _ramp = [tuple(float(c) / 255.0 for c in colour) for colour in _value['ramp']]
        LOOKS[int(_key)] = {
            'key': str(_value['key']),
            'lookOf': int(_value['lookOf']),
            'ramp': _ramp,
            # A compound trace ore's veins and crystals take a second colour.
            'accent': [tuple(float(c) / 255.0 for c in colour) for colour in _value['accent']] if _value.get('accent') else _ramp,
            'ice': bool(_value.get('ice')),
            # Tuning by eye from defs/catalog.js: shade scales the stone's brightness, vivid
            # gives it the icon's colour at full saturation, shine scales an ice's sheen.
            'shade': float((_value.get('tune') or {}).get('shade') or 1.0),
            'vivid': bool((_value.get('tune') or {}).get('vivid')),
            'shine': float((_value.get('tune') or {}).get('shine') or 1.0),
        }
    except Exception:
        pass

# CCP's asteroid ore groups (Arkonor to Omber). A preset that shows any of them shows trace ores,
# and CCP's moon ore groups (R4 to R64), since a belt can hold a seam of moon ore.
ORE_GROUPS = frozenset(range(450, 470))
MOON_ORE_GROUPS = (1884, 1920, 1921, 1922, 1923)
# A trace ore rock's colour, tuned by eye against CCP's belts on 2026-12-12. Each rock material's
# DiffuseColor becomes the icon's body colour in linear light, at ROCK_SATURATION of its
# saturation, with its brightest channel at ROCK_TOP times the trace ore's lightness (its
# brightest linear channel over ROCK_REFERENCE, held within ROCK_LIGHTNESS). Dust follows at no
# more than DUST times that.
ROCK_TOP = 0.35
ROCK_SATURATION = 0.6
ROCK_REFERENCE = 0.3
ROCK_LIGHTNESS = (0.25, 1.2)
DUST = 1.5
# The ore's own colour (the faction's Hull colour): the icon's body colour in linear light,
# scaled and held under a cap.
ORE_STRENGTH = 0.8
ORE_CAP = 0.5
# Crystals shine in their Fresnel colour, which takes the icon's body colour at this share of its
# saturation and at the brightness CCP gave each crystal.
CRYSTAL_SATURATION = 0.85
# A rock material CCP draws near-black (crater floors such as rock_magma_dirt) keeps its own
# darkness on the standard shader. Scordite's 'simple' shader shows little of a dark slot, so
# there every slot takes the full colour.
DARK = 0.01
# CCP's rock models carry the stone's own colours on the hull as two detail colours (a rock's
# mottling, an ice's snow and ice), which outweigh the faction's materials. A trace ore rock's
# copy of the hull gives them the icon's body colour: each keeps its brightness against the
# other, so the mottling stays, and leans STONE_MIX of the way from its own hue to the icon's
# (taken at STONE_SATURATION). The pair is scaled by the trace ore's luminance over
# STONE_REFERENCE, held within STONE_LIGHTNESS, so a dark trace ore makes a dark stone. Their
# Fresnel colours take the same hue at their own strength, times the ore's rim lightness. A
# vivid look uses VIVID_MIX and VIVID_SATURATION, and an ice uses the ICE_ values. Tuned by eye
# against CCP's belts on 2026-12-12.
STONE_MIX = 0.75
STONE_SATURATION = 0.8
STONE_FRESNEL_MIX = 0.9
STONE_REFERENCE = 0.15
STONE_LIGHTNESS = (0.05, 1.5)
VIVID_MIX = 0.95
VIVID_SATURATION = 1.0
ICE_MIX = 0.85
ICE_SATURATION = 0.9
# A rock material's Fresnel colour (its rim of light) is scaled by the trace ore's brightest linear
# channel over ROCK_REFERENCE, held within RIM_LIGHTNESS, so a dark rock has no pale sheen.
RIM_LIGHTNESS = (0.1, 1.0)
STONE_AREA = 0
ICE_AREA = 8
FACTION_PREFIX = 'reverie_trace_'
HULL_PREFIX = 'reverie_'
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


def faction_name(look):
    return FACTION_PREFIX + look['key']


# ------------------------------------------------------------------ colours

def luminance(colour):
    return 0.2126 * colour[0] + 0.7152 * colour[1] + 0.0722 * colour[2]


def clip(value):
    return max(0.0, min(1.0, value))


def linear(channel):
    if channel <= 0.04045:
        return channel / 12.92
    return ((channel + 0.055) / 1.055) ** 2.4


def ore_colour(ramp):
    # The faction's Hull colour paints the ore itself: an ore rock's veins and a crystal ore's
    # crystals, while the rock around them keeps its texture. CCP's ores keep it in linear light
    # with no channel much over 0.5 (Pyroxeres 0.48, 0.22, 0.03), so the icon's body colour is
    # taken into linear light and held under that.
    values = [linear(channel) * ORE_STRENGTH for channel in ramp[1]]
    top = max(values)
    if top > ORE_CAP:
        values = [value * ORE_CAP / top for value in values]
    return tuple(values) + (1.0,)


def rock_hue(ramp, top, saturation=ROCK_SATURATION):
    # The icon's body colour in linear light, drawn part of the way toward its own grey so the
    # rock reads as stone and not paint, with its brightest channel at top.
    values = [linear(channel) for channel in ramp[1]]
    grey = luminance(values)
    values = [max(0.0, grey + (value - grey) * saturation) for value in values]
    highest = max(values) or 1.0
    return [clip(value / highest * top) for value in values]


def lightness(ramp):
    # How light the trace ore is against a mid-tone ore, never above 1.
    return min(1.0, rock_top(ramp) / ROCK_TOP)


def crystal_hue(ramp, top):
    # A dark trace ore makes dark crystals, so CCP's brightness is scaled by the ore's lightness.
    # A moon ore's crystals glow with a colour far above 1 (16, 9, 1.4 on rock_03v7), so the hue
    # is scaled after it is found and never clipped, or the glow would turn white.
    return [value * top * lightness(ramp) for value in rock_hue(ramp, 1.0, CRYSTAL_SATURATION)]


def rock_top(ramp):
    # A pale trace ore makes a lighter rock and a dark one a darker rock.
    highest = max(linear(channel) for channel in ramp[1])
    low, high = ROCK_LIGHTNESS
    return ROCK_TOP * max(low, min(high, highest / ROCK_REFERENCE))


def rim(ramp):
    # How much of CCP's rim of light a trace ore's rock keeps: less for a dark one.
    highest = max(linear(channel) for channel in ramp[1])
    low, high = RIM_LIGHTNESS
    return max(low, min(high, highest / ROCK_REFERENCE))


def normalised(colour):
    # A colour scaled to a luminance of one, so its hue can be mixed apart from its brightness.
    value = luminance(colour) or 1e-6
    return [channel / value for channel in colour]


def stone_hue(ramp, saturation):
    values = [linear(channel) for channel in ramp[1]]
    grey = luminance(values)
    return normalised([max(0.0, grey + (value - grey) * saturation) for value in values])


def stone_strength(ramp, shade):
    low, high = STONE_LIGHTNESS
    body = luminance([linear(channel) for channel in ramp[1]])
    return max(low, min(high, body / STONE_REFERENCE)) * shade


def stone_colour(old, hue, mix, strength, cap):
    # CCP's colour moved mix of the way to the trace ore's hue, at its own luminance times strength.
    own = normalised(old[:3])
    colour = [max(0.0, (1.0 - mix) * mine + mix * theirs) for mine, theirs in zip(own, hue)]
    scale = luminance(old[:3]) * strength / (luminance(colour) or 1e-6)
    values = [channel * scale for channel in colour]
    if cap:
        values = [min(1.0, value) for value in values]
    return tuple(values) + tuple(old[3:])


def tint_material(material, ramp, crystal, simple, shade=1.0, ice=False):
    # The rock's materials take the trace ore's colour in full: a material's DiffuseColor tints
    # its texture, so each one gets the same hue at the trace ore's brightness, and its dust
    # follows at no more than DUST times that. A near-black material keeps its darkness unless
    # the faction draws with the simple shader. Its rim of light is held to the trace ore's
    # lightness (rim), and the look's shade scales all three. An ice's look lives on its hull,
    # so its materials keep CCP's rim and take no shade. A crystal keeps its near-black body
    # and shines in the trace ore's colour at CCP's brightness.
    top = rock_top(ramp)
    if ice:
        shade, edge = 1.0, 1.0
    else:
        edge = rim(ramp) * shade
    values = dict((getattr(parameter, 'name', ''), tuple(getattr(parameter, 'value', ()) or ()))
                  for parameter in material.parameters)
    diffuse = values.get('DiffuseColor') or ()
    dark = not simple and len(diffuse) >= 3 and max(diffuse[:3]) < DARK
    for parameter in material.parameters:
        name = getattr(parameter, 'name', '')
        value = values.get(name) or ()
        if len(value) < 3:
            continue
        if crystal:
            if name in ('FresnelColor', 'DustDiffuseColor'):
                parameter.value = tuple(crystal_hue(ramp, max(value[:3]))) + tuple(value[3:])
        elif name == 'DiffuseColor':
            parameter.value = tuple(channel * shade for channel in rock_hue(ramp, max(value[:3]) if dark else top)) + tuple(value[3:])
        elif name == 'DustDiffuseColor':
            parameter.value = tuple(channel * shade for channel in rock_hue(ramp, min(max(value[:3]), top * DUST))) + tuple(value[3:])
        elif name == 'FresnelColor':
            parameter.value = tuple(channel * edge for channel in value[:3]) + tuple(value[3:])


# ------------------------------------------------------------------ factions

def sof():
    factory = sm.GetService('sofService').spaceObjectFactory
    return factory, factory.GetSofDB(), factory._sof.dataMgr


def base_faction(look):
    # The faction of the first model of the ore the look is drawn from.
    import evegraphics.utils as gfxutils
    from eve.client.script.environment.spaceObject import asteroid as asteroid_module
    graphics = asteroid_module.GetGraphicIdsFromTypeID(look['lookOf'])
    if not graphics:
        return None
    dna = gfxutils.BuildSOFDNAFromGraphicID(graphics[0]) or ''
    parts = dna.split(':')
    return parts[1] if len(parts) > 1 else None


def areas_of(faction):
    out = []
    area_types = faction.areaTypes
    for name in dir(area_types):
        if name.startswith('_'):
            continue
        try:
            area = getattr(area_types, name)
        except Exception:
            continue
        if hasattr(area, 'material1'):
            out.append((name, area))
    return out


def register_look(type_id, look, factory, db, data_manager):
    name = faction_name(look)
    if data_manager.HasFactionData(name):
        return True
    source_name = base_faction(look)
    factions = dict((faction.name, faction) for faction in db.faction)
    source = factions.get(source_name)
    if source is None:
        log('no faction %r for %s' % (source_name, look['key']))
        return False
    materials = dict((material.name, material) for material in db.material)
    faction = source.CloneTo()
    faction.name = name
    simple = (getattr(source, 'resPathInsert', '') or '') == 'simple'
    made = {}
    for area_name, area in areas_of(faction):
        for slot in ('material1', 'material2', 'material3', 'material4'):
            material_name = getattr(area, slot, '') or ''
            if not material_name or material_name not in materials:
                continue
            crystal = area_name in ('Ornament', 'Monument') or material_name.startswith('crystal_')
            clone_name = 'reverie_%s_%s%s' % (look['key'], material_name, '_c' if crystal else '')
            if clone_name not in made:
                clone = materials[material_name].CloneTo()
                clone.name = clone_name
                tint_material(clone, look['accent'] if crystal else look['ramp'], crystal, simple,
                              look.get('shade', 1.0), look.get('ice', False))
                db.material.append(clone)
                data_manager.UpdateMaterial(clone_name, clone)
                made[clone_name] = clone
            setattr(area, slot, clone_name)
    try:
        faction.colorSet.Hull = ore_colour(look['accent'])
    except Exception:
        log_once('hull %s' % look['key'], 'ore colour for %s' % look['key'])
    db.faction.append(faction)
    data_manager.UpdateFaction(name, faction)
    return True


def register_looks():
    factory, db, data_manager = sof()
    done = 0
    for type_id, look in sorted(LOOKS.items()):
        try:
            if register_look(type_id, look, factory, db, data_manager):
                look['ready'] = True
                done += 1
        except Exception:
            log_once('look %s' % look['key'], 'recolour for %s' % look['key'])
    if done == 0 and LOOKS:
        raise RuntimeError('no trace ore look could be registered yet')
    log('rock looks registered for %d trace ores' % done)


# CCP's newer rock models (quadenvironmentv5) carry the crystals' detail colours on the hull
# itself, such as the green sheen on Bistot's crystals. A trace ore rock draws with its own copy
# of the hull, made the first time a rock asks for it, whose crystal detail takes the trace
# ore's colour. The stone's own detail (area type 0, and 8 on an ice) leans toward the trace
# ore's colour by tint_stone and keeps each colour's brightness against the other, because
# tinting them one flat hue left the stone looking like wax. The crystal area is CCP's area type 7.
CRYSTAL_AREA = 7


def tint_crystal(area, ramp):
    for parameter in area.parameters:
        name = getattr(parameter, 'name', '')
        value = tuple(getattr(parameter, 'value', ()) or ())
        if len(value) < 3 or not name.startswith('Detail'):
            continue
        if name.endswith('AlbedoColor') or name.endswith('FresnelColor'):
            parameter.value = tuple(crystal_hue(ramp, max(value[:3]))) + tuple(value[3:])


def tint_stone(area, look):
    # The stone's detail colours lean toward the icon's body colour, as the note on STONE_MIX says.
    ramp, shade = look['ramp'], look.get('shade', 1.0)
    if look.get('ice'):
        hue = stone_hue(ramp, ICE_SATURATION)
        albedo, fresnel = (ICE_MIX, shade, False), (ICE_MIX, look.get('shine', 1.0), False)
    else:
        vivid = look.get('vivid')
        hue = stone_hue(ramp, VIVID_SATURATION if vivid else STONE_SATURATION)
        albedo = (VIVID_MIX if vivid else STONE_MIX, stone_strength(ramp, shade), True)
        fresnel = (STONE_FRESNEL_MIX, rim(ramp) * shade, False)
    for parameter in area.parameters:
        name = getattr(parameter, 'name', '')
        value = tuple(getattr(parameter, 'value', ()) or ())
        if len(value) < 3 or not name.startswith('Detail') or luminance(value[:3]) <= 0:
            continue
        if name.endswith('AlbedoColor'):
            mix, strength, cap = albedo
        elif name.endswith('FresnelColor'):
            mix, strength, cap = fresnel
        else:
            continue
        parameter.value = stone_colour(value, hue, mix, strength, cap)


def tint_hull(hull, look):
    stone = (STONE_AREA, ICE_AREA) if look.get('ice') else (STONE_AREA,)
    for area in hull.opaqueAreas:
        area_type = getattr(area, 'areaType', None)
        if area_type == CRYSTAL_AREA or 'crystal' in (getattr(area, 'name', '') or ''):
            tint_crystal(area, look['accent'])
        elif area_type in stone:
            tint_stone(area, look)


def hull_for(look, hull_name):
    hulls = look.setdefault('hulls', {})
    if hull_name in hulls:
        return hulls[hull_name]
    name = '%s%s__%s' % (HULL_PREFIX, look['key'], hull_name)
    factory, db, data_manager = sof()
    if not data_manager.HasHullData(name):
        source = None
        for hull in db.hull:
            if hull.name == hull_name:
                source = hull
                break
        if source is None:
            hulls[hull_name] = hull_name
            return hull_name
        clone = source.CloneTo()
        clone.name = name
        tint_hull(clone, look)
        db.hull.append(clone)
        data_manager.UpdateHull(name, clone)
    hulls[hull_name] = name
    return name


# ------------------------------------------------------------------ asteroids

def type_of(space_object):
    try:
        return int(space_object.typeData.get('typeID') or 0)
    except Exception:
        return 0


def patch_asteroid():
    from eve.client.script.environment.spaceObject import asteroid as asteroid_module
    klass = asteroid_module.Asteroid
    graphic_original = original_of(klass.__dict__['_GetGraphicID'])

    def _GetGraphicID(self):
        # CCP's own choice made for the ore the look is drawn from: a model from the size class
        # the rock's radius falls in where the ore has size classes, else one of its models.
        look = LOOKS.get(type_of(self))
        if look is not None:
            try:
                look_of = look['lookOf']
                attribute = asteroid_module.GetAttributeForCategory(look_of)
                if attribute and hasattr(self, attribute):
                    sized = asteroid_module.GetCategoryGraphicIDsBasedOnAttribute(getattr(self, attribute), look_of)
                    if sized:
                        return sized[self.id % len(sized)]
                graphics = asteroid_module.GetGraphicIdsFromTypeID(look_of)
                if graphics:
                    return graphics[self.id % len(graphics)]
            except Exception:
                log_once('graphic', 'trace ore rock model')
        return graphic_original(self)

    _GetGraphicID.evejs_original = graphic_original
    klass._GetGraphicID = _GetGraphicID

    current = klass.__dict__.get('GetDNA')
    if current is not None:
        dna_original = original_of(current)
    else:
        dna_original = None
        for base in klass.__mro__[1:]:
            if 'GetDNA' in base.__dict__:
                dna_original = base.__dict__['GetDNA']
                break
    if dna_original is None:
        raise RuntimeError('no GetDNA on the asteroid class')

    def GetDNA(self):
        dna = dna_original(self)
        look = LOOKS.get(type_of(self))
        if look is None or not look.get('ready') or not dna:
            return dna
        try:
            parts = dna.split(':')
            if len(parts) > 1:
                parts[1] = faction_name(look)
                try:
                    parts[0] = hull_for(look, parts[0])
                except Exception:
                    log_once('hull', 'trace ore rock hull')
                return ':'.join(parts)
        except Exception:
            log_once('dna', 'trace ore rock colours')
        return dna

    GetDNA.evejs_original = dna_original
    klass.GetDNA = GetDNA


# ------------------------------------------------------------------ overview

def with_trace_group(groups):
    if not GROUP or groups is None:
        return groups
    try:
        if not any(group in ORE_GROUPS for group in groups):
            return groups
        missing = [group for group in (GROUP,) + MOON_ORE_GROUPS if group not in groups]
        if not missing:
            return groups
        if isinstance(groups, (set, frozenset)):
            return type(groups)(set(groups) | set(missing))
        if isinstance(groups, tuple):
            return groups + tuple(missing)
        return list(groups) + missing
    except Exception:
        log_once('groups', 'overview groups')
        return groups


def patch_overview():
    from eve.client.script.parklife.overview import presetservice
    klass = presetservice.OverviewPresetSvc
    for name in ('GetValidGroups', 'GetPresetGroupsFromKey'):
        original = original_of(klass.__dict__[name])

        def make(original):
            def wrapper(self, *args, **kwargs):
                return with_trace_group(original(self, *args, **kwargs))
            wrapper.evejs_original = original
            return wrapper

        setattr(klass, name, make(original))


PATCHES = (('rock looks', register_looks), ('asteroid models', patch_asteroid), ('overview groups', patch_overview))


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
                log('installed for %d trace ores' % len(LOOKS))
                break
            blue.pyos.synchro.SleepWallclock(2000)

    import uthread
    uthread.new(attempt)


try:
    install()
except Exception:
    log_once('install', 'install')
