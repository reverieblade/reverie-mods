"use strict";

// Planet traits. Every planet may carry up to two traits (a ring system, a tidal lock, a native
// biosphere, ancient ruins, a signal nobody can explain). They are drawn from the system and the
// planet, so every pilot finds the same traits on the same world, and they are hidden until a
// planetary survey probe reaches the planet: surveys.js adds each trait's units to the survey and
// its reading to the report.
//
// Each trait rolls on a stream of its own, so adding a trait later never moves another.
// TRAIT_VERSION goes up whenever a change alters what a planet decides. The setting
// `planetTraits` turns them off.

const { seeded, flag } = require("./game");

const TRAIT_VERSION = 1;
const MAX_TRAITS = 2;
const AU = 149_597_870_700;

const GIANT = new Set(["gas", "storm"]);
const ROCKY = new Set(["temperate", "oceanic", "ice", "lava", "barren", "plasma"]);

// key: { name, noun (as it reads inside a sentence), odds: { [look]: chance } or one chance for
// every look, inner: only within 1 AU of the star, units: units of planetary survey data,
// data and dataUnits: a rarer kind of data the trait is written as in place of those units
// (family.js: life as xenobiological, remains as archaeological, the unexplained as anomaly),
// readings: what the survey report says (one is drawn per planet) }.
const TRAITS = Object.freeze({
  tidal: {
    name: "Tidally Locked", noun: "a tidally locked world", odds: { temperate: 0.3, oceanic: 0.3, ice: 0.3, lava: 0.3, barren: 0.3, plasma: 0.3 }, inner: true, units: 2,
    readings: [
      "The planet keeps one face turned toward its star at all times, so its day side is baked dry while its night side lies frozen in permanent darkness.",
      "Tidal forces have slowed the planet's spin until its day matches its year, and the probe recorded a narrow band of twilight where the two halves of the world meet.",
    ],
  },
  rings: {
    name: "Ring System", noun: "a ring system", odds: { gas: 0.35, storm: 0.35, ice: 0.1, barren: 0.04, lava: 0.03, temperate: 0.03, oceanic: 0.03, plasma: 0.03 }, units: 2,
    readings: [
      "A broad system of rings circles the planet's equator, and the probe measured particles of water ice and dust ranging from grains of sand to blocks the size of a frigate.",
      "The planet carries a thin, dark ring that the probe found was made of carbon-rich dust, which is most likely the remains of a moon that broke apart.",
    ],
  },
  retrograde: {
    name: "Retrograde Orbit", noun: "a world in a retrograde orbit", odds: 0.04, units: 3,
    readings: [
      "The planet travels around its star against the direction of every other world in the system, which suggests that it was captured from somewhere else long after the system formed.",
      "The probe confirmed that the planet orbits backwards relative to its neighbours, and its orbit is tilted steeply enough to mark it as a captured body.",
    ],
  },
  magnetosphere: {
    name: "Intense Magnetosphere", noun: "an intense magnetosphere", odds: { plasma: 0.18, gas: 0.15, storm: 0.15 }, units: 2,
    readings: [
      "The planet's magnetic field is far stronger than its size would suggest, and radiation belts around it are dense enough to damage an unshielded probe.",
      "The probe recorded auroras covering both hemispheres, which are driven by a magnetic field strong enough to be detected from the edge of the system.",
    ],
  },
  subsurface: {
    name: "Subsurface Ocean", noun: "a subsurface ocean", odds: { ice: 0.3, barren: 0.05 }, units: 0, data: "xenobiological", dataUnits: 2,
    readings: [
      "Seismic readings show a global ocean of liquid water beneath the crust, kept warm by the planet's own heat and by the pull of its star.",
      "The probe detected salt water venting through cracks in the surface, which confirms that an ocean lies under the crust and reaches the surface in places.",
    ],
  },
  cryovolcanic: {
    name: "Cryovolcanism", noun: "active cryovolcanism", odds: { ice: 0.15 }, units: 3,
    readings: [
      "Volcanoes of ice erupt across the southern hemisphere, throwing water, ammonia and methane high above the surface, where it falls back as snow.",
      "The probe recorded geysers of nitrogen ice rising several kilometres above the plains, and fresh frost around their vents shows that they are active today.",
    ],
  },
  biosphere: {
    name: "Native Biosphere", noun: "a native biosphere", odds: { temperate: 0.35, oceanic: 0.3 }, units: 0, data: "xenobiological", dataUnits: 3,
    readings: [
      "The probe found complex native life on land and in the seas, and the readings show a food chain that evolved without any help from human settlers.",
      "The atmosphere carries the chemical traces of a living world, and the probe's cameras recorded forests of an unfamiliar kind along the coastlines.",
    ],
  },
  shattered: {
    name: "Shattered Crust", noun: "a shattered crust", odds: { barren: 0.1, lava: 0.1, plasma: 0.1 }, units: 4,
    readings: [
      "The crust is broken into plates that grind against one another, and the readings suggest a collision with another body tore the planet apart before gravity drew it back together.",
      "Fractures many kilometres deep run across the whole surface, and the probe could see exposed mantle at the bottom of the widest of them.",
    ],
  },
  wreckage: {
    name: "Orbital Wreckage", noun: "wreckage in orbit", odds: 0.03, units: 0, data: "archaeological", dataUnits: 2,
    readings: [
      "The probe found the remains of ships in a low orbit around the planet, and their hulls are of a design that matches nothing in the public registries.",
      "A field of debris circles the planet, and among the rock the probe identified hull plating and structural members from vessels of unknown origin.",
    ],
  },
  ruins: {
    name: "Ancient Ruins", noun: "ancient ruins", odds: { temperate: 0.025, oceanic: 0.015, barren: 0.025, ice: 0.015, lava: 0.01 }, units: 0, data: "archaeological", dataUnits: 3,
    readings: [
      "The probe mapped the outlines of buildings and roads beneath the dust, and the layout suggests a city that was abandoned many thousands of years ago.",
      "Structures of worked stone stand on several of the planet's highlands, and archaeologists will want to know who built them and why they left.",
    ],
  },
  signal: {
    name: "Surface Signal", noun: "a signal from a planet's surface", odds: 0.012, units: 0, data: "anomaly", dataUnits: 2,
    readings: [
      "A faint signal is transmitting from somewhere on the surface, and it repeats a pattern that the probe could record but not decode.",
      "The probe picked up a weak broadcast from the planet on a frequency no known empire uses, and it stopped transmitting when the probe came within range.",
    ],
  },
  monolith: {
    name: "Monolithic Structure", noun: "a monolithic structure", odds: 0.006, units: 0, data: "anomaly", dataUnits: 3,
    readings: [
      "A single smooth structure several kilometres tall stands on the surface, and the probe could not determine what it is made of or how long it has been there.",
      "The probe found a dark monolith in the middle of a barren plain, and its instruments registered a steady flow of energy coming from inside it.",
    ],
  },
});
const KEYS = Object.freeze(Object.keys(TRAITS));

const chanceOf = (trait, look) => (typeof trait.odds === "number" ? trait.odds : Number(trait.odds[look]) || 0);

// The traits of one planet, rarest first: [key, ...] (at most MAX_TRAITS).
// planet: { itemID, look, orbitM (distance from the star) }.
function traitsOf(systemID, planet) {
  if (!planet || !flag("planetTraits", true)) return [];
  if (!GIANT.has(planet.look) && !ROCKY.has(planet.look)) return [];
  const found = [];
  for (const key of KEYS) {
    const trait = TRAITS[key];
    if (trait.inner && !(Number(planet.orbitM) / AU < 1)) continue;
    const chance = chanceOf(trait, planet.look);
    if (!(chance > 0)) continue;
    const random = seeded(`${systemID}:trait:${TRAIT_VERSION}:${planet.itemID}:${key}`);
    if (random() < chance) found.push({ key, chance });
  }
  return found.sort((a, b) => a.chance - b.chance).slice(0, MAX_TRAITS).map((entry) => entry.key);
}

// What the survey report says about each trait of this planet: [{ key, name, noun, units, reading }].
function readingsOf(systemID, planet) {
  return traitsOf(systemID, planet).map((key) => {
    const trait = TRAITS[key];
    const random = seeded(`${systemID}:trait-reading:${planet.itemID}:${key}`);
    return { key, name: trait.name, noun: trait.noun, units: trait.units, reading: trait.readings[Math.floor(random() * trait.readings.length)],
      ...(trait.data ? { data: trait.data, dataUnits: trait.dataUnits } : {}) };
  });
}

module.exports = { TRAIT_VERSION, TRAITS, KEYS, MAX_TRAITS, traitsOf, readingsOf };
