"use strict";
// The client patch in one call, for the CLI (`cli.js client ...`) and the launcher's
// reverie-client package helper: compose the installed mods' type layer, save it where the server
// reads it, and write it into the client (or take it out).

const fs = require("fs");
const path = require("path");
const compose = require("./compose");
const patch = require("./patch");
const { findClientTq, clientIsRunning } = require("./resfiles");
const paths = require("../lib/paths");

function composeOrThrow() {
  const result = compose.compose();
  if (result.errors.length) {
    // With no tables to check against, every other complaint is a symptom of that.
    const tables = result.errors.find((line) => line.startsWith("EveJS has not built its static game tables"));
    if (tables) throw new Error(tables);
    const error = new Error(`The installed mods' type layers do not fit together:\n${result.errors.join("\n")}`);
    error.lines = result.errors;
    throw error;
  }
  return result;
}

const sameFolder = (a, b) => path.resolve(String(a)).toLowerCase() === path.resolve(String(b)).toLowerCase();

function setLedgerAside() {
  const file = patch.LEDGER_FILE();
  if (fs.existsSync(file)) fs.renameSync(file, file.replace(/\.json$/, ".previous.json"));
}

// Reverie keeps one client patched. When the ledger names another client folder (the player
// moved to a new client build, or picked another copy in the launcher), that client gets its own
// files back here, so the player never has to restore it by hand. A folder that is gone has
// nothing to put back, and its ledger is set aside. Returns one line saying what was done, or "".
function leaveOtherClient(client, { dryRun = false, log = () => {} } = {}) {
  const ledger = patch.readLedger();
  if (!ledger || !ledger.client || sameFolder(ledger.client, client)) return "";
  const other = ledger.client;
  if (!fs.existsSync(path.join(other, "resfileindex.txt"))) {
    if (!dryRun) setLedgerAside();
    return `${other} is no longer there, so the record of its patch was set aside.`;
  }
  patch.restore({ tq: other, dryRun, log });
  return `${other} has its own files back.`;
}

// A client that carries a Reverie patch this install has no ledger for. The player installed a
// new EveJS beside the old one and kept the client, or copied, moved or renamed a patched client
// folder (`copyOf` is the folder the patch was made in). The ledger is taken over from the copy
// the client carries, from the EveJS folder that made the patch, or from this install's ledger
// for the folder it was copied from, whichever is newest and fits the client's index lines. From
// then on this install can update or remove the patch. True when it holds the ledger.
function adoptClient({ tq, fromRoot, copyOf, log = () => {} } = {}) {
  const client = findClientTq({ explicit: tq, repoRoot: paths.repoRoot });
  if (!client) return false;
  const madeFor = (ledger) => ledger.client && (sameFolder(ledger.client, client) || (copyOf && sameFolder(ledger.client, copyOf)));
  const read = (file, anyFolder) => {
    try {
      const ledger = JSON.parse(fs.readFileSync(file, "utf8").replace(/^﻿/, ""));
      return ledger && ledger.resources && (anyFolder || madeFor(ledger)) && patch.fits(ledger, client) ? ledger : null;
    } catch (error) { return null; }
  };
  // The copy inside the client folder describes that folder wherever it was made.
  const carried = patch.clientLedgerFile(client);
  const found = [{ file: carried, ledger: read(carried, true) }];
  if (fromRoot && !sameFolder(fromRoot, paths.repoRoot)) {
    const file = path.join(String(fromRoot), "_local", "reverie", "clientPatch.json");
    found.push({ file, ledger: read(file, false), otherRoot: true });
  }
  const own = patch.readLedger();
  const ownHere = Boolean(own && own.client && sameFolder(own.client, client));
  if (own && !ownHere && madeFor(own) && patch.fits(own, client)) found.push({ file: null, ledger: own });
  let best = null;
  for (const entry of found) {
    if (entry.ledger && (!best || String(entry.ledger.appliedAt) > String(best.ledger.appliedAt))) best = entry;
  }
  if (ownHere && (!best || String(own.appliedAt) >= String(best.ledger.appliedAt))) return true;
  if (!best) return false;
  const adopted = { ...best.ledger, client };
  // One client stays patched: the folder this install patched before gets its own files back.
  if (own && !ownHere) leaveOtherClient(client, { log });
  const text = `${JSON.stringify(adopted, null, 2)}\n`;
  fs.mkdirSync(paths.reverieDir, { recursive: true });
  fs.writeFileSync(patch.LEDGER_FILE(), text);
  patch.writeClientLedger(client, text);
  // The EveJS folder that made the patch in this same client folder no longer owns it.
  if (best.otherRoot && sameFolder(best.ledger.client, client)) fs.rmSync(best.file, { force: true });
  log(`Took over the client patch made in ${best.ledger.client}.`);
  return true;
}

// Whether the client still has a file Reverie wrote, by the ledger copy it carries: false when
// it has that copy and none of its patched lines is in the index any more, null when it carries
// no copy to tell by.
function clientHasPatch(tq) {
  let ledger;
  try { ledger = JSON.parse(fs.readFileSync(patch.clientLedgerFile(tq), "utf8").replace(/^﻿/, "")); } catch (error) { return null; }
  if (!ledger || !ledger.resources) return null;
  const { Indexes } = require("./resfiles");
  let indexes;
  try { indexes = new Indexes(tq); } catch (error) { return null; }
  return Object.entries(ledger.resources).some(([resource, entry]) => indexes.find(resource) === entry.patched);
}

// { tq, layer, saved, ledger, unchanged, notes, moved }
function install({ tq, languages, dryRun = false, log = () => {} } = {}) {
  const client = findClientTq({ explicit: tq, repoRoot: paths.repoRoot });
  if (!client) throw new Error("No EVE client found. Give its tq folder with --client, or set REVERIE_CLIENT_TQ.");
  const { layer, notes } = composeOrThrow();
  for (const note of notes) log(`note: ${note}`);
  const moved = leaveOtherClient(client, { dryRun, log });
  if (moved) log(moved);
  const bytes = compose.serialize(layer);
  const { sha256 } = require("./resfiles");
  const layerSha256 = sha256(bytes);
  const previous = patch.readLedger();
  const wantedLanguages = languages && languages.length ? languages : (previous && previous.languages) || ["en-us"];
  const before = patch.status({ tq: client, layerSha256 });
  if (before.matchesLayer && JSON.stringify(previous.languages) === JSON.stringify(wantedLanguages)) {
    if (!dryRun) compose.save(layer);
    log(`The client already has this layer (${layer.mods.map((m) => m.id).join(", ") || "no mods"}).`);
    return { tq: client, layer, layerSha256, ledger: previous, unchanged: true, notes, moved };
  }
  if (!dryRun && clientIsRunning(client)) throw new Error("The EVE client is running; close every client first.");
  log(`Patching ${client} with ${layer.mods.map((m) => `${m.id} ${m.version}`).join(", ") || "no mods"}:`);
  const built = patch.plan({ tq: client, layer, layerSha256, languages: wantedLanguages });
  const ledger = patch.apply(built, { dryRun, log });
  // The layer is saved after the client has it, so the server never turns on a layer the client lacks.
  const saved = dryRun ? null : compose.save(layer);
  if (!dryRun) askServerToReload();
  return { tq: client, layer, layerSha256, ledger, saved, unchanged: false, notes, moved };
}

function remove({ tq, dryRun = false, log = () => {} } = {}) {
  const ledger = patch.readLedger();
  const client = tq ? findClientTq({ explicit: tq }) : ledger ? ledger.client : findClientTq({ repoRoot: paths.repoRoot });
  if (!ledger) { log("Reverie has not patched a client."); return { tq: client, restored: 0, left: [] }; }
  // The patch is in another client folder than the one asked about: that is the one to put back.
  if (client && ledger.client && !sameFolder(ledger.client, client)) {
    const moved = leaveOtherClient(client, { dryRun, log });
    if (!dryRun) askServerToReload();
    return { tq: client, restored: 0, left: [], moved };
  }
  const out = patch.restore({ tq: client, dryRun, log });
  if (!dryRun) askServerToReload();
  return { tq: client, ...out };
}

// Whether the client has exactly the layer the installed mods compose to now.
function check({ tq } = {}) {
  const client = findClientTq({ explicit: tq, repoRoot: paths.repoRoot });
  if (!client) return { ok: false, reason: "no EVE client found" };
  let layer;
  try { layer = composeOrThrow().layer; } catch (error) { return { ok: false, tq: client, reason: error.message }; }
  const { sha256 } = require("./resfiles");
  const layerSha256 = sha256(compose.serialize(layer));
  const state = patch.status({ tq: client, layerSha256 });
  const needed = layer.types.length + layer.typeEdits.length + layer.blueprints.length + layer.blueprintEdits.length +
    layer.groups.length + layer.attributes.length + layer.icons.length + Object.keys(layer.messages).length +
    (layer.scripts || []).length > 0;
  if (!needed && !state.installed) return { ok: true, tq: client, layerSha256, reason: "no mod changes the client", mods: layer.mods, state };
  if (state.matchesLayer) return { ok: true, tq: client, layerSha256, reason: "the client has the current layer", mods: layer.mods, state };
  const reason = !state.installed ? "the client is not patched"
    : state.error ? state.error
    : !state.inPlace ? "some of Reverie's files in the client were put back or replaced by another tool"
    : "the installed mods changed since the client was patched";
  return { ok: false, tq: client, layerSha256, reason, mods: layer.mods, state };
}

// Asks a running game server to take the layer the client now has: its game thread and workers
// watch _local/reverie/reload.json by mtime, and `typeLayer: true` drops the cached static tables
// and the item type index (lib/typeLayer.js applyLive). With no server running nothing reads it.
function askServerToReload() {
  fs.mkdirSync(paths.reverieDir, { recursive: true });
  const file = path.join(paths.reverieDir, "reload.json");
  fs.writeFileSync(`${file}.tmp`, `${JSON.stringify({ mods: [], typeLayer: true, at: new Date().toISOString() }, null, 2)}\n`);
  fs.renameSync(`${file}.tmp`, file);
}

module.exports = { install, remove, check, adoptClient, clientHasPatch, leaveOtherClient, askServerToReload };
