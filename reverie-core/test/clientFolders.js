"use strict";
// The client patch follows the folders the launcher is set to (client/run.js adoptClient and
// leaveOtherClient), on two small stand-in clients. Run by test/run.js in a process of its own,
// with REVERIE_REPO_ROOT and REVERIE_LOCAL_DIR set to scratch folders:
//
//   node clientFolders.js <reverie-core folder> <work folder>
//
// Prints "ok" and exits 0, or throws.

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const core = path.resolve(process.argv[2]);
const work = path.resolve(process.argv[3]);
const run = require(path.join(core, "client", "run"));
const patch = require(path.join(core, "client", "patch"));
const { TEST_CLIENT_MARKER } = require(path.join(core, "client", "resfiles"));

const LF = String.fromCharCode(10);
const OWN = "res:/staticdata/types.fsdbinary,aa/aa_own,1111,10,5";
const PATCHED = "res:/staticdata/types.fsdbinary,bb/bb_reverie,2222,12,6";
const OTHER = "res:/staticdata/other.static,cc/cc_own,3333,20,9";
const UPDATED = "res:/staticdata/types.fsdbinary,dd/dd_newbuild,4444,14,7";
const RESOURCE = "res:/staticdata/types.fsdbinary";

function makeClient(name, line) {
  const tq = path.join(work, name, "tq");
  fs.mkdirSync(tq, { recursive: true });
  fs.mkdirSync(path.join(work, name, "ResFiles"), { recursive: true });
  fs.writeFileSync(path.join(tq, "resfileindex.txt"), [line, OTHER, ""].join(LF));
  fs.writeFileSync(path.join(tq, TEST_CLIENT_MARKER), "");
  return tq;
}
const lineOf = (tq) => fs.readFileSync(path.join(tq, "resfileindex.txt"), "utf8").split(LF)[0];
const ledgerFor = (client) => ({ version: 1, client, appliedAt: "2026-12-01T00:00:00.000Z", layerSha256: "abc", languages: ["en-us"],
  resources: { [RESOURCE]: { original: OWN, patched: PATCHED } } });
const ownLedgerFile = patch.LEDGER_FILE();
function writeOwn(ledger) {
  fs.mkdirSync(path.dirname(ownLedgerFile), { recursive: true });
  fs.writeFileSync(ownLedgerFile, JSON.stringify(ledger));
}

// This install patched client A.
const a = makeClient("clientA", PATCHED);
writeOwn(ledgerFor(a));
patch.writeClientLedger(a, JSON.stringify(ledgerFor(a)));
assert.strictEqual(patch.fits(ledgerFor(a), a), true);

// The player copies the patched client and points the launcher at the copy.
const b = path.join(work, "clientB", "tq");
fs.cpSync(path.join(work, "clientA"), path.join(work, "clientB"), { recursive: true });
assert.strictEqual(run.adoptClient({ tq: b, fromRoot: process.env.REVERIE_REPO_ROOT, copyOf: a }), true, "the copy's patch is taken over");
assert.strictEqual(patch.readLedger().client.toLowerCase(), b.toLowerCase(), "the ledger names the copy");
assert.strictEqual(lineOf(a), OWN, "the client patched before has its own file back");
assert.strictEqual(lineOf(b), PATCHED, "the copy keeps the patch");
assert.strictEqual(JSON.parse(fs.readFileSync(patch.clientLedgerFile(b), "utf8")).client.toLowerCase(), b.toLowerCase());

// Back to the first folder: nothing there to take over, and the copy gets its own file back.
assert.strictEqual(run.adoptClient({ tq: a, fromRoot: process.env.REVERIE_REPO_ROOT, copyOf: null }), false);
assert.match(run.leaveOtherClient(a), /has its own files back/);
assert.strictEqual(lineOf(b), OWN);
assert.strictEqual(patch.readLedger(), null, "no client is patched now");

// Another EveJS folder made the patch in this same client: its ledger is taken over and removed.
const otherRoot = path.join(work, "otherEveJS");
const otherLedger = path.join(otherRoot, "_local", "reverie", "clientPatch.json");
fs.mkdirSync(path.dirname(otherLedger), { recursive: true });
const c = makeClient("clientC", PATCHED);
fs.writeFileSync(otherLedger, JSON.stringify(ledgerFor(c)));
assert.strictEqual(run.adoptClient({ tq: c, fromRoot: otherRoot, copyOf: null }), true);
assert.strictEqual(patch.readLedger().client.toLowerCase(), c.toLowerCase());
assert.strictEqual(fs.existsSync(otherLedger), false, "one EveJS folder owns the patch");

// A client update replaced the patched file: the ledger no longer fits, the line is left alone,
// and the restore still ends with no ledger, so nothing asks the player to restore by hand.
fs.writeFileSync(path.join(c, "resfileindex.txt"), [UPDATED, OTHER, ""].join(LF));
assert.strictEqual(patch.fits(ledgerFor(c), c), false);
assert.strictEqual(run.clientHasPatch(c), false);
const out = patch.restore({ tq: c, log() {} });
assert.deepStrictEqual(out, { restored: 0, left: [RESOURCE] });
assert.strictEqual(lineOf(c), UPDATED);
assert.strictEqual(patch.readLedger(), null);

// A folder that is gone has nothing to put back; its record is set aside.
writeOwn(ledgerFor(path.join(work, "deleted", "tq")));
assert.match(run.leaveOtherClient(a), /no longer there/);
assert.strictEqual(patch.readLedger(), null);

console.log("ok");
