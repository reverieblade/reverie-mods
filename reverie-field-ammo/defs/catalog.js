"use strict";

// Reverie's Field Ammunition: the parts a round is pieced together from, what each part does and
// what it takes (doc/REVERIE_AMMO.md). Pure data and arithmetic, read by the type layer
// (defs/layer.js), the server (server/lib/bench.js) and the tests.
//
// A round is one choice per slot of its weapon's ammunition. Every combination is a type of its
// own, because a loaded charge is only a type to the client, so the layer generates one type for
// each and the workbench chooses among them. No part is better than another: each is a gain and a
// cost against the plain round.
//
//   FAMILIES   projectile, hybrid, crystal (three sizes each) and missile (six kinds)
//   slots      in the order of the round's code, "T-MX-1" being cartridge T, filler MX, charge 1
//   part       { key, name, material, effects, cost, starter }
//                key      the part's segment of the code, stable for good (IDs hang off it)
//                effects  mix { em, thermal, kinetic, explosive } (shares of the damage),
//                         damage, range, tracking, falloff, velocity, flight, radius,
//                         explosionVelocity, volume (multipliers), capacitor (percentage points,
//                         negative is less), shots (a crystal's life)
//                cost     [[typeID, quantity]] for one batch at bulk factor 1; components (one
//                         cubic metre each) are never scaled by the size
//                starter  known to every pilot; the rest are learned from schematics
//
// Type IDs are not worked out from the tables, since adding a part would then move every ID after
// it. defs/ids.json holds one ID per round and per schematic, and tools/assignIds.js only ever
// appends to it.

const MOD_ID = "reverie-field-ammo";

// fuelRounds holds the rounds with a part that burns one of Reverie's Ship Fuel's fuels. They sit
// in a block of their own, just under the others, and exist only where that mod is installed.
const TYPE_RANGE = Object.freeze({ fuelRounds: [976_000, 979_999], rounds: [980_000, 985_799], schematics: [985_800, 985_999] });
const SCHEMATIC_GROUP_ID = 990_061;
const MESSAGE = Object.freeze({ group: 9_720_000, marketGroup: 9_720_010, schematic: 9_720_100, round: 9_721_000, fuelRound: 9_733_000 });
// The schematics' place on the market: a folder under Blueprints & Reactions, beside the
// Modification Schematics of Reverie's Field Modifications, with one group for each kind of
// ammunition. A schematic is sold like any other item, and the mod seeds none (the user,
// 2026-12-11). The designed rounds stay off the market.
const MARKET = Object.freeze({
  folderID: 990_160,
  parentID: 2, // Blueprints & Reactions
  templateID: 1_849, // Reaction Formulas
  folderName: "Ammunition Schematics",
  folderText: "Schematics that show a pilot how to make a part of a round on the Ammunition Workbench.",
  groups: Object.freeze({
    projectile: Object.freeze({ marketGroupID: 990_161, name: "Projectile Ammo", text: "Schematics for the cartridges, fillers and charges of projectile ammunition." }),
    hybrid: Object.freeze({ marketGroupID: 990_162, name: "Hybrid Charges", text: "Schematics for the cores, jackets and sabots of hybrid charges." }),
    crystal: Object.freeze({ marketGroupID: 990_163, name: "Frequency Crystals", text: "Schematics for the lattices, dopants and mounts of frequency crystals." }),
    missile: Object.freeze({ marketGroupID: 990_164, name: "Missiles", text: "Schematics for the warheads, thrusters, casings and seekers of missiles." }),
  }),
});
const SHIP_FUEL = "reverie-ship-fuel";

// Every fabricated round starts this far above the Tech I round it is made from, which is about
// where faction ammunition stands. The parts move it from there.
const BASE_EDGE = 1.1;

const M = Object.freeze({
  tritanium: 34, pyerite: 35, mexallon: 36, isogen: 37, nocxium: 38, zydrine: 39, megacyte: 40, morphite: 11399,
  ferniteCarbide: 16673, titaniumCarbide: 16671, tungstenCarbide: 16672, crystallineCarbonide: 16670,
  fullerides: 16679, sylramicFibers: 16678, phenolicComposites: 16680, ferrogel: 16683,
  rocketFuel: 9830, hydrogenIsotopes: 17889, fulleriteC50: 30370,
  photonicMetamaterials: 33359, terahertzMetamaterials: 33360, nonlinearMetamaterials: 33362,
  emPulseGenerator: 11694, plasmaPulseGenerator: 11695, gravitonPulseGenerator: 11693, nuclearPulseGenerator: 11692,
  plasmaThruster: 11530, fusionThruster: 11532, ionThruster: 11531, magpulseThruster: 11533,
  radarSensorCluster: 11537, ladarSensorCluster: 11536, gravimetricSensorCluster: 11534, magnetometricSensorCluster: 11535,
  // Reverie's Ship Fuel's grades three to five (its defs/catalog.js, checked by the tests).
  condensateFuel: 986_004, distillateFuel: 986_005, plasmaFuel: 986_006,
});

// How long one batch takes. The Munitions Field Assembler builds a run of a hundred standard
// small rounds, or one crystal, in 45 seconds (a 300 second blueprint at the assemblers' 0.15
// build time), and a batch here is of that order, so a design costs its materials, never a wait.
const BATCH_SECONDS = 45;

// CCP's Construction Components, one cubic metre each. One of them makes its part for a whole
// batch, whatever the size of the round.
const COMPONENTS = new Set([
  M.emPulseGenerator, M.plasmaPulseGenerator, M.gravitonPulseGenerator, M.nuclearPulseGenerator,
  M.plasmaThruster, M.fusionThruster, M.ionThruster, M.magpulseThruster,
  M.radarSensorCluster, M.ladarSensorCluster, M.gravimetricSensorCluster, M.magnetometricSensorCluster,
]);

const mix = (em, thermal, kinetic, explosive) => ({ em, thermal, kinetic, explosive });
// CCP's own ladder for turret charges: range against damage.
const LADDER = Object.freeze([
  { range: 0.5, damage: 1 }, { range: 0.75, damage: 0.83 }, { range: 1, damage: 0.67 }, { range: 1.6, damage: 0.42 },
]);

const part = (key, name, material, effects, cost, starter = false, needs = null) => Object.freeze({ key, name, material, effects: Object.freeze(effects), cost, starter, needs });
// A part that burns one of Ship Fuel's fuels in place of the standard propellant. It is the one
// kind of part that is simply better than the stock one, and it exists only with that mod.
const fuelPart = (key, name, material, effects, cost) => part(key, name, material, effects, cost, false, SHIP_FUEL);

// ------------------------------------------------------------------ projectile: a cartridge

const PROJECTILE = {
  key: "projectile",
  label: "Projectile",
  noun: "projectile round",
  groupID: 83,
  batch: 100,
  timeSeconds: BATCH_SECONDS,
  sizes: [
    { key: "S", name: "Small", chargeSize: 1, bulk: 1 },
    { key: "M", name: "Medium", chargeSize: 2, bulk: 2.5 },
    { key: "L", name: "Large", chargeSize: 3, bulk: 5 },
  ],
  slots: [
    {
      key: "cartridge", name: "Cartridge",
      parts: [
        part("T", "Tritanium Cartridge", "Tritanium", {}, [[M.tritanium, 40]], true),
        part("F", "Fernite Cartridge", "Fernite Carbide", { tracking: 1.2, falloff: 0.85 }, [[M.ferniteCarbide, 30]]),
        part("M", "Mexallon Cartridge", "Mexallon", { falloff: 1.25, tracking: 0.85 }, [[M.tritanium, 30], [M.mexallon, 12]]),
        part("R", "Morphite Cartridge", "Morphite", { damage: 1.12, tracking: 0.85, falloff: 0.85 }, [[M.tritanium, 40], [M.morphite, 1]]),
      ],
    },
    {
      key: "filler", name: "Filler",
      parts: [
        part("MX", "Mexallon Filler", "Mexallon", { mix: mix(0, 0, 0.8, 0.2) }, [[M.mexallon, 10]], true),
        part("IS", "Isogen Filler", "Isogen", { mix: mix(0.8, 0, 0.2, 0) }, [[M.isogen, 6]], true),
        part("NX", "Nocxium Filler", "Nocxium", { mix: mix(0, 0.8, 0.2, 0) }, [[M.nocxium, 3]]),
        part("MG", "Megacyte Filler", "Megacyte", { mix: mix(0, 0, 0.15, 0.85) }, [[M.megacyte, 1]]),
        part("HY", "Hydrogen Filler", "Hydrogen Isotopes", { mix: mix(0, 0.5, 0, 0.5) }, [[M.hydrogenIsotopes, 20]]),
      ],
    },
    {
      key: "charge", name: "Charge",
      parts: [
        part("1", "Pyerite Charge", "Pyerite", { ...LADDER[0] }, [[M.pyerite, 20]], true),
        part("2", "Nocxium Charge", "Nocxium", { ...LADDER[1] }, [[M.nocxium, 2]]),
        part("3", "Rocket Fuel Charge", "Rocket Fuel", { ...LADDER[2] }, [[M.rocketFuel, 1]]),
        part("4", "Fullerite Charge", "Fullerite-C50", { ...LADDER[3] }, [[M.fulleriteC50, 1]]),
        // The upper three rungs of the ladder again, each keeping more of the damage.
        fuelPart("5", "Condensate Charge", "Volatile Condensate Fuel", { range: 0.75, damage: 0.9 }, [[M.condensateFuel, 2]]),
        fuelPart("6", "Distillate Charge", "Refined Distillate Fuel", { range: 1, damage: 0.8 }, [[M.distillateFuel, 2]]),
        fuelPart("7", "Plasma Fuel Charge", "Fullerene Plasma Fuel", { range: 1.6, damage: 0.55 }, [[M.plasmaFuel, 1]]),
      ],
    },
  ],
};

// ------------------------------------------------------------------ hybrid: a railgun slug

const HYBRID = {
  key: "hybrid",
  label: "Hybrid Charge",
  noun: "hybrid charge",
  groupID: 85,
  batch: 100,
  timeSeconds: BATCH_SECONDS,
  sizes: [
    { key: "S", name: "Small", chargeSize: 1, bulk: 1 },
    { key: "M", name: "Medium", chargeSize: 2, bulk: 2.5 },
    { key: "L", name: "Large", chargeSize: 3, bulk: 5 },
  ],
  slots: [
    {
      key: "core", name: "Core",
      parts: [
        part("MX", "Mexallon Core", "Mexallon", { mix: mix(0, 0.3, 0.7, 0) }, [[M.mexallon, 10]], true),
        part("NX", "Nocxium Core", "Nocxium", { mix: mix(0, 0.7, 0.3, 0) }, [[M.nocxium, 3]]),
        part("MG", "Megacyte Core", "Megacyte", { mix: mix(0, 0, 0.5, 0.5) }, [[M.megacyte, 1]]),
        part("TC", "Carbide Core", "Titanium Carbide", { mix: mix(0, 0, 1, 0) }, [[M.titaniumCarbide, 30]]),
      ],
    },
    {
      key: "jacket", name: "Jacket",
      parts: [
        part("P", "Pyerite Jacket", "Pyerite", {}, [[M.pyerite, 20]], true),
        part("F", "Fulleride Jacket", "Fullerides", { capacitor: -40, damage: 0.92 }, [[M.fullerides, 4]]),
        part("C", "Carbonide Jacket", "Crystalline Carbonide", { tracking: 1.2, capacitor: 25 }, [[M.crystallineCarbonide, 30]]),
        part("G", "Ferrogel Jacket", "Ferrogel", { damage: 1.1, capacitor: 40 }, [[M.ferrogel, 1]]),
      ],
    },
    {
      key: "sabot", name: "Sabot",
      parts: [
        part("1", "Tritanium Sabot", "Tritanium", { ...LADDER[0] }, [[M.tritanium, 40]], true),
        part("2", "Mexallon Sabot", "Mexallon", { ...LADDER[1] }, [[M.mexallon, 12]]),
        part("3", "Sylramic Sabot", "Sylramic Fibers", { ...LADDER[2] }, [[M.sylramicFibers, 6]]),
        part("4", "Phenolic Sabot", "Phenolic Composites", { ...LADDER[3] }, [[M.phenolicComposites, 2]]),
      ],
    },
  ],
};

// ------------------------------------------------------------------ frequency crystal

const CRYSTAL = {
  key: "crystal",
  label: "Crystal",
  noun: "frequency crystal",
  groupID: 86,
  batch: 1,
  timeSeconds: BATCH_SECONDS,
  sizes: [
    { key: "S", name: "Small", chargeSize: 1, bulk: 1 },
    { key: "M", name: "Medium", chargeSize: 2, bulk: 2 },
    { key: "L", name: "Large", chargeSize: 3, bulk: 4 },
  ],
  slots: [
    {
      key: "lattice", name: "Lattice",
      parts: [
        part("IS", "Isogen Lattice", "Isogen", { mix: mix(0.85, 0.15, 0, 0) }, [[M.isogen, 60]], true),
        part("ZY", "Zydrine Lattice", "Zydrine", { mix: mix(0.15, 0.85, 0, 0) }, [[M.zydrine, 8]]),
        part("MG", "Megacyte Lattice", "Megacyte", { mix: mix(0.5, 0.5, 0, 0), damage: 1.1, capacitor: 20 }, [[M.megacyte, 3]]),
        part("PH", "Photonic Lattice", "Photonic Metamaterials", { mix: mix(0.6, 0.4, 0, 0), tracking: 1.15, damage: 0.9 }, [[M.photonicMetamaterials, 2]]),
      ],
    },
    {
      key: "dopant", name: "Dopant",
      parts: [
        part("1", "Nocxium Dopant", "Nocxium", { ...LADDER[0] }, [[M.nocxium, 6]], true),
        part("2", "Morphite Dopant", "Morphite", { ...LADDER[1] }, [[M.morphite, 1]]),
        part("3", "Terahertz Dopant", "Terahertz Metamaterials", { ...LADDER[2] }, [[M.terahertzMetamaterials, 1]]),
        part("4", "Nonlinear Dopant", "Nonlinear Metamaterials", { ...LADDER[3] }, [[M.nonlinearMetamaterials, 1]]),
      ],
    },
    {
      key: "mount", name: "Mount",
      parts: [
        part("T", "Tritanium Mount", "Tritanium", { shots: 400 }, [[M.tritanium, 200]], true),
        part("W", "Tungsten Mount", "Tungsten Carbide", { shots: 1000, capacitor: 15 }, [[M.tungstenCarbide, 150]]),
        part("F", "Fulleride Mount", "Fullerides", { shots: 200, capacitor: -35 }, [[M.fullerides, 10]]),
        part("M", "Morphite Mount", "Morphite", { shots: 150, damage: 1.12 }, [[M.tritanium, 200], [M.morphite, 2]]),
      ],
    },
  ],
};

// ------------------------------------------------------------------ missile: a small spacecraft

// The stock thruster and seeker are the ones the Tech I missile already has, so they take nothing.
const MISSILE = {
  key: "missile",
  label: "Missile",
  noun: "missile",
  missile: true,
  timeSeconds: BATCH_SECONDS,
  sizes: [
    { key: "rocket", name: "Rocket", noun: "rocket", groupID: 387, batch: 100, bulk: 1 },
    { key: "light", name: "Light Missile", noun: "light missile", groupID: 384, batch: 50, bulk: 1.5 },
    { key: "ham", name: "Heavy Assault Missile", noun: "heavy assault missile", groupID: 772, batch: 50, bulk: 2 },
    { key: "heavy", name: "Heavy Missile", noun: "heavy missile", groupID: 385, batch: 25, bulk: 2 },
    { key: "cruise", name: "Cruise Missile", noun: "cruise missile", groupID: 386, batch: 10, bulk: 2 },
    { key: "torpedo", name: "Torpedo", noun: "torpedo", groupID: 89, batch: 10, bulk: 2.5 },
  ],
  slots: [
    {
      key: "warhead", name: "Warhead",
      parts: [
        part("MX", "Mexallon Warhead", "Mexallon", { mix: mix(0, 0, 1, 0) }, [[M.mexallon, 30]], true),
        part("IS", "Isogen Warhead", "Isogen", { mix: mix(1, 0, 0, 0) }, [[M.isogen, 12]], true),
        part("NX", "Nocxium Warhead", "Nocxium", { mix: mix(0, 1, 0, 0) }, [[M.nocxium, 4]]),
        part("MG", "Megacyte Warhead", "Megacyte", { mix: mix(0, 0, 0, 1) }, [[M.megacyte, 1]]),
        part("EP", "EM Pulse Warhead", "EM Pulse Generator", { mix: mix(1, 0, 0, 0), damage: 1.15, radius: 1.3 }, [[M.emPulseGenerator, 1]]),
        part("PP", "Plasma Pulse Warhead", "Plasma Pulse Generator", { mix: mix(0, 1, 0, 0), damage: 1.15, radius: 1.3 }, [[M.plasmaPulseGenerator, 1]]),
        part("GP", "Graviton Pulse Warhead", "Graviton Pulse Generator", { mix: mix(0, 0, 1, 0), damage: 1.15, radius: 1.3 }, [[M.gravitonPulseGenerator, 1]]),
        part("NP", "Nuclear Pulse Warhead", "Nuclear Pulse Generator", { mix: mix(0, 0, 0, 1), damage: 1.15, radius: 1.3 }, [[M.nuclearPulseGenerator, 1]]),
      ],
    },
    {
      key: "thruster", name: "Thruster",
      parts: [
        part("0", "Stock Thruster", null, {}, [], true),
        part("1", "Plasma Thruster", "Plasma Thruster", { velocity: 1.4, flight: 0.7 }, [[M.plasmaThruster, 1]]),
        part("2", "Fusion Thruster", "Fusion Thruster", { flight: 1.5, velocity: 0.85 }, [[M.fusionThruster, 1]]),
        part("3", "Ion Thruster", "Ion Thruster", { velocity: 1.2, flight: 1.1, volume: 1.5 }, [[M.ionThruster, 1]]),
        part("4", "Magpulse Thruster", "Magpulse Thruster", { volume: 0.7, flight: 0.85 }, [[M.magpulseThruster, 1]]),
        // The stock motor on a better fuel: faster and longer burning, with nothing given up.
        fuelPart("5", "Condensate Thruster", "Volatile Condensate Fuel", { velocity: 1.1, flight: 1.1 }, [[M.condensateFuel, 4]]),
        fuelPart("6", "Distillate Thruster", "Refined Distillate Fuel", { velocity: 1.2, flight: 1.15 }, [[M.distillateFuel, 3]]),
        fuelPart("7", "Fullerene Thruster", "Fullerene Plasma Fuel", { velocity: 1.3, flight: 1.25 }, [[M.plasmaFuel, 2]]),
      ],
    },
    {
      key: "casing", name: "Casing",
      parts: [
        part("T", "Tritanium Casing", "Tritanium", { damage: 1.1, radius: 1.2 }, [[M.tritanium, 60]], true),
        part("M", "Mexallon Casing", "Mexallon", { radius: 0.8, damage: 0.9 }, [[M.tritanium, 40], [M.mexallon, 15]], true),
        part("S", "Sylramic Casing", "Sylramic Fibers", { volume: 0.7, damage: 0.9 }, [[M.sylramicFibers, 8]]),
        part("P", "Phenolic Casing", "Phenolic Composites", { damage: 1.2, volume: 1.6, velocity: 0.9 }, [[M.phenolicComposites, 3]]),
      ],
    },
    {
      key: "seeker", name: "Seeker",
      parts: [
        part("0", "Stock Seeker", null, {}, [], true),
        part("R", "Radar Seeker", "Radar Sensor Cluster", { explosionVelocity: 1.25, flight: 0.9 }, [[M.radarSensorCluster, 1]]),
        part("L", "Ladar Seeker", "Ladar Sensor Cluster", { radius: 0.85, velocity: 0.9 }, [[M.ladarSensorCluster, 1]]),
        part("G", "Gravimetric Seeker", "Gravimetric Sensor Cluster", { flight: 1.15, velocity: 1.1, radius: 1.15 }, [[M.gravimetricSensorCluster, 1]]),
        part("N", "Magnetometric Seeker", "Magnetometric Sensor Cluster", { damage: 1.15, explosionVelocity: 0.75 }, [[M.magnetometricSensorCluster, 1]]),
      ],
    },
  ],
};

const FAMILIES = Object.freeze([PROJECTILE, HYBRID, CRYSTAL, MISSILE]);

// ------------------------------------------------------------------ lookups

const familyOf = (key) => FAMILIES.find((family) => family.key === key) || null;
const sizeOf = (family, key) => (family ? family.sizes.find((size) => size.key === key) || null : null);
const groupOf = (family, size) => Number(size.groupID || family.groupID);
const batchOf = (family, size) => Number(size.batch || family.batch);

// The parts for a list of keys, one per slot in slot order, or null when any key is unknown.
function partsOf(family, keys) {
  if (!family || !Array.isArray(keys) || keys.length !== family.slots.length) return null;
  const parts = family.slots.map((slot, index) => slot.parts.find((entry) => entry.key === String(keys[index])) || null);
  return parts.every(Boolean) ? parts : null;
}

const codeOf = (parts) => parts.map((entry) => entry.key).join("-");
// The key a round's type ID hangs off in defs/ids.json.
const roundKey = (family, size, parts) => `${family.key}:${size.key}:${codeOf(parts)}`;
const schematicKey = (family, slot, entry) => `${family.key}.${slot.key}.${entry.key}`;
// The mod a round's parts need beside this one, or null.
const needsOf = (parts) => (parts.find((entry) => entry.needs) || {}).needs || null;
const inRange = (typeID, [first, last]) => Number(typeID) >= first && Number(typeID) <= last;
const isRound = (typeID) => inRange(typeID, TYPE_RANGE.rounds) || inRange(typeID, TYPE_RANGE.fuelRounds);
// A round's name message; its description is the next one.
const roundNameID = (typeID) => (inRange(typeID, TYPE_RANGE.fuelRounds)
  ? MESSAGE.fuelRound + (Number(typeID) - TYPE_RANGE.fuelRounds[0]) * 2
  : MESSAGE.round + (Number(typeID) - TYPE_RANGE.rounds[0]) * 2);

// "Projectile T-MX-1 S", "Light Missile NX-1-M-R".
function roundName(family, size, parts) {
  return family.missile ? `${size.name} ${codeOf(parts)}` : `${family.label} ${codeOf(parts)} ${size.key}`;
}

// Every combination of one size, in a fixed order.
function combinations(family) {
  let rows = [[]];
  for (const slot of family.slots) {
    const next = [];
    for (const row of rows) for (const entry of slot.parts) next.push([...row, entry]);
    rows = next;
  }
  return rows;
}

function eachRound(visit) {
  for (const family of FAMILIES) {
    for (const size of family.sizes) {
      for (const parts of combinations(family)) visit(family, size, parts);
    }
  }
}

// Every part that is learned, with the slot and family it belongs to.
function schematics() {
  const out = [];
  for (const family of FAMILIES) {
    for (const slot of family.slots) {
      for (const entry of slot.parts) {
        if (!entry.starter) out.push({ key: schematicKey(family, slot, entry), family, slot, part: entry, name: `${entry.name} Schematic` });
      }
    }
  }
  return out;
}

// ------------------------------------------------------------------ what a round is

const round1 = (value) => Math.round(value * 10) / 10;
const round3 = (value) => Math.round(value * 1000) / 1000;
const product = (parts, name) => parts.reduce((total, entry) => total * (Number(entry.effects[name]) || 1), 1);

// The finished round's numbers. `base` is what the Tech I round it is made from has:
//   turret   { damage }          the most damage a Tech I charge of that size does
//   missile  { damage, velocity, flightMs, radius, explosionVelocity, volume }
function compose(family, parts, base) {
  const mixPart = parts.find((entry) => entry.effects.mix);
  const shares = mixPart.effects.mix;
  const total = Number(base.damage) * BASE_EDGE * product(parts, "damage");
  const damage = {
    em: round1(total * shares.em), thermal: round1(total * shares.thermal),
    kinetic: round1(total * shares.kinetic), explosive: round1(total * shares.explosive),
  };
  if (family.missile) {
    return {
      damage,
      velocity: Math.round(Number(base.velocity) * product(parts, "velocity")),
      flightMs: Math.round(Number(base.flightMs) * product(parts, "flight")),
      radius: round1(Number(base.radius) * product(parts, "radius")),
      explosionVelocity: round1(Number(base.explosionVelocity) * product(parts, "explosionVelocity")),
      volume: round3(Number(base.volume) * product(parts, "volume")),
    };
  }
  const shotsPart = parts.find((entry) => entry.effects.shots);
  return {
    damage,
    range: round3(product(parts, "range")),
    tracking: round3(product(parts, "tracking")),
    falloff: round3(product(parts, "falloff")),
    capacitor: parts.reduce((sum, entry) => sum + (Number(entry.effects.capacitor) || 0), 0),
    shots: shotsPart ? Number(shotsPart.effects.shots) : 0,
  };
}

// What one batch takes beside the Tech I rounds: [{ typeID, quantity }]. `multiplier` is the
// missile rework's material multiplier (1 without it), and applies to missiles alone.
function billOf(family, size, parts, multiplier = 1) {
  const totals = new Map();
  const scale = family.missile ? Math.max(0.01, Number(multiplier) || 1) : 1;
  for (const entry of parts) {
    for (const [typeID, quantity] of entry.cost) {
      const bulk = COMPONENTS.has(typeID) ? 1 : Number(size.bulk) || 1;
      totals.set(typeID, (totals.get(typeID) || 0) + quantity * bulk * scale);
    }
  }
  return [...totals].map(([typeID, quantity]) => ({ typeID, quantity: Math.max(1, Math.ceil(quantity - 1e-9)) }));
}

// The mod's own icons (tools/ClientMods/make_ammo_icons.py): one for each kind of round and the
// damage it mostly deals, so that a designed round never shares an icon with CCP's ammunition.
// Each takes over an icon ID that no SDE record uses, whose 64 px file no used icon ID shares
// either, since Reverie Core replaces the file itself.
const icon = (iconID, sheet, name) => Object.freeze({ iconID, resource: `res:/ui/texture/icons/${sheet}.png`, file: `client/assets/ammo_${name}.png` });
const schematicIcon = (iconID, sheet, kind) => Object.freeze({ iconID, resource: `res:/ui/texture/icons/${sheet}.png`, file: `client/assets/schematic_${kind}.png` });
const ICONS = Object.freeze({
  "missile.em": icon(2993, "56_64_11", "missile_em"),
  "missile.thermal": icon(2995, "56_64_13", "missile_thermal"),
  "missile.kinetic": icon(2996, "56_64_14", "missile_kinetic"),
  "missile.explosive": icon(2997, "56_64_15", "missile_explosive"),
  "projectile.em": icon(2998, "56_64_16", "projectile_em"),
  "projectile.thermal": icon(2999, "57_64_1", "projectile_thermal"),
  "projectile.kinetic": icon(2052, "34_64_11","projectile_kinetic"),
  "projectile.explosive": icon(2055, "31_64_9","projectile_explosive"),
  "hybrid.thermal": icon(2056, "31_64_10","hybrid_thermal"),
  "hybrid.kinetic": icon(2057, "31_64_11","hybrid_kinetic"),
  "crystal.em": icon(2058, "31_64_12","crystal_em"),
  "crystal.thermal": icon(2059, "31_64_13","crystal_thermal"),
  // A schematic is a gold sheet with its kind of round on it, the look of Field Modifications'
  // schematics, so the two mods' schematics are told for schematics at a glance
  // (tools/ClientMods/make_ammo_schematic_icons.py, which takes the sheet from that mod's icons).
  "schematic.projectile": schematicIcon(10150, "100_64_5", "projectile"),
  "schematic.hybrid": schematicIcon(10164, "101_64_11", "hybrid"),
  "schematic.crystal": schematicIcon(10165, "101_64_12", "crystal"),
  "schematic.missile": schematicIcon(10166, "101_64_13", "missile"),
});

module.exports = {
  MOD_ID, TYPE_RANGE, SCHEMATIC_GROUP_ID, MESSAGE, MARKET, SHIP_FUEL, BASE_EDGE, M, COMPONENTS, LADDER, FAMILIES, ICONS,
  familyOf, sizeOf, groupOf, batchOf, partsOf, codeOf, roundKey, schematicKey, needsOf, isRound, roundNameID,
  roundName, combinations, eachRound, schematics,
  compose, billOf,
};
