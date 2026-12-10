"use strict";

// Makes an empty game store for the test install (test/run.js): the game's own sqliteStore opens
// the file as an owner, which creates its schema, and closes it.
//
//   node seedStore.js <server/src> <gamestore.sqlite>

const path = require("path");

const [srcRoot, dbPath] = process.argv.slice(2);
const store = require(path.join(srcRoot, "gameStore", "sqliteStore.js"));
store.init(dbPath, { readOnly: false });
store.close();
