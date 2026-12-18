"use strict";

// Writes defs/schematics.json, the planetary schematics the mod's planetary deployables run, from
// an EVE static data export in JSON lines (CCP's planetSchematics, types and groups):
//
//   node mods/reverie-field-assemblers/tools/build-schematics.js "<folder of the SDE's .jsonl files>"
//
// Each schematic is put under the facility whose pins it lists on a planet: a Basic Industry
// Facility (raw resources into basic commodities), an Advanced Industry Facility (basic into
// refined, refined into specialized) or a High-Tech Production Plant (advanced commodities). The
// numbers are CCP's own. Run it again after a new static data export; the file it writes is the
// only thing the mod reads.

const fs = require("fs");
const path = require("path");

const sde = process.argv[2];
if (!sde || !fs.existsSync(path.join(sde, "planetSchematics.jsonl"))) {
  console.error("Give the folder that holds planetSchematics.jsonl, types.jsonl and groups.jsonl.");
  process.exit(1);
}

const rows = (file) => fs.readFileSync(path.join(sde, file), "utf8").split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
const types = new Map(rows("types.jsonl").map((row) => [row._key, row]));
const groups = new Map(rows("groups.jsonl").map((row) => [row._key, row]));
const english = (value) => (value && typeof value === "object" ? value.en : value) || "";

const FACILITIES = [
  ["basic", /Basic Industry Facility$/],
  ["advanced", /Advanced Industry Facility$/],
  ["hightech", /High-Tech Production Plant$/],
];

function facilityOf(pins) {
  const names = pins.map((pin) => english((types.get(pin) || {}).name));
  for (const [key, pattern] of FACILITIES) if (names.some((name) => pattern.test(name))) return key;
  throw new Error(`no facility for pins ${pins.join(", ")}`);
}

// 0 for a raw resource, else the "Tier n" in the commodity's group name.
function tierOf(typeID) {
  const type = types.get(typeID);
  if (!type) throw new Error(`type ${typeID} is not in types.jsonl`);
  const match = /Tier (\d)/.exec(english((groups.get(type.groupID) || {}).name));
  return match ? Number(match[1]) : 0;
}

const out = rows("planetSchematics.jsonl").map((row) => {
  const output = row.types.find((entry) => !entry.isInput);
  const inputs = row.types.filter((entry) => entry.isInput);
  return {
    schematicID: row._key,
    name: english(row.name),
    facility: facilityOf(row.pins),
    cycleTime: row.cycleTime,
    tier: tierOf(output._key),
    output: { typeID: output._key, quantity: output.quantity },
    inputs: inputs.map((entry) => ({ typeID: entry._key, quantity: entry.quantity })),
  };
}).sort((a, b) => a.tier - b.tier || a.name.localeCompare(b.name));

const target = path.join(__dirname, "..", "defs", "schematics.json");
fs.writeFileSync(target, `${JSON.stringify(out, null, 1)}\n`);
const count = (facility) => out.filter((row) => row.facility === facility).length;
console.log(`${out.length} schematics written to ${target}: ${count("basic")} basic, ${count("advanced")} advanced, ${count("hightech")} high-tech`);
