"use strict";
// Run by Reverie Core when the launcher removes this mod (reverie.json "purge", core lib/purge.js),
// with the game server stopped. Core has copied the save before the first write, and every write
// to the save goes in one transaction.
//
// Once the mod is gone the game knows neither Data Storage nor the mod's items, and one unknown
// item leaves a whole hangar window empty. So:
//
// 1. Everything in a ship's Data Storage moves to that ship's cargo hold, even past the hold's
//    size, so nothing is lost.
// 2. What a data chip holds moves to where the chip is: the cargo hold, hangar or container it
//    lies in. What a Starship Datacore in space holds is lost with it.
// 3. The mod's own items (the chips, the datacores, the Data Storage Extensions and the mod's
//    blueprints, the claimed type range) are taken out of the game wherever they are, with the
//    blueprints' industry records and the industry jobs that used or made them.
// 4. The buy orders the mod wrote into the market are taken out.
//
// Whole stacks move, so no item is split and no new item ID is made. A second run finds nothing
// to do.

const path = require("path");

const DATA_STORAGE_FLAG = 199;
const CARGO_FLAG = 5;
const SHIP_CATEGORY_ID = 6;
const MOD_TYPES = [991000, 991999];
const SEP = String.fromCharCode(31);

const isModType = (typeID) => Number(typeID) >= MOD_TYPES[0] && Number(typeID) <= MOD_TYPES[1];
const parse = (row) => { try { return JSON.parse(row.json); } catch (error) { return null; } };
const hasObject = (db, name) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE name = ? AND type IN ('table', 'view')").get(name));
const plural = (n, one, many) => (n === 1 ? `1 ${one}` : `${n} ${many}`);

module.exports = function purge({ db, backup, log }) {
  const read = db.prepare("SELECT json(json) AS json FROM items WHERE key = ?");
  const itemByID = (id) => {
    const row = read.get(String(id));
    return row ? parse(row) : null;
  };
  const inside = db.prepare("SELECT json(json) AS json FROM items WHERE json_extract(json, '$.locationID') = ?");

  // The mod's own items.
  const doomed = db.prepare("SELECT key, json(json) AS json FROM items WHERE CAST(json_extract(json, '$.typeID') AS INTEGER) BETWEEN ? AND ?")
    .all(MOD_TYPES[0], MOD_TYPES[1]).map((row) => ({ key: row.key, item: parse(row) })).filter((row) => row.item);
  const doomedIDs = new Set(doomed.map((row) => Number(row.item.itemID)));

  // What the chips and datacores hold. A container that is itself inside a doomed container
  // (a chip in a datacore cannot happen, but a save can hold anything) is followed to the first
  // holder that stays.
  const moves = [];
  const lost = [];
  const restingPlace = (container) => {
    let at = container;
    for (let depth = 0; depth < 6 && at && doomedIDs.has(Number(at.locationID)); depth += 1) at = itemByID(at.locationID);
    return at;
  };
  for (const { item: container } of doomed) {
    const contents = inside.all(Number(container.itemID)).map(parse).filter((item) => item && !isModType(item.typeID));
    if (!contents.length) continue;
    const at = restingPlace(container);
    const inSpace = !at || Number(at.flagID) === 0;
    for (const item of contents) {
      if (inSpace) lost.push(item);
      else moves.push({ item, locationID: Number(at.locationID), flagID: Number(at.flagID), to: "beside its chip" });
    }
  }

  // Data Storage.
  const stored = db.prepare("SELECT json(json) AS json FROM items WHERE json_extract(json, '$.flagID') = ?").all(DATA_STORAGE_FLAG)
    .map(parse).filter((item) => item && !isModType(item.typeID));
  for (const item of stored) {
    const ship = itemByID(item.locationID);
    if (!ship || Number(ship.categoryID) !== SHIP_CATEGORY_ID) continue;
    moves.push({ item, locationID: Number(ship.itemID), flagID: CARGO_FLAG, to: "the cargo hold" });
  }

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

  // The market's buy orders live in the market server's own database.
  let bids = 0;
  try {
    const paths = require(path.join(__dirname, "..", "reverie-core", "lib", "paths"));
    bids = require(path.join(__dirname, "server", "lib", "bids")).removeAllOffline(paths.localDir, paths.serverRoot);
  } catch (error) {
    log(`the mod's buy orders could not be taken out of the market: ${error.message}`);
  }

  if (!moves.length && !lost.length && !doomed.length && !blueprintKeys.length && !jobKeys.length) {
    return { message: bids
      ? `${plural(bids, "buy order", "buy orders")} for data ${bids === 1 ? "was" : "were"} taken out of the market.`
      : "Reverie's Data left nothing in the saved game to tidy." };
  }
  backup();
  const write = db.prepare("INSERT INTO items (key, json) VALUES (?, ?)");
  const dropItem = db.prepare("DELETE FROM items WHERE key = ?");
  const dropBlueprint = blueprintKeys.length ? db.prepare("DELETE FROM industryBlueprintState WHERE key = ?") : null;
  const dropJob = jobKeys.length ? db.prepare("DELETE FROM industryJobs WHERE key = ?") : null;
  db.transaction(() => {
    for (const move of moves) write.run(String(move.item.itemID), JSON.stringify({ ...move.item, locationID: move.locationID, flagID: move.flagID }));
    for (const item of lost) dropItem.run(String(item.itemID));
    for (const row of doomed) dropItem.run(row.key);
    for (const key of blueprintKeys) dropBlueprint.run(key);
    for (const key of jobKeys) dropJob.run(key);
  })();

  for (const move of moves) log(`${move.item.itemName || move.item.typeID} (item ${move.item.itemID}) moved to ${move.to} at ${move.locationID}`);
  for (const item of lost) log(`removed item ${item.itemID} (type ${item.typeID}), which lay in a Starship Datacore in space`);
  for (const row of doomed) log(`removed item ${row.item.itemID} (type ${row.item.typeID}) at ${row.item.locationID} flag ${row.item.flagID}`);
  for (const key of jobKeys) log(`removed industry job ${key.slice(5)}`);

  const sentences = [];
  const fromStorage = moves.filter((move) => move.to === "the cargo hold").length;
  if (fromStorage) {
    const ships = new Set(moves.filter((move) => move.to === "the cargo hold").map((move) => move.locationID)).size;
    sentences.push(`${plural(fromStorage, "stack", "stacks")} of data moved from the Data Storage of ${plural(ships, "ship", "ships")} to ${ships === 1 ? "its cargo hold" : "their cargo holds"}.`);
  }
  if (moves.length - fromStorage) sentences.push(`${plural(moves.length - fromStorage, "stack", "stacks")} of data ${moves.length - fromStorage === 1 ? "was" : "were"} taken off data chips and left where the chips lay.`);
  if (doomed.length) {
    const jobs = jobKeys.length ? `, along with ${plural(jobKeys.length, "industry job", "industry jobs")} that used them` : "";
    sentences.push(`${plural(doomed.length, "stack", "stacks")} of the mod's own chips, extensions, datacores and blueprints ${doomed.length === 1 ? "was" : "were"} taken out of the game${jobs}, since the game no longer knows those items.`);
  }
  if (lost.length) sentences.push(`${plural(lost.length, "stack", "stacks")} of data in Starship Datacores in space ${lost.length === 1 ? "was" : "were"} lost with them.`);
  if (bids) sentences.push(`${plural(bids, "buy order", "buy orders")} for data ${bids === 1 ? "was" : "were"} taken out of the market.`);
  return { message: sentences.join(" ") };
};
