"use strict";

// The manufacturing deployables (doc/REVERIE_FIELD_ASSEMBLERS.md "Manufacturing deployables"): the
// Mobile Manufacturing Plant and the Mobile Shipyard. Each is a Mobile Depot type, as the Mobile
// Field Refinery is, so the game's depot runtime launches, activates, reinforces and scoops it, and
// each keeps the depot's thirty-day life. This file runs their work from blueprints kept in their
// cargo bays:
//
//   blueprint  the owner puts a blueprint in the structure's cargo bay and picks it in the window.
//              It stays in the bay, and a copy loses a run for each item made and is gone at none.
//              Its material efficiency sets the materials and its time efficiency the time, which
//              is the blueprint's manufacturing time x industryTimeMultiplier x (1 - TE/100) x the
//              server's industry speed, as for the field assemblers
//   plant      the plant builds anything that is not a ship, one whole run at a time. While the bay
//              holds a run's materials and the fuel for it, and has room for the product, the run's
//              clock goes; at its end the materials and the fuel are taken and the product is put
//              in the bay. Nothing is taken before a run ends. It repeats while materials last
//   shipyard   the yard builds ships (not capital ships, defs/catalog.js SHIPYARD_REFUSED_GROUPS),
//              and the ship is built in parts. The build moves on while the yard has fuel, but
//              never further than the scarcest material in the bay allows, and as it moves on it
//              takes each material in step with the build. A yard that runs short waits part built
//              and goes on when more is delivered. The finished ship is launched into space beside
//              the yard, and every client in the system draws the hull beside the yard while it is
//              built (hulls() below, client/scripts/deployables.py)
//   fuel       fuelPerHour isotopes (defs/catalog.js, times industryFuelMultiplier) for each hour of
//              work, with Reverie's Ship Fuel its fuels by their energy, burned as the Mobile Field
//              Refinery burns them
//
// What a yard has taken for a ship under way goes back to its bay when the owner picks another
// blueprint or scoops the yard (server/index.js patchShipyardScoop), so nothing is lost while the
// owner looks after it. A yard left to decay at the end of its thirty days loses its bay and the
// part-built ship with it.
//
// The record of each one (blueprint, the run's clock or the ship's progress, what the ship has
// taken, fuel owed) is written to _local/reverie-field-assemblers/manufacturing.json after every
// tick that changed it, and it is held on globalThis so a reloaded copy of this file shares it.

const fs = require("fs");
const path = require("path");

const settings = require("./settings");
const catalog = require("../../defs/catalog");

const toInt = (value, fallback = 0) => {
  const n = Math.trunc(Number(value));
  return Number.isFinite(n) ? n : fallback;
};
const fmt = (n) => Math.round(Number(n) || 0).toLocaleString("en-US");

const CARGO_FLAG = 5;
const BLUEPRINT_CATEGORY_ID = 9;
const MAX_RUNS_A_TICK = 500;
const MAX_HULLS_A_CALL = 50;
const HULL_GAP_METERS = 150;
const EPSILON = 1e-9;
const KINDS = new Map(catalog.DEPLOYABLES.filter((row) => row.key === "industry").map((row) => [row.typeID, row]));
const TYPE_IDS = new Set(KINDS.keys());
const REFUSED_GROUPS = new Set(catalog.SHIPYARD_REFUSED_GROUPS);

const SHARED = Symbol.for("reverie.fieldAssemblers.manufacturing");
const shared = globalThis[SHARED] || (globalThis[SHARED] = {
  dir: null,
  records: null,
  known: new Set(),
  lastScanMs: 0,
  dirty: false,
  recent: [],
  totals: { runs: 0, ships: 0, isotopesBurned: 0 },
});

// The refinery's helpers, looked up at each use so a reload of either file reaches the other.
const r = () => require("./refinery").shared;
const itemStore = () => r().itemStore();
const industry = () => r().game("services/industry/industryRuntimeState");
const staticData = () => r().game("services/industry/industryStaticData");

const kindOf = (typeID) => KINDS.get(toInt(typeID)) || null;
const isShipyard = (kind) => Boolean(kind) && kind.role === "shipyard";

function fuelPerHourOf(kind) {
  return Math.max(0, Number(kind.fuelPerHour) || 0) * Math.max(0, settings.number("industryFuelMultiplier", 1));
}

// ---- The record on disk ------------------------------------------------------------------

function file() {
  return shared.dir ? path.join(shared.dir, "manufacturing.json") : null;
}

function setDir(dir) {
  if (shared.dir === dir && shared.records) return;
  shared.dir = dir;
  shared.records = {};
  try {
    const parsed = JSON.parse(fs.readFileSync(file(), "utf8"));
    if (parsed && typeof parsed.structures === "object") shared.records = parsed.structures;
    if (parsed && parsed.totals) Object.assign(shared.totals, parsed.totals);
  } catch (_) {
    // no record yet
  }
  for (const id of Object.keys(shared.records)) shared.known.add(toInt(id));
}

function save() {
  if (!shared.dirty || !file()) return;
  const body = JSON.stringify({ savedAt: new Date().toISOString(), totals: shared.totals, structures: shared.records }, null, 1);
  try {
    require("../../../reverie-core/lib/atomicWrite").writeAtomic(file(), body);
    shared.dirty = false;
  } catch (error) {
    r().warn(`could not write ${file()}: ${error && error.message}`);
  }
}

function recordFor(itemID, now) {
  const key = String(itemID);
  if (!shared.records[key]) {
    shared.records[key] = { lastMs: now, blueprintItemID: 0, progressSeconds: 0, progress: 0, consumed: {}, fuelOwed: 0, status: "starting", since: now };
    shared.dirty = true;
  }
  return shared.records[key];
}

function forget(itemID) {
  shared.known.delete(toInt(itemID));
  if (shared.records[String(itemID)]) {
    delete shared.records[String(itemID)];
    shared.dirty = true;
  }
}

function note(entry) {
  shared.recent.unshift({ at: new Date().toISOString(), ...entry });
  if (shared.recent.length > 30) shared.recent.length = 30;
}

// ---- Finding them ----------------------------------------------------------------------

function isInSpace(item) {
  return Boolean(item) && TYPE_IDS.has(toInt(item.typeID)) && toInt(item.flagID) === 0;
}

function scan(now, force = false) {
  const every = Math.max(10, settings.number("scanEverySeconds", 120)) * 1000;
  if (!force && now - shared.lastScanMs < every) return;
  shared.lastScanMs = now;
  let found = [];
  try {
    found = itemStore().listItemsMatching((item) => isInSpace(item));
  } catch (error) {
    r().warn(`manufacturing deployable search failed: ${error && error.message}`);
    return;
  }
  for (const item of found) shared.known.add(toInt(item.itemID));
}

// ---- Blueprints --------------------------------------------------------------------------

function blueprintStateOf(item) {
  let state = null;
  try { state = industry().getBlueprintState(item.itemID, item); } catch (_) { state = null; }
  // A packaged original (singleton 0) has no row: ME 0, TE 0.
  return state || { materialEfficiency: 0, timeEfficiency: 0, original: true, runsRemaining: -1 };
}

function manufacturingOf(typeID) {
  let def = null;
  try { def = staticData().getBlueprintDefinitionByTypeID(toInt(typeID)) || null; } catch (_) { def = null; }
  const activity = def && def.activities && def.activities.manufacturing;
  return { def, activity: activity && Array.isArray(activity.products) && activity.products.length ? activity : null };
}

function buildSecondsOf(activity, state) {
  let factor = 1;
  try { factor = Number(r().game("services/industry/industryJobSpeed").resolveIndustryJobTimeFactor()) || 1; } catch (_) { factor = 1; }
  const multiplier = Math.max(0.01, settings.number("industryTimeMultiplier", catalog.ASSEMBLER.buildTimeMultiplier));
  return Math.max(1, Number(activity.time) * multiplier * (1 - toInt(state.timeEfficiency) / 100) * factor);
}

// Why this structure will not use the product, or "".
function productRefusal(kind, productTypeID) {
  const type = r().typeOf(productTypeID) || {};
  const ship = toInt(type.categoryID) === catalog.SHIP_CATEGORY_ID;
  if (isShipyard(kind)) {
    if (!ship) return `The ${kind.name} builds only ships, and the ${r().typeName(productTypeID)} is not one.`;
    if (REFUSED_GROUPS.has(toInt(type.groupID))) return `The ${kind.name} is too small to build the ${r().typeName(productTypeID)}.`;
    return "";
  }
  if (ship) return `Ships are built at a Mobile Shipyard, so the ${kind.name} cannot build the ${r().typeName(productTypeID)}.`;
  return "";
}

// Everything about one blueprint in the bay for this structure -> a job, or { why } when it
// cannot be used.
function jobOf(kind, blueprint) {
  if (!blueprint || toInt(blueprint.categoryID) !== BLUEPRINT_CATEGORY_ID) return { why: "That is not a blueprint." };
  const { def, activity } = manufacturingOf(blueprint.typeID);
  if (!activity) return { why: `The ${r().typeName(blueprint.typeID)} cannot be used for manufacturing.` };
  const product = activity.products[0];
  const productTypeID = toInt(product.typeID);
  const why = productRefusal(kind, productTypeID);
  if (why) return { why };
  const state = blueprintStateOf(blueprint);
  if (!state.original && toInt(state.runsRemaining) <= 0) return { why: `The ${r().typeName(blueprint.typeID)} has no runs remaining.` };
  let materials = [];
  try { materials = industry().buildManufacturingMaterials(def, 1, toInt(state.materialEfficiency)) || []; } catch (_) { materials = []; }
  materials = materials.map((m) => ({ typeID: toInt(m.typeID), quantity: toInt(m.quantity) })).filter((m) => m.typeID > 0 && m.quantity > 0);
  return {
    blueprint, state, productTypeID, quantity: Math.max(1, toInt(product.quantity, 1)), materials,
    buildSeconds: buildSecondsOf(activity, state),
  };
}

const inBay = (item, structureID) => Boolean(item) && toInt(item.locationID) === toInt(structureID) && toInt(item.flagID) === CARGO_FLAG;

// The chosen blueprint, if it is still in the bay -> a job, { why }, or null when none is chosen.
function chosenJob(kind, record, structureID) {
  const id = toInt(record.blueprintItemID);
  if (id <= 0) return null;
  let blueprint = null;
  try { blueprint = itemStore().findItemById(id); } catch (_) { blueprint = null; }
  if (!inBay(blueprint, structureID)) return { why: "missing" };
  return jobOf(kind, blueprint);
}

// The copy loses a run, and is gone at none. -> the changes, and true when it was used up.
function spendRun(job, ownerID) {
  if (job.state.original) return { changes: [], usedUp: false };
  const left = toInt(job.state.runsRemaining) - 1;
  if (left > 0) {
    industry().updateBlueprintState(job.blueprint.itemID, (s) => ({ ...s, runsRemaining: left }));
    job.state = { ...job.state, runsRemaining: left };
    return { changes: [], usedUp: false };
  }
  const removed = itemStore().removeInventoryItem(job.blueprint.itemID);
  try { industry().removeBlueprintState(job.blueprint.itemID); } catch (_) { /* no record */ }
  void ownerID;
  return { changes: r().changesOf(removed), usedUp: true };
}

// ---- The bay -------------------------------------------------------------------------------

// The bay summed by type -> Map typeID -> { quantity, stacks } (stackable items only).
function heldByType(contents) {
  const out = new Map();
  for (const stack of contents) {
    if (toInt(stack.singleton) > 0) continue;
    const quantity = r().quantityOf(stack);
    if (quantity <= 0) continue;
    const typeID = toInt(stack.typeID);
    if (!out.has(typeID)) out.set(typeID, { quantity: 0, stacks: [] });
    const entry = out.get(typeID);
    entry.quantity += quantity;
    entry.stacks.push(stack);
  }
  return out;
}
const heldOf = (held, typeID) => (held.get(toInt(typeID)) || {}).quantity || 0;

// Takes `quantity` units out of these stacks, the smallest first. -> the changes, or null.
function takeUnits(stacks, quantity) {
  const changes = [];
  let left = quantity;
  for (const stack of [...stacks].sort((a, b) => r().quantityOf(a) - r().quantityOf(b))) {
    if (left <= 0) break;
    const take = Math.min(left, r().quantityOf(stack));
    if (take <= 0) continue;
    const result = itemStore().consumeInventoryItemQuantity(stack.itemID, take);
    if (!(result && result.success)) return null;
    changes.push(...r().changesOf(result));
    left -= take;
  }
  return left <= 0 ? changes : null;
}

function fuelLeft(contents, record) {
  return r().fuelHeld(r().fuelStacksOf(contents)) - (Number(record.fuelOwed) || 0);
}

// Burns `hours` of work. -> { changes, burned }.
function burnFor(kind, record, contents, hours) {
  // Rounded as the record keeps it, so fractions carried from tick to tick add up to whole units.
  const need = Number((fuelPerHourOf(kind) * hours + (Number(record.fuelOwed) || 0)).toFixed(6));
  if (need <= EPSILON) return { changes: [], burned: 0 };
  const burned = r().burnFuel(r().fuelStacksOf(contents), need);
  if (!burned) {
    record.fuelOwed = Number(need.toFixed(6));
    return { changes: [], burned: 0 };
  }
  record.fuelOwed = Math.abs(burned.owed) < EPSILON ? 0 : Number(burned.owed.toFixed(6));
  return { changes: burned.changes, burned: need - burned.owed };
}

function addBurned(amount) {
  shared.totals.isotopesBurned = Number(((Number(shared.totals.isotopesBurned) || 0) + amount).toFixed(6));
}

// ---- Statuses ----------------------------------------------------------------------------

// What the owner hears when a working structure stops.
const STOP_MESSAGES = Object.freeze({
  input: "has used up its materials and stopped",
  inputShip: "has used up its materials and is waiting for more",
  fuel: "has run out of isotopes and stopped",
  fuelShipFuel: "has run out of fuel and stopped",
  full: "has stopped because its cargo bay is full",
  blueprint: "has stopped because its blueprint is no longer in its cargo bay",
  launch: "has finished a ship but could not launch it, and will try again",
});

function setStatus(record, status, kind, ownerID, itemID, now) {
  if (record.status === status) return;
  const was = record.status;
  record.status = status;
  record.since = now;
  shared.dirty = true;
  if (STOP_MESSAGES[status] && was === "working") {
    let key = status;
    if (status === "fuel" && r().shipFuel()) key = "fuelShipFuel";
    if (status === "input" && isShipyard(kind)) key = "inputShip";
    r().tell(r().sessionOf(ownerID), `Your ${kind.name} ${STOP_MESSAGES[key]}.`);
    note({ itemID, ownerID, stopped: status });
  }
}

// ---- The plant -----------------------------------------------------------------------------

// Why one run could not finish now ("input", "fuel" or "full"), or "".
function plantBlocked(job, kind, contents, record, capacity) {
  const held = heldByType(contents);
  if (job.materials.some((m) => heldOf(held, m.typeID) < m.quantity)) return "input";
  const perRun = fuelPerHourOf(kind) * job.buildSeconds / 3600;
  if (perRun > 0 && fuelLeft(contents, record) + EPSILON < perRun) return "fuel";
  if (capacity > 0) {
    const volume = r().unitVolume;
    const used = contents.reduce((sum, stack) => sum + r().quantityOf(stack) * volume(stack.typeID), 0);
    const growth = job.quantity * volume(job.productTypeID) - job.materials.reduce((sum, m) => sum + m.quantity * volume(m.typeID), 0);
    if (growth > 0 && capacity - used + EPSILON < growth) return "full";
  }
  return "";
}

const runsInBay = (job, held) => (job.materials.length
  ? Math.min(...job.materials.map((m) => Math.floor(heldOf(held, m.typeID) / m.quantity)))
  : 0);

// One run's end: the materials and the fuel out, the product in. -> the changes, or null.
function finishRun(itemID, ownerID, job, kind, record, contents) {
  const held = heldByType(contents);
  const changes = [];
  for (const m of job.materials) {
    const took = takeUnits((held.get(m.typeID) || {}).stacks || [], m.quantity);
    if (!took) return changes.length ? changes : null;
    changes.push(...took);
  }
  const fuel = burnFor(kind, record, contents, job.buildSeconds / 3600);
  changes.push(...fuel.changes);
  const granted = itemStore().grantItemsToOwnerLocation(ownerID, itemID, CARGO_FLAG,
    [{ itemType: r().typeOf(job.productTypeID) || job.productTypeID, quantity: job.quantity }]);
  if (granted && granted.success) changes.push(...r().changesOf(granted));
  else r().warn(`manufacturing plant ${itemID} could not store its product: ${granted && granted.errorMsg}`);
  record.runs = toInt(record.runs) + 1;
  shared.totals.runs += 1;
  addBurned(fuel.burned);
  note({ itemID, ownerID, made: `${fmt(job.quantity)} ${r().typeName(job.productTypeID)}`, fuel: Number(fuel.burned.toFixed(4)) });
  return changes;
}

function tickPlant(item, kind, record, job, ownerID, elapsedSeconds, now) {
  const itemID = toInt(item.itemID);
  const capacity = Math.max(0, Number(item.capacity) || Number((r().typeOf(item.typeID) || {}).capacity) || 0);
  let contents = itemStore().listContainerItems(null, itemID, null) || [];
  const blocked = plantBlocked(job, kind, contents, record, capacity);
  if (blocked) return setStatus(record, blocked, kind, ownerID, itemID, now), [];

  record.progressSeconds = Math.max(0, Number(record.progressSeconds) || 0) + elapsedSeconds;
  const changes = [];
  let stoppedFor = "";
  for (let n = 0; record.progressSeconds + 1e-6 >= job.buildSeconds && n < MAX_RUNS_A_TICK; n += 1) {
    stoppedFor = plantBlocked(job, kind, contents, record, capacity);
    if (stoppedFor) break;
    const done = finishRun(itemID, ownerID, job, kind, record, contents);
    if (!done) { stoppedFor = "input"; break; }
    changes.push(...done);
    record.progressSeconds = Math.max(0, record.progressSeconds - job.buildSeconds);
    const spent = spendRun(job, ownerID);
    changes.push(...spent.changes);
    if (spent.usedUp) {
      usedUp(record, kind, ownerID, job, now);
      return [{ ownerID, changes }];
    }
    contents = itemStore().listContainerItems(null, itemID, null) || [];
  }
  // A run that ended but could not be paid for waits at its end, so the clock never banks more
  // than one run.
  if (record.progressSeconds > job.buildSeconds) record.progressSeconds = job.buildSeconds;
  const after = stoppedFor || plantBlocked(job, kind, contents, record, capacity);
  setStatus(record, after || "working", kind, ownerID, itemID, now);
  return changes.length ? [{ ownerID, changes }] : [];
}

function usedUp(record, kind, ownerID, job, now) {
  record.blueprintItemID = 0;
  record.progressSeconds = 0;
  record.progress = 0;
  record.consumed = {};
  record.status = "idle";
  record.since = now;
  shared.dirty = true;
  r().tell(r().sessionOf(ownerID), `The ${r().typeName(job.blueprint.typeID)} in your ${kind.name} has used its last run.`);
}

// ---- The shipyard --------------------------------------------------------------------------

// How far the materials delivered and in the bay take the ship, from 0 to 1.
function materialReach(job, record, held) {
  let reach = 1;
  for (const m of job.materials) {
    const have = toInt((record.consumed || {})[m.typeID]) + heldOf(held, m.typeID);
    reach = Math.min(reach, have / m.quantity);
  }
  return Math.max(0, reach);
}

// Where the hull lies from the yard's centre, in metres, so the client draws it where the ship
// will be launched.
function hullOffset(kind, productTypeID) {
  const hull = Math.max(10, Number((r().typeOf(productTypeID) || {}).radius) || 50);
  return [Math.round(Math.max(50, Number(kind.radius) || 450) + hull + HULL_GAP_METERS), 0, 0];
}

// The finished ship goes into space beside the yard. -> "" or why it could not.
function launchShip(item, kind, ownerID, productTypeID) {
  const runtime = r().game("space/runtime");
  const systemID = toInt(item.locationID);
  let scene = null;
  try { scene = runtime.ensureScene(systemID); } catch (_) { scene = null; }
  if (!scene) return "no scene";
  const entity = typeof scene.getEntityByID === "function" ? scene.getEntityByID(toInt(item.itemID)) : null;
  const base = (entity && entity.position) || (item.spaceState && item.spaceState.position);
  if (!base) return "no position";
  const offset = hullOffset(kind, productTypeID);
  const position = { x: Number(base.x) + offset[0], y: Number(base.y) + offset[1], z: Number(base.z) + offset[2] };
  let scope = {};
  try { scope = entity ? r().game("space/destiny/identity/interactionScope").buildChildEntityScopeMetadata(entity) || {} : {}; } catch (_) { scope = {}; }
  const type = r().typeOf(productTypeID);
  if (!type) return "unknown ship type";
  const created = itemStore().createSpaceItemForCharacter(ownerID, systemID, type, {
    ...scope, position, velocity: { x: 0, y: 0, z: 0 }, direction: { x: 1, y: 0, z: 0 }, targetPoint: { ...position },
    mode: "STOP", speedFraction: 0, launcherID: toInt(item.itemID),
  });
  if (!created || !created.success || !created.data) return `create failed (${created && created.errorMsg})`;
  const shipID = toInt(created.data.itemID);
  let spawned = null;
  try {
    spawned = runtime.spawnDynamicInventoryEntity(scene.sceneDescriptor || systemID, shipID, {
      sceneDescriptor: scene.sceneDescriptor || undefined, broadcast: true, broadcastOptions: { freshAcquire: true },
    });
  } catch (error) {
    spawned = { success: false, errorMsg: error && error.message };
  }
  if (!spawned || !spawned.success) {
    try { itemStore().removeInventoryItem(shipID); } catch (_) { /* best effort */ }
    return `spawn failed (${spawned && spawned.errorMsg})`;
  }
  r().syncChanges(r().sessionOf(ownerID), created.changes || []);
  return "";
}

function tickShipyard(item, kind, record, job, ownerID, elapsedSeconds, now) {
  const itemID = toInt(item.itemID);
  const changes = [];
  let progress = Math.max(0, Math.min(1, Number(record.progress) || 0));
  if (progress < 1 - EPSILON) {
    const contents = itemStore().listContainerItems(null, itemID, null) || [];
    const held = heldByType(contents);
    const reach = materialReach(job, record, held);
    const perHour = fuelPerHourOf(kind);
    const fuelReach = perHour > 0 ? progress + Math.max(0, fuelLeft(contents, record)) / perHour * 3600 / job.buildSeconds : 1;
    const target = Math.min(1, progress + elapsedSeconds / job.buildSeconds, reach, fuelReach);
    if (target <= progress + EPSILON) {
      const why = reach <= progress + EPSILON ? "input" : "fuel";
      return setStatus(record, why, kind, ownerID, itemID, now), [];
    }
    // Each material is taken in step with the build, rounded up to whole units.
    record.consumed = record.consumed || {};
    for (const m of job.materials) {
      const want = Math.min(m.quantity, Math.ceil(m.quantity * target - EPSILON)) - toInt(record.consumed[m.typeID]);
      if (want <= 0) continue;
      const took = takeUnits((held.get(m.typeID) || {}).stacks || [], want);
      if (!took) {
        r().warn(`shipyard ${itemID} could not take ${want} of type ${m.typeID}`);
        setStatus(record, "input", kind, ownerID, itemID, now);
        return changes.length ? [{ ownerID, changes }] : [];
      }
      changes.push(...took);
      record.consumed[m.typeID] = toInt(record.consumed[m.typeID]) + want;
    }
    const fuel = burnFor(kind, record, itemStore().listContainerItems(null, itemID, null) || [], (target - progress) * job.buildSeconds / 3600);
    changes.push(...fuel.changes);
    addBurned(fuel.burned);
    progress = target >= 1 - 1e-6 ? 1 : target;
    record.progress = progress;
    record.productTypeID = job.productTypeID;
    shared.dirty = true;
    // A build that has reached the end of its materials or fuel says so now, not a tick later.
    if (progress < 1) {
      const stoppedFor = progress >= reach - 1e-6 ? "input" : progress >= fuelReach - 1e-6 ? "fuel" : "";
      if (stoppedFor) {
        setStatus(record, stoppedFor, kind, ownerID, itemID, now);
        return changes.length ? [{ ownerID, changes }] : [];
      }
    }
  }
  if (progress >= 1) {
    const failed = launchShip(item, kind, ownerID, job.productTypeID);
    if (failed) {
      r().warn(`shipyard ${itemID} could not launch its ${r().typeName(job.productTypeID)}: ${failed}`);
      setStatus(record, "launch", kind, ownerID, itemID, now);
      return changes.length ? [{ ownerID, changes }] : [];
    }
    record.progress = 0;
    record.consumed = {};
    record.runs = toInt(record.runs) + 1;
    shared.totals.ships += 1;
    shared.dirty = true;
    note({ itemID, ownerID, launched: r().typeName(job.productTypeID) });
    r().tell(r().sessionOf(ownerID), `Your ${kind.name} has finished the ${r().typeName(job.productTypeID)} and launched it into space beside the yard.`);
    const spent = spendRun(job, ownerID);
    changes.push(...spent.changes);
    if (spent.usedUp) {
      usedUp(record, kind, ownerID, job, now);
      return [{ ownerID, changes }];
    }
  }
  setStatus(record, "working", kind, ownerID, itemID, now);
  return changes.length ? [{ ownerID, changes }] : [];
}

// What a yard has taken for the ship under way goes back to its bay. -> the changes.
function returnConsumed(itemID, ownerID, record) {
  const entries = Object.entries(record.consumed || {})
    .map(([typeID, quantity]) => ({ typeID: toInt(typeID), quantity: toInt(quantity) }))
    .filter((entry) => entry.typeID > 0 && entry.quantity > 0);
  record.consumed = {};
  record.progress = 0;
  shared.dirty = true;
  if (!entries.length) return [];
  const granted = itemStore().grantItemsToOwnerLocation(ownerID, itemID, CARGO_FLAG,
    entries.map((entry) => ({ itemType: r().typeOf(entry.typeID) || entry.typeID, quantity: entry.quantity })));
  if (!(granted && granted.success)) {
    r().warn(`shipyard ${itemID} could not return its materials: ${granted && granted.errorMsg} ${JSON.stringify(entries)}`);
    return [];
  }
  note({ itemID, ownerID, returned: entries.length });
  return r().changesOf(granted);
}

// Before a yard is scooped, the ship under way goes back to materials in its bay, which the
// depot runtime then ejects in a container as it does any depot's contents. Only the owner's
// scoop does this, since the depot runtime refuses anyone else's.
function beforeScoop(itemID, characterID) {
  const record = shared.records && shared.records[String(toInt(itemID))];
  if (!record || !Object.keys(record.consumed || {}).length) return;
  let item = null;
  try { item = itemStore().findItemById(toInt(itemID)); } catch (_) { item = null; }
  if (!isInSpace(item) || !isShipyard(kindOf(item.typeID))) return;
  const depotState = r().depots().getMobileDepotStateFromItem(item);
  const ownerID = toInt((depotState && depotState.ownerID) || item.ownerID);
  if (ownerID !== toInt(characterID)) return;
  returnConsumed(toInt(itemID), ownerID, record);
  save();
}

// ---- The tick ------------------------------------------------------------------------------

function tickOne(itemID, now) {
  const item = itemStore().findItemById(itemID);
  if (!isInSpace(item)) {
    forget(itemID);
    return [];
  }
  const kind = kindOf(item.typeID);
  const record = recordFor(itemID, now);
  const depotState = r().depots().getMobileDepotStateFromItem(item);
  const ownerID = toInt((depotState && depotState.ownerID) || item.ownerID);
  const elapsedSeconds = Math.max(0, Math.min(Math.max(0, settings.number("maxCatchUpHours", 1)) * 3600, (now - toInt(record.lastMs, now)) / 1000));
  record.lastMs = now;
  shared.dirty = true;
  if (!depotState || !depotState.active) return setStatus(record, "activating", kind, ownerID, itemID, now), [];
  if (depotState.reinforced) return setStatus(record, "reinforced", kind, ownerID, itemID, now), [];
  if (record.paused === true) return setStatus(record, "stopped", kind, ownerID, itemID, now), [];
  const job = chosenJob(kind, record, itemID);
  if (!job) return setStatus(record, "idle", kind, ownerID, itemID, now), [];
  if (job.why) return setStatus(record, "blueprint", kind, ownerID, itemID, now), [];
  return isShipyard(kind)
    ? tickShipyard(item, kind, record, job, ownerID, elapsedSeconds, now)
    : tickPlant(item, kind, record, job, ownerID, elapsedSeconds, now);
}

// One pass over every manufacturing deployable. -> how many were looked at.
function tick(now = Date.now()) {
  if (settings.current().enabled === false) return 0;
  scan(now);
  const touched = new Map();
  let looked = 0;
  for (const itemID of [...shared.known]) {
    looked += 1;
    try {
      for (const { ownerID, changes } of tickOne(itemID, now)) {
        if (!touched.has(ownerID)) touched.set(ownerID, []);
        touched.get(ownerID).push(...changes);
      }
    } catch (error) {
      r().warn(`manufacturing deployable ${itemID} tick failed: ${error && error.stack || error}`);
    }
  }
  for (const [ownerID, changes] of touched) r().syncChanges(r().sessionOf(ownerID), changes);
  save();
  return looked;
}

function status() {
  return { known: [...shared.known], structures: shared.records, totals: shared.totals, recent: shared.recent.slice(0, 10) };
}

// ---- The hulls every client draws ----------------------------------------------------------

// The ships under way at these yards -> { [itemID]: { typeID, progress, offset } }. Any pilot may
// ask, since anyone in the system can see a yard and the hull beside it.
function hulls(itemIDs) {
  const out = {};
  const list = (Array.isArray(itemIDs) ? itemIDs : [itemIDs]).map((id) => toInt(id)).filter((id) => id > 0).slice(0, MAX_HULLS_A_CALL);
  for (const id of list) {
    const record = shared.records && shared.records[String(id)];
    if (!record || !(Number(record.progress) > 0) || toInt(record.productTypeID) <= 0) continue;
    let item = null;
    try { item = itemStore().findItemById(id); } catch (_) { item = null; }
    const kind = item && isInSpace(item) ? kindOf(item.typeID) : null;
    if (!isShipyard(kind)) continue;
    out[String(id)] = {
      typeID: toInt(record.productTypeID),
      progress: Math.max(0, Math.min(1, Number(record.progress) || 0)),
      offset: hullOffset(kind, record.productTypeID),
    };
  }
  return { hulls: out };
}

// ---- The window --------------------------------------------------------------------------

class Refusal extends Error {}

const STATUS_TEXT = Object.freeze({
  starting: "Starting",
  activating: "Coming online",
  reinforced: "Reinforced",
  stopped: "Stopped",
  idle: "No blueprint chosen",
  working: "Working",
  input: "Waiting for materials",
  fuel: "Out of isotopes",
  full: "Cargo bay full",
  blueprint: "Blueprint missing",
  launch: "Waiting to launch",
});

function owned(itemID, characterID) {
  const item = itemStore().findItemById(toInt(itemID));
  const kind = item ? kindOf(item.typeID) : null;
  if (!item || !kind) throw new Refusal("That is not a manufacturing plant or shipyard.");
  if (toInt(item.flagID) !== 0) throw new Refusal(`The ${kind.name} works only while it is anchored in space.`);
  const depotState = r().depots().getMobileDepotStateFromItem(item);
  const ownerID = toInt((depotState && depotState.ownerID) || item.ownerID);
  if (ownerID !== toInt(characterID)) throw new Refusal(`Only the pilot who launched this ${kind.name} can see what it is doing.`);
  return { item, kind, depotState, ownerID };
}

function blueprintView(kind, job, held, record, chosen) {
  const consumed = chosen && isShipyard(kind) ? (record.consumed || {}) : {};
  const materials = job.materials.map((m) => ({
    typeID: m.typeID,
    name: r().typeName(m.typeID),
    quantity: m.quantity,
    held: heldOf(held, m.typeID),
    delivered: toInt(consumed[m.typeID]),
  }));
  const reach = isShipyard(kind) ? materialReach(job, chosen ? record : { consumed: {} }, held) : 0;
  const runs = runsInBay(job, held);
  return {
    itemID: toInt(job.blueprint.itemID),
    typeID: toInt(job.blueprint.typeID),
    name: r().typeName(job.blueprint.typeID),
    productTypeID: job.productTypeID,
    productName: r().typeName(job.productTypeID),
    productQuantity: job.quantity,
    original: Boolean(job.state.original),
    runsRemaining: job.state.original ? -1 : toInt(job.state.runsRemaining),
    materialEfficiency: toInt(job.state.materialEfficiency),
    timeEfficiency: toInt(job.state.timeEfficiency),
    buildSeconds: Math.round(job.buildSeconds),
    materials,
    runsInBay: runs,
    // How far the bay's materials take a ship, from 0 to 1 (the yard only).
    reach: Number(Math.min(1, reach).toFixed(4)),
    ready: isShipyard(kind) ? reach > 0 : runs > 0,
  };
}

function view(itemID, characterID, now = Date.now()) {
  const { item, kind, depotState } = owned(itemID, characterID);
  const structureID = toInt(item.itemID);
  shared.known.add(structureID);
  const record = shared.records[String(structureID)] || { status: "starting", blueprintItemID: 0, progressSeconds: 0, progress: 0, consumed: {}, fuelOwed: 0 };
  const capacity = Math.max(0, Number(item.capacity) || Number((r().typeOf(item.typeID) || {}).capacity) || 0);
  const contents = itemStore().listContainerItems(null, structureID, null) || [];
  const held = heldByType(contents);
  const values = r().fuelValues();

  const blueprints = [];
  const refused = [];
  let chosen = null;
  for (const stack of contents) {
    if (toInt(stack.categoryID) !== BLUEPRINT_CATEGORY_ID || toInt(stack.flagID) !== CARGO_FLAG) continue;
    const job = jobOf(kind, stack);
    if (job.why) {
      refused.push({ itemID: toInt(stack.itemID), typeID: toInt(stack.typeID), name: r().typeName(stack.typeID), why: job.why });
      continue;
    }
    const isChosen = toInt(stack.itemID) === toInt(record.blueprintItemID);
    const entry = blueprintView(kind, job, held, record, isChosen);
    if (isChosen) chosen = { job, entry };
    blueprints.push(entry);
  }
  blueprints.sort((a, b) => Number(b.ready) - Number(a.ready) || (b.reach - a.reach) || a.productName.localeCompare(b.productName));

  const materialTypes = new Set(chosen ? chosen.job.materials.map((m) => m.typeID) : []);
  const fuel = [];
  const other = [];
  let used = 0;
  for (const entry of r().contentsByType(contents)) {
    const volume = entry.quantity * r().unitVolume(entry.typeID);
    used += volume;
    if (materialTypes.has(entry.typeID)) continue;
    if (entry.stacks.every((stack) => toInt(stack.categoryID) === BLUEPRINT_CATEGORY_ID)) continue;
    const row = { typeID: entry.typeID, name: r().typeName(entry.typeID), quantity: entry.quantity, volume };
    if (values.has(entry.typeID) && entry.stacks.every((stack) => toInt(stack.singleton) <= 0)) fuel.push({ ...row, isotopesEach: values.get(entry.typeID) });
    else other.push(row);
  }
  fuel.sort((a, b) => a.isotopesEach - b.isotopesEach);
  const isotopes = Math.max(0, fuel.reduce((sum, row) => sum + row.quantity * row.isotopesEach, 0) - (Number(record.fuelOwed) || 0));
  const perHour = fuelPerHourOf(kind);
  const burnsShipFuel = Boolean(r().shipFuel());
  const yard = isShipyard(kind);
  const buildSeconds = chosen ? chosen.job.buildSeconds : 0;
  const progress = !chosen ? 0
    : yard ? Math.max(0, Math.min(1, Number(record.progress) || 0))
      : Math.min(1, Math.max(0, Number(record.progressSeconds) || 0) / buildSeconds);
  let status = record.paused === true && record.status !== "activating" && record.status !== "reinforced" ? "stopped" : (record.status || "starting");
  if (record.blueprintItemID && !chosen && status !== "activating" && status !== "reinforced" && status !== "stopped") status = "blueprint";
  const statusText = status === "fuel" && burnsShipFuel ? "Out of fuel" : (STATUS_TEXT[status] || status);
  // How long the bay's materials last: whole runs for the plant, the reach of a ship for the yard.
  let inputSeconds = 0;
  if (chosen && yard) inputSeconds = Math.max(0, Math.ceil((Math.min(1, chosen.entry.reach) - progress) * buildSeconds));
  else if (chosen) inputSeconds = Math.max(0, Math.ceil(chosen.entry.runsInBay * buildSeconds - progress * buildSeconds));
  return {
    itemID: structureID,
    typeID: toInt(item.typeID),
    name: item.itemName || kind.name,
    kindName: kind.name,
    role: kind.role,
    status,
    statusText,
    running: record.paused !== true,
    onlineInSeconds: depotState && !depotState.active && depotState.activateAtMs > now ? Math.ceil((depotState.activateAtMs - now) / 1000) : 0,
    reinforcedForSeconds: depotState && depotState.reinforced && depotState.reinforcedUntilMs > now ? Math.ceil((depotState.reinforcedUntilMs - now) / 1000) : 0,
    blueprint: chosen ? chosen.entry : null,
    blueprintItemID: toInt(record.blueprintItemID),
    blueprints,
    refused,
    buildSeconds: Math.round(buildSeconds),
    progressSeconds: Math.floor(progress * buildSeconds),
    progress,
    delivered: yard && chosen ? Object.keys(record.consumed || {}).length > 0 : false,
    runsDone: toInt(record.runs),
    fuel,
    fuelPerHour: perHour,
    burnsShipFuel,
    gjPerHour: burnsShipFuel ? perHour * r().isotopeGJ() : null,
    fuelSeconds: perHour > 0 ? Math.floor(isotopes / perHour * 3600) : null,
    inputSeconds,
    other,
    capacity,
    used,
    tickSeconds: Math.max(1, settings.number("tickMs", 10000) / 1000),
  };
}

function setRunning(itemID, characterID, running) {
  const { item } = owned(itemID, characterID);
  const now = Date.now();
  const record = recordFor(item.itemID, now);
  shared.known.add(toInt(item.itemID));
  record.paused = !running;
  record.lastMs = now;
  if (running && record.status === "stopped") {
    record.status = "starting";
    record.since = now;
  } else if (!running && record.status !== "activating" && record.status !== "reinforced") {
    record.status = "stopped";
    record.since = now;
  }
  shared.dirty = true;
  save();
  return view(item.itemID, characterID, now);
}

// Picks the blueprint. A new one starts the run's clock again, and at a yard what the ship under
// way had taken goes back to the bay. The same one changes nothing.
function setBlueprint(itemID, characterID, blueprintItemID, session) {
  const { item, kind, ownerID } = owned(itemID, characterID);
  const structureID = toInt(item.itemID);
  let blueprint = null;
  try { blueprint = itemStore().findItemById(toInt(blueprintItemID)); } catch (_) { blueprint = null; }
  if (!inBay(blueprint, structureID)) throw new Refusal(`That blueprint is not in the ${kind.name}'s cargo bay.`);
  const job = jobOf(kind, blueprint);
  if (job.why) throw new Refusal(job.why);
  const now = Date.now();
  const record = recordFor(structureID, now);
  shared.known.add(structureID);
  if (toInt(record.blueprintItemID) !== toInt(blueprint.itemID)) {
    const changes = returnConsumed(structureID, ownerID, record);
    if (changes.length) r().syncChanges(session || r().sessionOf(ownerID), changes);
    record.blueprintItemID = toInt(blueprint.itemID);
    record.productTypeID = job.productTypeID;
    record.progressSeconds = 0;
    record.progress = 0;
    record.runs = 0;
    if (record.status !== "activating" && record.status !== "reinforced" && record.paused !== true) record.status = "starting";
    record.since = now;
    record.lastMs = now;
    note({ itemID: structureID, blueprint: r().typeName(blueprint.typeID) });
  }
  shared.dirty = true;
  save();
  return view(structureID, characterID, now);
}

module.exports = {
  setDir, tick, scan, status, save, view, setRunning, setBlueprint, hulls, beforeScoop, Refusal,
  kindOf, jobOf, productRefusal, fuelPerHourOf, hullOffset, materialReach,
  TYPE_IDS, STATUS_TEXT,
  _shared: shared,
};
