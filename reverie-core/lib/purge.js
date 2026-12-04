"use strict";
// A mod's purge (reverie.json "purge": a file in the mod), run by the launcher helper when the
// player removes the mod, before its folder goes. It tidies what the mod leaves in the saved game
// that would be lost or broken once the mod's type layer is gone, such as items in a bay the hull
// no longer has.
//
// It runs only with the game server stopped, because the server keeps the save in memory and would
// write its own copy over the change. The save is copied to _local/reverie/purges/<stamp>-<mod id>/
// before the first write, and the purge's writes go in one transaction.
//
// A purge file exports one function, purge(ctx), and returns { message } or nothing. ctx has:
//   db        the save (better-sqlite3), with EveJS's views: `items` (key, json) reads every item
//             and takes upserts and deletes the way the server's own store writes them
//   table(n)  one of EveJS's static tables, as the server reads it (CCP's values, no mod's layer)
//   backup()  copies the save once and returns the folder; call it before the first write
//   log(line) a line for the helper's stderr log

const fs = require("fs");
const path = require("path");
const paths = require("./paths");

function databaseFile() {
  return path.join(path.dirname(paths.gameStoreDataDir), "gamestore.sqlite");
}

function readTable(name) {
  const file = path.join(paths.gameStoreDataDir, name, "data.json");
  return JSON.parse(fs.readFileSync(file, "utf8").replace(/^﻿/, ""));
}

// Runs the mod's purge. Returns the message for the player, "" when there was nothing to do.
// Throws with `refuse` set when the removal has to wait (the server is running, or the save has
// writes the server has not finished).
function run(mod, modDir, { serverRunning } = {}) {
  const name = mod.displayName || mod.id;
  const purgeFile = mod.reverie && mod.reverie.purge;
  if (!purgeFile) return "";
  const file = databaseFile();
  if (!fs.existsSync(file)) return "";
  if (typeof serverRunning === "function" && serverRunning()) {
    throw Object.assign(new Error(`Stop the game server, then remove ${name} again. ${name} tidies the saved game before it goes, and can do that only while the server is stopped.`), { refuse: true });
  }
  const purge = require(path.resolve(modDir, purgeFile));
  if (typeof purge !== "function") throw new Error(`${name}'s ${purgeFile} does not export a function.`);
  const Database = require(require.resolve("better-sqlite3", { paths: [paths.serverRoot] }));
  const db = new Database(file, { fileMustExist: true });
  let backedUp = null;
  try {
    db.pragma("busy_timeout = 5000");
    const outbox = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = '_persistence_outbox'").get();
    if (outbox && db.prepare("SELECT 1 FROM _persistence_outbox WHERE state = 'pending' LIMIT 1").get()) {
      throw Object.assign(new Error(`The saved game has changes the game server has not finished writing. Start the game server once, stop it, and remove ${name} again.`), { refuse: true });
    }
    const tables = new Map();
    const table = (tableName) => {
      if (!tables.has(tableName)) tables.set(tableName, readTable(tableName));
      return tables.get(tableName);
    };
    const backup = () => {
      if (backedUp) return backedUp;
      const stamp = new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 14);
      const dir = path.join(paths.reverieDir, "purges", `${stamp}-${mod.id}`);
      fs.mkdirSync(dir, { recursive: true });
      for (const suffix of ["", "-wal", "-shm"]) {
        if (fs.existsSync(file + suffix)) fs.copyFileSync(file + suffix, path.join(dir, path.basename(file) + suffix));
      }
      backedUp = dir;
      return dir;
    };
    const log = (line) => process.stderr.write(`${mod.id} purge: ${line}\n`);
    const result = purge({ db, table, backup, log }) || {};
    const message = String(result.message || "");
    return [message, backedUp ? `A copy of the saved game from before is in ${backedUp}.` : ""].filter(Boolean).join(" ");
  } finally {
    db.close();
  }
}

module.exports = { run, databaseFile };
