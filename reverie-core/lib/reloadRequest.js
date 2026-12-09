"use strict";
// Writes _local/reverie/reload.json, which the running server's game thread and worker threads
// watch by mtime: { mods: [ids to reload], typeLayer: true, market: true }.
//
// The threads look every two seconds, so a request written right after another would replace it
// before every thread had read it (a client patch followed at once by `reload <mod>` lost the
// type layer request in the game thread). A request therefore takes in the one before it while
// that one is still young. Doing a request twice is harmless: a reload and a table drop can both
// be repeated.

const fs = require("fs");
const path = require("path");
const paths = require("./paths");

const YOUNG_MS = 15000;

function previous(file, now) {
  try {
    const request = JSON.parse(fs.readFileSync(file, "utf8").replace(/^﻿/, ""));
    const at = Date.parse(request && request.at);
    if (!Number.isFinite(at) || now - at > YOUNG_MS || now < at) return null;
    return request;
  } catch (_) {
    return null;
  }
}

function merge(before, request) {
  if (!before) return { ...request };
  const mods = [...(Array.isArray(before.mods) ? before.mods : [])];
  for (const id of Array.isArray(request.mods) ? request.mods : []) {
    if (!mods.some((have) => String(have).toLowerCase() === String(id).toLowerCase())) mods.push(id);
  }
  const out = { ...before, ...request, mods };
  if (before.typeLayer === true || request.typeLayer === true) out.typeLayer = true;
  if (before.market === true || request.market === true) out.market = true;
  return out;
}

function write(request, { file = paths.reloadFile, now = Date.now() } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const out = merge(previous(file, now), request || {});
  out.at = new Date(now).toISOString();
  fs.writeFileSync(`${file}.tmp`, `${JSON.stringify(out, null, 2)}\n`);
  fs.renameSync(`${file}.tmp`, file);
  return out;
}

module.exports = { write, merge, YOUNG_MS };
