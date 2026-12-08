"use strict";

// Reverie's Spawn Rules, server side (doc/REVERIE_SPAWNS.md).
//
// The game spawns pirates at an asteroid belt when a pilot lands there and while one stays
// (space/npc/beltRatRuntime). Its rules differ from EVE's in three ways: it spawns them in 0.9 and
// 1.0 systems, it lets faction commanders and haulers appear in high security, and five regions
// fly the wrong pirates. The mod stands in front of the two calls that start a spawn and hands
// the game EVE's rules for the system (lib/rules.js):
//
//   no spawn    in a system shown as 0.9 or 1.0, the call answers without rolling
//   options     the group size, the region's pirates where the game's table is wrong, and no
//               special spawns in high security, all through options the game already reads
//   commanders  the game picks a commander from its whole pool, battleships included; the mod
//               hands the game a spawn function (an option it reads) that first exchanges a
//               commander too large for the system for one of a hull its pirates fly
//   hulls       the game keeps its hull weights in a table it does not export, but hands the
//               system's row out by reference (resolveSecurityProfile), so the row is filled with
//               the tier's weights before each roll and put back when the mod stops
//
// Everything is looked up at the call and the settings are read by mtime, so the mod reloads on a
// running server and a setting applies at the next belt check.

const rules = require("./lib/rules");
const settings = require("./lib/settings");

const RUNTIME = "space/npc/beltRatRuntime";
const POLICY = "space/npc/pirateFactionPolicy";

let host = null;
const plans = new Map(); // systemID -> { highSecSpecials, plan }
const savedWeights = new Map(); // the game's row -> its own weights
let reported = new Set();

function planForSystem(systemID) {
  const highSecSpecials = settings.flag("highSecSpecials", false);
  const cached = plans.get(systemID);
  if (cached && cached.highSecSpecials === highSecSpecials) return cached.plan;
  const profile = host.require(RUNTIME).resolveSecurityProfile(systemID);
  // Wormhole space and anything else the game rules out stays the game's business.
  if (!profile || profile.eligible !== true) {
    plans.set(systemID, { highSecSpecials, plan: null });
    return null;
  }
  const resolution = host.require(POLICY).resolvePirateFactionForSystem(systemID, { allowSpecialSpaceEmpireFallback: true });
  const plan = rules.planFor({ trueSecurity: profile.securityStatus, resolution, highSecSpecials });
  plans.set(systemID, { highSecSpecials, plan });
  return plan;
}

function setWeights(systemID, weights) {
  const row = host.require(RUNTIME).resolveSecurityProfile(systemID).hullWeights;
  if (!row || typeof row !== "object") return;
  if (!savedWeights.has(row)) savedWeights.set(row, { ...row });
  for (const key of Object.keys(row)) delete row[key];
  Object.assign(row, weights);
}

function restoreWeights() {
  for (const [row, own] of savedWeights) {
    for (const key of Object.keys(row)) delete row[key];
    Object.assign(row, own);
  }
  savedWeights.clear();
}

// A commander of a hull the system's pirates do not fly is exchanged for one from the same pool
// that fits. `selection` is what the game is about to spawn; it is changed in place.
function fitCommanders(selection, plan, random = Math.random) {
  const data = selection && selection.data;
  const match = /^belt_rat:([a-z_]+):[a-z]+:commander$/.exec(String(data && data.selectionID || ""));
  if (!match || !Array.isArray(data.definitions)) return;
  const query = rules.COMMANDER_POOLS[match[1]];
  const allowed = plan.commanderHulls;
  if (!query || !allowed || data.definitions.every((definition) => allowed.has(rules.hullOf(definition && definition.profile)))) return;
  const npcData = host.require("space/npc/npcData");
  const pool = npcData.resolveNpcSpawnPool(query);
  const entries = pool && pool.success === true && pool.data && Array.isArray(pool.data.entries) ? pool.data.entries : [];
  const fitting = entries
    .map((entry) => String(entry && entry.profileID || ""))
    .filter((profileID) => profileID && allowed.has(rules.hullOf(npcData.getNpcProfile(profileID))));
  if (!fitting.length) return;
  const testing = host.require(RUNTIME)._testing || {};
  const present = typeof testing.applyAsteroidBeltPresentation === "function" ? testing.applyAsteroidBeltPresentation : (definition) => definition;
  data.definitions = data.definitions.map((definition) => {
    if (allowed.has(rules.hullOf(definition && definition.profile))) return definition;
    const profileID = fitting[Math.min(fitting.length - 1, Math.floor(random() * fitting.length))];
    const next = present(npcData.buildNpcDefinition(profileID));
    if (!next) return definition;
    host.log.info(`a ${definition.profile.name} is too large for this system's belts, so a ${next.profile.name} comes in its place`);
    return next;
  });
}

// Belt pirates left in a system that should have none (spawned before the mod was on) are taken
// out of space. They leave no wreck, since nobody killed them. -> how many left.
function sweep(scene) {
  if (!scene || !(scene.dynamicEntities instanceof Map)) return 0;
  const leftovers = [...scene.dynamicEntities.values()].filter((entity) =>
    entity && entity.nativeNpc === true && String(entity.operatorKind || "").trim() === "asteroidBeltRat");
  if (!leftovers.length) return 0;
  const npcService = host.require("space/npc/npcService");
  let gone = 0;
  for (const entity of leftovers) {
    try {
      const result = npcService.destroyNpcControllerByEntityID(entity.itemID, { scene, suppressWreck: true, removeContents: true });
      if (result && result.success === true) gone += 1;
    } catch (error) {
      host.log.warn(`a belt pirate could not be taken out of system ${scene.systemID}: ${error && error.message}`);
    }
  }
  if (gone) host.log.info(`${gone} belt pirate${gone === 1 ? "" : "s"} left over in system ${scene.systemID} ${gone === 1 ? "was" : "were"} taken out of space`);
  return gone;
}

// -> the answer to give in place of the game's, or undefined to let the call go on with
// args[optionsIndex] filled in.
function prepare(args, optionsIndex, quiet) {
  if (!host || settings.flag("enabled", true) === false) {
    if (savedWeights.size) restoreWeights();
    return undefined;
  }
  const scene = args[0];
  const systemID = Math.trunc(Number(scene && scene.systemID)) || 0;
  if (systemID <= 0) return undefined;
  const plan = planForSystem(systemID);
  if (!plan) return undefined;
  if (plan.none) {
    const first = !reported.has(systemID);
    if (first) {
      reported.add(systemID);
      host.log.info(`system ${systemID} is too secure for belt pirates, so none spawn there`);
    }
    // Looked over when the mod first meets the system and each time a pilot lands at a belt.
    if (first || optionsIndex === 3) sweep(scene);
    return quiet;
  }
  setWeights(systemID, plan.hullWeights);
  const given = args[optionsIndex] && typeof args[optionsIndex] === "object" ? args[optionsIndex] : {};
  const options = { ...given, minCount: plan.minCount, maxCount: plan.maxCount };
  if (plan.factionKey && !given.factionKey) options.factionKey = plan.factionKey;
  if (plan.skipSpecials && !given.forceSpecialSpawnKind && !given.specialSpawnKind) options.skipSpecialSpawns = true;
  // The game hands what it is about to spawn to this option when one is given.
  options.spawnNativeDefinitionsInContext = (context, selection, spawnOptions) => {
    try {
      fitCommanders(selection, plan, typeof given.random === "function" ? given.random : Math.random);
    } catch (error) {
      host.log.warn(`a commander was left as the game chose it: ${error && error.message}`);
    }
    const spawn = typeof given.spawnNativeDefinitionsInContext === "function"
      ? given.spawnNativeDefinitionsInContext
      : host.require("space/npc/nativeNpcService").spawnNativeDefinitionsInContext;
    return spawn(context, selection, spawnOptions);
  };
  args[optionsIndex] = options;
  return undefined;
}

function patches(api) {
  // (scene, session, shipEntity, options): a pilot lands at a belt.
  api.patch(RUNTIME, "maybeSpawnForSessionArrival", {
    prefix(ctx, args) {
      const quiet = prepare(args, 3, { success: true, spawned: false, reason: "SECURITY_TOO_HIGH" });
      return quiet ? api.skip(quiet) : undefined;
    },
  });
  // (scene, nowMs, options): pilots staying at a belt.
  api.patch(RUNTIME, "tickScene", {
    prefix(ctx, args) {
      const quiet = prepare(args, 2, { success: true, checked: 0, spawned: 0 });
      return quiet ? api.skip(quiet) : undefined;
    },
  });
}

function init(api) {
  host = { require: (target) => api.require(target), log: api.log };
  plans.clear();
  reported = new Set();
  api.log.info(settings.flag("enabled", true) === false
    ? "belt pirates follow the game's own rules (the mod is switched off)"
    : "belt pirates follow EVE's rules: none at 0.9 and 1.0, frigates only in high security");
}

function dispose() {
  restoreWeights();
  plans.clear();
  host = null;
}

module.exports = { patches, init, dispose, prepare, fitCommanders, _bind: (next) => { host = next; plans.clear(); } };
