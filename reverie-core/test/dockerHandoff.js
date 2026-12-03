"use strict";
// The launcher's side of the Docker handoff (client/handoff.js), on a stand-in client. Run by
// test/run.js in a process of its own, after the in-container run there has published a layer,
// with REVERIE_BACKEND=docker, REVERIE_REPO_ROOT and REVERIE_LOCAL_DIR set to scratch folders:
//
//   node dockerHandoff.js <reverie-core folder> <work folder>
//
// Prints "ok" and exits 0, or throws.

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const core = path.resolve(process.argv[2]);
const work = path.resolve(process.argv[3]);
const paths = require(path.join(core, "lib", "paths"));
const compose = require(path.join(core, "client", "compose"));
const handoff = require(path.join(core, "client", "handoff"));
const run = require(path.join(core, "client", "run"));
const patch = require(path.join(core, "client", "patch"));
const { TEST_CLIENT_MARKER, sha256 } = require(path.join(core, "client", "resfiles"));

const LF = String.fromCharCode(10);
const RESOURCE = "res:/staticdata/types.fsdbinary";
const OWN = `${RESOURCE},aa/aa_own,1111,10,5`;
const PATCHED = `${RESOURCE},bb/bb_reverie,2222,12,6`;

assert.strictEqual(paths.handoff, true, "REVERIE_BACKEND=docker turns the handoff on");
assert.strictEqual(paths.inContainer, false);
assert.strictEqual(path.resolve(paths.reloadFile), path.join(paths.handoffDir, "reload.json"));

// The server's layer is what this side composes to, byte for byte.
const { layer } = handoff.readLayer();
const bytes = fs.readFileSync(handoff.LAYER());
assert.ok(compose.serialize(layer).equals(bytes), "the layer serializes back to the server's bytes");

// A client patched with that layer: check() says so and hands the ledger to the server.
const tq = path.join(work, "client", "tq");
fs.mkdirSync(tq, { recursive: true });
for (const relative of ["aa/aa_own", "bb/bb_reverie"]) {
  const file = path.join(work, "client", "ResFiles", relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, relative);
}
fs.writeFileSync(path.join(tq, "resfileindex.txt"), [PATCHED, ""].join(LF));
fs.writeFileSync(path.join(tq, TEST_CLIENT_MARKER), "");
const ledger = { version: 1, client: tq, appliedAt: new Date().toISOString(), layerSha256: sha256(bytes), languages: ["en-us"],
  resources: { [RESOURCE]: { original: OWN, patched: PATCHED } } };
fs.mkdirSync(path.dirname(patch.LEDGER_FILE()), { recursive: true });
fs.writeFileSync(patch.LEDGER_FILE(), JSON.stringify(ledger));
fs.rmSync(paths.reloadFile, { force: true });
const state = run.check({ tq });
assert.strictEqual(state.ok, true, state.reason);
assert.ok(fs.readFileSync(handoff.LEDGER()).equals(fs.readFileSync(patch.LEDGER_FILE())), "the server has this side's ledger");
assert.ok(fs.existsSync(paths.reloadFile), "the running server is asked to take it");
assert.strictEqual(handoff.shareLedger(), false, "an unchanged ledger is not written again");

// Disabling Client Data takes the ledger away from the server too.
run.remove({ tq, log() {} });
assert.strictEqual(fs.existsSync(handoff.LEDGER()), false);
assert.strictEqual(fs.readFileSync(path.join(tq, "resfileindex.txt"), "utf8").split(LF)[0], OWN);

// A server that has not composed yet, and one that could not.
fs.renameSync(handoff.LAYER(), `${handoff.LAYER()}.aside`);
assert.throws(() => handoff.readLayer(), (error) => error.notComposed === true);
assert.strictEqual(run.check({ tq }).ok, false);
fs.writeFileSync(handoff.PROBLEM(), JSON.stringify({ errors: ["mod-a claims type 5 that CCP has"] }));
assert.throws(() => handoff.readLayer(), (error) => /could not compose/.test(error.message) && error.lines[0].includes("mod-a"));
fs.rmSync(handoff.PROBLEM());
fs.renameSync(`${handoff.LAYER()}.aside`, handoff.LAYER());

// A layer, or compose errors, from before a mod changed: the server has not started since.
const current = fs.readFileSync(handoff.LAYER());
const old = JSON.parse(current.toString("utf8"));
old.mods = [...old.mods, { id: "reverie-removed-since", version: "0.0.1" }];
fs.writeFileSync(handoff.LAYER(), JSON.stringify(old));
assert.throws(() => handoff.readLayer(), (error) => error.notComposed === true && /not started since/.test(error.message));
fs.rmSync(handoff.LAYER());
fs.writeFileSync(handoff.PROBLEM(), JSON.stringify({ mods: handoff.modKeys(old.mods), errors: ["fixed since"] }));
assert.throws(() => handoff.readLayer(), (error) => error.notComposed === true);
fs.rmSync(handoff.PROBLEM());
fs.writeFileSync(handoff.LAYER(), JSON.stringify(old));

// Before a launch the helper waits for the restarted server's layer, once in a process.
const writer = require("child_process").spawn(process.execPath, ["-e",
  "setTimeout(() => require('fs').writeFileSync(process.argv[1], require('fs').readFileSync(process.argv[2])), 1500)",
  handoff.LAYER(), `${handoff.LAYER()}.new`], { stdio: "ignore" });
fs.writeFileSync(`${handoff.LAYER()}.new`, current);
process.env.REVERIE_HANDOFF_WAIT_MS = "20000";
const started = Date.now();
assert.ok(compose.serialize(handoff.readLayer().layer).equals(current), "the restarted server's layer");
assert.ok(Date.now() - started >= 1000, "it waited for it");
writer.unref();
fs.rmSync(`${handoff.LAYER()}.new`);
fs.writeFileSync(handoff.LAYER(), JSON.stringify(old));
process.env.REVERIE_HANDOFF_WAIT_MS = "1200";
assert.throws(() => handoff.readLayer(), (error) => error.notComposed === true);
assert.strictEqual(process.env.REVERIE_HANDOFF_WAIT_MS, "0", "a second read does not wait again");
fs.writeFileSync(handoff.LAYER(), current);

console.log("ok");
