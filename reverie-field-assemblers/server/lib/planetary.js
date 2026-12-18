"use strict";

// The planetary deployables (doc/REVERIE_FIELD_ASSEMBLERS.md "Planetary deployables"): the Mobile
// Planetary Refinery, the Mobile Planetary Factory and the Mobile High-Tech Assembly Plant. Each is
// a Mobile Depot type, as the Mobile Field Refinery is, so the game's depot runtime launches,
// activates, reinforces and scoops it. This file runs them as a colony runs its factories:
//
//   schematic  the owner picks one of CCP's planetary schematics for the structure's kind in its
//              window (defs/schematics.json), and no blueprint is needed
//   cycle      while the cargo bay holds a whole cycle's inputs and the fuel for it, and has room for
//              the output, the cycle's clock runs. When it reaches the schematic's cycle time (times
//              planetaryCycleMultiplier) the inputs and the fuel are taken and the output is put in
//              the bay, as a colony factory turns 3,000 units of a raw resource into 20 of a basic
//              commodity every thirty minutes. Nothing is taken before a cycle ends, so nothing is
//              ever held inside a structure where its owner cannot reach it
//   waiting    a cycle that cannot finish (no inputs, no fuel, a full bay) keeps the time it has run
//              and goes on when the cause is put right. A new schematic starts the clock again
//   fuel       fuelPerHour isotopes (defs/catalog.js, times planetaryFuelMultiplier) for each hour of
//              work, taken at the end of each cycle with the fraction carried, and with Reverie's
//              Ship Fuel its fuels by their energy, all as the Mobile Field Refinery burns them
//   mining     they work only while Reverie's Mining is installed (its mining-traces service)
//
// The record of each one (schematic, the cycle's clock, fuel owed) is written to
// _local/reverie-field-assemblers/planetary.json after every tick that changed it, and it is held on
// globalThis so a reloaded copy of this file shares it.

const fs = require("fs");
const path = require("path");

const settings = require("./settings");
const catalog = require("../../defs/catalog");
const SCHEMATICS = require("../../defs/schematics.json");

const toInt = (value, fallback = 0) => {
  const n = Math.trunc(Number(value));
  return Number.isFinite(n) ? n : fallback;
};
const fmt = (n) => Math.round(n).toLocaleString("en-US");

const CARGO_FLAG = 5;
const MAX_CYCLES_A_TICK = 500;
const KINDS = new Map(catalog.DEPLOYABLES.filter((row) => row.key === "planetary").map((row) => [row.typeID, row]));
const TYPE_IDS = new Set(KINDS.keys());
const SCHEMATIC_BY_ID = new Map(SCHEMATICS.map((row) => [row.schematicID, row]));

const SHARED = Symbol.for("reverie.fieldAssemblers.planetary");
const shared = globalThis[SHARED] || (globalThis[SHARED] = {
  dir: null,
  records: null,
  known: new Set(),
  lastScanMs: 0,
  dirty: false,
  recent: [],
  totals: { cycles: 0, unitsIn: 0, unitsOut: 0, isotopesBurned: 0 },
});

// The refinery's helpers, looked up at each use so a reload of either file reaches the other.
const r = () => require("./refinery").shared;
const itemStore = () => r().itemStore();

// ---- Reverie's Mining ------------------------------------------------------------------

function miningPresent() {
  try {
    const host = require("./refinery")._shared.host;
    return Boolean(host && typeof host.use === "function" && host.use("mining-traces", "2"));
  } catch (_) {
    return false;
  }
}

// ---- Schematics ------------------------------------------------------------------------

function kindOf(typeID) {
  return KINDS.get(toInt(typeID)) || null;
}

function schematicsFor(facility) {
  return SCHEMATICS.filter((row) => row.facility === facility);
}

function cycleSecondsOf(schematic) {
  const multiplier = Math.max(0.01, settings.number("planetaryCycleMultiplier", 1));
  return Math.max(1, schematic.cycleTime * multiplier);
}

function fuelPerHourOf(kind) {
  return Math.max(0, Number(kind.fuelPerHour) || 0) * Math.max(0, settings.number("planetaryFuelMultiplier", 1));
}

// ---- The record on disk ------------------------------------------------------------------

function file() {
  return shared.dir ? path.join(shared.dir, "planetary.json") : null;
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
    shared.records[key] = { lastMs: now, schematicID: 0, progressSeconds: 0, fuelOwed: 0, status: "starting", since: now };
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
    r().warn(`planetary deployable search failed: ${error && error.message}`);
    return;
  }
  for (const item of found) shared.known.add(toInt(item.itemID));
}

// ---- Working -----------------------------------------------------------------------------

// What the owner hears when a working structure stops.
const STOP_MESSAGES = Object.freeze({
  input: "has used up the materials for its schematic and stopped",
  fuel: "has run out of isotopes and stopped",
  fuelShipFuel: "has run out of fuel and stopped",
  full: "has stopped because its cargo bay is full",
});

function setStatus(record, status, kind, ownerID, itemID, now) {
  if (record.status === status) return;
  const was = record.status;
  record.status = status;
  record.since = now;
  shared.dirty = true;
  if (STOP_MESSAGES[status] && was === "working") {
    const message = status === "fuel" && r().shipFuel() ? STOP_MESSAGES.fuelShipFuel : STOP_MESSAGES[status];
    r().tell(r().sessionOf(ownerID), `Your ${kind.name} ${message}.`);
    note({ itemID, ownerID, stopped: status });
  }
}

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

// How many whole cycles the bay's inputs make.
function cyclesInBay(schematic, held) {
  return Math.min(...schematic.inputs.map((input) => Math.floor(((held.get(input.typeID) || {}).quantity || 0) / input.quantity)));
}

// Why one cycle could not finish now ("input", "fuel" or "full"), or "".
function blockedFor(schematic, kind, contents, record, capacity) {
  const held = heldByType(contents);
  if (cyclesInBay(schematic, held) < 1) return "input";
  const perCycle = fuelPerHourOf(kind) * cycleSecondsOf(schematic) / 3600;
  if (perCycle > 0) {
    const fuel = r().fuelHeld(r().fuelStacksOf(contents)) - (Number(record.fuelOwed) || 0);
    if (fuel + 1e-9 < perCycle) return "fuel";
  }
  if (capacity > 0) {
    const volume = r().unitVolume;
    const used = contents.reduce((sum, stack) => sum + r().quantityOf(stack) * volume(stack.typeID), 0);
    const growth = schematic.output.quantity * volume(schematic.output.typeID)
      - schematic.inputs.reduce((sum, input) => sum + input.quantity * volume(input.typeID), 0);
    if (growth > 0 && capacity - used + 1e-9 < growth) return "full";
  }
  return "";
}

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

// One cycle's end: the inputs and the fuel out, the output in. -> the changes, or null.
function finishCycle(itemID, ownerID, schematic, kind, record, contents) {
  const held = heldByType(contents);
  const changes = [];
  for (const input of schematic.inputs) {
    const took = takeUnits((held.get(input.typeID) || {}).stacks || [], input.quantity);
    if (!took) return changes.length ? changes : null;
    changes.push(...took);
  }
  const need = fuelPerHourOf(kind) * cycleSecondsOf(schematic) / 3600 + (Number(record.fuelOwed) || 0);
  let burnedNow = 0;
  if (need > 1e-9) {
    const burned = r().burnFuel(r().fuelStacksOf(contents), need);
    if (burned) {
      changes.push(...burned.changes);
      burnedNow = need - burned.owed;
      record.fuelOwed = Math.abs(burned.owed) < 1e-9 ? 0 : Number(burned.owed.toFixed(6));
    } else {
      record.fuelOwed = Number(need.toFixed(6));
    }
  }
  const granted = itemStore().grantItemsToOwnerLocation(ownerID, itemID, CARGO_FLAG,
    [{ itemType: r().typeOf(schematic.output.typeID) || schematic.output.typeID, quantity: schematic.output.quantity }]);
  if (granted && granted.success) changes.push(...r().changesOf(granted));
  else r().warn(`planetary deployable ${itemID} could not store its output: ${granted && granted.errorMsg}`);
  record.cycles = toInt(record.cycles) + 1;
  shared.totals.cycles += 1;
  shared.totals.unitsIn += schematic.inputs.reduce((sum, input) => sum + input.quantity, 0);
  shared.totals.unitsOut += schematic.output.quantity;
  shared.totals.isotopesBurned = Number(((Number(shared.totals.isotopesBurned) || 0) + burnedNow).toFixed(6));
  note({ itemID, ownerID, schematic: schematic.name, made: `${fmt(schematic.output.quantity)} ${r().typeName(schematic.output.typeID)}`, fuel: Number(burnedNow.toFixed(4)) });
  return changes;
}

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
  if (!miningPresent()) return setStatus(record, "unavailable", kind, ownerID, itemID, now), [];
  if (!depotState || !depotState.active) return setStatus(record, "activating", kind, ownerID, itemID, now), [];
  if (depotState.reinforced) return setStatus(record, "reinforced", kind, ownerID, itemID, now), [];
  if (record.paused === true) return setStatus(record, "stopped", kind, ownerID, itemID, now), [];
  const schematic = SCHEMATIC_BY_ID.get(toInt(record.schematicID));
  if (!schematic || schematic.facility !== kind.facility) return setStatus(record, "idle", kind, ownerID, itemID, now), [];

  const capacity = Math.max(0, Number(item.capacity) || Number((r().typeOf(item.typeID) || {}).capacity) || 0);
  const cycleSeconds = cycleSecondsOf(schematic);
  let contents = itemStore().listContainerItems(null, itemID, null) || [];
  const blocked = blockedFor(schematic, kind, contents, record, capacity);
  if (blocked) return setStatus(record, blocked, kind, ownerID, itemID, now), [];

  record.progressSeconds = Math.max(0, Number(record.progressSeconds) || 0) + elapsedSeconds;
  const changes = [];
  let stoppedFor = "";
  for (let n = 0; record.progressSeconds + 1e-6 >= cycleSeconds && n < MAX_CYCLES_A_TICK; n += 1) {
    stoppedFor = blockedFor(schematic, kind, contents, record, capacity);
    if (stoppedFor) break;
    const done = finishCycle(itemID, ownerID, schematic, kind, record, contents);
    if (!done) { stoppedFor = "input"; break; }
    changes.push(...done);
    record.progressSeconds = Math.max(0, record.progressSeconds - cycleSeconds);
    contents = itemStore().listContainerItems(null, itemID, null) || [];
  }
  // A cycle that ended but could not be paid for waits at its end, so the clock never banks more
  // than one cycle.
  if (record.progressSeconds > cycleSeconds) record.progressSeconds = cycleSeconds;
  const after = stoppedFor || blockedFor(schematic, kind, contents, record, capacity);
  setStatus(record, after || "working", kind, ownerID, itemID, now);
  return changes.length ? [{ ownerID, changes }] : [];
}

// One pass over every planetary deployable. -> how many were looked at.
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
      r().warn(`planetary deployable ${itemID} tick failed: ${error && error.stack || error}`);
    }
  }
  for (const [ownerID, changes] of touched) r().syncChanges(r().sessionOf(ownerID), changes);
  save();
  return looked;
}

function status() {
  return { known: [...shared.known], structures: shared.records, totals: shared.totals, recent: shared.recent.slice(0, 10), mining: miningPresent() };
}

// ---- The window --------------------------------------------------------------------------

class Refusal extends Error {}

const STATUS_TEXT = Object.freeze({
  starting: "Starting",
  activating: "Coming online",
  reinforced: "Reinforced",
  stopped: "Stopped",
  idle: "No schematic chosen",
  working: "Working",
  input: "Waiting for materials",
  fuel: "Out of isotopes",
  full: "Cargo bay full",
  unavailable: "Offline",
});

function owned(itemID, characterID) {
  const item = itemStore().findItemById(toInt(itemID));
  const kind = item ? kindOf(item.typeID) : null;
  if (!item || !kind) throw new Refusal("That is not a planetary refinery, factory or assembly plant.");
  if (toInt(item.flagID) !== 0) throw new Refusal(`The ${kind.name} works only while it is anchored in space.`);
  const depotState = r().depots().getMobileDepotStateFromItem(item);
  const ownerID = toInt((depotState && depotState.ownerID) || item.ownerID);
  if (ownerID !== toInt(characterID)) throw new Refusal(`Only the pilot who launched this ${kind.name} can see what it is doing.`);
  return { item, kind, depotState, ownerID };
}

const entryOf = (typeID, quantity, held) => ({
  typeID, name: r().typeName(typeID), quantity, ...(held === undefined ? {} : { held }),
});

function schematicView(schematic, held) {
  return {
    schematicID: schematic.schematicID,
    name: r().typeName(schematic.output.typeID),
    tier: schematic.tier,
    cycleSeconds: Math.round(cycleSecondsOf(schematic)),
    output: entryOf(schematic.output.typeID, schematic.output.quantity, held ? ((held.get(schematic.output.typeID) || {}).quantity || 0) : undefined),
    inputs: schematic.inputs.map((input) => entryOf(input.typeID, input.quantity, held ? ((held.get(input.typeID) || {}).quantity || 0) : undefined)),
  };
}

function view(itemID, characterID, now = Date.now()) {
  const { item, kind, depotState } = owned(itemID, characterID);
  shared.known.add(toInt(item.itemID));
  const record = shared.records[String(item.itemID)] || { status: "starting", schematicID: 0, progressSeconds: 0, fuelOwed: 0 };
  const capacity = Math.max(0, Number(item.capacity) || Number((r().typeOf(item.typeID) || {}).capacity) || 0);
  const contents = itemStore().listContainerItems(null, item.itemID, null) || [];
  const held = heldByType(contents);
  const schematic = SCHEMATIC_BY_ID.get(toInt(record.schematicID));
  const chosen = schematic && schematic.facility === kind.facility ? schematic : null;
  const values = r().fuelValues();

  const inputTypes = new Set(chosen ? chosen.inputs.map((input) => input.typeID) : []);
  const fuel = [];
  const other = [];
  let used = 0;
  for (const entry of r().contentsByType(contents)) {
    const volume = entry.quantity * r().unitVolume(entry.typeID);
    used += volume;
    if (inputTypes.has(entry.typeID)) continue;
    const row = { typeID: entry.typeID, name: r().typeName(entry.typeID), quantity: entry.quantity, volume };
    if (values.has(entry.typeID) && entry.stacks.every((stack) => toInt(stack.singleton) <= 0)) fuel.push({ ...row, isotopesEach: values.get(entry.typeID) });
    else other.push(row);
  }
  fuel.sort((a, b) => a.isotopesEach - b.isotopesEach);
  const isotopes = Math.max(0, fuel.reduce((sum, row) => sum + row.quantity * row.isotopesEach, 0) - (Number(record.fuelOwed) || 0));
  const perHour = fuelPerHourOf(kind);
  const burnsShipFuel = Boolean(r().shipFuel());
  const cycleSeconds = chosen ? cycleSecondsOf(chosen) : 0;
  const progressSeconds = chosen ? Math.min(cycleSeconds, Math.max(0, Number(record.progressSeconds) || 0)) : 0;
  const cycles = chosen ? cyclesInBay(chosen, held) : 0;
  const mining = miningPresent();
  const status = !mining ? "unavailable"
    : record.paused === true && record.status !== "activating" && record.status !== "reinforced" ? "stopped"
      : (record.status || "starting");
  const statusText = status === "fuel" && burnsShipFuel ? "Out of fuel" : (STATUS_TEXT[status] || status);
  return {
    itemID: toInt(item.itemID),
    typeID: toInt(item.typeID),
    name: item.itemName || kind.name,
    kindName: kind.name,
    facility: kind.facility,
    inputsWord: catalog.FACILITY_WORDS[kind.facility].inputs,
    outputsWord: catalog.FACILITY_WORDS[kind.facility].outputs,
    available: mining,
    message: mining ? "" : `The ${kind.name} works only on a server that runs Reverie's Mining.`,
    status,
    statusText,
    running: record.paused !== true,
    onlineInSeconds: depotState && !depotState.active && depotState.activateAtMs > now ? Math.ceil((depotState.activateAtMs - now) / 1000) : 0,
    reinforcedForSeconds: depotState && depotState.reinforced && depotState.reinforcedUntilMs > now ? Math.ceil((depotState.reinforcedUntilMs - now) / 1000) : 0,
    schematic: chosen ? schematicView(chosen, held) : null,
    schematics: schematicsFor(kind.facility).map((row) => schematicView(row, held)),
    cycleSeconds: Math.round(cycleSeconds),
    progressSeconds: Math.floor(progressSeconds),
    progress: cycleSeconds > 0 ? progressSeconds / cycleSeconds : 0,
    cyclesInBay: cycles,
    cyclesDone: toInt(record.cycles),
    fuel,
    fuelPerHour: perHour,
    burnsShipFuel,
    gjPerHour: burnsShipFuel ? perHour * r().isotopeGJ() : null,
    fuelSeconds: perHour > 0 ? Math.floor(isotopes / perHour * 3600) : null,
    // How long the bay's inputs last, counting the cycle under way.
    inputSeconds: chosen ? Math.max(0, Math.ceil(cycles * cycleSeconds - progressSeconds)) : 0,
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

// Picks the schematic. A new one starts the cycle's clock again; the same one changes nothing.
function setSchematic(itemID, characterID, schematicID) {
  const { item, kind } = owned(itemID, characterID);
  const schematic = SCHEMATIC_BY_ID.get(toInt(schematicID));
  if (!schematic || schematic.facility !== kind.facility) throw new Refusal(`The ${kind.name} cannot run that schematic.`);
  const now = Date.now();
  const record = recordFor(item.itemID, now);
  shared.known.add(toInt(item.itemID));
  if (toInt(record.schematicID) !== schematic.schematicID) {
    record.schematicID = schematic.schematicID;
    record.progressSeconds = 0;
    record.cycles = 0;
    if (record.status !== "activating" && record.status !== "reinforced" && record.paused !== true) record.status = "starting";
    record.since = now;
    record.lastMs = now;
    note({ itemID: toInt(item.itemID), schematic: schematic.name });
  }
  shared.dirty = true;
  save();
  return view(item.itemID, characterID, now);
}

module.exports = {
  setDir, tick, scan, status, save, view, setRunning, setSchematic, Refusal,
  kindOf, schematicsFor, cycleSecondsOf, fuelPerHourOf, miningPresent,
  TYPE_IDS, SCHEMATICS,
  _shared: shared,
};
