"use strict";

// Reverie's Ship Fuel, the one table of fuels, unrefined polymers and recipes. The type layer
// (defs/layer.js) builds the client's and server's types from it, and the server (server/lib)
// reads the same numbers, so the two never disagree. doc/REVERIE_SHIP_FUEL.md explains the design.
//
// Type IDs, all in the mod's claim 986000-986999:
//   986000-986003  the four Pressurized fuels (tech 2), Helium, Nitrogen, Oxygen, Hydrogen
//   986004-986006  Volatile Condensate Fuel, Refined Distillate Fuel, Fullerene Plasma Fuel
//   986010-986012  the three unrefined polymers that crack into them (Serocin Hydrocarbonate,
//                  Cytoserocin Polyol Gel, Fullerene Plasma Resin; "feedstocks" in the code)
//   986500-986538  blueprints and reaction formulas (BLUEPRINTS below)
//   986800, 986801 Fuel Scoop I and its blueprint
// Messages 9715000-9715999: 9715000 + 2 × index for each type's name and description, 9715500 +
// index for each blueprint's name, 9715990 for the ice lasers' new description.

const MOD_ID = "reverie-ship-fuel";

const FUEL_BAY_FLAG = 133;
const FUEL_BAY_ATTRIBUTE_ID = 1549;
const ICE_PRODUCT_GROUP_ID = 423;

// What a unit of each grade gives the reactor. A grade's bonus raises capacitor recharge while it
// burns, and the grade with the highest bonus in the fuel bay or the reactor's banks burns first.
const GRADES = Object.freeze([
  Object.freeze({ grade: 1, gj: 100, volume: 0.03, bonus: 0 }),
  Object.freeze({ grade: 2, gj: 150, volume: 0.03, bonus: 0.05 }),
  Object.freeze({ grade: 3, gj: 225, volume: 0.075, bonus: 0.12 }),
  Object.freeze({ grade: 4, gj: 338, volume: 0.03, bonus: 0.10 }),
  Object.freeze({ grade: 5, gj: 506, volume: 0.2, bonus: 0.26 }),
]);
const gradeOf = (grade) => GRADES.find((row) => row.grade === grade);

const ISOTOPES = Object.freeze([
  Object.freeze({ typeID: 16274, element: "Helium", race: "amarr", raceID: 4, fuelBlockTypeID: 4247 }),
  Object.freeze({ typeID: 17888, element: "Nitrogen", race: "caldari", raceID: 1, fuelBlockTypeID: 4051 }),
  Object.freeze({ typeID: 17887, element: "Oxygen", race: "gallente", raceID: 8, fuelBlockTypeID: 4312 }),
  Object.freeze({ typeID: 17889, element: "Hydrogen", race: "minmatar", raceID: 2, fuelBlockTypeID: 4246 }),
]);

const TYPE = Object.freeze({
  pressurized: 986_000, // + the isotope's index
  condensate: 986_004,
  distillate: 986_005,
  plasma: 986_006,
  mykoFeedstock: 986_010,
  cytoFeedstock: 986_011,
  fulleriteFeedstock: 986_012,
  scoop: 986_800,
  scoopBlueprint: 986_801,
});

const MATERIAL = Object.freeze({
  heavyWater: 16272,
  liquidOzone: 16273,
  strontium: 16275,
  hydrocarbons: 16633,
  atmosphericGases: 16634,
  graphite: 30019,
});

// The mod's own icons (tools/ClientMods/make_fuel_icons.py). Each takes over an icon ID that no
// SDE record uses, whose 64 px file no used icon ID shares either, since Reverie Core replaces the
// file itself.
const ICONS = Object.freeze({
  pressurizedHelium: Object.freeze({ iconID: 998, resource: "res:/ui/texture/icons/9_64_9.png", file: "client/assets/fuel_pressurized_helium.png" }),
  pressurizedNitrogen: Object.freeze({ iconID: 999, resource: "res:/ui/texture/icons/9_64_11.png", file: "client/assets/fuel_pressurized_nitrogen.png" }),
  pressurizedOxygen: Object.freeze({ iconID: 1001, resource: "res:/ui/texture/icons/9_64_10.png", file: "client/assets/fuel_pressurized_oxygen.png" }),
  pressurizedHydrogen: Object.freeze({ iconID: 1002, resource: "res:/ui/texture/icons/9_64_8.png", file: "client/assets/fuel_pressurized_hydrogen.png" }),
  condensate: Object.freeze({ iconID: 2207, resource: "res:/ui/texture/icons/39_64_15.png", file: "client/assets/fuel_volatile_condensate.png" }),
  distillate: Object.freeze({ iconID: 2208, resource: "res:/ui/texture/icons/39_64_16.png", file: "client/assets/fuel_refined_distillate.png" }),
  plasma: Object.freeze({ iconID: 2974, resource: "res:/ui/texture/icons/36_64_16.png", file: "client/assets/fuel_fullerene_plasma.png" }),
  myko: Object.freeze({ iconID: 3742, resource: "res:/ui/texture/icons/83_64_4.png", file: "client/assets/serocin_hydrocarbonate.png" }),
  cyto: Object.freeze({ iconID: 3743, resource: "res:/ui/texture/icons/84_64_1.png", file: "client/assets/cytoserocin_polyol_gel.png" }),
  fullerite: Object.freeze({ iconID: 3747, resource: "res:/ui/texture/icons/83_64_8.png", file: "client/assets/fullerene_plasma_resin.png" }),
});

// Every fuel the reactor burns: the four isotopes (CCP's, tech 1) and the seven the mod adds.
// basePrice is the recipe's cost at The Forge's 30-day prices on 2026-12-03, for the demo market's
// seeder (the cracking design in doc/REVERIE_SHIP_FUEL.md).
const NEW_FUELS = Object.freeze([
  ...ISOTOPES.map((iso, index) => Object.freeze({
    typeID: TYPE.pressurized + index, grade: 2, key: `pressurized-${iso.element.toLowerCase()}`,
    name: `Pressurized ${iso.element} Fuel`, isotope: iso,
    basePrice: [1166, 962, 967, 936][index], iconID: ICONS[`pressurized${iso.element}`].iconID,
  })),
  Object.freeze({ typeID: TYPE.condensate, grade: 3, key: "condensate", name: "Volatile Condensate Fuel", basePrice: 2135, iconID: ICONS.condensate.iconID }),
  Object.freeze({ typeID: TYPE.distillate, grade: 4, key: "distillate", name: "Refined Distillate Fuel", basePrice: 5346, iconID: ICONS.distillate.iconID }),
  Object.freeze({ typeID: TYPE.plasma, grade: 5, key: "plasma", name: "Fullerene Plasma Fuel", basePrice: 25609, iconID: ICONS.plasma.iconID }),
]);

// typeID -> { typeID, grade, gj, volume, bonus }
function fuelTable() {
  const table = new Map();
  for (const iso of ISOTOPES) table.set(iso.typeID, { typeID: iso.typeID, ...gradeOf(1) });
  for (const fuel of NEW_FUELS) table.set(fuel.typeID, { typeID: fuel.typeID, ...gradeOf(fuel.grade) });
  return table;
}

// The unrefined polymers crack into fuel through reprocessing. Their materials are per portion of 100 units at
// 100% yield, so a station's usual 55% gives a little over half of this.
const FEEDSTOCKS = Object.freeze([
  Object.freeze({
    typeID: TYPE.mykoFeedstock, key: "myko", name: "Serocin Hydrocarbonate", volume: 0.2, basePrice: 1314, iconID: ICONS.myko.iconID,
    cracksInto: [[TYPE.condensate, 100], ...ISOTOPES.map((iso) => [iso.typeID, 10])],
  }),
  Object.freeze({
    typeID: TYPE.cytoFeedstock, key: "cyto", name: "Cytoserocin Polyol Gel", volume: 0.2, basePrice: 3410, iconID: ICONS.cyto.iconID,
    cracksInto: [[TYPE.distillate, 100], [TYPE.condensate, 40]],
  }),
  Object.freeze({
    typeID: TYPE.fulleriteFeedstock, key: "fullerite", name: "Fullerene Plasma Resin", volume: 0.25, basePrice: 15320, iconID: ICONS.fullerite.iconID,
    cracksInto: [[TYPE.plasma, 100], [TYPE.distillate, 30], [TYPE.condensate, 30]],
  }),
]);
const FEEDSTOCK_PORTION = 100;

// One blueprint or formula per gas: the inputs are the same and only the output changes, set from
// each gas's price so a unit of feedstock costs about the same whichever gas went in.
const MYKOSEROCIN = Object.freeze([
  ["Amber", 28694, 160], ["Azure", 28695, 138], ["Celadon", 28696, 157], ["Golden", 28697, 169],
  ["Lime", 28698, 159], ["Malachite", 28699, 165], ["Vermillion", 28700, 159], ["Viridian", 28701, 166],
]);
const CYTOSEROCIN = Object.freeze([
  ["Amber", 25268, 161, 4247], ["Azure", 25279, 156, 4051], ["Celadon", 25275, 157, 4312], ["Golden", 25273, 154, 4246],
  ["Lime", 25277, 182, 4247], ["Malachite", 25276, 271, 4051], ["Vermillion", 25278, 151, 4312], ["Viridian", 25274, 205, 4246],
]);
// [name, typeID, units for 300 m3, feedstock out]
const FULLERITES = Object.freeze([
  ["C50", 30370, 300, 202], ["C60", 30371, 300, 181], ["C70", 30372, 300, 252], ["C72", 30373, 150, 125],
  ["C84", 30374, 150, 151], ["C28", 30375, 150, 185], ["C32", 30376, 60, 144], ["C320", 30377, 60, 203], ["C540", 30378, 30, 165],
]);

const MANUFACTURING_SKILLS = Object.freeze([{ typeID: 3380, level: 1 }]); // Industry
const REACTION_SKILLS = Object.freeze([{ typeID: 45746, level: 1 }]); // Reactions

// Every blueprint and formula: { typeID, kind, name, productTypeID, quantity, materials, time, skills, cloneFrom, basePrice }
function blueprints() {
  const out = [];
  ISOTOPES.forEach((iso, index) => {
    const fuel = NEW_FUELS[index];
    out.push({
      typeID: 986_500 + index, kind: "manufacturing", name: `${fuel.name} Blueprint`, cloneFrom: 4315,
      productTypeID: fuel.typeID, quantity: 100, time: 900, skills: MANUFACTURING_SKILLS, basePrice: 5_000_000,
      materials: [[iso.typeID, 150], [MATERIAL.heavyWater, 40], [MATERIAL.liquidOzone, 20]],
    });
  });
  MYKOSEROCIN.forEach(([colour, gasTypeID, quantity], index) => {
    out.push({
      typeID: 986_510 + index, kind: "manufacturing", name: `${colour} Serocin Hydrocarbonate Blueprint`, cloneFrom: 4315,
      productTypeID: TYPE.mykoFeedstock, quantity, time: 900, skills: MANUFACTURING_SKILLS, basePrice: 10_000_000,
      materials: [[gasTypeID, 1], [MATERIAL.strontium, 10], [MATERIAL.hydrocarbons, 150], [MATERIAL.heavyWater, 150]],
    });
  });
  CYTOSEROCIN.forEach(([colour, gasTypeID, quantity, blockTypeID], index) => {
    out.push({
      typeID: 986_520 + index, kind: "reaction", name: `${colour} Cytoserocin Polyol Gel Reaction Formula`, cloneFrom: 46219,
      productTypeID: TYPE.cytoFeedstock, quantity, time: 10_800, skills: REACTION_SKILLS, basePrice: 10_000_000,
      materials: [[TYPE.mykoFeedstock, 150], [gasTypeID, 4], [MATERIAL.atmosphericGases, 400], [MATERIAL.liquidOzone, 400], [blockTypeID, 5]],
    });
  });
  FULLERITES.forEach(([name, gasTypeID, units, quantity], index) => {
    out.push({
      typeID: 986_530 + index, kind: "manufacturing", name: `Fullerite-${name} Plasma Resin Blueprint`, cloneFrom: 4315,
      productTypeID: TYPE.fulleriteFeedstock, quantity, time: 1800, skills: MANUFACTURING_SKILLS, basePrice: 20_000_000,
      materials: [[TYPE.cytoFeedstock, 100], [MATERIAL.graphite, 100], [gasTypeID, units]],
    });
  });
  return out;
}

// The Fuel Scoop (ported from Scarlet's shipSystems/fieldFuelFamily.js): a copy of Ice Mining
// Laser I that keeps only a share of the isotopes in the ice it cuts.
const SCOOP = Object.freeze({
  typeID: TYPE.scoop,
  blueprintTypeID: TYPE.scoopBlueprint,
  cloneFrom: 37450,
  blueprintCloneFrom: 25862, // Salvager I Blueprint, as in Scarlet
  name: "Fuel Scoop I",
  isotopeShare: 0.1,
  miningAmountM3: 1000,
  durationMs: 360_000,
  capacitorNeed: 5,
  power: 1,
  cpu: 10,
  rangeM: 7_000,
  basePrice: 20_000,
  blueprint: { time: 900, materials: [[34, 1500], [35, 400], [36, 120], [37, 20]], skills: [{ typeID: 3380, level: 1 }] },
});

// CCP's ice mining lasers, which lose their fitting limit (canFitShipGroup01 = Expedition Frigates,
// canFitShipType1 = the Perseverance) so that any ship can fit one.
const ICE_LASERS = Object.freeze([37450, 37451, 37452, 90502]);
const ICE_LASER_LIMITS = Object.freeze([1298, 1302]);

// The fuel bay every ship gets: 2.5 hours of the hull's peak capacitor recharge in isotopes,
// at least 5 m3. A ship whose own bay is bigger keeps it.
const BAY = Object.freeze({ hoursAtPeak: 2.5, minM3: 5, capacitorCapacity: 482, capacitorRechargeMs: 55 });

function peakRecharge(capacityGJ, rechargeMs) {
  const tau = (Number(rechargeMs) || 0) / 1000;
  return tau > 0 ? 2.5 * Math.max(0, Number(capacityGJ) || 0) / tau : 0;
}

function fuelBayCapacity(peakGJs) {
  const t1 = gradeOf(1);
  const units = Math.max(0, Number(peakGJs) || 0) * BAY.hoursAtPeak * 3600 / t1.gj;
  const raw = units * t1.volume;
  const rounded = raw < 20 ? Math.round(raw) : Math.round(raw / 5) * 5;
  return Math.max(BAY.minM3, rounded);
}

// The colour each fuel burns with in a ship's thrusters (server/lib/flame.js sends the table to
// clients, client/scripts/flame.py paints with it). `colour` is the flame's hue as red, green and
// blue with the largest at 1, and `brightness` multiplies how bright CCP's own flame is. The four
// isotopes burn in the colour their element glows with in a discharge, and a Pressurized fuel
// burns in its isotope's colour, brighter. The three polymer fuels have colours of their own.
const ISOTOPE_FLAME = Object.freeze({
  Helium: Object.freeze([1.0, 0.72, 0.22]),
  Nitrogen: Object.freeze([0.28, 0.42, 1.0]),
  Oxygen: Object.freeze([0.25, 1.0, 0.5]),
  Hydrogen: Object.freeze([1.0, 0.22, 0.3]),
});
//
// The isotopes burn in one colour. Every better fuel burns with a gradient: `gradient.stops` are
// the flame's colours from the nozzle to the tip, `span` is the share of the flame's length they
// are spread over (the last stop holds from there to the tip), `fade` is how fast the flame dims
// along its length (a lower number is a longer flame) and `level` is how bright the flame is at
// the nozzle (CCP's own flames are between 2 and 4). The client draws a gradient texture from
// these numbers, so a change here needs only a reload of the mod. `colour` stays the colour of
// the glow, the halo, the light and the trail.
const gradient = (stops, fade, level, span) => Object.freeze({ stops: Object.freeze(stops.map((stop) => Object.freeze(stop))), fade, level, span });
const PRESSURIZED_GRADIENT = Object.freeze({
  Helium: gradient([[1.0, 0.85, 0.45], [1.0, 0.6, 0.12], [1.0, 0.2, 0.05]], 0.8, 4, 0.4),
  Nitrogen: gradient([[0.55, 0.7, 1.0], [0.25, 0.35, 1.0], [0.6, 0.15, 1.0]], 0.8, 4, 0.4),
  Oxygen: gradient([[0.6, 1.0, 0.7], [0.15, 1.0, 0.45], [0.05, 0.6, 1.0]], 0.8, 4, 0.4),
  Hydrogen: gradient([[1.0, 0.6, 0.6], [1.0, 0.15, 0.25], [0.85, 0.05, 0.85]], 0.8, 4, 0.4),
});
const FLAMES = Object.freeze([
  ...ISOTOPES.map((iso) => Object.freeze({ typeID: iso.typeID, colour: ISOTOPE_FLAME[iso.element], brightness: 1 })),
  ...ISOTOPES.map((iso, index) => Object.freeze({ typeID: TYPE.pressurized + index, colour: ISOTOPE_FLAME[iso.element], brightness: 1.2, gradient: PRESSURIZED_GRADIENT[iso.element] })),
  Object.freeze({
    typeID: TYPE.condensate, colour: Object.freeze([1.0, 0.42, 0.08]), brightness: 1.35,
    gradient: gradient([[1.0, 0.95, 0.7], [1.0, 0.6, 0.1], [1.0, 0.25, 0.05], [0.75, 0.03, 0.12]], 0.6, 5, 0.4),
  }),
  Object.freeze({
    typeID: TYPE.distillate, colour: Object.freeze([0.45, 0.95, 1.0]), brightness: 1.2,
    gradient: gradient([[0.95, 1.0, 1.0], [0.45, 0.95, 1.0], [0.15, 0.5, 1.0], [0.3, 0.15, 1.0]], 0.5, 5, 0.4),
  }),
  Object.freeze({
    typeID: TYPE.plasma, colour: Object.freeze([0.85, 0.3, 1.0]), brightness: 1.6,
    gradient: gradient([[1.0, 0.9, 1.0], [0.9, 0.3, 1.0], [0.45, 0.25, 1.0], [0.15, 0.45, 1.0], [0.1, 0.8, 1.0]], 0.35, 7, 0.5),
  }),
]);

module.exports = {
  FLAMES,
  MOD_ID, FUEL_BAY_FLAG, FUEL_BAY_ATTRIBUTE_ID, ICE_PRODUCT_GROUP_ID,
  GRADES, gradeOf, ISOTOPES, TYPE, MATERIAL, ICONS, NEW_FUELS, fuelTable,
  FEEDSTOCKS, FEEDSTOCK_PORTION, MYKOSEROCIN, CYTOSEROCIN, FULLERITES, blueprints,
  SCOOP, ICE_LASERS, ICE_LASER_LIMITS, BAY, peakRecharge, fuelBayCapacity,
};
