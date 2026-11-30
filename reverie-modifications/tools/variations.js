"use strict";

// Writes server/variations.json from the SDE in _local/sde: every published module that is a
// variant of another (its meta, Tech II, faction, deadspace and officer versions) with the type it
// varies, so a spare module can be "any version of this module" on servers without the SDE.
//
//   node mods/reverie-modifications/tools/variations.js
//
// Run it again after an SDE update. The server reads the file by mtime.

const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..", "..", "..");
const base = path.join(root, "_local", "sde");
const folderName = fs.readdirSync(base).filter((entry) => entry.endsWith("-jsonl")).sort().pop();
if (!folderName) throw new Error(`no SDE JSONL folder in ${base}`);
const folder = path.join(base, folderName);
const lines = (name) => fs.readFileSync(path.join(folder, name), "utf8").split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));

const moduleGroups = new Set(lines("groups.jsonl").filter((row) => row.categoryID === 7).map((row) => row._key));
const parents = {};
let count = 0;
for (const row of lines("types.jsonl")) {
  if (!row.published || !moduleGroups.has(row.groupID)) continue;
  const parent = Number(row.variationParentTypeID) || 0;
  if (parent > 0 && parent !== row._key) {
    parents[String(row._key)] = parent;
    count += 1;
  }
}

const out = {
  _comment: "Written by tools/variations.js from the SDE. Each module type that is a variant of another, with the type it varies: the spare modules a modification asks for may be any version of the module being modified.",
  sde: folderName,
  parents,
};
const file = path.join(__dirname, "..", "server", "variations.json");
fs.writeFileSync(file, `${JSON.stringify(out)}\n`);
console.log(`${count} module variants in ${new Set(Object.values(parents)).size} families written to ${file}`);
