"use strict";

// What each pilot has learned (doc/REVERIE_MODIFICATIONS.md "Learning"), in
// _local/reverie-modifications/pilots.json:
//   { "<characterID>": { known: { "<family key>": [tiers] }, learnedAt: { "<key>:<tier>": ms }, modified: n } }
// Kept on globalThis so a hot reload keeps the loaded file, and written whole (temp file, then
// rename) on every change, since learning is rare. The file is read again when its mtime
// changes, so an admin can edit it (to grant or take back a schematic) on a running server.

const fs = require("fs");
const path = require("path");

const STATE_KEY = Symbol.for("reverie.modifications.pilots");
const shared = globalThis[STATE_KEY] || (globalThis[STATE_KEY] = { pilots: null, dir: null, mtime: 0 });

function setDir(dir) {
  if (dir && dir !== shared.dir) {
    shared.dir = dir;
    shared.pilots = null;
    shared.mtime = 0;
  }
}

function fileMtime() {
  try {
    return fs.statSync(file()).mtimeMs;
  } catch (_) {
    return 0;
  }
}

function file() {
  if (!shared.dir) throw new Error("reverie-modifications pilots used before init");
  return path.join(shared.dir, "pilots.json");
}

// A file that exists but cannot be read or parsed (a hand edit gone wrong, a file another
// program holds open) is never written over: the last good copy stays in use, `unreadable` is
// set, and save() refuses until the file reads again, so no pilot's schematics are lost to it.
function all() {
  const mtime = fileMtime();
  if (shared.pilots && mtime === (shared.mtime || 0)) return shared.pilots;
  if (mtime === 0) {
    shared.mtime = 0;
    shared.unreadable = false;
    if (!shared.pilots) shared.pilots = {};
    return shared.pilots;
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(file(), "utf8").replace(/^﻿/, ""));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("pilots.json is not an object");
    shared.pilots = parsed;
    shared.mtime = mtime;
    shared.unreadable = false;
  } catch (error) {
    shared.unreadable = String(error && error.message || error);
    if (!shared.pilots) shared.pilots = {};
  }
  return shared.pilots;
}

function save() {
  if (!shared.pilots) return;
  if (shared.unreadable) {
    throw new Error(`pilots.json could not be read (${shared.unreadable}), so it was not written over; fix or remove the file`);
  }
  const target = file();
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const temp = `${target}.${process.pid}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(shared.pilots, null, 1));
  fs.renameSync(temp, target);
  shared.mtime = fileMtime();
}

function pilot(characterID) {
  const pilots = all();
  const key = String(Number(characterID) || 0);
  if (!pilots[key]) pilots[key] = { known: {}, learnedAt: {}, modified: 0 };
  const record = pilots[key];
  record.known = record.known || {};
  record.learnedAt = record.learnedAt || {};
  return record;
}

function knows(characterID, familyKey, tier) {
  const record = all()[String(Number(characterID) || 0)];
  const tiers = record && record.known && record.known[familyKey];
  return Array.isArray(tiers) && tiers.includes(Number(tier));
}

function known(characterID) {
  const record = all()[String(Number(characterID) || 0)];
  return (record && record.known) || {};
}

// Returns false when the pilot already knows it. If the file cannot be written, the pilot does
// not learn it either, and the error goes to the caller.
function learn(characterID, familyKey, tier, now = Date.now()) {
  if (knows(characterID, familyKey, tier)) return false;
  const record = pilot(characterID);
  record.known[familyKey] = [...(Array.isArray(record.known[familyKey]) ? record.known[familyKey] : []), Number(tier)]
    .sort((a, b) => a - b);
  record.learnedAt[`${familyKey}:${tier}`] = now;
  try {
    save();
  } catch (error) {
    forgetInMemory(record, familyKey, tier);
    throw error;
  }
  return true;
}

function forgetInMemory(record, familyKey, tier) {
  const tiers = (record.known[familyKey] || []).filter((entry) => entry !== Number(tier));
  if (tiers.length) record.known[familyKey] = tiers;
  else delete record.known[familyKey];
  delete record.learnedAt[`${familyKey}:${tier}`];
}

// Takes back a schematic learned a moment ago, when the item could not be used up after all.
function forget(characterID, familyKey, tier) {
  const record = all()[String(Number(characterID) || 0)];
  if (!record || !record.known) return;
  forgetInMemory(record, familyKey, tier);
  save();
}

// A count shown nowhere that matters, so a failed write is only logged by the caller.
function noteModified(characterID) {
  const record = pilot(characterID);
  record.modified = (Number(record.modified) || 0) + 1;
  save();
}

module.exports = { setDir, all, save, pilot, knows, known, learn, forget, noteModified, _shared: shared };
