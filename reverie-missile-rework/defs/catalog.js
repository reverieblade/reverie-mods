"use strict";

// Reverie's Missile Rework: what it changes and by how much (doc/REVERIE_MISSILES.md).
//
// Launchers cycle more slowly, every missile deals more damage, and a missile takes more material
// to build by the same factor as its damage. The factors are settings (server/defaults.json, the
// launcher's Configure form) and are written into the type layer, so they change when Reverie
// Client Data is applied again.
//
// Each reworked missile carries the two factors it was built with as attributes of its own, so
// the server reads what is really in the game's data and never a setting that has moved on since.

const MOD_ID = "reverie-missile-rework";

const ATTR = Object.freeze({
  speed: 51, em: 114, explosive: 116, kinetic: 117, thermal: 118,
  // The mod's own, on every reworked missile: how many times its damage and material, and how
  // many times its launcher's cycle.
  damageFactor: 7940,
  cycleFactor: 7941,
  template: 64, // damageMultiplier, whose client record the two are copied from
});
const DAMAGE_ATTRIBUTES = Object.freeze([ATTR.em, ATTR.explosive, ATTR.kinetic, ATTR.thermal]);

const MESSAGE = Object.freeze({ damageFactor: 9716000, damageFactorTip: 9716001, cycleFactor: 9716002, cycleFactorTip: 9716003 });

// Every launcher a ship can fit. Defender, bomb, probe and structure launchers are left alone.
const LAUNCHER_GROUPS = Object.freeze([506, 507, 508, 509, 510, 511, 771, 1245, 1673, 524, 1674]);
// What those launchers fire: rockets to XL cruise missiles, Tech II and auto-targeting included.
const MISSILE_GROUPS = Object.freeze([
  387, 384, 772, 385, 386, 89, 476, 1019, 1010,
  648, 653, 654, 655, 656, 657, 1677, 1678,
  394, 395, 396,
]);
const BLUEPRINT_CATEGORY_ID = 9;

const DEFAULTS = Object.freeze({ enabled: true, damageMultiplier: 6, cycleTimeMultiplier: 4 });
const LIMITS = Object.freeze({ damageMultiplier: [1, 50], cycleTimeMultiplier: [1, 20] });

const numberIn = (value, [low, high], fallback) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(high, Math.max(low, n)) : fallback;
};

// The factors a set of settings asks for. -> { enabled, damage, cycle }
function factorsFrom(prefs = {}) {
  const off = prefs.enabled === false || /^(false|0|no|off)$/i.test(String(prefs.enabled).trim());
  return {
    enabled: !off,
    damage: numberIn(prefs.damageMultiplier, LIMITS.damageMultiplier, DEFAULTS.damageMultiplier),
    cycle: numberIn(prefs.cycleTimeMultiplier, LIMITS.cycleTimeMultiplier, DEFAULTS.cycleTimeMultiplier),
  };
}

// Whether missiles get the mod's look (client/scripts/missiles.py). It is its own setting, so the
// look can be kept with the numbers turned off, or the numbers without the look.
function lookFrom(prefs = {}) {
  return { enabled: !(prefs.newLook === false || /^(false|0|no|off)$/i.test(String(prefs.newLook).trim())) };
}

const round = (value, digits = 3) => Number(Number(value).toFixed(digits));

module.exports = {
  MOD_ID, ATTR, DAMAGE_ATTRIBUTES, MESSAGE, LAUNCHER_GROUPS, MISSILE_GROUPS, BLUEPRINT_CATEGORY_ID, DEFAULTS, LIMITS,
  factorsFrom, lookFrom, round,
};
