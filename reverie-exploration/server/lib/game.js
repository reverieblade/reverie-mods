"use strict";

// How Reverie's Exploration reaches the game and its own settings.
//
// game(relative) is a game module under server/src, looked up at each use so a hot reload of a
// game file reaches the mod. Reverie's core knows where server/src is in this installation.
//
// setting(key) reads the player's settings: preferences.json in the mod folder (the launcher's
// Configure form writes it), then server/defaults.json. Both are read again whenever they
// change, so a saved setting applies without a restart.

const fs = require("fs");
const path = require("path");

const MOD_ID = "reverie-exploration";
const CORE_PATHS = path.join(__dirname, "..", "..", "..", "reverie-core", "lib", "paths");

function paths() {
  const core = globalThis[Symbol.for("reverie.core")];
  return core && core.paths ? core.paths : require(CORE_PATHS);
}

// The core names <name>.js; a game module that is a folder (utils/logger is utils/logger/index.js)
// is found by its index.js.
function game(relative) {
  const file = paths().resolveTarget(relative);
  if (!fs.existsSync(file)) {
    const index = path.join(file.replace(/\.js$/, ""), "index.js");
    if (fs.existsSync(index)) return require(index);
  }
  return require(file);
}

function tryGame(relative) {
  try {
    return game(relative);
  } catch (_) {
    return null;
  }
}

function readJsonByMtime(file, cache) {
  let mtimeMs = 0;
  try {
    mtimeMs = fs.statSync(file).mtimeMs;
  } catch (_) {
    cache.mtimeMs = 0;
    cache.values = {};
    return cache.values;
  }
  if (mtimeMs !== cache.mtimeMs) {
    try {
      const parsed = JSON.parse(fs.readFileSync(file, "utf8").replace(/^﻿/, ""));
      cache.values = parsed && typeof parsed === "object" ? parsed : {};
    } catch (_) {
      // a half-written file keeps the values read before it
    }
    cache.mtimeMs = mtimeMs;
  }
  return cache.values;
}

const PREFERENCES_FILE = path.join(__dirname, "..", "..", "preferences.json");
const DEFAULTS_FILE = path.join(__dirname, "..", "defaults.json");
const preferenceCache = { mtimeMs: -1, values: {} };
const defaultCache = { mtimeMs: -1, values: {} };

function setting(key) {
  const preferences = readJsonByMtime(PREFERENCES_FILE, preferenceCache);
  if (Object.prototype.hasOwnProperty.call(preferences, key)) return preferences[key];
  return readJsonByMtime(DEFAULTS_FILE, defaultCache)[key];
}

function number(key, fallback, low = -Infinity, high = Infinity) {
  const value = Number(setting(key));
  return Number.isFinite(value) ? Math.min(high, Math.max(low, value)) : fallback;
}

function flag(key, fallback) {
  const value = setting(key);
  if (value === undefined || value === null) return fallback;
  return !["0", "false", "off", "no"].includes(String(value).trim().toLowerCase());
}

// This mod's part of the composed type layer, while the core has the layer on (it is on only
// when the client was patched with it), or null. Without it the server knows none of the mod's
// types, so nothing here may make or drop them.
function layerData() {
  const core = globalThis[Symbol.for("reverie.core")];
  const layer = core && core.typeLayer && typeof core.typeLayer.layer === "function" ? core.typeLayer.layer() : null;
  return layer && layer.clientData ? layer.clientData[MOD_ID] || null : null;
}

function log() {
  return tryGame("utils/logger") || console;
}

const toInt = (value, fallback = 0) => {
  const n = Math.trunc(Number(value));
  return Number.isFinite(n) ? n : fallback;
};

// The mod's API object from Reverie's core, kept by server/index.js so the libraries can reach
// other mods' services.
const API_KEY = Symbol.for("reverie.exploration.api");
const api = () => globalThis[API_KEY] || null;
function service(name, version) {
  const host = api();
  try {
    return host ? host.use(name, version) || null : null;
  } catch (_) {
    return null;
  }
}

// The mod's own folder for what it saves: <_local>/reverie-exploration.
function stateFile(name) {
  return path.join(paths().localDir, MOD_ID, name);
}

function readState(file) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (_) {
    return {};
  }
}

function writeState(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(value));
  fs.renameSync(temporary, file);
}

// A seeded stream of numbers in [0, 1), the same for the same text on every server and at
// every start, so a planet's traits and a survey's observation never change.
function seeded(text) {
  let h = 1779033703 ^ String(text).length;
  for (let i = 0; i < String(text).length; i += 1) {
    h = Math.imul(h ^ String(text).charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let a = (Math.imul(h ^ (h >>> 16), 2246822507) ^ Math.imul(h ^ (h >>> 13), 3266489909)) >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sessionOf(characterID) {
  try {
    const sessions = game("services/chat/sessionRegistry");
    return typeof sessions.findSessionByCharacterID === "function" ? sessions.findSessionByCharacterID(toInt(characterID)) || null : null;
  } catch (_) {
    return null;
  }
}

// A short notice on the pilot's screen.
function notify(session, text) {
  if (!session || typeof session.sendNotification !== "function") return;
  try {
    session.sendNotification("OnRemoteMessage", "clientID", ["CustomNotify", { type: "dict", entries: [["notify", text]] }]);
  } catch (_) { /* no client */ }
}

module.exports = {
  MOD_ID, API_KEY, paths, game, tryGame, setting, number, flag, layerData, log, toInt, PREFERENCES_FILE,
  api, service, stateFile, readState, writeState, seeded, sessionOf, notify,
};
