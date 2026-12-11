"use strict";

// What a lucky survey turns up besides its data.
//
//   A geological survey of an asteroid belt has a small chance (`oreFindPercent`) of revealing an
//   ore deposit elsewhere in the system, one or two tiers above the ore that is usual there, with
//   moon ore of the matching class among its rocks (`findMoonOre`).
//   A gas cloud survey has a small chance (`gasFindPercent`) of revealing a second gas site of the
//   same kind in the system.
//
// A find is a site of the game's own: one of its ore deposits or gas sites, made through its site
// system (services/dungeon), so it is scanned, warped to, mined and cleared like any other. An ore
// deposit is a cosmic anomaly; a gas site is a signature that scanner probes pin down. It stays
// for `findHours` hours.
//
// Ore tiers, lowest first, and the deposit that stands for each:
//   1  Veldspar, Scordite, Pyroxeres, Plagioclase   usual in high security space
//   2  Kernite, Omber                               + ubiquitous moon ore
//   3  Hedbergite, Hemorphite, Jaspet               + common moon ore      usual in low security space
//   4  Crokite, Dark Ochre, Gneiss                  + uncommon moon ore    usual in null security and wormhole space
//   5  Arkonor, Bistot                              + rare moon ore
//   6  Mercoxit                                     + exceptional moon ore

const { game, tryGame, number, flag, log, toInt, stateFile, readState, writeState } = require("./game");

const MANUAL_SITE_ID_BASE = 6_800_000_000_000;
const PROVIDER_ID = "reverieExploration";
const HOUR_MS = 60 * 60 * 1000;
const MOON_ROCKS_PER_ORE = 3;
const MOON_ORES_PER_SITE = 2;
const MOON_ROCK_UNITS = Object.freeze([2_000, 4_000]);
const SECOND_TIER_CHANCE = 0.3;

const TIERS = Object.freeze({
  2: { templateID: "client-dungeon:1347", moon: ["Zeolites", "Sylvite", "Bitumens", "Coesite"] },
  3: { templateID: "client-dungeon:1348", moon: ["Cobaltite", "Euxenite", "Titanite", "Scheelite"] },
  4: { templateID: "client-dungeon:1533", moon: ["Otavite", "Sperrylite", "Vanadinite", "Chromite"] },
  5: { templateID: "client-dungeon:1565", moon: ["Carnotite", "Zircon", "Pollucite", "Cinnabar"] },
  6: { templateID: "client-dungeon:1560", moon: ["Xenotime", "Monazite", "Loparite", "Ytterbite"] },
});
const TOP_TIER = 6;

const orePercent = () => number("oreFindPercent", 5, 0, 100);
const gasPercent = () => number("gasFindPercent", 5, 0, 100);
const findHours = () => number("findHours", 12, 1, 24 * 30);

const file = () => stateFile("finds.json");
const clone = (value) => JSON.parse(JSON.stringify(value));

// The tier of ore that is usual in a system's belts.
function usualTier(systemID) {
  const id = toInt(systemID);
  if (id >= 31_000_000 && id <= 31_999_999) return 4;
  let security = 0;
  try {
    const row = game("space/worldData").getSolarSystemByID(id) || {};
    security = Number(row.security ?? row.securityStatus) || 0;
  } catch (_) { security = 0; }
  if (security >= 0.45) return 1;
  return security > 0 ? 3 : 4;
}

function typeByName(name) {
  try {
    const found = game("services/inventory/itemTypeRegistry").resolveItemByName(name);
    return found && found.success && found.match ? found.match : null;
  } catch (_) { return null; }
}
function typeByID(typeID) {
  try { return game("services/inventory/itemTypeRegistry").resolveItemByTypeID(toInt(typeID)) || null; } catch (_) { return null; }
}

// "Kernite II-Grade" is Kernite to a pilot reading a report.
const plainOre = (name) => String(name || "").replace(/\s+(I|II|III|IV)-Grade$/, "");
function sentenceList(words) {
  const list = [...new Set(words.filter(Boolean))];
  if (list.length <= 1) return list[0] || "";
  return `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;
}

// A place for the find: on about the same orbit as what was surveyed, somewhere else around the star.
function placeFor(position, random) {
  const from = { x: Number(position && position.x) || 0, y: Number(position && position.y) || 0, z: Number(position && position.z) || 0 };
  const flat = Math.hypot(from.x, from.z);
  if (flat < 1_000_000_000) return { x: from.x + 60_000_000_000 * (0.5 + random()), y: from.y, z: from.z + 60_000_000_000 * (0.5 + random()) };
  const angle = Math.atan2(from.z, from.x) + (0.15 + 0.7 * random()) * 2 * Math.PI;
  const reach = flat * (0.85 + 0.3 * random());
  return { x: Math.cos(angle) * reach, y: from.y * (0.5 + random()), z: Math.sin(angle) * reach };
}

// Makes a site of the game's own from a template, standing at `position` for `findHours`.
// `hints` replaces the template's contents when given. -> the instance, or null.
function spawnSite(scene, templateID, position, options = {}) {
  const authority = game("services/dungeon/dungeonAuthority");
  const runtime = game("services/dungeon/dungeonRuntime");
  const sites = game("services/dungeon/dungeonUniverseSiteService");
  const template = authority.getTemplateByID(templateID);
  if (!template || !scene) return null;
  const systemID = toInt(scene.systemID);
  const nowMs = Date.now();
  const nextInstanceID = runtime.peekNextInstanceID();
  const siteID = MANUAL_SITE_ID_BASE + nextInstanceID;
  const label = String(options.label || (typeof sites.resolveLocalizedTemplateName === "function" && sites.resolveLocalizedTemplateName(template)) || template.resolvedName || templateID);
  const lower = (value, fallback) => String(value || fallback).trim().toLowerCase() || fallback;
  const instance = runtime.createInstance({
    templateID,
    solarSystemID: systemID,
    siteKey: `reverie-exploration:${systemID}:${templateID}:${nextInstanceID}`,
    lifecycleState: "active",
    instanceScope: "shared",
    siteFamily: lower(template.siteFamily, "unknown"),
    siteKind: lower(template.siteKind, "anomaly"),
    siteOrigin: "manual_spawn_command",
    position,
    nowMs,
    activatedAtMs: nowMs,
    expiresAtMs: nowMs + Math.round(findHours() * HOUR_MS),
    spawnState: {
      siteID,
      label,
      entryObjectTypeID: toInt(template.entryObjectTypeID) > 0 ? toInt(template.entryObjectTypeID) : null,
      populationHints: clone(options.hints || template.populationHints || null),
    },
    runtimeFlags: { universeSeeded: true, universePersistent: false, lazyMaterialized: false, manualSpawn: true },
    metadata: { providerID: PROVIDER_ID, siteID, label, manualSpawn: true, requestedByCharacterID: toInt(options.characterID) || null },
  });
  // The site's own object in space, unless the game's watcher of new sites has placed it already.
  const entity = sites.buildSiteEntity(instance);
  if (entity && !(scene.staticEntitiesByID && scene.staticEntitiesByID.get(Number(entity.itemID)))) {
    if (scene.addStaticEntity(entity) && typeof scene.broadcastAddBalls === "function") scene.broadcastAddBalls([entity], null);
  }
  const made = sites.ensureSiteContentsMaterialized(scene, instance, { broadcast: true, spawnEncounters: true, nowMs });
  if (!made || made.success !== true) {
    try { runtime.purgeInstance(instance.instanceID); } catch (_) { /* gone already */ }
    log().warn(`[reverie-exploration] a found site could not be made (${templateID}): ${(made && made.errorMsg) || "no answer"}`);
    return null;
  }
  // The pilots in the system see it in their scanners at once.
  const scanner = tryGame("services/exploration/scanMgrService");
  try {
    if (scanner && lower(template.siteKind, "anomaly") === "anomaly" && typeof scanner.notifyAnomalyDeltaForSystem === "function") scanner.notifyAnomalyDeltaForSystem(systemID, { scene });
    else if (scanner && typeof scanner.notifySignatureDeltaForSystem === "function") scanner.notifySignatureDeltaForSystem(systemID, { scene });
  } catch (error) {
    log().warn(`[reverie-exploration] the scanners were not told of a found site: ${error.message}`);
  }
  return { instance: runtime.getInstance(instance.instanceID) || instance, template, siteID, label };
}

// The contents of an ore deposit of a tier: the deposit's own rocks, and moon ore of its class.
function oreHints(tier, random) {
  const spec = TIERS[tier];
  const template = spec ? game("services/dungeon/dungeonAuthority").getTemplateByID(spec.templateID) : null;
  if (!template || !template.populationHints || !Array.isArray(template.populationHints.miningRocks)) return null;
  const hints = clone(template.populationHints);
  const ores = hints.miningRocks.map((rock) => plainOre((typeByID(rock.typeID) || {}).name));
  const moon = [];
  if (flag("findMoonOre", true)) {
    const pool = spec.moon.map(typeByName).filter(Boolean);
    while (pool.length && moon.length < MOON_ORES_PER_SITE) moon.push(pool.splice(Math.floor(random() * pool.length), 1)[0]);
    // The added rocks stand in the room the deposit's own rocks stand in, on a ring around it.
    const roomKey = (hints.miningRocks.find((rock) => rock && rock.roomKey) || {}).roomKey;
    for (const ore of moon) {
      const quantity = Math.round(MOON_ROCK_UNITS[0] + (MOON_ROCK_UNITS[1] - MOON_ROCK_UNITS[0]) * random());
      hints.miningRocks.push({ typeID: toInt(ore.typeID), count: MOON_ROCKS_PER_ORE, quantity, yieldKind: "ore", ...(roomKey ? { roomKey } : {}) });
    }
    // A deposit of the game's own is capped at the rocks its file holds, and a cap left alone
    // would seat none of the added ones.
    const added = moon.length * MOON_ROCKS_PER_ORE;
    for (const caps of [hints.exactContentCaps, hints]) {
      if (!caps || typeof caps !== "object") continue;
      for (const key of ["miningRocks", "exactMiningRocks", "maxExactMiningRocks"]) {
        if (toInt(caps[key]) > 0) caps[key] = toInt(caps[key]) + added;
      }
    }
    if (hints.resources && Array.isArray(hints.resources.oreTypeIDs)) hints.resources.oreTypeIDs.push(...moon.map((ore) => toInt(ore.typeID)));
  }
  return { templateID: spec.templateID, hints, ores: [...new Set(ores.filter(Boolean))], moon: moon.map((ore) => ore.name) };
}

// The gas site that a surveyed cloud belongs to, or any gas site standing in the system.
function gasTemplateOf(systemID, subject) {
  let instances = [];
  try { instances = game("services/dungeon/dungeonRuntime").listActiveInstancesBySystem(toInt(systemID), { full: true }) || []; } catch (_) { instances = []; }
  const gas = instances.filter((instance) => instance && String(instance.siteFamily || "").toLowerCase() === "gas" && instance.templateID);
  const match = /^gas:site(\d+)$/.exec(String((subject && subject.key) || ""));
  const siteID = match ? toInt(match[1]) : 0;
  const own = siteID ? gas.find((instance) => toInt((instance.metadata && instance.metadata.siteID) || (instance.spawnState && instance.spawnState.siteID)) === siteID) : null;
  const chosen = own || gas[0] || null;
  return chosen ? String(chosen.templateID) : null;
}

function remember(entry) {
  try {
    const state = readState(file());
    const list = Array.isArray(state.finds) ? state.finds : [];
    list.unshift(entry);
    if (list.length > 200) list.length = 200;
    writeState(file(), { finds: list });
  } catch (error) {
    log().warn(`[reverie-exploration] could not save a find: ${error.message}`);
  }
}

// A new survey has been recorded. job: { characterID, systemID, scene, random? (a test's) }.
// -> null, or { kind, siteID, label, line (for the report), notice (for the pilot's screen) }.
function roll(job, subject, systemName) {
  const kind = subject.kind === "belt" ? "ore" : subject.kind === "gas" ? "gas" : null;
  if (!kind) return null;
  const random = typeof job.random === "function" ? job.random : Math.random;
  const percent = kind === "ore" ? orePercent() : gasPercent();
  if (!(percent > 0) || random() * 100 >= percent) return null;
  const scene = job.scene;
  if (!scene || toInt(scene.systemID) !== toInt(job.systemID)) return null;
  try {
    const position = placeFor(subject.position, random);
    if (kind === "ore") {
      const tier = Math.min(TOP_TIER, usualTier(job.systemID) + (random() < SECOND_TIER_CHANCE ? 2 : 1));
      const contents = oreHints(tier, random);
      if (!contents) return null;
      const site = spawnSite(scene, contents.templateID, position, { hints: contents.hints, characterID: job.characterID });
      if (!site) return null;
      remember({ kind, tier, systemID: toInt(job.systemID), siteID: site.siteID, instanceID: toInt(site.instance.instanceID), characterID: toInt(job.characterID), atMs: Date.now(), ores: contents.ores, moon: contents.moon });
      log().info(`[reverie-exploration] ${job.characterID} found an ore deposit in ${systemName} (tier ${tier}, ${site.label}, site ${site.siteID})`);
      return {
        kind, tier, siteID: site.siteID, label: site.label, ores: contents.ores, moon: contents.moon,
        line: `While the probe worked, its sensors also picked up a second body of ore some distance from the belt, which no chart of ${systemName} shows. The deposit holds ${sentenceList([...contents.ores, ...contents.moon])}, and your ship's scanner now lists it among the cosmic anomalies of the system.`,
        notice: `Your survey has revealed an uncharted ore deposit in ${systemName}, and your scanner now lists it among the system's cosmic anomalies.`,
      };
    }
    const templateID = gasTemplateOf(job.systemID, subject);
    if (!templateID) return null;
    const site = spawnSite(scene, templateID, position, { characterID: job.characterID });
    if (!site) return null;
    remember({ kind, systemID: toInt(job.systemID), siteID: site.siteID, instanceID: toInt(site.instance.instanceID), characterID: toInt(job.characterID), atMs: Date.now() });
    log().info(`[reverie-exploration] ${job.characterID} found a second gas site in ${systemName} (${site.label}, site ${site.siteID})`);
    return {
      kind, siteID: site.siteID, label: site.label,
      line: `The probe also traced a thin current of the same gases leading away from the cloud to a second pocket elsewhere in ${systemName}. Its signature is too faint to warp to from the survey alone, so you will need scanner probes to pin it down.`,
      notice: `Your survey has revealed a second gas site in ${systemName}, which scanner probes can now pin down.`,
    };
  } catch (error) {
    log().warn(`[reverie-exploration] a find could not be made: ${(error && error.stack) || error}`);
    return null;
  }
}

function status() {
  const state = readState(file());
  const list = Array.isArray(state.finds) ? state.finds : [];
  return { file: file(), finds: list.length, recent: list.slice(0, 5) };
}

module.exports = { TIERS, roll, status, usualTier, _testing: { oreHints, placeFor, gasTemplateOf, spawnSite, sentenceList, plainOre } };
