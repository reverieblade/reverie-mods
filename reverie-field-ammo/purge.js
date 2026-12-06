"use strict";
// Run by Reverie Core when the launcher removes this mod (reverie.json "purge", core lib/purge.js),
// with the game server stopped. Core has copied the save before the first write, and every write
// here goes in one transaction.
//
// Once the mod's type layer is gone the client no longer knows the mod's rounds and schematics,
// and one unknown item leaves a whole hangar or cargo window empty. So every item of the mod's
// types is taken out of the game wherever it is: in a hangar, in a hold, or loaded in a weapon.
// Nothing can be inside a round or a schematic, so nothing else has to move. The Tech I rounds and
// the materials that went into a batch are not given back, as the batch was built and could have
// been fired. A design left loaded in a Munitions Field Assembler names a round that no longer
// exists, and the assembler reports that and waits for a blueprint or another design.
//
// A second run finds nothing to do.

const TYPES = [[976000, 985999]];
const SCHEMATICS = [985800, 985999];

const parse = (row) => { try { return JSON.parse(row.json); } catch (error) { return null; } };
const quantityOf = (item) => (Number(item.singleton) ? 1 : Math.max(0, Number(item.quantity != null ? item.quantity : item.stacksize) || 0));
const plural = (n, one, many) => (n === 1 ? `1 ${one}` : `${n} ${many}`);

module.exports = function purge({ db, backup, log }) {
  const doomed = [];
  for (const [low, high] of TYPES) {
    for (const row of db.prepare("SELECT key, json(json) AS json FROM items WHERE CAST(json_extract(json, '$.typeID') AS INTEGER) BETWEEN ? AND ?").all(low, high)) {
      const item = parse(row);
      if (item) doomed.push({ key: row.key, item });
    }
  }
  if (!doomed.length) return { message: "Reverie's Field Ammunition left nothing in the saved game to tidy." };

  backup();
  const drop = db.prepare("DELETE FROM items WHERE key = ?");
  db.transaction(() => {
    for (const row of doomed) drop.run(row.key);
  })();
  for (const row of doomed) log(`removed item ${row.item.itemID} (type ${row.item.typeID} x${quantityOf(row.item)}) at ${row.item.locationID} flag ${row.item.flagID}`);

  const isSchematic = (item) => Number(item.typeID) >= SCHEMATICS[0] && Number(item.typeID) <= SCHEMATICS[1];
  const schematics = doomed.filter((row) => isSchematic(row.item)).length;
  const rounds = doomed.length - schematics;
  const parts = [];
  if (rounds) parts.push(plural(rounds, "stack of fabricated ammunition", "stacks of fabricated ammunition"));
  if (schematics) parts.push(plural(schematics, "stack of ammunition schematics", "stacks of ammunition schematics"));
  return { message: `${parts.join(" and ")} ${doomed.length === 1 ? "was" : "were"} taken out of the game, since the game no longer knows those items.` };
};
