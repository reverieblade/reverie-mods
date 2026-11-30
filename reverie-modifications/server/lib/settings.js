"use strict";

// The mod's switches: server/defaults.json, then the launcher's Configure form (preferences.json
// in the mod folder), then _local/reverie-modifications/settings.json. Later files win key by key,
// and each is read again when its mtime changes.

const fs = require("fs");
const path = require("path");

const MOD_DIR = path.join(__dirname, "..", "..");
const FILES = () => {
  const core = globalThis[Symbol.for("reverie.core")];
  const base = core && core.paths && core.paths.localDir
    ? core.paths.localDir
    : path.resolve(process.env.REVERIE_LOCAL_DIR || path.join(MOD_DIR, "..", "..", "_local"));
  return [
    path.join(MOD_DIR, "server", "defaults.json"),
    path.join(MOD_DIR, "preferences.json"),
    path.join(base, "reverie-modifications", "settings.json"),
  ];
};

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
  return FILES().reduce((out, file) => ({ ...out, ...readByMtime(file) }), {});
}

module.exports = { current };
