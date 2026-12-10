"use strict";
// Run by Reverie Core when the launcher removes this mod (reverie.json "purge", core lib/purge.js),
// with the game server stopped. Core has copied the save before the first write, and every write
// to the save goes in one transaction.
//
// Once the mod is gone the game knows none of its items, and one unknown item leaves a whole
// hangar window empty. So:
//
// 1. Core Scanner Probes loaded in an Expedition Survey Probe Launcher move to that ship's cargo
//    hold, since a charge cannot stay in a slot with no module.
// 2. The mod's own items (the survey probes, the survey data, the launcher and the blueprints,
//    the claimed type range) are taken out of the game wherever they are, with the blueprints'
//    industry records and the industry jobs that used or made them.
//
// The buy orders for survey data and the stock at school stations are written by Reverie Core,
// which takes them out of the market once the mod no longer runs. The pilots' survey records and logs stay on disk (_local/
// reverie-exploration), so installing the mod again finds them.
//
// Whole stacks move, so no item is split and no new item ID is made. A second run finds nothing
// to do.

const CARGO_FLAG = 5;
const MOD_TYPES = [997000, 997999];
const LAUNCHER_TYPES = [997200, 997299];
const SEP = String.fromCharCode(31);

const isModType = (typeID) => Number(typeID) >= MOD_TYPES[0] && Number(typeID) <= MOD_TYPES[1];
const isLauncher = (typeID) => Number(typeID) >= LAUNCHER_TYPES[0] && Number(typeID) <= LAUNCHER_TYPES[1];
const parse = (row) => { try { return JSON.parse(row.json); } catch (error) { return null; } };
const hasObject = (db, name) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE name = ? AND type IN ('table', 'view')").get(name));
const plural = (n, one, many) => (n === 1 ? `1 ${one}` : `${n} ${many}`);

module.exports = function purge({ db, backup, log }) {
  const doomed = db.prepare("SELECT key, json(json) AS json FROM items WHERE CAST(json_extract(json, '$.typeID') AS INTEGER) BETWEEN ? AND ?")
    .all(MOD_TYPES[0], MOD_TYPES[1]).map((row) => ({ key: row.key, item: parse(row) })).filter((row) => row.item);
  const doomedIDs = new Set(doomed.map((row) => Number(row.item.itemID)));

  // What a fitted launcher of ours has loaded shares its ship and its slot.
  const beside = db.prepare("SELECT json(json) AS json FROM items WHERE json_extract(json, '$.locationID') = ? AND json_extract(json, '$.flagID') = ?");
  const moves = [];
  for (const { item: launcher } of doomed) {
    if (!isLauncher(launcher.typeID) || !(Number(launcher.flagID) >= 27 && Number(launcher.flagID) <= 34)) continue;
    for (const charge of beside.all(Number(launcher.locationID), Number(launcher.flagID)).map(parse)) {
      if (!charge || isModType(charge.typeID) || Number(charge.itemID) === Number(launcher.itemID)) continue;
      moves.push({ item: charge, locationID: Number(launcher.locationID), flagID: CARGO_FLAG });
    }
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

  if (!moves.length && !doomed.length && !blueprintKeys.length && !jobKeys.length) {
    return { message: "Reverie's Exploration left nothing in the saved game to tidy." };
  }
  backup();
  const write = db.prepare("INSERT INTO items (key, json) VALUES (?, ?)");
  const dropItem = db.prepare("DELETE FROM items WHERE key = ?");
  const dropBlueprint = blueprintKeys.length ? db.prepare("DELETE FROM industryBlueprintState WHERE key = ?") : null;
  const dropJob = jobKeys.length ? db.prepare("DELETE FROM industryJobs WHERE key = ?") : null;
  db.transaction(() => {
    for (const move of moves) write.run(String(move.item.itemID), JSON.stringify({ ...move.item, locationID: move.locationID, flagID: move.flagID }));
    for (const row of doomed) dropItem.run(row.key);
    for (const key of blueprintKeys) dropBlueprint.run(key);
    for (const key of jobKeys) dropJob.run(key);
  })();

  for (const move of moves) log(`${move.item.itemName || move.item.typeID} (item ${move.item.itemID}) moved to the cargo hold of ${move.locationID}`);
  for (const row of doomed) log(`removed item ${row.item.itemID} (type ${row.item.typeID}) at ${row.item.locationID} flag ${row.item.flagID}`);
  for (const key of jobKeys) log(`removed industry job ${key.slice(5)}`);

  const sentences = [];
  if (doomed.length) {
    const jobs = jobKeys.length ? `, along with ${plural(jobKeys.length, "industry job", "industry jobs")} that used them` : "";
    sentences.push(`${plural(doomed.length, "stack", "stacks")} of the mod's own probes, survey data, launchers and blueprints ${doomed.length === 1 ? "was" : "were"} taken out of the game${jobs}, since the game no longer knows those items.`);
  }
  if (moves.length) sentences.push(`${plural(moves.length, "stack", "stacks")} of scanner probes loaded in ${moves.length === 1 ? "a launcher" : "launchers"} from the mod moved to the cargo hold.`);
  sentences.push("Each pilot's survey record is kept.");
  return { message: sentences.join(" ") };
};
