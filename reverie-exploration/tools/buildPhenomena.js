"use strict";

// Writes server/data/phenomena.json from EVE's static data export (the JSONL SDE): the solar
// systems that have a secondary sun, with which phenomenon it is and the class of its effects.
//
//   node tools/buildPhenomena.js <folder of the SDE's .jsonl files>
//
// The file is { "<solarSystemID>": ["<key>", <class>] }, the keys being those of
// server/lib/features.js. Run it again when a new SDE changes the map.

const fs = require("fs");
const path = require("path");

const KEYS = Object.freeze({ 30574: "magnetar", 30575: "blackHole", 30576: "redGiant", 30577: "pulsar", 30669: "wolfRayet", 30670: "cataclysmic" });

const dir = process.argv[2];
if (!dir || !fs.existsSync(path.join(dir, "mapSecondarySuns.jsonl"))) {
  console.error("Give the folder that holds mapSecondarySuns.jsonl and types.jsonl.");
  process.exit(1);
}
const rows = (name) => fs.readFileSync(path.join(dir, name), "utf8").split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));

const beaconClass = new Map();
for (const type of rows("types.jsonl")) {
  const match = /^Class (\d) .* Effects$/.exec((type.name && type.name.en) || "");
  if (match) beaconClass.set(type._key, Number(match[1]));
}

const out = {};
let skipped = 0;
for (const sun of rows("mapSecondarySuns.jsonl").sort((a, b) => a.solarSystemID - b.solarSystemID)) {
  const key = KEYS[sun.typeID];
  if (!key) { skipped += 1; continue; }
  out[String(sun.solarSystemID)] = [key, beaconClass.get(sun.effectBeaconTypeID) || 0];
}

const file = path.join(__dirname, "..", "server", "data", "phenomena.json");
fs.mkdirSync(path.dirname(file), { recursive: true });
fs.writeFileSync(file, `${JSON.stringify(out)}\n`);
console.log(`${Object.keys(out).length} systems written to ${file}${skipped ? `, ${skipped} of an unknown kind left out` : ""}`);
