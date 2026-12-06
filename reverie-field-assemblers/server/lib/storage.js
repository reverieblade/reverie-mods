"use strict";

// Where the field modules take their inputs from and put their outputs, through Reverie's Holds
// and Bays (service "holds" 1.1) when it is installed, and through the game's own holds when not.
//
//   bill(ship, characterID, bill)        what the ship has of a bill of materials:
//                                        { complete, missing: [{ typeID, quantity }], freed: { flag: m3 } }
//   take(ship, characterID, bill, session)  all or nothing: { success, receipts, missing }. Receipts
//                                        are plain data ({ typeID, shipID, taken: [{ flag, quantity }] }),
//                                        saved with a build and handed to giveBack later
//   giveBack(receipts, characterID, session)  { left: [{ typeID, quantity }] }
//   fits(ship, characterID, typeID, quantity, freed)  { fits, name }: whether the output fits in its
//                                        first bay, counting the room the materials leave
//   grant(ship, characterID, entries, session, options)  { placed, left }
//   holdName(flag)
//
// The rule, the same with Holds and without (the user, 2026-12-05):
//
//   Materials  come from the bays made for them first (with Holds, in its priority order), then
//              the cargo hold, and the fuel bay last of all, because its fuel is what the ship's
//              own modules burn. Never the drone or fighter bay, flag 152 (a loaded blueprint) or
//              a data bay.
//   Products   go to the bay made for them while it has room (ammunition to the ammo hold, ice
//              products to the fuel bay, minerals to the mineral hold, and so on), then the cargo
//              hold. Drones go to the drone bay first, which the Drone Field Assembler enlarges.
//
// Without Holds the special holds are the ones the game knows (fuel, mining, gas, mineral,
// salvage, ice, asteroid and the rest), taken in flag order.

const game = require("./game");

const { toInt } = game;
const EPSILON = 1e-6;
const CARGO_FLAG = 5;
const FUEL_BAY_FLAG = 133;
const MINING_FLAGS = Object.freeze([134, 135, 181, 182]);
const DRONE_BAY_FLAG = 87;
const DRONE_CATEGORY = 18;
const NEVER_FLAGS = new Set([DRONE_BAY_FLAG, 158, 152, 199]);
const HOLD_NAMES = Object.freeze({
  5: "cargo hold", 87: "drone bay", 133: "fuel bay", 134: "mining hold", 135: "gas hold", 136: "mineral hold", 137: "salvage hold",
  181: "ice hold", 182: "asteroid hold", 143: "ammo hold", 149: "planetary commodities hold", 164: "expedition hold",
});

const holds = () => game.use("holds", "1.1");
function holdName(flag) {
  const service = holds();
  if (service) {
    try { const name = service.bayName(flag); if (name) return String(name).toLowerCase(); } catch (_) { /* own names */ }
  }
  return HOLD_NAMES[toInt(flag)] || "hold";
}

// ---------------------------------------------------------------------------- the game's own holds

function registry() {
  try { return game.need("services/inventory/specialShipHoldRegistry"); } catch (_) { return null; }
}
function sourceFlags() {
  const flags = new Set([FUEL_BAY_FLAG, ...MINING_FLAGS, 136, 137]);
  const r = registry();
  for (const flag of (r && r.SPECIAL_SHIP_HOLD_FLAGS) || []) flags.add(toInt(flag));
  for (const flag of NEVER_FLAGS) flags.delete(flag);
  flags.delete(CARGO_FLAG);
  flags.delete(FUEL_BAY_FLAG);
  return [...flags].sort((a, b) => a - b).concat([CARGO_FLAG, FUEL_BAY_FLAG]);
}

const isDrone = (typeID) => toInt(game.typeOf(typeID) && game.typeOf(typeID).categoryID) === DRONE_CATEGORY;

function shipItemOf(ship) {
  return ship && typeof ship === "object" ? ship : game.findItem(ship);
}
function snapshotOf(shipItem, characterID) {
  try {
    return game.need("_secondary/fitting/fittingRuntime").getShipFittingSnapshot(
      toInt(characterID) || toInt(shipItem.ownerID), toInt(shipItem.itemID), { shipItem, reason: "reverie-field-assemblers" },
    ) || null;
  } catch (_) {
    return null;
  }
}
function ownCapacity(shipItem, characterID, flag) {
  const snapshot = snapshotOf(shipItem, characterID);
  const resourceState = snapshot && snapshot.resourceState;
  if (!resourceState) return 0;
  try {
    if (flag === CARGO_FLAG) return Math.max(0, Number(resourceState.cargoCapacity) || 0);
    if (flag === DRONE_BAY_FLAG) return Math.max(0, Number(resourceState.droneCapacity) || 0);
    if (flag === FUEL_BAY_FLAG) return Math.max(0, Number(game.need("services/inventory/fuelBayInventory").getFuelBayCapacity(resourceState)) || 0);
    if (MINING_FLAGS.includes(flag)) return Math.max(0, Number(game.need("services/mining/miningInventory").getShipHoldCapacityByFlag(resourceState, flag)) || 0);
    const r = registry();
    return r ? Math.max(0, Number(r.getSpecialShipHoldCapacity(resourceState, toInt(shipItem.typeID), flag)) || 0) : 0;
  } catch (_) {
    return 0;
  }
}
function contents(shipItem, characterID) {
  try {
    return game.itemStore().listCharacterItems(toInt(characterID) || toInt(shipItem.ownerID), { locationID: toInt(shipItem.itemID) }) || [];
  } catch (_) {
    return [];
  }
}
function ownUsed(shipItem, characterID, flag) {
  return contents(shipItem, characterID)
    .filter((item) => toInt(item.flagID) === flag)
    .reduce((sum, item) => sum + game.unitVolume(item.typeID) * game.quantityOf(item), 0);
}
function ownAccepts(flag, typeID) {
  if (flag === CARGO_FLAG) return true;
  const type = game.typeOf(typeID);
  if (!type) return false;
  try {
    if (flag === FUEL_BAY_FLAG) return game.need("services/inventory/fuelBayInventory").isFuelBayCompatibleItem(type) === true;
    if (MINING_FLAGS.includes(flag)) return game.need("services/mining/miningInventory").isItemTypeAllowedInHoldFlag(type, flag) === true;
    const r = registry();
    return Boolean(r && r.isSpecialShipHoldItemAllowed(type, flag) === true);
  } catch (_) {
    return false;
  }
}
// The flags an output goes to, in order, with their room.
function ownRoute(shipItem, characterID, typeID) {
  const out = [];
  if (isDrone(typeID)) {
    const capacity = ownCapacity(shipItem, characterID, DRONE_BAY_FLAG);
    if (capacity > EPSILON) out.push({ flag: DRONE_BAY_FLAG, free: Math.max(0, capacity - ownUsed(shipItem, characterID, DRONE_BAY_FLAG)) });
  }
  for (const flag of sourceFlags()) {
    if (flag === CARGO_FLAG || !ownAccepts(flag, typeID)) continue;
    const capacity = ownCapacity(shipItem, characterID, flag);
    if (capacity > EPSILON) out.push({ flag, free: Math.max(0, capacity - ownUsed(shipItem, characterID, flag)) });
  }
  out.push({ flag: CARGO_FLAG, free: Math.max(0, ownCapacity(shipItem, characterID, CARGO_FLAG) - ownUsed(shipItem, characterID, CARGO_FLAG)) });
  return out;
}

function ownHoldings(shipItem, characterID) {
  const counts = new Map(); // typeID -> Map(flag -> quantity)
  const allowed = new Set(sourceFlags());
  for (const item of contents(shipItem, characterID)) {
    if (toInt(item.singleton) > 0) continue;
    const flag = toInt(item.flagID);
    if (!allowed.has(flag)) continue;
    const quantity = game.quantityOf(item);
    if (quantity <= 0) continue;
    const typeID = toInt(item.typeID);
    if (!counts.has(typeID)) counts.set(typeID, new Map());
    const byFlag = counts.get(typeID);
    byFlag.set(flag, (byFlag.get(flag) || 0) + quantity);
  }
  return counts;
}
// The special holds in flag order, then cargo, then the fuel bay.
const takeRank = (flag) => (flag === FUEL_BAY_FLAG ? 2 : flag === CARGO_FLAG ? 1 : 0);
const ownOrder = (byFlag) => [...(byFlag || new Map())].sort(([a], [b]) => takeRank(a) - takeRank(b) || a - b);

// With Holds: every bay but the never-bays, highest priority first, then cargo, then the fuel bay.
// Holds keeps only the bays that take or hold each material, in this order.
function holdsInputOrder(service) {
  let list = [];
  try { list = service.bays() || []; } catch (_) { list = []; }
  const ranked = list
    .filter((bay) => bay && toInt(bay.flag) > 0 && !NEVER_FLAGS.has(toInt(bay.flag)) && takeRank(toInt(bay.flag)) === 0)
    .sort((a, b) => (Number(b.priority) || 0) - (Number(a.priority) || 0) || toInt(a.flag) - toInt(b.flag))
    .map((bay) => toInt(bay.flag));
  return [...new Set(ranked), CARGO_FLAG, FUEL_BAY_FLAG];
}
// Holds' route leaves the drone bay out unless asked for it.
const HOLDS_OUTPUT = Object.freeze({ flags: [DRONE_BAY_FLAG] });

function ownBill(shipItem, characterID, bill) {
  const held = ownHoldings(shipItem, characterID);
  const missing = [];
  const plan = [];
  const freed = {};
  for (const line of bill) {
    let need = toInt(line.quantity);
    for (const [flag, quantity] of ownOrder(held.get(toInt(line.typeID)))) {
      if (need <= 0) break;
      const n = Math.min(need, quantity);
      plan.push({ flag, typeID: toInt(line.typeID), quantity: n });
      freed[flag] = (freed[flag] || 0) + n * game.unitVolume(line.typeID);
      need -= n;
    }
    if (need > 0) missing.push({ typeID: toInt(line.typeID), quantity: need });
  }
  return { complete: missing.length === 0, missing, plan: missing.length ? [] : plan, freed: missing.length ? {} : freed };
}

function ownGive(characterID, shipID, flag, typeID, quantity, session) {
  const store = game.itemStore();
  const itemType = game.typeOf(typeID) || toInt(typeID);
  for (const target of [...new Set([toInt(flag) || CARGO_FLAG, CARGO_FLAG])]) {
    const result = store.grantItemsToCharacterLocation(characterID, shipID, target, [{ itemType, quantity }]);
    if (result && result.success) {
      game.sync(session, game.changesOf(result));
      return true;
    }
  }
  return false;
}

// ---------------------------------------------------------------------------- the calls

const mergeBill = (bill) => {
  const merged = new Map();
  for (const line of bill || []) {
    const typeID = toInt(line && line.typeID);
    const quantity = Math.max(0, toInt(line && line.quantity));
    if (typeID > 0 && quantity > 0) merged.set(typeID, (merged.get(typeID) || 0) + quantity);
  }
  return [...merged].map(([typeID, quantity]) => ({ typeID, quantity }));
};

function bill(ship, characterID, lines) {
  const list = mergeBill(lines);
  const shipItem = shipItemOf(ship);
  if (!shipItem) return { complete: false, missing: list, freed: {} };
  const service = holds();
  if (service) {
    const check = service.materials(shipItem, list, { characterID, from: holdsInputOrder(service) });
    return { complete: Boolean(check.complete), missing: check.missing || [], freed: check.freed || {} };
  }
  const check = ownBill(shipItem, characterID, list);
  return { complete: check.complete, missing: check.missing, freed: check.freed };
}

function take(ship, characterID, lines, session) {
  const list = mergeBill(lines);
  const shipItem = shipItemOf(ship);
  if (!shipItem) return { success: false, receipts: [], missing: list };
  const service = holds();
  if (service) {
    const result = service.takeMaterials(shipItem, list, { characterID, session, from: holdsInputOrder(service) });
    return { success: Boolean(result.success), receipts: result.receipts || [], missing: result.missing || [] };
  }
  const check = ownBill(shipItem, characterID, list);
  if (!check.complete) return { success: false, receipts: [], missing: check.missing };
  const store = game.itemStore();
  const shipID = toInt(shipItem.itemID);
  const receipts = new Map();
  for (const step of check.plan) {
    const result = store.takeItemTypeFromCharacterLocation(characterID, shipID, step.flag, step.typeID, step.quantity);
    if (!result || !result.success) {
      giveBack([...receipts.values()], characterID, session);
      return { success: false, receipts: [], missing: [{ typeID: step.typeID, quantity: step.quantity }] };
    }
    game.sync(session, game.changesOf(result));
    if (!receipts.has(step.typeID)) receipts.set(step.typeID, { typeID: step.typeID, shipID, characterID, own: true, taken: [] });
    receipts.get(step.typeID).taken.push({ flag: step.flag, quantity: step.quantity });
  }
  return { success: true, receipts: [...receipts.values()], missing: [] };
}

function giveBack(receipts, characterID, session) {
  const list = (Array.isArray(receipts) ? receipts : [receipts]).filter((r) => r && Array.isArray(r.taken));
  const service = holds();
  const left = [];
  const theirs = list.filter((r) => r.own !== true);
  if (theirs.length && service) {
    const result = service.giveBackMaterials(theirs, { characterID, session });
    left.push(...(result.left || []));
  } else if (theirs.length) {
    // Holds was removed since: its receipts still say which flag each part came from.
    for (const r of theirs) r.own = true;
  }
  for (const receipt of list.filter((r) => r.own === true)) {
    const shipID = toInt(receipt.shipID);
    for (const part of receipt.taken) {
      const quantity = Math.max(0, toInt(part.quantity));
      if (quantity <= 0) continue;
      if (!ownGive(toInt(receipt.characterID) || toInt(receipt.ownerID) || characterID, shipID, toInt(part.flag || part.flagID), receipt.typeID, quantity, session)) {
        left.push({ typeID: toInt(receipt.typeID), quantity });
      }
    }
  }
  return { left };
}

// The bays inputs may be taken from, Holds' own bays included when it is installed, in the order
// they are taken from: cargo after the special holds and the fuel bay last.
function inputFlags() {
  const service = holds();
  return service ? holdsInputOrder(service) : sourceFlags();
}

// What the ship carries in its input bays: [{ typeID, flag, quantity }], one row per stack.
function inputs(ship, characterID) {
  const shipItem = shipItemOf(ship);
  if (!shipItem) return [];
  const allowed = new Set(inputFlags());
  return contents(shipItem, characterID)
    .filter((item) => toInt(item.singleton) <= 0 && allowed.has(toInt(item.flagID)) && game.quantityOf(item) > 0)
    .map((item) => ({ typeID: toInt(item.typeID), flag: toInt(item.flagID), quantity: game.quantityOf(item) }));
}

// options.volume checks that many m3 instead of quantity x the type's volume (a mix of outputs
// that all take the same route).
function fits(ship, characterID, typeID, quantity, freed = {}, options = {}) {
  const shipItem = shipItemOf(ship);
  const volume = Number.isFinite(Number(options.volume)) ? Math.max(0, Number(options.volume)) : game.unitVolume(typeID) * Math.max(0, toInt(quantity));
  if (!shipItem) return { fits: false, name: "cargo hold" };
  const service = holds();
  const steps = service ? service.route(shipItem, typeID, { characterID, ...HOLDS_OUTPUT }) : ownRoute(shipItem, characterID, typeID);
  let total = 0;
  for (const step of steps || []) total += Math.max(0, Number(step.free) || 0) + (Number(freed[step.flag]) || 0);
  const first = (steps || [])[0];
  return { fits: volume <= total + EPSILON, name: holdName(first ? first.flag : CARGO_FLAG) };
}

// Places entries ([{ typeID, quantity }]) in the ship. What does not fit comes back in `left`.
function grant(ship, characterID, entries, session) {
  const shipItem = shipItemOf(ship);
  const list = mergeBill(entries);
  if (!shipItem) return { placed: [], left: list };
  const service = holds();
  if (service) {
    const result = service.grant(shipItem, list, { characterID, session, ...HOLDS_OUTPUT });
    return { placed: result.placed || [], left: result.left || [] };
  }
  const placed = [];
  const left = [];
  const shipID = toInt(shipItem.itemID);
  for (const entry of list) {
    let remaining = entry.quantity;
    const each = game.unitVolume(entry.typeID);
    for (const step of ownRoute(shipItem, characterID, entry.typeID)) {
      if (remaining <= 0) break;
      const n = each > 0 ? Math.min(remaining, Math.floor((step.free + EPSILON) / each)) : remaining;
      if (n <= 0) continue;
      if (ownGive(characterID, shipID, step.flag, entry.typeID, n, session)) {
        placed.push({ flag: step.flag, typeID: entry.typeID, quantity: n });
        remaining -= n;
      }
    }
    if (remaining > 0) left.push({ typeID: entry.typeID, quantity: remaining });
  }
  return { placed, left };
}

module.exports = { bill, take, giveBack, fits, grant, holdName, sourceFlags, inputFlags, inputs, CARGO_FLAG };
