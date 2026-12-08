"use strict";

// Offline test for Reverie's Spawn Rules:
//
//   node mods/reverie-spawns/test/run.js ["<EveJS root>"]
//
// The rules are tested as data, and then against the tree's own belt spawner: the mod prepares a
// call the way its patches do, and the game's planner is asked what it would spawn.

const assert = require("assert");
const path = require("path");

const MOD = path.resolve(__dirname, "..");
const root = path.resolve(process.argv[2] || path.join(MOD, "..", ".."));
const src = (target) => path.join(root, "server", "src", target);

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

const rules = require(path.join(MOD, "server", "lib", "rules"));
const mod = require(path.join(MOD, "server", "index"));

test("security is judged as a pilot sees it", () => {
  assert.strictEqual(rules.shownSecurity(0.949), 0.9);
  assert.strictEqual(rules.shownSecurity(0.85), 0.9);
  assert.strictEqual(rules.shownSecurity(0.849), 0.8);
  assert.strictEqual(rules.shownSecurity(0.45), 0.5);
  assert.strictEqual(rules.shownSecurity(0.449), 0.4);
  assert.strictEqual(rules.shownSecurity(0.01), 0.1);
  assert.strictEqual(rules.shownSecurity(-0.04), 0);
});

test("no pirates at 0.9 and 1.0, frigates only in the rest of high security", () => {
  assert.strictEqual(rules.tierFor(1).none, true);
  assert.strictEqual(rules.tierFor(0.86).none, true);
  for (const security of [0.84, 0.7, 0.6, 0.45]) {
    const tier = rules.tierFor(security);
    assert.strictEqual(tier.band, "highsec");
    assert.deepStrictEqual(Object.keys(tier.hullWeights), ["frigate"]);
    assert.ok(tier.maxCount <= 3);
  }
  assert.ok(rules.tierFor(0.3).hullWeights.cruiser > 0);
  assert.ok(rules.tierFor(0.1).hullWeights.battleship > 0);
  assert.ok(rules.tierFor(-0.9).hullWeights.battleship > rules.tierFor(-0.2).hullWeights.battleship);
});

test("a region's pirates are corrected only when the game took them from the region", () => {
  const genesis = { source: "region", regionID: 10000067 };
  assert.strictEqual(rules.planFor({ trueSecurity: 0.6, resolution: genesis }).factionKey, "blood");
  assert.strictEqual(rules.planFor({ trueSecurity: 0.6, resolution: { source: "faction_id", regionID: 10000067 } }).factionKey, null);
  assert.strictEqual(rules.planFor({ trueSecurity: 0.6, resolution: { source: "region", regionID: 10000002 } }).factionKey, null);
  assert.strictEqual(rules.planFor({ trueSecurity: 0.6, resolution: genesis }).skipSpecials, true);
  assert.strictEqual(rules.planFor({ trueSecurity: 0.6, resolution: genesis, highSecSpecials: true }).skipSpecials, false);
  assert.strictEqual(rules.planFor({ trueSecurity: 0.2, resolution: genesis }).skipSpecials, false);
});

// ---- Against the game's spawner ---------------------------------------------------------

// The planner asks whether a profile's hull can be damaged, which reads the saved game. The test
// has no saved game, so every hull counts.
// The Abyssal catalog audits the saved game as it loads, and belts have nothing from it.
function standIn(target, exports) {
  const file = require.resolve(src(target));
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
}
standIn("space/npc/npcHullDamageability", { npcProfileHasDamageableHull: () => true });
standIn("space/npc/abyssal/abyssalNpcCatalog", new Proxy({}, { get: () => () => [] }));
const runtime = require(src("space/npc/beltRatRuntime"));
const policy = require(src("space/npc/pirateFactionPolicy"));
const worldData = require(src("space/worldData"));
const logs = [];
mod._bind({ require: (target) => require(src(target)), log: { info: (line) => logs.push(line), warn: (line) => logs.push(line) } });

const systems = worldData.getSolarSystems().filter((system) => Number(system.solarSystemID) < 31000000);
const securityOf = (system) => Number(system.securityStatus ?? system.security);
const findSystem = (check) => systems.find(check);

// What the game would spawn in a system, a few times over, once the mod has prepared the call.
// The planner takes over a second for each plan away from a running server, so the samples are
// small and the hull weights themselves are checked beside them.
function sample(systemID, runs = 6) {
  const hulls = new Set();
  const factions = new Set();
  const kinds = new Set();
  let most = 0;
  for (let index = 0; index < runs; index += 1) {
    const args = [{ systemID }, 0, undefined];
    const quiet = mod.prepare(args, 2, { quiet: true });
    if (quiet) return { quiet: true };
    const plan = runtime.buildBeltRatSpawnPlan(systemID, args[2]);
    if (!plan.success) continue;
    kinds.add(plan.data.specialSpawnKind);
    factions.add(plan.data.factionKey);
    most = Math.max(most, plan.data.definitions.length);
    for (const definition of plan.data.definitions) {
      const profile = definition.profile;
      const text = [profile.profileID, profile.sourceProfileName || profile.name, profile.description, ...(Array.isArray(profile.aliases) ? profile.aliases : [])]
        .join(" ").toLowerCase().replace(/[_-]+/g, " ");
      hulls.add(/battleship/.test(text) ? "battleship" : /battle\s*cruiser/.test(text) ? "battlecruiser"
        : /cruiser/.test(text) ? "cruiser" : /destroyer/.test(text) ? "destroyer" : /frigate/.test(text) ? "frigate" : text);
    }
  }
  return { hulls: [...hulls].sort(), factions: [...factions], kinds: [...kinds], most };
}

test("Yulai has no belt pirates", () => {
  const args = [{ systemID: 30005204 }, {}, {}, undefined];
  assert.deepStrictEqual(mod.prepare(args, 3, { quiet: true }), { quiet: true });
  assert.ok(logs.some((line) => /30005204/.test(line)));
});

test("a 0.6 system in Genesis gets a few Blood Raider frigates and nothing special", () => {
  const system = findSystem((item) => Number(item.regionID) === 10000067 && rules.shownSecurity(securityOf(item)) === 0.6 &&
    policy.resolvePirateFactionForSystem(item.solarSystemID).source === "region");
  assert.ok(system, "a 0.6 system in Genesis");
  const got = sample(Number(system.solarSystemID));
  assert.deepStrictEqual(got.hulls, ["frigate"]);
  assert.deepStrictEqual(got.factions, ["blood"]);
  assert.deepStrictEqual(got.kinds, ["normal"]);
  assert.ok(got.most <= 3);
});

test("a 0.8 system gets one or two frigates", () => {
  const system = findSystem((item) => rules.shownSecurity(securityOf(item)) === 0.8);
  const got = sample(Number(system.solarSystemID));
  assert.deepStrictEqual(got.hulls, ["frigate"]);
  assert.ok(got.most <= 2);
});

test("low security has cruisers and null security has battleships with frigate escorts", () => {
  const lowID = Number(findSystem((item) => rules.shownSecurity(securityOf(item)) === 0.3).solarSystemID);
  const low = sample(lowID, 3);
  const lowWeights = runtime.resolveSecurityProfile(lowID).hullWeights;
  assert.deepStrictEqual({ ...lowWeights }, { ...rules.tierFor(0.3).hullWeights });
  assert.ok(lowWeights.cruiser > 0 && lowWeights.frigate > 0 && !lowWeights.battleship);
  assert.ok(low.most >= 2 && low.most <= 3, `a group of ${low.most}`);
  assert.ok(!low.hulls.includes("battleship"), low.hulls.join(","));
  const deepID = Number(findSystem((item) => securityOf(item) < -0.8).solarSystemID);
  const deep = sample(deepID, 3);
  const deepWeights = runtime.resolveSecurityProfile(deepID).hullWeights;
  assert.ok(deepWeights.battleship > 0 && deepWeights.frigate > 0);
  assert.ok(deep.most >= 3 && deep.most <= 5, `a group of ${deep.most}`);
});

test("a battleship commander in a 0.3 belt is exchanged for one its pirates' size, and kept in null security", () => {
  const npcData = require(src("space/npc/npcData"));
  const selectionOf = () => ({ data: { selectionID: "belt_rat:sanshas:lowsec:commander", definitions: [npcData.buildNpcDefinition("parity_sansha_true_centus_lord")] } });
  assert.strictEqual(rules.hullOf(selectionOf().data.definitions[0].profile), "battleship");
  const low = rules.planFor({ trueSecurity: 0.3, resolution: null });
  for (const roll of [0, 0.37, 0.999]) {
    const selection = selectionOf();
    mod.fitCommanders(selection, low, () => roll);
    const hull = rules.hullOf(selection.data.definitions[0].profile);
    assert.ok(low.commanderHulls.has(hull) && hull !== "battleship", `a ${hull} came`);
    assert.ok(/true sansha/i.test(selection.data.definitions[0].profile.name), selection.data.definitions[0].profile.name);
  }
  const kept = selectionOf();
  mod.fitCommanders(kept, rules.planFor({ trueSecurity: -0.9, resolution: null }));
  assert.strictEqual(kept.data.definitions[0].profile.profileID, "parity_sansha_true_centus_lord");
  const normal = { data: { selectionID: "belt_rat:sanshas:lowsec", definitions: selectionOf().data.definitions } };
  mod.fitCommanders(normal, low);
  assert.strictEqual(normal.data.definitions[0].profile.profileID, "parity_sansha_true_centus_lord");
});

test("a belt pirate left in Yulai is taken out of space when a pilot lands, and other ships are left alone", () => {
  const removed = [];
  const real = (target) => require(src(target));
  mod._bind({
    require: (target) => (target === "space/npc/npcService"
      ? { destroyNpcControllerByEntityID: (id, options) => { removed.push([id, options.suppressWreck]); return { success: true }; } }
      : real(target)),
    log: { info: (line) => logs.push(line), warn: (line) => logs.push(line) },
  });
  const scene = { systemID: 30005204, dynamicEntities: new Map([
    [1, { itemID: 1, nativeNpc: true, operatorKind: "asteroidBeltRat" }],
    [2, { itemID: 2, nativeNpc: true, operatorKind: "missionSite" }],
    [3, { itemID: 3, kind: "ship" }],
  ]) };
  assert.ok(mod.prepare([scene, {}, {}, undefined], 3, { quiet: true }));
  assert.deepStrictEqual(removed, [[1, true]]);
  assert.ok(logs.some((line) => /1 belt pirate left over in system 30005204 was taken out of space/.test(line)));
  mod._bind({ require: real, log: { info: (line) => logs.push(line), warn: (line) => logs.push(line) } });
});

test("stopping the mod gives the game its own hull weights back", () => {
  const system = findSystem((item) => rules.shownSecurity(securityOf(item)) === 0.6);
  const id = Number(system.solarSystemID);
  mod.prepare([{ systemID: id }, 0, undefined], 2, {});
  assert.deepStrictEqual(Object.keys(runtime.resolveSecurityProfile(id).hullWeights), ["frigate"]);
  mod.dispose();
  assert.ok(runtime.resolveSecurityProfile(id).hullWeights.destroyer > 0);
});

console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
