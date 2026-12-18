"use strict";

// The makeup of the rocks in a scene (doc/REVERIE_MINING.md).
//
// A belt's rocks are planned together (lib/belts.js) when the game builds the belt, before the
// mining state reads them, so a rock that a trace ore has taken over is that trace ore from the
// start: its yield, its name and its type in the overview, Show Info and the survey scanner. The
// plan is kept on the scene and worked out again only when the settings or data change, and the
// rocks it was made from are kept with it, so it comes out the same while rocks are mined away.
//
// Rocks outside belts (anomalies, moon chunks) and rocks in a scene that was built before the mod
// loaded get the same kind of makeup one rock at a time, from lib/traces.js, and are never taken
// over. Ice keeps its traces on top of the ice (server/index.js).
//
//   takeOver(scene, deps)                  -> number of rocks taken over
//   makeupFor(scene, entity, state, deps)  -> { baseTypeID, mainTypeID, parts } or null
//
// deps: { config, data, stamp, resolveType(typeID), securityOf(systemID), quantityScale }

const belts = require("./belts");
const traces = require("./traces");
const catalog = require("../../defs/catalog");

const CACHE = "_reverieMining";

function toInt(value) {
  return Math.trunc(Number(value)) || 0;
}

function cacheOf(scene) {
  if (!scene[CACHE] || !(scene[CACHE].belts instanceof Map)) {
    Object.defineProperty(scene, CACHE, { value: { belts: new Map() }, writable: true, configurable: true, enumerable: false });
  }
  return scene[CACHE];
}

function isOreProfile(data, typeID) {
  const ore = data.ores && data.ores[String(typeID)];
  const profile = ore && data.profiles && data.profiles[ore.profile];
  return Boolean(profile && profile.ice !== true);
}

// A rock's volume as the game first sizes it (miningRuntimeState.estimateOriginalQuantity).
function weightOf(radius, deps) {
  const scale = Number(deps.quantityScale) > 0 ? Number(deps.quantityScale) : 0.08;
  const volume = (Math.max(0, Number(radius) || 0) ** 2) * scale;
  return Math.min(3_000_000, Math.max(15_000, volume));
}

function beltRocks(scene) {
  const out = new Map();
  for (const entity of scene.staticEntities || []) {
    if (!entity || String(entity.kind || "").toLowerCase() !== "asteroid") continue;
    const beltID = toInt(entity.beltID);
    if (beltID <= 0 || entity.generatedAsteroid !== true) continue;
    if (!out.has(beltID)) out.set(beltID, []);
    out.get(beltID).push(entity);
  }
  return out;
}

function contextOf(scene, beltID, deps) {
  const systemID = toInt(scene && (scene.systemID || scene.solarSystemID));
  return { systemID, beltID, security: deps.securityOf(systemID) };
}

function planOf(scene, beltID, deps) {
  const belt = cacheOf(scene).belts.get(beltID);
  if (!belt) return null;
  const key = `${deps.stamp}|${JSON.stringify(deps.config)}`;
  if (belt.key !== key) {
    belt.plan = belts.planBelt(belt.rocks, contextOf(scene, beltID, deps), deps.data, deps.config);
    belt.key = key;
  }
  return belt.plan;
}

function presentAs(entity, record) {
  entity.miningYieldTypeID = record.typeID;
  entity.slimTypeID = record.typeID;
  entity.slimGroupID = record.groupID;
  entity.slimCategoryID = record.categoryID;
  if (entity.suppressSlimName !== true) {
    entity.itemName = record.name;
    entity.slimName = record.name;
  }
}

// After the game has built a scene's belts: plan each belt that is new to the cache and present
// the rocks a trace ore takes over as that trace ore.
function takeOver(scene, deps) {
  if (!scene) return 0;
  const cache = cacheOf(scene);
  let taken = 0;
  for (const [beltID, entities] of beltRocks(scene)) {
    const fresh = entities.filter((entity) => !entity.reverieMiningRock);
    if (!fresh.length) continue;
    const rocks = [];
    for (const entity of entities) {
      const baseTypeID = toInt(entity.reverieMiningRock ? entity.reverieMiningRock.baseTypeID : entity.miningYieldTypeID);
      if (!isOreProfile(deps.data, baseTypeID)) continue;
      const weight = entity.reverieMiningRock ? entity.reverieMiningRock.weight : weightOf(entity.radius, deps);
      Object.defineProperty(entity, "reverieMiningRock", { value: { beltID, baseTypeID, weight }, writable: true, configurable: true, enumerable: false });
      rocks.push({ rockID: toInt(entity.itemID), typeID: baseTypeID, weight });
    }
    cache.belts.set(beltID, { rocks, key: null, plan: null });
    const plan = planOf(scene, beltID, deps);
    if (!plan) continue;
    for (const entity of fresh) {
      const makeup = plan.get(toInt(entity.itemID));
      // A trace ore or a moon ore seam that is the rock's largest part names it.
      if (!makeup || makeup.parts[0].kind === "ore") continue;
      const record = deps.resolveType(makeup.mainTypeID);
      if (!record) continue;
      presentAs(entity, record);
      taken += 1;
    }
  }
  return taken;
}

// The makeup turned so that the type the rock yields is its main part. A rock keeps the ore it
// was given when it was first mined, even after a change to the settings plans it otherwise.
function forYield(makeup, typeID) {
  if (!makeup || !makeup.parts.length) return null;
  if (makeup.parts[0].typeID === typeID) return makeup;
  const parts = makeup.parts.map((part) => ({ ...part }));
  const index = parts.findIndex((part) => part.typeID === typeID);
  if (index > 0) {
    const share = parts[index].share;
    parts[index].share = parts[0].share;
    parts[0].share = share;
  } else {
    parts[0] = { typeID, kind: catalog.byTypeID.has(typeID) ? "trace" : parts[0].kind === "moon" ? "moon" : "ore", share: parts[0].share };
  }
  parts.sort((a, b) => b.share - a.share);
  return { ...makeup, mainTypeID: typeID, parts };
}

// A rock outside a belt plan: lib/traces.js's materials as trace ore parts cut from the ore, and
// the same chance of a rare find.
function singleRock(scene, entity, state, deps) {
  const rock = {
    rockID: toInt(entity.itemID),
    typeID: toInt(state.yieldTypeID),
    quantity: Math.max(0, Number(state.originalQuantity) || 0),
    unitVolume: Math.max(0, Number(state.unitVolume) || 0),
  };
  const made = traces.makeup(rock, deps.data, deps.config);
  if (!made) return null;
  const fraction = belts.traceFraction(deps.config) * made.richness;
  const parts = [];
  for (const material of made.materials) {
    const ore = catalog.byMaterialTypeID.get(material.typeID);
    if (ore && material.share > 0) parts.push({ typeID: ore.typeID, kind: "trace", share: fraction * material.share });
  }
  const traceTotal = Math.min(0.95, parts.reduce((sum, part) => sum + part.share, 0));
  const scale = traceTotal > 0 ? traceTotal / parts.reduce((sum, part) => sum + part.share, 0) : 0;
  for (const part of parts) part.share *= scale;
  parts.unshift({ typeID: rock.typeID, kind: "ore", share: 1 - traceTotal });
  const context = contextOf(scene, toInt(entity.beltID), deps);
  const rare = belts.rareFind(rock, context, deps.config, `${deps.config.seed || ""}:rock:${context.systemID}`);
  if (rare) {
    rare.share = Math.min(rare.share, parts[0].share / 2);
    parts[0].share -= rare.share;
    parts.push(rare);
  }
  parts.sort((a, b) => b.share - a.share);
  return forYield({ baseTypeID: rock.typeID, mainTypeID: parts[0].typeID, parts }, rock.typeID);
}

// A belt the cache has not seen (its scene was built before the mod loaded): planned from the
// rocks left, sized by the mining state, and never taken over.
function lateBelt(scene, beltID, deps) {
  const rocks = [];
  for (const entity of beltRocks(scene).get(beltID) || []) {
    const state = deps.stateOf(toInt(entity.itemID));
    if (!state || !isOreProfile(deps.data, state.yieldTypeID)) continue;
    rocks.push({ rockID: toInt(entity.itemID), typeID: toInt(state.yieldTypeID), weight: Math.max(1, state.originalQuantity * state.unitVolume) });
  }
  cacheOf(scene).belts.set(beltID, { rocks, key: null, plan: null, late: true });
}

function makeupFor(scene, entity, state, deps) {
  if (!scene || !entity || !state || state.yieldKind !== "ore") return null;
  const typeID = toInt(state.yieldTypeID);
  const beltID = toInt(entity.beltID);
  if (beltID > 0 && entity.generatedAsteroid === true) {
    if (!cacheOf(scene).belts.has(beltID) && typeof deps.stateOf === "function") lateBelt(scene, beltID, deps);
    const plan = planOf(scene, beltID, deps);
    const makeup = plan && plan.get(toInt(entity.itemID));
    if (makeup) return forYield(makeup, typeID);
  }
  if (!isOreProfile(deps.data, typeID)) return null;
  return singleRock(scene, entity, state, deps);
}

module.exports = { takeOver, makeupFor, forYield, weightOf, beltRocks, CACHE };
