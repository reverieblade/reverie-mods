"use strict";

// Thruster colours. A ship's thrusters burn in the colour of the fuel its reactor is burning, and
// every pilot who can see the ship sees that colour. The burn records the fuel type at each settle
// (burn.js, chamber.fuelTypeID). The client's script (client/scripts/flame.py) asks
// ReverieShipFuelFlames every few seconds and paints the ships in its ballpark.
//
//   answer   { ok, enabled, tint, colours: { typeID: [r, g, b, brightness] },
//              gradients: { typeID: { stops, fade, level, span } }, ships: { shipID: typeID } }
//   gradients  the better fuels' flames, coloured from the nozzle to the tip. The client draws a
//            gradient texture from the numbers. The setting "flameGradients" turns them off, and
//            those fuels then burn in one colour like the isotopes.
//   ships    every pilot's ship in the caller's solar system that burns fuel. A dry ship is listed
//            with 0 and keeps CCP's flame, and so does every ship that is not listed (NPCs, add-on
//            bots in their own hulls).
//
// The palette is defs/catalog.js FLAMES. The settings "flameColours", "flameTintPercent" and
// "flameGradients" are read at every call, so a change shows within one poll.

const catalog = require("../../defs/catalog");

const settings = () => require("./settings");
const burn = () => require("./burn");

const toInt = (value, fallback = 0) => {
  const n = Math.trunc(Number(value));
  return Number.isFinite(n) ? n : fallback;
};

function config() {
  const s = settings();
  return {
    enabled: s.flag("enabled", true) && s.flag("flameColours", true),
    tint: Math.min(1, Math.max(0, s.number("flameTintPercent", 85) / 100)),
    gradients: s.flag("flameGradients", true),
  };
}

// typeID -> [r, g, b, brightness]
function colours() {
  const out = {};
  for (const flame of catalog.FLAMES) out[flame.typeID] = [...flame.colour, flame.brightness];
  return out;
}

// typeID -> { stops: [[r, g, b], ...], fade, level, span } for the fuels that burn with a gradient.
function gradients() {
  const out = {};
  for (const flame of catalog.FLAMES) {
    if (!flame.gradient) continue;
    out[flame.typeID] = { stops: flame.gradient.stops.map((stop) => [...stop]), fade: flame.gradient.fade, level: flame.gradient.level, span: flame.gradient.span };
  }
  return out;
}

// shipID -> fuel typeID for every burning pilot's ship in the scene.
function shipsIn(scene) {
  const out = {};
  const entities = scene && scene.dynamicEntities;
  if (!entities || typeof entities.values !== "function") return out;
  const cfg = burn().config();
  for (const entity of entities.values()) {
    if (!burn().isPilotShip(entity, cfg)) continue;
    const chamber = burn().chamberOf(toInt(entity.itemID), false);
    if (!chamber) continue;
    out[toInt(entity.itemID)] = chamber.dry ? 0 : toInt(chamber.fuelTypeID);
  }
  return out;
}

function report(scene) {
  const cfg = config();
  if (!cfg.enabled) return { ok: true, enabled: false, tint: 0, colours: {}, gradients: {}, ships: {} };
  return { ok: true, enabled: true, tint: cfg.tint, colours: colours(), gradients: cfg.gradients ? gradients() : {}, ships: shipsIn(scene) };
}

module.exports = { config, colours, gradients, shipsIn, report };
