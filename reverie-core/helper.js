"use strict";

// The EveJS Launcher helper every Reverie mod shares (launcher helper API 1,
// docs/how-to-make-a-mod/reference/helpers.md). A mod's own helper.js is one line:
//
//   require("../reverie-core/helper").main(__dirname);
//
// and its manifest declares it:
//
//   "launcherApi": { "version": 1, "minLauncherVersion": "1.0.74",
//     "helper": { "runtime": "node", "path": "helper.js" },
//     "capabilities": ["install", "verify", "recover", "prepare_disable", "prepare_remove", "prepare_server_start"] }
//
// install and recover check the mod against the other enabled mods (order, requirements,
// conflicts, ID ranges) and against this EveJS build, then hand the mod's file edits from
// reverie.json to the launcher as contributions. The launcher writes them through its journal and
// puts them back on disable or removal, so prepare_disable and prepare_remove have no file edits
// left to write. The helper writes game files in two cases only, both to keep the launcher's own
// record true: every action first gives a region the line endings the launcher recorded for it
// (edits.matchRecord), and prepare_server_start puts back the regions an EveJS update took out,
// with the game server stopped (edits.repair). prepare_remove also runs the mod's purge, if it
// has one, which changes the saved game with the server stopped (lib/purge.js).
//
// On the Docker backend the launcher runs this helper on the host, with evejsRoot the EveJS
// folder the image is built from. The game files the server runs are inside the image, so edits
// written on the host would never reach it. The helper there checks that the mod fits this EveJS
// build and hands over no edits, and the core applies the text edits as the server loads each
// file (lib/patcher.js). Nothing is written to the host's game files.

const fs = require("fs");
const path = require("path");

const PROTOCOL = "evejs_launcher_mod_v1";
const ACTIONS = new Set(["install", "verify", "recover", "prepare_disable", "prepare_remove", "prepare_server_start"]);

function option(argv, name) {
  const index = argv.indexOf(name);
  if (index < 2 || !argv[index + 1]) throw new Error(`Missing ${name}`);
  return argv[index + 1];
}

// The launcher takes a message only as one line of plain text: no control character (a line break
// is one), no lone surrogate, at most 4,096 characters. Anything else and it shows "Helper message
// must be bounded plain text" in place of the reason. Lines are joined with "; " here, so an error
// that spans lines still reaches the player.
const MESSAGE_LIMIT = 4096;
function plainMessage(text) {
  const lines = String(text === undefined || text === null ? "" : text).split(/\r\n|\r|\n/)
    .map((line) => line.replace(/[\u0000-\u001f\u007f]+/g, " ").trim()).filter(Boolean);
  const joined = lines.join("; ").replace(/:; /g, ": ").replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, "?");
  const chars = Array.from(joined);
  if (chars.length > MESSAGE_LIMIT) return `${chars.slice(0, MESSAGE_LIMIT - 3).join("")}...`;
  return joined || "The helper gave no reason.";
}

// An error's text for a message: its own lines when it carries them (a list of problems), else its
// message. Only the first line of each problem is kept, so a stack trace stays out of the popup.
function errorText(error) {
  if (error && Array.isArray(error.lines) && error.lines.length) {
    const head = String(error.message || "").split(/\r\n|\r|\n/)[0];
    return [head, ...error.lines.map((line) => String(line).split(/\r\n|\r|\n/)[0])].join("\n");
  }
  return error && error.message ? error.message : String(error);
}

function reply(request, fields) {
  return {
    protocol: PROTOCOL,
    requestId: request && typeof request.requestId === "string" ? request.requestId : "",
    success: fields.state !== "failed",
    state: fields.state,
    message: plainMessage(fields.message),
    restartRequired: fields.restartRequired || [],
    contributions: fields.contributions || [],
    environment: {},
    arguments: [],
  };
}

// Whether the game server of this installation is running, by its port in config/server.json.
function gameServerRuns(root) {
  let port = 26000;
  try {
    const text = fs.readFileSync(path.join(root, "config", "server.json"), "utf8");
    const found = /"serverPort"\s*:\s*(\d+)/.exec(text);
    if (found) port = Number(found[1]);
  } catch (error) { /* the default port */ }
  return require("./lib/portProbe").listening(port);
}

// Everything the launcher asks. Besides the line endings above, only prepare_server_start writes,
// and only to put back edits an EveJS update took out. Exported for tests.
function handle(request, modDir) {
  if (!request || request.protocol !== PROTOCOL) return reply(request, { state: "failed", message: "Unsupported helper protocol." });
  if (!ACTIONS.has(request.action)) return reply(request, { state: "failed", message: `Reverie mods do not handle ${request.action}.` });
  const root = request.runtime && request.runtime.evejsRoot;
  if (!root || !fs.existsSync(path.join(root, "server"))) return reply(request, { state: "failed", message: "The EveJS folder the launcher gave has no server folder." });
  const backend = request.runtime.backend || "native";
  if (backend !== "native" && backend !== "docker") return reply(request, { state: "failed", message: `Reverie mods run on the Native and Docker backends, not ${backend}.` });
  const docker = backend === "docker";

  // Paths resolve against the launcher's EveJS root, not wherever this file happens to sit.
  process.env.REVERIE_REPO_ROOT = root;
  const catalog = require("./lib/catalog");
  const edits = require("./lib/edits");
  const mod = catalog.readMod(modDir);
  const name = mod.displayName || mod.id;
  if (mod.errors.length) return reply(request, { state: "failed", message: `${name}: ${mod.errors.join("; ")}` });

  // The launcher removes or updates a mod only while each region holds exactly the text it has on
  // record, line endings included, so those are matched whenever the launcher asks anything.
  const launcherRecord = path.join(root, "_local", "launcher-mods", "contributions.json");
  if (!docker) {
    try { edits.matchRecord(edits.resolveMod(mod, root).results, launcherRecord); } catch (error) { /* the action below reports what is wrong */ }
  }

  if (request.action === "prepare_disable" || request.action === "prepare_remove") {
    // The launcher owns every edit this mod made and restores them itself. The running server
    // drops the mod's patches at its next start, or at once through the CLI's reload. A mod's
    // market stock goes at the core's next sync; when the core itself goes, no sync follows, so
    // the stock is taken out of the market's database here.
    // On removal a mod's purge tidies the saved game first (lib/purge.js), with the server stopped.
    // Its refusal stops the removal, so nothing is lost while the player stops the server. On
    // Docker the save is inside the container's volume, out of this helper's reach.
    let purged = "";
    if (request.action === "prepare_remove" && mod.reverie && mod.reverie.purge) {
      if (docker) {
        purged = `${name} could not reach the saved game on the Docker backend, so the saved game was left as it is.`;
      } else {
        try { purged = require("./lib/purge").run(mod, modDir, { serverRunning: () => gameServerRuns(root) }); } catch (error) {
          return reply(request, { state: "failed", message: error && error.refuse ? error.message : `${name} could not tidy the saved game before it goes: ${error && error.message || error}` });
        }
      }
    }
    let market = "";
    if (mod.id.toLowerCase() === "reverie-core") {
      try { market = require("./lib/marketStock").removeAllOffline(path.join(root, "server")); } catch (error) {
        market = `The market stock Reverie added could not be taken out: ${error && error.message || error}`;
      }
      try { market = [market, require("./lib/marketBids").removeAllOffline(path.join(root, "server"))].filter(Boolean).join(" "); } catch (error) {
        market = [market, `The buy orders Reverie added could not be taken out: ${error && error.message || error}`].filter(Boolean).join(" ");
      }
    }
    return reply(request, { state: "ready", message: [purged, `${name} has nothing else to undo.`, market].filter(Boolean).join(" "), restartRequired: ["game_server"] });
  }

  const resolved = edits.resolveMod(mod, root);
  if (resolved.errors.length) {
    return reply(request, { state: "failed", message: `${name} does not fit this EveJS build:\n${resolved.errors.join("\n")}` });
  }
  if (docker) {
    // Only a text edit can be made as a file loads. A staged file or a configuration key would
    // have to be written into the image or the config folder, which this helper does not do.
    const other = (Array.isArray(mod.reverie && mod.reverie.files) ? mod.reverie.files : []).filter((edit) => edit && edit.format !== "text").map((edit) => edit.path);
    if (other.length) return reply(request, { state: "failed", message: `${name} changes ${other.join(", ")} in a way that works on the Native backend only.` });
  }

  if (docker && (request.action === "verify" || request.action === "prepare_server_start")) {
    return reply(request, { state: "ready", message: `${name} is in place. Its changes are made as the game server loads.` });
  }

  if (request.action === "verify" || request.action === "prepare_server_start") {
    const staleResults = resolved.results.filter((r) => r.state === "original" || r.state === "missing");
    if (!staleResults.length) return reply(request, { state: "ready", message: `${name} is in place.` });
    // A region the launcher has never recorded belongs to its install, not to a repair: written
    // here, the launcher would record it as the file's own text and never take it out again
    // (lib/edits.js repair). It happens only when a mod's files were copied in by hand.
    const record = edits.launcherRecordOf(resolved.results, launcherRecord);
    const waiting = [...new Set(staleResults.filter((r) => record.unrecorded(r)).map((r) => r.contribution.path))];
    const waitText = waiting.length
      ? `The EveJS Launcher did not install this copy of ${name}, so its change to ${waiting.join(", ")} is left out until the launcher installs ${name} itself, with its Update button or with Remove and then Add ZIP.`
      : "";
    const stale = staleResults.filter((r) => !record.unrecorded(r)).map((r) => r.contribution.path);
    if (!stale.length) return reply(request, { state: "ready", message: waitText });
    // An EveJS update replaced files this mod edits. They are put back here, before the server
    // starts, so the player has nothing to disable and enable (lib/edits.js repair). A running
    // game server keeps the code it loaded, so its files are left alone until it next starts.
    const files = [...new Set(stale)];
    const later = [`${name}'s changes are put back in ${files.length === 1 ? "one file" : `${files.length} files`} the next time the game server starts.`, waitText].filter(Boolean).join(" ");
    if (request.action === "verify") return reply(request, { state: "ready", message: later });
    if (gameServerRuns(root)) return reply(request, { state: "ready", message: later });
    const stamp = new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 14);
    const backupDir = path.join(root, "_local", "reverie", "repairs", `${stamp}-${mod.id}`);
    let out;
    try { out = edits.repair(resolved.results, { backupDir, launcherRecord }); } catch (error) {
      return reply(request, { state: "failed", message: `${name} could not put its changes back after the EveJS update: ${error && error.message || error}` });
    }
    const left = edits.resolveMod(mod, root).results.filter((r) => (r.state === "original" || r.state === "missing") && !record.unrecorded(r)).map((r) => r.contribution.path);
    if (left.length) {
      return reply(request, { state: "failed", message: `${name} could not put its changes back in ${[...new Set(left)].join(", ")} after the EveJS update, because the text there is not the release's own. Update ${name} for this EveJS version.` });
    }
    return reply(request, { state: "ready", message: [out.written.length ? `${name} put its changes back in ${out.written.join(", ")} after the EveJS update.` : "", waitText].filter(Boolean).join(" ") || `${name} is in place.` });
  }

  // install, recover: the mod has to fit beside the mods already on.
  const order = require("./lib/order");
  const claims = require("./lib/claims");
  // Mods that are not loaders (Reverie Client Data) have no loader.js, so they never read as
  // enabled here. They stay in the list: order.resolve counts an installed one as a met
  // requirement, and the launcher keeps their on and off state itself.
  const others = catalog.discover(path.dirname(modDir)).filter((other) => (other.enabled || (other.kind && other.kind !== "loader")) && other.id.toLowerCase() !== mod.id.toLowerCase());
  const { order: loaded, skipped } = order.resolve([...others, { ...mod, enabled: true }], catalog.readConfig().order);
  const mine = skipped.find((item) => item.id.toLowerCase() === mod.id.toLowerCase());
  if (mine) return reply(request, { state: "failed", message: `${name} cannot load: ${mine.reason}` });
  const word = new RegExp(`(^|[^A-Za-z0-9_-])${mod.id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^A-Za-z0-9_-])`, "i");
  const clash = claims.check(loaded).errors.filter((line) => word.test(line));
  if (clash.length) return reply(request, { state: "failed", message: `${name} clashes with an enabled mod:\n${clash.join("\n")}` });

  if (docker) return reply(request, { state: "ready", message: `${name} is ready.`, restartRequired: ["game_server"] });
  const count = resolved.contributions.length;
  return reply(request, {
    state: "ready",
    message: count ? `${name} is ready, with ${count === 1 ? "one file change" : `${count} file changes`}.` : `${name} is ready.`,
    restartRequired: ["game_server"],
    contributions: resolved.contributions,
  });
}

function main(modDir, argv = process.argv) {
  let request = null;
  let result;
  try {
    request = JSON.parse(fs.readFileSync(option(argv, "--request"), "utf8").replace(/^﻿/, ""));
    result = handle(request, modDir);
  } catch (error) {
    // The whole error goes to stderr, which the launcher keeps beside the request as stderr.log.
    console.error(error && error.stack ? error.stack : String(error));
    result = reply(request, { state: "failed", message: errorText(error) });
  }
  fs.writeFileSync(option(argv, "--result"), JSON.stringify(result));
}

module.exports = { main, handle, plainMessage, errorText, PROTOCOL };

// The core's own helper is this file.
if (require.main === module) main(__dirname);
