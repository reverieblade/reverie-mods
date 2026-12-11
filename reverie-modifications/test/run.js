"use strict";

// Offline test for Reverie's Field Modifications. Run it against an EveJS tree (the default is the
// tree this mod sits in):
//
//   node mods/reverie-modifications/test/run.js ["<EveJS root>"]
//
// It never writes into that tree or its _local folder. The engine is tested on real modules from
// the tree's static data when it has some (_local/sde/*-jsonl), and those tests are skipped when
// it has none.

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

const MOD = path.resolve(__dirname, "..");
const root = path.resolve(process.argv[2] || path.join(MOD, "..", ".."));
process.env.REVERIE_REPO_ROOT = root;
process.env.REVERIE_LOCAL_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "reverie-modifications-"));

const catalogue = require(path.join(MOD, "server", "lib", "catalogue"));
const engine = require(path.join(MOD, "server", "lib", "engine"));
const pilots = require(path.join(MOD, "server", "lib", "pilots"));
const layer = require(path.join(MOD, "defs", "layer"));
const manifest = JSON.parse(fs.readFileSync(path.join(MOD, "reverie.json"), "utf8"));

let failures = 0;
let skipped = 0;
const pending = [];
const SKIP = Symbol("skip");
function test(name, fn) {
  pending.push(async () => {
    try {
      const outcome = await fn();
      if (outcome === SKIP) {
        skipped += 1;
        console.log(`skip  ${name} (this tree has no static data)`);
        return;
      }
      console.log(`ok    ${name}`);
    } catch (error) {
      failures += 1;
      console.log(`FAIL  ${name}\n      ${String(error && error.stack || error).split("\n").join("\n      ")}`);
    }
  });
}

// ---------------------------------------------------------------------------
// Static data, when the tree has it.

function sdeDir() {
  const base = path.join(root, "_local", "sde");
  if (!fs.existsSync(base)) return null;
  const found = fs.readdirSync(base).filter((name) => name.endsWith("-jsonl")).sort().pop();
  return found ? path.join(base, found) : null;
}
const SDE = sdeDir();
const sdeCache = new Map();
function sde(name) {
  if (!SDE) return null;
  if (!sdeCache.has(name)) {
    const rows = fs.readFileSync(path.join(SDE, name), "utf8").split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
    sdeCache.set(name, new Map(rows.map((row) => [Number(row._key), row])));
  }
  return sdeCache.get(name);
}
const nameOf = (row) => row && row.name && (row.name.en || row.name);
function typeByName(name) {
  for (const row of sde("types.jsonl").values()) if (nameOf(row) === name) return row;
  throw new Error(`no type named ${name}`);
}
function attrsOf(typeID) {
  const row = sde("typeDogma.jsonl").get(Number(typeID));
  const out = {};
  for (const entry of (row && row.dogmaAttributes) || []) out[String(entry.attributeID)] = Number(entry.value);
  return out;
}

const inRanges = (id, ranges) => (ranges || []).some((range) => (Array.isArray(range) ? id >= range[0] && id <= range[1] : id === range));

// The hull cutters of Reverie's Salvage, which some families are made for: their group, their
// cutting attributes and every cutter with the values its type has (its source's dogma with the
// mod's own on top). null when that mod is not beside this one.
function salvageCutters() {
  const file = path.join(MOD, "..", "reverie-salvage", "server", "lib", "salvageModuleFamily.js");
  if (!fs.existsSync(file)) return null;
  const family = require(file);
  const withValues = (kind, groupID) => family.variants().filter((variant) => variant.kind === kind).map((variant) => {
    const attrs = SDE ? attrsOf(variant.cloneFrom) : {};
    for (const [id, value] of Object.entries(variant.attributes)) {
      if (value === null) delete attrs[String(id)];
      else attrs[String(id)] = Number(value);
    }
    return { name: variant.name, family: variant.family, tier: variant.tier, groupID, attrs };
  });
  const cutters = withValues("cutter", family.CUTTER_GROUP.groupID);
  // The Hull Cutter Upgrades, low slot modules in a second group of that mod's own.
  const upgrades = family.UPGRADE_GROUP ? withValues("upgrade", family.UPGRADE_GROUP.groupID) : [];
  const groupIDs = [family.CUTTER_GROUP.groupID, ...(family.UPGRADE_GROUP ? [family.UPGRADE_GROUP.groupID] : [])];
  const attributeIDs = [...Object.values(family.CUTTER_ATTR), ...Object.values(family.UPGRADE_ATTR || {})].map(Number);
  return { groupID: family.CUTTER_GROUP.groupID, upgradeGroupID: family.UPGRADE_GROUP ? family.UPGRADE_GROUP.groupID : 0, groupIDs, attributeIDs, cutters, upgrades };
}
const CUTTERS = salvageCutters();

// ---------------------------------------------------------------------------
test("every schematic has a type ID inside the mod's claim and a unique name", () => {
  const cat = catalogue.current();
  const names = new Set();
  assert.ok(cat.byTypeID.size >= 16 * 5, `only ${cat.byTypeID.size} schematics`);
  for (const [typeID, schematic] of cat.byTypeID) {
    assert.ok(inRanges(typeID, manifest.claims.types), `${typeID} is outside the claimed types`);
    assert.ok(!names.has(schematic.name), `two schematics are named ${schematic.name}`);
    names.add(schematic.name);
    assert.strictEqual(catalogue.schematicOf(typeID), schematic);
  }
  assert.ok(catalogue.lastTypeID() <= 988999);
});

test("the layer builds, and its groups, market groups, icons and messages sit inside the claims", () => {
  const template = { typeID: 20114, name: "Datacore", groupID: 333, categoryID: 17, volume: 0.1, portionSize: 1, published: true };
  const built = layer.build({ itemType: (id) => (Number(id) === 20114 ? template : null), typeDogma: () => ({ attributes: {} }) });
  for (const group of built.groups) assert.ok(inRanges(group.groupID, manifest.claims.groups), `group ${group.groupID}`);
  for (const mg of built.marketGroups) assert.ok(inRanges(mg.marketGroupID, manifest.claims.marketGroups), `market group ${mg.marketGroupID}`);
  for (const icon of built.icons) {
    assert.ok(inRanges(icon.iconID, manifest.claims.icons), `icon ${icon.iconID}`);
    assert.ok(fs.existsSync(path.join(MOD, icon.file)), `${icon.file} is missing; run tools/buildIcons.py`);
  }
  for (const id of Object.keys(built.messages)) assert.ok(inRanges(Number(id), manifest.claims.messages), `message ${id}`);
  for (const type of built.types) {
    assert.ok(built.messages[String(type.client.typeNameID)], `type ${type.typeID} has no name`);
    assert.ok(built.messages[String(type.client.descriptionID)], `type ${type.typeID} has no description`);
    assert.ok(built.marketGroups.some((mg) => mg.marketGroupID === type.client.marketGroupID && mg.hasTypes));
  }
  assert.strictEqual(built.types.length, catalogue.current().byTypeID.size);
  assert.strictEqual(built.clientData.families.length, catalogue.current().families.length);
});

test("descriptions avoid colon pivots and keep to whole sentences", () => {
  const cat = catalogue.current();
  for (const family of cat.families) {
    for (const tier of [1, 5]) {
      const text = layer.description(family, tier, cat);
      assert.ok(!/[:;]/.test(text), `${family.key} has a colon or semicolon`);
      for (const paragraph of text.split("\n\n")) {
        const [first, ...lines] = paragraph.split("\n");
        assert.ok(/[.]$/.test(first), `${family.key}: "${paragraph}"`);
        // Only the list of effects has lines of its own, each a signed percentage and a name.
        for (const line of lines) assert.ok(/^([+-]\d+(\.\d+)?% \S.*|(Main attribute|Drawback) \w+ by \d+(\.\d+)?%( on a module that needs [a-zA-Z ]+)?)$/.test(line), `${family.key}: "${line}"`);
      }
    }
  }
});

test("a schematic's description lists what one application changes, in the engine's own numbers", () => {
  const cat = catalogue.current();
  assert.deepStrictEqual(layer.effectLines(cat.byKey.get("overbored"), 1, cat), ["+2.5% Damage Modifier", "-3% Turret Tracking"]);
  assert.deepStrictEqual(layer.effectLines(cat.byKey.get("overbored"), 5, cat), ["+11.25% Damage Modifier", "-6.6% Turret Tracking", "+13.5% Accuracy Falloff"]);
  assert.deepStrictEqual(layer.effectLines(cat.byKey.get("tunedLattice"), 1, cat), ["+3% Damage Resistance Bonus", "+5% Activation Cost", "+3% CPU Usage", "+3% Powergrid Usage"]);
  assert.deepStrictEqual(layer.effectLines(cat.byKey.get("efficientCoupling"), 2, cat), ["-6% Activation Cost", "Main attribute weaker by 1.95%"]);
  // Every line agrees with what the engine does to a module that has the attribute.
  for (const family of cat.families) {
    for (let tier = 1; tier <= catalogue.MAX_TIER; tier += 1) {
      const lines = layer.effectLines(family, tier, cat);
      assert.ok(lines.length >= 2, `${family.key} ${tier} lists ${lines.length} effects`);
      assert.ok(layer.description(family, tier, cat).includes(lines.join("\n")), `${family.key} ${tier} does not show its effects`);
      const groupID = family.groupIDs[0];
      const baseAttrs = {};
      for (const stat of family.stats) if (stat.attr) baseAttrs[String(stat.attr)] = 0.5;
      const main = Number(cat.mainStat[String(groupID)]);
      if (main) baseAttrs[String(main)] = baseAttrs[String(main)] || 0.5;
      const resolved = engine.resolveStats(family, groupID, baseAttrs, tier, cat);
      if (resolved.reason) continue;
      for (const stat of resolved.stats) {
        const entry = family.stats.find((own) => Number(own.attr) === stat.attr);
        if (!entry) continue;
        const name = entry.label || cat.attributes[String(stat.attr)].name;
        const shown = `${stat.step < 0 ? "-" : "+"}${Math.round(Math.abs(stat.step) * 100000) / 1000}% ${name}`;
        assert.ok(lines.includes(shown), `${family.key} ${tier}: the engine does ${shown}, the description says ${lines.join(", ")}`);
      }
    }
  }
});

test("the families' groups, stats and salvage are real", () => {
  if (!SDE) return SKIP;
  const cat = catalogue.current();
  const groups = sde("groups.jsonl");
  const attributes = sde("dogmaAttributes.jsonl");
  const types = sde("types.jsonl");
  // The hull cutters' group and attributes come from Reverie's Salvage, not from the SDE.
  const partnerAttr = (id) => Boolean(CUTTERS) && CUTTERS.attributeIDs.includes(Number(id));
  const partnerGroup = (id) => Boolean(CUTTERS) && CUTTERS.groupIDs.includes(Number(id));
  for (const id of Object.keys(cat.attributes)) assert.ok(attributes.get(Number(id)) || partnerAttr(id), `attribute ${id} is not in the SDE`);
  for (const [groupID, attr] of Object.entries(cat.mainStat || {})) {
    assert.ok(groups.get(Number(groupID)) || partnerGroup(groupID), `main stat group ${groupID}`);
    assert.ok(cat.attributes[String(attr)], `main stat ${attr} of group ${groupID} has no entry in attributes`);
  }
  for (const family of cat.families) {
    assert.ok(family.groupIDs.length > 0, `${family.key} works on no group`);
    for (const groupID of family.groupIDs) assert.ok(groups.get(groupID) || partnerGroup(groupID), `${family.key}: group ${groupID}`);
    for (const stat of family.stats) {
      if (!stat.main && !stat.penalty) assert.ok(cat.attributes[String(stat.attr)], `${family.key}: attribute ${stat.attr} has no entry`);
    }
    assert.strictEqual(family.salvage.length, 2, `${family.key} needs a common and a rare salvage`);
    for (const typeID of family.salvage) {
      const row = types.get(Number(typeID));
      assert.ok(row && row.published !== false, `${family.key}: salvage ${typeID}`);
      assert.strictEqual(Number(row.groupID), 754, `${family.key}: ${nameOf(row)} is not salvaged material`);
    }
  }
  for (const spec of Object.values(cat.components)) {
    for (const typeID of Object.keys(spec.minerals || {})) assert.ok(types.get(Number(typeID)), `mineral ${typeID}`);
    // A choice slot needs published items in each of its groups, or nobody could ever fill it.
    for (const slot of spec.slots || []) {
      for (const groupID of slot.groups) {
        assert.ok([...types.values()].some((row) => Number(row.groupID) === Number(groupID) && row.published !== false),
          `slot ${slot.key}: group ${groupID} has no published items`);
      }
    }
  }
});

// Most families work on T1 modules. Clean Cut lowers residue, which only T2 and a few meta miners
// have, so it is checked against any published module.
test("every family can be applied to published modules in its groups", () => {
  if (!SDE) return SKIP;
  const cat = catalogue.current();
  const types = [...sde("types.jsonl").values()].filter((row) => row.published && Number(row.metaGroupID || 1) !== 15);
  const fitsWith = (family, rows) => rows.some((row) => family.groupIDs.includes(Number(row.groupID))
    && engine.preview({ family, tier: 1, groupID: Number(row.groupID), baseAttrs: attrsOf(row._key), record: null, cat }).ok);
  const t1 = types.filter((row) => Number(row.metaGroupID || 1) === 1);
  for (const family of cat.families) {
    // A family made only for the hull cutters is checked against them in its own test below.
    if (CUTTERS && family.groupIDs.every((groupID) => CUTTERS.groupIDs.includes(groupID))) continue;
    assert.ok(fitsWith(family, types), `${family.key} applies to no published module`);
    if (family.key !== "cleanCut") assert.ok(fitsWith(family, t1), `${family.key} applies to no T1 module`);
  }
});

test("hull cutters take six families, and a kept share never passes what a cutter can keep", () => {
  if (!SDE || !CUTTERS) return SKIP;
  const cat = catalogue.current();
  const works = (key, cutter, tier = 1) => engine.preview({ family: catalogue.family(key), tier, groupID: cutter.groupID, baseAttrs: cutter.attrs, record: null, cat });
  const cutter = (family, tier) => CUTTERS.cutters.find((entry) => entry.family === family && entry.tier === tier);
  for (const entry of CUTTERS.cutters) {
    for (const key of ["broadBeam", "fineSeam", "longArm", "efficientCoupling", "leanHousing"]) {
      const result = works(key, entry);
      assert.ok(result.ok, `${key} on ${entry.name}: ${result.reason} ${result.attr || ""}`);
    }
  }
  // Light Touch needs a cutter that finds salvage parts at a rate of its own.
  assert.ok(works("lightTouch", cutter("careful", "t1")).ok);
  assert.ok(works("lightTouch", cutter("breaker", "t1")).ok);
  assert.strictEqual(works("lightTouch", cutter("precision", "t1")).reason, "missing-stat");

  // Broad Beam cuts faster and keeps less; Fine Seam keeps more and cuts slower.
  const careful = cutter("careful", "t1");
  const broad = works("broadBeam", careful).changes;
  assert.ok(broad.find((change) => change.attr === 7900).valueAfter > careful.attrs["7900"]);
  assert.ok(broad.find((change) => change.attr === 7901).valueAfter < careful.attrs["7901"]);
  const fine = works("fineSeam", careful).changes;
  assert.ok(fine.find((change) => change.attr === 7901).valueAfter > careful.attrs["7901"]);
  assert.ok(fine.find((change) => change.attr === 7900).valueAfter < careful.attrs["7900"]);
  // A Wreck Breaker keeps no middle or core metal, and Fine Seam does not give it any.
  assert.deepStrictEqual(works("fineSeam", cutter("breaker", "t1")).changes.filter((change) => change.benefit).map((change) => change.attr), [7901]);

  // A Precision Hull Cutter's core share starts at 0.95. Fine Seam at tier V raises the plating
  // share by half and stops the core share at 0.99.
  const precision = cutter("precision", "t1");
  let record = null;
  for (let step = 0; step < 40; step += 1) {
    const result = engine.preview({ family: catalogue.family("fineSeam"), tier: 5, groupID: precision.groupID, baseAttrs: precision.attrs, record, cat });
    if (!result.ok) break;
    record = engine.applyRecord(record, result, { family: catalogue.family("fineSeam"), tier: 5, characterID: 1, now: 1 });
  }
  const values = engine.attributesOf(record, precision.attrs);
  assert.ok(Math.abs(values["7901"] - precision.attrs["7901"] * 1.5) < 1e-6, `plating ${values["7901"]}`);
  assert.ok(values["7902"] <= 0.99 + 1e-6 && values["7902"] > 0.98, `core ${values["7902"]}`);
  // An officer's panel cutter keeps 0.8 of the plating, so its room ends at the maximum, not at the ceiling.
  const officer = cutter("careful", "officer");
  let officerRecord = null;
  let last = null;
  for (let step = 0; step < 40; step += 1) {
    last = engine.preview({ family: catalogue.family("fineSeam"), tier: 5, groupID: officer.groupID, baseAttrs: officer.attrs, record: officerRecord, cat });
    if (!last.ok) break;
    officerRecord = engine.applyRecord(officerRecord, last, { family: catalogue.family("fineSeam"), tier: 5, characterID: 1, now: 1 });
  }
  assert.strictEqual(last.reason, "maximum");
  assert.ok(engine.attributesOf(officerRecord, officer.attrs)["7901"] <= 0.99 + 1e-6);
});

test("hull cutter upgrades take two families of their own, which change what the upgrade gives the cutters", () => {
  if (!SDE || !CUTTERS || !CUTTERS.upgrades.length) return SKIP;
  const cat = catalogue.current();
  const works = (key, upgrade, tier = 1) => engine.preview({ family: catalogue.family(key), tier, groupID: upgrade.groupID, baseAttrs: upgrade.attrs, record: null, cat });
  assert.strictEqual(CUTTERS.upgrades.length, 9);
  for (const upgrade of CUTTERS.upgrades) {
    for (const key of ["drivenRelay", "quickRelay"]) {
      const result = works(key, upgrade);
      assert.ok(result.ok, `${key} on ${upgrade.name}: ${result.reason} ${result.attr || ""}`);
    }
    // The cutters' own families and the general ones are not for the upgrade.
    for (const key of ["broadBeam", "fineSeam", "lightTouch", "longArm"]) {
      assert.ok(!cat.byKey.get(key).groupIDs.includes(upgrade.groupID), `${key} takes the upgrade's group`);
    }
  }
  const change = (result, attr) => result.changes.find((entry) => entry.attr === attr);
  const t1 = CUTTERS.upgrades.find((entry) => entry.tier === "t1");
  // Driven Relay: a bigger hull cut bonus for a bigger CPU penalty, and from tier IV a bigger cycle time bonus.
  const driven = works("drivenRelay", t1);
  assert.ok(change(driven, 7905).benefit && change(driven, 7905).valueAfter > t1.attrs["7905"]);
  assert.ok(!change(driven, 1082).benefit && change(driven, 1082).valueAfter > t1.attrs["1082"]);
  assert.strictEqual(change(driven, 7906), undefined);
  const drivenIV = works("drivenRelay", t1, 4);
  assert.ok(change(drivenIV, 7906).benefit && change(drivenIV, 7906).valueAfter < t1.attrs["7906"], "the cycle time bonus did not grow");
  // Quick Relay: a bigger cycle time bonus (a number further below zero) for a smaller hull cut bonus.
  const quick = works("quickRelay", t1);
  assert.ok(change(quick, 7906).benefit && change(quick, 7906).valueAfter < t1.attrs["7906"]);
  assert.ok(!change(quick, 7905).benefit && change(quick, 7905).valueAfter < t1.attrs["7905"]);
  const quickIV = works("quickRelay", t1, 4);
  assert.ok(change(quickIV, 1082).benefit && change(quickIV, 1082).valueAfter < t1.attrs["1082"], "the CPU penalty did not shrink");
  // Both are inactive on a server without the upgrades.
  const raw = JSON.parse(fs.readFileSync(catalogue.FILE, "utf8"));
  const world = (groupIDs) => ({
    moduleTypes: () => groupIDs.map((groupID, index) => ({ typeID: 1000 + index, groupID })),
    attrs: () => ({}), slot: () => "high", outputs: () => [], attribute: () => null,
  });
  const without = catalogue.build(raw, world([53, 1122, 650, 990050]));
  for (const key of ["drivenRelay", "quickRelay"]) assert.strictEqual(without.byKey.get(key).active, false, key);
  const withUpgrades = catalogue.build(raw, world([53, 1122, 650, 990050, 990055]));
  for (const key of ["drivenRelay", "quickRelay"]) assert.deepStrictEqual(withUpgrades.byKey.get(key).groupIDs, [990055], key);
});

test("a family for another mod's modules is inactive on a server without them, and never drops", () => {
  const raw = JSON.parse(fs.readFileSync(catalogue.FILE, "utf8"));
  const world = (groupIDs) => ({
    moduleTypes: () => groupIDs.map((groupID, index) => ({ typeID: 1000 + index, groupID })),
    attrs: () => ({}), slot: () => "high", outputs: () => [], attribute: () => null,
  });
  const without = catalogue.build(raw, world([53, 1122, 650]));
  for (const key of ["broadBeam", "fineSeam", "lightTouch"]) {
    assert.strictEqual(without.byKey.get(key).active, false, key);
    assert.deepStrictEqual(without.byKey.get(key).groupIDs, []);
  }
  assert.ok(!without.byKey.get("longArm").groupIDs.includes(990050));
  assert.strictEqual(without.byKey.get("longArm").active, true);
  const withCutters = catalogue.build(raw, world([53, 1122, 650, 990050]));
  assert.strictEqual(withCutters.byKey.get("broadBeam").active, true);
  assert.ok(withCutters.byKey.get("longArm").groupIDs.includes(990050));
});

test("a turret gains damage until the tier's ceiling and is then refused", () => {
  if (!SDE) return SKIP;
  const cat = catalogue.current();
  const family = catalogue.family("overbored");
  const gun = typeByName("150mm Light AutoCannon I");
  const base = attrsOf(gun._key);
  let record = null;
  let applications = 0;
  for (;;) {
    const result = engine.preview({ family, tier: 1, groupID: Number(gun.groupID), baseAttrs: base, record, cat });
    if (!result.ok) {
      assert.strictEqual(result.reason, "ceiling");
      break;
    }
    assert.ok(result.changes.some((change) => change.benefit) && result.changes.some((change) => !change.benefit), "a gain and a cost");
    record = engine.applyRecord(record, result, { family, tier: 1, characterID: 1, now: 1 });
    applications += 1;
    assert.ok(applications < 50, "the ceiling never came");
  }
  assert.ok(applications >= 2, `only ${applications} application at tier I`);
  const damage = 64;
  assert.ok(Math.abs(record.deltas[String(damage)] - engine.ceilingOf(cat, 1)) < 1e-6, `damage delta ${record.deltas[damage]}`);
  assert.strictEqual(record.applied["overbored:1"], applications);
  // Tier II takes it further.
  const next = engine.preview({ family, tier: 2, groupID: Number(gun.groupID), baseAttrs: base, record, cat });
  assert.ok(next.ok, next.reason);
  const values = engine.attributesOf(record, base);
  assert.ok(values[String(damage)] > base[String(damage)]);
});

test("the record keeps what each schematic and tier did, and the shares add up to the totals", () => {
  if (!SDE) return SKIP;
  const cat = catalogue.current();
  const gun = typeByName("150mm Light AutoCannon I");
  const base = attrsOf(gun._key);
  const groupID = Number(gun.groupID);
  let record = null;
  const steps = [["overbored", 1], ["gyroMount", 1], ["overbored", 1], ["gyroMount", 2]];
  for (const [key, tier] of steps) {
    const family = catalogue.family(key);
    const result = engine.preview({ family, tier, groupID, baseAttrs: base, record, cat });
    assert.ok(result.ok, `${key} ${tier}: ${result.reason}`);
    record = engine.applyRecord(record, result, { family, tier, characterID: 1, now: 1 });
  }
  assert.deepStrictEqual(Object.keys(record.effects).sort(), ["gyroMount:1", "gyroMount:2", "overbored:1"]);
  // Overbored raised damage and only Overbored touched it.
  assert.ok(record.effects["overbored:1"]["64"] > 0);
  assert.ok(!record.effects["gyroMount:1"]["64"]);
  // Tracking went down with Overbored and up with Gyro Mount, and the shares sum to the total.
  const attrs = new Set(Object.values(record.effects).flatMap((entry) => Object.keys(entry)));
  for (const attr of attrs) {
    const sum = Object.values(record.effects).reduce((total, entry) => total + (Number(entry[attr]) || 0), 0);
    assert.ok(Math.abs(sum - (Number(record.deltas[attr]) || 0)) < 1e-5, `attribute ${attr}: shares ${sum}, total ${record.deltas[attr]}`);
  }
});

test("a better meta module gains more from the same recipe", () => {
  if (!SDE) return SKIP;
  const cat = catalogue.current();
  const family = catalogue.family("overbored");
  const t1 = typeByName("150mm Light AutoCannon I");
  const t2 = typeByName("150mm Light AutoCannon II");
  const gain = (row) => {
    const result = engine.preview({ family, tier: 1, groupID: Number(row.groupID), baseAttrs: attrsOf(row._key), record: null, cat });
    const change = result.changes.find((entry) => entry.attr === 64);
    return change.valueAfter - change.valueBefore;
  };
  assert.ok(gain(t2) > gain(t1));
});

test("tier IV and V schematics change more, cost less for what they give, and add their own effect", () => {
  if (!SDE) return SKIP;
  const cat = catalogue.current();
  for (const family of cat.families) {
    assert.ok(family.stats.some((stat) => Number(stat.fromTier) === 4), `${family.key} has no tier IV effect`);
  }
  const family = catalogue.family("overbored");
  const gun = typeByName("150mm Light AutoCannon I");
  const base = attrsOf(gun._key);
  const at = (tier) => engine.preview({ family, tier, groupID: Number(gun.groupID), baseAttrs: base, record: null, cat });
  const low = at(1);
  const high = at(5);
  assert.ok(low.ok && high.ok);
  const extra = family.stats.find((stat) => Number(stat.fromTier) === 4).attr;
  assert.ok(!low.changes.some((change) => change.attr === extra), "tier I already has the tier IV effect");
  assert.ok(high.changes.some((change) => change.attr === extra), "tier V lacks the tier IV effect");
  const ratio = (result) => {
    const gain = result.changes.find((change) => change.attr === 64);
    const cost = result.changes.find((change) => !change.benefit);
    return Math.abs(cost.deltaAfter) / Math.abs(gain.deltaAfter);
  };
  assert.ok(ratio(high) < ratio(low), "tier V pays as much for each point gained as tier I");
  assert.ok(engine.ceilingOf(cat, 5) >= 0.5, "tier V does not reach a dramatic ceiling");
});

test("a multiplier changes around 1, and a target painter wants the signature bigger", () => {
  if (!SDE) return SKIP;
  const cat = catalogue.current();
  const gyro = typeByName("Gyrostabilizer I");
  const base = attrsOf(gyro._key);
  const result = engine.preview({ family: catalogue.family("hardCharge"), tier: 1, groupID: Number(gyro.groupID), baseAttrs: base, record: null, cat });
  assert.ok(result.ok, result.reason);
  const damage = result.changes.find((change) => change.attr === 64);
  assert.ok(damage.around && damage.valueAfter > damage.valueBefore);
  // A 1.1 multiplier made 4% better is 1.104, not 1.144.
  assert.ok(Math.abs(damage.valueAfter - (1 + (damage.base - 1) * (1 + damage.deltaAfter))) < 1e-6);
  const record = engine.applyRecord(null, result, { family: catalogue.family("hardCharge"), tier: 1, characterID: 1, now: 1 });
  assert.deepStrictEqual(record.around, [64]);
  assert.strictEqual(engine.attributesOf(record, base)["64"], damage.valueAfter);
  const painter = typeByName("Target Painter I");
  const paint = engine.preview({ family: catalogue.family("brightPaint"), tier: 1, groupID: Number(painter.groupID), baseAttrs: attrsOf(painter._key), record: null, cat });
  assert.ok(paint.ok, paint.reason);
  const bloom = paint.changes.find((change) => change.attr === 554);
  assert.ok(bloom.benefit && bloom.valueAfter > bloom.valueBefore, "the painter's signature bonus did not grow");
  assert.strictEqual(engine.goodOf(cat, 554, 46), -1, "a microwarpdrive still wants a smaller signature");
});

test("drops never hand out a schematic whose type the server does not know yet", () => {
  const drops = require(path.join(MOD, "server", "lib", "drops"));
  const known = new Set(catalogue.current().families.slice(0, 3).map((family) => family.schematics[0].typeID));
  drops.setTypeCheck((typeID) => known.has(Number(typeID)) || [...known].some((first) => typeID > first && typeID < first + 10));
  try {
    let seed = 5;
    const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const allowed = new Set(catalogue.current().families.slice(0, 3).map((family) => family.key));
    let found = 0;
    for (let index = 0; index < 20000; index += 1) {
      for (const drop of drops.rollContainer({ band: "nullsec", weaveDepth: 3, random })) {
        found += 1;
        assert.ok(allowed.has(catalogue.schematicOf(drop.typeID).family), `dropped ${drop.typeID}`);
      }
    }
    assert.ok(found > 100, `only ${found} drops`);
  } finally {
    drops.setTypeCheck(null);
  }
});

test("costs stop at the cost limit even when the gains have room", () => {
  const cat = JSON.parse(JSON.stringify(catalogue.current(), (key, value) => (value instanceof Map ? undefined : value)));
  cat.tiers.costLimit = 0.05;
  const family = { key: "test", groupIDs: [1], stats: [{ attr: 64, step: 0.02 }, { attr: 160, step: -0.04 }] };
  const base = { 64: 2, 160: 0.3 };
  const first = engine.preview({ family, tier: 1, groupID: 1, baseAttrs: base, record: null, cat });
  assert.ok(first.ok, first.reason);
  const record = engine.applyRecord(null, first, { family, tier: 1, characterID: 1, now: 1 });
  const second = engine.preview({ family, tier: 1, groupID: 1, baseAttrs: base, record, cat });
  assert.strictEqual(second.ok, false);
  assert.strictEqual(second.reason, "cost-limit");
});

test("a recipe is refused on a module that lacks its stats or would pay no cost", () => {
  const cat = catalogue.current();
  const family = { key: "test", groupIDs: [1], stats: [{ attr: 64, step: 0.02 }, { attr: 160, step: -0.04 }] };
  assert.strictEqual(engine.preview({ family, tier: 1, groupID: 2, baseAttrs: { 64: 2, 160: 1 }, record: null, cat }).reason, "group");
  assert.strictEqual(engine.preview({ family, tier: 1, groupID: 1, baseAttrs: { 160: 1 }, record: null, cat }).reason, "missing-stat");
  const optional = { ...family, stats: [{ attr: 64, step: 0.02 }, { attr: 160, step: -0.04, optional: true }] };
  assert.strictEqual(engine.preview({ family: optional, tier: 1, groupID: 1, baseAttrs: { 64: 2 }, record: null, cat }).reason, "no-cost");
});

test("components scale with module size and tier", () => {
  if (!SDE) return SKIP;
  const cat = catalogue.current();
  const family = catalogue.family("overbored");
  const small = engine.componentsOf(family, 1, engine.sizeOf(attrsOf(typeByName("150mm Light AutoCannon I")._key), cat), cat);
  const large = engine.componentsOf(family, 1, engine.sizeOf(attrsOf(typeByName("800mm Repeating Cannon I")._key), cat), cat);
  const count = (list) => list.items.reduce((sum, entry) => sum + entry.quantity, 0);
  assert.ok(count(large) > count(small));
  // Higher tiers ask for more salvage and spares, and for rarer minerals rather than more of them.
  const salvage = (list) => list.items.filter((entry) => family.salvage.includes(entry.typeID)).reduce((sum, entry) => sum + entry.quantity, 0);
  const top = engine.componentsOf(family, 5, 1, cat);
  assert.ok(salvage(top) > salvage(small) && top.spare > small.spare);
  assert.ok(top.items.some((entry) => entry.typeID === 11399), "tier V asks for morphite");
  // Choice slots start at tier III, and each tier keeps the slots of the one below and adds an
  // activity of its own. The slots grow with size as well.
  const keys = (tier) => engine.componentsOf(family, tier, 1, cat).slots.map((slot) => slot.key);
  assert.strictEqual(keys(1).length + keys(2).length, 0);
  for (let tier = 4; tier <= 5; tier += 1) {
    assert.ok(keys(tier).length > keys(tier - 1).length, `tier ${tier} adds a slot`);
    assert.ok(keys(tier - 1).every((key) => keys(tier).includes(key)), `tier ${tier} keeps the slots below`);
  }
  assert.ok(keys(3).length >= 1);
  assert.ok(engine.componentsOf(family, 5, 4, cat).slots[0].quantity > top.slots[0].quantity);
});

test("the pilot's spare picks are taken first, and the cheapest others fill the rest", () => {
  const { chooseSpares, choicesOf } = require(path.join(MOD, "server", "lib", "service"));
  const options = [{ itemID: 1, quantity: 3 }, { itemID: 2, quantity: 1 }, { itemID: 3, quantity: 1 }];
  assert.deepStrictEqual(chooseSpares(options, 2, []), [1, 1]);
  assert.deepStrictEqual(chooseSpares(options, 2, [3]), [3, 1]);
  // A pick that is used up or not in reach is passed over.
  assert.deepStrictEqual(chooseSpares(options, 2, [2, 2, 9]), [2, 1]);
  assert.deepStrictEqual(chooseSpares([{ itemID: 5, quantity: 1 }], 2, []), [5]);
  assert.deepStrictEqual(choicesOf("{\"spares\":[4,\"7\"],\"slots\":{\"tags\":\"12\"}}"), { spares: [4, 7], slots: { tags: 12 } });
  assert.deepStrictEqual(choicesOf("not json"), { spares: [], slots: {} });
});

test("the pilot ledger learns once and saves to its folder", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "reverie-modifications-pilots-"));
  pilots.setDir(dir);
  assert.strictEqual(pilots.knows(9001, "overbored", 1), false);
  assert.strictEqual(pilots.learn(9001, "overbored", 1), true);
  assert.strictEqual(pilots.learn(9001, "overbored", 1), false);
  assert.strictEqual(pilots.knows(9001, "overbored", 1), true);
  assert.strictEqual(pilots.knows(9001, "overbored", 2), false);
  pilots.save();
  assert.ok(fs.existsSync(path.join(dir, "pilots.json")));
});

// The skill ladder (catalogue `requiredSkills`): Jury Rigging alone for tiers I and II, then the
// family's support, science and Sleeper skills, each tier asking at least what the one below did.
test("schematics ask for Jury Rigging, then the family's own skills from tier III up", () => {
  const cat = catalogue.current();
  const JURY_RIGGING = 26252;
  const template = { typeID: 20114, name: "Datacore", groupID: 333, categoryID: 17, volume: 0.1, portionSize: 1, published: true };
  // The template's own requirement (Propulsion Subsystem Technology I) must not survive.
  const built = layer.build({
    itemType: (id) => (Number(id) === 20114 ? template : null),
    typeDogma: () => ({ typeID: 20114, attributes: { 182: 30788, 277: 1, 9: 1 } }),
  });
  const builtByID = new Map(built.types.map((type) => [type.typeID, type]));
  const groups = SDE ? sde("groups.jsonl") : null;
  for (const family of cat.families) {
    assert.ok(cat.raw.requiredSkills.families[family.key], `${family.key} has no required skills`);
    let below = [];
    for (const schematic of family.schematics) {
      const skills = schematic.skills;
      assert.strictEqual(skills[0].typeID, JURY_RIGGING, `${schematic.name} does not start with Jury Rigging`);
      assert.strictEqual(skills.length, [1, 1, 2, 3, 4][schematic.tier - 1], `${schematic.name} asks for ${skills.length} skills`);
      for (const prior of below) {
        const now = skills.find((skill) => skill.typeID === prior.typeID);
        assert.ok(now && now.level >= prior.level, `${schematic.name} asks for less than tier ${schematic.tier - 1}`);
      }
      below = skills;
      const type = builtByID.get(schematic.typeID);
      assert.notStrictEqual(type.dogma.attributes["182"], 30788, `${schematic.name} kept the template's skill`);
      assert.strictEqual(type.dogma.attributes["9"], 1, "the template's other attributes are kept");
      const pairs = [[182, 277], [183, 278], [184, 279], [1285, 1286]];
      skills.forEach((skill, index) => {
        assert.strictEqual(type.dogma.attributes[String(pairs[index][0])], skill.typeID);
        assert.strictEqual(type.dogma.attributes[String(pairs[index][1])], skill.level);
        assert.strictEqual(type.skills[String(skill.typeID)], skill.level);
        if (groups) {
          const row = sde("types.jsonl").get(skill.typeID);
          assert.ok(row && row.published && groups.get(Number(row.groupID)).categoryID === 16, `${schematic.name} asks for ${skill.typeID}, which is not a published skill`);
        }
      });
    }
  }
});

// Show Info lists a type's required skills only for the kinds of item it has a layout for, and a
// commodity is not one of them, so the client script names the schematics' group a generic item.
test("the client script gives every schematic the Requirements tab in Show Info", () => {
  const script = fs.readFileSync(path.join(MOD, "client", "scripts", "modifications.py"), "utf8");
  assert.ok(/infoConst\.infoTypeByGroupID\[SCHEMATIC_GROUP_ID\] = infoConst\.TYPE_GENERICITEM/.test(script), "the schematics' group has no Show Info layout");
  assert.ok(/\('infoTabs', mod_patch_info_tabs\)/.test(script), "the Show Info layout is not in the script's patch list");
  const built = layer.build({ itemType: (id) => (Number(id) === 20114 ? { typeID: 20114, groupID: 333 } : null), typeDogma: () => ({ attributes: { 182: 30788, 277: 1 } }) });
  assert.strictEqual(built.clientData.groupID, layer.GROUP_ID, "the script is not told the schematics' group");
  for (const type of built.types) {
    assert.strictEqual(type.client.groupID, layer.GROUP_ID, `${type.row.name} is outside the schematics' group`);
    assert.ok(Object.keys(type.skills).length >= 1 && type.dogma.attributes["182"] > 0, `${type.row.name} has no required skill to show`);
  }
});

test("a pilot without a schematic's skills cannot learn it, and can once they have them", () => {
  const game = require(path.join(MOD, "server", "lib", "game"));
  const service = require(path.join(MOD, "server", "lib", "service"));
  pilots.setDir(fs.mkdtempSync(path.join(os.tmpdir(), "reverie-modifications-skills-")));
  const schematic = catalogue.family("gyroMount").schematics[2];
  const levels = new Map();
  const items = new Map();
  const names = { 26252: "Jury Rigging", 3312: "Motion Prediction" };
  game.bind({
    itemStore: () => ({
      findItemById: (id) => items.get(Number(id)) || null,
      consumeInventoryItemQuantity: (id) => { items.delete(Number(id)); return { success: true, data: { changes: [] } }; },
    }),
    flags: { HANGAR: 4, SHIP_HANGAR: 90 },
    type: (id) => ({ typeID: Number(id), name: names[id] || `type ${id}` }),
    isFittingFlag: () => false,
    skillLevel: (characterID, skillTypeID) => levels.get(Number(skillTypeID)) || 0,
    sync: () => {},
    log: () => {},
  });
  const session = { characterID: 9100, stationid: 60000001 };
  items.set(77, { itemID: 77, typeID: schematic.typeID, ownerID: 9100, locationID: 60000001, flagID: 4, quantity: 1 });
  levels.set(26252, 3);
  assert.throws(() => service.learn(77, session), (error) => error instanceof service.Refusal
    && error.message === `You need Motion Prediction III to learn the ${schematic.name}.`);
  assert.ok(items.has(77), "a refused schematic is not used up");
  levels.set(3312, 3);
  assert.ok(service.learn(77, session).ok);
  assert.ok(pilots.knows(9100, "gyroMount", 3));
  assert.ok(!items.has(77));
});

test("a modified launcher follows its type when another mod changes the type's rate of fire", () => {
  const game = require(path.join(MOD, "server", "lib", "game"));
  const engine = require(path.join(MOD, "server", "lib", "engine"));
  const LAUNCHER = 501;
  let base = { 51: 10000, 6: 20 };
  const record = { deltas: { 51: -0.1, 6: 0.05 }, applied: { "rof:1": 1 }, count: 1 };
  const info = (attributes, baseAttributes) => JSON.stringify({
    other: 1,
    [game.DYNAMIC_KEY]: { sourceTypeID: LAUNCHER, attributes, baseAttributes },
    [game.OWN_KEY]: record,
  });
  const items = new Map([
    [1, { itemID: 1, typeID: LAUNCHER, customInfo: info(engine.attributesOf(record, base), { 51: 10000, 6: 20 }) }],
    [2, { itemID: 2, typeID: LAUNCHER, customInfo: JSON.stringify({ [game.DYNAMIC_KEY]: { sourceTypeID: LAUNCHER, attributes: { 51: 9000 } } }) }],
    [3, { itemID: 3, typeID: LAUNCHER, customInfo: null }],
  ]);
  let writes = 0;
  game.bind({
    itemStore: () => ({
      listItemsMatching: (predicate) => [...items.values()].filter(predicate),
      writeItemCustomInfo: (itemID, customInfo) => { writes += 1; items.get(itemID).customInfo = customInfo; return { success: true }; },
    }),
    baseAttributes: () => base,
    log: () => {},
  });
  assert.deepStrictEqual(game.rebaseModules(), { checked: 1, rebased: 0 }, "a module in step is left alone, and a mutated one is not ours");
  // The Missile Rework makes the launcher four times slower to cycle.
  base = { 51: 40000, 6: 20 };
  assert.deepStrictEqual(game.rebaseModules(), { checked: 1, rebased: 1 });
  const after = JSON.parse(items.get(1).customInfo);
  assert.strictEqual(after.other, 1, "other keys are kept");
  assert.strictEqual(after[game.DYNAMIC_KEY].baseAttributes[51], 40000);
  assert.strictEqual(after[game.DYNAMIC_KEY].attributes[51], engine.attributesOf(record, base)[51]);
  assert.ok(after[game.DYNAMIC_KEY].attributes[51] > 30000, "the launcher takes the slower cycle and keeps its own share of it");
  assert.deepStrictEqual(after[game.OWN_KEY], record);
  assert.deepStrictEqual(game.rebaseModules(), { checked: 1, rebased: 0 }, "a second run writes nothing");
  assert.strictEqual(writes, 1);
});

test("wreck drops follow the NPC's rank, hull, theme and the weave's depth", () => {
  const drops = require(path.join(MOD, "server", "lib", "drops"));
  assert.strictEqual(drops.rankOf({ name: "Tobias Kruzhor", groupName: "Asteroid Serpentis Officer" }), "officer");
  assert.strictEqual(drops.rankOf({ name: "Dread Guristas Arrogator", groupName: "Asteroid Guristas Frigate" }), "faction");
  assert.strictEqual(drops.rankOf({ name: "Guristas Commander", groupName: "Asteroid Guristas Commander Frigate" }), "elite");
  assert.strictEqual(drops.rankOf({ name: "Pithi Arrogator", groupName: "Asteroid Guristas Frigate" }), "common");
  assert.strictEqual(drops.sizeOf({ groupName: "Asteroid Guristas Battleship" }), "battleship");
  assert.strictEqual(drops.themeOf({ name: "Strain Splinter Drone", groupName: "Asteroid Rogue Drone Frigate" }), "drone");
  const seeded = (seed) => () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const tally = (npc, weaveDepth, runs = 20000) => {
    const random = seeded(7);
    const tiers = [0, 0, 0, 0, 0, 0];
    let found = 0;
    const families = new Set();
    for (let index = 0; index < runs; index += 1) {
      for (const drop of drops.rollWreck({ npc, weaveDepth, random })) {
        found += 1;
        tiers[drop.tier] += 1;
        families.add(catalogue.schematicOf(drop.typeID).family);
      }
    }
    return { rate: found / runs, tiers, families };
  };
  const common = tally({ name: "Pithi Arrogator", groupName: "Asteroid Guristas Frigate" });
  assert.ok(common.rate > 0.005 && common.rate < 0.03, `common frigate rate ${common.rate}`);
  assert.strictEqual(common.tiers[3] + common.tiers[4] + common.tiers[5], 0, "no tier III+ from common NPCs");
  const officer = tally({ name: "Tobias Kruzhor", groupName: "Asteroid Serpentis Officer" }, 0, 2000);
  assert.ok(officer.rate > 0.4, `officer rate ${officer.rate}`);
  assert.ok(officer.tiers[5] > 0, "officers drop tier V");
  const miner = tally({ name: "Guristas Miner", groupName: "Asteroid Guristas Mining Barge" });
  for (const key of miner.families) assert.ok(["deepCut", "cleanCut", "efficientCoupling", "leanHousing"].includes(key), `miner gave ${key}`);
  const deep = tally({ name: "Pithi Arrogator", groupName: "Asteroid Guristas Frigate" }, 6);
  assert.strictEqual(deep.tiers[1] + deep.tiers[2], 0, "depth 6 gives no tier I or II");
});

test("salvage gives a schematic rarely, and a weak NPC's wreck only the low tiers", () => {
  const drops = require(path.join(MOD, "server", "lib", "drops"));
  const always = () => 0;
  const count = (npc, n) => {
    let seed = 7;
    const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const tiers = [0, 0, 0, 0, 0, 0];
    let found = 0;
    for (let index = 0; index < n; index += 1) {
      for (const drop of drops.rollSalvage({ npc, random })) { found += 1; tiers[drop.tier] += 1; }
    }
    return { found, tiers };
  };
  const common = count({ name: "Pithi Arrogator", groupName: "Asteroid Guristas Frigate" }, 200000);
  assert.ok(common.found > 100 && common.found < 300, `${common.found} schematics from 200000 salvages`);
  assert.strictEqual(common.tiers[3] + common.tiers[4] + common.tiers[5], 0, "a common pirate's wreck gave tier III or higher");
  assert.strictEqual(count(null, 50000).found, 0, "a wreck with no NPC behind it gave a schematic");
  // Forcing the chance shows what each rank can give.
  const officerTiers = new Set();
  let seed = 3;
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let index = 0; index < 2000; index += 1) {
    const roll = drops.rollSalvage({ npc: { name: "Tobias Kruzhor", groupName: "Asteroid Serpentis Officer" }, random: () => (index % 2 ? random() : 0) });
    for (const drop of roll) officerTiers.add(drop.tier);
  }
  assert.ok(!officerTiers.has(1) && !officerTiers.has(2), "an officer's wreck gave tier I or II");
  assert.strictEqual(drops.rollSalvage({ npc: null, random: always }).length, 0, "a player's wreck gave a schematic");
  assert.strictEqual(drops.rollSalvage({ npc: { name: "Pithi Arrogator", groupName: "Asteroid Guristas Frigate" }, random: always }).length, 1);
});

test("reprocessing a module gives a schematic for that kind of module, its tier by meta group", () => {
  const drops = require(path.join(MOD, "server", "lib", "drops"));
  assert.strictEqual(drops.gradeOf({ 1692: 5 }), "officer");
  assert.strictEqual(drops.gradeOf({ 1692: 6 }), "deadspace");
  assert.strictEqual(drops.gradeOf({ 1692: 4 }), "faction");
  assert.strictEqual(drops.gradeOf({ 1692: 2 }), "tech2");
  assert.strictEqual(drops.gradeOf({ 633: 0 }), "tech1");
  assert.strictEqual(drops.gradeOf({ 633: 5 }), "tech2");
  let seed = 11;
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const turretFamilies = catalogue.familiesForGroup(53).map((family) => family.key);
  const tech1 = drops.rollReprocess({ grade: "tech1", familyKeys: turretFamilies, quantity: 100000, random });
  assert.ok(tech1.length > 350 && tech1.length < 650, `${tech1.length} schematics from 100000 Tech I turrets`);
  for (const drop of tech1) {
    assert.ok(drop.tier <= 2, "a Tech I module gave tier III or higher");
    assert.ok(turretFamilies.includes(catalogue.schematicOf(drop.typeID).family), "a turret gave a schematic that does not work on turrets");
  }
  const officer = drops.rollReprocess({ grade: "officer", familyKeys: turretFamilies, quantity: 100000, random });
  assert.ok(officer.some((drop) => drop.tier === 5) && officer.every((drop) => drop.tier >= 2));
  assert.deepStrictEqual(drops.rollReprocess({ grade: "tech1", quantity: 0, random }), []);
});

test("containers and hull sections hold schematics by security and depth", () => {
  const drops = require(path.join(MOD, "server", "lib", "drops"));
  let seed = 11;
  const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const count = (fn, runs = 20000) => {
    const tiers = [0, 0, 0, 0, 0, 0];
    let found = 0;
    for (let index = 0; index < runs; index += 1) for (const drop of fn()) { found += 1; tiers[drop.tier] += 1; }
    return { rate: found / runs, tiers };
  };
  const high = count(() => drops.rollContainer({ band: "highsec", random }));
  assert.ok(high.rate > 0.02 && high.rate < 0.06, `highsec container rate ${high.rate}`);
  assert.strictEqual(high.tiers[3] + high.tiers[4] + high.tiers[5], 0, "highsec cans give tiers I and II only");
  const weave = count(() => drops.rollContainer({ band: "highsec", weaveDepth: 5, random }));
  assert.ok(weave.rate > 0.12, `depth 5 container rate ${weave.rate}`);
  assert.ok(weave.tiers[5] > 0, "deep weave cans give tier V");
  const hull = count(() => drops.rollDerelict({ weaveDepth: 1, random }));
  assert.ok(hull.rate > 0.07 && hull.rate < 0.13, `depth 1 hull section rate ${hull.rate}`);
  assert.deepStrictEqual(drops.rollContainer({ band: "nowhere", random }), []);
});

test("a weave find comes out modified within the tiers' ceilings, more so deeper", () => {
  if (!SDE) return SKIP;
  const finds = require(path.join(MOD, "server", "lib", "finds"));
  const cat = catalogue.current();
  const gun = typeByName("150mm Light AutoCannon I");
  const base = attrsOf(gun._key);
  const groupID = Number(gun.groupID);
  let seed = 23;
  const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const roll = (depth, runs = 300) => {
    const out = { tiers: [0, 0, 0, 0, 0, 0], families: 0, made: 0 };
    for (let index = 0; index < runs; index += 1) {
      const made = finds.modify({ groupID, baseAttrs: base, depth, random });
      if (!made) continue;
      out.made += 1;
      out.tiers[made.tier] += 1;
      const keys = Object.keys(made.record.applied);
      out.families += new Set(keys.map((key) => key.split(":")[0])).size;
      // Every benefit stays within the highest tier's ceiling, and every cost within the cost limit.
      const ceiling = engine.ceilingOf(cat, made.tier);
      for (const [attr, delta] of Object.entries(made.record.deltas)) {
        const good = engine.goodOf(cat, Number(attr), groupID);
        if (delta * good > 0) assert.ok(delta * good <= ceiling + 1e-6, `attribute ${attr} at ${delta} past ${ceiling}`);
        else assert.ok(-delta * good <= Number(cat.tiers.costLimit) + 1e-6, `attribute ${attr} cost ${delta}`);
      }
      assert.strictEqual(made.record.by, 0, "no pilot made a find");
    }
    return out;
  };
  const shallow = roll(3);
  const deep = roll(6);
  assert.ok(shallow.made > 250 && deep.made > 250, `made ${shallow.made} and ${deep.made}`);
  assert.strictEqual(shallow.tiers[4] + shallow.tiers[5], 0, "depth 3 gives nothing above tier III");
  assert.strictEqual(deep.tiers[1] + deep.tiers[2], 0, "depth 6 gives nothing below tier III");
  assert.ok(deep.families / deep.made > shallow.families / shallow.made + 0.5, "deeper finds carry more families");
  assert.strictEqual(finds.modify({ groupID: 0, baseAttrs: {}, depth: 4, random }), null, "a module no schematic works on is not made");
});

// The matcher, on the tree's own static data: every family keeps its hand groups, rigs stay out,
// passive modules take Fine Calibration, and its tier IV shrinks the drawback only when the
// module pays another cost.
test("the generic matcher covers the module groups the families are made for", () => {
  if (!SDE) return SKIP;
  const sdeWorld = require(path.join(MOD, "tools", "sdeWorld.js")).load(root);
  const raw = JSON.parse(fs.readFileSync(catalogue.FILE, "utf8"));
  const built = catalogue.build(raw, sdeWorld.world);
  assert.ok(built.matched, String(catalogue.matchError()));
  const rigGroups = new Set(sdeWorld.world.moduleTypes().filter((type) => sdeWorld.world.slot(type.typeID) === "rig").map((type) => Number(type.groupID)));
  for (const family of built.families) {
    const notGroups = new Set();
    for (const entry of family.notGroups || []) for (const id of typeof entry === "number" ? [entry] : raw.groupSets[entry] || []) notGroups.add(Number(id));
    for (const groupID of catalogue.handGroups(family, raw)) {
      // Another mod's group (the hull cutters) is kept only where the world has its modules.
      if (groupID >= raw.match.customFrom) continue;
      if (!notGroups.has(groupID)) assert.ok(family.groupIDs.includes(groupID), `${family.key} lost hand group ${groupID}`);
    }
    for (const groupID of family.groupIDs) assert.ok(!rigGroups.has(groupID), `${family.key} matched rig group ${groupID}`);
  }
  const fine = built.byKey.get("fineCalibration");
  for (const groupID of [38, 61, 329, 762, 763]) assert.ok(fine.groupIDs.includes(groupID), `Fine Calibration misses group ${groupID}`);
  assert.ok(!fine.groupIDs.includes(53), "Fine Calibration matched energy turrets");
  const extender = typeByName("Medium Shield Extender I");
  const at = (tier) => engine.preview({ family: fine, tier, groupID: 38, baseAttrs: attrsOf(extender._key), record: null, cat: built });
  const bloom = (result) => result.changes.find((change) => change.attr === 983);
  assert.ok(!bloom(at(1)).benefit, "tier I grows the extender's signature bloom");
  assert.ok(bloom(at(4)).benefit, "tier IV shrinks the extender's signature bloom");
});

(async () => {
  for (const run of pending) await run();
  console.log(`\n${pending.length - failures - skipped} passed, ${failures} failed, ${skipped} skipped`);
  process.exitCode = failures ? 1 : 0;
})();
