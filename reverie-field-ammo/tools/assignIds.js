"use strict";

// Gives every round and schematic in defs/catalog.js a type ID in defs/ids.json. An ID is given
// once and never moved, so a part added later takes the next free ID and the rounds a pilot
// already holds keep theirs. Run it after changing the catalog: node tools/assignIds.js

const fs = require("fs");
const path = require("path");
const catalog = require("../defs/catalog");

const FILE = path.join(__dirname, "..", "defs", "ids.json");

function assign(existing) {
  const ids = { rounds: { ...(existing.rounds || {}) }, schematics: { ...(existing.schematics || {}) } };
  const next = (table, [first, last]) => {
    const used = Object.values(table).map(Number).filter((id) => id >= first && id <= last);
    let id = used.length ? Math.max(...used) + 1 : first;
    return () => {
      if (id > last) throw new Error(`the range ${first} to ${last} is full`);
      return id++;
    };
  };
  const nextRound = next(ids.rounds, catalog.TYPE_RANGE.rounds);
  const nextFuelRound = next(ids.rounds, catalog.TYPE_RANGE.fuelRounds);
  const nextSchematic = next(ids.schematics, catalog.TYPE_RANGE.schematics);
  let added = 0;
  catalog.eachRound((family, size, parts) => {
    const key = catalog.roundKey(family, size, parts);
    if (!ids.rounds[key]) { ids.rounds[key] = catalog.needsOf(parts) ? nextFuelRound() : nextRound(); added += 1; }
  });
  for (const schematic of catalog.schematics()) {
    if (!ids.schematics[schematic.key]) { ids.schematics[schematic.key] = nextSchematic(); added += 1; }
  }
  return { ids, added };
}

if (require.main === module) {
  const existing = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, "utf8")) : {};
  const { ids, added } = assign(existing);
  if (added) fs.writeFileSync(FILE, `${JSON.stringify(ids)}\n`);
  console.log(`${Object.keys(ids.rounds).length} rounds, ${Object.keys(ids.schematics).length} schematics, ${added} new`);
}

module.exports = { assign, FILE };
