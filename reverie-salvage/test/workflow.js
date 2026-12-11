"use strict";

// Runs inside the test install (test/run.js) after probe.js, in a process started with
// REVERIE_TYPE_LAYER=server, so the type layer is on from boot as it is on a trial server. It
// follows one pilot's way from the market to alloys, in order, through the game's own code:
// the cutter blueprint, its materials, the cutter's dogma as fitting reads it, the mining
// snapshot an activation builds, cutting a Rifter wreck down to nothing, salvaging every panel
// it gave into the Salvage Hold, and refining those alloys at a station.

const assert = require("assert");
const path = require("path");

const core = globalThis[Symbol.for("reverie.core")];
const game = (relative) => require(core.paths.resolveTarget(relative));
const own = (name) => require(path.join(__dirname, "..", "server", "lib", name));

let failures = 0;
let stopped = false;
function check(name, fn) {
  if (stopped) { console.log(`--    skipped: ${name}`); return; }
  try { fn(); console.log(`ok    ${name}`); } catch (error) {
    failures += 1;
    stopped = true; // each step needs the one before it
    console.log(`FAIL  ${name}\n      ${String(error && error.stack || error).split("\n").join("\n      ")}`);
  }
}
function spyOn(object, key, fake) {
  const before = object[key];
  object[key] = fake;
  return () => { object[key] = before; };
}

const CUTTER = 5241; // Hull Panel Cutter I
const CUTTER_BLUEPRINT = 28751;
const SALVAGER_I = 25861;
const RIFTER = 587;
const SALVAGE_HOLD = 137;
const CHARACTER_ID = 140000901;
const SHIP_ID = 990000000901;
const SYSTEM_ID = 30000142;

const registry = game("services/inventory/itemTypeRegistry");
const ref = game("services/_shared/referenceData");
const industry = game("services/industry/industryStaticData");

check("the type layer is on from boot", () => {
  const status = core.typeLayer.status();
  assert.strictEqual(status.active, true, status.reason);
  assert.ok(status.mods.some((mod) => mod.id === "reverie-salvage"), "salvage is not in the layer");
});

check("1. the market: the cutter blueprint is a published blueprint the layer stocks", () => {
  const blueprint = registry.resolveItemByTypeID(CUTTER_BLUEPRINT);
  assert.ok(blueprint, "no blueprint type");
  assert.strictEqual(blueprint.name, "Hull Panel Cutter I Blueprint");
  assert.strictEqual(Number(blueprint.categoryID), 9, "not a blueprint category");
  assert.ok(blueprint.published !== false && blueprint.published !== 0, "not published");
  const stock = core.typeLayer.layer().marketStock || [];
  assert.ok(stock.some((entry) => entry.typeID === CUTTER_BLUEPRINT), "not stocked");
});

let materials = [];
check("2. building: the blueprint makes the cutter from materials that all exist", () => {
  const definition = industry.getBlueprintDefinitionByTypeID(CUTTER_BLUEPRINT);
  assert.ok(definition, "no blueprint definition");
  assert.strictEqual(definition.productTypeID, CUTTER);
  const manufacturing = definition.activities && definition.activities.manufacturing;
  assert.ok(manufacturing && Number(manufacturing.time) > 0, "no manufacturing time");
  materials = manufacturing.materials || [];
  assert.ok(materials.length > 0, "no materials");
  for (const material of materials) {
    const type = registry.resolveItemByTypeID(Number(material.typeID));
    assert.ok(type, `material ${material.typeID} is not a type`);
    assert.ok(Number(material.quantity) > 0, `material ${material.typeID} quantity ${material.quantity}`);
  }
  for (const skill of manufacturing.skills || []) assert.ok(registry.resolveItemByTypeID(Number(skill.typeID)), `skill ${skill.typeID}`);
  assert.strictEqual(industry.getBlueprintDefinitionByProductTypeID(CUTTER).blueprintTypeID, CUTTER_BLUEPRINT);
});

check("2b. research: every tech 1 cutter blueprint researches, copies and invents a tech 2 blueprint that builds", () => {
  const exists = (list, what) => {
    for (const entry of list || []) assert.ok(registry.resolveItemByTypeID(Number(entry.typeID)), `${what} ${entry.typeID} is not a type`);
  };
  // The three original cutters' blueprints and the three new kinds'.
  for (const [t1Blueprint, t2Blueprint, t2Product] of [[28751, 992505, 992005], [22922, 992525, 992025], [28749, 992545, 992045],
    [992560, 992565, 992065], [992580, 992585, 992085], [992600, 992605, 992105],
    // The Hull Cutter Upgrade's.
    [992640, 992645, 992145]]) {
    const definition = industry.getBlueprintDefinitionByTypeID(t1Blueprint);
    assert.ok(definition, `no definition for ${t1Blueprint}`);
    const activities = definition.activities || {};
    for (const key of ["research_material", "research_time", "copying"]) {
      assert.ok(activities[key] && Number(activities[key].time) > 0, `${t1Blueprint} has no ${key}`);
    }
    const invention = activities.invention;
    assert.ok(invention, `${t1Blueprint} has no invention`);
    assert.strictEqual(Number(invention.products[0].typeID), t2Blueprint, `${t1Blueprint} invents ${invention.products[0].typeID}`);
    assert.ok(invention.products[0].probability > 0 && invention.products[0].probability < 1);
    exists(invention.materials, "datacore");
    exists(invention.skills, "invention skill");
    const t2 = industry.getBlueprintDefinitionByTypeID(t2Blueprint);
    assert.ok(t2, `no tech 2 blueprint ${t2Blueprint}`);
    assert.strictEqual(Number(t2.productTypeID), t2Product);
    assert.ok(!t2.activities.invention, `${t2Blueprint} invents again`);
    exists(t2.activities.manufacturing.materials, "tech 2 material");
    assert.ok(registry.resolveItemByTypeID(t2Product), `tech 2 product ${t2Product}`);
  }
});

let effectRecord = null;
check("3. fitting: the cutter's dogma, as fitting reads it, is the cutter's and not a mining laser's", () => {
  const type = registry.resolveItemByTypeID(CUTTER);
  assert.strictEqual(type.name, "Hull Panel Cutter I");
  assert.strictEqual(Number(type.groupID), 990050);
  const attributes = game("services/fitting/liveFittingState").getTypeAttributeMap(CUTTER) || {};
  assert.strictEqual(attributes[77], undefined, "fitting still sees a mining amount");
  assert.ok(Number(attributes[7900]) > 0, "fitting does not see the cut rate (attribute 7900)");
  assert.ok(Number(attributes[50]) > 0 && Number(attributes[30]) > 0, "no CPU or power grid need");
  assert.ok(Number(attributes[54]) > 0, "no range");
  assert.ok(Number(attributes[73]) > 0, "no cycle time");
  const skill = Number(attributes[182]);
  assert.ok(skill > 0 && registry.resolveItemByTypeID(skill), `required skill ${skill}`);
  const dogma = ref.readStaticTable("typeDogma");
  const effects = (dogma.typesByTypeID[String(CUTTER)].effects || []).map(Number);
  assert.ok(effects.includes(12), "not a high slot module (effect 12)");
  const miningDogma = game("services/mining/miningDogma");
  const records = effects.map((id) => dogma.effectTypesByID[String(id)]).filter(Boolean);
  effectRecord = records.find((record) => miningDogma.isMiningEffectRecord(record, { typeID: CUTTER })) || null;
  assert.ok(effectRecord, `no effect the mining runtime takes, in ${effects}`);
});

let snapshot = null;
check("4. activation: the mining snapshot is built for a cutter with no mining amount", () => {
  snapshot = game("services/mining/miningDogma").buildMiningModuleSnapshot({
    shipItem: { itemID: SHIP_ID, typeID: RIFTER, ownerID: CHARACTER_ID, flagID: 4 },
    moduleItem: { itemID: SHIP_ID + 1, typeID: CUTTER, locationID: SHIP_ID, flagID: 27, ownerID: CHARACTER_ID, online: true, singleton: 1, quantity: 1 },
    effectRecord,
    fittedItems: [],
    skillMap: new Map(),
  });
  assert.ok(snapshot, "no snapshot: the activation would fail with UNSUPPORTED_MODULE");
  assert.ok(Number(snapshot.maxRangeMeters) > 0, `range ${snapshot.maxRangeMeters}`);
  assert.ok(Number(snapshot.durationMs) > 0, `duration ${snapshot.durationMs}`);
  assert.ok(own("cuttingLaserCatalog").profileForType(CUTTER), "no cutting profile");
});

// A scene with a ship and a Rifter wreck, and the scene-side calls answered here.
const npcStore = game("space/npc/nativeNpcStore");
const wreckService = game("space/npc/nativeNpcWreckService");
const entities = new Map();
const scene = {
  systemID: SYSTEM_ID,
  getEntityByID: (id) => entities.get(Number(id)) || null,
  getCurrentSimTimeMs: () => Date.now(),
};
const ship = { itemID: SHIP_ID, typeID: RIFTER, characterID: CHARACTER_ID, systemID: SYSTEM_ID, position: { x: 0, y: 0, z: 0 }, radius: 40 };
entities.set(SHIP_ID, ship);
const restores = [];
restores.push(spyOn(wreckService, "spawnNativeWreck", (systemID, wreckID) => {
  const record = npcStore.getNativeWreck(Number(wreckID));
  if (!record) return { success: false, errorMsg: "NO_RECORD" };
  entities.set(Number(wreckID), { itemID: Number(wreckID), typeID: record.typeID, nativeNpcWreck: true, position: record.position, radius: record.radius || 20 });
  return { success: true };
}));
restores.push(spyOn(wreckService, "destroyNativeWreck", (wreckID) => {
  entities.delete(Number(wreckID));
  try { npcStore.removeNativeWreckCascade(Number(wreckID)); } catch (_) { /* gone */ }
  return { success: true };
}));

let wreckID = 0;
const panels = [];
check("5. cutting: a Hull Panel Cutter I cuts a Rifter wreck to nothing and leaves alloy panels", () => {
  const allocated = npcStore.allocateWreckID({ transient: true });
  wreckID = Number(allocated && allocated.success ? allocated.data : 0);
  assert.ok(wreckID > 0, "no wreck ID");
  const now = Date.now();
  const stored = npcStore.upsertNativeWreck({
    wreckID, typeID: 26557, groupID: 186, categoryID: 2, itemName: "Rifter Wreck", sourceTypeID: RIFTER, ownerID: 1000127,
    systemID: SYSTEM_ID, position: { x: 2000, y: 0, z: 0 }, velocity: { x: 0, y: 0, z: 0 }, createdAtMs: now, expiresAtMs: now + 3600000,
    conditionState: { damage: 0, charge: 1, armorDamage: 0, shieldCharge: 0, incapacitated: false },
  }, { transient: true });
  assert.ok(stored && stored.success !== false, `wreck not stored: ${stored && stored.errorMsg}`);
  entities.set(wreckID, { itemID: wreckID, typeID: 26557, nativeNpcWreck: true, position: { x: 2000, y: 0, z: 0 }, radius: 30 });
  const cutting = own("wreckCutting");
  const helpers = { getTargetsForEntity: () => [...entities.keys()].filter((id) => id !== SHIP_ID) };
  let cycles = 0;
  let last = null;
  while (cycles < 200) {
    cycles += 1;
    last = cutting.executeCutCycle(scene, ship, { typeID: CUTTER, targetID: wreckID }, Date.now(), { efficiency: 1, preparedCycle: { snapshot } }, helpers);
    assert.ok(last && last.success, `cycle ${cycles} stopped: ${last && last.stopReason}`);
    panels.push(...(last.data.panels || []));
    if (last.data.depleted) break;
  }
  assert.ok(last.data.depleted, `the wreck was not cut away in ${cycles} cycles`);
  assert.ok(!entities.has(wreckID), "the wreck is still in space");
  assert.ok(panels.length > 0, "no panels");
  const alloys = new Set(own("cuttingLaserCatalog").ALLOY_TYPE_IDS.map(Number));
  const modelled = new Set([75781, 80246, 80247, 90038]);
  for (const panel of panels) {
    // The panel's alloys are kept beside the store's record, in salvageWreckState.
    const stored = npcStore.getNativeWreck(panel.panelID);
    assert.ok(stored && stored.wreckPanel === undefined, `panel ${panel.panelID} has its cutting state in the store's record`);
    const record = cutting.withCuttingState(stored);
    assert.ok(record && record.wreckPanel, `panel ${panel.panelID} has no record`);
    assert.ok(modelled.has(Number(record.typeID)), `panel type ${record.typeID} is not a layer debris model`);
    assert.strictEqual(Number(record.groupID), 186, "a panel is not a wreck to the salvager");
    for (const typeID of Object.keys(record.wreckPanel.alloys)) assert.ok(alloys.has(Number(typeID)), `panel holds ${typeID}`);
  }
  console.log(`      ${cycles} cycles, ${panels.length} panels`);
});

check("5b. modified cutter: a cutter whose item carries its own numbers cuts with them", () => {
  const catalog = own("cuttingLaserCatalog");
  const base = catalog.profileForType(CUTTER);
  const moduleID = SHIP_ID + 1;
  // An unmodified cutter, and a cycle with no module item, cut with the type's profile.
  assert.strictEqual(catalog.profileForModule({ itemID: moduleID, typeID: CUTTER }, CUTTER), base);
  assert.strictEqual(catalog.profileForModule(null, CUTTER), base);
  // The game keeps an item's own values in its customInfo, as a schematic writes them.
  const modified = {
    itemID: moduleID, typeID: CUTTER,
    customInfo: JSON.stringify({ evejsDynamicItem: {
      itemID: moduleID, resultTypeID: CUTTER, sourceTypeID: CUTTER,
      attributes: { 7900: base.hpPerCycle * 1.5, 7901: 1.4, 7903: 2 },
      baseAttributes: { 7900: base.hpPerCycle, 7901: base.commonReach, 7903: base.partsFactor },
    } }),
  };
  const profile = catalog.profileForModule(modified, CUTTER);
  // The snapshot an activation builds for the modified cutter carries the item's own hull cut,
  // which is what the cycle cuts with once the ship's fit has had its say.
  const snapshotOf = (moduleItem) => game("services/mining/miningDogma").buildMiningModuleSnapshot({
    shipItem: { itemID: SHIP_ID, typeID: RIFTER, ownerID: CHARACTER_ID, flagID: 4 },
    moduleItem: { ...moduleItem, locationID: SHIP_ID, flagID: 27, ownerID: CHARACTER_ID, online: true, singleton: 1, quantity: 1 },
    effectRecord, fittedItems: [], skillMap: new Map(),
  });
  assert.strictEqual(snapshotOf(modified).moduleAttributes[7900], base.hpPerCycle * 1.5);
  assert.strictEqual(catalog.profileWithFit(profile, snapshotOf(modified)), profile, "a fit that changes nothing made a new profile");
  assert.strictEqual(catalog.profileWithFit(profile, null), profile);
  assert.strictEqual(profile.hpPerCycle, base.hpPerCycle * 1.5);
  assert.strictEqual(profile.commonReach, 0.99, "a kept share above 0.99 is not held to it");
  assert.strictEqual(profile.partsFactor, 2);
  assert.strictEqual(profile.rareReach, base.rareReach, "a number the item does not change moved");
  assert.strictEqual(profile.key, base.key);

  // One cycle on a fresh wreck takes half as much hull again as the plain cutter's cycle.
  const cutting = own("wreckCutting");
  const helpers = { getTargetsForEntity: () => [...entities.keys()].filter((id) => id !== SHIP_ID) };
  const cutOnce = (moduleItem) => {
    const id = Number(npcStore.allocateWreckID({ transient: true }).data);
    const now = Date.now();
    npcStore.upsertNativeWreck({
      wreckID: id, typeID: 26557, groupID: 186, categoryID: 2, itemName: "Rifter Wreck", sourceTypeID: RIFTER, ownerID: 1000127,
      systemID: SYSTEM_ID, position: { x: 2000, y: 0, z: 0 }, velocity: { x: 0, y: 0, z: 0 }, createdAtMs: now, expiresAtMs: now + 3600000,
      conditionState: { damage: 0, charge: 1, armorDamage: 0, shieldCharge: 0, incapacitated: false },
    }, { transient: true });
    entities.set(id, { itemID: id, typeID: 26557, nativeNpcWreck: true, position: { x: 2000, y: 0, z: 0 }, radius: 30 });
    const result = cutting.executeCutCycle(scene, ship, { typeID: CUTTER, targetID: id, moduleID }, now,
      { efficiency: 1, preparedCycle: { snapshot: snapshotOf(moduleItem), moduleItem } }, helpers);
    assert.ok(result && result.success, `the cycle stopped: ${result && result.stopReason}`);
    const state = cutting.withCuttingState(npcStore.getNativeWreck(id));
    const cut = state && state.cutting ? state.cutting.hpStart - state.cutting.hpLeft : NaN;
    wreckService.destroyNativeWreck(id);
    return cut;
  };
  const plainCut = cutOnce({ itemID: moduleID, typeID: CUTTER });
  const modifiedCut = cutOnce(modified);
  assert.ok(plainCut > 0, `the plain cutter cut ${plainCut}`);
  assert.ok(Math.abs(modifiedCut / plainCut - 1.5) < 1e-6, `the modified cutter cut ${modifiedCut} against ${plainCut}`);
});

check("5c. upgrade: an online Hull Cutter Upgrade makes every cutter on the ship cycle faster and cut more, for more CPU", () => {
  const UPGRADE_I = 992140;
  const UPGRADE_II = 992145;
  const miningDogma = game("services/mining/miningDogma");
  const cutterItem = { itemID: SHIP_ID + 1, typeID: CUTTER, locationID: SHIP_ID, flagID: 27, ownerID: CHARACTER_ID, online: true, singleton: 1, quantity: 1 };
  const low = (index, typeID, online = true) => ({
    itemID: SHIP_ID + 10 + index, typeID, locationID: SHIP_ID, flagID: 11 + index, ownerID: CHARACTER_ID, online, singleton: 1, quantity: 1,
    moduleState: { online },
  });
  const fitted = (...lows) => miningDogma.buildMiningModuleSnapshot({
    shipItem: { itemID: SHIP_ID, typeID: RIFTER, ownerID: CHARACTER_ID, flagID: 4 },
    moduleItem: cutterItem, effectRecord, fittedItems: [cutterItem, ...lows], skillMap: new Map(),
  });
  const near = (actual, expected, what) => assert.ok(Math.abs(actual / expected - 1) < 1e-6, `${what}: ${actual}, expected ${expected}`);
  const plain = fitted();
  const base = own("cuttingLaserCatalog").profileForType(CUTTER);
  near(plain.moduleAttributes[7900], base.hpPerCycle, "a cutter alone");
  // One Hull Cutter Upgrade I: 5% more hull a cycle, 3% off the cycle, 10% more CPU.
  const one = fitted(low(0, UPGRADE_I));
  near(one.moduleAttributes[7900], base.hpPerCycle * 1.05, "hull cut with one upgrade");
  near(one.durationMs, plain.durationMs * 0.97, "cycle time with one upgrade");
  near(one.moduleAttributes[50], plain.moduleAttributes[50] * 1.1, "CPU with one upgrade");
  // An offline upgrade does nothing.
  const offline = fitted(low(0, UPGRADE_I, false));
  near(offline.moduleAttributes[7900], base.hpPerCycle, "hull cut with an offline upgrade");
  near(offline.durationMs, plain.durationMs, "cycle time with an offline upgrade");
  // Two stack in full, as Mining Laser Upgrades do.
  const two = fitted(low(0, UPGRADE_I), low(1, UPGRADE_II));
  near(two.moduleAttributes[7900], base.hpPerCycle * 1.05 * 1.09, "hull cut with two upgrades");
  near(two.durationMs, plain.durationMs * 0.97 * 0.945, "cycle time with two upgrades");
  // The game rounds a CPU need to two places.
  assert.ok(Math.abs(two.moduleAttributes[50] - plain.moduleAttributes[50] * 1.1 * 1.125) < 0.01, `CPU with two upgrades: ${two.moduleAttributes[50]}`);
  // An upgrade that a schematic has changed gives the cutters its own numbers.
  const modifiedUpgrade = {
    ...low(0, UPGRADE_I),
    customInfo: JSON.stringify({ evejsDynamicItem: {
      itemID: SHIP_ID + 10, resultTypeID: UPGRADE_I, sourceTypeID: UPGRADE_I,
      attributes: { 7905: 10, 7906: -6 }, baseAttributes: { 7905: 5, 7906: -3 },
    } }),
  };
  const tuned = fitted(modifiedUpgrade);
  near(tuned.moduleAttributes[7900], base.hpPerCycle * 1.1, "hull cut with a modified upgrade");
  near(tuned.durationMs, plain.durationMs * 0.94, "cycle time with a modified upgrade");
  // A mining laser on the same ship is left alone.
  const MINER_I = 483;
  const minerItem = { ...cutterItem, itemID: SHIP_ID + 2, typeID: MINER_I, flagID: 28 };
  const dogma = ref.readStaticTable("typeDogma");
  const minerEffect = (dogma.typesByTypeID[String(MINER_I)].effects || []).map((id) => dogma.effectTypesByID[String(id)])
    .find((record) => record && miningDogma.isMiningEffectRecord(record, { typeID: MINER_I }));
  const miner = (...lows) => miningDogma.buildMiningModuleSnapshot({
    shipItem: { itemID: SHIP_ID, typeID: RIFTER, ownerID: CHARACTER_ID, flagID: 4 },
    moduleItem: minerItem, effectRecord: minerEffect, fittedItems: [minerItem, ...lows], skillMap: new Map(),
  });
  assert.strictEqual(miner(low(0, UPGRADE_I)).durationMs, miner().durationMs, "the upgrade changed a mining laser's cycle");
  assert.strictEqual(miner(low(0, UPGRADE_I)).miningAmountM3, miner().miningAmountM3, "the upgrade changed a mining laser's yield");

  // The cycle cuts with the fitted number: 5% more hull off a fresh wreck with one upgrade.
  const cutting = own("wreckCutting");
  const helpers = { getTargetsForEntity: () => [...entities.keys()].filter((id) => id !== SHIP_ID) };
  const cutOnce = (cycleSnapshot) => {
    const id = Number(npcStore.allocateWreckID({ transient: true }).data);
    const now = Date.now();
    npcStore.upsertNativeWreck({
      wreckID: id, typeID: 26557, groupID: 186, categoryID: 2, itemName: "Rifter Wreck", sourceTypeID: RIFTER, ownerID: 1000127,
      systemID: SYSTEM_ID, position: { x: 2000, y: 0, z: 0 }, velocity: { x: 0, y: 0, z: 0 }, createdAtMs: now, expiresAtMs: now + 3600000,
      conditionState: { damage: 0, charge: 1, armorDamage: 0, shieldCharge: 0, incapacitated: false },
    }, { transient: true });
    entities.set(id, { itemID: id, typeID: 26557, nativeNpcWreck: true, position: { x: 2000, y: 0, z: 0 }, radius: 30 });
    const result = cutting.executeCutCycle(scene, ship, { typeID: CUTTER, targetID: id, moduleID: cutterItem.itemID }, now,
      { efficiency: 1, preparedCycle: { snapshot: cycleSnapshot, moduleItem: cutterItem } }, helpers);
    assert.ok(result && result.success, `the cycle stopped: ${result && result.stopReason}`);
    const state = cutting.withCuttingState(npcStore.getNativeWreck(id));
    const cut = state && state.cutting ? state.cutting.hpStart - state.cutting.hpLeft : NaN;
    wreckService.destroyNativeWreck(id);
    return cut;
  };
  const plainCut = cutOnce(plain);
  const upgradedCut = cutOnce(one);
  assert.ok(plainCut > 0, `the plain cutter cut ${plainCut}`);
  near(upgradedCut, plainCut * 1.05, "hull cut off a wreck with one upgrade");

  // The upgrade builds from minerals and reprocesses back into them.
  const built = industry.getBlueprintDefinitionByProductTypeID(UPGRADE_I);
  assert.strictEqual(built.blueprintTypeID, 992640);
  const repro = game("services/reprocessing/reprocessingStaticData");
  for (const typeID of own("salvageModuleFamily").variants().filter((variant) => variant.kind === "upgrade").map((variant) => variant.typeID)) {
    assert.ok((repro.getTypeMaterials(typeID) || []).length >= 5, `${typeID} reprocesses into nothing`);
  }
  // A cutter made of one of CCP's mining lasers answers from the layer as well (core 0.6.3), with
  // its blueprint's minerals and its own row, which is what keeps a portion at the type's size.
  const cutterProfile = repro.getReprocessingProfile(5241);
  assert.deepStrictEqual(cutterProfile.materials.map((m) => [m.materialTypeID, m.quantity]), [[34, 1324], [35, 481], [36, 119], [37, 60]]);
  assert.deepStrictEqual([cutterProfile.name, cutterProfile.categoryID, cutterProfile.portionSize], ["Hull Panel Cutter I", 7, 1]);
});

const itemStore = game("services/inventory/itemStore");
check("6. salvaging: a Salvager I takes every panel apart into the Salvage Hold", () => {
  // The pilot, in the throwaway store: the item store grants only to a character it knows.
  const wrote = game("gameStore/index").write("characters", `/${CHARACTER_ID}`, {
    characterID: CHARACTER_ID, characterName: "Workflow Pilot", shipID: SHIP_ID, shipTypeID: RIFTER, solarSystemID: SYSTEM_ID,
  });
  assert.ok(wrote && wrote.success !== false, `no pilot: ${wrote && wrote.errorMsg}`);
  const cutting = own("wreckCutting");
  for (const panel of panels) {
    let guard = 0;
    for (;;) {
      assert.ok(guard++ < 10, `panel ${panel.panelID} never came apart`);
      const result = cutting.salvagePanelCycle({
        scene, entity: ship, targetEntity: entities.get(panel.panelID), effectState: { typeID: SALVAGER_I },
        characterID: CHARACTER_ID, rewardLocationID: SHIP_ID, shipID: SHIP_ID,
        cargoSnapshot: { availableVolume: 1e6 }, salvageHoldFree: 1e6, skillMap: new Map(), nowMs: Date.now(), helpers: {},
      });
      if (result.success) continue;
      assert.strictEqual(result.stopReason, "target", `salvaging stopped: ${result.stopReason}`);
      assert.ok(result.data && result.data.salvaged, "the panel was not finished");
      break;
    }
    assert.ok(!entities.has(panel.panelID), `panel ${panel.panelID} is still in space`);
  }
  const inHold = itemStore.listCharacterItems(CHARACTER_ID, { locationID: SHIP_ID, flagID: SALVAGE_HOLD }) || [];
  const alloys = new Set(own("cuttingLaserCatalog").ALLOY_TYPE_IDS.map(Number));
  const held = inHold.filter((item) => alloys.has(Number(item.typeID)));
  assert.ok(held.length > 0, `no alloys in the Salvage Hold: ${JSON.stringify(inHold.map((item) => [item.typeID, item.flagID]))}`);
  const byType = new Map();
  for (const item of held) byType.set(Number(item.typeID), (byType.get(Number(item.typeID)) || 0) + 1);
  for (const [typeID, stacks] of byType) assert.strictEqual(stacks, 1, `type ${typeID} is in ${stacks} stacks`);
  console.log(`      ${held.map((item) => `${item.stacksize ?? item.quantity} ${registry.resolveItemByTypeID(item.typeID).name}`).join(", ")}`);
});

check("6b. reclamation: rockets work a second Rifter wreck down to nothing, and the haul is left in a canister", () => {
  const allocated = npcStore.allocateWreckID({ transient: true });
  const captureWreckID = Number(allocated && allocated.success ? allocated.data : 0);
  assert.ok(captureWreckID > 0, "no wreck ID");
  const now = Date.now();
  const stored = npcStore.upsertNativeWreck({
    wreckID: captureWreckID, typeID: 26557, groupID: 186, categoryID: 2, itemName: "Rifter Wreck", sourceTypeID: RIFTER, ownerID: 1000127,
    systemID: SYSTEM_ID, position: { x: 0, y: 4000, z: 0 }, velocity: { x: 0, y: 0, z: 0 }, createdAtMs: now, expiresAtMs: now + 3600000,
    conditionState: { damage: 0, charge: 1, armorDamage: 0, shieldCharge: 0, incapacitated: false },
  }, { transient: true });
  assert.ok(stored && stored.success !== false, `wreck not stored: ${stored && stored.errorMsg}`);
  entities.set(captureWreckID, { itemID: captureWreckID, typeID: 26557, nativeNpcWreck: true, position: { x: 0, y: 4000, z: 0 }, radius: 30 });
  const captures = own("reclamationCaptures");
  const cutting = own("wreckCutting");
  const profile = own("reclamationMissiles").profileForCharge(992800);
  // The fake scene cannot put a container in space, so the canister is recorded here.
  const canisters = [];
  const undo = spyOn(cutting, "spawnSalvageContainer", (sceneArg, where, record, entries, ownerID, nowMs, options) => {
    canisters.push({ entries, ownerID, typeID: options && options.typeID });
    return 1;
  });
  const holdBefore = (itemStore.listCharacterItems(CHARACTER_ID, { locationID: SHIP_ID }) || [])
    .reduce((sum, item) => sum + Number(item.stacksize ?? item.quantity ?? 0), 0);
  // The game reads a pilot's holds only from an entity of kind "ship", as every real ship is.
  const kindBefore = ship.kind;
  ship.kind = "ship";
  try {
    const started = [];
    for (let shots = 0; shots < 20; shots += 1) {
      const capture = captures.start({ scene, sourceShipID: SHIP_ID, characterID: CHARACTER_ID, targetID: captureWreckID, profile }, Date.now());
      if (!capture) break;
      assert.ok(capture.hpChunk > 0, "a rocket reserved no HP");
      started.push(capture);
      if (cutting.captureWreckState(entities.get(captureWreckID)).hpLeft <= 1e-6) break;
    }
    assert.ok(started.length > 0, "no capture started on the wreck");
    assert.ok(cutting.captureWreckState(entities.get(captureWreckID)).hpLeft <= 1e-6, `the wreck still has hull after ${started.length} rockets`);
    assert.strictEqual(started[0].endMs - started[0].startMs, 10_000, "a rocket does not work for 10 seconds");
    const reserved = started.reduce((sum, capture) => sum + capture.entries.reduce((n, entry) => n + Number(entry.quantity), 0), 0);
    assert.ok(reserved > 0, "the rockets reserved nothing to bring back");
    // Halfway through, the wreck is still in space and shows damage.
    captures.tick(started[0].startMs + 5_000);
    assert.ok(entities.has(captureWreckID), "the wreck went before its warheads were done");
    const halfway = Number(entities.get(captureWreckID).conditionState && entities.get(captureWreckID).conditionState.damage);
    assert.ok(halfway > 0 && halfway < 1, `damage halfway is ${halfway}`);
    const result = captures.tick(Math.max(...started.map((capture) => capture.endMs)));
    assert.strictEqual(result.finished, started.length);
    assert.strictEqual(result.working, 0);
    assert.ok(!entities.has(captureWreckID), "the worked-out wreck is still in space");
    const holdAfter = (itemStore.listCharacterItems(CHARACTER_ID, { locationID: SHIP_ID }) || [])
      .reduce((sum, item) => sum + Number(item.stacksize ?? item.quantity ?? 0), 0);
    const inShip = holdAfter - holdBefore;
    const inCanisters = canisters.reduce((sum, canister) => sum + canister.entries.reduce((n, entry) => n + Number(entry.quantity), 0), 0);
    for (const canister of canisters) assert.strictEqual(canister.typeID, 992820, "the haul was not left in a Reclamation Canister");
    assert.strictEqual(inShip, 0, `${inShip} units went to the ship, and a warhead's haul never does`);
    assert.strictEqual(inCanisters, reserved, `reserved ${reserved}, the canisters hold ${inCanisters}`);
    console.log(`      ${started.length} rockets, ${reserved} units in ${canisters.length} canisters`);
  } finally {
    if (kindBefore === undefined) delete ship.kind; else ship.kind = kindBefore;
    undo();
    captures.stopTimer();
    captures._testing.state().captures = [];
  }
});

check("6c. reclamation: torpedoes work a battleship wreck that is an inventory item down to nothing, and it goes", () => {
  // A player or mission kill leaves a wreck that is an item, not a native NPC wreck; it is finished by
  // inventoryWreckCutting.finish, which the step above never reaches.
  const created = itemStore.createSpaceItemForCharacter(CHARACTER_ID, SYSTEM_ID, registry.resolveItemByTypeID(26514), {
    position: { x: 0, y: 8000, z: 0 },
  });
  assert.ok(created && created.success, `no wreck item: ${created && created.errorMsg}`);
  const item = created.data;
  const itemWreckID = Number(item && item.itemID);
  assert.ok(itemWreckID > 0, `no wreck item ID in ${JSON.stringify(Object.keys(created.data || {}))}`);
  entities.set(itemWreckID, { itemID: itemWreckID, typeID: 26514, kind: "wreck", systemID: SYSTEM_ID, position: { x: 0, y: 8000, z: 0 }, radius: 500 });
  const captures = own("reclamationCaptures");
  const cutting = own("wreckCutting");
  const profile = own("reclamationMissiles").profileForCharge(992805);
  const undo = spyOn(cutting, "spawnSalvageContainer", () => 1);
  // The salvager takes a finished wreck's ball off the scene with this call.
  scene.removeDynamicEntity = (id) => { entities.delete(Number(id)); return { success: true }; };
  const kindBefore = ship.kind;
  ship.kind = "ship";
  try {
    const started = [];
    for (let shots = 0; shots < 40; shots += 1) {
      const capture = captures.start({ scene, sourceShipID: SHIP_ID, characterID: CHARACTER_ID, targetID: itemWreckID, profile }, Date.now());
      assert.ok(capture, `torpedo ${shots + 1} started no capture`);
      started.push(capture);
      if (cutting.captureWreckState(entities.get(itemWreckID)).hpLeft <= 1e-6) break;
    }
    assert.ok(cutting.captureWreckState(entities.get(itemWreckID)).hpLeft <= 1e-6, `the wreck still has hull after ${started.length} torpedoes`);
    // A launcher left on repeat: the gate takes no more torpedoes for the wreck, and one already
    // in flight starts no work, so the last warhead at work is the last.
    assert.strictEqual(captures.usedUp(entities.get(itemWreckID)), true, "the used-up wreck still takes torpedoes");
    const late = captures.start({ scene, sourceShipID: SHIP_ID, characterID: CHARACTER_ID, targetID: itemWreckID, profile }, Date.now());
    assert.strictEqual(late, null, "a torpedo that found nothing on the wreck started work on it");
    assert.ok(entities.has(itemWreckID), "the wreck went before its warheads were done");
    const result = captures.tick(Math.max(...started.map((capture) => capture.endMs)));
    assert.strictEqual(result.finished, started.length);
    assert.ok(!entities.has(itemWreckID), "the worked-out wreck is still in space");
    assert.ok(!itemStore.findItemById(itemWreckID), "the worked-out wreck is still an item");
    console.log(`      ${started.length} torpedoes`);
  } finally {
    if (kindBefore === undefined) delete ship.kind; else ship.kind = kindBefore;
    delete scene.removeDynamicEntity;
    undo();
    captures.stopTimer();
    captures._testing.state().captures = [];
  }
});

check("6d. composite scrap: the wreck of a killed Cerberus remembers its hull and holds Titanium Carbide Scrap", () => {
  // The game's wreck only says "Caldari Cruiser Wreck", which is read as a Caracal's.
  const created = itemStore.createSpaceItemForCharacter(CHARACTER_ID, SYSTEM_ID, registry.resolveItemByTypeID(26495), {
    position: { x: 0, y: 12000, z: 0 },
  });
  assert.ok(created && created.success, `no wreck item: ${created && created.errorMsg}`);
  const wreckID = Number(created.data.itemID);
  const entity = { itemID: wreckID, typeID: 26495, kind: "wreck", systemID: SYSTEM_ID, position: { x: 0, y: 12000, z: 0 }, radius: 200 };
  const inventoryCut = own("inventoryWreckCutting");
  const scrap = own("compositeScrap");
  const CERBERUS = 11993;
  try {
    const plain = inventoryCut.recordOf(entity);
    assert.strictEqual(plain.hullTypeID, 0);
    assert.deepStrictEqual(scrap.scrapFor(plain.hullTypeID || plain.sourceTypeID, () => 0), [], "a Tech I stand-in holds composite scrap");
    const told = inventoryCut.rememberHull(wreckID, CERBERUS);
    assert.ok(told && told.success !== false, `the hull was not recorded: ${told && told.errorMsg}`);
    const record = inventoryCut.recordOf(entity);
    assert.strictEqual(record.hullTypeID, CERBERUS);
    assert.notStrictEqual(record.sourceTypeID, CERBERUS, "the stand-in hull still gives the metal");
    // Cutting state saved on the item keeps the hull.
    inventoryCut.save(record);
    assert.strictEqual(inventoryCut.recordOf(entity).hullTypeID, CERBERUS);
    const held = scrap.scrapFor(record.hullTypeID, () => 0);
    assert.ok(held.some((entry) => entry.itemType === 992901 && entry.quantity > 0), `no Titanium Carbide Scrap in ${JSON.stringify(held)}`);
  } finally {
    try { itemStore.removeInventoryItem(wreckID, { removeContents: true }); } catch (_) { /* best effort */ }
  }
});

check("6e. reclamation: every charge loads where its Scourge does and builds, each Tech I blueprint invents both Tech II charges, and each works a wreck", () => {
  const missiles = own("reclamationMissiles");
  const cutting = own("wreckCutting");
  const exists = (list, what) => {
    assert.ok((list || []).length > 0, `no ${what}`);
    for (const entry of list) assert.ok(registry.resolveItemByTypeID(Number(entry.typeID)), `${what} ${entry.typeID} is not a type`);
  };
  for (const charge of missiles.ALL) {
    const type = registry.resolveItemByTypeID(charge.typeID);
    const template = registry.resolveItemByTypeID(charge.templateTypeID);
    assert.ok(type, `${charge.name} is not a type`);
    assert.strictEqual(type.name, charge.name);
    assert.strictEqual(Number(type.groupID), Number(template.groupID), `${charge.name} is not in ${template.name}'s group`);
    const definition = industry.getBlueprintDefinitionByTypeID(charge.blueprintTypeID);
    assert.ok(definition, `${charge.name} has no blueprint definition`);
    assert.strictEqual(Number(definition.productTypeID), charge.typeID);
    exists(definition.activities.manufacturing.materials, `${charge.name} material`);
    const profile = missiles.profileForCharge(charge.typeID);
    assert.ok(profile.hpPerHit > 0 && profile.captureSeconds > 0, `${charge.name} has no capture profile`);
    if (charge.techLevel === 2) {
      assert.ok(!definition.activities.invention, `${charge.name}'s blueprint invents again`);
      const parent = missiles.CLASSES.find((entry) => entry.key === charge.parent);
      const invention = industry.getBlueprintDefinitionByTypeID(parent.blueprintTypeID).activities.invention;
      assert.ok(invention, `${parent.name}'s blueprint has no invention`);
      const product = invention.products.find((entry) => Number(entry.typeID) === charge.blueprintTypeID);
      assert.ok(product, `${parent.name}'s blueprint does not invent ${charge.name}`);
      assert.ok(product.probability > 0 && product.probability < 1);
      exists(invention.materials, "datacore");
      exists(invention.skills, "invention skill");
    }
  }
  // One hit of each on a fresh cruiser wreck reserves hull and a haul. The cruise missile and its
  // two Tech II kinds are the ones no client run has fired.
  for (const charge of missiles.ALL) {
    const created = itemStore.createSpaceItemForCharacter(CHARACTER_ID, SYSTEM_ID, registry.resolveItemByTypeID(26495), { position: { x: 0, y: 16000, z: 0 } });
    const wreckID = Number(created.data.itemID);
    entities.set(wreckID, { itemID: wreckID, typeID: 26495, kind: "wreck", systemID: SYSTEM_ID, position: { x: 0, y: 16000, z: 0 }, radius: 200 });
    try {
      const reserved = cutting.reserveCapture(scene, ship, entities.get(wreckID), missiles.profileForCharge(charge.typeID), Date.now(), { characterID: CHARACTER_ID });
      assert.ok(reserved && reserved.success, `${charge.name} reserved nothing: ${reserved && reserved.errorMsg}`);
      assert.ok(reserved.data.hpBefore - reserved.data.hpAfter > 0, `${charge.name} took no hull`);
      assert.ok((reserved.data.entries || []).length > 0, `${charge.name} brought nothing back`);
    } finally {
      entities.delete(wreckID);
      try { itemStore.removeInventoryItem(wreckID, { removeContents: true }); } catch (_) { /* best effort */ }
    }
  }
});

check("7. refining: every alloy in the hold refines into minerals at a station", () => {
  const repro = game("services/reprocessing/reprocessingStaticData");
  const inHold = itemStore.listCharacterItems(CHARACTER_ID, { locationID: SHIP_ID, flagID: SALVAGE_HOLD }) || [];
  for (const item of inHold) {
    const rows = repro.getTypeMaterials(Number(item.typeID)) || [];
    assert.ok(rows.length > 0, `${item.typeID} refines into nothing`);
    const type = registry.resolveItemByTypeID(Number(item.typeID));
    assert.ok(Number(type.portionSize || 1) >= 1, "no portion size");
  }
});

check("8. loot: cutters and salvagers sit in the loot tables' module pools beside every other module", () => {
  const loot = game("space/npc/npcLoot");
  loot._testing.clearRuleCandidateCache();
  const ids = (selector) => new Set(loot._testing.getRuleCandidatePool(selector).map((row) => Number(row.typeID)));
  const small = ids({ kind: "module", sizeBand: "small" });
  const large = ids({ kind: "module", sizeBand: "large" });
  // T1 and meta models in the low-tier pools of every size; T2, faction, deadspace, officer and civilian not.
  for (const typeID of [5241, 992001, 992004, 5243, 5235, 992060, 992080, 992100, SALVAGER_I, 992121, 992140, 992141, 992144]) {
    assert.ok(small.has(typeID), `${typeID} not in the small module pool`);
    assert.ok(large.has(typeID), `${typeID} not in the large module pool`);
  }
  for (const typeID of [992005, 30836, 992006, 992007, 992008, 992012, 992013, 992145, 992146, 992147, 992152]) assert.ok(!small.has(typeID), `${typeID} in the low-tier pool`);
  assert.ok(small.size > 30, `the pool is only ${small.size} types, so gear would be most of it`);
  // Faction, deadspace and officer models in the tables that name them (clean EveJS's Angel tables).
  const domination = ids({ kind: "module", grade: "faction", nameIncludes: ["Domination"] });
  for (const typeID of [992007, 992027, 992047, 992127, 992147]) assert.ok(domination.has(typeID), `${typeID} not with the Domination modules`);
  const gist = ids({ kind: "module", grade: "deadspace", nameIncludes: ["Gist"] });
  for (const typeID of [992008, 992011, 992131]) assert.ok(gist.has(typeID), `${typeID} not with the Gist modules`);
  const officers = ids({ kind: "module", grade: "officer", nameIncludes: ["Gotan", "Hakim", "Mizuro", "Tobias"] });
  for (const typeID of [992012, 992032, 992052, 992132, 992152]) assert.ok(officers.has(typeID), `${typeID} not with the officer modules`);
  // Not in the ammo or tank pools.
  assert.ok(!ids({ kind: "utility", sizeBand: "small" }).has(5241));
  // How much of each pool is salvage gear, for the drop rates in the README.
  const family = own("salvageModuleFamily");
  const share = (set) => `${[...set].filter((typeID) => family.variantOf(typeID)).length} of ${set.size}`;
  const pools = {
    small, medium: ids({ kind: "module", sizeBand: "medium" }), large, any: ids({ kind: "module" }),
    commander: ids({ kind: "module", grade: "faction" }), Domination: domination, Gist: gist, officers,
  };
  console.log(`      gear in the module pools: ${Object.entries(pools).map(([name, set]) => `${name} ${share(set)}`).join(", ")}`);
  // The player's setting takes them out again, at the next roll.
  const prefs = own("game").PREFERENCES_FILE;
  require("fs").writeFileSync(prefs, JSON.stringify({ gearInLoot: false }));
  try {
    loot.rollNpcLootEntries(null, { random: () => 0.99, source: {} });
    assert.ok(!ids({ kind: "module", sizeBand: "small" }).has(5241), "still in the pool with the setting off");
  } finally {
    require("fs").unlinkSync(prefs);
  }
  loot.rollNpcLootEntries(null, { random: () => 0.99, source: {} });
  assert.ok(ids({ kind: "module", sizeBand: "small" }).has(5241), "not back in the pool with the setting on");
});

for (const restore of restores.reverse()) restore();
console.log(failures ? `${failures} failed` : "workflow passed");
process.exit(failures ? 1 : 0);
