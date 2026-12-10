"use strict";
// Run in a throwaway install as a worker thread of the game process would load the mods
// (REVERIE_ROLE=worker). A worker must never open the game store: a second owner of it in the
// same process takes the lease from the game thread, and the server stops saving.
//
// Checks: after the mods load, after a live reload of the mod, and after the live type layer
// request, no game store module is in this thread's module cache.

const path = require("path");

const core = globalThis[Symbol.for("reverie.core")];
let failed = 0;
function ok(name, pass, detail = "") {
  console.log(`${pass ? "ok" : "FAIL"} ${name}${detail ? `\n      ${detail}` : ""}`);
  if (!pass) failed += 1;
}

const sep = path.sep;
const storeFiles = () => Object.keys(require.cache).filter((file) => file.includes(`${sep}server${sep}src${sep}gameStore${sep}`) || file.includes(`${sep}server${sep}src${sep}newDatabase${sep}`));
// Every game file this thread loaded, for the report when a check fails.
const gameFiles = () => Object.keys(require.cache).filter((file) => file.includes(`${sep}server${sep}src${sep}`)).map((file) => file.split(`${sep}server${sep}src${sep}`)[1]);
const report = () => gameFiles().slice(0, 12).join(", ");

(async () => {
  ok("the core runs as a worker", core && core.role === "worker", core ? `role ${core.role}` : "no core");
  ok("loading the mods opens no game store", storeFiles().length === 0, storeFiles().length ? `loaded: ${report()}` : "");

  if (core && typeof core.reloadMod === "function") {
    await core.reloadMod("reverie-data");
    ok("a live reload of the mod opens no game store", storeFiles().length === 0, storeFiles().length ? `loaded: ${report()}` : "");
    await core.reloadMod("reverie-holds");
    ok("a live reload of Holds and Bays opens no game store", storeFiles().length === 0, storeFiles().length ? `loaded: ${report()}` : "");
  } else {
    ok("the core can reload a mod", false, "core.reloadMod is missing");
  }

  if (core && core.typeLayer && typeof core.typeLayer.applyLive === "function") {
    core.typeLayer.applyLive();
    ok("the live type layer request opens no game store", storeFiles().length === 0, storeFiles().length ? `loaded: ${report()}` : "");
  } else {
    ok("the core can apply the layer live", false, "core.typeLayer.applyLive is missing");
  }

  console.log(failed ? `-- ${failed} failed` : "-- worker load passed");
  process.exit(failed ? 1 : 0);
})().catch((error) => { console.log(`FAIL ${error && error.stack || error}`); process.exit(1); });
