"use strict";

// Reverie's Missile Rework, server side (doc/REVERIE_MISSILES.md).
//
// The rework itself is data: the type layer (defs/layer.js) gives every launcher a longer cycle
// and every missile more damage, and the server's own weapon code reads those. Two things are
// left for the server.
//
//   service    "missile-rework": factors(typeID) and materialMultiplier(typeID), which say what a
//              missile was reworked by. Reverie's Field Ammunition asks it what a fabricated
//              missile should cost. The answer is read from the missile's own attributes, so it
//              is what the game's data holds, whatever the settings say now.
//   NPCs       an NPC has no launcher: it fires a missile type at an interval of its own. Its
//              missiles are reworked with everyone's, so the interval is stretched by the cycle
//              factor the missile carries, and an NPC's missiles gain and lose what a pilot's do.
//
// Everything is looked up at the call, so the mod reloads on a running server.

const catalog = require("../defs/catalog");

const { ATTR } = catalog;

let host = null;

function attributesOf(typeID) {
  try {
    return host.require("services/fitting/liveFittingState").getTypeDogmaAttributes(Math.trunc(Number(typeID))) || {};
  } catch (_) {
    return {};
  }
}

// What a missile type was reworked by. -> { damage, cycle }, both 1 for a type that was not.
function factors(typeID) {
  const attributes = Number(typeID) > 0 ? attributesOf(typeID) : {};
  const read = (id) => {
    const value = Number(attributes[String(id)] ?? attributes[id]);
    return Number.isFinite(value) && value > 0 ? value : 1;
  };
  return { damage: read(ATTR.damageFactor), cycle: read(ATTR.cycleFactor) };
}

function patchNpcMissiles(api) {
  api.patch("space/npc/npcEquipment", "getNpcEntityMissileWeaponSource", {
    postfix(ctx, source) {
      if (!source || !(Number(source.chargeTypeID) > 0) || !(Number(source.durationMs) > 0)) return undefined;
      try {
        const { cycle } = factors(source.chargeTypeID);
        if (cycle === 1) return undefined;
        return { ...source, durationMs: Math.max(1, Math.round(Number(source.durationMs) * cycle)) };
      } catch (error) {
        api.log.warn(`NPC missile interval left alone: ${error && error.message}`);
        return undefined;
      }
    },
  });
}

function patches(api) {
  patchNpcMissiles(api);
}

function init(api) {
  host = { require: (target) => api.require(target) };
  api.provide("missile-rework", "1.0.0", {
    factors: (typeID) => factors(typeID),
    materialMultiplier: (typeID) => factors(typeID).damage,
  });
  // Scourge Light Missile stands for the rest in the log line.
  const sample = factors(210);
  api.log.info(sample.damage === 1 && sample.cycle === 1
    ? "missiles are the game's own (the rework is off, or Reverie Client Data has not been applied with it)"
    : `missiles deal ${sample.damage} times their damage and launchers take ${sample.cycle} times as long between shots`);
}

function dispose() {
  host = null;
}

module.exports = { patches, init, dispose, factors, _bind: (next) => { host = next; } };
