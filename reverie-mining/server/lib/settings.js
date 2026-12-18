"use strict";

// The mod's settings and data. Settings come from server/defaults.json, then the launcher's
// Configure form (preferences.json in the mod folder). The trace weights (server/weights.json)
// and the ore table (server/ores.json, written by tools/build-ores.js) are data. Each file is read
// again when its mtime changes, so an edit applies at the next mining cycle.

const fs = require("fs");
const path = require("path");

const MOD_DIR = path.join(__dirname, "..", "..");
const SERVER = path.join(MOD_DIR, "server");
const FILES = [path.join(SERVER, "defaults.json"), path.join(MOD_DIR, "preferences.json")];

const caches = new Map();
function readByMtime(file) {
  let entry = caches.get(file);
  if (!entry) {
    entry = { mtimeMs: -1, values: {} };
    caches.set(file, entry);
  }
  let mtimeMs = 0;
  try {
    mtimeMs = fs.statSync(file).mtimeMs;
  } catch (_) {
    entry.mtimeMs = 0;
    entry.values = {};
    return entry.values;
  }
  if (mtimeMs !== entry.mtimeMs) {
    try {
      const parsed = JSON.parse(fs.readFileSync(file, "utf8").replace(/^﻿/, ""));
      entry.values = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch (_) {
      // a half-written file keeps the values read before it
    }
    entry.mtimeMs = mtimeMs;
  }
  return entry.values;
}

function current() {
  const out = {};
  for (const file of FILES) Object.assign(out, readByMtime(file));
  return out;
}

function number(name, fallback) {
  const value = Number(current()[name]);
  return Number.isFinite(value) ? value : fallback;
}

function flag(name, fallback) {
  const value = current()[name];
  if (value === undefined || value === null || value === "") return fallback;
  if (typeof value === "string") return !/^(false|0|no|off)$/i.test(value.trim());
  return Boolean(value);
}

// The weights and the ore table as one object for lib/traces.js.
function data() {
  const weights = readByMtime(path.join(SERVER, "weights.json"));
  return { ...weights, ores: readByMtime(path.join(SERVER, "ores.json")) };
}

// Changes whenever any of the files changes, so a plan worked out from them can be kept until then.
function stamp() {
  current();
  data();
  return [...caches.entries()].map(([file, entry]) => `${path.basename(file)}@${entry.mtimeMs}`).sort().join("|");
}

module.exports = { current, number, flag, data, stamp };
