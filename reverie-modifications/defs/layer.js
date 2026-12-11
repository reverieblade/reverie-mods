"use strict";

// Reverie's Field Modifications type layer (reverie-core/client/compose.js): the modification
// schematics, for the client patch and the server alike, built from server/catalogue.json.
//
//   group         Modification Schematics (990060), a copy of Datacores
//   marketGroups  "Modification Schematics" under Blueprints & Reactions (990140), with a group
//                 per kind of module (990141 + kind index)
//   types         one schematic per family and tier, copied from a datacore
//                 (988000 + family index * 10 + tier)
//   icons         a gold schematic per kind of module over icon IDs nothing uses (see KINDS)
//   messages      names and descriptions in 9_713_000-9_713_999
//   clientData    what client/scripts/modifications.py needs: the families, their module
//                 groups and schematics, the tier ceilings
//
// Message IDs (checked unused in the client 2026-11-27):
//   9_713_000            the group
//   9_713_010 + 2k       market groups, k = 0 for the folder, 1 + kind index for the rest
//   9_713_100 + 2n       schematics, n = typeID - 988_000 (name, then description)

const path = require("path");

const catalogue = require(path.join(__dirname, "..", "server", "lib", "catalogue"));
const engine = require(path.join(__dirname, "..", "server", "lib", "engine"));

const MOD_ID = "reverie-modifications";
const GROUP_ID = 990_060;
const TEMPLATE_GROUP_ID = 333; // Datacores
const TEMPLATE_TYPE_ID = 20_114; // Datacore - Propulsion Subsystems Engineering
const MARKET_FOLDER_ID = 990_140;
const MARKET_PARENT_ID = 2; // Blueprints & Reactions
const MARKET_TEMPLATE_ID = 1_849; // Reaction Formulas
const MESSAGE = Object.freeze({ group: 9_713_000, marketGroup: 9_713_010, type: 9_713_100 });
const BASE_PRICE = Object.freeze([0, 60_000, 300_000, 1_500_000, 7_500_000, 35_000_000]);

// Dogma attributes that name a required skill and its level, in the order the client reads them.
// A schematic's skills come from the catalogue's `requiredSkills` (catalogue.js requiredSkills):
// Jury Rigging at every tier, then the family's upgrade, science and Sleeper skills from tier III
// up (the user, 2026-11-30). The template datacore's own requirement is always taken out.
const SKILL_ATTRIBUTES = Object.freeze([[182, 277], [183, 278], [184, 279], [1285, 1286], [1289, 1287], [1290, 1288]]);

// The template's dogma record for one schematic, with the schematic's required skills in place
// of the template's.
function schematicDogma(templateDogma, schematic) {
  if (!templateDogma) return null;
  const attributes = { ...(templateDogma.attributes || {}) };
  for (const pair of SKILL_ATTRIBUTES) for (const id of pair) delete attributes[String(id)];
  (schematic.skills || []).slice(0, SKILL_ATTRIBUTES.length).forEach((skill, index) => {
    const [skillAttribute, levelAttribute] = SKILL_ATTRIBUTES[index];
    attributes[String(skillAttribute)] = skill.typeID;
    attributes[String(levelAttribute)] = skill.level;
  });
  return { ...templateDogma, typeID: schematic.typeID, typeName: schematic.name, attributeCount: Object.keys(attributes).length, attributes };
}

function skillMap(schematic) {
  return Object.fromEntries((schematic.skills || []).slice(0, SKILL_ATTRIBUTES.length).map((skill) => [String(skill.typeID), skill.level]));
}

// Kinds of module, in a fixed order: the order gives each its market group, so a new kind goes
// at the end. Each icon ID repaints one icon sheet, so both must be used by nothing else: no type,
// group, category or market group may name the icon ID, no other icon ID may point at the same
// sheet, and the client code may not name the sheet (checked 2026-11-27 against the SDE, the
// live client's iconIDs and evetypes, code.ccp, the server data and every mod). Slice 1 used
// 10081-10091, whose sheets are shared with the planetary raw materials' icons 10012-10022.
const KINDS = Object.freeze([
  { key: "turret", market: "Turret Schematics", about: "turrets", icon: 3_003, sheet: "57_64_6" },
  { key: "weapon", market: "Weapon Schematics", about: "turrets, missile launchers and smart bombs", icon: 3_004, sheet: "57_64_7" },
  { key: "propulsion", market: "Propulsion Schematics", about: "afterburners and microwarpdrives", icon: 3_005, sheet: "57_64_8" },
  { key: "shield", market: "Shield Schematics", about: "shield boosters", icon: 3_008, sheet: "57_64_11" },
  { key: "repair", market: "Repair Schematics", about: "shield boosters, armor repairers and remote repair modules", icon: 3_009, sheet: "57_64_12" },
  { key: "armor", market: "Armor Schematics", about: "armor repairers", icon: 3_011, sheet: "57_64_14" },
  { key: "capacitor", market: "Capacitor Schematics", about: "capacitor boosters and any module that draws from the capacitor", icon: 2_533, sheet: "45_64_14" },
  { key: "tackle", market: "Propulsion Jamming Schematics", about: "stasis webifiers, warp scramblers and other projected modules", icon: 2_534, sheet: "45_64_15" },
  { key: "drain", market: "Energy Destabilization Schematics", about: "energy neutralizers and energy nosferatu", icon: 2_535, sheet: "45_64_16" },
  { key: "mining", market: "Mining Schematics", about: "mining lasers, strip miners and gas harvesters", icon: 2_671, sheet: "49_64_1" },
  { key: "fitting", market: "Engineering Schematics", about: "the CPU and powergrid needs of most modules and the strength of passive modules", icon: 2_672, sheet: "49_64_2" },
  { key: "hardener", market: "Hardener Schematics", about: "shield hardeners, armor hardeners, resistance amplifiers, damage controls and reactive armor hardeners", icon: 2_673, sheet: "49_64_3" },
  { key: "sensor", market: "Sensor Schematics", about: "sensor boosters", icon: 3_267, sheet: "70_64_1" },
  { key: "guidance", market: "Weapon Guidance Schematics", about: "tracking computers, tracking enhancers and missile guidance modules", icon: 3_268, sheet: "70_64_2" },
  { key: "ewar", market: "Electronic Warfare Schematics", about: "ECM, sensor dampeners, weapon disruptors and target painters", icon: 3_339, sheet: "74_64_1" },
  { key: "damage", market: "Damage Upgrade Schematics", about: "gyrostabilizers, heat sinks, magnetic field stabilizers, ballistic control systems and drone damage amplifiers", icon: 3_340, sheet: "74_64_2" },
  { key: "salvage", market: "Salvage Schematics", about: "salvagers, tractor beams, hull cutters and hull cutter upgrades", icon: 10_156, sheet: "101_64_2" },
  { key: "remote", market: "Remote Repair Schematics", about: "remote shield boosters and remote armor repairers", icon: 10_157, sheet: "101_64_3" },
]);
const KIND_INDEX = Object.freeze(Object.fromEntries(KINDS.map((kind, index) => [kind.key, index])));

// What each family's schematic does, as its description opens. Written to read like the game's
// own tool descriptions (the mutaplasmids'): what it works on and what it trades away.
const DOES = Object.freeze({
  overbored: "This schematic shows how to bore out a turret's barrels and strengthen its breech so that every shot strikes harder, though the heavier barrels make the turret slower to track its target.",
  rapidFeed: "This schematic shows how to rework the feed mechanism of a turret or missile launcher so that it fires faster, though the stripped-down feed takes longer to reload, and draws more from the capacitor in weapons that use it.",
  longFocus: "This schematic shows how to lengthen and realign a turret's focusing assembly so that it hits at longer range, though the longer assembly makes the turret slower to track its target.",
  gyroMount: "This schematic shows how to set a turret on a lighter, gyro-stabilized mount that follows fast targets more closely, though the lighter mount gives up some of the turret's optimal range.",
  overburn: "This schematic shows how to open up the injectors of an afterburner or microwarpdrive so that it pushes the ship faster, though the hotter burn draws more from the capacitor.",
  quietPlume: "This schematic shows how to shroud the exhaust of a microwarpdrive so that the ship's signature blooms less while it runs, though the shroud costs the drive some of its thrust.",
  overchargedEmitter: "This schematic shows how to overcharge the emitter array of a shield booster so that each cycle restores more of the shield, though the booster draws more from the capacitor to do it.",
  rapidCycle: "This schematic shows how to shorten the cycle of a shield booster, armor repairer or remote repair module so that it delivers its repairs more often, though each cycle draws more from the capacitor.",
  denseNanite: "This schematic shows how to run a denser nanite mix through an armor repairer so that each cycle restores more armor, though the thicker feed makes each cycle take longer.",
  efficientCoupling: "This schematic shows how to rewire a module's capacitor coupling so that it draws less energy to run, though the leaner coupling takes a little away from what the module does.",
  wideField: "This schematic shows how to widen the projected field of a stasis webifier, warp scrambler, energy neutralizer, energy nosferatu, electronic warfare module or remote repairer so that it reaches further, though the wider field draws more from the capacitor or takes longer to cycle.",
  deepGrip: "This schematic shows how to tighten the field of a stasis webifier or stasis grappler so that it slows its target more, though the tighter field cannot reach as far.",
  heavyDrain: "This schematic shows how to strengthen the draw of an energy neutralizer or energy nosferatu so that it takes more energy from its target, though the stronger draw shortens its reach.",
  deepCut: "This schematic shows how to drive a mining laser, strip miner or gas harvester harder so that it pulls more from the field each cycle, though the rougher cut leaves more residue behind.",
  cleanCut: "This schematic shows how to tune a mining laser or strip miner for a cleaner cut that leaves less residue, though the gentler beam pulls a little less ore each cycle.",
  leanHousing: "This schematic shows how to strip unneeded housing and circuitry from a module so that it needs less CPU and powergrid to fit, though the stripped module does its work a little less well.",
  tunedLattice: "This schematic shows how to retune the field lattice of a shield hardener, armor hardener or resistance amplifier so that it turns aside more of the damage it is built to resist, though the finer lattice needs more CPU, and more energy from the capacitor in hardeners that use it.",
  coldLattice: "This schematic shows how to run the lattice of a shield or armor hardener cooler so that it draws far less from the capacitor, though the colder lattice gives up a little of its resistance.",
  quickCharge: "This schematic shows how to rework the injection valves of a capacitor booster so that it cycles its charges faster, though the tighter valves make it slower to reload.",
  longSight: "This schematic shows how to recalibrate a sensor booster so that it carries the ship's targeting range further, though the wider sweep slows the speed at which the ship locks its targets.",
  quickLock: "This schematic shows how to recalibrate a sensor booster so that the ship locks its targets faster, though the narrower sweep shortens its targeting range.",
  fineTracking: "This schematic shows how to refine the prediction routines of a tracking computer or tracking enhancer so that the ship's turrets follow fast targets more closely, though the finer routines give up some of the range they would otherwise add.",
  farReach: "This schematic shows how to bias the routines of a tracking computer or tracking enhancer toward range so that the ship's turrets reach further, though the turrets become slower to follow a fast target.",
  smartFuse: "This schematic shows how to rework the fuse logic of a missile guidance computer or enhancer so that the ship's missiles burst faster and tighter on their target, though the heavier logic costs the missiles some of their speed and flight time.",
  longBurn: "This schematic shows how to rework the guidance of a missile guidance computer or enhancer so that the ship's missiles fly faster and further, though the longer burn loosens the explosion they make when they arrive.",
  strongSignal: "This schematic shows how to drive an ECM module, sensor dampener or weapon disruptor harder so that its hold on the target is stronger, though the stronger signal draws more from the capacitor.",
  brightPaint: "This schematic shows how to focus the beam of a target painter so that its target shows up larger still to the ship's weapons, though the brighter beam draws more from the capacitor.",
  hardCharge: "This schematic shows how to rework the coils of a gyrostabilizer, heat sink, magnetic field stabilizer, ballistic control system or drone damage amplifier so that the weapons it serves strike harder, though the heavier coils need more CPU.",
  lightBreech: "This schematic shows how to lighten the loading assists of a gyrostabilizer, heat sink, magnetic field stabilizer, ballistic control system or entropic radiation sink so that the weapons it serves fire faster, though each shot lands a little softer.",
  keenEdge: "This schematic shows how to sharpen the cutting arrays of a salvager so that it breaks into wrecks more easily, though the finer cut makes each cycle take longer.",
  longArm: "This schematic shows how to lengthen the projector of a salvager, tractor beam or hull cutter so that it reaches wrecks further away, though the longer projector draws more from the capacitor.",
  broadBeam: "This schematic shows how to widen the beam of a hull cutter so that it cuts more of a wreck's hull away each cycle, though the broader beam burns off some of the metal that a narrower one would have kept.",
  fineSeam: "This schematic shows how to narrow the beam of a hull cutter so that it follows the seams of a wreck's hull and keeps more of the metal it cuts free, though the narrower beam cuts less of the hull away each cycle.",
  lightTouch: "This schematic shows how to soften the first pass of a hull cutter so that more of a wreck's salvageable parts survive the cut, though the gentler pass makes each cycle take longer.",
  drivenRelay: "This schematic shows how to drive the power relays of a hull cutter upgrade harder so that the ship's hull cutters cut more of a wreck's hull away each cycle, though the harder-driven relays make the cutters use up more CPU.",
  quickRelay: "This schematic shows how to retime the control relays of a hull cutter upgrade so that the ship's hull cutters cycle faster, though the quicker timing gives up some of the hull they would otherwise cut away each cycle.",
  strongFlow: "This schematic shows how to widen the transfer channel of a remote shield booster or remote armor repairer so that each cycle restores more to the ship it supports, though the wider channel draws more from the capacitor.",
  fineCalibration: "This schematic shows how to recalibrate a passive module such as a shield extender, armor plate, capacitor battery or inertial stabilizer so that it adds more to the ship that carries it, though the finer calibration needs more CPU and powergrid and makes any drawback the module brings a little larger.",
  hotCore: "This schematic shows how to run the emitter core of a smart bomb hotter so that its burst does more damage to everything caught around the ship, though the hotter core draws more from the capacitor.",
  bracedFrame: "This schematic shows how to brace the internal frame of a damage control or reactive armor hardener so that it turns aside more of the damage that reaches the ship, though the braced frame needs more CPU, and more energy from the capacitor in modules that use it.",
});

// What the tier IV and V schematics of each family add, as "how to ..., so that ...". A lower
// tier's description names it as the next step, and a tier IV or V schematic as its own.
const HIGHER = Object.freeze({
  overbored: "steady the breech against the heavier charge, so that the turret's shots hold together further into falloff",
  rapidFeed: "seat each round more firmly in the faster feed, so that a turret's shots strike harder as well",
  longFocus: "reroute the power of the longer assembly, so that an energy turret draws less from the capacitor",
  gyroMount: "balance the recoil of the lighter mount, so that the turret fires faster as well",
  overburn: "trim the plume of the hotter burn, so that a microwarpdrive blooms the ship's signature less",
  quietPlume: "recover heat from the shroud, so that the drive draws less from the capacitor",
  overchargedEmitter: "shorten the emitter's charging cycle, so that the booster repairs more often as well",
  rapidCycle: "lose less to the quicker cycle, so that each cycle restores more as well",
  denseNanite: "meter the denser feed, so that each cycle draws less from the capacitor",
  efficientCoupling: "simplify the coupling's control circuits, so that the module needs less CPU as well",
  wideField: "soften the edge of the field, so that the module needs less CPU and a projected module loses less of its effect in falloff",
  deepGrip: "tune the draw of the tighter field, so that the webifier takes less from the capacitor",
  heavyDrain: "quicken the cycle of the stronger draw, so that the module takes energy more often",
  deepCut: "recover energy from the harder beam, so that the laser draws less from the capacitor",
  cleanCut: "run the gentler beam on less energy, so that the laser draws less from the capacitor",
  leanHousing: "strip the power regulation down as well, so that an active module draws less from the capacitor",
  tunedLattice: "brace the lattice against heat, so that an active hardener gains far more when it is overloaded",
  coldLattice: "simplify the lattice controller, so that the hardener needs less CPU",
  quickCharge: "strip the booster's injection housing, so that it needs less powergrid to fit",
  longSight: "quiet the booster's emitters, so that it draws less from the capacitor",
  quickLock: "quiet the booster's emitters, so that it draws less from the capacitor",
  fineTracking: "trim the computer's routines, so that it needs less CPU",
  farReach: "trim the computer's routines, so that it needs less CPU",
  smartFuse: "trim the guidance routines, so that the module needs less CPU",
  longBurn: "trim the guidance routines, so that the module needs less CPU",
  strongSignal: "focus the stronger signal, so that the module reaches further as well",
  brightPaint: "focus the brighter beam, so that the painter reaches further as well",
  hardCharge: "tune the coils to the weapons' cycle, so that they fire faster as well",
  lightBreech: "strip the housing of the lighter assists, so that the module needs less CPU",
  keenEdge: "lengthen the cutting arrays, so that the salvager reaches wrecks further away",
  longArm: "quicken the cycle of the longer projector, so that each pull or cut takes less time",
  broadBeam: "recover energy from the broader beam, so that the cutter draws less from the capacitor",
  fineSeam: "steady the narrower beam around a wreck's fittings, so that a cutter that recovers salvage parts at a rate of its own finds more of them",
  lightTouch: "lengthen the gentler beam, so that the cutter reaches wrecks further away",
  drivenRelay: "retime the harder-driven relays, so that the ship's hull cutters cycle faster as well",
  quickRelay: "simplify the retimed relays, so that the upgrade adds less to the CPU that the ship's hull cutters use",
  strongFlow: "focus the transfer beam, so that the module reaches further as well",
  fineCalibration: "balance the finer calibration against the module's drawback, so that the drawback grows smaller instead on a module that needs CPU or powergrid to fit",
  hotCore: "shape the hotter burst, so that it reaches further from the ship",
  bracedFrame: "quicken the response of the braced frame, so that a reactive armor hardener shifts more of its resistance each cycle",
});
const HIGHER_TIER = 4;

const LORE = "Field modification schematics were drawn up by independent salvage engineers who could not afford to replace the equipment they wore out, and who learned instead to rebuild it from whatever they recovered from wrecks. Their notes have passed from crew to crew ever since, and copies now turn up in wrecks and abandoned containers, or in the holds of traders who know what they are worth.";

// A share as a percentage with no trailing zeros: 0.0375 is "3.75".
function percent(share) {
  return String(Math.round(Math.abs(Number(share) || 0) * 100_000) / 1_000);
}

// What one application of a family's schematic of this tier changes, one line per attribute, from
// the same numbers the engine uses (engine.js resolveStats): a stat's step times the tier's
// stepScale for a gain, or its costScale for a cost. The sign is the way the value moves. A stat
// the catalogue marks `main` or `penalty` is a different attribute on each kind of module, so its
// line names it by what it is. Stats that carry the same `label` and the same change (the four
// damage resistances of a hardener) share a line. The user asked on 2026-12-11 for every
// schematic to say exactly what it does, "a very clear +5% tracking speed".
function effectLines(family, tier, cat) {
  const scale = Number((cat.tiers.stepScale || [])[tier - 1]) || 1;
  const costScale = Number((cat.tiers.costScale || [])[tier - 1]) || scale;
  const groupID = (family.groupIDs && family.groupIDs.length ? family.groupIDs : catalogue.handGroups(family, cat.raw || {}))[0];
  const lines = [];
  const active = (family.stats || []).filter((stat) => !(Number(stat.fromTier) > tier));
  // The engine makes a drawback smaller only on a module that pays another cost in the recipe (a
  // CPU or powergrid need), and larger on one that does not, so a tier with both says which.
  const bothWays = active.some((stat) => stat.penalty && stat.shrink) && active.some((stat) => stat.penalty && !stat.shrink);
  for (const stat of active) {
    const size = Math.abs(Number(stat.step) || 0);
    let line = "";
    if (stat.main) {
      line = stat.gain ? `Main attribute stronger by ${percent(size * scale)}%` : `Main attribute weaker by ${percent(size * costScale)}%`;
    } else if (stat.penalty) {
      line = stat.shrink
        ? `Drawback smaller by ${percent(size * scale)}%${bothWays ? " on a module that needs CPU or powergrid to fit" : ""}`
        : `Drawback larger by ${percent(size * costScale)}%${bothWays ? " on a module that needs neither" : ""}`;
    } else {
      const attr = Number(stat.attr) || 0;
      const entry = cat.attributes[String(attr)];
      if (!entry || !entry.name) throw new Error(`family ${family.key} changes attribute ${attr}, which has no name in the catalogue`);
      const step = Number(stat.step) || 0;
      const benefit = step * engine.goodOf(cat, attr, groupID) > 0;
      line = `${step < 0 ? "-" : "+"}${percent(size * (benefit ? scale : costScale))}% ${stat.label || entry.name}`;
    }
    if (!lines.includes(line)) lines.push(line);
  }
  return lines;
}

function description(family, tier, cat) {
  const ceiling = Math.round((Number((cat.tiers.ceilings || [])[tier - 1]) || 0) * 100);
  const higher = tier < catalogue.MAX_TIER ? ", and a higher tier schematic can take it further" : "";
  const extra = HIGHER[family.key]
    ? (tier >= HIGHER_TIER
      ? ` This schematic also shows how to ${HIGHER[family.key]}.`
      : ` The tier IV and V schematics also show how to ${HIGHER[family.key]}.`)
    : "";
  return [
    (DOES[family.key] || `This schematic shows how to modify a module with the ${family.name} method.`) + extra,
    ["Each application of this schematic changes a module by the amounts below.", ...effectLines(family, tier, cat)].join("\n"),
    "Each amount is a percentage of the module's own standard value, or of its bonus where the value is a multiplier, and a module that lacks one of these attributes is not changed in it.",
    LORE,
    "Learning a schematic uses it up. A pilot who has learned it can apply it to any number of modules, and to the same module more than once.",
    `A tier ${catalogue.ROMAN[tier]} schematic can change the attribute it works on by up to ${ceiling}% from the module's standard value${higher}.`,
    "A modified module cannot be sold on the market.",
  ].join("\n\n");
}

function build(ctx) {
  const cat = catalogue.current();
  const template = ctx.itemType(TEMPLATE_TYPE_ID);
  if (!template) throw new Error(`type ${TEMPLATE_TYPE_ID} is not in itemTypes`);
  const templateDogma = ctx.typeDogma(TEMPLATE_TYPE_ID);
  const messages = {};

  messages[String(MESSAGE.group)] = "Modification Schematics";
  const groups = [{
    groupID: GROUP_ID, cloneFrom: TEMPLATE_GROUP_ID, name: "Modification Schematics",
    nameMessageID: MESSAGE.group, categoryID: 17,
  }];

  const marketGroups = [];
  const marketGroup = (marketGroupID, parentGroupID, k, name, text, hasTypes, iconID) => {
    const nameMessageID = MESSAGE.marketGroup + k * 2;
    messages[String(nameMessageID)] = name;
    messages[String(nameMessageID + 1)] = text;
    marketGroups.push({ marketGroupID, cloneFrom: MARKET_TEMPLATE_ID, parentGroupID, nameMessageID, descriptionMessageID: nameMessageID + 1, iconID, hasTypes });
  };
  marketGroup(MARKET_FOLDER_ID, MARKET_PARENT_ID, 0, "Modification Schematics",
    "Schematics that show a pilot how to modify a module with salvage, minerals and spare parts.", false, KINDS[0].icon);
  KINDS.forEach((kind, index) => {
    marketGroup(MARKET_FOLDER_ID + 1 + index, MARKET_FOLDER_ID, 1 + index, kind.market,
      `Schematics for modifying ${kind.about}.`, true, kind.icon);
  });

  const types = [];
  for (const family of cat.families) {
    const kind = KINDS[KIND_INDEX[family.kind]];
    if (!kind) throw new Error(`family ${family.key} has the kind ${family.kind}, which has no icon or market group`);
    for (const schematic of family.schematics) {
      const n = schematic.typeID - cat.firstTypeID;
      const typeNameID = MESSAGE.type + n * 2;
      messages[String(typeNameID)] = schematic.name;
      messages[String(typeNameID + 1)] = description(family, schematic.tier, cat);
      const marketGroupID = MARKET_FOLDER_ID + 1 + KIND_INDEX[family.kind];
      const basePrice = BASE_PRICE[schematic.tier];
      types.push({
        typeID: schematic.typeID,
        cloneFrom: TEMPLATE_TYPE_ID,
        client: {
          typeNameID, descriptionID: typeNameID + 1, iconID: kind.icon, published: true,
          marketGroupID, groupID: GROUP_ID, basePrice,
        },
        row: {
          ...template, typeID: schematic.typeID, name: schematic.name, published: true, marketGroupID,
          iconID: kind.icon, basePrice, groupID: GROUP_ID, groupName: "Modification Schematics",
        },
        dogma: schematicDogma(templateDogma, schematic),
        skills: skillMap(schematic),
      });
    }
  }

  return {
    groups,
    marketGroups,
    types,
    messages,
    icons: KINDS.map((kind) => ({
      iconID: kind.icon, resource: `res:/ui/texture/icons/${kind.sheet}.png`, file: `client/assets/schematic_${kind.key}.png`,
    })),
    clientData: {
      groupID: GROUP_ID,
      firstTypeID: cat.firstTypeID,
      ceilings: cat.tiers.ceilings || [],
      families: cat.families.map((family) => ({
        key: family.key, name: family.name, kind: family.kind, groups: family.groupIDs,
        schematics: family.schematics.map((entry) => entry.typeID),
      })),
      kinds: KINDS.map((kind) => ({ key: kind.key, name: kind.market, iconID: kind.icon })),
    },
  };
}

module.exports = { build, MOD_ID, GROUP_ID, KINDS, MESSAGE, description, effectLines };
