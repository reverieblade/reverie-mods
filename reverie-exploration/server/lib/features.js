"use strict";

// What sets a solar system apart from its neighbours, which an astrometric survey records along
// with the system's position: the phenomenon beside the star of a wormhole system (a black hole,
// a pulsar, a magnetar, a Wolf-Rayet star, a cataclysmic variable, a red giant), a shattered
// system, a system of Pochven, and Thera.
//
// The phenomena come from EVE's static data (server/data/phenomena.json, written by
// tools/buildPhenomena.js). The others are read from the game's map, which marks those systems
// with a visual effect.
//
// A feature: { key, name, noun (as it reads inside a sentence), units, reading }. surveys.js adds
// each feature's units to the astrometric survey, its reading to the report, and its kind
// (`feature:<key>`) to the pilot's catalogue. The setting `systemFeatures` turns them off.

const path = require("path");
const { seeded, flag, toInt, tryGame } = require("./game");

const PHENOMENA_FILE = path.join(__dirname, "..", "data", "phenomena.json");

// units: what the feature adds to the astrometric survey. About one system in fifty has each
// phenomenon, one in eighty is shattered and one in three hundred lies in Pochven.
const FEATURES = Object.freeze({
  blackHole: {
    name: "Black Hole", noun: "a black hole", units: 14,
    readings: [
      "A black hole stands close to the star, and the probe measured light from the stars behind it bending around its edge, so every bearing taken across that part of the sky had to be corrected.",
      "The probe found that the system's star shares its orbit with a black hole, and the pull it exerts on passing ships was strong enough to shift the probe's own course during the flight.",
    ],
  },
  pulsar: {
    name: "Pulsar", noun: "a pulsar", units: 12,
    readings: [
      "A pulsar turns beside the star many times each second, and the probe used the regular beat of its radio beam as a clock to time the rest of its measurements.",
      "The probe recorded sweeping beams of radiation from a pulsar in the system, which strip the capacitors of unprepared ships and strengthen the shields of those built for it.",
    ],
  },
  magnetar: {
    name: "Magnetar", noun: "a magnetar", units: 12,
    readings: [
      "A magnetar lies in the system, and its magnetic field is strong enough that the probe's instruments had to be recalibrated twice before the survey could be finished.",
      "The probe measured a magnetic field around the system's magnetar that reaches every planet, and it disturbs targeting systems across the whole system.",
    ],
  },
  wolfRayet: {
    name: "Wolf-Rayet Star", noun: "a Wolf-Rayet star", units: 12,
    readings: [
      "A Wolf-Rayet star burns in the system and sheds its outer layers in a wind that the probe could measure from the far side of the outermost planet.",
      "The probe recorded a Wolf-Rayet star that has already thrown off much of its mass, and the shell of gas around it glows across most of the system.",
    ],
  },
  cataclysmic: {
    name: "Cataclysmic Variable", noun: "a cataclysmic variable", units: 12,
    readings: [
      "Two stars circle each other closely in the system, and the probe watched a stream of matter pass from the larger star to the smaller one and flare as it fell.",
      "The probe recorded a cataclysmic variable in the system, where a white dwarf draws gas from its companion and brightens without warning every few days.",
    ],
  },
  redGiant: {
    name: "Red Giant", noun: "a red giant companion", units: 12,
    readings: [
      "A red giant swells beside the system's star, and the probe found that its thin outer atmosphere already reaches the orbit of the innermost planet.",
      "The probe measured a red giant in the last stage of its life, and the heat it gives off has raised the temperature of every world in the system.",
    ],
  },
  shattered: {
    name: "Shattered System", noun: "a shattered system", units: 18,
    readings: [
      "Every planet in the system has been broken apart, and the probe charted the debris of each one still following the orbit that the planet once held.",
      "The probe found the remains of a system that its own star destroyed, and it mapped fields of rubble where the charts of an earlier age would have shown planets.",
    ],
  },
  pochven: {
    name: "Pochven System", noun: "a Pochven system", units: 20,
    readings: [
      "The system lies in Pochven, where the Triglavian Collective has altered the star itself, and the probe's readings of its light match nothing in the stellar catalogues.",
      "The probe recorded the changed star of a Pochven system and the structures the Triglavians raised to hold it, and the navigation bureaus have asked for every reading it took.",
    ],
  },
  thera: {
    name: "Thera", noun: "Thera", units: 30,
    readings: [
      "The fix confirms the position of Thera, the largest wormhole system on record, and the probe needed almost the whole of its flight to reach a baseline long enough to measure it.",
    ],
  },
});

// The game's own marks on a system, and the feature each one stands for.
const VISUAL_EFFECTS = Object.freeze({ SHATTEREDWORMHOLE_OVERLAY: "shattered", TRIGLAVIAN_HOME: "pochven", THERA: "thera" });

let phenomena = null;
function phenomenaTable() {
  if (!phenomena) {
    try { phenomena = require(PHENOMENA_FILE); } catch (_) { phenomena = {}; }
  }
  return phenomena;
}

// The features of a system, the same for every pilot: [{ key, name, noun, units, reading, class? }].
function featuresOf(systemID) {
  if (!flag("systemFeatures", true)) return [];
  const id = toInt(systemID);
  const out = [];
  const add = (key, extra = {}) => {
    const feature = FEATURES[key];
    if (!feature || out.some((held) => held.key === key)) return;
    const random = seeded(`${id}:feature:${key}`);
    out.push({ key, name: feature.name, noun: feature.noun, units: feature.units, reading: feature.readings[Math.floor(random() * feature.readings.length)], ...extra });
  };
  const row = phenomenaTable()[String(id)];
  if (Array.isArray(row)) add(String(row[0]), toInt(row[1]) > 0 ? { class: toInt(row[1]) } : {});
  const world = tryGame("space/worldData");
  let system = null;
  try { system = world ? world.getSolarSystemByID(id) : null; } catch (_) { system = null; }
  const mark = VISUAL_EFFECTS[String((system && system.visualEffect) || "")];
  // Turnur, in known space, carries the shattered mark since its star flared, and only one of
  // its planets broke apart. The feature is for the wormhole systems, where every planet did.
  const wormhole = id >= 31_000_000 && id <= 31_999_999;
  if (mark && (mark !== "shattered" || wormhole)) add(mark);
  return out;
}

const nameOf = (key) => (FEATURES[key] ? FEATURES[key].name : "");

module.exports = { FEATURES, VISUAL_EFFECTS, featuresOf, nameOf };
