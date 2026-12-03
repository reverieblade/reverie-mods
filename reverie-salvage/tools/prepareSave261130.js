#!/usr/bin/env node
"use strict";

// Prepares a legacy EveJS game save (before the shared schema) for the
// conversion EveJS 261130.2 runs on it (setup's "Game save format" step, or
// `npm --prefix server run db:migrate-shared`). That conversion stores most
// runtime tables as typed SQL and refuses any field it does not know; this
// tool moves or repairs the fields our own features wrote:
//
//   walletAuthorityState  market transactions lose orderID (the playerbots
//                         add-on wrote it; nothing needs it)
//   characters            the same, in the old wallet copy on the character;
//                         an appearanceInfo that is not an object becomes null
//                         (the client then asks for the character's looks)
//   npcWrecks             wreck cutting state (cutting, wreckPanel) moves to
//                         the salvageWreckState table (services/salvage/wreckCutting.js)
//   planetRuntimeState    the playerbot PI export receipts move to the
//                         planetLaunchOperationReceipts table (planetRuntimeStore.js)
//   corporationRuntime    a war's creationRequest.timeDeclared of "null"
//                         becomes the war's own timeDeclared (bot corp wars)
//   _persistence_outbox   batches already applied but never acknowledged (a
//                         server that did not shut down) are acknowledged
//
// Keep the save's -wal file beside it: the tool reads it and folds it in.
//
// Usage (server stopped), from the EveJS folder:
//   node tools/Upgrade/prepareSave261130.js [path/to/gamestore.sqlite]          report only
//   node tools/Upgrade/prepareSave261130.js [path/to/gamestore.sqlite] --apply  change it
//
// --trim-wallet-receipts=<n> also keeps only the newest n command and operation
// receipts of every wallet. Use it when the server runs with receipt limits below
// EveJS's own (Scarlet uses 128): each wallet command rewrites its owner's whole
// list, so 500 wallets with full lists make the first minutes after the update
// write hundreds of megabytes and the save's write lock is held for too long.
//
// --trim-bot-mining-ledger-days=<n> drops the mining ledger entries of playerbots
// that are older than n days. 261130 moves every ledger entry into a new layout
// in one write the first time the server touches the ledger; with 400,000 bot
// entries that write was 163 MB, held the save's write lock for over 30 seconds
// and the server lost its persistence lease and stopped. Other pilots' entries
// are left alone.
//
// Reverie Salvage carries the same file as mods/reverie-salvage/tools/prepareSave261130.js
// for players whose EveJS has no tools/Upgrade. Keep the two copies identical.
//
// The default save is _local/gameStore/gamestore.sqlite. --apply copies the
// save to <save dir>/../backups/pre-261130-prep-<time>.sqlite first, changes
// it in one transaction, and writes the moved data as JSON tables in
// <save dir>/data/<table>/data.json (merged with any rows already there).
// Running it again finds nothing to do.

const fs = require("fs");
const path = require("path");

// The EveJS tree this copy sits in: tools/Upgrade here, mods/reverie-salvage/tools in the mod.
function findRepo(from) {
  for (let dir = from; ; dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, "server", "node_modules", "better-sqlite3"))) return dir;
    if (path.dirname(dir) === dir) return null;
  }
}
const REPO = findRepo(__dirname) || fail("Run this from inside an EveJS tree whose server dependencies are installed.");
const Database = require(path.join(REPO, "server", "node_modules", "better-sqlite3"));
const SEP = "\u001f";

const args = process.argv.slice(2);
const apply = args.includes("--apply");
const receiptLimitArg = args.find((arg) => arg.startsWith("--trim-wallet-receipts="));
const receiptLimit = receiptLimitArg ? Number(receiptLimitArg.split("=")[1]) : 0;
if (receiptLimitArg && !(Number.isSafeInteger(receiptLimit) && receiptLimit >= 16)) {
  fail("--trim-wallet-receipts needs a whole number of 16 or more.");
}
const botLedgerArg = args.find((arg) => arg.startsWith("--trim-bot-mining-ledger-days="));
const botLedgerDays = botLedgerArg ? Number(botLedgerArg.split("=")[1]) : 0;
if (botLedgerArg && !(botLedgerDays > 0)) {
  fail("--trim-bot-mining-ledger-days needs a number of days above 0.");
}
const saveFile = path.resolve(args.find((arg) => !arg.startsWith("--")) ||
  path.join(REPO, "_local", "gameStore", "gamestore.sqlite"));
const dataDir = path.join(path.dirname(saveFile), "data");

function fail(message) {
  console.error(message);
  process.exit(1);
}

if (!fs.existsSync(saveFile)) fail(`No save at ${saveFile}`);
const db = new Database(saveFile, { readonly: !apply, fileMustExist: true });
const hasTable = (name) => Boolean(db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ?").get(name));

if (db.pragma("application_id", { simple: true }) !== 0 || db.pragma("user_version", { simple: true }) !== 0) {
  fail("This save already has the shared schema; there is nothing to prepare.");
}
if (hasTable("_persistence_owners") && db.prepare(
  "SELECT 1 FROM _persistence_owners WHERE active = 1 AND lease_expires_at > ? LIMIT 1").get(Date.now())) {
  fail("A server is running on this save. Stop it first.");
}
if (hasTable("_persistence_outbox") && db.prepare(
  "SELECT 1 FROM _persistence_outbox WHERE state IS NOT 'applied' LIMIT 1").get()) {
  fail("The save has unapplied persistence operations. Start and stop the server once so it recovers them.");
}

// A row is rewritten from JSON.parse, which would round an integer past 2^53.
// Such a row is reported and left alone.
function lossless(raw) {
  for (const match of raw.matchAll(/[:[,]\s*(-?\d{16,})(?=\s*[,\]}])/g)) {
    if (!Number.isSafeInteger(Number(match[1]))) return false;
  }
  return true;
}

const updates = []; // { table, key, json }
const deletes = []; // { table, key }
const sideTables = new Map(); // table -> { key: value }
const report = new Map();
const skipped = [];

function note(what, count = 1) {
  report.set(what, (report.get(what) || 0) + count);
}

function sideRow(table, key, value) {
  if (!sideTables.has(table)) sideTables.set(table, {});
  sideTables.get(table)[key] = value;
}

// Every row of a table, parsed, with a way to save a changed value.
function eachRow(table, visit) {
  if (!hasTable(table)) return;
  for (const row of db.prepare(`SELECT key, json FROM "${table}"`).iterate()) {
    let value;
    try {
      value = JSON.parse(row.json);
    } catch (_) {
      continue;
    }
    const changed = visit(row.key, value);
    if (!changed) continue;
    if (!lossless(row.json)) {
      skipped.push(`${table}[${JSON.stringify(row.key)}]`);
      continue;
    }
    if (changed === "delete") deletes.push({ table, key: row.key });
    else updates.push({ table, key: row.key, json: JSON.stringify(value) });
  }
}

// The entries of a row group, in either stored form: one wrapper row holding
// { entryKey: value }, or one row per entry keyed "<group><SEP><entryKey>".
// visit(entryKey, value) changes value in place and returns true when it did.
function eachGroupEntry(table, group, visit) {
  eachRow(table, (key, value) => {
    if (key === group) {
      if (!value || typeof value !== "object") return false;
      let changed = false;
      for (const [entryKey, entry] of Object.entries(value)) {
        if (visit(entryKey, entry)) changed = true;
      }
      return changed;
    }
    if (key.startsWith(group + SEP)) return visit(key.slice(group.length + 1), value);
    return false;
  });
}

function stripOrderIDs(list) {
  let stripped = 0;
  for (const entry of Array.isArray(list) ? list : []) {
    if (entry && typeof entry === "object" && "orderID" in entry) {
      delete entry.orderID;
      stripped += 1;
    }
  }
  return stripped;
}

// Shortens a newest-first receipt list to the limit given with --trim-wallet-receipts.
function trimReceipts(owner, field) {
  const list = owner && owner[field];
  if (!receiptLimit || !Array.isArray(list) || list.length <= receiptLimit) return 0;
  const dropped = list.length - receiptLimit;
  owner[field] = list.slice(0, receiptLimit);
  return dropped;
}

// walletAuthorityState: market transactions, and the receipt lists when asked.
eachRow("walletAuthorityState", (key, value) => {
  const stripped = stripOrderIDs(value && value.marketTransactions);
  if (stripped) note("walletAuthorityState: orderID removed from market transactions", stripped);
  const trimmed = trimReceipts(value, "walletAuthorityReceipts") +
    trimReceipts(value, "walletOperationReceipts") +
    trimReceipts(value && value.wallet, "authorityReceipts");
  if (trimmed) note(`walletAuthorityState: old wallet receipts dropped (newest ${receiptLimit} kept per list)`, trimmed);
  return stripped > 0 || trimmed > 0;
});

// miningLedger: with --trim-bot-mining-ledger-days, a playerbot's entries older than that.
if (botLedgerDays && hasTable("playerBots")) {
  const bots = new Set();
  for (const row of db.prepare('SELECT key FROM "playerBots"').iterate()) {
    if (/^\d+$/.test(row.key)) bots.add(row.key);
  }
  // Ledger dates are Windows file times: 100 ns ticks since 1601.
  const cutoff = (BigInt(Date.now() - Math.round(botLedgerDays * 86400000)) + 11644473600000n) * 10000n;
  const isOld = (entry) => {
    try {
      return BigInt(String(entry && entry.eventDate)) < cutoff;
    } catch (_) {
      return false;
    }
  };
  const trimBucket = (characterID, bucket) => {
    if (!bots.has(String(characterID)) || !bucket || !Array.isArray(bucket.entries)) return false;
    const kept = bucket.entries.filter((entry) => !isOld(entry));
    const dropped = bucket.entries.length - kept.length;
    if (!dropped) return false;
    bucket.entries = kept;
    note(`miningLedger: playerbot entries older than ${botLedgerDays} days dropped`, dropped);
    return true;
  };
  eachGroupEntry("miningLedger", "characters", trimBucket);
}

// characters: the old wallet copy, and appearanceInfo.
eachRow("characters", (key, value) => {
  if (!value || typeof value !== "object") return false;
  let changed = false;
  const stripped = stripOrderIDs(value.marketTransactions);
  if (stripped) {
    note("characters: orderID removed from market transactions", stripped);
    changed = true;
  }
  if (value.appearanceInfo !== undefined && value.appearanceInfo !== null &&
      (typeof value.appearanceInfo !== "object" || Array.isArray(value.appearanceInfo))) {
    value.appearanceInfo = null;
    value.paperDollState = 2;
    note(`characters: appearanceInfo reset (${value.characterName || key})`);
    changed = true;
  }
  return changed;
});

// npcWrecks: cutting state to salvageWreckState.
eachGroupEntry("npcWrecks", "wrecks", (wreckID, wreck) => {
  if (!wreck || typeof wreck !== "object") return false;
  const side = {};
  for (const field of ["cutting", "wreckPanel"]) {
    if (wreck[field] !== undefined) {
      if (wreck[field]) side[field] = wreck[field];
      delete wreck[field];
    }
  }
  if (!Object.keys(side).length) return false;
  if (wreck.createdAtMs !== undefined) side.createdAtMs = wreck.createdAtMs;
  sideRow("salvageWreckState", String(wreck.wreckID || wreckID), side);
  note("npcWrecks: cutting state moved to salvageWreckState");
  return true;
});

// planetRuntimeState: PI export receipts to planetLaunchOperationReceipts.
eachRow("planetRuntimeState", (key, value) => {
  const group = "launchOperationReceiptsByKey";
  if (key === group) {
    for (const [receiptKey, receipt] of Object.entries(value && typeof value === "object" ? value : {})) {
      sideRow("planetLaunchOperationReceipts", receiptKey, receipt);
      note("planetRuntimeState: PI export receipt moved to planetLaunchOperationReceipts");
    }
    return "delete";
  }
  if (key.startsWith(group + SEP)) {
    sideRow("planetLaunchOperationReceipts", key.slice(group.length + 1), value);
    note("planetRuntimeState: PI export receipt moved to planetLaunchOperationReceipts");
    return "delete";
  }
  return false;
});

// corporationRuntime: war creation requests.
eachGroupEntry("corporationRuntime", "wars", (warID, war) => {
  const request = war && war.creationRequest;
  if (!request || typeof request !== "object" || request.timeDeclared !== "null") return false;
  request.timeDeclared = war.timeDeclared !== undefined && war.timeDeclared !== null ? String(war.timeDeclared) : null;
  if (request.timeDeclared === null) delete request.timeDeclared;
  note("corporationRuntime: war creationRequest.timeDeclared repaired");
  return true;
});

// _persistence_outbox: a batch already written to its table but not yet acknowledged, left by a
// server that stopped without shutting down. The server's start acknowledges it by deleting the
// row; 261130 carries it into the converted save, where it blocks setup's static data refresh
// ("exclusive maintenance is blocked by 1 foreign persistence operation"). Unapplied batches
// were refused above.
const appliedOperations = hasTable("_persistence_outbox")
  ? db.prepare("SELECT count(*) AS n FROM _persistence_outbox WHERE state = 'applied'").get().n
  : 0;
if (appliedOperations) note("_persistence_outbox: applied operations acknowledged", appliedOperations);

for (const [what, count] of report) console.log(`${String(count).padStart(6)}  ${what}`);
if (skipped.length) console.log(`Left alone (an integer too large to rewrite safely): ${skipped.join(", ")}`);
if (!report.size) {
  console.log("Nothing to prepare.");
  process.exit(skipped.length ? 1 : 0);
}
if (!apply) {
  console.log(`Report only. Run again with --apply to change ${saveFile}.`);
  process.exit(0);
}

(async () => {
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\..*/, "").replace("T", "-");
  const backupDir = path.join(path.dirname(saveFile), "..", "backups");
  fs.mkdirSync(backupDir, { recursive: true });
  const backup = path.join(backupDir, `pre-261130-prep-${stamp}.sqlite`);
  await db.backup(backup);
  console.log(`Backup: ${backup}`);

  // The side tables first: if writing them fails, the save is untouched.
  for (const [table, rows] of sideTables) {
    const file = path.join(dataDir, table, "data.json");
    let existing = {};
    if (fs.existsSync(file)) {
      fs.copyFileSync(file, path.join(backupDir, `pre-261130-prep-${stamp}-${table}.json`));
      existing = JSON.parse(fs.readFileSync(file, "utf8") || "{}");
    }
    const merged = { ...rows, ...existing }; // rows already in the table win
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(merged, null, 2));
    fs.renameSync(`${file}.tmp`, file);
    console.log(`Wrote ${Object.keys(rows).length} rows to ${file}`);
  }

  db.transaction(() => {
    for (const { table, key, json } of updates) {
      if (db.prepare(`UPDATE "${table}" SET json = ? WHERE key = ?`).run(json, key).changes !== 1) {
        throw new Error(`${table}[${key}] was not updated`);
      }
    }
    for (const { table, key } of deletes) {
      if (db.prepare(`DELETE FROM "${table}" WHERE key = ?`).run(key).changes !== 1) {
        throw new Error(`${table}[${key}] was not removed`);
      }
    }
    if (appliedOperations &&
        db.prepare("DELETE FROM _persistence_outbox WHERE state = 'applied'").run().changes !== appliedOperations) {
      throw new Error("the applied outbox operations changed while preparing");
    }
  }).immediate();
  db.pragma("wal_checkpoint(TRUNCATE)");
  db.close();
  console.log(`Changed ${updates.length} rows and removed ${deletes.length} in ${saveFile}.`);
})().catch((error) => fail(`Stopped: ${error.message}. The save is unchanged; the backup is still there.`));
