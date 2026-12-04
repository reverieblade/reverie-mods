"use strict";

// The mod's settings: server/defaults.json, then the launcher's Configure form (preferences.json
// in the mod folder). Each file is read again when its mtime changes, so an edit applies within a
// second.

const fs = require("fs");
const path = require("path");

const MOD_DIR = path.join(__dirname, "..", "..");
const FILES = [path.join(MOD_DIR, "server", "defaults.json"), path.join(MOD_DIR, "preferences.json")];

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

// The burn asks for settings on every ship's every tick, so the files are looked at once a second.
let merged = null;
let mergedAt = 0;
function current() {
  const now = Date.now();
  if (merged && now - mergedAt < 1000) return merged;
  const out = {};
  for (const file of FILES) Object.assign(out, readByMtime(file));
  merged = out;
  mergedAt = now;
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

module.exports = { current, number, flag };
