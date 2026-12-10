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
const MOD_ID = "reverie-data";

try {
  const { layer, errors } = compose.compose();
  assert.deepStrictEqual(errors, []);
  const types = layer.types.filter((type) => type.mod === MOD_ID);
  const expected = 1 + family.chips().length + family.extensions().length + family.blueprints().length;
  assert.strictEqual(types.length, expected, `${types.length} types, not ${expected}`);
  const icons = new Map(layer.icons.filter((icon) => icon.mod === MOD_ID).map((icon) => [Number(icon.iconID), icon]));
  for (const icon of icons.values()) assert.ok(fs.existsSync(path.join(core.paths.repoRoot, ...icon.file.split("/"))), `${icon.file} is missing`);
  for (const type of types) {
    assert.ok(icons.has(Number(type.client.iconID)) || Number(type.client.iconID) > 0, `${type.typeID} has no icon`);
    assert.ok(type.row.name && type.client, `${type.typeID} has no name`);
  }
  assert.strictEqual(layer.marketGroups.filter((group) => group.mod === MOD_ID).length, 3);
  // The three data kinds the game keeps off the market are given a market group, so the client
  // offers to sell them.
  const listed = new Map(layer.typeEdits.map((edit) => [Number(edit.typeID), edit]));
  for (const typeID of [2900, 19730, 28827]) {
    const edit = listed.get(typeID);
    assert.ok(edit, `type ${typeID} is given no market group`);
    assert.strictEqual(edit.client.marketGroupID, 20);
    assert.strictEqual(edit.row.marketGroupID, 20);
  }
  const stock = layer.marketStock.filter((entry) => entry.mod === MOD_ID).map((entry) => entry.typeID);
  for (const chip of family.chips()) assert.ok(stock.includes(chip.typeID), `${chip.name} is not stocked`);
  for (const blueprint of family.blueprints()) {
    assert.strictEqual(stock.includes(blueprint.typeID), blueprint.techLevel === 1, `blueprint ${blueprint.typeID} stock is wrong`);
  }
  assert.strictEqual(layer.blueprints.filter((blueprint) => blueprint.mod === MOD_ID).length, family.blueprints().length);
  compose.save(layer);
  console.log(`ok    the type layer composes from ${layer.mods.map((mod) => mod.id).join(", ")} with ${types.length} types of the mod's`);
  process.exit(0);
} catch (error) {
  console.log(`FAIL  the type layer was not composed\n      ${String(error && error.stack || error).split("\n").join("\n      ")}`);
  process.exit(1);
}
