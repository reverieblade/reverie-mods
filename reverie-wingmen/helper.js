"use strict";
// The EveJS Launcher helper for Reverie's Wingmen. Everything goes to the helper Reverie mods share
// (reverie-core/helper.js), after one check of its own: the pilots a player hires are the bots of
// the EveJS Playerbots add-on, so turning the mod on is refused while the add-on is not in the
// EveJS folder. The check looks for the add-on's server files and nothing else. It asks for no
// version and does not care how the add-on was installed (the launcher's Playerbots mod, or the
// add-on's own installer).
//
// A server that loses the add-on later still starts: the mod stays idle and says so in the log.
// That is also how a missing add-on shows on the Docker backend, where this check is not made.

const fs = require("fs");
const path = require("path");

const PROTOCOL = "evejs_launcher_mod_v1";
const ADDON_FILES = [
  "server/src/services/playerbots/playerBotRuntime.js",
  "server/src/services/playerbots/playerBotSpaceRuntime.js",
];
// The launcher shows the message after the mod's name and a colon.
const NEEDS_ADDON = "This mod needs the EveJS Playerbots add-on, and this EveJS folder does not have it. Turn on Playerbots in the Mods list first, then turn this mod on.";

function option(argv, name) {
  const index = argv.indexOf(name);
  return index >= 2 && argv[index + 1] ? argv[index + 1] : "";
}

function addonMissing(root) {
  return ADDON_FILES.some((file) => !fs.existsSync(path.join(root, file)));
}

// The request, when turning the mod on has to be refused; otherwise null.
function refusal(argv) {
  let request;
  try {
    request = JSON.parse(fs.readFileSync(option(argv, "--request"), "utf8").replace(/^﻿/, ""));
  } catch (_) {
    return null; // the shared helper reports an unreadable request
  }
  if (!request || request.protocol !== PROTOCOL) return null;
  if (request.action !== "install" && request.action !== "recover") return null;
  const root = request.runtime && request.runtime.evejsRoot;
  if (!root || !fs.existsSync(path.join(root, "server"))) return null;
  // On the Docker backend the add-on may be built into the server's image and not be in the
  // folder this helper sees, so the server checks for it as it starts instead.
  if (request.runtime.backend === "docker") return null;
  return addonMissing(root) ? request : null;
}

function main(argv = process.argv) {
  const request = refusal(argv);
  if (!request) return require("../reverie-core/helper").main(__dirname, argv);
  fs.writeFileSync(option(argv, "--result"), JSON.stringify({
    protocol: PROTOCOL,
    requestId: typeof request.requestId === "string" ? request.requestId : "",
    success: false,
    state: "failed",
    message: NEEDS_ADDON,
    restartRequired: [],
    contributions: [],
    environment: {},
    arguments: [],
  }));
  return undefined;
}

module.exports = { main, addonMissing, NEEDS_ADDON };

if (require.main === module) main();
