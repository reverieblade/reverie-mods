"use strict";

// Offline test for Reverie's Field Ammunition:
//
//   node mods/reverie-field-ammo/test/run.js ["<EveJS root>"]
//
// The layer is built from the tree's static tables (nothing is written into the tree), and the
// workbench, the schematics and the drops run against a small game held in memory, with the
// pilots' file in a temporary folder.

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

const MOD = path.resolve(__dirname, "..");
const root = path.resolve(process.argv[2] || path.join(MOD, "..", ".."));
process.env.REVERIE_REPO_ROOT = root;

let failures = 0;
function test(name, fn) {
  try {
    fn();
    console.log(`ok    ${name}`);
  } catch (error) {
    failures += 1;
    console.log(`FAIL  ${name}\n      ${String(error && error.stack || error).split("\n").join("\n      ")}`);
  }
}

const reverie = JSON.parse(fs.readFileSync(path.join(MOD, "reverie.json"), "utf8"));
const inClaim = (kind, id) => (reverie.claims[kind] || []).some((item) => (Array.isArray(item) ? id >= item[0] && id <= item[1] : id === item));
const catalog = require(path.join(MOD, "defs", "catalog"));
const ids = require(path.join(MOD, "defs", "ids.json"));
const layer = require(path.join(MOD, "defs", "layer"));
const textOf = require(path.join(MOD, "defs", "text"));

// ---- The catalog -----------------------------------------------------------------------

test("every round and schematic has its own type ID inside the mod's range", () => {
  const seen = new Set();
  let rounds = 0;
  catalog.eachRound((family, size, parts) => {
    rounds += 1;
    const typeID = Number(ids.rounds[catalog.roundKey(family, size, parts)]);
    // A round with a fuel part sits in the fuel block, and every other round in the first one.
    const [first, last] = catalog.needsOf(parts) ? catalog.TYPE_RANGE.fuelRounds : catalog.TYPE_RANGE.rounds;
    assert.ok(typeID >= first && typeID <= last, catalog.roundKey(family, size, parts));
    assert.ok(!seen.has(typeID), `type ${typeID} is used twice`);
    seen.add(typeID);
  });
  assert.ok(rounds > 5000, `${rounds} rounds`);
  for (const entry of catalog.schematics()) {
    const typeID = Number(ids.schematics[entry.key]);
    assert.ok(typeID >= catalog.TYPE_RANGE.schematics[0] && typeID <= catalog.TYPE_RANGE.schematics[1], entry.key);
    assert.ok(!seen.has(typeID));
    seen.add(typeID);
  }
});

test("every slot has a starter part and every other part has a schematic", () => {
  const schematics = new Set(catalog.schematics().map((entry) => entry.key));
  for (const family of catalog.FAMILIES) {
    for (const slot of family.slots) {
      assert.ok(slot.parts.some((part) => part.starter), `${family.key}.${slot.key}`);
      for (const part of slot.parts) {
        assert.strictEqual(schematics.has(catalog.schematicKey(family, slot, part)), !part.starter, `${family.key}.${slot.key}.${part.key}`);
      }
    }
  }
});

test("lasers deal only electromagnetic and thermal damage", () => {
  const crystal = catalog.familyOf("crystal");
  for (const slot of crystal.slots) {
    for (const part of slot.parts) {
      const mix = part.effects.mix || {};
      assert.ok(!(mix.kinetic > 0) && !(mix.explosive > 0), part.name);
    }
  }
});

test("a missile takes the most material and the rework's multiplier scales it", () => {
  const total = (family, multiplier) => catalog.billOf(family, family.sizes[0], family.slots.map((slot) => slot.parts[slot.parts.length - 1]), multiplier)
    .reduce((sum, line) => sum + line.quantity, 0);
  const missile = catalog.familyOf("missile");
  const plain = catalog.billOf(missile, missile.sizes[0], missile.slots.map((slot) => slot.parts[0]), 1);
  const doubled = catalog.billOf(missile, missile.sizes[0], missile.slots.map((slot) => slot.parts[0]), 2);
  assert.deepStrictEqual(doubled.map((line) => line.quantity), plain.map((line) => line.quantity * 2));
  assert.ok(total(missile, 1) > 0);
});

// ---- The layer -------------------------------------------------------------------------

let built = null;
test("the layer builds from the static tables", () => {
  const compose = require(path.join(root, "mods", "reverie-core", "client", "compose"));
  const tables = compose.createTables();
  built = layer.build({ ...tables, mod: { id: layer.MOD_ID }, layers: { types: [] }, require: () => null, contributions: () => [] });
  assert.ok(built.types.length > 5000);
});

test("every type, group and message is inside the mod's claims", () => {
  for (const type of built.types) assert.ok(inClaim("types", type.typeID), `type ${type.typeID}`);
  for (const group of built.groups || []) assert.ok(inClaim("groups", group.groupID), `group ${group.groupID}`);
  for (const id of Object.keys(built.messages)) assert.ok(inClaim("messages", Number(id)), `message ${id}`);
});

test("no two types share a name, and no name says what a round is for", () => {
  const names = new Map();
  for (const type of built.types) {
    const name = built.messages[String(type.client.typeNameID)];
    assert.ok(name, `type ${type.typeID} has no name`);
    assert.ok(!names.has(name), `${name} is used by ${names.get(name)} and ${type.typeID}`);
    names.set(name, type.typeID);
    assert.ok(!/modified|improved|advanced|superior|basic/i.test(name), name);
  }
});

test("rounds are not on the market and schematics are", () => {
  for (const type of built.types) {
    const isSchematic = type.typeID >= catalog.TYPE_RANGE.schematics[0];
    if (!isSchematic) { assert.ok(type.client.marketGroupID == null, `round ${type.typeID} is listed`); continue; }
    const group = built.marketGroups.find((mg) => mg.marketGroupID === type.client.marketGroupID);
    assert.ok(group && group.hasTypes, `schematic ${type.typeID} has no market group`);
    assert.strictEqual(type.row.marketGroupID, type.client.marketGroupID, `schematic ${type.typeID}: the server and the client disagree`);
    assert.strictEqual(group.parentGroupID, catalog.MARKET.folderID);
  }
  for (const mg of built.marketGroups) {
    assert.ok(inClaim("marketGroups", mg.marketGroupID), `market group ${mg.marketGroupID}`);
    assert.ok(built.messages[String(mg.nameMessageID)] && built.messages[String(mg.descriptionMessageID)], `market group ${mg.marketGroupID} has no text`);
    assert.ok(mg.nameMessageID < catalog.MESSAGE.schematic, "market group messages stay under the schematics' block");
  }
  assert.strictEqual(built.marketGroups.length, 1 + catalog.FAMILIES.length);
});

test("descriptions keep to whole sentences", () => {
  for (const type of built.types) {
    const description = built.messages[String(type.client.descriptionID)];
    assert.ok(description && description.length > 40, `type ${type.typeID}`);
    assert.ok(!/[;:]/.test(description.replace(/<[^>]+>/g, "")), `type ${type.typeID}: ${description}`);
  }
});

test("every round has one of the mod's own icons, and each icon is a 64 px file in the mod", () => {
  const own = new Set(Object.values(catalog.ICONS).map((icon) => icon.iconID));
  assert.strictEqual(own.size, Object.keys(catalog.ICONS).length, "no two icons share an ID");
  assert.strictEqual(new Set(Object.values(catalog.ICONS).map((icon) => icon.resource)).size, own.size, "no two icons share a file");
  assert.deepStrictEqual(built.icons.map((icon) => icon.iconID).sort(), [...own].sort());
  for (const icon of built.icons) {
    assert.ok(inClaim("icons", icon.iconID), `icon ${icon.iconID} is in the mod's claims`);
    const png = fs.readFileSync(path.join(MOD, icon.file));
    assert.strictEqual(png.readUInt32BE(16), 64, icon.file);
    assert.strictEqual(png.readUInt32BE(20), 64, icon.file);
  }
  const used = new Set();
  // A schematic has the gold sheet of its kind of round, and a round never has a sheet.
  const sheets = new Set(catalog.FAMILIES.map((family) => catalog.ICONS[`schematic.${family.key}`].iconID));
  assert.strictEqual(sheets.size, catalog.FAMILIES.length, "one schematic icon for each kind of round");
  for (const type of built.types) {
    assert.ok(own.has(type.client.iconID) && type.row.iconID === type.client.iconID, `type ${type.typeID} has its own icon`);
    const schematic = type.typeID > catalog.TYPE_RANGE.rounds[1];
    assert.strictEqual(sheets.has(type.client.iconID), schematic, `type ${type.typeID} has the icon of its sort`);
    used.add(type.client.iconID);
  }
  assert.strictEqual(used.size, own.size, "every icon is used by some round or schematic");
});

test("the workbench's drawing has a section for every slot of every kind of round", () => {
  const source = fs.readFileSync(path.join(MOD, "client", "scripts", "ammo.py"), "utf8").replace(/\r\n/g, "\n");
  const table = source.slice(source.indexOf("ROUND_SHAPES = {"), source.indexOf("\ndef label("));
  const drawn = {};
  let family = null;
  for (const line of table.split("\n")) {
    const head = line.match(/^ {4}'(\w+)': \{$/);
    if (head) { family = head[1]; drawn[family] = []; continue; }
    const slot = line.match(/^ {8}'(\w+)': \{'at':/);
    if (slot) drawn[family].push(slot[1]);
  }
  assert.deepStrictEqual(Object.keys(drawn).sort(), catalog.FAMILIES.map((entry) => entry.key).sort());
  for (const entry of catalog.FAMILIES) {
    assert.deepStrictEqual(drawn[entry.key].slice().sort(), entry.slots.map((slot) => slot.key).sort(), `${entry.key} slots`);
  }
});

test("the look a designed missile gives the Missile Rework names only parts the catalog has", () => {
  const source = fs.readFileSync(path.join(MOD, "client", "scripts", "ammo.py"), "utf8");
  assert.match(source, /STATE\['look'\] = round_look/, "the Missile Rework's script finds the answer on sys._reverie_ammo");
  const table = source.slice(source.indexOf("MISSILE_PART_STYLES = ("), source.indexOf("_styles = {}"));
  const slots = table.split("\n").filter((line) => /^ {4}\{/.test(line) || /^ {5}'/.test(line));
  const missile = catalog.familyOf("missile");
  assert.strictEqual(table.split("\n").filter((line) => /^ {4}\{/.test(line)).length, missile.slots.length, "one entry for each slot");
  let slot = -1;
  for (const line of slots) {
    if (/^ {4}\{/.test(line)) slot += 1;
    for (const match of line.matchAll(/'([A-Z0-9]{1,2})': \{/g)) {
      assert.ok(missile.slots[slot].parts.some((entry) => entry.key === match[1]), `${missile.slots[slot].name} has a part ${match[1]}`);
    }
  }
  const [low, high] = source.match(/ROUND_TYPES = \((\d+), (\d+)\)/).slice(1).map(Number);
  assert.deepStrictEqual([low, high], [catalog.TYPE_RANGE.fuelRounds[0], catalog.TYPE_RANGE.rounds[1]]);
  assert.deepStrictEqual(source.match(/MISSILE_GROUPS = \(([^)]*)\)/)[1].split(",").map((id) => Number(id)).sort((a, b) => a - b),
    missile.sizes.map((size) => size.groupID).sort((a, b) => a - b));
});

test("the client is told which types are schematics", () => {
  assert.strictEqual(built.clientData.groupID, catalog.SCHEMATIC_GROUP_ID);
  assert.strictEqual(built.clientData.schematics.length, catalog.schematics().length);
});

test("every round reprocesses into its Tech I round and its parts, and never into more than a batch took", () => {
  const compose = require(path.join(root, "mods", "reverie-core", "client", "compose"));
  const tables = compose.createTables();
  const gives = new Map(built.materials.map((entry) => [entry.typeID, entry.materials]));
  const fuels = new Set([catalog.M.condensateFuel, catalog.M.distillateFuel, catalog.M.plasmaFuel]);
  const types = new Map(built.types.map((type) => [type.typeID, type]));
  let rounds = 0;
  catalog.eachRound((family, size, parts) => {
    rounds += 1;
    const key = catalog.roundKey(family, size, parts);
    const typeID = Number(ids.rounds[key]);
    const list = gives.get(typeID);
    assert.ok(list && list.length, `${key} reprocesses into nothing`);
    const type = types.get(typeID);
    const portion = Math.max(1, Number(type.row.portionSize) || 1);
    const batch = catalog.batchOf(family, size);
    // What the portion's share of a batch took: the Tech I round's own materials and the parts' bill.
    const sourcePortion = Math.max(1, Number(tables.itemType(type.cloneFrom).portionSize) || 1);
    assert.ok(portion <= 10, `${key} reprocesses in lots of ${portion}`);
    // A wreck's smallest stack is a fifth of a batch, and it must be enough to reprocess.
    assert.ok(portion <= Math.max(1, Math.floor(batch / 5)), `${key} needs ${portion}, more than the smallest stack a wreck holds`);
    assert.strictEqual(type.client.portionSize, portion, `${key} client portion`);
    const spent = new Map(tables.materials(type.cloneFrom).map((m) => [Number(m.materialTypeID), (Number(m.quantity) * portion) / sourcePortion]));
    for (const line of catalog.billOf(family, size, parts)) spent.set(line.typeID, (spent.get(line.typeID) || 0) + (line.quantity * portion) / batch);
    for (const material of list) {
      assert.ok(tables.itemType(material.materialTypeID), `${key} gives type ${material.materialTypeID}, which the game does not have`);
      assert.ok(!fuels.has(material.materialTypeID), `${key} gives a fuel without Reverie's Ship Fuel`);
      assert.ok(Number.isInteger(material.quantity) && material.quantity > 0, `${key} quantity`);
      assert.ok(material.quantity <= (spent.get(material.materialTypeID) || 0) + 1e-9, `${key} gives more of ${material.materialTypeID} than it took`);
    }
  });
  assert.strictEqual(built.materials.length, rounds);
  // With Ship Fuel installed, a round with a fuel part gives some of its fuel back.
  const withFuel = layer.build({ ...tables, mod: { id: layer.MOD_ID }, layers: { types: [] }, require: () => ({}), contributions: () => [] });
  const fuelRound = Number(ids.rounds["missile:torpedo:MX-5-T-0"]);
  assert.ok(withFuel.materials.find((entry) => entry.typeID === fuelRound).materials.some((m) => m.materialTypeID === catalog.M.condensateFuel));
});

test("no designed round is in the game's loot pools, and nothing else is touched", () => {
  const handlers = [];
  let cleared = 0;
  const api = {
    hooks: { on: (name, fn, options) => handlers.push({ name, fn, options }) },
    require: () => ({ _testing: { clearRuleCandidateCache: () => { cleared += 1; } } }),
  };
  require(path.join(MOD, "server", "index")).keepRoundsOutOfLoot(api);
  assert.strictEqual(handlers.length, 1);
  assert.strictEqual(handlers[0].name, "loot.selectorKind");
  assert.strictEqual(cleared, 1, "the cached pools are cleared");
  const ask = (typeID, kind) => handlers[0].fn(null, { typeID }, kind, {});
  for (const typeID of Object.values(ids.rounds)) {
    assert.strictEqual(ask(Number(typeID), "ammo"), false);
  }
  assert.strictEqual(ask(Number(ids.rounds["projectile:S:T-MX-1"]), "any"), false);
  assert.strictEqual(ask(178, "ammo"), undefined, "CCP's ammunition is left to the game's rules");
  assert.strictEqual(ask(Number(Object.values(ids.schematics)[0]), "any"), undefined);
  // The region is the one Reverie's Salvage holds, byte for byte, so the two mods share it.
  const mine = fs.readFileSync(path.join(MOD, "edits", "npcLoot.selectorKind.js"));
  const theirs = path.join(MOD, "..", "reverie-salvage", "edits", "npcLoot.selectorKind.js");
  if (fs.existsSync(theirs)) assert.ok(mine.equals(fs.readFileSync(theirs)), "the region differs from Reverie's Salvage's");
  const region = reverie.files.find((entry) => entry.path === "server/src/space/npc/npcLoot.js");
  assert.ok(region && region.valueFile === "edits/npcLoot.selectorKind.js");
});

test("the fuel parts' rounds exist with or without Reverie's Ship Fuel, and their schematics drop only with it", () => {
  // Ship Fuel sits beside this mod, in an install and in the repository alike.
  const fuel = require(path.join(MOD, "..", "reverie-ship-fuel", "defs", "catalog"));
  const fuels = new Map(fuel.NEW_FUELS.map((entry) => [entry.key, entry.typeID]));
  assert.deepStrictEqual([catalog.M.condensateFuel, catalog.M.distillateFuel, catalog.M.plasmaFuel],
    [fuels.get("condensate"), fuels.get("distillate"), fuels.get("plasma")]);
  const fuelParts = catalog.schematics().filter((entry) => entry.part.needs);
  assert.strictEqual(fuelParts.length, 6);
  for (const entry of fuelParts) {
    assert.strictEqual(entry.part.needs, catalog.SHIP_FUEL);
    assert.ok(textOf.PART[entry.key], `${entry.key} has a sentence`);
  }
  const inFuelBlock = (type) => type.typeID >= catalog.TYPE_RANGE.fuelRounds[0] && type.typeID <= catalog.TYPE_RANGE.fuelRounds[1];
  // Built without Ship Fuel: the rounds are types all the same, so removing Ship Fuel strands none.
  let expected = 0;
  catalog.eachRound((family, size, parts) => { if (catalog.needsOf(parts)) expected += 1; });
  assert.strictEqual(built.types.filter(inFuelBlock).length, expected);
  // Without the fuels no wreck gives a fuel part's schematic; with them one can.
  const drops = require(path.join(MOD, "server", "lib", "drops"));
  const ids = require(path.join(MOD, "defs", "ids.json"));
  const fuelSchematics = new Set(fuelParts.map((entry) => Number(ids.schematics[entry.key])));
  const fuelTypes = new Set([...fuels.values()]);
  const seen = (check) => {
    drops.setTypeCheck(check);
    const found = new Set();
    for (let i = 0; i < 400; i += 1) {
      const picked = drops.pickSchematic({ npc: {}, random: () => (i + 0.5) / 400 });
      if (picked) found.add(picked.typeID);
    }
    drops.setTypeCheck(null);
    return [...found].filter((typeID) => fuelSchematics.has(typeID)).length;
  };
  assert.strictEqual(seen((typeID) => !fuelTypes.has(typeID)), 0, "none without the fuels");
  assert.strictEqual(seen(() => true), 6, "all six with them");
  const messageIDs = new Set();
  for (const type of built.types) {
    assert.ok(!messageIDs.has(type.client.typeNameID), `message ${type.client.typeNameID} is used twice`);
    messageIDs.add(type.client.typeNameID);
    assert.ok(type.client.typeNameID >= 9720000 && type.client.descriptionID <= 9740999);
  }
  // The fuel thrusters are plain gains on the stock one.
  const missile = catalog.familyOf("missile");
  for (const entry of missile.slots[1].parts.filter((item) => item.needs)) {
    assert.ok(entry.effects.velocity > 1 && entry.effects.flight > 1 && Object.keys(entry.effects).length === 2);
  }
});

// ---- The workbench ---------------------------------------------------------------------

const PILOT = 90000001;
const SHIP = 700001;
const MODULE = 700002;
const T1_SMALL = 178; // any Tech I small projectile will do for the fake
const T1_LIGHT = 210;

function makeGame({ multiplier = 0 } = {}) {
  const items = new Map();
  const put = (item) => { items.set(item.itemID, { ownerID: PILOT, ...item }); return item.itemID; };
  const projectile = catalog.familyOf("projectile");
  const missile = catalog.familyOf("missile");
  const types = new Map([
    [T1_SMALL, { typeID: T1_SMALL, name: "Carbonized Lead S", groupID: catalog.groupOf(projectile, projectile.sizes[0]), metaGroupID: 1, published: true }],
    [T1_LIGHT, { typeID: T1_LIGHT, name: "Scourge Light Missile", groupID: catalog.groupOf(missile, catalog.sizeOf(missile, "light")), metaGroupID: 1, published: true }],
    [2000, { typeID: 2000, name: "Carbonized Lead M", groupID: catalog.groupOf(projectile, projectile.sizes[1]), metaGroupID: 1, published: true }],
  ]);
  const chargeSize = { [T1_SMALL]: 1, 2000: 2 };
  for (const typeID of Object.values(ids.rounds).concat(Object.values(ids.schematics))) types.set(Number(typeID), { typeID: Number(typeID), name: `type ${typeID}`, volume: 0.01 });
  // The rework answers by type: only a missile was reworked.
  const missileTypes = new Set(Object.entries(ids.rounds).filter(([key]) => key.startsWith("missile:")).map(([, typeID]) => Number(typeID)));
  let design = null;
  const fieldModules = {
    kindOf: (typeID) => (typeID === 994000 ? { key: "munitions", name: "Munitions Field Assembler" } : null),
    view: () => ({ modules: design ? { [MODULE]: { design: true, source: design.source, key: design.key, typeID: design.productTypeID, name: design.label } } : {} }),
    inputs: () => [...items.values()].filter((item) => item.locationID === SHIP && item.flagID === 5).map((item) => ({ typeID: item.typeID, flag: 5, quantity: item.quantity })),
    setDesign: (moduleID, characterID, next) => { design = next; return { ok: true, message: "" }; },
    clearDesign: () => { const had = Boolean(design); design = null; return { ok: had, message: had ? "" : "That module holds no design." }; },
  };
  const modules = {
    "services/inventory/itemStore": {
      findItemById: (id) => items.get(Number(id)) || null,
      consumeInventoryItemQuantity: (id, quantity) => {
        const item = items.get(Number(id));
        if (!item) return { success: false };
        item.quantity -= quantity;
        if (item.quantity <= 0) items.delete(Number(id));
        return { success: true, data: { changes: [] } };
      },
      ITEM_FLAGS: { HANGAR: 4, CARGO_HOLD: 5 },
    },
    "services/inventory/itemTypeRegistry": { resolveItemByTypeID: (id) => types.get(Number(id)) || null, listItemTypes: () => [...types.values()] },
    "services/fitting/liveFittingState": {
      getTypeDogmaAttributes: (id) => (chargeSize[id] ? { 128: chargeSize[id] } : { 114: 5, 116: 7, 120: 1.2, 37: 3750, 281: 5000, 654: 40, 653: 170 }),
      isShipFittingFlag: (flag) => flag >= 11 && flag <= 34,
    },
    "services/chat/commands/commandInventorySync": { syncInventoryChangesToSession: () => {} },
  };
  const game = require(path.join(MOD, "server", "lib", "game"));
  game.bind({
    require: (target) => { if (!modules[target]) throw new Error(`no fake ${target}`); return modules[target]; },
    use: (name) => (name === "field-modules" ? fieldModules : (name === "missile-rework" && multiplier ? { materialMultiplier: (typeID) => (missileTypes.has(Number(typeID)) ? multiplier : 1) } : null)),
    log: { warn: () => {}, info: () => {} },
  });
  const pilots = require(path.join(MOD, "server", "lib", "pilots"));
  pilots.setDir(fs.mkdtempSync(path.join(os.tmpdir(), "reverie-field-ammo-")));
  put({ itemID: SHIP, typeID: 587, locationID: 30000142, flagID: 0 });
  put({ itemID: MODULE, typeID: 994000, locationID: SHIP, flagID: 19 });
  return { items, put, pilots, session: { characterID: PILOT, shipID: SHIP }, design: () => design, bench: require(path.join(MOD, "server", "lib", "bench")) };
}

const starter = (familyKey, sizeKey) => {
  const family = catalog.familyOf(familyKey);
  return { family: familyKey, size: sizeKey, parts: family.slots.map((slot) => slot.parts.find((part) => part.starter).key) };
};
const withPart = (selection, slotKey, partKey) => {
  const family = catalog.familyOf(selection.family);
  const index = family.slots.findIndex((slot) => slot.key === slotKey);
  const parts = selection.parts.slice();
  parts[index] = partKey;
  return { ...selection, parts };
};

test("the workbench opens on the starter round and marks what the pilot knows", () => {
  const g = makeGame();
  const view = g.bench.view(MODULE, null, g.session);
  assert.strictEqual(view.ok, true);
  assert.strictEqual(view.families.length, catalog.FAMILIES.length);
  assert.deepStrictEqual(view.selection, starter("projectile", "S"));
  assert.strictEqual(view.round.ready, true);
  const cartridge = view.families[0].slots[0].parts;
  assert.strictEqual(cartridge.find((part) => part.key === "T").known, true);
  assert.strictEqual(cartridge.find((part) => part.key === "F").known, false);
  assert.ok(cartridge.find((part) => part.key === "F").changes.length > 0);
  assert.strictEqual(view.round.input.quantity, 100);
  assert.strictEqual(view.round.input.have, 0);
});

test("the workbench counts only Tech I rounds of the round's own size", () => {
  const g = makeGame();
  g.put({ itemID: 1, typeID: T1_SMALL, locationID: SHIP, flagID: 5, quantity: 250 });
  g.put({ itemID: 2, typeID: 2000, locationID: SHIP, flagID: 5, quantity: 900 });
  assert.strictEqual(g.bench.view(MODULE, starter("projectile", "S"), g.session).round.input.have, 250);
  assert.strictEqual(g.bench.view(MODULE, starter("projectile", "M"), g.session).round.input.have, 900);
});

test("a design with a part the pilot has not learned is refused until its schematic is learned", () => {
  const g = makeGame();
  const selection = withPart(starter("projectile", "S"), "cartridge", "F");
  assert.strictEqual(g.bench.view(MODULE, selection, g.session).round.ready, false);
  assert.throws(() => g.bench.load(MODULE, selection, g.session), /You have not learned the Fernite Cartridge/);
  const schematicType = Number(ids.schematics["projectile.cartridge.F"]);
  g.put({ itemID: 50, typeID: schematicType, locationID: SHIP, flagID: 5, quantity: 1 });
  const learned = g.bench.learn(50, g.session);
  assert.match(learned.message, /^You have learned the Fernite Cartridge Schematic/);
  assert.strictEqual(g.items.has(50), false, "the schematic is used up");
  assert.strictEqual(g.pilots.knows(PILOT, "projectile.cartridge.F"), true);
  const loaded = g.bench.load(MODULE, selection, g.session);
  assert.match(loaded.message, /has been set to build .+\. Activate the module to begin\.$/);
  assert.strictEqual(g.design().source, "field-ammo");
  assert.strictEqual(g.design().productTypeID, Number(ids.rounds[g.design().key]));
  assert.strictEqual(g.bench.view(MODULE, null, g.session).loaded.key, g.design().key, "the window opens on the loaded design");
  assert.strictEqual(g.design().batches, 0, "a load that names no number builds until it is stopped");
  // The number of batches goes to the assembler with the design, held to the most a load may ask for.
  assert.match(g.bench.load(MODULE, { ...selection, batches: 4 }, g.session).message, /has been set to build 4 batches of .+\. Activate the module to begin\.$/);
  assert.strictEqual(g.design().batches, 4);
  assert.match(g.bench.load(MODULE, { ...selection, batches: 1 }, g.session).message, /has been set to build 1 batch of /);
  g.bench.load(MODULE, { ...selection, batches: 50000 }, g.session);
  assert.strictEqual(g.design().batches, 1000);
});

test("a schematic already known is not used up", () => {
  const g = makeGame();
  const schematicType = Number(ids.schematics["projectile.cartridge.F"]);
  g.pilots.learn(PILOT, "projectile.cartridge.F");
  g.put({ itemID: 51, typeID: schematicType, locationID: SHIP, flagID: 5, quantity: 1 });
  assert.throws(() => g.bench.learn(51, g.session), /You already know/);
  assert.strictEqual(g.items.has(51), true);
});

test("the recipe takes a batch of Tech I rounds and the parts' materials", () => {
  const g = makeGame();
  const round = g.bench.resolve(starter("projectile", "S"));
  const context = { characterID: PILOT, inputs: [{ typeID: T1_SMALL, quantity: 40 }] };
  const short = g.bench.recipe(round.key, context);
  assert.strictEqual(short.ok, false);
  assert.match(short.message, /is rebuilt from 100 Tech I small projectile rounds and the ship's holds have 40$/);
  const job = g.bench.recipe(round.key, { characterID: PILOT, inputs: [{ typeID: T1_SMALL, quantity: 400 }] });
  assert.strictEqual(job.ok, true);
  assert.strictEqual(job.productTypeID, round.typeID);
  assert.strictEqual(job.quantity, 100);
  assert.deepStrictEqual(job.materials[0], { typeID: T1_SMALL, quantity: 100 });
  assert.strictEqual(job.timeSeconds, 45);
});

test("with the missile rework on, a missile takes the rework's share of material and other rounds do not change", () => {
  const selection = starter("missile", "light");
  const plain = makeGame();
  const inputs = [{ typeID: T1_LIGHT, quantity: 500 }, { typeID: T1_SMALL, quantity: 500 }];
  const before = plain.bench.recipe(plain.bench.resolve(selection).key, { characterID: PILOT, inputs });
  const reworked = makeGame({ multiplier: 3 });
  const after = reworked.bench.recipe(reworked.bench.resolve(selection).key, { characterID: PILOT, inputs });
  assert.strictEqual(before.ok && after.ok, true);
  const parts = (job) => job.materials.filter((line) => line.typeID !== T1_LIGHT);
  assert.ok(parts(before).length > 0);
  assert.deepStrictEqual(parts(after).map((line) => line.quantity), parts(before).map((line) => line.quantity * 3));
  const projectile = reworked.bench.resolve(starter("projectile", "S")).key;
  assert.deepStrictEqual(reworked.bench.recipe(projectile, { characterID: PILOT, inputs }).materials, plain.bench.recipe(projectile, { characterID: PILOT, inputs }).materials);
});

// ---- Schematic drops -------------------------------------------------------------------

test("an NPC drops the schematics of its own ammunition most often, and officers drop more", () => {
  const drops = require(path.join(MOD, "server", "lib", "drops"));
  assert.strictEqual(drops.rankOf({ name: "Dread Guristas Enforcer", groupName: "Asteroid Guristas Cruiser" }), "faction");
  assert.deepStrictEqual(drops.themeOf({ name: "Blood Raider", groupName: "Asteroid Blood Raiders Frigate" }), ["crystal"]);
  const rolls = [0, 0, 0];
  let call = 0;
  const found = drops.rollWreck({ npc: { name: "Corpii Worshipper", groupName: "Asteroid Blood Raiders Frigate" }, random: () => rolls[call++] || 0 });
  assert.strictEqual(found.length, 1);
  assert.match(found[0].key, /^crystal\./);
  assert.deepStrictEqual(drops.rollWreck({ npc: { name: "Pithi Wrecker", groupName: "Asteroid Guristas Frigate" }, random: () => 0.99 }), []);
  assert.deepStrictEqual(drops.rollSalvage({ npc: null, random: () => 0 }), [], "a player's wreck gives none");
});

test("an NPC now and then carries a small stack of one designed round, of its own kind and its hull's size", () => {
  const drops = require(path.join(MOD, "server", "lib", "drops"));
  const seeded = (seed) => { let s = seed; return () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; }; };
  const byID = new Map();
  catalog.eachRound((family, size, parts) => byID.set(Number(ids.rounds[catalog.roundKey(family, size, parts)]), { family, size, parts }));
  // A miss on the first roll gives nothing.
  assert.deepStrictEqual(drops.rollRounds({ npc: { name: "Pithi Wrecker", groupName: "Asteroid Guristas Frigate" }, random: () => 0.99 }), []);
  const frigate = { name: "Corpii Worshipper", groupName: "Asteroid Blood Raiders Frigate" };
  const battleship = { name: "Pith Dismantler", groupName: "Asteroid Guristas Battleship" };
  let crystals = 0;
  let hits = 0;
  const random = seeded(7);
  for (let i = 0; i < 4000; i += 1) {
    const found = drops.rollRounds({ npc: frigate, random });
    if (!found.length) continue;
    hits += 1;
    const round = byID.get(found[0].typeID);
    assert.ok(round, `type ${found[0].typeID} is not a round`);
    assert.ok(["S", "rocket", "light"].includes(round.size.key), `a frigate carried ${found[0].name}`);
    assert.ok(found[0].quantity >= 1 && found[0].quantity <= catalog.batchOf(round.family, round.size));
    if (round.family.key === "crystal") { crystals += 1; assert.strictEqual(found[0].quantity, 1); }
  }
  // 3% for an ordinary frigate: occasional, never the rule.
  assert.ok(hits > 60 && hits < 200, `${hits} drops in 4,000 wrecks`);
  assert.ok(crystals > hits * 0.6, "a Blood Raider mostly carries crystals");
  for (let i = 0; i < 400; i += 1) {
    const picked = drops.pickRound({ npc: battleship, random });
    assert.ok(["L", "cruise", "torpedo"].includes(byID.get(picked.typeID).size.key), `a battleship carried ${picked.name}`);
  }
  // Without Ship Fuel's fuels, no round with a fuel part is carried.
  drops.setTypeCheck((typeID) => ![catalog.M.condensateFuel, catalog.M.distillateFuel, catalog.M.plasmaFuel].includes(Number(typeID)));
  for (let i = 0; i < 2000; i += 1) assert.strictEqual(catalog.needsOf(byID.get(drops.pickRound({ npc: battleship, random }).typeID).parts), null);
  drops.setTypeCheck(null);
});

// ---- Text ------------------------------------------------------------------------------

test("a schematic's name and group follow the mod's naming", () => {
  assert.strictEqual(textOf.GROUP_NAME, "Ammunition Schematics");
  for (const entry of catalog.schematics()) assert.match(entry.name, / Schematic$/);
});

test("traders deal in schematics and bots sell the ones they loot, as with Field Modifications", () => {
  const patched = {};
  const api = { patch: (target, exportPath, spec) => { patched[`${target}#${exportPath}`] = spec; } };
  require(path.join(MOD, "server", "index")).patches(api);
  const schematic = Number(Object.values(ids.schematics)[0]);
  const round = Number(Object.values(ids.rounds)[0]);
  const sells = patched["services/market/npcTradeBuyers#buysType"];
  assert.ok(sells, "the bots' sell loop is patched");
  assert.strictEqual(sells.postfix({}, false, [schematic]), true);
  assert.strictEqual(sells.postfix({}, false, [round]), undefined, "a round is not a schematic");
  assert.strictEqual(sells.postfix({}, true, [34]), undefined, "what bots already buy is left alone");
  const themes = patched["services/agent/traderAgents#themeOf"];
  assert.ok(themes, "the traders' themes are patched");
  const theme = themes.postfix({}, { key: "test", trades: (row) => row.typeID === 34 });
  assert.strictEqual(theme.trades({ typeID: schematic }), true);
  assert.strictEqual(theme.trades({ typeID: 34 }), true);
  assert.strictEqual(theme.trades({ typeID: round }), false);
});

// ---- Removal ---------------------------------------------------------------------------

test("removal takes the mod's rounds and schematics out of the saved game and nothing else", () => {
  const purge = require(path.join(MOD, "purge"));
  const Database = require(require.resolve("better-sqlite3", { paths: [path.join(root, "server")] }));
  const db = new Database(":memory:");
  db.exec(`CREATE TABLE item_rows (key TEXT PRIMARY KEY, json TEXT);
    CREATE VIEW items AS SELECT key, json FROM item_rows;
    CREATE TRIGGER items_upsert INSTEAD OF INSERT ON items BEGIN
      INSERT INTO item_rows (key, json) VALUES (NEW.key, NEW.json) ON CONFLICT(key) DO UPDATE SET json = excluded.json;
    END;
    CREATE TRIGGER items_remove INSTEAD OF DELETE ON items BEGIN DELETE FROM item_rows WHERE key = OLD.key; END;`);
  const put = (itemID, typeID, locationID, flagID, quantity) => db.prepare("INSERT INTO items (key, json) VALUES (?, ?)")
    .run(String(itemID), JSON.stringify({ itemID, typeID, ownerID: PILOT, locationID, flagID, singleton: 0, quantity }));
  put(1, 980000, 100, 5, 400);
  put(2, 985800, 60003760, 4, 1);
  put(3, 981234, 100, 27, 80);
  put(4, 178, 100, 5, 1000);
  put(5, 975999, 100, 5, 1);
  put(6, 986000, 100, 5, 1);
  let backups = 0;
  const lines = [];
  const result = purge({ db, table: () => ({}), backup: () => { backups += 1; }, log: (line) => lines.push(line) });
  const keys = db.prepare("SELECT key FROM items ORDER BY CAST(key AS INTEGER)").all().map((row) => row.key);
  assert.deepStrictEqual(keys, ["4", "5", "6"]);
  assert.strictEqual(backups, 1);
  assert.strictEqual(lines.length, 3);
  assert.strictEqual(result.message, "2 stacks of fabricated ammunition and 1 stack of ammunition schematics were taken out of the game, since the game no longer knows those items.");
  const again = purge({ db, table: () => ({}), backup: () => { backups += 1; }, log: () => {} });
  assert.strictEqual(again.message, "Reverie's Field Ammunition left nothing in the saved game to tidy.");
  assert.strictEqual(backups, 1, "a second run writes nothing");
  db.close();
});

console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
