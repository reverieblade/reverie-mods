"use strict";

// Survey probes and the Expedition Survey Probe Launcher in NPC loot (doc/REVERIE_EXPLORATION.md,
// "NPC loot"). The user asked for it on 2026-12-08: "add launchers and probes to the loot tables
// so they can drop occasionally. Less common than an ammo drop." Reverie's Field Ammunition drops
// a round from 3 wrecks in 100, so a stack of probes is found in 1.5 in 100 and the launcher in
// 1 in 200. Both chances are settings (probeLootPercent, launcherLootPercent), and 0 turns
// either off.
//
// Only while the type layer is on, so a type the server does not know never drops.

const { number, layerData } = require("./game");
const family = require("./family");

const PROBE_STACK = Object.freeze([2, 6]);

// What one NPC's loot gains: [] or [{ typeID, quantity }, ...]. source: { random }.
function roll(source = {}) {
  if (!layerData()) return [];
  const random = typeof source.random === "function" ? source.random : Math.random;
  const drops = [];
  const probeChance = number("probeLootPercent", 1.5, 0, 100) / 100;
  if (probeChance > 0 && random() < probeChance) {
    const probes = family.probes();
    const probe = probes[Math.min(probes.length - 1, Math.floor(random() * probes.length))];
    const quantity = PROBE_STACK[0] + Math.floor(random() * (PROBE_STACK[1] - PROBE_STACK[0] + 1));
    drops.push({ typeID: probe.typeID, quantity });
  }
  const launcherChance = number("launcherLootPercent", 0.5, 0, 100) / 100;
  if (launcherChance > 0 && random() < launcherChance) {
    drops.push({ typeID: family.launchers()[0].typeID, quantity: 1 });
  }
  return drops;
}

module.exports = { roll, PROBE_STACK };
