"use strict";

// Writes server/ores.json, the ore and ice types that carry traces, from an SDE:
//
//   node mods/reverie-mining/tools/build-ores.js "<SDE jsonl folder>"
//
// Every published type in the Asteroid category whose name, less its grade, is a profile or an
// alias in server/weights.json gets an entry with its profile and its grade's richness. Grades
// follow CCP's own refining bonus: II-, III- and IV-Grade +5%, +10% and +15%, 0-Grade half, and
// the two better grades of each moon ore +15% and +100%. Anything else (Mutanite, the empire
// ores, the event resources, Nephrite) is left out and carries nothing.

const fs = require("fs");
const path = require("path");

const sde = process.argv[2];
if (!sde) {
  console.error("usage: node build-ores.js <SDE jsonl folder>");
  process.exit(1);
}
const MOD = path.resolve(__dirname, "..");
const weights = JSON.parse(fs.readFileSync(path.join(MOD, "server", "weights.json"), "utf8"));

const read = (file) => fs.readFileSync(path.join(sde, file), "utf8").split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
const groups = new Map(read("groups.jsonl").map((group) => [group._key, group]));

const GRADES = { "II": 1.05, "III": 1.1, "IV": 1.15, "0": 0.5 };
const MOON_GOOD = ["Brimful", "Copious", "Lavish", "Replete", "Bountiful"];
const MOON_BEST = ["Glistening", "Twinkling", "Shimmering", "Glowing", "Shining"];

function parse(name) {
  const clean = String(name).replace(/\s+/g, " ").trim();
  const grade = /^(.*) (II|III|IV|0)-Grade$/.exec(clean);
  if (grade) return { base: grade[1], richness: GRADES[grade[2]] };
  const [first, ...rest] = clean.split(" ");
  if (rest.length && MOON_GOOD.includes(first)) return { base: rest.join(" "), richness: 1.15 };
  if (rest.length && MOON_BEST.includes(first)) return { base: rest.join(" "), richness: 2 };
  return { base: clean, richness: 1 };
}

const ores = {};
const left = [];
for (const type of read("types.jsonl")) {
  const group = groups.get(type.groupID);
  if (!group || group.categoryID !== 25 || type.published !== true) continue;
  const name = type.name && (type.name.en || type.name);
  if (/Compressed/.test(name)) continue;
  const { base, richness } = parse(name);
  const profile = weights.profiles[base] ? base : weights.aliases[base] || weights.aliases[name] || null;
  if (!profile || !weights.profiles[profile]) {
    left.push(name);
    continue;
  }
  ores[type._key] = { name, profile, richness };
}

const sorted = Object.fromEntries(Object.entries(ores).sort((a, b) => Number(a[0]) - Number(b[0])));
const lines = Object.entries(sorted).map(([typeID, ore]) => ` ${JSON.stringify(typeID)}: ${JSON.stringify(ore)}`);
fs.writeFileSync(path.join(MOD, "server", "ores.json"), `{\n${lines.join(",\n")}\n}\n`);
console.log(`${Object.keys(sorted).length} types carry traces; left out: ${left.join(", ")}`);
const unused = Object.keys(weights.profiles).filter((profile) => !Object.values(sorted).some((ore) => ore.profile === profile));
if (unused.length) console.log(`profiles no type uses: ${unused.join(", ")}`);
