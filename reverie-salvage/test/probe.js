"use strict";

// Runs inside the test install (test/run.js) with the core preloaded as the game process. It loads
// the game modules the mod patches, without booting the world, and checks each way in.

const assert = require("assert");
const path = require("path");

const core = globalThis[Symbol.for("reverie.core")];
const game = (relative) => require(core.paths.resolveTarget(relative));
const own = (name) => require(path.join(__dirname, "..", "server", "lib", name));
const WRAPPED = Symbol.for("reverie.wrapped");

let failures = 0;
const pending = [];
function failed(name, error) {
  failures += 1;
  console.log(`FAIL  ${name}\n      ${String(error && error.stack || error).split("\n").join("\n      ")}`);
}
// A check that returns a promise is reported when it settles; the probe waits for all of them.
function check(name, fn) {
  try {
    const out = fn();
    if (out && typeof out.then === "function") {
      pending.push(out.then(() => console.log(`ok    ${name}`), (error) => failed(name, error)));
      return;
    }
    console.log(`ok    ${name}`);
  } catch (error) {
    failed(name, error);
  }
}
// Swap one export for a spy for the length of fn.
function spyOn(object, key, fake, fn) {
  const before = object[key];
  const calls = [];
  object[key] = (...args) => { calls.push(args); return fake(...args); };
  try { fn(calls); } finally { object[key] = before; }
}

check("the mod registered and declared its patches", () => {
  assert.ok(core, "no core");
  const mod = core.status().mods.find((m) => m.id === "reverie-salvage");
  assert.ok(mod, "mod not registered");
  assert.strictEqual(mod.state, "patched", `${mod.state}: ${mod.error}`);
});

const salvager = game("space/modules/salvagerRuntime");
const mining = game("services/mining/miningRuntime");

check("the file edits are in: salvagerRuntime and miningRuntime hand over their internals", () => {
  assert.strictEqual(typeof salvager.reverieInternals.buildSalvageRewardEntries, "function");
  assert.strictEqual(typeof salvager.reverieInternals.removeSalvageSceneEntity, "function");
  assert.strictEqual(typeof mining.reverieInternals, "function");
  const inner = mining.reverieInternals();
  for (const name of ["buildEntityMiningSnapshot", "getTargetsForEntity", "getMiningCommandSurfaceDistance", "resolveDestinationFlagForPlayer",
    "resolveEntityCharacterID", "syncMinedOreChangesToSession", "getPlayerShipStorageSnapshot"]) {
    assert.strictEqual(typeof inner[name], "function", name);
  }
  assert.ok(own("cutHelpers").available());
});

check("the mining snapshot lets a cutter with no mining amount through, and nothing else", () => {
  const text = require("fs").readFileSync(core.paths.resolveTarget("services/mining/miningDogma"), "utf8");
  assert.ok(text.includes('"mining.allowNoYield"'), "miningDogma.js has no allowNoYield hook point");
  const hooks = globalThis[Symbol.for("reverie.hooks")];
  assert.strictEqual(hooks.run("mining.allowNoYield", false, { moduleItem: { typeID: 5241 } }), true);
  assert.strictEqual(hooks.run("mining.allowNoYield", false, { moduleItem: { typeID: 992085 } }), true); // Field Reclaimer II
  assert.strictEqual(hooks.run("mining.allowNoYield", false, { moduleItem: { typeID: 483 } }), false); // Miner II
  assert.strictEqual(hooks.run("mining.allowNoYield", false, {}), false);
});

check("every patched export is wrapped", () => {
  assert.ok(mining.resolveMiningActivation[WRAPPED], "resolveMiningActivation");
  assert.ok(mining.executeMiningCycle[WRAPPED], "executeMiningCycle");
  assert.ok(game("space/npc/npcLoot").rollNpcLootEntries[WRAPPED], "rollNpcLootEntries");
  assert.ok(game("space/runtime/combatDestruction").destroyCombatEntity[WRAPPED], "destroyCombatEntity");
  assert.ok(game("space/runtime/weaponSnapshot").isValidWeaponSnapshotTarget[WRAPPED], "isValidWeaponSnapshotTarget");
  assert.ok(game("space/runtime/missileEntity").applyMissileHit[WRAPPED], "applyMissileHit");
  const holds = game("services/inventory/specialShipHoldRegistry");
  assert.ok(holds.isSpecialShipHoldItemAllowed[WRAPPED], "isSpecialShipHoldItemAllowed");
  assert.ok(holds.getSpecialShipHoldRestrictionMessage[WRAPPED], "getSpecialShipHoldRestrictionMessage");
  const broker = game("services/inventory/invBrokerService");
  assert.ok(broker.prototype.Handle_Add[WRAPPED], "Handle_Add");
  assert.ok(broker.prototype.Handle_MultiAdd[WRAPPED], "Handle_MultiAdd");
  const problems = core.patcher.status().problems.filter((p) => p.modIDs.includes("reverie-salvage"));
  assert.deepStrictEqual(problems, []);
});

check("the salvage chance gets the bonus (30% base, +15)", () => {
  assert.strictEqual(salvager._testing.calculateSalvageChancePercent(30, 0), 45);
  assert.strictEqual(salvager._testing.calculateSalvageChancePercent(95, 0), 100);
});

check("a hull panel's access difficulty follows its size", () => {
  const record = { wreckPanel: { size: "medium" }, typeID: 26934 };
  assert.strictEqual(salvager._testing.resolveAccessDifficultyBase({ typeID: 26934 }, null, record), 20);
  record.wreckPanel.size = "large";
  assert.strictEqual(salvager._testing.resolveAccessDifficultyBase({ typeID: 26934 }, null, record), 10);
});

check("a salvaged wreck gives metal scrap on top of CCP's roll", () => {
  const wreck = { kind: "wreck", typeID: 26557, itemName: "Guristas Frigate Wreck" };
  const entries = salvager._testing.buildSalvageRewardEntries(wreck, { callbacks: { random: () => 0.5 } });
  assert.ok(Array.isArray(entries) && entries.length > 0, JSON.stringify(entries));
  assert.ok(entries.some((entry) => Number(entry.itemType) === 15331), `no Metal Scraps in ${JSON.stringify(entries)}`);
});

check("an empty wreck happens less often (0.35 of CCP's chance)", () => {
  // random 0.1: CCP's small-wreck empty chance is 0.22, times 0.35 is 0.077, so not empty.
  const wreck = { kind: "wreck", typeID: 26557, itemName: "Guristas Frigate Wreck" };
  const entries = salvager._testing.buildSalvageRewardEntries(wreck, { callbacks: { random: () => 0.1 } });
  assert.ok(entries.length > 0);
});

check("NPC scavengers carry alloys in their cargo", () => {
  const entries = game("space/npc/npcLoot").rollNpcLootEntries(null, {
    random: () => 0.01,
    source: { npcTypeName: "Guristas Salvager", npcGroupName: "Asteroid Guristas Frigate" },
  });
  const alloys = new Set(own("cuttingLaserCatalog").ALLOY_TYPE_IDS.map(Number));
  const found = entries.filter((entry) => alloys.has(Number(entry.typeID)));
  assert.ok(found.length > 0, `no alloys in ${JSON.stringify(entries.map((e) => [e.typeID, e.quantity]))}`);
  for (const entry of found) {
    assert.ok(entry.itemType && entry.itemType.typeID === entry.typeID, "entry carries its type");
    assert.ok(entry.quantity >= 1);
  }
  const warship = game("space/npc/npcLoot").rollNpcLootEntries(null, {
    random: () => 0.01,
    source: { npcTypeName: "Guristas Despoiler", npcGroupName: "Asteroid Guristas Frigate" },
  });
  assert.ok(!warship.some((entry) => alloys.has(Number(entry.typeID))), "a warship carries none");
});

check("the loot tables' selectors ask the mod, which leaves CCP's types alone while the type layer is off", () => {
  const text = require("fs").readFileSync(core.paths.resolveTarget("space/npc/npcLoot"), "utf8");
  assert.ok(text.includes('"loot.selectorKind"'), "npcLoot.js has no selectorKind hook point");
  const hooks = globalThis[Symbol.for("reverie.hooks")];
  // The layer is off in this test, so 5241 is still CCP's mining laser and Salvager I is CCP's.
  assert.strictEqual(hooks.run("loot.selectorKind", null, { typeID: 5241 }, "module", {}), null);
  assert.strictEqual(hooks.run("loot.selectorKind", null, { typeID: 25861 }, "module", {}), null);
  assert.strictEqual(hooks.run("loot.selectorKind", null, { typeID: 2046 }, "module", {}), null); // Damage Control I
  const loot = game("space/npc/npcLoot");
  const pool = loot._testing.getRuleCandidatePool({ kind: "module", sizeBand: "small" }).map((row) => Number(row.typeID));
  assert.ok(!pool.includes(5241) && !pool.includes(25861), "no salvage gear in the module pool without the layer");
});

check("the launcher's Configure form (preferences.json) sets the tunables, live", () => {
  const fs = require("fs");
  const settings = own("game");
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "evejs-launcher.mod.json"), "utf8"));
  const fields = manifest.settings.fields;
  // Every form field has a tunable, and every default is the code's own.
  const defaults = { EVEJS_SALVAGE_CHANCE_BONUS: 15, EVEJS_SALVAGE_EMPTY_FACTOR: 0.35, EVEJS_SALVAGE_SCRAP: 1, EVEJS_SALVAGE_ALLOYS: 0,
    EVEJS_SALVAGE_HULL_RECOVERY: 0, EVEJS_SALVAGE_COMPOSITES: 0.03, EVEJS_CUT_SPEED: 1, EVEJS_CUT_RECOVERY: 0.2, EVEJS_CUT_CONTAINERS: 2, EVEJS_CUT_WRECK_HOLD_MINUTES: 30,
    EVEJS_CAPTURE_SPEED: 1, EVEJS_CAPTURE_TIME: 1 };
  for (const field of fields) {
    const entry = settings.PREFERENCES[field.key[0]];
    assert.ok(entry, `${field.id} has no tunable`);
    if (entry[1] === null) assert.strictEqual(field.default, true, field.id);
    else assert.ok(Math.abs(field.default * entry[1] - defaults[entry[0]]) < 1e-9, `${field.id} default ${field.default} is not ${defaults[entry[0]]}`);
  }
  assert.strictEqual(fields.length, Object.keys(settings.PREFERENCES).length);
  assert.strictEqual(settings.number("EVEJS_SALVAGE_CHANCE_BONUS", 15), 15);
  fs.writeFileSync(settings.PREFERENCES_FILE, JSON.stringify({ salvageChanceBonus: 25, emptyWreckPct: 50, gearInLoot: false }));
  try {
    assert.strictEqual(settings.number("EVEJS_SALVAGE_CHANCE_BONUS", 15), 25);
    assert.strictEqual(settings.number("EVEJS_SALVAGE_EMPTY_FACTOR", 0.35), 0.5);
    assert.strictEqual(settings.flag("EVEJS_SALVAGE_GEAR_LOOT", true), false);
    assert.strictEqual(settings.number("EVEJS_CUT_SPEED", 1), 1, "an unsaved field keeps its default");
    assert.strictEqual(salvager._testing.calculateSalvageChancePercent(30, 0), 55, "the salvager reads it at once");
  } finally {
    fs.unlinkSync(settings.PREFERENCES_FILE);
  }
  // mtime resolution: a later stat sees the file gone.
  assert.strictEqual(settings.number("EVEJS_SALVAGE_CHANCE_BONUS", 15), 15);
});

check("the Salvage Hold takes scrap and says what it takes", () => {
  const holds = game("services/inventory/specialShipHoldRegistry");
  assert.strictEqual(holds.isSpecialShipHoldItemAllowed(15331, 137), true);
  assert.strictEqual(holds.isSpecialShipHoldItemAllowed(30497, 137), true);
  assert.notStrictEqual(holds.isSpecialShipHoldItemAllowed(34, 137), true, "Tritanium is not salvage");
  assert.match(holds.getSpecialShipHoldRestrictionMessage(137), /salvage materials, alloys and scrap/);
});

check("salvage is split between the Salvage Hold and cargo in whole units", () => {
  const routing = own("salvageHoldRouting");
  const split = routing.plan([{ itemType: 15331, quantity: 10 }, { itemType: 34, quantity: 5 }], 1000, 1000);
  assert.deepStrictEqual(split.hold.map((e) => [e.itemType, e.quantity]), [[15331, 10]]);
  assert.deepStrictEqual(split.cargo.map((e) => [e.itemType, e.quantity]), [[34, 5]]);
  assert.deepStrictEqual(split.left, []);
});

check("a cutter's activation and cycle go to wreck cutting; a mining laser's do not", () => {
  const cutting = own("wreckCutting");
  spyOn(cutting, "executeCutCycle", () => ({ success: false, stopReason: "spy" }), (calls) => {
    const scene = { getEntityByID: () => null, getCurrentSimTimeMs: () => 1000 };
    const result = mining.executeMiningCycle(scene, { itemID: 1 }, { typeID: 5241, targetID: 9 }, 1000, {});
    assert.strictEqual(result.stopReason, "spy");
    assert.strictEqual(calls.length, 1);
    assert.strictEqual(calls[0][4].efficiency, 1);
    // Out of capacitor: the original stops the cycle itself, and the cutter is not asked.
    assert.strictEqual(mining.executeMiningCycle(scene, { itemID: 1 }, { typeID: 5241, targetID: 9 }, 1000, { efficiency: 0 }).stopReason, "cycle");
    assert.strictEqual(calls.length, 1);
  });
  spyOn(cutting, "resolveCutActivation", () => ({ matched: true, success: false, errorMsg: "SPY" }), (calls) => {
    const scene = { getEntityByID: () => null, getCurrentSimTimeMs: () => 1000 };
    const effectRecord = { effectID: 67, name: "miningLaser", effectName: "miningLaser", guid: "effects.Mining" };
    const result = mining.resolveMiningActivation(scene, { itemID: 1 }, { typeID: 5241, itemID: 2 }, effectRecord, { targetID: 9 });
    if (mining.isMiningEffectRecord(effectRecord, { typeID: 5241 })) {
      assert.strictEqual(result.errorMsg, "SPY");
      assert.strictEqual(calls.length, 1);
    } else {
      assert.strictEqual(calls.length, 0, "a record that is not mining went to the cutter");
    }
  });
  assert.strictEqual(cutting.isCutterEffectState({ typeID: 483 }), false, "Miner II is not a cutter");
});

check("guns on a native wreck destroy it through the wreck service", () => {
  const wrecks = game("space/npc/nativeNpcWreckService");
  spyOn(wrecks, "destroyNativeWreck", () => ({ success: true, spy: true }), (calls) => {
    const scene = { getCurrentSimTimeMs: () => 5000 };
    const result = game("space/runtime/combatDestruction").destroyCombatEntity(scene, { nativeNpcWreck: true, itemID: 77 }, {});
    assert.strictEqual(result.spy, true);
    assert.strictEqual(calls[0][0], 77);
    assert.strictEqual(calls[0][1].nowMs, 5000);
  });
});

check("a reclamation missile goes only at a wreck, and nothing else changes for other missiles", () => {
  const snapshots = game("space/runtime/weaponSnapshot");
  const cutting = own("wreckCutting");
  const told = [];
  const attacker = { itemID: 1, session: { characterID: 140000001, sendNotification: (...args) => told.push(args) } };
  const ship = { itemID: 2, kind: "ship" };
  const wreck = { itemID: 3, kind: "wreck" };
  spyOn(cutting, "cuttableRecordOf", (entity) => (entity === wreck ? { wreckID: 3 } : null), () => {
    // At a ship: refused, and the pilot told once in a while, not on every cycle.
    assert.strictEqual(snapshots.isValidWeaponSnapshotTarget(attacker, ship, { family: "missileLauncher", chargeTypeID: 992800 }), false);
    assert.strictEqual(snapshots.isValidWeaponSnapshotTarget(attacker, ship, { family: "missileLauncher", chargeTypeID: 992805 }), false);
    assert.strictEqual(told.length, 1, "the refusal was not said once");
    assert.match(JSON.stringify(told[0]), /can only be fired at a wreck/);
    // At no target at all: refused quietly.
    assert.strictEqual(snapshots.isValidWeaponSnapshotTarget(attacker, null, { family: "missileLauncher", chargeTypeID: 992801 }), false);
  });
  // An ordinary missile is not asked about wrecks (the original answers; this one has no health).
  spyOn(cutting, "cuttableRecordOf", () => { throw new Error("asked about a Scourge Rocket"); }, () => {
    snapshots.isValidWeaponSnapshotTarget(attacker, { itemID: 4 }, { family: "missileLauncher", chargeTypeID: 266 });
  });
});

check("a reclamation missile's hit starts a capture instead of doing damage, after the Evolve pass", async () => {
  const missiles = game("space/runtime/missileEntity");
  const cutting = own("wreckCutting");
  const captures = own("reclamationCaptures");
  const removed = [];
  const wreck = { itemID: 3, kind: "wreck", position: { x: 0, y: 0, z: 0 } };
  const attacker = { itemID: 1, session: { characterID: 140000001 } };
  const sent = [];
  const watcher = { sendNotification: (...args) => sent.push(args) };
  const scene = {
    systemID: 30000142,
    sessions: new Map([[7, watcher], [8, {}]]),
    getEntityByID: (id) => ({ 1: attacker, 3: wreck })[id] || null,
    getCurrentSimTimeMs: () => 9000,
    unregisterDynamicEntity: (entity, options) => removed.push([entity, options]),
  };
  const missile = { itemID: 50, typeID: 992803, sourceShipID: 1, launchModules: [11, 12], missileSnapshot: { chargeTypeID: 992803, family: "missileLauncher" } };
  const reserved = [];
  const before = cutting.reserveCapture;
  cutting.reserveCapture = (...args) => {
    reserved.push(args);
    return { success: true, data: { characterID: 140000001, entries: [{ itemType: 11725, quantity: 4 }], hpBefore: 6000, hpAfter: 1000, hpMax: 6000 } };
  };
  try {
    const result = missiles.applyMissileHit(scene, missile, wreck, { nowMs: 8000 });
    assert.deepStrictEqual(result, { impact: true, damageResult: null, destroyResult: null });
    assert.strictEqual(removed.length, 1);
    assert.strictEqual(removed[0][1].missileHitExplosion, true);
    assert.strictEqual(reserved.length, 0, "the warhead reserved its share inside the Evolve pass");
    await new Promise((resolve) => setImmediate(resolve));
    assert.strictEqual(reserved.length, 1);
    const [, who, target, profile, , options] = reserved[0];
    assert.strictEqual(who, attacker);
    assert.strictEqual(target, wreck);
    // Two grouped heavy launchers: twice a heavy missile's 2500, over a heavy missile's work time.
    assert.strictEqual(profile.hpPerHit, 5000);
    assert.strictEqual(profile.captureSeconds, 20);
    assert.strictEqual(options.characterID, 140000001);
    const [capture] = captures.pending();
    assert.ok(capture, "no capture in progress");
    assert.strictEqual(capture.hpChunk, 5000);
    assert.strictEqual(capture.endMs - capture.startMs, 20000);
    assert.deepStrictEqual(capture.entries, [{ itemType: 11725, quantity: 4 }]);
    // Every pilot in the system hears that the warhead has taken hold, so a client with the wreck
    // on its grid can draw it at work.
    assert.strictEqual(sent.length, 1, "the capture was not announced");
    const [eventName, , [text]] = sent[0];
    assert.strictEqual(eventName, "OnReverieSalvageCapture");
    assert.deepStrictEqual(JSON.parse(text), { event: "start", captureID: capture.id, wreckID: 3, shipID: 1, seconds: 20, size: 1, style: "standard" });
    const fury = captures._testing.lookOf({ id: 9, wreckID: 3, shipID: 1, startMs: 0, endMs: 26000 }, "cruiseFury");
    assert.strictEqual(fury.style, "heavy");
    assert.strictEqual(fury.size, 1.3);
    assert.strictEqual(captures._testing.lookOf({ id: 9, startMs: 0, endMs: 0 }, "rocketJavelin").style, "fine");
  } finally {
    cutting.reserveCapture = before;
    captures.stopTimer();
    captures._testing.state().captures = [];
  }
});

check("a finished capture shows the damage as it works, then hands the haul over and finishes a used-up wreck", () => {
  const cutting = own("wreckCutting");
  const captures = own("reclamationCaptures");
  const shown = [];
  const finished = [];
  const canisters = [];
  const wreck = { itemID: 3, conditionState: { damage: 0 } };
  const sent = [];
  const scene = { systemID: 30000142, sessions: new Map([[7, { sendNotification: (...args) => sent.push(args) }]]),
    getEntityByID: (id) => (id === 3 ? wreck : null), getCurrentSimTimeMs: () => 1 };
  const swaps = {
    captureWreckState: () => ({ hpLeft: 0, hpMax: 1000 }),
    broadcastDamage: (s, entity, damage) => { shown.push(damage); entity.conditionState = { damage }; },
    finishWreck: (s, entity, wreckID) => finished.push(wreckID),
    spawnSalvageContainer: (s, where, record, entries) => { canisters.push(entries); return 77; },
  };
  const before = Object.fromEntries(Object.keys(swaps).map((key) => [key, cutting[key]]));
  Object.assign(cutting, swaps);
  try {
    // The ship has gone, so the whole haul goes in a canister by the wreck.
    captures._testing.state().captures = [{ id: 1, scene, systemID: 30000142, wreckID: 3, shipID: 1, characterID: 140000001,
      entries: [{ itemType: 11725, quantity: 4 }], hpChunk: 1000, position: { x: 0, y: 0, z: 0 }, radius: 50, startMs: 0, endMs: 10000 }];
    captures.tick(5000);
    assert.ok(Math.abs(shown[0] - 0.5) < 1e-9, `halfway shows ${shown[0]}`);
    assert.deepStrictEqual(finished, [], "the wreck went while a warhead was at work");
    captures.tick(10000);
    assert.deepStrictEqual(canisters, [[{ itemType: 11725, quantity: 4 }]]);
    assert.deepStrictEqual(finished, [3]);
    assert.deepStrictEqual(captures.pending(), []);
    assert.deepStrictEqual(sent.map(([name, , [body]]) => [name, JSON.parse(body)]),
      [["OnReverieSalvageCapture", { event: "end", captureID: 1, wreckID: 3, shipID: 1 }]]);
    const text = captures._testing.deliveryText({ warheads: 1, left: 3 });
    assert.strictEqual(text, "Your reclamation warhead left 3 units of salvage in a Reclamation Canister beside the wreck.");
  } finally {
    Object.assign(cutting, before);
    captures.stopTimer();
    captures._testing.state().captures = [];
  }
});

check("an emptied Reclamation Canister leaves space, and a canister with salvage or a Cargo Container is left alone", () => {
  const canisters = own("reclamationCanisters");
  const itemStore = game("services/inventory/itemStore");
  const custody = game("services/inventory/itemCustody");
  const characterState = game("services/character/characterState");
  const spaceRuntime = game("space/runtime");
  const records = {
    501: { itemID: 501, typeID: 992820, flagID: 0, ownerID: 140000001, locationID: 30000142 },
    502: { itemID: 502, typeID: 992820, flagID: 0, ownerID: 140000001, locationID: 30000142 },
    503: { itemID: 503, typeID: 23, flagID: 0, ownerID: 140000001, locationID: 30000142, expiresAtMs: 5 },
  };
  const contents = { 501: [], 502: [{ itemID: 9 }], 503: [] };
  const transfers = [];
  const told = [];
  const removedBalls = [];
  const swaps = [
    [itemStore, "findItemById", (id) => records[id] || null],
    [itemStore, "listContainerItems", (owner, id) => contents[id] || []],
    [custody, "transfer", (request) => { transfers.push(request); return { success: true, data: { changes: [{ removed: true, previousData: records[request.items.itemID] }] } }; }],
    [characterState, "emitItemsChangedForSession", (session, now, before) => told.push([now.locationID, before.itemID])],
    [spaceRuntime, "getSceneForSession", () => null],
    [spaceRuntime, "findSceneContainingDynamicEntity", () => null],
    [spaceRuntime, "removeDynamicEntity", (descriptor, id, options) => removedBalls.push([descriptor, id, options.terminalDestructionEffectID])],
  ];
  const before = swaps.map(([object, key]) => object[key]);
  swaps.forEach(([object, key, fake]) => { object[key] = fake; });
  try {
    const session = { characterID: 140000001 };
    assert.strictEqual(canisters.expireIfEmpty(session, 502), false, "a canister with salvage in it was removed");
    assert.strictEqual(canisters.expireIfEmpty(session, 503), false, "a Cargo Container is the game's to remove");
    assert.strictEqual(canisters.expireIfEmpty(session, 999), false);
    assert.deepStrictEqual(transfers, []);
    assert.strictEqual(canisters.expireIfEmpty(session, 501), true);
    assert.strictEqual(transfers.length, 1);
    assert.strictEqual(transfers[0].items.itemID, 501);
    assert.strictEqual(transfers[0].options.removeContents, false);
    assert.deepStrictEqual(told, [[10, 501]], "the pilot's client was not told the canister had gone");
    assert.deepStrictEqual(removedBalls, [[30000142, 501, 3]]);
  } finally {
    swaps.forEach(([object, key], index) => { object[key] = before[index]; });
  }
  // The game's own check hands every emptied space container to the mod.
  assert.ok(game("services/ship/jettisonRuntime").maybeExpireEmptySpaceContainer[WRAPPED], "maybeExpireEmptySpaceContainer is not patched");
});

check("a capture takes whole units of each stack at its share", () => {
  const { takeStackShare, mergeEntries } = own("wreckCutting")._testing;
  const { taken, kept } = takeStackShare([{ itemType: 25588, quantity: 10 }, { itemType: 25589, quantity: 1 }], 0.25, () => 0.9);
  assert.deepStrictEqual(taken, [{ itemType: 25588, quantity: 2 }]);
  assert.deepStrictEqual(kept, [{ itemType: 25588, quantity: 8 }, { itemType: 25589, quantity: 1 }]);
  assert.deepStrictEqual(takeStackShare([{ itemType: 25589, quantity: 1 }], 0.25, () => 0.1).taken, [{ itemType: 25589, quantity: 1 }]);
  assert.deepStrictEqual(mergeEntries([[{ itemType: 11725, quantity: 2 }], [{ itemType: 11725, quantity: 3 }, { itemType: 1, quantity: 0 }]]),
    [{ itemType: 11725, quantity: 5 }]);
  const catalog = own("reclamationMissiles");
  assert.strictEqual(catalog.CLASSES.length, 6);
  assert.strictEqual(catalog.VARIANTS.length, 12);
  assert.strictEqual(new Set(catalog.ALL.map((entry) => entry.typeID)).size, 18, "two charges share a type ID");
  assert.strictEqual(catalog.profileForCharge(992800).hpPerHit, 700);
  assert.strictEqual(catalog.profileForCharge(266), null);
  assert.ok(catalog.profileForCharge(992805).commonReach < 0.6, "a capture reaches as far as a careful cut");
  // Tech II sidegrades: Rage takes more of the wreck and frees less of it; Javelin the reverse.
  const rage = catalog.profileForCharge(992830);
  const javelin = catalog.profileForCharge(992831);
  const rocket = catalog.profileForCharge(992800);
  assert.strictEqual(rage.hpPerHit, 1120);
  assert.ok(rage.commonReach < rocket.commonReach && rage.partsFactor < rocket.partsFactor, "Rage is not cruder");
  assert.ok(javelin.hpPerHit < rocket.hpPerHit && javelin.captureSeconds > rocket.captureSeconds, "Javelin is not slower");
  assert.ok(javelin.commonReach > rocket.commonReach && javelin.partsFactor > rocket.partsFactor, "Javelin is not finer");
  assert.strictEqual(catalog.classForType(992832).name, "Reclamation Fury Light Missile");
  assert.ok(catalog.classForType(992841).description.startsWith("An ultra-heavy capture torpedo."), "the Tech II text lost its Tech I paragraph");
});

check("the salvage service answers for other mods and bots", () => {
  const service = core.services.use("salvage", "1");
  assert.ok(service, "no salvage service");
  assert.strictEqual(service.isCutterType(5241), true);
  assert.strictEqual(service.isCutterType(483), false);
  // The three tech 1 cutters and the module family's 43 others.
  const cutters = service.cutterTypes();
  assert.ok([5235, 5241, 5243, 992005, 992060, 992105].every((id) => cutters.includes(id)), JSON.stringify(cutters));
  assert.strictEqual(cutters.length, 46);
  assert.strictEqual(service.isCutterType(992080), true); // Field Reclaimer I
  assert.strictEqual(service.isCutterType(992120), false); // Salvager family
  assert.ok(service.salvagerTypes().includes(25861) && service.salvagerTypes().includes(30836));
  // The nine Hull Cutter Upgrades are neither cutters nor salvagers.
  assert.deepStrictEqual(service.upgradeTypes(), [992140, 992141, 992142, 992143, 992144, 992145, 992146, 992147, 992152]);
  assert.strictEqual(service.isCutterType(992140), false);
  assert.strictEqual(service.moduleVariant(992145).name, "Hull Cutter Upgrade II");
  assert.strictEqual(service.moduleVariant(992005).name, "Hull Panel Cutter II");
  assert.strictEqual(service.salvageHoldAccepts(15331), true);
  const minerals = service.hullMinerals(587); // Rifter
  assert.ok(minerals && minerals[34] > 0, `Rifter hull minerals ${JSON.stringify(minerals)}`);
  const alloys = service.hullAlloys(minerals, 0.6, () => 0.5);
  const known = new Set(service.alloyTypeIDs().map(Number));
  assert.ok(alloys.length > 0 && alloys.every((drop) => known.has(Number(drop.typeID)) && drop.quantity > 0), JSON.stringify(alloys));
  assert.strictEqual(service.hullMinerals(15331), null, "Metal Scraps is not a hull");
});

check("a Rifter wreck's cutting HP comes from its hull and starts whole", () => {
  const cutting = own("wreckCutting");
  const record = { sourceTypeID: 587, typeID: 26557 };
  const hp = cutting.hullCutHP(record);
  assert.ok(hp > 0 && hp < 1000, `Rifter cut HP ${hp}`);
  assert.strictEqual(cutting.hullLeftShare(record), 1);
  assert.strictEqual(cutting.hullLeftShare({ cutting: { hpMax: 800, hpLeft: 200 } }), 0.25);
});

check("hooks registered by the mod", () => {
  const names = core.hooks.status().filter((h) => h.handlers.some((x) => x.mod === "reverie-salvage")).map((h) => h.name).sort();
  assert.deepStrictEqual(names, ["loot.selectorKind", "mining.allowNoYield", "salvage.accessDifficultyBase", "salvage.cargoFull", "salvage.chanceBonus", "salvage.cycle",
    "salvage.emptyFactor", "salvage.extraRoom", "salvage.rewardEntries", "salvage.rewardSplit"]);
  const faulted = core.hooks.status().flatMap((h) => h.handlers.filter((x) => x.faults > 0).map((x) => `${h.name} ${x.faults}`));
  assert.deepStrictEqual(faulted, []);
});

// The type layer as a clean server gets it: composed from the installed mods, then read through
// the core's hook points in referenceData and industryStaticData. REVERIE_TYPE_LAYER=server
// stands in for a patched client (the ledger), which this test has none of.
check("the composed type layer reaches the server's tables through the core's hook points", () => {
  const compose = require(path.join(core.paths.modsDir, "reverie-core", "client", "compose"));
  const { layer, errors } = compose.compose();
  assert.deepStrictEqual(errors, []);
  assert.ok(layer.mods.some((mod) => mod.id === "reverie-salvage"), "salvage has no layer");
  // Every tech 1 cutter blueprint is sold where Salvager I Blueprint is, priced against it.
  const stock = new Map(layer.marketStock.map((entry) => [entry.typeID, entry]));
  const reclamationBlueprints = own("reclamationMissiles").CLASSES.map((entry) => entry.blueprintTypeID);
  const t1Family = [...stock.keys()].filter((id) => id >= 992500 && !reclamationBlueprints.includes(id));
  assert.deepStrictEqual([28751, 22922, 28749].map((id) => stock.has(id)), [true, true, true], "an original cutter blueprint is not stocked");
  assert.deepStrictEqual(t1Family, [992560, 992580, 992600, 992640], "family tech 1 blueprints stocked");
  // Every tech 1 cutter is sold where Salvager I is, and the tech 1 upgrade where Mining Laser Upgrade I is.
  const family = own("salvageModuleFamily");
  const t1Modules = family.variants().filter((variant) => variant.tier === "t1" && variant.kind !== "salvager");
  assert.deepStrictEqual(t1Modules.map((variant) => variant.typeID).sort((a, b) => a - b), [5235, 5241, 5243, 992060, 992080, 992100, 992140]);
  for (const variant of t1Modules) {
    const entry = stock.get(variant.typeID);
    assert.ok(entry, `${variant.name} is not on the market`);
    assert.strictEqual(entry.like, variant.kind === "upgrade" ? 22542 : 25861, variant.name);
    assert.ok(entry.basePrice > 0, `${variant.name} has no price`);
  }
  assert.strictEqual(stock.get(992140).basePrice, 24960, "the upgrade is not priced as Mining Laser Upgrade I is");
  assert.strictEqual(stock.get(992640).basePrice, 250000, "the upgrade's blueprint is not priced as Mining Laser Upgrade I Blueprint is");
  for (const variant of family.variants()) {
    if (variant.tier !== "t1") assert.ok(!stock.has(variant.typeID), `${variant.name} is on the market`);
  }
  assert.strictEqual(layer.marketStock.length, 20);
  for (const entry of layer.marketStock) {
    assert.strictEqual(entry.mod, "reverie-salvage");
    if (reclamationBlueprints.includes(entry.typeID) || family.variantOf(entry.typeID)) continue;
    assert.strictEqual(entry.like, 25862);
    assert.strictEqual(entry.likeBasePrice, 332640);
  }
  // Each Tech I reclamation missile blueprint is sold where its Scourge blueprint is; Tech II ones never.
  own("reclamationMissiles").CLASSES.forEach((charge) => {
    assert.strictEqual(stock.get(charge.blueprintTypeID).like, charge.templateBlueprintTypeID, charge.name);
  });
  own("reclamationMissiles").VARIANTS.forEach((charge) => assert.ok(!stock.has(charge.blueprintTypeID), `${charge.name} Blueprint is on the market`));
  // The reclamation icon is in the layer, and every charge and blueprint wears it.
  assert.ok(layer.icons.some((icon) => Number(icon.iconID) === 1158), "no reclamation icon in the layer");
  // The client knows every reclamation charge and its warhead style, for its look in flight.
  const styles = (layer.clientData || {})["reverie-salvage"].reclamation;
  assert.strictEqual(Object.keys(styles).length, 18);
  assert.strictEqual(styles["992803"], "standard");
  assert.strictEqual(styles["992836"], "heavy");
  assert.strictEqual(styles["992837"], "fine");
  assert.strictEqual(stock.get(28751).basePrice, 332640);
  assert.strictEqual(stock.get(22922).basePrice, 415800);
  assert.strictEqual(stock.get(t1Family[0]).basePrice, 498960);
  assert.ok(!stock.has(992505), "a tech 2 blueprint is on the market");
  compose.save(layer);
  const registry = game("services/inventory/itemTypeRegistry");
  assert.strictEqual(registry.resolveItemByTypeID(5241).name, "Dual Diode Mining Laser I");
  assert.strictEqual(registry.resolveItemByTypeID(992005), null, "a family type before the layer is on");
  const { panelLook } = own("wreckCutting")._testing;
  const plain = panelLook("small", "common", 100);
  assert.strictEqual(plain.type.typeID, 26935, "a panel took a debris model before the client had it");
  assert.strictEqual(plain.radius, null);
  process.env.REVERIE_TYPE_LAYER = "server";
  try {
    const live = core.typeLayer.applyLive();
    assert.strictEqual(live.active, true, live.reason);
    // The item type index the server built before is built again, new types included, with no restart.
    assert.strictEqual(registry.resolveItemByTypeID(992005).name, "Hull Panel Cutter II");
    assert.strictEqual(registry.resolveItemByTypeID(5241).name, "Hull Panel Cutter I");
    assert.strictEqual(registry.resolveItemByTypeID(992505).name, "Hull Panel Cutter II Blueprint");
    const common = panelLook("small", "common", 100);
    assert.ok([75781, 80246].includes(common.type.typeID), `common panel ${common.type.typeID}`);
    assert.ok(common.radius > 0, "no panel radius");
    assert.ok([80247, 90038].includes(panelLook("large", "rare", 5000).type.typeID), "rare panel");
    const ref = game("services/_shared/referenceData");
    const rows = ref.readStaticRows("itemTypes");
    const row = (id) => rows.find((r) => Number(r.typeID) === id);
    assert.strictEqual(row(5241).name, "Hull Panel Cutter I");
    assert.strictEqual(row(5241).groupID, 990050);
    assert.strictEqual(row(28751).basePrice, 332640, "the cutter blueprint keeps the ORE Miner's price");
    assert.strictEqual(row(992005).name, "Hull Panel Cutter II");
    assert.strictEqual(row(992085).name, "Field Reclaimer II");
    assert.strictEqual(row(75781).name, "Hull Plating");
    const dogma = ref.readStaticTable("typeDogma");
    const cutter = dogma.typesByTypeID["5241"].attributes;
    assert.strictEqual(cutter["77"], undefined, "the cutter still mines");
    assert.strictEqual(cutter["7900"], 300);
    assert.ok(dogma.attributeTypesByID["7904"], "no cutter attribute 7904");
    const industry = game("services/industry/industryStaticData");
    assert.strictEqual(industry.getBlueprintDefinitionByTypeID(28751).productTypeID, 5241);
    assert.strictEqual(industry.getBlueprintDefinitionByProductTypeID(992005).blueprintTypeID, 992505);
    assert.ok(industry.getBlueprintDefinitionByTypeID(992580), "no Field Reclaimer I Blueprint");

    // Reclamation missiles: copies of the Scourge missiles in their launcher groups, with no
    // damage, made 100 a run from copies of the Scourge blueprints; and the canister.
    const reclamation = own("reclamationMissiles");
    for (const charge of reclamation.ALL) {
      const missileRow = row(charge.typeID);
      assert.strictEqual(missileRow.name, charge.name);
      assert.strictEqual(missileRow.groupID, row(charge.templateTypeID).groupID, `${charge.name} left its launcher group`);
      assert.strictEqual(Number(missileRow.iconID), 1158, `${charge.name} has icon ${missileRow.iconID}`);
      assert.strictEqual(Number(row(charge.blueprintTypeID).iconID), 1158, `${charge.name} Blueprint has icon ${row(charge.blueprintTypeID).iconID}`);
      const attributes = dogma.typesByTypeID[String(charge.typeID)].attributes;
      for (const id of ["114", "116", "117", "118"]) assert.strictEqual(Number(attributes[id]), 0, `${charge.name} deals damage ${id}`);
      assert.ok(Number(attributes["37"]) > 0, `${charge.name} has no velocity`);
      const definition = industry.getBlueprintDefinitionByTypeID(charge.blueprintTypeID);
      assert.ok(definition, `no ${charge.name} Blueprint`);
      assert.strictEqual(definition.productTypeID, charge.typeID);
      assert.strictEqual(industry.getBlueprintDefinitionByProductTypeID(charge.typeID).blueprintTypeID, charge.blueprintTypeID);
      const template = industry.getBlueprintDefinitionByTypeID(charge.templateBlueprintTypeID);
      assert.strictEqual(definition.activities.manufacturing.products[0].quantity, template.activities.manufacturing.products[0].quantity,
        `${charge.name} Blueprint makes a different run than its Scourge blueprint`);
      const invention = definition.activities && definition.activities.invention;
      if (charge.techLevel === 2) {
        assert.ok(!invention, `${charge.name} Blueprint invents`);
        // CCP's Tech II recipe, which takes no Tech I missile (if it took the Scourge one, the
        // layer would put the Tech I reclamation charge in its place).
        const parent = reclamation.CLASSES.find((entry) => entry.key === charge.parent);
        const inputs = definition.activities.manufacturing.materials.map((material) => Number(material.typeID));
        assert.ok(inputs.length > 0, `${charge.name} is built from nothing`);
        assert.ok(!inputs.includes(parent.templateTypeID), `${charge.name} is built from Scourge`);
      } else {
        // A Tech I blueprint invents its two Tech II reclamation blueprints.
        const products = (invention && invention.products || []).map((product) => Number(product.typeID)).sort();
        const expected = reclamation.VARIANTS.filter((entry) => entry.parent === charge.key).map((entry) => entry.blueprintTypeID).sort();
        assert.deepStrictEqual(products, expected, `${charge.name} Blueprint invents ${products}`);
      }
    }
    assert.strictEqual(industry.getBlueprintDefinitionByProductTypeID(266).blueprintTypeID, 1220, "the Scourge Rocket lost its blueprint");
    assert.strictEqual(registry.resolveItemByTypeID(992820).name, "Reclamation Canister");
    assert.strictEqual(row(992820).groupID, row(23).groupID);

    // Composite scrap: only the wreck of an advanced hull holds any, and it reprocesses into composites.
    const scrap = own("compositeScrap");
    scrap.resetCache();
    const byName = (name) => registry.listExactItemMatchesByName(name).find((match) => Number(match.categoryID) === 6).typeID;
    const wolf = byName("Wolf");
    assert.strictEqual(row(992900).name, "Fernite Carbide Scrap");
    assert.ok(scrap.compositesOf(wolf)[scrap.C.ferniteCarbide] > 10000, "a Wolf is built of Fernite Carbide");
    assert.strictEqual(scrap.compositesOf(byName("Rifter")), null, "a Rifter holds composites");
    assert.deepStrictEqual(scrap.scrapFor(byName("Rifter"), () => 0.5), [], "a Tech I wreck gave composite scrap");
    const fromWolf = scrap.scrapFor(wolf, () => 0.99);
    const plating = fromWolf.find((entry) => entry.itemType === 992900);
    // 3% of about 46,000 Fernite Carbide at 100 a unit.
    assert.ok(plating && plating.quantity >= 12 && plating.quantity <= 15, JSON.stringify(fromWolf));
    assert.ok(!fromWolf.some((entry) => [992901, 992902, 992903].includes(entry.itemType)), "another people's carbide in a Minmatar hull");
    assert.ok(scrap.scrapFor(wolf, () => 0.99, { share: 0.5 }).find((entry) => entry.itemType === 992900).quantity < plating.quantity, "a damaged wreck holds as much");
    // An NPC: a commander holds half of its stand-in hull's, an ordinary one nothing.
    const npcs = rows.filter((r) => Number(r.categoryID) === 11);
    const commander = npcs.find((r) => /Angel Cartel Commander Frigate/i.test(r.groupName || ""));
    const named = (name) => npcs.find((r) => r.name === name);
    const elite = npcs.find((r) => /^Arch Gistii /.test(r.name || ""));
    assert.ok(commander && elite && named("Angel Hijacker") && named("Arch Angel Hijacker"), "no Angel NPCs to test with");
    const source = scrap.sourceOf(commander.typeID);
    assert.deepStrictEqual([source.grade, source.people, source.share], ["commander", "minmatar", 0.5]);
    assert.strictEqual(scrap.sourceOf(elite.typeID).grade, "elite", elite.name);
    assert.strictEqual(scrap.sourceOf(named("Angel Hijacker").typeID), null, "an ordinary NPC holds composites");
    assert.strictEqual(scrap.sourceOf(named("Arch Angel Hijacker").typeID), null, "a common null security NPC holds composites");
    // The layer carries what each scrap reprocesses into (the core answers reprocessing from it).
    const reprocesses = layer.materials.find((entry) => Number(entry.typeID) === 992900);
    assert.deepStrictEqual(reprocesses.materials.map((m) => [Number(m.materialTypeID), Number(m.quantity)]),
      [[16673, 100], [16678, 22], [33361, 1]]);
    assert.strictEqual(layer.materials.filter((entry) => !entry.derived).length, scrap.SCRAPS.length + 9);
    // The core gives every other module and charge of the mod its blueprint's materials (core 0.6.3),
    // the three cutters made of CCP's unused mining lasers included.
    const reprocessable = new Set(layer.materials.map((entry) => Number(entry.typeID)));
    for (const type of layer.types) {
      if ([7, 8].includes(Number(type.row.categoryID))) assert.ok(reprocessable.has(Number(type.typeID)), `${type.row.name} cannot be reprocessed`);
    }
    const cutterMaterials = (typeID) => layer.materials.find((entry) => Number(entry.typeID) === typeID).materials.map((m) => [Number(m.materialTypeID), Number(m.quantity)]);
    assert.deepStrictEqual(cutterMaterials(5241), [[34, 1324], [35, 481], [36, 119], [37, 60]]);
    assert.deepStrictEqual(cutterMaterials(5235), cutterMaterials(992041), "a Wreck Breaker version does not give what Wreck Breaker I gives");
    for (const entry of scrap.SCRAPS) for (const [materialTypeID] of entry.contents) assert.ok(row(materialTypeID), `no composite ${materialTypeID}`);

    // Hull Cutter Upgrades: low slot modules in a group of their own, with the upgrade's effect
    // in place of the Mining Laser Upgrade's two, an icon of their own, and a blueprint.
    assert.strictEqual(row(992140).name, "Hull Cutter Upgrade I");
    assert.strictEqual(row(992141).name, "Restrained Hull Cutter Upgrade");
    assert.strictEqual(row(992152).name, "Tobias' Modified Hull Cutter Upgrade");
    assert.ok(layer.icons.some((icon) => Number(icon.iconID) === 1445), "no upgrade icon in the layer");
    for (const variant of family.variants().filter((entry) => entry.kind === "upgrade")) {
      const upgradeRow = row(variant.typeID);
      assert.strictEqual(upgradeRow.groupID, 990055, `${variant.name} is in group ${upgradeRow.groupID}`);
      assert.strictEqual(Number(upgradeRow.categoryID), 7);
      assert.strictEqual(Number(upgradeRow.iconID), 1445, `${variant.name} has icon ${upgradeRow.iconID}`);
      assert.ok(Number(upgradeRow.basePrice) > 0, `${variant.name} has no price`);
      const typeDogma = dogma.typesByTypeID[String(variant.typeID)];
      const effects = (typeDogma.effects || []).map(Number);
      assert.ok(effects.includes(11) && effects.includes(16) && effects.includes(13920), `${variant.name} has effects ${effects}`);
      assert.ok(!effects.includes(1882) && !effects.includes(2444), `${variant.name} still upgrades mining lasers`);
      assert.strictEqual(typeDogma.attributes["434"], undefined, `${variant.name} still has a mining bonus`);
      assert.ok(Number(typeDogma.attributes["7905"]) > 0, `${variant.name} has no hull cut bonus`);
      assert.ok(Number(typeDogma.attributes["7906"]) < 0, `${variant.name} has no cycle time bonus`);
      assert.ok(Number(typeDogma.attributes["1082"]) > 0, `${variant.name} has no CPU penalty`);
      assert.strictEqual(Number(typeDogma.attributes["182"]), 25863, `${variant.name} does not need Salvaging`);
      const reprocessed = layer.materials.find((entry) => Number(entry.typeID) === variant.typeID);
      assert.ok(reprocessed && reprocessed.materials.length >= 5, `${variant.name} reprocesses into nothing`);
      for (const material of reprocessed.materials) assert.ok(row(Number(material.materialTypeID)), `no material ${material.materialTypeID}`);
    }
    assert.deepStrictEqual([992140, 992145, 992152].map((id) => Number(dogma.typesByTypeID[String(id)].attributes["277"])), [1, 4, 5]);
    assert.deepStrictEqual([992140, 992145, 992152].map((id) => Number(dogma.typesByTypeID[String(id)].attributes["7905"])), [5, 9, 12]);
    const upgradeEffect = dogma.effectTypesByID["13920"];
    assert.ok(upgradeEffect, "the server has no upgrade effect");
    assert.strictEqual(Number(upgradeEffect.effectCategoryID), 4, "the upgrade does not work while it is online");
    assert.deepStrictEqual(upgradeEffect.modifierInfo.map((modifier) => [modifier.func, Number(modifier.groupID), Number(modifier.modifiedAttributeID), Number(modifier.modifyingAttributeID)]),
      [["LocationGroupModifier", 990050, 7900, 7905], ["LocationGroupModifier", 990050, 73, 7906], ["LocationGroupModifier", 990050, 50, 1082]]);
    assert.ok(dogma.attributeTypesByID["7905"] && dogma.attributeTypesByID["7906"], "no upgrade attributes");
    assert.strictEqual(row(992640).name, "Hull Cutter Upgrade I Blueprint");
    assert.strictEqual(industry.getBlueprintDefinitionByTypeID(992640).productTypeID, 992140);
    assert.strictEqual(industry.getBlueprintDefinitionByProductTypeID(992145).blueprintTypeID, 992645);
    assert.strictEqual(Number(industry.getBlueprintDefinitionByTypeID(992640).activities.invention.products[0].typeID), 992645);
    const t2Inputs = industry.getBlueprintDefinitionByTypeID(992645).activities.manufacturing.materials.map((material) => Number(material.typeID));
    assert.ok(t2Inputs.includes(992140), `Hull Cutter Upgrade II is built from ${t2Inputs}`);
  } finally {
    delete process.env.REVERIE_TYPE_LAYER;
    core.typeLayer.applyLive();
  }
  assert.strictEqual(registry.resolveItemByTypeID(992005), null, "a family type outlived the layer");
  assert.strictEqual(registry.resolveItemByTypeID(5241).name, "Dual Diode Mining Laser I");
});

Promise.all(pending).then(() => {
  console.log(failures ? `${failures} failed` : "probe passed");
  process.exit(failures ? 1 : 0);
});
