"use strict";
// The launcher runs the installed Reverie Client Data helper before it replaces it with an
// update. Version 0.1.2 refuses a client whose receipt another EveJS folder wrote and fails a
// restore that left a line alone, so this core has to clear both for it (client/run.js
// olderHelper). The released 0.1.2 helper is kept in test/fixtures and run here as the launcher
// runs it. Run by test/run.js:
//
//   node olderHelper.js <reverie-core folder> <work folder>
//
// Prints "ok" and exits 0, or throws.

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const core = path.resolve(process.argv[2]);
const work = path.resolve(process.argv[3]);
const { TEST_CLIENT_MARKER } = require(path.join(core, "client", "resfiles"));

const LF = String.fromCharCode(10);
const OWN = "res:/staticdata/types.fsdbinary,aa/aa_own,1111,10,5";
const PATCHED = "res:/staticdata/types.fsdbinary,bb/bb_reverie,2222,12,6";
const OTHER = "res:/staticdata/other.static,cc/cc_own,3333,20,9";
const UPDATED = "res:/staticdata/types.fsdbinary,dd/dd_newbuild,4444,14,7";
const RESOURCE = "res:/staticdata/types.fsdbinary";

// An EveJS folder with the 0.1.2 helper beside this core, as the launcher has them.
const root = path.join(work, "evejs");
const mods = path.join(root, "mods");
fs.mkdirSync(path.join(root, "server"), { recursive: true });
fs.cpSync(core, path.join(mods, "reverie-core"), { recursive: true, filter: (from) => path.basename(from) !== "test" });
fs.mkdirSync(path.join(mods, "reverie-client"), { recursive: true });
fs.copyFileSync(path.join(core, "test", "fixtures", "reverie-client-0.1.2", "helper.js"), path.join(mods, "reverie-client", "helper.js"));
fs.writeFileSync(path.join(mods, "reverie-client", "evejs-launcher.mod.json"), JSON.stringify({ id: "reverie-client", version: "0.1.2" }));
const identity = `${root.toLowerCase()}|mods/reverie-client`;
const ownLedger = path.join(root, "_local", "reverie", "clientPatch.json");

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
const receiptFile = (tq) => path.join(tq, "_local", "mod-receipts", "reverie-client.json");
function writeReceipt(tq, body) {
  fs.mkdirSync(path.dirname(receiptFile(tq)), { recursive: true });
  fs.writeFileSync(receiptFile(tq), JSON.stringify({ schemaVersion: 1, clientRoot: tq, state: "active", ...body }));
}
function helper(action, tq) {
  const request = path.join(work, `${action}.request.json`);
  const result = path.join(work, `${action}.result.json`);
  fs.writeFileSync(request, JSON.stringify({ protocol: "evejs_launcher_mod_v1", requestId: "r1", action, mod: { identity }, runtime: { clientRoot: tq, evejsRoot: root } }));
  const env = { ...process.env, NODE_OPTIONS: "" };
  delete env.REVERIE_LOCAL_DIR; delete env.REVERIE_REPO_ROOT;
  const out = spawnSync(process.execPath, [path.join(mods, "reverie-client", "helper.js"), "--request", request, "--result", result], { encoding: "utf8", env });
  return { ...JSON.parse(fs.readFileSync(result, "utf8")), stderr: out.stderr };
}

// Another EveJS folder patched this client last, and its receipt is the one the client carries.
const otherRoot = path.join(work, "otherEveJS");
const otherLedger = path.join(otherRoot, "_local", "reverie", "clientPatch.json");
const a = makeClient("clientA", PATCHED);
fs.mkdirSync(path.dirname(otherLedger), { recursive: true });
fs.writeFileSync(otherLedger, JSON.stringify(ledgerFor(a)));
writeReceipt(a, { modIdentity: `${otherRoot.toLowerCase()}|mods/reverie-client` });
let reply = helper("prepare_disable", a);
assert.strictEqual(reply.success, true, `${reply.message} ${reply.stderr}`);
assert.strictEqual(lineOf(a), OWN, "the client has its own file back");
assert.strictEqual(JSON.parse(fs.readFileSync(receiptFile(a), "utf8")).state, "restored");
assert.strictEqual(fs.existsSync(otherLedger), false, "the other folder no longer owns the patch");
assert.strictEqual(fs.existsSync(ownLedger), false);

// A client update replaced the file this install had patched: the restore still succeeds.
const b = makeClient("clientB", UPDATED);
fs.mkdirSync(path.dirname(ownLedger), { recursive: true });
fs.writeFileSync(ownLedger, JSON.stringify(ledgerFor(b)));
writeReceipt(b, { modIdentity: identity });
reply = helper("prepare_disable", b);
assert.strictEqual(reply.success, true, `${reply.message} ${reply.stderr}`);
assert.strictEqual(lineOf(b), UPDATED, "the updated line is left alone");
assert.strictEqual(fs.existsSync(ownLedger), false);

// A receipt nobody can account for is still the helper's to refuse.
const c = makeClient("clientC", PATCHED);
writeReceipt(c, { modIdentity: `${path.join(work, "gone").toLowerCase()}|mods/reverie-client` });
reply = helper("prepare_disable", c);
assert.strictEqual(reply.success, false);
assert.match(reply.message, /receipt belongs to another install/);
assert.strictEqual(lineOf(c), PATCHED);

console.log("ok");
