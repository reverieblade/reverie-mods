"use strict";
// Run by Reverie Core when the launcher removes this mod (reverie.json "purge", core lib/purge.js),
// with the game server stopped. Core has copied the save before the first write, and every write
// here goes in one transaction.
//
// Once the mod's type layer is gone the client no longer knows the trace ores, and one unknown
// item leaves a whole hangar or hold window empty. A trace ore is only its planetary material in
// another form (a compound's is the first it refines into), so every stack of one becomes a stack of that material, refined at the full rate
// (20 units of material for each unit of ore), where the ore was. The item keeps its ID, so
// nothing is split and no new item ID is made. A stack in a mining hold (general mining, gas, ice
// or asteroid hold) moves to the same ship's cargo hold, since those holds take no planetary
// materials, even past the cargo hold's size, so nothing is lost.
//
// A second run finds nothing to do.

const TYPES = [974000, 974099];
const MATERIAL_PER_UNIT = 20;
const CARGO_FLAG = 5;
const MINING_HOLDS = new Set([134, 135, 181, 182]);
// Trace ore typeID -> material typeID (defs/catalog.js, kept here so the purge needs no other file).
const MATERIAL = new Map([
  [974000, 2267], [974001, 2272], [974002, 2270], [974003, 2307], [974004, 2306],
  [974005, 2268], [974006, 2309], [974007, 2288], [974008, 2308], [974009, 2310],
  [974010, 2311], [974011, 2073], [974012, 2286], [974013, 2305], [974014, 2287],
  // The compound trace ores become their main material.
  [974015, 2267], [974016, 2272], [974017, 2306], [974018, 2308], [974019, 2267],
  [974020, 2272], [974021, 2268], [974022, 2270], [974023, 2307], [974024, 2309],
  [974025, 2288], [974026, 2311], [974027, 2306], [974028, 2286], [974029, 2073],
]);

const parse = (row) => { try { return JSON.parse(row.json); } catch (error) { return null; } };
const quantityOf = (item) => (Number(item.singleton) ? 1 : Math.max(0, Number(item.quantity != null ? item.quantity : item.stacksize) || 0));
const plural = (n, one, many) => (n === 1 ? `1 ${one}` : `${n} ${many}`);

module.exports = function purge({ db, table, backup, log }) {
  const found = db.prepare("SELECT key, json(json) AS json FROM items WHERE CAST(json_extract(json, '$.typeID') AS INTEGER) BETWEEN ? AND ?")
    .all(TYPES[0], TYPES[1]).map((row) => ({ key: row.key, item: parse(row) })).filter((row) => row.item);
  if (!found.length) return { message: "Reverie's Mining left nothing in the saved game to tidy." };

  const types = new Map((table("itemTypes").types || []).map((row) => [Number(row.typeID), row]));
  const changes = [];
  const dropped = [];
  for (const row of found) {
    const materialTypeID = MATERIAL.get(Number(row.item.typeID));
    const material = materialTypeID ? types.get(materialTypeID) : null;
    if (!material) {
      dropped.push(row);
      continue;
    }
    const quantity = quantityOf(row.item) * MATERIAL_PER_UNIT;
    const next = {
      ...row.item,
      typeID: materialTypeID,
      quantity,
      stacksize: quantity,
      singleton: 0,
      groupID: Number(material.groupID),
      categoryID: Number(material.categoryID),
      itemName: material.name,
      mass: Number(material.mass) || 0,
      volume: Number(material.volume) || 0,
    };
    if (MINING_HOLDS.has(Number(row.item.flagID))) next.flagID = CARGO_FLAG;
    changes.push({ row, next });
  }

  backup();
  const write = db.prepare("INSERT INTO items (key, json) VALUES (?, ?)");
  const drop = db.prepare("DELETE FROM items WHERE key = ?");
  db.transaction(() => {
    for (const { row, next } of changes) write.run(row.key, JSON.stringify(next));
    for (const row of dropped) drop.run(row.key);
  })();
  for (const { row, next } of changes) {
    log(`item ${row.item.itemID}: ${row.item.itemName || row.item.typeID} x${quantityOf(row.item)} became ${next.itemName} x${next.quantity} at ${next.locationID} flag ${next.flagID}`);
  }
  for (const row of dropped) log(`removed item ${row.item.itemID} (type ${row.item.typeID} x${quantityOf(row.item)}), which has no material`);

  const moved = changes.filter(({ row, next }) => Number(row.item.flagID) !== Number(next.flagID)).length;
  const sentences = [];
  if (changes.length) {
    const where = moved ? `, and ${plural(moved, "stack", "stacks")} moved from mining holds to cargo holds` : "";
    sentences.push(`${plural(changes.length, "stack", "stacks")} of trace ore ${changes.length === 1 ? "was" : "were"} turned into the planetary materials they refine into${where}.`);
  }
  if (dropped.length) sentences.push(`${plural(dropped.length, "stack", "stacks")} of the mod's items ${dropped.length === 1 ? "was" : "were"} taken out of the game, since the game no longer knows those items.`);
  return { message: sentences.join(" ") };
};
