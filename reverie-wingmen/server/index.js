"use strict";

// Reverie's Wingmen, server side (doc/REVERIE_WINGMEN.md, README.md).
//
//   calls      the client's window and HUD call ReverieWingmen* methods added to the live
//              dynamicItemService class, as Field Modifications does, and get JSON text back
//   pushes     every change to a player's crew is pushed to that player's client as
//              OnReverieWingmenState with the same JSON GetState returns
//   driver     a timer drives every wingman in space once a tick (lib/wingmen.js tick)
//   planner    the playerbots add-on detaches a bot in space that has no work; a postfix on
//              playerBotOperationRecords.listReadOnlyActiveOperations lists wingmen in space as
//              work, so the planner keeps them attached
//
// The pilots are the bots of the EveJS Playerbots add-on. It is not named in "requires", because
// it can be installed as the launcher's Playerbots mod or by its own installer, so helper.js looks
// for its server files instead. A server that loses the add-on later stays idle and says so.
//
// Hot reload: `node mods/reverie-core/cli.js reload reverie-wingmen`. The crew record is on disk
// (_local/reverie-wingmen/crew.json) and shared through globalThis, the calls are re-added to the
// service class, and the timer is replaced.

const path = require("path");

const lib = (name) => require(`./lib/${name}`);
const toInt = (value, fallback = 0) => {
  const n = Math.trunc(Number(value));
  return Number.isFinite(n) ? n : fallback;
};

const TIMER_KEY = Symbol.for("reverie.wingmen.timer");
const INSTALLED = Symbol.for("reverie.wingmen.calls");
const NOTIFY_EVENT = "OnReverieWingmenState";

let unwrap = (value) => value;
function arg(args, index) {
  const value = Array.isArray(args) ? args[index] : undefined;
  return unwrap(value);
}

const CALLS = Object.freeze({
  Handle_ReverieWingmenState: (w, args, session) => w.state(session),
  Handle_ReverieWingmenHireable: (w, args, session) => w.hireable(session),
  Handle_ReverieWingmenHire: (w, args, session) => w.hire(session, arg(args, 0)),
  Handle_ReverieWingmenDismiss: (w, args, session) => w.dismiss(session, arg(args, 0)),
  Handle_ReverieWingmenAssign: (w, args, session) => w.assign(session, arg(args, 0), arg(args, 1)),
  Handle_ReverieWingmenLaunch: (w, args, session) => w.launch(session, arg(args, 0)),
  Handle_ReverieWingmenOrder: (w, args, session) => w.order(session, arg(args, 0), arg(args, 1), arg(args, 2)),
});
// Calls that change the crew push the new state to the caller afterwards.
const READ_ONLY = new Set(["Handle_ReverieWingmenState", "Handle_ReverieWingmenHireable"]);

function pushState(api, characterID) {
  try {
    const session = api.require("services/chat/sessionRegistry").findSessionByCharacterID(toInt(characterID));
    if (!session || typeof session.sendNotification !== "function") return false;
    const body = JSON.stringify({ ok: true, ...lib("wingmen").state(session) });
    session.sendNotification(NOTIFY_EVENT, "clientID", [body]);
    return true;
  } catch (error) {
    api.log.warn(`could not push crew state to ${characterID}: ${error && error.message}`);
    return false;
  }
}

function installCalls(api) {
  const ServiceClass = api.require("services/dogma/dynamicItemService");
  try { unwrap = api.require("services/_shared/serviceHelpers").unwrapMarshalValue; } catch (_) { unwrap = (value) => value; }
  for (const [name, call] of Object.entries(CALLS)) {
    ServiceClass.prototype[name] = function reverieWingmenCall(args, session) {
      if (lib("settings").current().enabled === false) return JSON.stringify({ ok: false, message: "Wingmen are switched off on this server." });
      const w = lib("wingmen");
      const done = (result) => {
        if (!READ_ONLY.has(name)) pushState(api, session && (session.characterID || session.charid));
        return JSON.stringify(result && typeof result === "object" && !Array.isArray(result) && result.ok === undefined ? { ok: true, ...result } : result);
      };
      const failed = (error) => {
        if (error instanceof w.Refusal) return JSON.stringify({ ok: false, message: error.message });
        api.log.error(`${name} failed: ${error && error.stack || error}`);
        return JSON.stringify({ ok: false, message: "Your crew could not carry out that order." });
      };
      // Hiring waits on the wallet, so a call may return a promise; the service layer awaits it.
      try {
        const result = call(w, args, session);
        return result && typeof result.then === "function" ? result.then(done, failed) : done(result);
      } catch (error) {
        return failed(error);
      }
    };
  }
  globalThis[INSTALLED] = ServiceClass;
}

function removeCalls() {
  const ServiceClass = globalThis[INSTALLED];
  if (!ServiceClass) return;
  for (const name of Object.keys(CALLS)) delete ServiceClass.prototype[name];
  globalThis[INSTALLED] = null;
}

// ---------------------------------------------------------------------------

function patches(api) {
  // Wingmen in space count as work, so the add-on's connection planner keeps them attached.
  api.patch("services/playerbots/playerBotOperationRecords", "listReadOnlyActiveOperations", {
    postfix(ctx, result) {
      let extra;
      try { extra = lib("wingmen").activeWork(); } catch (_) { return undefined; }
      if (!extra.length || !Array.isArray(result)) return undefined;
      const have = new Set(result.map((op) => toInt(op && op.characterID)));
      const add = extra.filter((op) => !have.has(op.characterID));
      return add.length ? [...result, ...add] : undefined;
    },
  });
  // The ship maintenance bay's own "Launch" works inside a dungeon site too: the launched hull
  // appears beside the source ship without the site scope the stock launch copies onto it,
  // which the scene refused as malformed (see siteLaunchAnchor in lib/wingmen.js). The handler
  // is patched rather than ejectRuntime's export, which the service holds from its first load,
  // so a mod reload reaches it. When this launch fails, the stock handler runs and reports why.
  api.patch("services/ship/shipService", "prototype.Handle_LaunchFromContainer", {
    prefix(ctx, args) {
      const [callArgs, session] = args;
      const sourceID = callArgs && callArgs.length > 0 ? callArgs[0] : 0;
      const itemID = callArgs && callArgs.length > 1 ? callArgs[1] : 0;
      const anchor = lib("wingmen").siteLaunchAnchor(session, sourceID);
      if (!anchor) return undefined;
      const launched = api.require("services/ship/ejectRuntime")
        .launchShipFromMaintenanceContainer(session, sourceID, itemID, { launchAnchorEntity: anchor });
      return launched && launched.success === true ? api.skip(null) : undefined;
    },
  });
}

function init(api) {
  lib("crew").setDir(api.stateDir());
  lib("skills").setDir(api.stateDir());
  lib("wingmen").bind({ require: (target) => api.require(target), log: (message) => api.log.warn(message) });
  installCalls(api);
  if (globalThis[TIMER_KEY]) clearInterval(globalThis[TIMER_KEY]);
  globalThis[TIMER_KEY] = null;
  if (!lib("wingmen").addonPresent()) {
    api.log.warn("the playerbots add-on is not installed, so there are no pilots to hire; the mod stays idle");
    return;
  }
  const ms = Math.max(250, toInt(lib("settings").number("tickMs", 1000), 1000));
  let running = false;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    try {
      for (const characterID of lib("wingmen").tick()) pushState(api, characterID);
    } catch (error) {
      api.log.warn(`driver tick failed: ${error && error.message}`);
    } finally {
      running = false;
    }
  }, ms);
  if (typeof timer.unref === "function") timer.unref();
  globalThis[TIMER_KEY] = timer;
  const contracts = lib("crew").list();
  api.log.info(`${contracts.length} pilots under contract, ${contracts.filter((c) => c.state !== "aboard").length} in space`);
}

function dispose() {
  if (globalThis[TIMER_KEY]) clearInterval(globalThis[TIMER_KEY]);
  globalThis[TIMER_KEY] = null;
  removeCalls();
  for (const name of Object.keys(require.cache)) {
    if (name.startsWith(path.join(__dirname, "lib"))) delete require.cache[name];
  }
}

module.exports = { patches, init, dispose, CALLS };
