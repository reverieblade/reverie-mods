"use strict";
// The client patch in one call, for the CLI (`cli.js client ...`) and the launcher's
// reverie-client package helper: compose the installed mods' type layer, save it where the server
// reads it, and write it into the client (or take it out).

const fs = require("fs");
const path = require("path");
const compose = require("./compose");
const patch = require("./patch");
const handoff = require("./handoff");
const { findClientTq, clientIsRunning } = require("./resfiles");
const paths = require("../lib/paths");
const display = require("./display");

// The fullscreen fix (client/display.js) is a Windows setting beside the client patch. It never
// stops a patch or a check.
function fixFullscreen(client, options) {
  try { return display.ensure(client, options); } catch (error) { return []; }
}

function composeOrThrow() {
  // On the Docker backend the game tables are in the container, so the server composes the layer
  // and this side takes the one it published (client/handoff.js).
  if (paths.handoff && !paths.inContainer) return handoff.readLayer();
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
  fixFullscreen(client, { dryRun, log });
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
    if (!dryRun && paths.handoff && handoff.shareLedger()) askServerToReload();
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
  try { display.clear(client, { dryRun }); } catch (error) { /* a Windows setting, never a reason to fail a restore */ }
  if (!dryRun) askServerToReload();
  // An older helper fails the whole restore over a line that was left alone, see olderHelper.
  if (olderHelper && out.left.length) { log(`Left alone: ${out.left.join(", ")}.`); return { tq: client, ...out, left: [] }; }
  return { tq: client, ...out };
}

// Whether the client has exactly the layer the installed mods compose to now.
function check({ tq } = {}) {
  const client = findClientTq({ explicit: tq, repoRoot: paths.repoRoot });
  if (!client) return { ok: false, reason: "no EVE client found" };
  // Every launch checks the client first, so a launcher profile made since the last patch is covered.
  fixFullscreen(client);
  let layer;
  try { layer = composeOrThrow().layer; } catch (error) { return { ok: false, tq: client, reason: error.message }; }
  const { sha256 } = require("./resfiles");
  const layerSha256 = sha256(compose.serialize(layer));
  const state = patch.status({ tq: client, layerSha256 });
  const needed = layer.types.length + layer.typeEdits.length + layer.blueprints.length + layer.blueprintEdits.length +
    layer.groups.length + layer.attributes.length + layer.icons.length + Object.keys(layer.messages).length +
    (layer.scripts || []).length > 0;
  if (!needed && !state.installed) return { ok: true, tq: client, layerSha256, reason: "no mod changes the client", mods: layer.mods, state };
  if (state.matchesLayer) {
    // A Core update replaces the handoff folder, so the server is given the ledger again here.
    if (paths.handoff && !paths.inContainer && handoff.shareLedger()) askServerToReload();
    return { ok: true, tq: client, layerSha256, reason: "the client has the current layer", mods: layer.mods, state };
  }
  const reason = !state.installed ? "the client is not patched"
    : state.error ? state.error
    : !state.inPlace ? "some of Reverie's files in the client were put back or replaced by another tool"
    : "the installed mods changed since the client was patched";
  return { ok: false, tq: client, layerSha256, reason, mods: layer.mods, state };
}

// Asks a running game server to take the layer the client now has: its game thread and workers
// watch _local/reverie/reload.json by mtime, and `typeLayer: true` drops the cached static tables
// and the item type index (lib/typeLayer.js applyLive). With no server running nothing reads it.
// On the Docker backend the ledger goes to the server first, through mods/ (client/handoff.js).
function askServerToReload() {
  if (paths.handoff) handoff.shareLedger();
  require("../lib/reloadRequest").write({ mods: [], typeLayer: true });
}

// Reverie Client Data 0.1.2 and older refuse a client whose receipt was written from another
// EveJS folder or names another client folder, and fail a restore that left a line alone. The
// launcher runs that older helper before it replaces it, so the refusal would block the update
// that removes it. True when such a helper loaded this file.
const olderHelper = (() => {
  try {
    const main = require.main && require.main.filename;
    if (!main || path.basename(main) !== "helper.js") return false;
    const manifest = JSON.parse(fs.readFileSync(path.join(path.dirname(main), "evejs-launcher.mod.json"), "utf8").replace(/^﻿/, ""));
    if (manifest.id !== "reverie-client") return false;
    const [major, minor, fix] = String(manifest.version).split(".").map(Number);
    return major === 0 && (minor < 1 || (minor === 1 && fix < 3));
  } catch (error) { return false; }
})();

// For an older helper, the receipt the client carries is taken over before the helper reads it,
// the way Reverie Client Data 0.1.3 does it in its own readReceipt. A patch whose record cannot
// be found is left for the helper to refuse.
function takeOverReceiptForOlderHelper() {
  const at = process.argv.indexOf("--request");
  if (at < 0) return;
  const request = JSON.parse(fs.readFileSync(process.argv[at + 1], "utf8").replace(/^﻿/, ""));
  const clientRoot = request && request.runtime && request.runtime.clientRoot;
  const identity = request && request.mod && request.mod.identity;
  if (!clientRoot || !identity) return;
  const file = path.join(clientRoot, "_local", "mod-receipts", "reverie-client.json");
  if (!fs.existsSync(file)) return;
  let receipt = null;
  try { receipt = JSON.parse(fs.readFileSync(file, "utf8").replace(/^﻿/, "")); } catch (error) { receipt = null; }
  if (receipt && receipt.schemaVersion === 1 && receipt.modIdentity === identity && receipt.clientRoot === clientRoot) return;
  let adopted = false;
  if (receipt && receipt.schemaVersion === 1 && receipt.state !== "restored") {
    const fromRoot = String(receipt.modIdentity || "").split("|")[0];
    const copyOf = receipt.clientRoot && sameFolder(receipt.clientRoot, clientRoot) ? null : receipt.clientRoot;
    adopted = adoptClient({ tq: clientRoot, fromRoot, copyOf });
    if (!adopted && clientHasPatch(clientRoot) !== false) return;
  }
  if (!adopted) { fs.rmSync(file, { force: true }); return; }
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, JSON.stringify({ ...receipt, modIdentity: identity, clientRoot, adopted: true, at: new Date().toISOString() }, null, 2));
  fs.renameSync(temp, file);
}
if (olderHelper) { try { takeOverReceiptForOlderHelper(); } catch (error) { /* the helper gives its own reason */ } }

module.exports = { install, remove, check, adoptClient, clientHasPatch, leaveOtherClient, askServerToReload };
