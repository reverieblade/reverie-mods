"use strict";

// The Mobile Field Refinery (doc/REVERIE_DEPLOYABLES.md, doc/REVERIE_FIELD_ASSEMBLERS.md). The refinery is a Mobile Depot type
// (defs/layer.js), so the game's depot runtime launches it, activates it after a minute,
// reinforces it and lets its owner scoop it. This file does the refining:
//
//   find      every scanEverySeconds the item store is searched for refineries in space (the
//             search reads every item, so it is not done every tick); the IDs found are kept
//   tick      every tickMs each known refinery that is active and not reinforced earns refining
//             time, m3PerHour of input volume an hour, capped at maxCatchUpHours of banked time
//   portions  input is taken from its cargo bay in whole reprocessing portions (one unit of ice
//             or an alloy, a hundred units of most ore), as a station takes it
//   fuel      it burns isotopesPerHour for every hour of refining it does, from any of the four
//             isotopes in the same bay, so the isotopes it recovers from ice can keep it going.
//             With Reverie's Ship Fuel it burns that mod's fuels too, each unit counted as the
//             isotopes its energy is worth, the least worth first. Fractions owed, and the credit
//             left when a large unit pays for more than a batch, are carried between batches
//   yield     efficiencyPercent as the station base, with the owner's reprocessing skills and
//             implants, as the game's own reprocessing computes it, and no tax
//   products  go back into the bay, in the cargo flag its window shows, and fractions of a unit
//             are carried to the next batch
//
// The record of each refinery (banked time, fuel owed, what it is doing) is written to
// _local/reverie-field-assemblers/refineries.json after every tick that changed it, and it is held
// on globalThis so a reloaded copy of this file shares it.

const fs = require("fs");
const path = require("path");

const settings = require("./settings");
const { DEPLOYABLES } = require("../../defs/catalog");

const toInt = (value, fallback = 0) => {
  const n = Math.trunc(Number(value));
  return Number.isFinite(n) ? n : fallback;
};
const fmt = (n) => Math.round(n).toLocaleString("en-US");

const ISOTOPE_TYPE_IDS = Object.freeze([16274, 17887, 17888, 17889]);
const ISOTOPES = new Set(ISOTOPE_TYPE_IDS);
const ALLOY_GROUP_ID = 355;
// The flag a depot's own inventory window lists (SpaceComponentInventory, locationFlag 5).
const CARGO_FLAG = 5;
const REFINERY_TYPE_IDS = new Set(DEPLOYABLES.filter((d) => d.key === "refinery").map((d) => d.typeID));
const REFINERY_NAME = (DEPLOYABLES.find((d) => d.key === "refinery") || {}).name || "Mobile Field Refinery";

const SHARED = Symbol.for("reverie.fieldAssemblers.refinery");
const shared = globalThis[SHARED] || (globalThis[SHARED] = {
  dir: null,
  host: null,
  records: null,
  known: new Set(),
  lastScanMs: 0,
  dirty: false,
  recent: [],
  totals: { batches: 0, unitsIn: 0, unitsOut: 0, isotopesBurned: 0 },
});

// ---- Host ----------------------------------------------------------------------------

function bind(host) {
  shared.host = host;
}
function game(target) {
  if (!shared.host) throw new Error("the refinery is not bound to the server yet");
  return shared.host.require(target);
}
function warn(message) {
  try { if (shared.host && shared.host.log) shared.host.log(message); } catch (_) { /* no log */ }
}
const itemStore = () => game("services/inventory/itemStore");
const depots = () => game("services/ship/mobileDepotRuntime");
const typeOf = (typeID) => {
  try { return game("services/inventory/itemTypeRegistry").resolveItemByTypeID(toInt(typeID)) || null; } catch (_) { return null; }
};
const typeName = (typeID) => (typeOf(typeID) || {}).name || `type ${typeID}`;
const unitVolume = (typeID) => Math.max(0, Number((typeOf(typeID) || {}).volume) || 0);
const quantityOf = (item) => Math.max(0, toInt(item && item.stacksize, 0), toInt(item && item.quantity, 0));

// ---- Fuel ----------------------------------------------------------------------------
//
// Fuel is counted in isotopes. Without Reverie's Ship Fuel the four isotopes are the only fuel and
// each is worth one. With it, every fuel its service names burns too (the user, 2026-12-07), a unit
// worth its energy over an isotope's, so Volatile Condensate Fuel (225 GJ) is worth 2.25 isotopes.

function shipFuel() {
  try {
    const service = shared.host && typeof shared.host.use === "function" ? shared.host.use("ship-fuel", "1") : null;
    return service && typeof service.fuels === "function" ? service : null;
  } catch (_) {
    return null;
  }
}

function shipFuelRows(service = shipFuel()) {
  if (!service) return [];
  try { return service.fuels() || []; } catch (_) { return []; }
}

// The energy of one isotope in Ship Fuel's reactor (100 GJ as it ships).
function isotopeGJ(rows = shipFuelRows()) {
  const isotope = rows.find((row) => ISOTOPES.has(toInt(row && row.typeID)));
  return Number(isotope && isotope.gj) || 100;
}

// typeID -> isotopes one unit is worth.
function fuelValues() {
  const values = new Map(ISOTOPE_TYPE_IDS.map((typeID) => [typeID, 1]));
  const rows = shipFuelRows();
  const unitGJ = isotopeGJ(rows);
  for (const row of rows) {
    const value = Number(row && row.gj) / unitGJ;
    if (toInt(row && row.typeID) > 0 && Number.isFinite(value) && value > 0) values.set(toInt(row.typeID), value);
  }
  return values;
}

// The fuel stacks in the bay, each with what one unit is worth, the least worth first.
function fuelStacksOf(contents, values = fuelValues()) {
  return contents
    .filter((stack) => values.has(toInt(stack.typeID)) && toInt(stack.singleton) <= 0 && quantityOf(stack) > 0)
    .map((stack) => ({ stack, value: values.get(toInt(stack.typeID)) }))
    .sort((a, b) => a.value - b.value || quantityOf(a.stack) - quantityOf(b.stack));
}
const fuelHeld = (fuel) => fuel.reduce((sum, row) => sum + quantityOf(row.stack) * row.value, 0);

// Pays `need` isotopes from these stacks, the least worth first, in whole units. Less than one
// isotope may be left owed. When more is owed, one more unit is burned and the rest of it is kept
// as credit. -> { changes, owed } (owed below 0 is credit), or null when nothing could be taken.
function burnFuel(fuel, need) {
  const changes = [];
  let owed = need;
  const left = new Map(fuel.map((row) => [row.stack.itemID, quantityOf(row.stack)]));
  const take = (row, units) => {
    const result = itemStore().consumeInventoryItemQuantity(row.stack.itemID, units);
    if (!(result && result.success)) return false;
    changes.push(...changesOf(result));
    left.set(row.stack.itemID, left.get(row.stack.itemID) - units);
    owed -= units * row.value;
    return true;
  };
  for (const row of fuel) {
    const units = Math.min(left.get(row.stack.itemID), Math.floor(owed / row.value + 1e-9));
    if (units > 0 && !take(row, units)) return changes.length ? { changes, owed } : null;
  }
  if (owed >= 1 - 1e-9) {
    const row = fuel.find((entry) => left.get(entry.stack.itemID) > 0);
    if (row) take(row, 1);
  }
  return { changes, owed };
}

// ---- The record on disk --------------------------------------------------------------

function file() {
  return shared.dir ? path.join(shared.dir, "refineries.json") : null;
}

function setDir(dir) {
  if (shared.dir === dir && shared.records) return;
  shared.dir = dir;
  shared.records = {};
  try {
    const parsed = JSON.parse(fs.readFileSync(file(), "utf8"));
    if (parsed && typeof parsed.refineries === "object") shared.records = parsed.refineries;
    if (parsed && parsed.totals) Object.assign(shared.totals, parsed.totals);
  } catch (_) {
    // no record yet
  }
  for (const id of Object.keys(shared.records)) shared.known.add(toInt(id));
}

function save() {
  if (!shared.dirty || !file()) return;
  const body = JSON.stringify({ savedAt: new Date().toISOString(), totals: shared.totals, refineries: shared.records }, null, 1);
  try {
    require("../../../reverie-core/lib/atomicWrite").writeAtomic(file(), body);
    shared.dirty = false;
  } catch (error) {
    warn(`could not write ${file()}: ${error && error.message}`);
  }
}

function recordFor(itemID, now) {
  const key = String(itemID);
  if (!shared.records[key]) {
    shared.records[key] = { lastMs: now, creditM3: 0, fuelOwed: 0, status: "starting", since: now };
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

// ---- The owner -----------------------------------------------------------------------

function sessionOf(characterID) {
  try { return game("services/chat/sessionRegistry").findSessionByCharacterID(toInt(characterID)) || null; } catch (_) { return null; }
}
function tell(session, text) {
  if (!session || typeof session.sendNotification !== "function" || session._playerBotActor === true) return;
  try {
    session.sendNotification("OnRemoteMessage", "clientID", ["CustomNotify", { type: "dict", entries: [["notify", text]] }]);
  } catch (_) { /* no client */ }
}
function syncChanges(session, changes) {
  if (!session || !changes.length) return;
  try { game("services/chat/commands/commandInventorySync").syncInventoryChangesToSession(session, changes); } catch (_) { /* best effort */ }
}
const changesOf = (result) => (result && result.data && Array.isArray(result.data.changes) ? result.data.changes : []);

// ---- What it refines -----------------------------------------------------------------

// The reprocessing profile of a type it will take, or null.
function refinableProfile(typeID) {
  if (fuelValues().has(toInt(typeID))) return null;
  let profile = null;
  let materials = [];
  try {
    const data = game("services/reprocessing/reprocessingStaticData");
    profile = data.getReprocessingProfile(toInt(typeID));
    materials = data.getTypeMaterials(toInt(typeID)) || [];
  } catch (_) {
    return null;
  }
  if (!profile || !materials.length) return null;
  const family = String(profile.reprocessingFamily || "");
  const groupID = toInt(profile.groupID || (typeOf(typeID) || {}).groupID);
  // Salvage is the alloys and the scrap the Field Reprocessor takes (lib/processing.js isScrap).
  let scrap = false;
  try { scrap = require("./processing").isScrap(typeID); } catch (_) { scrap = false; }
  const salvage = groupID === ALLOY_GROUP_ID || scrap;
  const allowed =
    (salvage && settings.flag("refineAlloys", true)) ||
    (family === "ice" && settings.flag("refineIce", true)) ||
    ((family === "ore" || family === "moon_ore") && settings.flag("refineOre", true));
  if (!allowed) return null;
  if (!salvage && profile.isRefinable !== true) return null;
  return {
    portionSize: Math.max(1, toInt(profile.portionSize, 1)),
    materials: materials
      .map((row) => ({ typeID: toInt(row.materialTypeID), quantity: Math.max(0, toInt(row.quantity)) }))
      .filter((row) => row.typeID > 0 && row.quantity > 0),
  };
}

// The owner's yield on this type: the refinery's base with the skill and implant multiplier a
// station would use for it.
function yieldFor(characterID, typeID) {
  const efficiency = Math.max(0, Math.min(100, settings.number("efficiencyPercent", 50))) / 100;
  try {
    const reprocessing = game("services/reprocessing/reprocessingRuntime");
    const skills = game("services/skills/skillState");
    let record = {};
    try { record = game("services/character/characterState").getCharacterRecord(toInt(characterID)) || {}; } catch (_) { record = {}; }
    const context = {
      characterID: toInt(characterID),
      dockedKind: "station",
      stationRecord: { reprocessingEfficiency: efficiency },
      skillMap: skills.getCachedCharacterSkillMap(toInt(characterID)),
      implants: Array.isArray(record.implants) ? record.implants : [],
    };
    const value = Number(reprocessing.getReprocessingYieldForType(context, toInt(typeID)));
    return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : efficiency;
  } catch (_) {
    return efficiency;
  }
}

// ---- Finding refineries --------------------------------------------------------------

function isRefineryInSpace(item) {
  return Boolean(item) && REFINERY_TYPE_IDS.has(toInt(item.typeID)) && toInt(item.flagID) === 0;
}

// The depot runtime refuses a launch with an error code of its own (services/ship/mobileDepotRuntime.js),
// and the client would show that code as it is. For a refinery the owner is told why in words.
// The distances are the runtime's own minimums.
const LAUNCH_REFUSALS = Object.freeze({
  MOBILE_DEPOT_TOO_CLOSE_TO_STATION_OR_STARGATE: (name) => `You cannot launch the ${name} within 50 km of a station or stargate.`,
  MOBILE_DEPOT_TOO_CLOSE_TO_DEPOT: (name) => `You cannot launch the ${name} within 6 km of a Mobile Depot.`,
  MOBILE_DEPOT_TOO_CLOSE_TO_CONTROL_TOWER: (name) => `You cannot launch the ${name} within 40 km of a control tower.`,
  MOBILE_DEPOT_DEPLOYMENT_BLOCKED: (name) => `Something nearby is keeping the ${name} from being launched here.`,
  MOBILE_DEPOT_DEPLOY_POSITION_UNAVAILABLE: (name) => `The ${name} could not be launched from where your ship is now.`,
  ITEM_NOT_IN_SHIP_CARGO: (name) => `The ${name} has to be in your ship's cargo hold before it can be launched.`,
});

// -> the sentence for a refused launch of a deployable, or "" when the item is not one or the code
// has no sentence here.
function launchRefusal(itemID, errorMsg) {
  const say = LAUNCH_REFUSALS[String(errorMsg || "")];
  if (!say) return "";
  let item = null;
  try { item = itemStore().findItemById(toInt(itemID)); } catch (_) { return ""; }
  // Every deployable of the mod, the planetary ones too, is told why by its own name.
  const deployable = item ? DEPLOYABLES.find((row) => row.typeID === toInt(item.typeID)) : null;
  if (!deployable) return "";
  return say(deployable.name);
}

function scan(now, force = false) {
  const every = Math.max(10, settings.number("scanEverySeconds", 120)) * 1000;
  if (!force && now - shared.lastScanMs < every) return;
  shared.lastScanMs = now;
  let found = [];
  try {
    found = itemStore().listItemsMatching((item) => isRefineryInSpace(item));
  } catch (error) {
    warn(`refinery search failed: ${error && error.message}`);
    return;
  }
  for (const item of found) shared.known.add(toInt(item.itemID));
}

// ---- Refining ------------------------------------------------------------------------

const STOP_MESSAGES = Object.freeze({
  fuel: "has run out of isotopes and stopped refining",
  fuelShipFuel: "has run out of fuel and stopped refining",
  full: "has stopped refining because its cargo bay is full",
  done: "has refined everything in its cargo bay",
});

function setStatus(record, status, ownerID, itemID, now) {
  if (record.status === status) return;
  const was = record.status;
  record.status = status;
  record.since = now;
  shared.dirty = true;
  // The owner hears when a working refinery stops, not every time an idle one is checked.
  if (STOP_MESSAGES[status] && was === "refining") {
    const message = status === "fuel" && shipFuel() ? STOP_MESSAGES.fuelShipFuel : STOP_MESSAGES[status];
    tell(sessionOf(ownerID), `Your ${REFINERY_NAME} ${message}.`);
    note({ itemID, ownerID, stopped: status });
  }
}

// Takes `quantity` units out of these stacks, the smallest first. -> the changes, or null.
function takeUnits(stacks, quantity) {
  const changes = [];
  let left = quantity;
  for (const stack of [...stacks].sort((a, b) => quantityOf(a) - quantityOf(b))) {
    if (left <= 0) break;
    const take = Math.min(left, quantityOf(stack));
    if (take <= 0) continue;
    const result = itemStore().consumeInventoryItemQuantity(stack.itemID, take);
    if (!(result && result.success)) return changes.length ? changes : null;
    changes.push(...changesOf(result));
    left -= take;
  }
  return left <= 0 ? changes : (changes.length ? changes : null);
}

// The volume of whole portions in these input entries, the part the refinery can take.
function inputVolumeOf(work) {
  return work.reduce((sum, entry) =>
    sum + Math.floor(entry.held / entry.profile.portionSize) * entry.profile.portionSize * unitVolume(entry.typeID), 0);
}

// Why no input could refine one portion now ("fuel" or "full"), or "" when one could.
function blockedFor(work, contents, record, ownerID, capacity, m3PerHour, isotopesPerHour) {
  const isotopesHeld = fuelHeld(fuelStacksOf(contents));
  const owed = Number(record.fuelOwed) || 0;
  const used = contents.reduce((sum, stack) => sum + quantityOf(stack) * unitVolume(stack.typeID), 0);
  let reason = "";
  for (const entry of work) {
    const portionVolume = entry.profile.portionSize * unitVolume(entry.typeID);
    const perPortion = portionVolume / m3PerHour * isotopesPerHour;
    if (perPortion > 0 && Math.ceil((isotopesHeld + 1 - owed) / perPortion - 1e-9) - 1 < 1) {
      reason = reason || "fuel";
      continue;
    }
    if (capacity > 0) {
      const share = yieldFor(ownerID, entry.typeID);
      const growth = entry.profile.materials.reduce((sum, row) => sum + row.quantity * share * unitVolume(row.typeID), 0) - portionVolume;
      if (growth > 0 && capacity - used < growth) {
        reason = "full";
        continue;
      }
    }
    return "";
  }
  return reason;
}

// The bay's stacks summed by type -> [{ typeID, quantity, stacks }] in the order the bay lists them,
// which is the order a tick refines them in.
function contentsByType(contents) {
  const byType = new Map();
  for (const stack of contents) {
    const typeID = toInt(stack.typeID);
    const quantity = toInt(stack.singleton) > 0 ? 1 : quantityOf(stack);
    if (quantity <= 0) continue;
    if (!byType.has(typeID)) byType.set(typeID, { typeID, quantity: 0, stacks: [] });
    const entry = byType.get(typeID);
    entry.quantity += quantity;
    entry.stacks.push(stack);
  }
  return [...byType.values()];
}

function tickOne(itemID, now) {
  const item = itemStore().findItemById(itemID);
  if (!isRefineryInSpace(item)) {
    forget(itemID);
    return [];
  }
  const record = recordFor(itemID, now);
  const depotState = depots().getMobileDepotStateFromItem(item);
  const ownerID = toInt((depotState && depotState.ownerID) || item.ownerID);
  const elapsedHours = Math.max(0, Math.min(Math.max(0, settings.number("maxCatchUpHours", 1)), (now - toInt(record.lastMs, now)) / 3_600_000));
  record.lastMs = now;
  shared.dirty = true;
  if (!depotState || !depotState.active) {
    record.creditM3 = 0;
    setStatus(record, "activating", ownerID, itemID, now);
    return [];
  }
  if (depotState.reinforced) {
    record.creditM3 = 0;
    setStatus(record, "reinforced", ownerID, itemID, now);
    return [];
  }
  // The owner stopped it from the refinery window; nothing is banked while it is stopped.
  if (record.paused === true) {
    record.creditM3 = 0;
    setStatus(record, "stopped", ownerID, itemID, now);
    return [];
  }

  const m3PerHour = Math.max(1, settings.number("m3PerHour", 40000));
  const isotopesPerHour = Math.max(0, settings.number("isotopesPerHour", 100));
  const capacity = Math.max(0, Number(item.capacity) || Number((typeOf(item.typeID) || {}).capacity) || 0);

  let contents = itemStore().listContainerItems(null, itemID, null) || [];
  const inputs = new Map();
  for (const stack of contents) {
    if (toInt(stack.singleton) > 0 || quantityOf(stack) <= 0) continue;
    const typeID = toInt(stack.typeID);
    if (!inputs.has(typeID)) {
      const profile = refinableProfile(typeID);
      inputs.set(typeID, profile ? { typeID, profile, stacks: [] } : null);
    }
    const entry = inputs.get(typeID);
    if (entry) entry.stacks.push(stack);
  }
  const work = [...inputs.values()].filter(Boolean)
    .map((entry) => ({ ...entry, held: entry.stacks.reduce((sum, stack) => sum + quantityOf(stack), 0) }))
    .filter((entry) => entry.held >= entry.profile.portionSize);
  if (!work.length) {
    record.creditM3 = 0;
    record.loadM3 = 0;
    setStatus(record, "done", ownerID, itemID, now);
    return [];
  }
  // The load: the most input the bay has held since it was last emptied, which the window's
  // progress bar measures against. Adding input mid-run makes the load larger.
  record.loadM3 = Math.max(Number(record.loadM3) || 0, inputVolumeOf(work));
  // Time is banked only when some input could run now. Otherwise a refinery with no isotopes or
  // no room would bank time for a portion, find it cannot pay, stop, and start banking again,
  // telling its owner it had stopped every time round.
  const blocked = blockedFor(work, contents, record, ownerID, capacity, m3PerHour, isotopesPerHour);
  if (blocked) {
    record.creditM3 = 0;
    setStatus(record, blocked, ownerID, itemID, now);
    return [];
  }
  const largestPortion = Math.max(...work.map((entry) => entry.profile.portionSize * unitVolume(entry.typeID)));
  const creditCap = Math.max(largestPortion, m3PerHour * Math.max(0, settings.number("maxCatchUpHours", 1)));
  record.creditM3 = Math.min(creditCap, Math.max(0, Number(record.creditM3) || 0) + elapsedHours * m3PerHour);

  const changes = [];
  let refined = false;
  let stoppedFor = "";
  for (const entry of work) {
    const { typeID, profile } = entry;
    const portionVolume = profile.portionSize * unitVolume(typeID);
    let portions = Math.floor(entry.held / profile.portionSize);
    if (portionVolume > 0) portions = Math.min(portions, Math.floor(record.creditM3 / portionVolume + 1e-9));
    if (portions <= 0) continue;

    // Fuel: whole units now, the least worth first, and what is owed or overpaid carried to the
    // next batch (burnFuel).
    const fuel = fuelStacksOf(contents);
    const isotopesHeld = fuelHeld(fuel);
    const owed = Number(record.fuelOwed) || 0;
    const perPortion = portionVolume / m3PerHour * isotopesPerHour;
    if (perPortion > 0) {
      const affordable = Math.ceil((isotopesHeld + 1 - owed) / perPortion - 1e-9) - 1;
      portions = Math.min(portions, Math.max(0, affordable));
    }
    if (portions <= 0) { stoppedFor = "fuel"; break; }

    // Room: the products must fit in the bay once the input and the fuel have left it.
    const share = yieldFor(ownerID, typeID);
    // Fractions of a unit are carried to the next batch, product by product, so many small batches
    // give what one large one would.
    const carry = record.productCarry && typeof record.productCarry === "object" ? record.productCarry : (record.productCarry = {});
    const productsOf = (n) => profile.materials.map((row) => {
      const exact = row.quantity * n * share + Math.max(0, Number(carry[row.typeID]) || 0);
      const quantity = Math.floor(exact + 1e-6);
      return { typeID: row.typeID, quantity, rest: Math.max(0, exact - quantity) };
    });
    if (capacity > 0) {
      const used = contents.reduce((sum, stack) => sum + quantityOf(stack) * unitVolume(stack.typeID), 0);
      const productVolumeEach = profile.materials.reduce((sum, row) => sum + row.quantity * share * unitVolume(row.typeID), 0);
      const growth = productVolumeEach - portionVolume;
      if (growth > 0) portions = Math.min(portions, Math.floor(Math.max(0, capacity - used) / growth + 1e-9));
      if (portions <= 0) { stoppedFor = "full"; continue; }
    }

    const fuelNeed = portions * perPortion + owed;
    const units = portions * profile.portionSize;
    const made = productsOf(portions);
    const products = made.filter((row) => row.quantity > 0);

    const tookInput = takeUnits(entry.stacks, units);
    if (!tookInput) continue;
    changes.push(...tookInput);
    for (const row of made) carry[row.typeID] = row.rest;
    let fuelNow = 0;
    let fuelLeftOwed = fuelNeed;
    if (fuelNeed > 1e-9) {
      const burned = burnFuel(fuel, fuelNeed);
      if (burned) {
        changes.push(...burned.changes);
        fuelNow = fuelNeed - burned.owed;
        fuelLeftOwed = burned.owed;
      }
    }
    // Products go into the cargo flag the refinery's window shows, whatever flag the input was in.
    const flagID = CARGO_FLAG;
    if (products.length) {
      const granted = itemStore().grantItemsToOwnerLocation(ownerID, itemID, flagID,
        products.map((row) => ({ itemType: typeOf(row.typeID) || row.typeID, quantity: row.quantity })));
      if (granted && granted.success) changes.push(...changesOf(granted));
      else warn(`refinery ${itemID} could not store its products: ${granted && granted.errorMsg}`);
    }
    record.creditM3 = Math.max(0, record.creditM3 - portions * portionVolume);
    record.fuelOwed = Math.abs(fuelLeftOwed) < 1e-9 ? 0 : Number(fuelLeftOwed.toFixed(6));
    refined = true;
    shared.totals.batches += 1;
    shared.totals.unitsIn += units;
    shared.totals.unitsOut += products.reduce((sum, row) => sum + row.quantity, 0);
    shared.totals.isotopesBurned = Number(((Number(shared.totals.isotopesBurned) || 0) + fuelNow).toFixed(6));
    note({ itemID, ownerID, input: `${fmt(units)} ${typeName(typeID)}`, share: Number(share.toFixed(4)), fuel: Number(fuelNow.toFixed(4)),
      products: products.map((row) => `${fmt(row.quantity)} ${typeName(row.typeID)}`) });
    contents = itemStore().listContainerItems(null, itemID, null) || [];
  }

  if (refined) setStatus(record, "refining", ownerID, itemID, now);
  else if (stoppedFor) {
    record.creditM3 = 0;
    setStatus(record, stoppedFor, ownerID, itemID, now);
  } else if (record.status !== "refining") {
    setStatus(record, "refining", ownerID, itemID, now);
  }
  return changes.length ? [{ ownerID, changes }] : [];
}

// One pass over every refinery. -> how many refineries were looked at.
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
      warn(`refinery ${itemID} tick failed: ${error && error.stack || error}`);
    }
  }
  for (const [ownerID, changes] of touched) syncChanges(sessionOf(ownerID), changes);
  save();
  return looked;
}

function status() {
  return {
    known: [...shared.known],
    refineries: shared.records,
    totals: shared.totals,
    recent: shared.recent.slice(0, 10),
    settings: settings.current(),
  };
}

// ---- The refinery window -------------------------------------------------------------

class Refusal extends Error {}

const STATUS_TEXT = Object.freeze({
  starting: "Starting",
  activating: "Coming online",
  reinforced: "Reinforced",
  stopped: "Stopped",
  refining: "Refining",
  done: "Nothing to refine",
  fuel: "Out of isotopes",
  full: "Cargo bay full",
});

// The refinery the window asks about, checked: a refinery in space that this pilot owns.
function ownedRefinery(itemID, characterID) {
  const item = itemStore().findItemById(toInt(itemID));
  if (!item || !REFINERY_TYPE_IDS.has(toInt(item.typeID))) throw new Refusal("That is not a refinery.");
  if (toInt(item.flagID) !== 0) throw new Refusal(`The ${REFINERY_NAME} refines only while it is anchored in space.`);
  const depotState = depots().getMobileDepotStateFromItem(item);
  const ownerID = toInt((depotState && depotState.ownerID) || item.ownerID);
  if (ownerID !== toInt(characterID)) throw new Refusal(`Only the pilot who launched this ${REFINERY_NAME} can see what it is doing.`);
  return { item, depotState, ownerID };
}

// Everything the refinery window shows, as plain data. Times are in seconds.
function view(itemID, characterID, now = Date.now()) {
  const { item, depotState, ownerID } = ownedRefinery(itemID, characterID);
  shared.known.add(toInt(item.itemID));
  const record = shared.records[String(item.itemID)] || { status: "starting", creditM3: 0, fuelOwed: 0 };
  const m3PerHour = Math.max(1, settings.number("m3PerHour", 40000));
  const isotopesPerHour = Math.max(0, settings.number("isotopesPerHour", 100));
  const capacity = Math.max(0, Number(item.capacity) || Number((typeOf(item.typeID) || {}).capacity) || 0);

  const inputs = [];
  const fuel = [];
  const outputs = [];
  const values = fuelValues();
  let used = 0;
  for (const entry of contentsByType(itemStore().listContainerItems(null, item.itemID, null) || [])) {
    const volume = entry.quantity * unitVolume(entry.typeID);
    used += volume;
    const row = { typeID: entry.typeID, name: typeName(entry.typeID), quantity: entry.quantity, volume };
    if (values.has(entry.typeID) && entry.stacks.every((stack) => toInt(stack.singleton) <= 0)) {
      fuel.push({ ...row, isotopesEach: values.get(entry.typeID) });
      continue;
    }
    const profile = entry.stacks.every((stack) => toInt(stack.singleton) <= 0) ? refinableProfile(entry.typeID) : null;
    if (!profile) { outputs.push(row); continue; }
    const portions = Math.floor(entry.quantity / profile.portionSize);
    const share = yieldFor(ownerID, entry.typeID);
    inputs.push({
      ...row,
      portionSize: profile.portionSize,
      refinable: portions > 0,
      refinableVolume: portions * profile.portionSize * unitVolume(entry.typeID),
      yield: share,
      products: profile.materials
        .map((material) => ({ typeID: material.typeID, name: typeName(material.typeID), quantity: Math.floor(material.quantity * portions * share + 1e-6) }))
        .filter((product) => product.quantity > 0),
    });
  }

  const inputM3 = inputs.reduce((sum, row) => sum + row.refinableVolume, 0);
  // The least worth burns first, so the window lists fuel in that order.
  fuel.sort((a, b) => a.isotopesEach - b.isotopesEach);
  const isotopes = Math.max(0, fuel.reduce((sum, row) => sum + row.quantity * row.isotopesEach, 0) - (Number(record.fuelOwed) || 0));
  const burnsShipFuel = Boolean(shipFuel());
  const inputSeconds = inputM3 / m3PerHour * 3600;
  const fuelSeconds = isotopesPerHour > 0 ? isotopes / isotopesPerHour * 3600 : null;
  const load = Math.max(Number(record.loadM3) || 0, inputM3);
  const current = inputs.find((row) => row.refinable) || null;
  const status = record.paused === true && record.status !== "activating" && record.status !== "reinforced" ? "stopped" : (record.status || "starting");
  return {
    itemID: toInt(item.itemID),
    typeID: toInt(item.typeID),
    name: item.itemName || REFINERY_NAME,
    status,
    statusText: status === "fuel" && burnsShipFuel ? "Out of fuel" : (STATUS_TEXT[status] || status),
    running: record.paused !== true,
    onlineInSeconds: depotState && !depotState.active && depotState.activateAtMs > now ? Math.ceil((depotState.activateAtMs - now) / 1000) : 0,
    reinforcedForSeconds: depotState && depotState.reinforced && depotState.reinforcedUntilMs > now ? Math.ceil((depotState.reinforcedUntilMs - now) / 1000) : 0,
    capacity,
    used,
    m3PerHour,
    isotopesPerHour,
    // With Reverie's Ship Fuel the window gives the burn rate in GJ, the measure its fuels share.
    burnsShipFuel,
    gjPerHour: burnsShipFuel ? isotopesPerHour * isotopeGJ() : null,
    progress: load > 0 ? Math.max(0, Math.min(1, 1 - inputM3 / load)) : 0,
    loadSeconds: Math.ceil(load / m3PerHour * 3600),
    inputSeconds: Math.ceil(inputSeconds),
    fuelSeconds: fuelSeconds === null ? null : Math.floor(fuelSeconds),
    secondsLeft: Math.ceil(fuelSeconds === null ? inputSeconds : Math.min(inputSeconds, fuelSeconds)),
    current: current ? { typeID: current.typeID, name: current.name, yield: current.yield } : null,
    inputs,
    fuel,
    outputs,
    tickSeconds: Math.max(1, settings.number("tickMs", 10000) / 1000),
  };
}

// Start or stop refining from the window. -> the new view.
function setRunning(itemID, characterID, running) {
  const { item } = ownedRefinery(itemID, characterID);
  const now = Date.now();
  const record = recordFor(item.itemID, now);
  shared.known.add(toInt(item.itemID));
  record.paused = !running;
  record.lastMs = now;
  record.creditM3 = 0;
  if (running && record.status === "stopped") {
    // "starting" rather than "refining", so the next tick's real status sends no stop notice.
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

module.exports = {
  bind, setDir, tick, scan, status, save,
  view, setRunning, Refusal, launchRefusal,
  refinableProfile, yieldFor, fuelValues,
  ISOTOPE_TYPE_IDS, REFINERY_TYPE_IDS,
  // The fuel, owner and item helpers the planetary deployables share (lib/planetary.js).
  shared: {
    fuelValues, fuelStacksOf, fuelHeld, burnFuel, shipFuel, isotopeGJ,
    sessionOf, tell, syncChanges, changesOf, contentsByType,
    typeOf, typeName, unitVolume, quantityOf,
    itemStore: () => itemStore(), depots: () => depots(), game: (target) => game(target), warn,
  },
  _shared: shared,
};
