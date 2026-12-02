"use strict";

// Pilot skills while a bot serves as a wingman.
//
// The user's rule (2026-11-28): for now every wingman flies as a pilot with every skill at V, so a
// fitted ship flies the same whoever is aboard. The level is the pilotSkillLevel setting (0 switches
// this off). At hire the bot's own skills are saved to _local/reverie-wingmen/skills/<botID>.json
// and every published skill is raised to that level. Dismissing puts the saved skills back, so the
// bot goes home to the bot economy as the pilot it was.
//
// A skill already above the setting is never lowered, and a snapshot that exists is never
// overwritten, so granting twice (a reload, a second hire after a crash) keeps the bot's true skills.

const fs = require("fs");
const path = require("path");

let host = { require: (target) => { throw new Error(`not bound: ${target}`); }, log: () => {} };
function bind(binding) { host = binding; }
const skillState = () => host.require("services/skills/skillState");

const toInt = (value, fallback = 0) => {
  const n = Math.trunc(Number(value));
  return Number.isFinite(n) ? n : fallback;
};

let dir = null;
function setDir(stateDir) { dir = stateDir ? path.join(stateDir, "skills") : null; }
const fileFor = (botID) => (dir ? path.join(dir, `${toInt(botID)}.json`) : null);

function hasSnapshot(botID) {
  const file = fileFor(botID);
  return Boolean(file && fs.existsSync(file));
}

function saveSnapshot(botID) {
  const file = fileFor(botID);
  if (!file || fs.existsSync(file)) return true;
  const records = skillState().getCharacterBaseSkills(toInt(botID)) || [];
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.tmp`;
  fs.writeFileSync(temp, JSON.stringify({ version: 1, botID: toInt(botID), savedAt: Date.now(), records }, null, 2));
  fs.renameSync(temp, file);
  return true;
}

function evict(botID) {
  try { skillState().evictCachedCharacterSkillMap(toInt(botID)); } catch (_) { /* no cache to clear */ }
}

// Raises every published skill to the setting's level. Returns the number of skills changed.
function grant(botID, level) {
  const target = Math.max(0, Math.min(5, toInt(level)));
  if (!target) return 0;
  saveSnapshot(botID);
  const state = skillState();
  const have = new Map((state.getCharacterBaseSkills(toInt(botID)) || []).map((record) => [toInt(record.typeID), toInt(record.skillLevel)]));
  const raise = (state.getPublishedSkillTypes() || [])
    .map((type) => toInt(type && type.typeID))
    .filter((typeID) => typeID > 0 && (have.get(typeID) || 0) < target);
  if (!raise.length) return 0;
  state.grantCharacterSkillTypes(toInt(botID), raise, target);
  evict(botID);
  return raise.length;
}

// Puts the bot's own skills back and removes the snapshot.
function restore(botID) {
  const file = fileFor(botID);
  if (!file || !fs.existsSync(file)) return false;
  let saved;
  try {
    saved = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    host.log(`skills snapshot for ${botID} could not be read: ${error && error.message}`);
    return false;
  }
  const result = skillState().replaceCharacterSkillRecords(toInt(botID), Array.isArray(saved.records) ? saved.records : []);
  if (result && result.success === false) {
    host.log(`skills for ${botID} could not be put back: ${result.errorMsg}`);
    return false;
  }
  evict(botID);
  fs.unlinkSync(file);
  return true;
}

module.exports = { bind, setDir, grant, restore, hasSnapshot };
