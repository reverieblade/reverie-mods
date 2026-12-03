"use strict";
// The type layer and the client patch's ledger, passed between the game server and the launcher
// on the Docker backend.
//
// On Native, one folder holds both sides: the launcher's Reverie Client Data helper composes the
// layer from the static game tables in _local/gameStore, patches the client, and leaves the layer
// and the ledger in _local/reverie for the server to read. With Docker the server runs in a
// container. Its game tables and data root are in a Docker volume that the helper, on the host,
// cannot reach, and the server cannot see the host's _local. The one folder both sides can reach
// is mods/, which the launcher mounts into the container at /app/mods. So:
//
//   the server   composes the layer as it starts (it has the tables) and puts a copy here;
//   the helper   reads that layer, patches the client, and puts the ledger here with a reload
//                request, so the running server turns the layer on within a few seconds.
//
// The folder is mods/reverie-core/_handoff. A Core update replaces it, and both sides write it
// again: the server at its next start, the helper at the next client launch.

const fs = require("fs");
const path = require("path");
const paths = require("../lib/paths");

const LAYER = () => path.join(paths.handoffDir, "typeLayer.json");
const LEDGER = () => path.join(paths.handoffDir, "clientPatch.json");
const PROBLEM = () => path.join(paths.handoffDir, "composeErrors.json");

function writeAtomic(file, bytes) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, bytes);
  fs.renameSync(temp, file);
}

// The installed mods a layer was composed for, as one comparable string.
const modKeys = (mods) => (mods || []).map((mod) => `${String(mod.id).toLowerCase()}@${mod.version || ""}`).sort().join(",");
const installedKeys = () => modKeys(require("./compose").layerMods().mods);

// Sleeps the helper's thread; the helper has nothing else to do while it waits.
function pause(ms) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }

// Server side, in the container's game thread before any table loads: compose the layer of the
// installed mods, save it where the server reads it and put a copy in the handoff folder. Returns
// one line for the log.
function publish() {
  const compose = require("./compose");
  const result = compose.compose();
  if (result.errors.length) {
    let mods = null;
    try { mods = installedKeys(); } catch (_) { /* the helper then takes the errors as current */ }
    try { writeAtomic(PROBLEM(), `${JSON.stringify({ at: new Date().toISOString(), mods, errors: result.errors }, null, 2)}\n`); } catch (_) { /* reported below */ }
    try { fs.rmSync(LAYER(), { force: true }); } catch (_) { /* nothing to take away */ }
    return `the type layer could not be composed, so the mods' items stay off: ${result.errors.join("; ")}`;
  }
  compose.save(result.layer);
  const bytes = compose.serialize(result.layer);
  if (!fs.existsSync(LAYER()) || !fs.readFileSync(LAYER()).equals(bytes)) writeAtomic(LAYER(), bytes);
  fs.rmSync(PROBLEM(), { force: true });
  return `composed the type layer of ${result.layer.mods.map((m) => m.id).join(", ") || "no mods"} for the launcher`;
}

// What the handoff folder holds now: { layer } for a layer of the installed mods, { stale: true }
// for one composed before a mod was added, removed or updated, or null for none. Compose errors of
// the installed mods throw.
function readOnce(wanted) {
  if (fs.existsSync(PROBLEM())) {
    let problem = {};
    try { problem = JSON.parse(fs.readFileSync(PROBLEM(), "utf8")) || {}; } catch (_) { /* the general reason */ }
    if (!problem.mods || problem.mods === wanted) {
      const error = new Error("The game server could not compose the installed mods' items:");
      error.lines = Array.isArray(problem.errors) && problem.errors.length ? problem.errors : ["see the game server's log"];
      throw error;
    }
    return { stale: true };
  }
  if (!fs.existsSync(LAYER())) return null;
  const layer = JSON.parse(fs.readFileSync(LAYER()).toString("utf8"));
  return modKeys(layer.mods) === wanted ? { layer } : { stale: true };
}

// Helper side: the layer the server composed, as compose.compose() would give it here. When the
// layer there was composed for other mods, the server has not started since the mods changed, or
// is starting now. Before a launch the launcher has usually just restarted it, so the helper
// waits up to REVERIE_HANDOFF_WAIT_MS (set by Client Data's verify) for the new layer, and only
// once in a process, since verify can ask twice.
function readLayer() {
  const wanted = installedKeys();
  const until = Date.now() + (Number(process.env.REVERIE_HANDOFF_WAIT_MS) || 0);
  for (;;) {
    const found = readOnce(wanted);
    if (found && found.layer) return { layer: found.layer, notes: [] };
    if (Date.now() >= until) {
      process.env.REVERIE_HANDOFF_WAIT_MS = "0";
      const message = found
        ? "The game server has not started since the Reverie mods changed, so it has not composed their items yet. Start the game server, then launch the client again."
        : "The game server has not composed the installed mods' items yet. Start the game server, then launch the client again.";
      throw Object.assign(new Error(message), { notComposed: true });
    }
    pause(Math.min(1000, Math.max(0, until - Date.now())));
  }
}

// Helper side, after every patch or restore, and at each launch in case a Core update took the
// folder away: the server reads the ledger from here. True when the copy here changed.
function shareLedger() {
  const own = require("./patch").LEDGER_FILE();
  const there = LEDGER();
  if (fs.existsSync(own)) {
    const bytes = fs.readFileSync(own);
    if (fs.existsSync(there) && fs.readFileSync(there).equals(bytes)) return false;
    writeAtomic(there, bytes);
    return true;
  }
  if (!fs.existsSync(there)) return false;
  fs.rmSync(there, { force: true });
  return true;
}

module.exports = { LAYER, LEDGER, PROBLEM, publish, readLayer, shareLedger, modKeys };
