"use strict";

// The parts each pilot has learned (doc/REVERIE_AMMO.md "Schematics"), in
// _local/reverie-field-ammo/pilots.json:
//   { "<characterID>": { known: ["projectile.cartridge.F", ...], learnedAt: { "<key>": ms } } }
// Kept on globalThis so a hot reload keeps the loaded file, and written whole (temp file, then
// rename) on every change. The file is read again when its mtime changes, so an admin can grant or
// take back a part on a running server. A file that cannot be read is never written over.

const fs = require("fs");
const path = require("path");

const STATE_KEY = Symbol.for("reverie.fieldAmmo.pilots");
const shared = globalThis[STATE_KEY] || (globalThis[STATE_KEY] = { pilots: null, dir: null, mtime: 0, unreadable: false });

function setDir(dir) {
  if (dir && dir !== shared.dir) {
    shared.dir = dir;
    shared.pilots = null;
    shared.mtime = 0;
  }
}

function file() {
  if (!shared.dir) throw new Error("reverie-field-ammo pilots used before init");
  return path.join(shared.dir, "pilots.json");
}
function fileMtime() {
  try { return fs.statSync(file()).mtimeMs; } catch (_) { return 0; }
}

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
    shared.unreadable = String((error && error.message) || error);
    if (!shared.pilots) shared.pilots = {};
  }
  return shared.pilots;
}

function save() {
  if (!shared.pilots) return;
  if (shared.unreadable) throw new Error(`pilots.json could not be read (${shared.unreadable}), so it was not written over; fix or remove the file`);
  const target = file();
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const temp = `${target}.${process.pid}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(shared.pilots, null, 1));
  fs.renameSync(temp, target);
  shared.mtime = fileMtime();
}

const idOf = (characterID) => String(Number(characterID) || 0);

function known(characterID) {
  const record = all()[idOf(characterID)];
  return Array.isArray(record && record.known) ? record.known : [];
}
const knows = (characterID, key) => known(characterID).includes(String(key));

// False when the pilot already knows it. If the file cannot be written the pilot does not learn it
// either, and the error goes to the caller.
function learn(characterID, key, now = Date.now()) {
  if (knows(characterID, key)) return false;
  const pilots = all();
  const record = pilots[idOf(characterID)] || (pilots[idOf(characterID)] = { known: [], learnedAt: {} });
  record.known = [...(Array.isArray(record.known) ? record.known : []), String(key)];
  record.learnedAt = { ...(record.learnedAt || {}), [key]: now };
  try {
    save();
  } catch (error) {
    forgetInMemory(record, key);
    throw error;
  }
  return true;
}

function forgetInMemory(record, key) {
  record.known = (record.known || []).filter((entry) => entry !== String(key));
  if (record.learnedAt) delete record.learnedAt[key];
}

// Takes back a part learned a moment ago, when the schematic could not be used up after all.
function forget(characterID, key) {
  const record = all()[idOf(characterID)];
  if (!record) return;
  forgetInMemory(record, key);
  save();
}

module.exports = { setDir, all, save, known, knows, learn, forget, _shared: shared };
