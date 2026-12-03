"use strict";

// Where things are. The core lives in <root>/mods/reverie-core, both in this repo and in a
// launcher install, so the mods folder is the core's parent and the EveJS root is one above.
// REVERIE_SERVER_ROOT and REVERIE_LOCAL_DIR exist for the offline tests. REVERIE_REPO_ROOT is set
// by the launcher helper to the EveJS root the launcher names.
//
// Reverie's own state sits in EveJS's data root. That is <root>/_local on a Native install. In
// the Docker image it is EVEJS_DATA_ROOT (/var/lib/evejs, a volume that outlives the container),
// since /app/_local there is part of the container and goes whenever the container is made
// again. An install that already keeps its state in _local goes on doing so.

const fs = require("fs");
const path = require("path");

const modsDir = path.resolve(__dirname, "..", "..");
const repoRoot = path.resolve(process.env.REVERIE_REPO_ROOT || path.resolve(modsDir, ".."));
const serverRoot = path.resolve(process.env.REVERIE_SERVER_ROOT || path.join(repoRoot, "server"));
const srcRoot = path.join(serverRoot, "src");

function resolveLocalDir() {
  if (process.env.REVERIE_LOCAL_DIR) return path.resolve(process.env.REVERIE_LOCAL_DIR);
  const repoLocal = path.join(repoRoot, "_local");
  const dataRoot = process.env.EVEJS_DATA_ROOT ? path.resolve(process.env.EVEJS_DATA_ROOT) : null;
  if (!dataRoot) return repoLocal;
  if (fs.existsSync(path.join(repoLocal, "reverie")) && !fs.existsSync(path.join(dataRoot, "reverie"))) return repoLocal;
  return dataRoot;
}
const localDir = resolveLocalDir();
const reverieDir = path.join(localDir, "reverie");

// The Docker backend: the game server runs in a container, and the launcher's helpers run on the
// host with REVERIE_BACKEND=docker (set by the helpers from the launcher's request). The two sides
// pass the type layer, the client patch's ledger and reload requests through mods/, the one folder
// both can reach (client/handoff.js). REVERIE_IN_CONTAINER=1 stands in for a container in tests.
const inContainer = process.env.REVERIE_IN_CONTAINER === "1" || (process.platform === "linux" && fs.existsSync("/.dockerenv"));
const handoff = inContainer || process.env.REVERIE_BACKEND === "docker";
const handoffDir = path.join(modsDir, "reverie-core", "_handoff");
const reloadFile = path.join(handoff ? handoffDir : reverieDir, "reload.json");

// The static game tables EveJS builds in its setup. StartServer.bat and the Docker image both say
// where with EVEJS_GAMESTORE_DATA_DIR; the offline tests keep them under REVERIE_LOCAL_DIR.
const gameStoreDataDir = path.resolve(!process.env.REVERIE_LOCAL_DIR && process.env.EVEJS_GAMESTORE_DATA_DIR
  ? process.env.EVEJS_GAMESTORE_DATA_DIR
  : path.join(localDir, "gameStore", "data"));

// Windows paths compare without case.
function normalize(file) {
  const resolved = path.resolve(String(file));
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

// "services/mining/miningRuntime" (or with .js, or "src/...") to the absolute file under
// server/src. An absolute path is taken as it is, so a mod can patch another mod's module.
function resolveTarget(target) {
  const text = String(target || "").split("\\").join("/");
  if (path.isAbsolute(text)) return path.resolve(text.endsWith(".js") ? text : `${text}.js`);
  const name = text.replace(/^(server\/)?(src\/)?/, "").replace(/\.js$/, "");
  if (!/^[A-Za-z0-9_./-]+$/.test(name) || name.split("/").includes("..")) {
    throw new Error(`bad patch target "${target}": give a path under server/src such as services/mining/miningRuntime`);
  }
  return path.join(srcRoot, `${name}.js`);
}

module.exports = { modsDir, repoRoot, serverRoot, srcRoot, localDir, reverieDir, gameStoreDataDir, inContainer, handoff, handoffDir, reloadFile, normalize, resolveTarget };
