"use strict";
// Run by Reverie Core when the launcher removes this mod (reverie.json "purge", core lib/purge.js),
// with the game server stopped. Core has copied the save before the first write, and every write
// here goes in one transaction.
//
// Once the mod's type layer is gone, the client no longer knows the mod's types, and one unknown
// item leaves a whole hangar window empty. So, as doc/REVERIE.md asks of every purge:
//
// 1. The mod's own items (its fuels, feedstocks, blueprints and Fuel Scoop I, the claimed type
//    range) are taken out of the game wherever they are, with the blueprints' industry records and
//    the industry jobs that used or made them.
// 2. Every hull keeps only the fuel bay CCP gave it, which for most hulls is none. CCP fuel left in
//    a bay that is gone, or beyond what CCP's bay holds, moves to the ship's cargo hold. What does
//    not fit there goes to the hangar of the station or Upwell structure the ship is docked in. A
//    ship in space, or carried in another ship's bay, takes it all in its cargo hold, even past the
//    hold's size, so nothing is lost.
//
// Whole stacks move, so no item is split and no new item ID is made. A second run finds nothing to
// do.

const FUEL_BAY_FLAG = 133;
const CARGO_FLAG = 5;
const HANGAR_FLAG = 4;
const FUEL_BAY_ATTRIBUTE_ID = 1549;
const SHIP_CATEGORY_ID = 6;
const STRUCTURE_CATEGORY_ID = 65;
const MOD_TYPES = [986000, 986999];
const SEP = String.fromCharCode(31);

const isStation = (id) => id >= 60000000 && id < 64000000;
const isModType = (typeID) => Number(typeID) >= MOD_TYPES[0] && Number(typeID) <= MOD_TYPES[1];
const quantityOf = (item) => (Number(item.singleton) ? 1 : Math.max(0, Number(item.quantity != null ? item.quantity : item.stacksize) || 0));
const volumeOf = (item, types) => {
  const own = Number(item.volume);
  const unit = Number.isFinite(own) ? own : Number((types.get(Number(item.typeID)) || {}).volume) || 0;
  return unit * quantityOf(item);
};
const parse = (row) => { try { return JSON.parse(row.json); } catch (error) { return null; } };
const hasObject = (db, name) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE name = ? AND type IN ('table', 'view')").get(name));
const plural = (n, one, many) => (n === 1 ? `1 ${one}` : `${n} ${many}`);

module.exports = function purge({ db, table, backup, log }) {
  const types = new Map((table("itemTypes").types || []).map((row) => [Number(row.typeID), row]));
  const dogma = table("typeDogma").typesByTypeID || {};
  const ccpBay = (typeID) => Number(((dogma[String(typeID)] || {}).attributes || {})[String(FUEL_BAY_ATTRIBUTE_ID)]) || 0;

  const read = db.prepare("SELECT json(json) AS json FROM items WHERE key = ?");
  const itemByID = (id) => {
    const row = read.get(String(id));
    return row ? parse(row) : null;
  };

  // Upwell structures are not items. EveJS keeps them all as one array under the key "structures"
  // of its "structures" table. A destroyed structure holds no hangar, so its ships count as in space.
  const structureIDs = new Set();
  if (hasObject(db, "structures")) {
    const row = db.prepare("SELECT json(json) AS json FROM structures WHERE key = 'structures'").get();
    const list = (row && parse(row)) || [];
    for (const entry of Array.isArray(list) ? list : Object.values(list)) {
      if (entry && entry.structureID && !entry.destroyedAt) structureIDs.add(Number(entry.structureID));
    }
  }
  const isStructure = (id) => {
    if (structureIDs.has(id)) return true;
    const host = itemByID(id);
    return Boolean(host && Number(host.categoryID) === STRUCTURE_CATEGORY_ID);
  };

  // 1. The mod's own items, their blueprint records and their industry jobs.
  const doomed = db.prepare("SELECT key, json(json) AS json FROM items WHERE CAST(json_extract(json, '$.typeID') AS INTEGER) BETWEEN ? AND ?")
    .all(MOD_TYPES[0], MOD_TYPES[1]).map((row) => ({ key: row.key, item: parse(row) })).filter((row) => row.item);
  const doomedIDs = new Set(doomed.map((row) => Number(row.item.itemID)));
  const blueprintKeys = hasObject(db, "industryBlueprintState")
    ? db.prepare("SELECT key FROM industryBlueprintState WHERE substr(key, 1, 8) = ?").all(`records${SEP}`)
      .map((row) => row.key).filter((key) => doomedIDs.has(Number(key.slice(8))))
    : [];
  const jobKeys = hasObject(db, "industryJobs")
    ? db.prepare("SELECT key, json(json) AS json FROM industryJobs WHERE substr(key, 1, 5) = ?").all(`jobs${SEP}`)
      .filter((row) => {
        const job = parse(row);
        return job && (isModType(job.blueprintTypeID) || isModType(job.productTypeID) || doomedIDs.has(Number(job.blueprintID)));
      }).map((row) => row.key)
    : [];

  // 2. CCP fuel beyond what CCP's own bay holds.
  const inFlag = db.prepare("SELECT json(json) AS json FROM items WHERE json_extract(json, '$.locationID') = ? AND json_extract(json, '$.flagID') = ?");
  const contents = (locationID, flagID) => inFlag.all(locationID, flagID).map(parse).filter((item) => item && !isModType(item.typeID));
  const bayItems = db.prepare("SELECT json(json) AS json FROM items WHERE json_extract(json, '$.flagID') = ?").all(FUEL_BAY_FLAG)
    .map(parse).filter((item) => item && !isModType(item.typeID));
  const byShip = new Map();
  for (const item of bayItems) {
    const shipID = Number(item.locationID);
    if (!byShip.has(shipID)) byShip.set(shipID, []);
    byShip.get(shipID).push(item);
  }

  const moves = [];
  for (const [shipID, items] of byShip) {
    const ship = itemByID(shipID);
    if (!ship || Number(ship.categoryID) !== SHIP_CATEGORY_ID) continue;
    // Smaller stacks first, so the bay keeps as many stacks as it can.
    const order = [...items].sort((a, b) => (volumeOf(a, types) - volumeOf(b, types)) || (Number(a.itemID) - Number(b.itemID)));
    let room = ccpBay(Number(ship.typeID));
    const leaving = [];
    for (const item of order) {
      const volume = volumeOf(item, types);
      if (volume <= room + 1e-9) room -= volume;
      else leaving.push(item);
    }
    if (!leaving.length) continue;

    const location = Number(ship.locationID);
    const docked = isStation(location) || isStructure(location);
    const cargoSize = Number((types.get(Number(ship.typeID)) || {}).capacity) || 0;
    let cargoUsed = contents(shipID, CARGO_FLAG).reduce((sum, item) => sum + volumeOf(item, types), 0);
    for (const item of leaving) {
      const volume = volumeOf(item, types);
      if (!docked || cargoUsed + volume <= cargoSize + 1e-9) {
        cargoUsed += volume;
        moves.push({ item, locationID: shipID, flagID: CARGO_FLAG, to: "cargo", ship });
      } else {
        moves.push({ item, locationID: location, flagID: HANGAR_FLAG, to: "hangar", ship, ownerID: Number(ship.ownerID) });
      }
    }
  }

  if (!moves.length && !doomed.length && !blueprintKeys.length && !jobKeys.length) {
    return { message: "Reverie's Ship Fuel left nothing in the saved game to tidy." };
  }
  backup();
  const write = db.prepare("INSERT INTO items (key, json) VALUES (?, ?)");
  const dropItem = db.prepare("DELETE FROM items WHERE key = ?");
  const dropBlueprint = blueprintKeys.length ? db.prepare("DELETE FROM industryBlueprintState WHERE key = ?") : null;
  const dropJob = jobKeys.length ? db.prepare("DELETE FROM industryJobs WHERE key = ?") : null;
  db.transaction(() => {
    for (const move of moves) {
      const next = { ...move.item, locationID: move.locationID, flagID: move.flagID };
      if (move.ownerID) next.ownerID = move.ownerID;
      write.run(String(move.item.itemID), JSON.stringify(next));
    }
    for (const row of doomed) dropItem.run(row.key);
    for (const key of blueprintKeys) dropBlueprint.run(key);
    for (const key of jobKeys) dropJob.run(key);
  })();

  for (const move of moves) log(`${move.item.itemName || move.item.typeID} x${quantityOf(move.item)} from ship ${move.ship.itemID} to its ${move.to}`);
  for (const row of doomed) log(`removed item ${row.item.itemID} (type ${row.item.typeID} x${quantityOf(row.item)}) at ${row.item.locationID} flag ${row.item.flagID}`);
  for (const key of jobKeys) log(`removed industry job ${key.slice(5)}`);

  const sentences = [];
  if (moves.length) {
    const ships = new Set(moves.map((move) => Number(move.ship.itemID))).size;
    const toHangar = moves.filter((move) => move.to === "hangar").length;
    const parts = [];
    if (moves.length - toHangar) parts.push(`${plural(moves.length - toHangar, "stack", "stacks")} to cargo holds`);
    if (toHangar) parts.push(`${plural(toHangar, "stack", "stacks")} to station hangars`);
    sentences.push(`Fuel was moved out of the fuel bays of ${plural(ships, "ship", "ships")}, ${parts.join(" and ")}.`);
  }
  if (!doomed.length && jobKeys.length) {
    sentences.push(`${plural(jobKeys.length, "industry job", "industry jobs")} that used the mod's blueprints ${jobKeys.length === 1 ? "was" : "were"} taken out of the game.`);
  } else if (doomed.length) {
    const jobs = jobKeys.length ? `, along with ${plural(jobKeys.length, "industry job", "industry jobs")} that used them` : "";
    const verb = doomed.length === 1 ? "was" : "were";
    sentences.push(`${plural(doomed.length, "stack", "stacks")} of the mod's own fuels, feedstocks, blueprints and Fuel Scoop I ${verb} taken out of the game${jobs}, since the game no longer knows those items.`);
  }
  return { message: sentences.join(" ") };
};
