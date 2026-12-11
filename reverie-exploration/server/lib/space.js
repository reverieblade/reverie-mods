"use strict";

// The kind of space a system lies in, and what a survey there is worth.
//
// A survey of a place few pilots can reach is worth more to the offices that buy it, so every
// survey outside high security space records more units (surveys.js multiplies by `percent`):
//
//   high        security 0.5 and above                     100
//   low         security 0.1 to 0.4                        `lowSecPercent`      150
//   null        security 0.0 and below, known space        `nullSecPercent`     200
//   wormhole    a wormhole system (and Thera)              `wormholePercent`    250
//   shattered   a shattered wormhole system                `shatteredPercent`   300
//   pochven     a system the Triglavian Collective took    `pochvenPercent`     300
//
// A survey in wormhole space may also pass Sleeper construction, and one in Pochven Triglavian
// structures, which are written as data of their own (family.js "sleeper" and "conduit"). The
// chance is `rareDataPercent` for each survey, doubled in a shattered system, and a survey that
// finds some records 1 to 3 units. `spaceClasses` turns all of it off.

const { tryGame, number, flag, toInt } = require("./game");

const CLASSES = Object.freeze({
  high: { name: "High Security Space", setting: null, percent: 100 },
  low: { name: "Low Security Space", setting: "lowSecPercent", percent: 150 },
  null: { name: "Null Security Space", setting: "nullSecPercent", percent: 200 },
  wormhole: { name: "Wormhole Space", setting: "wormholePercent", percent: 250, rare: "sleeper", rareChance: 1 },
  shattered: { name: "Shattered Wormhole System", setting: "shatteredPercent", percent: 300, rare: "sleeper", rareChance: 2 },
  pochven: { name: "Pochven", setting: "pochvenPercent", percent: 300, rare: "conduit", rareChance: 1 },
});

const RARE_UNITS = Object.freeze([1, 3]);
const RARE_LINES = Object.freeze({
  sleeper: [
    "On its way the probe passed a structure of Sleeper construction that no chart of the system shows, and it recorded the structure's position and power readings before it moved on.",
    "The probe's instruments also picked up the hull of a Sleeper installation drifting dark some way off its course, and the readings it took have been written to a record of their own.",
  ],
  conduit: [
    "On its way the probe passed a Triglavian structure that was drawing energy from the star, and it recorded as much as it could before its transmission was jammed.",
    "The probe also recorded a Triglavian conduit opening some way off its course, and the readings it took before the conduit closed have been written to a record of their own.",
  ],
});

function keyOf(systemID) {
  const id = toInt(systemID);
  const world = tryGame("space/worldData");
  let system = null;
  try { system = world ? world.getSolarSystemByID(id) : null; } catch (_) { system = null; }
  const mark = String((system && system.visualEffect) || "");
  if (mark === "TRIGLAVIAN_HOME") return "pochven";
  // Turnur, in known space, carries the shattered mark too since its star flared. It is paid as
  // the low security system it is.
  const wormhole = id >= 31_000_000 && id <= 31_999_999;
  if (wormhole) return mark === "SHATTEREDWORMHOLE_OVERLAY" ? "shattered" : "wormhole";
  const security = Number(system && (system.security ?? system.securityStatus)) || 0;
  if (security >= 0.45) return "high";
  return security > 0 ? "low" : "null";
}

// -> { key, name, percent, rare (a data key, or null), rareChance (0 to 1) }.
function classOf(systemID) {
  if (!flag("spaceClasses", true)) return { key: "high", name: CLASSES.high.name, percent: 100, rare: null, rareChance: 0 };
  const key = keyOf(systemID);
  const spec = CLASSES[key];
  const percent = spec.setting ? number(spec.setting, spec.percent, 100, 10_000) : 100;
  const chance = spec.rare ? Math.min(1, number("rareDataPercent", 15, 0, 100) / 100 * spec.rareChance) : 0;
  return { key, name: spec.name, percent, rare: spec.rare || null, rareChance: chance };
}

// What a survey in this space also came across: { key (the data), units, line } or null.
function rareOf(systemID, random = Math.random) {
  const space = classOf(systemID);
  if (!space.rare || !(random() < space.rareChance)) return null;
  const units = RARE_UNITS[0] + Math.floor(random() * (RARE_UNITS[1] - RARE_UNITS[0] + 1));
  const lines = RARE_LINES[space.rare];
  return { key: space.rare, units, line: lines[Math.floor(random() * lines.length)] };
}

module.exports = { CLASSES, classOf, rareOf, _testing: { keyOf } };
