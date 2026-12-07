"use strict";

// Offline test for Reverie's Missile Rework:
//
//   node mods/reverie-missile-rework/test/run.js ["<EveJS root>"]
//
// The layer is built from the tree's static tables (nothing is written into the tree), with the
// missiles of Reverie's Field Ammunition beside CCP's when that mod is in the same mods folder.

const assert = require("assert");
const fs = require("fs");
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
const layer = require(path.join(MOD, "defs", "layer"));
const defaults = JSON.parse(fs.readFileSync(path.join(MOD, "server", "defaults.json"), "utf8"));
const { ATTR } = catalog;

const LIGHT_LAUNCHER = 499;
const SCOURGE_LIGHT = 210;
const SCOURGE_LIGHT_BLUEPRINT = 811;

test("the settings give the factors, within their limits, and can turn the rework off", () => {
  assert.deepStrictEqual(catalog.factorsFrom(defaults), { enabled: true, damage: 6, cycle: 4 });
  assert.deepStrictEqual(catalog.factorsFrom({ damageMultiplier: 900, cycleTimeMultiplier: 0.1 }), { enabled: true, damage: 50, cycle: 1 });
  assert.strictEqual(catalog.factorsFrom({ enabled: false }).enabled, false);
  assert.strictEqual(catalog.factorsFrom({ enabled: "off" }).enabled, false);
});

test("the look is a setting of its own, on unless turned off, and its script is listed", () => {
  assert.deepStrictEqual(catalog.lookFrom(defaults), { enabled: true });
  assert.deepStrictEqual(catalog.lookFrom({}), { enabled: true });
  assert.deepStrictEqual(catalog.lookFrom({ newLook: false }), { enabled: false });
  assert.deepStrictEqual(catalog.lookFrom({ newLook: "off" }), { enabled: false });
  for (const script of reverie.client.scripts) assert.ok(fs.existsSync(path.join(MOD, script)), script);
  const source = fs.readFileSync(path.join(MOD, "client", "scripts", "missiles.py"), "utf8");
  assert.ok(!/[^\x00-\x7f]/.test(source), "the script is plain ASCII");
  assert.match(source, /LOOK\['enabled'\] = False/, "no look in the data turns it off");
  // Warheads are recycled with the last missile's colours, so they are dressed at every launch.
  assert.match(source, /orig\['Start'\] = cls\.Start\.im_func/, "MissileGraphics.Start is wrapped");
  assert.match(source, /sys\._reverie_missiles\['launched'\]\(self\)/, "the wrapper looks its function up at the call");
  for (const key of ["glowSize", "glowBright", "trail", "trailLength", "trailWidth", "trailPoints", "trailMost"]) {
    assert.match(source, new RegExp(`'${key}': `), `LOOK has ${key}`);
  }
  // The look is sized per missile class, from the heavy missile's numbers and never a model's own.
  for (const name of ["rocket", "light", "heavyassault", "heavy", "cruise", "torpedo", "citadelcruise", "citadeltorpedo"]) {
    assert.match(source, new RegExp(`'${name}': [0-9.]+`), `${name} has a class size`);
  }
  assert.match(source, /'heavy': 1\.0,/, "a heavy missile is the reference size");
  // One charge is one missile: the launcher wrapper's warhead count is put back to 1.
  assert.match(source, /orig\['TurretInit'\] = cls\.__init__\.im_func/, "MissileTurretWrapper.__init__ is wrapped");
  assert.match(source, /wrapper\.warheadCount = 1/, "a launcher sends one warhead");
  assert.match(source, /was = measured\('flame', was, size\)/, "the exhaust is built from the reference");
  assert.match(source, /was = measured\('smoke', was, size\)/, "the smoke is built from the reference");
});

let tables = null;
let built = null;
let edited = null;
let ammo = null;
test("the layer builds from the static tables", () => {
  const compose = require(path.join(root, "mods", "reverie-core", "client", "compose"));
  tables = compose.createTables();
  const ctx = { ...tables, mod: { id: layer.MOD_ID }, layers: { types: [] }, require: () => null, contributions: () => [] };
  built = layer.build(ctx);
  const ammoLayer = path.join(MOD, "..", "reverie-field-ammo", "defs", "layer.js");
  if (fs.existsSync(ammoLayer)) ammo = require(ammoLayer).build(ctx);
  edited = layer.after({ ...ctx, layers: { types: ammo ? ammo.types : [] } });
  assert.strictEqual(built.attributes.length, 2);
  assert.deepStrictEqual(built.clientData.look, { enabled: true });
  assert.ok(edited.typeEdits.length > 300, `${edited.typeEdits.length} edits`);
});

test("the mod's attributes and messages are inside its claims, and CCP has no such attribute", () => {
  for (const attribute of built.attributes) {
    assert.ok(inClaim("attributes", attribute.attributeID), `attribute ${attribute.attributeID}`);
    assert.strictEqual(tables.attributeType(attribute.attributeID), null);
    assert.strictEqual(attribute.server.published, false);
  }
  for (const id of Object.keys(built.messages)) assert.ok(inClaim("messages", Number(id)), `message ${id}`);
});

const editOf = (typeID) => edited.typeEdits.find((edit) => edit.typeID === typeID);
const rawAttribute = (typeID, id) => Number(tables.typeDogma(typeID).attributes[String(id)]);

test("a launcher takes four times as long between shots and nothing else about it changes", () => {
  const edit = editOf(LIGHT_LAUNCHER);
  assert.deepStrictEqual(edit.dogma.setAttributes, { [ATTR.speed]: rawAttribute(LIGHT_LAUNCHER, ATTR.speed) * 4 });
  assert.strictEqual(edit.client, undefined);
});

test("a missile deals six times its damage, costs six times as much and carries its factors", () => {
  const edit = editOf(SCOURGE_LIGHT);
  assert.strictEqual(edit.dogma.setAttributes[ATTR.kinetic], rawAttribute(SCOURGE_LIGHT, ATTR.kinetic) * 6);
  assert.strictEqual(edit.dogma.setAttributes[ATTR.em], undefined, "a damage type it does not deal stays absent");
  assert.strictEqual(edit.dogma.setAttributes[ATTR.damageFactor], 6);
  assert.strictEqual(edit.dogma.setAttributes[ATTR.cycleFactor], 4);
  assert.strictEqual(edit.row.basePrice, Number(tables.itemType(SCOURGE_LIGHT).basePrice) * 6);
  assert.strictEqual(edit.client.basePrice, edit.row.basePrice);
});

test("every edit is to a type in a group the mod lists, and none is a defender, a bomb or a structure missile", () => {
  const listed = new Set(reverie.edits.groups);
  const ammoRows = new Map(((ammo && ammo.types) || []).map((type) => [type.typeID, type.row]));
  for (const edit of edited.typeEdits) {
    const row = tables.itemType(edit.typeID) || ammoRows.get(edit.typeID);
    assert.ok(row, `type ${edit.typeID}`);
    assert.ok(listed.has(Number(row.groupID)), `type ${edit.typeID} is in group ${row.groupID}`);
    assert.ok(![88, 90, 1158, 1546, 1547, 1548].includes(Number(row.groupID)), `type ${edit.typeID}`);
  }
  for (const groupID of catalog.LAUNCHER_GROUPS.concat(catalog.MISSILE_GROUPS)) assert.ok(listed.has(groupID), `group ${groupID}`);
});

test("a missile blueprint takes six times the material for the same run", () => {
  const edit = edited.blueprintEdits.find((entry) => entry.blueprintTypeID === SCOURGE_LIGHT_BLUEPRINT);
  const before = tables.blueprint(SCOURGE_LIGHT_BLUEPRINT).activities.manufacturing;
  assert.deepStrictEqual(edit.activities.manufacturing.materials.map((m) => m.quantity), before.materials.map((m) => m.quantity * 6));
  assert.deepStrictEqual(edit.activities.manufacturing.products, before.products);
  assert.strictEqual(edit.activities.manufacturing.time, before.time);
  const listed = new Set(reverie.edits.groups);
  for (const entry of edited.blueprintEdits) assert.ok(listed.has(Number(tables.itemType(entry.blueprintTypeID).groupID)), `blueprint ${entry.blueprintTypeID}`);
  assert.ok(edited.blueprintEdits.length > 100);
});

test("the missiles of Reverie's Field Ammunition are reworked with CCP's, and its other rounds are not", () => {
  if (!ammo) return console.log("      (Reverie's Field Ammunition is not beside this mod; skipped)");
  const ids = require(path.join(MOD, "..", "reverie-field-ammo", "defs", "ids.json"));
  const missileKey = Object.keys(ids.rounds).find((key) => key.startsWith("missile:light:"));
  const missile = ammo.types.find((type) => type.typeID === ids.rounds[missileKey]);
  const edit = editOf(missile.typeID);
  assert.ok(edit, missileKey);
  const dealt = catalog.DAMAGE_ATTRIBUTES.filter((id) => Number(missile.dogma.attributes[String(id)]) > 0);
  assert.ok(dealt.length > 0);
  for (const id of dealt) assert.ok(Math.abs(edit.dogma.setAttributes[id] - Number(missile.dogma.attributes[String(id)]) * 6) < 0.01);
  assert.strictEqual(edit.dogma.setAttributes[ATTR.damageFactor], 6);
  const projectile = ids.rounds[Object.keys(ids.rounds).find((key) => key.startsWith("projectile:"))];
  assert.strictEqual(editOf(projectile), undefined);
});

// ---- The server's half -----------------------------------------------------------------

function serverWith(attributesByType) {
  const server = require(path.join(MOD, "server", "index"));
  let postfix = null;
  let service = null;
  const api = {
    require: (target) => {
      assert.strictEqual(target, "services/fitting/liveFittingState");
      return { getTypeDogmaAttributes: (typeID) => attributesByType[typeID] || {} };
    },
    patch: (target, name, spec) => { assert.strictEqual(`${target}.${name}`, "space/npc/npcEquipment.getNpcEntityMissileWeaponSource"); postfix = spec.postfix; },
    provide: (name, version, impl) => { assert.strictEqual(name, "missile-rework"); assert.match(version, /^1\./); service = impl; },
    log: { info: () => {}, warn: () => {} },
  };
  server.patches(api);
  server.init(api);
  return { postfix, service };
}

test("the service answers from a missile's own attributes, and 1 for anything not reworked", () => {
  const { service } = serverWith({ 210: { [ATTR.damageFactor]: 6, [ATTR.cycleFactor]: 4 }, 178: { 114: 5 } });
  assert.deepStrictEqual(service.factors(210), { damage: 6, cycle: 4 });
  assert.strictEqual(service.materialMultiplier(210), 6);
  assert.strictEqual(service.materialMultiplier(178), 1);
  assert.strictEqual(service.materialMultiplier(0), 1);
  assert.strictEqual(service.materialMultiplier(undefined), 1);
});

test("an NPC fires a reworked missile at the stretched interval, and any other missile as before", () => {
  const { postfix } = serverWith({ 210: { [ATTR.damageFactor]: 6, [ATTR.cycleFactor]: 4 } });
  const source = { family: "missileLauncher", chargeTypeID: 210, durationMs: 13750, rawShotDamage: { kinetic: 498 } };
  const out = postfix({}, source, [{}]);
  assert.strictEqual(out.durationMs, 55000);
  assert.strictEqual(source.durationMs, 13750, "the original is left alone");
  assert.deepStrictEqual(out.rawShotDamage, source.rawShotDamage);
  assert.strictEqual(postfix({}, { chargeTypeID: 32782, durationMs: 5000 }, [{}]), undefined);
  assert.strictEqual(postfix({}, null, [{}]), undefined);
});

console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
