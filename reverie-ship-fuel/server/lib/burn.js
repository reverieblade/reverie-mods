"use strict";

// The burn (ported from Scarlet's ship/shipFuelBurn.js, with graded fuels). A ship's reactor burns
// fuel from its fuel bay for every GJ it puts into the capacitor, and a small idle and thrust load
// besides. A full capacitor refills nothing, so it burns only the idle load.
//
//   reactor banks  the reactor loads one unit at a time and keeps what is left of it in a bank per
//                  grade. The grade with the largest recharge bonus, in a bank or in the bay, burns
//                  first, so fuel moved into the bay takes over at once and the reactor falls back
//                  to the banked grade when it runs out. Banks are kept per ship on disk.
//   bonus          the burning grade raises capacitor recharge through a Dogma modifier on the
//                  ship's recharge time (modifierEntries), so the client shows the same number
//   dry            with no fuel the ship is dry; with enforcement on, its recharge drops to a share
//                  of normal through the same modifier
//   fuel type      each settle records the fuel type that burns (chamber.fuelTypeID), which gives
//                  the ship's thrusters their colour in every client that sees it (flame.js)
//   who            pilots' ships in space. Native NPCs and add-on bots flying their own hulls burn
//                  nothing (bots have no fuel economy on a plain server); Wingmen crafts, which are
//                  players' hulls, do. Docked ships are in no scene and burn nothing.
//
// The game calls afterSettle from a patch on the scene's passive capacitor step (server/index.js).
// Capacitor boosters add charge outside that step, so the burn never counts their energy.

const fs = require("fs");
const path = require("path");
const catalog = require("../../defs/catalog");

const settings = () => require("./settings");
const SHARED = Symbol.for("reverie.shipFuel.burn");
const shared = globalThis[SHARED] || (globalThis[SHARED] = { chambers: null, dirty: false, savedAt: 0, dir: null });

let game = { require: null, log: () => {} };
function bind(next) { game = { ...game, ...next }; }
function setDir(dir) {
  if (shared.dir !== dir) { shared.dir = dir; shared.chambers = null; }
}
const need = (target) => game.require(target);

const toInt = (value, fallback = 0) => {
  const n = Math.trunc(Number(value));
  return Number.isFinite(n) ? n : fallback;
};
const round1 = (value) => Math.round(value * 10) / 10;

// ------------------------------------------------------------------ settings

function config() {
  const s = settings();
  const pct = (name, fallback) => Math.max(0, s.number(name, fallback)) / 100;
  return {
    enabled: s.flag("enabled", true),
    enforce: s.flag("enforce", true),
    dryShare: Math.min(1, Math.max(0.01, pct("dryRechargePercent", 10))),
    idleShare: pct("idleSharePercent", 3),
    thrustShare: pct("thrustSharePercent", 9),
    settleMs: Math.max(500, s.number("settleMs", 5000)),
    saveMs: Math.max(1000, s.number("saveMs", 30000)),
    fillFirstSeen: s.flag("fillFirstSeen", true),
    burnAddonBots: s.flag("burnAddonBots", false),
    bonus: {
      1: 0,
      2: pct("bonusT2", 5),
      3: pct("bonusT3", 12),
      4: pct("bonusT4", 10),
      5: pct("bonusT5", 26),
    },
  };
}

// typeID -> { typeID, grade, gj, volume, bonus } with the bonuses from the settings.
function fuels(cfg = config()) {
  const table = catalog.fuelTable();
  for (const fuel of table.values()) fuel.bonus = cfg.bonus[fuel.grade] || 0;
  return table;
}

// ------------------------------------------------------------------ state

function storeFile() {
  return path.join(shared.dir || path.join(__dirname, "..", "..", "state"), "reactors.json");
}

function chambers() {
  if (!shared.chambers) {
    shared.chambers = {};
    try {
      const file = storeFile();
      if (fs.existsSync(file)) shared.chambers = JSON.parse(fs.readFileSync(file, "utf8")).ships || {};
    } catch (error) {
      game.log(`could not read ${storeFile()}: ${error.message}`);
    }
  }
  return shared.chambers;
}

function chamberOf(shipID, create = true) {
  const all = chambers();
  const key = String(shipID);
  if (!all[key] && create) {
    all[key] = { banks: {}, grade: 0, dry: false, burnedGJ: 0, units: 0, updatedAt: 0 };
    shared.dirty = true;
  }
  return all[key] || null;
}

function save(now = Date.now(), force = false) {
  if (!shared.dirty || (!force && now - shared.savedAt < config().saveMs)) return false;
  try {
    const file = storeFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ savedAt: new Date(now).toISOString(), ships: chambers() }, null, 1));
    fs.renameSync(tmp, file);
    shared.dirty = false;
    shared.savedAt = now;
    return true;
  } catch (error) {
    game.log(`could not save ${storeFile()}: ${error.message}`);
    return false;
  }
}

// ------------------------------------------------------------------ who burns

function shipOwnerID(shipID) {
  try {
    const item = need("services/inventory/itemStore").findItemById(toInt(shipID));
    return toInt(item && item.ownerID);
  } catch (_) {
    return 0;
  }
}

function isPilotShip(entity, cfg) {
  if (!entity || entity.kind !== "ship" || entity.nativeNpc === true || !(toInt(entity.itemID) > 0)) return false;
  const pilotID = toInt(entity.characterID) || toInt(entity.pilotCharacterID);
  if (pilotID <= 0) return false;
  const session = entity.session;
  if (session && session._playerBotActor === true && !cfg.burnAddonBots) {
    // An add-on bot in its own hull burns nothing; one flying someone else's (a Wingmen craft) does.
    if (entity.__reverieFuelOwnerOf !== toInt(entity.itemID)) {
      entity.__reverieFuelOwnerOf = toInt(entity.itemID);
      entity.__reverieFuelBotHull = shipOwnerID(entity.itemID) === pilotID;
    }
    if (entity.__reverieFuelBotHull) return false;
  }
  return true;
}

function speedShare(entity) {
  const v = entity.velocity || {};
  const speed = Math.hypot(Number(v.x) || 0, Number(v.y) || 0, Number(v.z) || 0);
  const max = Number(entity.maxVelocity) || 0;
  return max > 0 ? Math.min(1, speed / max) : 0;
}

// ------------------------------------------------------------------ the bay

const unitsOf = (item) => (toInt(item && item.singleton) === 1 ? 1 : Math.max(0, toInt(item && (item.stacksize ?? item.quantity))));

// [{ item, fuel }] for every fuel stack in the bay, oldest stack first.
function bayFuel(shipID, table = fuels()) {
  let items = [];
  try { items = need("services/inventory/itemStore").listContainerItems(null, toInt(shipID), catalog.FUEL_BAY_FLAG) || []; } catch (_) { items = []; }
  return items
    .filter((item) => table.has(toInt(item.typeID)) && unitsOf(item) > 0)
    .map((item) => ({ item, fuel: table.get(toInt(item.typeID)) }))
    .sort((a, b) => toInt(a.item.itemID) - toInt(b.item.itemID));
}

// The grade that burns next: the largest bonus among the banks and the bay, then the higher grade.
function nextGrade(chamber, bay, cfg) {
  const have = new Set();
  for (const [grade, gj] of Object.entries(chamber.banks || {})) if (Number(gj) > 1e-9) have.add(Number(grade));
  for (const { fuel } of bay) have.add(fuel.grade);
  let best = 0;
  for (const grade of have) {
    if (!best || (cfg.bonus[grade] || 0) > (cfg.bonus[best] || 0) || ((cfg.bonus[grade] || 0) === (cfg.bonus[best] || 0) && grade > best)) best = grade;
  }
  return best;
}

function syncChanges(entity, changes) {
  if (!entity.session || entity.session._playerBotActor === true || !Array.isArray(changes) || !changes.length) return;
  try {
    const { syncInventoryItemForSession } = need("services/character/characterState");
    for (const change of changes) {
      if (change && change.item) syncInventoryItemForSession(entity.session, change.item, change.previousData || {});
    }
  } catch (error) {
    game.log(`bay sync failed for ship ${entity.itemID}: ${error.message}`);
  }
}

// One unit of the grade from the bay into its bank. -> true when loaded.
function loadUnit(entity, chamber, grade, bay) {
  const itemStore = need("services/inventory/itemStore");
  for (const { item, fuel } of bay) {
    if (fuel.grade !== grade) continue;
    const result = itemStore.consumeInventoryItemQuantity(toInt(item.itemID), 1);
    if (!result || result.success !== true) continue;
    syncChanges(entity, (result.data && result.data.changes) || []);
    chamber.banks[grade] = (Number(chamber.banks[grade]) || 0) + fuel.gj;
    chamber.units += 1;
    chamber.lastTypeID = toInt(item.typeID);
    chamber.types = chamber.types || {};
    chamber.types[grade] = toInt(item.typeID);
    return true;
  }
  return false;
}

// The fuel type the reactor burns at this grade: the type its bank was loaded from, or the oldest
// stack of the grade in the bay when the bank is empty. The flame's colour follows it (flame.js).
function burningType(chamber, bay, grade) {
  if (!grade) return 0;
  const banked = toInt(chamber.types && chamber.types[grade]);
  if (banked > 0 && Number(chamber.banks && chamber.banks[grade]) > 1e-9) return banked;
  const row = bay.find(({ fuel }) => fuel.grade === grade);
  return row ? toInt(row.item.typeID) : banked;
}

// ------------------------------------------------------------------ first sight

// A ship the burn has never seen starts with a full bay of its race's isotope (Scarlet's "new
// hulls start full"), when its bay is empty and the setting is on.
const RACE_ISOTOPE = new Map(catalog.ISOTOPES.map((iso) => [iso.raceID, iso]));
function fillFirstSeen(entity) {
  try {
    const shipID = toInt(entity.itemID);
    if (bayFuel(shipID).length) return 0;
    const registry = need("services/inventory/itemTypeRegistry");
    const fitting = need("services/fitting/liveFittingState");
    const type = registry.resolveItemByTypeID(toInt(entity.typeID)) || {};
    const capacity = Number(fitting.getTypeAttributeValue(toInt(entity.typeID), "specialFuelBayCapacity")) || 0;
    const isotope = RACE_ISOTOPE.get(toInt(type.raceID)) || catalog.ISOTOPES[shipID % catalog.ISOTOPES.length];
    const units = Math.floor(capacity / catalog.gradeOf(1).volume + 1e-6);
    if (units <= 0) return 0;
    const ownerID = shipOwnerID(shipID) || toInt(entity.characterID) || toInt(entity.pilotCharacterID);
    const itemType = registry.resolveItemByTypeID(isotope.typeID);
    const granted = need("services/inventory/itemStore").grantItemsToCharacterLocation(ownerID, shipID, catalog.FUEL_BAY_FLAG, [{ itemType, quantity: units }]);
    if (granted && granted.success) syncChanges(entity, (granted.data && granted.data.changes) || []);
    return granted && granted.success ? units : 0;
  } catch (error) {
    game.log(`could not fill ship ${entity && entity.itemID}: ${error.message}`);
    return 0;
  }
}

// ------------------------------------------------------------------ settling

function refresh(scene, entity) {
  if (!scene || typeof scene.refreshShipEntityDerivedState !== "function") return;
  try {
    scene.refreshShipEntityDerivedState(entity, { session: entity.session || null, broadcast: false, notifyTargeting: false, notifyGenericModuleAttributes: false });
  } catch (error) {
    game.log(`could not refresh ship ${entity.itemID}: ${error.message}`);
  }
}

// Burns what has built up on the entity since the last settle, and sets the grade burning next.
function settle(scene, entity, now, cfg = config()) {
  const pending = Math.max(0, Number(entity.__reverieFuelPending) || 0);
  entity.__reverieFuelPending = 0;
  entity.__reverieFuelSettledAt = now;
  const shipID = toInt(entity.itemID);
  let chamber = chamberOf(shipID, false);
  if (!chamber) {
    chamber = chamberOf(shipID);
    if (cfg.fillFirstSeen) chamber.filledUnits = fillFirstSeen(entity);
  }
  const table = fuels(cfg);
  let bay = bayFuel(shipID, table);
  let left = pending;
  let loads = 0;
  while (left > 1e-9 && loads < 200) {
    const grade = nextGrade(chamber, bay, cfg);
    if (!grade) break;
    if (!(Number(chamber.banks[grade]) > 1e-9)) {
      loads += 1;
      if (!loadUnit(entity, chamber, grade, bay)) {
        bay = bay.filter((row) => row.fuel.grade !== grade);
        continue;
      }
      bay = bayFuel(shipID, table);
    }
    const take = Math.min(left, Number(chamber.banks[grade]) || 0);
    chamber.banks[grade] = (Number(chamber.banks[grade]) || 0) - take;
    if (chamber.banks[grade] <= 1e-9) delete chamber.banks[grade];
    left -= take;
  }
  chamber.burnedGJ += pending - left;
  const grade = nextGrade(chamber, bay, cfg);
  const dry = left > 1e-9 || !grade;
  chamber.updatedAt = now;
  shared.dirty = true;
  const changed = entity.__reverieFuelGrade !== grade || entity.__reverieFuelDry !== dry;
  chamber.grade = grade;
  chamber.dry = dry;
  chamber.fuelTypeID = dry ? 0 : burningType(chamber, bay, grade);
  entity.__reverieFuelGrade = grade;
  entity.__reverieFuelDry = dry;
  if (changed) refresh(scene, entity);
  save(now);
  return { burnedGJ: pending - left, deficitGJ: left, grade, dry, changed };
}

// From the patch on the scene's passive capacitor step: `before` is the capacitor ratio the step
// started from.
function afterSettle(scene, entity, before) {
  if (!entity || entity.kind !== "ship") return;
  const cfg = config();
  if (!cfg.enabled || !isPilotShip(entity, cfg)) return;
  const capacitor = need("space/runtime/entityCapacitor");
  const after = capacitor.getEntityCapacitorRatio(entity);
  const capacity = Number(entity.capacitorCapacity) || 0;
  let gj = Number.isFinite(before) && after > before ? (after - before) * capacity : 0;
  const sequence = scene && scene._activeTickSequence;
  if (entity.__reverieFuelSequence !== sequence) {
    entity.__reverieFuelSequence = sequence;
    const seconds = Math.max(0, Number(scene && scene._activeTickDeltaSeconds) || 0);
    const peak = catalog.peakRecharge(capacity, entity.capacitorRechargeRate);
    gj += peak * (cfg.idleShare + cfg.thrustShare * speedShare(entity)) * seconds;
  }
  entity.__reverieFuelPending = (Number(entity.__reverieFuelPending) || 0) + gj;
  const now = Number(scene && scene._activeTickNowMs) || Date.now();
  if (!entity.__reverieFuelSettledAt) entity.__reverieFuelSettledAt = now - cfg.settleMs;
  const chamber = chamberOf(toInt(entity.itemID), false);
  const bank = chamber ? Number(chamber.banks[chamber.grade]) || 0 : 0;
  const due = now - entity.__reverieFuelSettledAt >= cfg.settleMs ||
    (entity.__reverieFuelDry !== true && entity.__reverieFuelPending >= bank && bank > 0);
  if (due) settle(scene, entity, now, cfg);
}

// Dogma modifier entries for the ship: the burning grade's bonus, or the dry penalty.
const ATTR_RECHARGE_MS = 55;
function modifierEntries(entity) {
  if (!entity || entity.kind !== "ship") return [];
  const cfg = config();
  if (!cfg.enabled || !isPilotShip(entity, cfg)) return [];
  if (entity.__reverieFuelDry === true) {
    if (!cfg.enforce) return [];
    return [{ modifiedAttributeID: ATTR_RECHARGE_MS, operation: 6, value: ((1 / cfg.dryShare) - 1) * 100, stackingPenalized: false, modifierSourceKey: `reverie-ship-fuel:dry:${entity.itemID}` }];
  }
  const bonus = cfg.bonus[toInt(entity.__reverieFuelGrade)] || 0;
  if (!(bonus > 0)) return [];
  return [{ modifiedAttributeID: ATTR_RECHARGE_MS, operation: 6, value: -(bonus / (1 + bonus)) * 100, stackingPenalized: false, modifierSourceKey: `reverie-ship-fuel:grade:${entity.itemID}` }];
}

// ------------------------------------------------------------------ reports

function report(shipID) {
  const chamber = chamberOf(shipID, false);
  const table = fuels();
  const bay = bayFuel(shipID, table);
  const byGrade = {};
  for (const { item, fuel } of bay) byGrade[fuel.grade] = (byGrade[fuel.grade] || 0) + unitsOf(item);
  return {
    shipID: toInt(shipID),
    seen: Boolean(chamber),
    grade: chamber ? chamber.grade : 0,
    fuelTypeID: chamber ? toInt(chamber.fuelTypeID) : 0,
    dry: chamber ? chamber.dry : null,
    banksGJ: chamber ? Object.fromEntries(Object.entries(chamber.banks).map(([g, v]) => [g, round1(v)])) : {},
    bayUnitsByGrade: byGrade,
    unitsLoaded: chamber ? chamber.units : 0,
    burnedGJ: chamber ? round1(chamber.burnedGJ) : 0,
    filledUnits: chamber ? chamber.filledUnits || 0 : 0,
    updatedAt: chamber && chamber.updatedAt ? new Date(chamber.updatedAt).toISOString() : null,
  };
}

module.exports = {
  bind, setDir, config, fuels, afterSettle, settle, modifierEntries, report, save, chamberOf, isPilotShip,
  _testing: { nextGrade, isPilotShip, speedShare, shared, burningType },
};
