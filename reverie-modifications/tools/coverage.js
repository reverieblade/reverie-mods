"use strict";

// Coverage report: which module groups each family works on when matched from the SDE
// (server/lib/matcher.js), against its hand groups, and which module groups no family covers.
//
//   node mods/reverie-modifications/tools/coverage.js            summary and uncovered groups
//   node mods/reverie-modifications/tools/coverage.js families   every family's gains and losses
//   node mods/reverie-modifications/tools/coverage.js main       each group's main stat

const fs = require("fs");
const path = require("path");

const MOD = path.join(__dirname, "..");
const ROOT = path.join(MOD, "..", "..");
const catalogue = require(path.join(MOD, "server", "lib", "catalogue.js"));
const { load } = require("./sdeWorld.js");

const mode = process.argv[2] || "summary";
const sde = load(ROOT);
const raw = JSON.parse(fs.readFileSync(catalogue.FILE, "utf8"));
const built = catalogue.build(raw, sde.world);
if (!built.matched) throw catalogue.matchError() || new Error("the matcher did not run");

const counts = new Map();
for (const type of sde.world.moduleTypes()) counts.set(type.groupID, (counts.get(type.groupID) || 0) + 1);
const covered = new Map();
for (const family of built.families) {
  for (const groupID of family.groupIDs) {
    if (!covered.has(groupID)) covered.set(groupID, []);
    covered.get(groupID).push(family.name);
  }
}
const typesIn = (ids) => ids.reduce((sum, id) => sum + (counts.get(id) || 0), 0);
console.log(`module groups ${counts.size} (${typesIn([...counts.keys()])} types); covered ${covered.size} (${typesIn([...covered.keys()])} types)`);

if (mode === "families") {
  for (const family of built.families) {
    const hand = new Set(catalogue.handGroups(family, raw));
    const gained = family.groupIDs.filter((id) => !hand.has(id));
    const lost = [...hand].filter((id) => !family.groupIDs.includes(id));
    console.log(`\n${family.name} (${family.key}): ${family.groupIDs.length} groups`);
    if (gained.length) console.log(`  + ${gained.map((id) => `${sde.groupName(id)} ${id}`).join("; ")}`);
    if (lost.length) console.log(`  - ${lost.map((id) => `${sde.groupName(id)} ${id}`).join("; ")}`);
  }
} else if (mode === "main") {
  for (const [groupID, attr] of Object.entries(built.mainStat).sort((a, b) => Number(a[0]) - Number(b[0]))) {
    const hand = raw.mainStat && raw.mainStat[groupID] ? " (hand)" : "";
    const penalty = built.penaltyStat[groupID];
    console.log(`  ${groupID}\t${sde.groupName(groupID)}\t${attr} ${sde.attributeName(attr)}${built.aroundAttrs.has(Number(attr)) ? " around 1" : ""}${hand}${penalty ? `\tdrawback ${penalty} ${sde.attributeName(penalty)}` : ""}`);
  }
} else {
  console.log("\ncovered:");
  for (const [groupID, names] of [...covered.entries()].sort((a, b) => (counts.get(b[0]) || 0) - (counts.get(a[0]) || 0))) {
    console.log(`  ${groupID}\t${counts.get(groupID) || 0}\t${sde.groupName(groupID)}\t${names.join(", ")}`);
  }
  console.log("\nnot covered:");
  const excluded = new Set(((raw.match || {}).excludeGroups || []).map(Number));
  for (const groupID of [...counts.keys()].filter((id) => !covered.has(id)).sort((a, b) => counts.get(b) - counts.get(a))) {
    console.log(`  ${groupID}\t${counts.get(groupID)}\t${sde.groupName(groupID)}${excluded.has(groupID) ? "\t(excluded)" : ""}`);
  }
}
