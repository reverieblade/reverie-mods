"use strict";

// Runs inside the test install (test/run.js) with the type layer off: composes the type layer
// from the installed mods and saves it, as a client patch would, so the next server process
// starts with the mod's types in the layer. Also checks the mod's own part of the layer.

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const core = globalThis[Symbol.for("reverie.core")];
const compose = require(path.join(core.paths.modsDir, "reverie-core", "client", "compose"));
const family = require(path.join(__dirname, "..", "server", "lib", "family"));
const MOD_ID = "reverie-exploration";

try {
  const { layer, errors } = compose.compose();
  assert.deepStrictEqual(errors, []);
  const types = layer.types.filter((type) => type.mod === MOD_ID);
  assert.deepStrictEqual([family.probes().length, family.dataTypes().length, family.launchers().length, family.blueprints().length], [6, 11, 1, 7]);
  assert.strictEqual(types.length, 25, `${types.length} types, not 25`);
  const icons = new Map(layer.icons.filter((icon) => icon.mod === MOD_ID).map((icon) => [Number(icon.iconID), icon]));
  for (const icon of icons.values()) assert.ok(fs.existsSync(path.join(core.paths.repoRoot, ...icon.file.split("/"))), `${icon.file} is missing`);
  for (const type of types) {
    assert.ok(type.row.name && type.client, `${type.typeID} has no name`);
    assert.ok(family.isModType(type.typeID), `${type.typeID} is outside the mod's range`);
  }
  for (const entry of [...family.probes(), ...family.dataTypes()]) assert.ok(icons.has(Number(entry.icon.iconID)), `${entry.name} has no icon`);
  assert.strictEqual(layer.marketGroups.filter((group) => group.mod === MOD_ID).length, 1);
  const ownStock = layer.marketStock.filter((entry) => entry.mod === MOD_ID);
  const stock = ownStock.filter((entry) => !entry.at).map((entry) => entry.typeID).sort();
  assert.deepStrictEqual(stock, family.blueprints().map((blueprint) => blueprint.typeID).sort());
  // The launcher and the four probes a new pilot can use at once are sold at school stations.
  const schoolStock = ownStock.filter((entry) => entry.at === "schools").map((entry) => entry.typeID).sort();
  assert.deepStrictEqual(schoolStock, [
    ...family.probes().filter((probe) => family.SCHOOL_PROBES.includes(probe.key)).map((probe) => probe.typeID),
    ...family.launchers().map((launcher) => launcher.typeID),
  ].sort());
  assert.strictEqual(schoolStock.length, 5);
  assert.strictEqual(layer.blueprints.filter((blueprint) => blueprint.mod === MOD_ID).length, 7);
  // The six kinds of data are data to Reverie's Data, and the core bids for each in every system.
  const dataTypes = layer.types.filter((type) => type.mod === "reverie-data").length;
  assert.ok(dataTypes > 0, "Reverie's Data is not in the layer");
  for (const entry of family.dataTypes()) {
    assert.deepStrictEqual(layer.marketBids.find((bid) => bid.typeID === entry.typeID), { typeID: entry.typeID, price: entry.bid, at: "systems", mod: MOD_ID }, `${entry.name} has no bid in the layer`);
  }
  assert.ok(layer.clientData["reverie-data"].partners.types.includes(family.dataTypes()[0].typeID), "survey data is not named as data");
  compose.save(layer);
  console.log(`ok    the type layer composes from ${layer.mods.map((mod) => mod.id).join(", ")} with ${types.length} types of the mod's`);
  process.exit(0);
} catch (error) {
  console.log(`FAIL  the type layer was not composed\n      ${String(error && error.stack || error).split("\n").join("\n      ")}`);
  process.exit(1);
}
