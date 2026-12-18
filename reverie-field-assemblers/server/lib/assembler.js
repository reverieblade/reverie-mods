"use strict";

// The field assemblers' runtime, ported from Scarlet's shipSystems/fieldAssembler.js
// (doc/FIELD_ASSEMBLER.md, doc/REVERIE_FIELD_ASSEMBLERS.md).
//
// Loading. The client offers a blueprint in the module's own ammo menu (its chargeGroup1-5 are
// blueprint groups and its capacity holds one 0.01 m3 blueprint, and dogma/ammoloadingUtils.py
// checks nothing else) and sends the usual dogma LoadAmmo. The mod's replacement of
// Handle_LoadAmmo (server/index.js) hands the call here when a module named in it is a field
// assembler. The blueprint itself, whole and with its itemID, moves into the ship under flag 152
// (flagDustDatabank, a flag no hold, window or fitting uses), so its material and time efficiency
// and its runs stay in industryBlueprintState as they were. It is never a charge, so nothing in
// dogma, fitting or the client's charge code sees a blueprint in a module. Unloading, loading
// another blueprint, unfitting the module or taking it offline put it back in the bay it was
// loaded from when that bay is on the ship, and otherwise in the cargo hold. If the ship dies the
// blueprint is ship contents like cargo.
//
// Building. A 500 ms poll watches each loaded module's activation (the generic module cycle pays
// its capacitor). When the module runs and no job is under way, one starts: the blueprint's
// materials (its ME applied, for manufacturing) leave the ship's holds through lib/storage.js,
// and the product, once done, must fit once the materials have gone. A job takes the activity's
// time x the mod's multiplier x (1 - TE/100, for manufacturing) x the server's industry speed
// (industryJobSpeed.resolveIndustryJobTimeFactor). The product then goes to the ship's holds, or
// to a container beside the ship. A copy loses a run and is gone at none; a reaction formula is
// never used up. The module keeps building while it runs. Stopping it gives the job's materials
// back; any other stop (capacitor, docking, a jump) loses them, as in Scarlet.
//
// Saved. The loaded blueprints and the jobs under way are written to
// _local/reverie-field-assemblers/assemblers.json. A hot reload keeps both (they live on
// globalThis). A job that a server restart cut off gives its materials back on the first poll,
// since the pilot never stopped it.

const fs = require("fs");
const path = require("path");

const game = require("./game");
const storage = require("./storage");
const fieldStop = require("./fieldStop");
const settings = require("./settings");
const catalog = require("../../defs/catalog");

const { toInt, fmt } = game;
const LOADED_FLAG = catalog.LOADED_FLAG;
const CARGO_FLAG = 5;
const BLUEPRINT_CATEGORY_ID = 9;
const AUTO_REPEAT = 1000;
const ACTIVITY_ID = Object.freeze({ manufacturing: 1, reaction: 9 });
const SHARED = Symbol.for("reverie.fieldAssemblers.assembler");

function shared() {
  if (!globalThis[SHARED]) {
    globalThis[SHARED] = { dir: null, loaded: null, builds: new Map(), orphans: [], ticking: false, lastError: "", totals: { jobs: 0, cancelled: 0, lost: 0, restored: 0 } };
  }
  return globalThis[SHARED];
}

// ---------------------------------------------------------------------------- the record on disk

const file = () => (shared().dir ? path.join(shared().dir, "assemblers.json") : null);

function setDir(dir) {
  const rt = shared();
  if (rt.dir === dir && rt.loaded) return;
  rt.dir = dir;
  rt.loaded = new Map();
  let saved = null;
  try { saved = JSON.parse(fs.readFileSync(file(), "utf8")); } catch (_) { saved = null; }
  for (const [moduleID, record] of Object.entries((saved && saved.loaded) || {})) {
    if (record && (toInt(record.blueprintItemID) > 0 || record.design)) rt.loaded.set(toInt(moduleID), record);
  }
  if (saved && saved.totals) Object.assign(rt.totals, saved.totals);
  // This process has no jobs of its own yet, so any saved job was cut off by a restart.
  if (!rt.builds.size) {
    rt.orphans = Object.values((saved && saved.builds) || {}).filter((build) => build && Array.isArray(build.receipts));
  }
}

function loadedMap() {
  const rt = shared();
  if (!rt.loaded) rt.loaded = new Map();
  return rt.loaded;
}

function save() {
  const target = file();
  if (!target) return;
  const rt = shared();
  const loaded = {};
  for (const [moduleID, record] of loadedMap()) loaded[String(moduleID)] = record;
  const builds = {};
  for (const [moduleID, build] of rt.builds) {
    const { seen, ...rest } = build;
    builds[String(moduleID)] = rest;
  }
  // Jobs a restart cut off stay on file until they are given back.
  for (const orphan of rt.orphans) builds[`orphan:${orphan.moduleID}`] = orphan;
  const body = JSON.stringify({ version: 1, savedAt: new Date().toISOString(), totals: rt.totals, loaded, builds }, null, 1);
  try {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const tmp = `${target}.tmp`;
    fs.writeFileSync(tmp, body);
    fs.renameSync(tmp, target);
  } catch (error) {
    game.warn(`could not write ${target}: ${error && error.message}`);
  }
}

// ---------------------------------------------------------------------------- blueprints

const industry = () => game.need("services/industry/industryRuntimeState");
const staticData = () => game.need("services/industry/industryStaticData");

function blueprintStateOf(item) {
  let state = null;
  try { state = industry().getBlueprintState(item.itemID, item); } catch (_) { state = null; }
  // A packaged original (singleton 0) has no row: ME 0, TE 0.
  return state || { materialEfficiency: 0, timeEfficiency: 0, original: true, runsRemaining: -1 };
}
function activityOf(kind, typeID) {
  let def = null;
  try { def = staticData().getBlueprintDefinitionByTypeID(toInt(typeID)) || null; } catch (_) { def = null; }
  const activity = def && def.activities && def.activities[kind.activity];
  return { def, activity: activity && Array.isArray(activity.products) && activity.products.length ? activity : null };
}
function describeBlueprint(kind, item, state) {
  if (kind.activity === "reaction") return `the ${game.typeName(item.typeID)}`;
  const runs = state.original ? "an original" : `a copy with ${state.runsRemaining} run${state.runsRemaining === 1 ? "" : "s"} left`;
  return `the ${game.typeName(item.typeID)} (${runs}, material efficiency ${state.materialEfficiency}, time efficiency ${state.timeEfficiency})`;
}

// Why this blueprint cannot go in this module, or "".
function refusal(kind, item) {
  const what = kind.activity === "reaction" ? "reaction formulas" : "blueprints";
  if (!item || toInt(item.categoryID) !== BLUEPRINT_CATEGORY_ID) return `only ${what} can be loaded into it`;
  if (!kind.blueprintGroups.includes(toInt(item.groupID))) return `it does not accept the ${game.typeName(item.typeID)}`;
  const { def, activity } = activityOf(kind, item.typeID);
  if (!activity) {
    return kind.activity === "reaction"
      ? `the ${game.typeName(item.typeID)} is not a reaction formula`
      : `the ${game.typeName(item.typeID)} cannot be used for manufacturing`;
  }
  const productTypeID = toInt(activity.products[0].typeID);
  const productGroupID = toInt((game.typeOf(productTypeID) || {}).groupID) || toInt(def && def.productGroupID);
  if (!kind.productGroups.includes(productGroupID)) return `it cannot produce ${game.typeName(productTypeID)}`;
  if (kind.activity !== "reaction") {
    const state = blueprintStateOf(item);
    if (!state.original && toInt(state.runsRemaining) <= 0) return `the ${game.typeName(item.typeID)} has no runs remaining`;
  }
  return "";
}

// ---------------------------------------------------------------------------- load and unload

function requestedItemIDs(raw) {
  const out = [];
  const visit = (value, depth = 0) => {
    if (value === null || value === undefined || depth > 4) return;
    if (typeof value === "number" || typeof value === "bigint" || typeof value === "string") {
      const id = toInt(value);
      if (id > 0) out.push(id);
      return;
    }
    if (Array.isArray(value)) { value.forEach((v) => visit(v, depth + 1)); return; }
    if (typeof value === "object") {
      if (Array.isArray(value.items)) { value.items.forEach((v) => visit(v, depth + 1)); return; }
      if (value.type === "list" && Array.isArray(value.value)) { value.value.forEach((v) => visit(v, depth + 1)); return; }
      if (value.itemID !== undefined) { visit(value.itemID, depth + 1); return; }
      if (value.args && Array.isArray(value.args.entries)) {
        const entry = value.args.entries.find(([k]) => k === "itemID");
        if (entry) visit(entry[1], depth + 1);
      }
    }
  };
  visit(raw);
  return [...new Set(out)];
}

const kindOfItem = (item) => (item ? catalog.kindOf(item.typeID) : null);

// Where an unloaded blueprint goes: the bay it was loaded from, when that was on this ship, else
// the cargo hold.
function returnFlagOf(record, item) {
  const flag = toInt(record.fromFlag);
  if (toInt(record.fromLocationID) === toInt(record.shipID) && flag > 0 && flag !== LOADED_FLAG && !game.isFittedFlag(flag)) return flag;
  // With Reverie's Data installed a blueprint is data, which a ship carries in Data Storage and
  // in no other hold. One loaded from the hangar or from a data chip goes there.
  const data = game.use("data", "1");
  try {
    if (data && toInt(data.flag) > 0 && data.isData(item)) return toInt(data.flag);
  } catch (_) { /* the cargo hold below */ }
  return CARGO_FLAG;
}

// Puts a loaded blueprint back. -> the moved itemID, or 0.
function returnBlueprint(moduleID, record, session, why) {
  const loaded = loadedMap();
  loaded.delete(toInt(moduleID));
  save();
  const item = game.findItem(record.blueprintItemID);
  if (!item || toInt(item.locationID) !== toInt(record.shipID) || toInt(item.flagID) !== LOADED_FLAG) return 0;
  const store = game.itemStore();
  let flag = returnFlagOf(record, item);
  // A blueprint takes 0.01 m3 and came from this ship, so it goes back even to a full bay.
  let moved = store.moveItemToLocation(item.itemID, record.shipID, flag);
  if ((!moved || !moved.success) && flag !== CARGO_FLAG) {
    flag = CARGO_FLAG;
    moved = store.moveItemToLocation(item.itemID, record.shipID, flag);
  }
  if (!moved || !moved.success) {
    game.warn(`could not return blueprint ${item.itemID} to ship ${record.shipID}: ${moved && moved.errorMsg}`);
    loaded.set(toInt(moduleID), record);
    save();
    return 0;
  }
  game.sync(session, game.changesOf(moved));
  if (why) game.tell(session, `The ${game.typeName(item.typeID)} has been returned to your ${storage.holdName(flag)} because ${why}.`);
  return item.itemID;
}

// ---------------------------------------------------------------------------- designs
//
// Another mod may hand an assembler a design in place of a blueprint (service "field-modules",
// setDesign). The record then carries no blueprint item:
//   { design: { source, version, key, label, productTypeID, batches, batchesLeft }, shipID, characterID, loadedAt }
// `batches` is how many jobs one activation builds before the module stops by itself, and 0 means
// it builds until it is stopped. `batchesLeft` counts down, and is set again at each activation.
// and each job asks the source mod's service what it takes, at the moment it starts:
//   use(source, version).recipe(key, { shipID, characterID, moduleID, inputs })
//     -> { ok, productTypeID, quantity, materials: [{ typeID, quantity }], timeSeconds, message }
// `inputs` is what the ship's holds have for a job, as [{ typeID, flag, quantity }]. A refusal's
// message completes "The <module> has stopped because ...".

function designJob(moduleID, record) {
  const design = record.design;
  const source = game.use(design.source, design.version || "1");
  if (!source || typeof source.recipe !== "function") return { ok: false, message: `its design for ${design.label} can no longer be read` };
  let job = null;
  try {
    job = source.recipe(design.key, {
      shipID: toInt(record.shipID), characterID: toInt(record.characterID), moduleID: toInt(moduleID),
      inputs: storage.inputs(record.shipID, record.characterID),
    });
  } catch (error) {
    game.warn(`design ${design.source}:${design.key} failed: ${error && (error.stack || error.message)}`);
    job = null;
  }
  if (!job || !job.ok) return { ok: false, message: (job && job.message) || `its design for ${design.label} can no longer be built` };
  return job;
}

// Loads a design into a module. -> { ok, message }
function setDesign(moduleID, characterID, design, session) {
  const moduleItem = game.findItem(moduleID);
  const kind = kindOfItem(moduleItem);
  if (!kind || toInt(moduleItem.ownerID) !== toInt(characterID) || !game.isFittedFlag(moduleItem.flagID)) {
    return { ok: false, message: "That module is not a field assembler fitted to your ship." };
  }
  if (!design || !design.source || !design.key) return { ok: false, message: "The design could not be read." };
  if (shared().builds.has(toInt(moduleID))) {
    return { ok: false, message: `You cannot change the design while the ${kind.name} is running a job. Deactivate the module first.` };
  }
  const previous = loadedMap().get(toInt(moduleID));
  if (previous && !previous.design) returnBlueprint(moduleID, previous, session, "a design was loaded in its place");
  const batches = Math.max(0, toInt(design.batches));
  loadedMap().set(toInt(moduleID), {
    design: {
      source: String(design.source), version: String(design.version || "1"), key: String(design.key),
      label: String(design.label || design.key), productTypeID: toInt(design.productTypeID),
      batches, batchesLeft: batches,
    },
    shipID: toInt(moduleItem.locationID), characterID: toInt(characterID), loadedAt: new Date().toISOString(),
  });
  save();
  game.info(`${characterID} loaded the design ${design.source}:${design.key} into ${moduleID}`);
  return { ok: true, message: "" };
}

// Takes whatever a module holds out of it: a blueprint goes back to its bay, a design is dropped.
function unloadRecord(moduleID, record, session, why) {
  if (!record.design) return returnBlueprint(moduleID, record, session, why);
  loadedMap().delete(toInt(moduleID));
  save();
  // A pilot who cleared it needs no reason; "it was unloaded" is the menu entry's own doing.
  if (why === "it was unloaded") game.tell(session, `The design for ${record.design.label} has been cleared.`);
  else if (why) game.tell(session, `The design for ${record.design.label} has been cleared because ${why}.`);
  return 0;
}

function clearDesign(moduleID, characterID, session) {
  const record = loadedMap().get(toInt(moduleID));
  if (!record || !record.design || toInt(record.characterID) !== toInt(characterID)) return { ok: false, message: "That module holds no design." };
  if (shared().builds.has(toInt(moduleID))) return { ok: false, message: "You cannot clear the design while the module is running a job. Deactivate the module first." };
  unloadRecord(moduleID, record, session, "");
  return { ok: true, message: "" };
}

// The LoadAmmo replacement's work. -> false when the call is not the mod's.
function handleLoad(service, args, session) {
  const shipID = toInt(service._resolveAmmoCallShipID(args, session));
  const rawModuleIDs = args && args.length > 1 ? args[1] : [];
  let moduleIDs = [];
  try { moduleIDs = service._expandGroupedModuleIDs(shipID, rawModuleIDs); } catch (_) { moduleIDs = requestedItemIDs(rawModuleIDs); }
  const modules = (Array.isArray(moduleIDs) ? moduleIDs : requestedItemIDs(moduleIDs))
    .map((id) => game.findItem(id))
    .filter((item) => kindOfItem(item));
  if (!modules.length) return false;
  const characterID = game.characterOf(session);
  const rawAmmoLocationID = args && args.length > 3 ? toInt(args[3], 0) || shipID : shipID;
  const ammoLocationID = toInt(service._resolveAmmoLocationID(rawAmmoLocationID, session, shipID), shipID) || shipID;
  // The same reach rule as charges: the ship, a container in it, or where it is docked.
  service._assertAmmoPlaceInReach(ammoLocationID, session, shipID);
  const candidates = requestedItemIDs(args && args.length > 2 ? args[2] : [])
    .map((id) => game.findItem(id))
    .filter((item) => item && toInt(item.ownerID) === characterID
      && [shipID, ammoLocationID].includes(toInt(item.locationID)) && toInt(item.flagID) !== LOADED_FLAG);
  const used = new Set();
  for (const moduleItem of modules) {
    const kind = kindOfItem(moduleItem);
    if (toInt(moduleItem.locationID) !== shipID || toInt(moduleItem.ownerID) !== characterID) continue;
    if (shared().builds.has(toInt(moduleItem.itemID))) {
      game.tell(session, `You cannot load another ${kind.activity === "reaction" ? "formula" : "blueprint"} while the ${kind.name} is running a job. Deactivate the module first.`);
      continue;
    }
    const fitting = candidates.filter((item) => !used.has(item.itemID) && !refusal(kind, item));
    if (!fitting.length) {
      const why = candidates.length ? refusal(kind, candidates[0]) : "no blueprint was selected";
      game.tell(session, `The ${kind.name} could not be loaded because ${why}.`);
      continue;
    }
    // Copies before originals, the copy with the fewest runs first: a menu entry names every
    // blueprint of the type, and a part-used copy should go first.
    fitting.sort((a, b) => {
      const sa = blueprintStateOf(a);
      const sb = blueprintStateOf(b);
      if (Boolean(sa.original) !== Boolean(sb.original)) return sa.original ? 1 : -1;
      return toInt(sa.runsRemaining) - toInt(sb.runsRemaining);
    });
    const chosen = fitting[0];
    used.add(chosen.itemID);
    const previous = loadedMap().get(toInt(moduleItem.itemID));
    const returnedID = previous ? unloadRecord(moduleItem.itemID, previous, session, "") : 0;
    const returned = returnedID ? game.findItem(returnedID) : null;
    const from = { fromLocationID: toInt(chosen.locationID), fromFlag: toInt(chosen.flagID) };
    const moved = game.itemStore().moveItemToLocation(chosen.itemID, shipID, LOADED_FLAG, 1);
    if (!moved || !moved.success) {
      game.tell(session, `The ${game.typeName(chosen.typeID)} could not be loaded into the ${kind.name}.`);
      game.warn(`load of ${chosen.itemID} into ${moduleItem.itemID} failed: ${moved && moved.errorMsg}`);
      continue;
    }
    const changes = game.changesOf(moved);
    game.sync(session, changes);
    const landed = changes.map((c) => c && c.item).find((item) => item && toInt(item.locationID) === shipID
      && toInt(item.flagID) === LOADED_FLAG && toInt(item.typeID) === toInt(chosen.typeID));
    const blueprintItemID = toInt(landed ? landed.itemID : chosen.itemID);
    loadedMap().set(toInt(moduleItem.itemID), {
      blueprintItemID, typeID: toInt(chosen.typeID), shipID, characterID, loadedAt: new Date().toISOString(), ...from,
    });
    save();
    const item = game.findItem(blueprintItemID) || chosen;
    const swapped = returned
      ? `, and the ${game.typeName(returned.typeID)} it held has been returned to your ${storage.holdName(toInt(returned.flagID))}`
      : "";
    game.tell(session, `The ${kind.name} has been loaded with ${describeBlueprint(kind, item, blueprintStateOf(item))}${swapped}. Activate the module to begin.`);
    game.info(`${characterID} loaded ${blueprintItemID} (${game.typeName(chosen.typeID)}) into ${moduleItem.itemID} on ${shipID}`);
  }
  return true;
}

function handleUnload(service, args, session) {
  const modules = requestedItemIDs(args && args.length > 1 ? args[1] : [])
    .map((id) => game.findItem(id))
    .filter((item) => kindOfItem(item));
  if (!modules.length) return false;
  const characterID = game.characterOf(session);
  for (const moduleItem of modules) {
    const moduleID = toInt(moduleItem.itemID);
    const kind = kindOfItem(moduleItem);
    if (toInt(moduleItem.ownerID) !== characterID) continue;
    if (shared().builds.has(moduleID)) {
      game.tell(session, `You cannot unload the ${kind.activity === "reaction" ? "formula" : "blueprint"} while the ${kind.name} is running a job. Deactivate the module first.`);
      continue;
    }
    const record = loadedMap().get(moduleID);
    if (record) unloadRecord(moduleID, record, session, "it was unloaded");
  }
  return true;
}

// ---------------------------------------------------------------------------- building

function stopModule(spot, moduleID, effectState) {
  try { fieldStop.stopModule(spot, moduleID, effectState || game.effectStateOf(spot, moduleID), "fieldAssembler"); } catch (_) { /* already stopped */ }
}

function materialsFor(kind, def, state) {
  if (kind.activity === "reaction") {
    return game.need("services/industry/industryParityHelpers").buildIndustryActivityMaterials(def, ACTIVITY_ID.reaction, 1, {});
  }
  return industry().buildManufacturingMaterials(def, 1, toInt(state.materialEfficiency));
}

function buildMsFor(kind, activity, state) {
  let factor = 1;
  try { factor = Number(game.need("services/industry/industryJobSpeed").resolveIndustryJobTimeFactor()) || 1; } catch (_) { factor = 1; }
  const multiplier = kind.activity === "reaction"
    ? settings.number("reactionTimeMultiplier", catalog.ASSEMBLER.buildTimeMultiplier)
    : settings.number("buildTimeMultiplier", catalog.ASSEMBLER.buildTimeMultiplier);
  const efficiency = kind.activity === "reaction" ? 1 : 1 - toInt(state.timeEfficiency) / 100;
  return Math.max(1000, Math.round(Number(activity.time) * 1000 * Math.max(0.01, multiplier) * efficiency * factor));
}

function startBuild(moduleID, record, spot, effectState) {
  const { session, scene } = spot;
  const kind = kindOfItem(game.findItem(moduleID));
  let productTypeID = 0;
  let quantity = 1;
  let materials = [];
  let buildMs = 0;
  if (record.design) {
    const job = designJob(moduleID, record);
    if (!job.ok) {
      game.tell(session, `The ${kind.name} has stopped because ${job.message}.`);
      stopModule(spot, moduleID, effectState);
      return;
    }
    productTypeID = toInt(job.productTypeID);
    quantity = Math.max(1, toInt(job.quantity, 1));
    materials = (job.materials || []).map((m) => ({ typeID: toInt(m.typeID), quantity: toInt(m.quantity) }));
    buildMs = Math.max(1000, Math.round(Number(job.timeSeconds) * 1000) || 1000);
  } else {
    const blueprint = game.findItem(record.blueprintItemID);
    const why = refusal(kind, blueprint);
    if (why) {
      game.tell(session, `The ${kind.name} has stopped because ${why}.`);
      stopModule(spot, moduleID, effectState);
      return;
    }
    const state = blueprintStateOf(blueprint);
    const { def, activity } = activityOf(kind, blueprint.typeID);
    const product = activity.products[0];
    productTypeID = toInt(product.typeID);
    quantity = Math.max(1, toInt(product.quantity, 1));
    materials = (materialsFor(kind, def, state) || []).map((m) => ({ typeID: toInt(m.typeID), quantity: toInt(m.quantity) }));
    buildMs = buildMsFor(kind, activity, state);
  }
  const check = storage.bill(record.shipID, record.characterID, materials);
  if (!check.complete) {
    const list = game.joinList(check.missing.map((m) => `${fmt(m.quantity)} ${game.typeName(m.typeID)}`));
    game.tell(session, `The ${kind.name} has stopped because the ship's holds are missing ${list} required to produce ${game.typeName(productTypeID)}.`);
    stopModule(spot, moduleID, effectState);
    return;
  }
  const room = storage.fits(record.shipID, record.characterID, productTypeID, quantity, check.freed);
  if (!room.fits) {
    game.tell(session, `The ${kind.name} has stopped because ${fmt(quantity)} ${game.typeName(productTypeID)} would not fit in your ${room.name}, even after the materials have been used.`);
    stopModule(spot, moduleID, effectState);
    return;
  }
  const taken = storage.take(record.shipID, record.characterID, materials, session);
  if (!taken.success) {
    game.tell(session, `The ${kind.name} has stopped because its materials could not be taken from the ship's holds.`);
    stopModule(spot, moduleID, effectState);
    return;
  }
  const now = scene.getCurrentSimTimeMs();
  const wallNow = Date.now();
  // startedAtMs moves at every cycle boundary, so a restart of the module is told by the effect
  // state itself: stopping and starting makes a new one without this mark.
  const token = `${toInt(moduleID)}:${wallNow}`;
  if (effectState) effectState.fieldAssemblerToken = token;
  shared().builds.set(toInt(moduleID), {
    moduleID: toInt(moduleID), blueprintItemID: toInt(record.blueprintItemID), characterID: record.characterID, shipID: record.shipID,
    productTypeID, quantity, receipts: taken.receipts, startedAtMs: now, endsAtMs: now + buildMs,
    startedAtWallMs: wallNow, endsAtWallMs: wallNow + buildMs, buildMs, token, activity: kind.activity,
  });
  save();
  game.tell(session, `The ${kind.name} is producing ${fmt(quantity)} ${game.typeName(productTypeID)}, which will be ready in ${game.duration(buildMs)}.`);
}

function finishBuild(moduleID, build, spot) {
  const { session } = spot;
  const rt = shared();
  rt.builds.delete(toInt(moduleID));
  rt.totals.jobs += 1;
  const kind = kindOfItem(game.findItem(moduleID)) || { name: "field assembler", activity: build.activity };
  const entries = [{ typeID: build.productTypeID, quantity: build.quantity }];
  const granted = storage.grant(build.shipID, build.characterID, entries, session);
  // Name the holds the products went to, so the pilot knows which window to open.
  const pronoun = toInt(build.quantity) === 1 ? "it" : "them";
  const holdNames = [...new Set((granted.placed || []).map((p) => storage.holdName(p.flag)))];
  const into = `your ${game.joinList(holdNames) || "ship's holds"}`;
  let where = `put ${pronoun} in ${into}`;
  if (granted.left.length) {
    where = dropCanFor(spot, build.characterID, granted.left)
      ? (granted.placed.length ? `put what fitted in ${into} and ejected the rest in a container beside the ship`
        : `ejected ${pronoun} in a container beside the ship because your holds were full`)
      : "";
  }
  if (!where) {
    game.warn(`product of the job on ${moduleID} could not be delivered: ${JSON.stringify(granted.left)}`);
    game.tell(session, `The ${kind.name} could not deliver the ${game.typeName(build.productTypeID)}, and the job has been lost.`);
  } else {
    game.tell(session, `The ${kind.name} has produced ${fmt(build.quantity)} ${game.typeName(build.productTypeID)} and ${where}.`);
  }
  // A copy loses a run and is used up at none. A reaction formula is never used up.
  const blueprint = toInt(build.blueprintItemID) > 0 ? game.findItem(build.blueprintItemID) : null;
  const state = blueprint ? blueprintStateOf(blueprint) : null;
  if (blueprint && state && !state.original && build.activity !== "reaction") {
    const left = toInt(state.runsRemaining) - 1;
    if (left > 0) {
      industry().updateBlueprintState(blueprint.itemID, (s) => ({ ...s, runsRemaining: left }));
    } else {
      const removed = game.itemStore().removeInventoryItem(blueprint.itemID);
      game.sync(session, game.changesOf(removed));
      try { industry().removeBlueprintState(blueprint.itemID); } catch (_) { /* no record */ }
      loadedMap().delete(toInt(moduleID));
      game.tell(session, `The ${game.typeName(blueprint.typeID)} in the ${kind.name} has used its last run.`);
      stopModule(spot, moduleID, null);
    }
  }
  // A design set to a number of batches stops the module when the last one is done.
  const record = loadedMap().get(toInt(moduleID));
  if (record && record.design && toInt(record.design.batches) > 0) {
    record.design.batchesLeft = Math.max(0, toInt(record.design.batchesLeft) - 1);
    if (record.design.batchesLeft === 0) {
      const count = toInt(record.design.batches);
      game.tell(session, `The ${kind.name} has finished the ${count === 1 ? "batch" : `${fmt(count)} batches`} of ${record.design.label} it was set to build.`);
      stopModule(spot, moduleID, null);
    }
  }
  save();
}

function dropCanFor(spot, characterID, entries) {
  return spot && spot.scene ? game.dropCan(spot, characterID, entries) : 0;
}

// The pilot stopped the module part way: the job is called off and its materials go back to the
// holds they came from, or a can beside the ship if that fails and the ship is in space.
function cancelBuild(moduleID, build, session, spot) {
  shared().builds.delete(toInt(moduleID));
  shared().totals.cancelled += 1;
  const kind = kindOfItem(game.findItem(moduleID)) || { name: "field assembler" };
  const back = storage.giveBack(build.receipts || [], build.characterID, session);
  let where = "its materials have been returned to the holds they were taken from";
  if (back.left.length) {
    where = dropCanFor(spot, build.characterID, back.left) ? "the materials that no longer fit in your holds have been ejected in a container beside the ship" : "";
  }
  if (!where) {
    game.warn(`materials of the cancelled job on ${moduleID} could not be returned: ${JSON.stringify(back.left)}`);
    where = "some of its materials could not be returned";
  }
  game.tell(session, `The ${kind.name} has stopped and its ${game.typeName(build.productTypeID)} job has been cancelled, and ${where}.`);
  save();
}

function loseBuild(moduleID, build, session, why) {
  shared().builds.delete(toInt(moduleID));
  shared().totals.lost += 1;
  const kind = kindOfItem(game.findItem(moduleID)) || { name: "field assembler" };
  game.tell(session, `The ${kind.name} has stopped because ${why}, and its ${game.typeName(build.productTypeID)} job has been lost along with its materials.`);
  save();
}

// Why a running job's effect is gone, in the pilot's words. `build.seen` is what the last poll
// saw: the system, the capacitor need and whether a stop had been asked for.
function whyStopped(build, session, record, spot) {
  if (!session) return "you logged off";
  if (game.isDocked(session)) return "the ship docked";
  if (game.shipOfSession(session) !== toInt(record.shipID)) return "you left the ship";
  const seen = build.seen || {};
  if (seen.systemID && toInt(session.solarsystemid2 || session.solarsystemid, 0) !== seen.systemID) return "the ship left the system";
  if (!spot) return "the ship left space";
  if (seen.stopping) return "you deactivated it";
  let charge = Infinity;
  try { charge = Number(game.need("space/runtime/entityCapacitor").getEntityCapacitorAmount(spot.entity)); } catch (_) { charge = Infinity; }
  if (seen.capNeed > 0 && charge + 1e-6 < seen.capNeed) return "the capacitor ran out";
  return "the module stopped";
}

// Jobs a server restart cut off: their materials go back to the holds they came from.
function restoreOrphans() {
  const rt = shared();
  if (!rt.orphans.length) return;
  const orphans = rt.orphans;
  rt.orphans = [];
  for (const build of orphans) {
    try {
      const session = game.sessionOf(build.characterID);
      const back = storage.giveBack(build.receipts || [], build.characterID, session);
      rt.totals.restored += 1;
      if (back.left.length) game.warn(`job on ${build.moduleID} cut off by a restart: ${JSON.stringify(back.left)} could not be returned to ship ${build.shipID}`);
      else game.info(`job on ${build.moduleID} cut off by a restart: its materials went back to ship ${build.shipID}`);
    } catch (error) {
      game.warn(`job on ${build.moduleID} cut off by a restart could not be given back: ${error && error.message}`);
    }
  }
  save();
}

function tick() {
  const rt = shared();
  if (rt.ticking) return;
  rt.ticking = true;
  try {
    restoreOrphans();
    const loaded = loadedMap();
    for (const [moduleID, record] of [...loaded]) {
      const build = rt.builds.get(moduleID);
      const session = game.sessionOf(record.characterID);
      const blueprint = record.design ? null : game.findItem(record.blueprintItemID);
      if (!record.design && (!blueprint || toInt(blueprint.locationID) !== toInt(record.shipID) || toInt(blueprint.flagID) !== LOADED_FLAG)) {
        // Gone with the ship, or moved by something else.
        loaded.delete(moduleID);
        save();
        if (build) loseBuild(moduleID, build, session, "its blueprint is gone");
        continue;
      }
      const moduleItem = game.findItem(moduleID);
      if (!moduleItem || toInt(moduleItem.locationID) !== toInt(record.shipID) || !game.isFittedFlag(moduleItem.flagID)) {
        if (build) loseBuild(moduleID, build, session, "the module was removed");
        unloadRecord(moduleID, record, session, "the field assembler was unfitted");
        continue;
      }
      if (moduleItem.moduleState && moduleItem.moduleState.online === false) {
        if (build) loseBuild(moduleID, build, session, "the module went offline");
        unloadRecord(moduleID, record, session, "the field assembler went offline");
        continue;
      }
      const spot = game.inSpace(session, record.shipID);
      const effectState = game.effectStateOf(spot, moduleID);
      if (!effectState) {
        if (build && build.stopRequested) cancelBuild(moduleID, build, session, spot);
        else if (build) loseBuild(moduleID, build, session, whyStopped(build, session, record, spot));
        continue;
      }
      game.keepThroughWarp(effectState);
      // A refusal that came in the activation's own tick stops the module now.
      if (fieldStop.settlePendingStop(spot, moduleID, effectState, "fieldAssembler")) continue;
      if (effectState.remainingCycles === 1 && effectState.pendingDeactivation !== true) {
        effectState.remainingCycles = null; // see keepCycling
        effectState.repeat = AUTO_REPEAT;
      }
      if (build && build.token && effectState.fieldAssemblerToken !== build.token) {
        if (build.stopRequested) cancelBuild(moduleID, build, session, spot);
        else loseBuild(moduleID, build, session, "the module was restarted");
        continue;
      }
      const stopping = effectState.pendingDeactivation === true;
      if (!build) {
        // A stop asked for mid-cycle runs the cycle out, with no new job, or its materials would
        // go with the stop.
        // A design whose batches are all built starts nothing more while the module winds down.
        const spent = record.design && toInt(record.design.batches) > 0 && toInt(record.design.batchesLeft) <= 0;
        if (spent) stopModule(spot, moduleID, effectState);
        else if (!stopping) startBuild(moduleID, record, spot, effectState);
        continue;
      }
      build.seen = {
        systemID: toInt(spot.scene.systemID, 0) || toInt(session.solarsystemid2 || session.solarsystemid, 0),
        capNeed: Math.max(0, Number(effectState.capNeed) || 0),
        stopping,
      };
      if (stopping) build.stopRequested = true; // a deferred stop is the pilot's
      if (spot.scene.getCurrentSimTimeMs() >= build.endsAtMs) finishBuild(moduleID, build, spot);
    }
    rt.lastError = "";
  } catch (error) {
    if (rt.lastError !== error.message) game.warn(`assembler tick: ${error.stack || error.message}`);
    rt.lastError = error.message;
  } finally {
    rt.ticking = false;
  }
}

// ---------------------------------------------------------------------------- activation

// The module item when this Activate or Deactivate names a field assembler's active effect.
function assemblerActivation(service, args) {
  const list = Array.isArray(args) ? args : [];
  const raw = list[1];
  const effectName = String(service && typeof service._normalizeActivationEffectName === "function"
    ? service._normalizeActivationEffectName(raw) : raw || "").toLowerCase();
  if (!effectName || effectName.startsWith("online")) return null;
  const moduleItem = game.findItem(list[0]);
  return kindOfItem(moduleItem) ? moduleItem : null;
}

// An assembler cycles until it is stopped. The analyzer it is copied from has
// disallowRepeatingActivation (1014), which the layer leaves out, so this only matters to a
// client that still has an older copy of the type: the replacement asks for repeat 1000, as an
// auto-repeating client does, and lifts a one-cycle cap on the new effect state.
function keepCycling(moduleItem, session) {
  const spot = game.inSpace(session, toInt(moduleItem.locationID));
  const effectState = game.effectStateOf(spot, moduleItem.itemID);
  if (!effectState) return;
  effectState.remainingCycles = null;
  effectState.repeat = AUTO_REPEAT;
}

// Handle_Activate, for the mod's replacement. Refuses an empty module, since running empty would
// only burn capacitor.
function activate(service, original, args, session, rest) {
  let moduleItem = null;
  try { moduleItem = assemblerActivation(service, args); } catch (_) { moduleItem = null; }
  if (!moduleItem) return original(args, session, ...rest);
  if (!loadedMap().has(toInt(moduleItem.itemID))) {
    const kind = kindOfItem(moduleItem);
    const what = kind.activity === "reaction" ? "reaction formula" : "blueprint";
    service._throwCustomNotifyUserError(`The ${kind.name} has no ${what} loaded. Drag a ${what} onto the module, or load one from the module's menu.`);
  }
  // Each activation builds a design's full number of batches again.
  const record = loadedMap().get(toInt(moduleItem.itemID));
  if (record.design && toInt(record.design.batches) > 0) record.design.batchesLeft = toInt(record.design.batches);
  const list = [...args];
  while (list.length < 4) list.push(null);
  list[3] = AUTO_REPEAT;
  const result = original(list, session, ...rest);
  try { keepCycling(moduleItem, session); } catch (error) { game.warn(`Activate: ${error.stack || error.message}`); }
  return result;
}

// Marks a job the pilot stopped, so it is called off with its materials given back instead of
// lost. The stop itself goes through unchanged.
function markStopRequested(service, args) {
  const moduleItem = assemblerActivation(service, args);
  if (!moduleItem) return;
  const build = shared().builds.get(toInt(moduleItem.itemID));
  if (build) build.stopRequested = true;
}

// ---------------------------------------------------------------------------- views

// What the login script shows for the pilot's assemblers on one ship.
function view(shipID, characterID) {
  const modules = {};
  const now = Date.now();
  for (const [moduleID, record] of loadedMap()) {
    if (toInt(record.shipID) !== toInt(shipID) || toInt(record.characterID) !== toInt(characterID)) continue;
    const entry = record.design
      ? { design: true, source: record.design.source, key: record.design.key, typeID: record.design.productTypeID, name: record.design.label,
        batches: toInt(record.design.batches) }
      : { blueprintItemID: record.blueprintItemID, typeID: record.typeID, name: game.typeName(record.typeID) };
    const item = record.design ? null : game.findItem(record.blueprintItemID);
    if (item) {
      const state = blueprintStateOf(item);
      Object.assign(entry, {
        materialEfficiency: toInt(state.materialEfficiency), timeEfficiency: toInt(state.timeEfficiency),
        original: Boolean(state.original), runsRemaining: toInt(state.runsRemaining, -1),
      });
    }
    const build = shared().builds.get(moduleID);
    if (build) {
      entry.build = {
        productTypeID: build.productTypeID, productName: game.typeName(build.productTypeID), quantity: build.quantity,
        totalMs: build.buildMs, leftMs: Math.max(0, toInt(build.endsAtWallMs) - now),
      };
    }
    modules[String(moduleID)] = entry;
  }
  return { modules };
}

function status() {
  const rt = shared();
  return {
    loaded: [...loadedMap()].map(([moduleID, record]) => ({ moduleID, ...record })),
    builds: [...rt.builds.values()].map(({ seen, ...rest }) => rest),
    orphans: rt.orphans.length,
    totals: { ...rt.totals },
    lastError: rt.lastError,
  };
}

module.exports = {
  LOADED_FLAG, setDir, save, tick, handleLoad, handleUnload, activate, markStopRequested, assemblerActivation,
  refusal, view, status, loadedMap, returnFlagOf, setDesign, clearDesign, _shared: shared,
};
