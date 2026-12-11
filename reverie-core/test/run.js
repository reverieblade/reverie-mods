"use strict";

// Offline tests for Reverie's core: node mods/reverie-core/test/run.js
// Builds a throwaway EveJS tree in the temp folder (a fake server, a copy of the core and six
// small mods), starts the fake server the way StartServer.bat does, and checks what each process
// saw. Nothing here touches the real server or its data.

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const CORE = path.resolve(__dirname, "..");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "reverie-test-"));
let failures = 0;

const pending = [];
function test(name, fn) {
  const failed = (error) => {
    failures += 1;
    console.log(`FAIL  ${name}\n      ${String(error && error.stack || error).split("\n").join("\n      ")}`);
  };
  try {
    const out = fn();
    if (out && typeof out.then === "function") pending.push(out.then(() => console.log(`ok    ${name}`), failed));
    else console.log(`ok    ${name}`);
  } catch (error) { failed(error); }
}

function write(file, text) {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), text);
}

function manifest(id, extra = {}) {
  return JSON.stringify({ schemaVersion: 3, id, displayName: id, version: "1.0.0", kind: "loader", activation: { strategy: "loader_rename" }, restart: "game_server", ...extra }, null, 2);
}

function mod(id, { extra, reverie, index, disabled } = {}) {
  write(`mods/${id}/evejs-launcher.mod.json`, manifest(id, extra));
  write(`mods/${id}/${disabled ? "loader.js.disabled" : "loader.js"}`, 'require("../reverie-core/register")(__dirname);\n');
  if (reverie) write(`mods/${id}/reverie.json`, JSON.stringify(reverie, null, 2));
  if (index) write(`mods/${id}/server/index.js`, index);
}

// The core, copied without its tests.
fs.cpSync(CORE, path.join(root, "mods", "reverie-core"), { recursive: true, filter: (src) => !src.startsWith(path.join(CORE, "test")) });
// The core ships its loader as loader.js.disabled (the launcher enables it by renaming), so a
// copy taken from a release or the repository is switched on here the same way.
{
  const copied = path.join(root, "mods", "reverie-core");
  if (!fs.existsSync(path.join(copied, "loader.js")) && fs.existsSync(path.join(copied, "loader.js.disabled"))) {
    fs.renameSync(path.join(copied, "loader.js.disabled"), path.join(copied, "loader.js"));
  }
}

// A fake server: index.js boots, then reports what it sees in each process.
write("server/package.json", JSON.stringify({ name: "fake", type: "commonjs", main: "index.js" }));
write("server/bootstrap.js", `"use strict";
async function bootWorld() { await new Promise((r) => setTimeout(r, 20)); return { world: true }; }
module.exports = { bootWorld };
`);
write("server/src/lib/math.js", `"use strict";
function add(a, b) { return a + b; }
function mul(a, b) { return a * b; }
class Thing { greet() { return "hi"; } }
function note(value) {
  const hooks = globalThis[Symbol.for("reverie.hooks")];
  return hooks ? hooks.run("math.note", value) : value;
}
module.exports = { add, mul, Thing, note };
`);
write("server/src/lib/workerJob.js", `"use strict";
const { parentPort } = require("worker_threads");
const { add } = require("./math");
const core = globalThis[Symbol.for("reverie.core")];
parentPort.postMessage({ add: add(1, 2), role: core && core.role });
`);
write("server/src/lib/child.js", `"use strict";
const { add } = require("./math");
const core = globalThis[Symbol.for("reverie.core")];
process.send({ add: add(1, 2), role: core && core.role });
`);
write("server/index.js", `"use strict";
const path = require("path");
const { fork } = require("child_process");
const { Worker } = require("worker_threads");
const { bootWorld } = require("./bootstrap");
const math = require("./src/lib/math");
const { add } = math;
(async () => {
  await bootWorld();
  await new Promise((r) => setTimeout(r, 50));
  const out = { add: add(1, 2), mul: math.mul(2, 3), greet: new math.Thing().greet(), note: math.note("x"), inits: [...(globalThis.__inits || [])] };
  out.role = globalThis[Symbol.for("reverie.core")].role;
  delete require.cache[require.resolve("./src/lib/math")];
  out.addAfterReload = require("./src/lib/math").add(1, 2);
  out.worker = await new Promise((resolve, reject) => {
    const worker = new Worker(path.join(__dirname, "src/lib/workerJob.js"));
    worker.once("message", resolve); worker.once("error", reject);
  });
  out.child = await new Promise((resolve, reject) => {
    const child = fork(path.join(__dirname, "src/lib/child.js"));
    child.once("message", (m) => { resolve(m); child.kill(); }); child.once("error", reject);
  });
  // A live change to alpha's code, reloaded directly.
  const fs = require("fs");
  const modsDir = path.join(__dirname, "..", "mods");
  const core = globalThis[Symbol.for("reverie.core")];
  const alphaFile = path.join(modsDir, "alpha", "server", "index.js");
  fs.writeFileSync(alphaFile, fs.readFileSync(alphaFile, "utf8").replace("result * 10", "result * 100"));
  out.alphaReload = (await core.reloadMod("alpha")).result;
  out.addAfterAlphaReload = math.add(1, 2);
  // beta disabled on disk, then reloaded through the watched request file.
  fs.renameSync(path.join(modsDir, "beta", "loader.js"), path.join(modsDir, "beta", "loader.js.disabled"));
  fs.writeFileSync(path.join(__dirname, "..", "_local", "reverie", "reload.json"), JSON.stringify({ mods: ["beta"] }));
  await new Promise((r) => setTimeout(r, 600));
  out.addAfterBetaOff = math.add(1, 2);
  out.mulAfterBetaOff = math.mul(2, 3);
  out.noteAfterBetaOff = math.note("x");
  out.disposed = globalThis.__disposed || [];
  out.svc = globalThis.__svc || [];
  const services = globalThis[Symbol.for("reverie.services")];
  out.svcFromGame = services && services.use("eps.counter", "1.1") ? services.use("eps.counter", "1.1").value() : null;
  out.svcWrongMajor = services ? services.use("eps.counter", 2) : "no registry";
  out.betaState = core.status().mods.find((m) => m.id === "beta").state;
  console.log("RESULT " + JSON.stringify(out));
})();
`);

// alpha: adds 1 to the first argument and multiplies the result by 10; records its init.
mod("alpha", { index: `"use strict";
module.exports = {
  patches(api) {
    api.patch("lib/math", "add", { prefix(ctx, args) { args[0] += 1; }, postfix(ctx, result) { return result * 10; } });
  },
  init(api) {
    (globalThis.__inits = globalThis.__inits || []).push(api.id + (api.mods.has("beta") ? "+beta" : ""));
    // eps loads later and provides this; alpha must attach when it does, and again after a reload.
    const seen = (globalThis.__svc = globalThis.__svc || []);
    api.when("eps.counter", 1, (counter, from) => { seen.push("attach:" + counter.value() + ":" + from.mod); return () => seen.push("detach"); });
  },
};
` });
// beta: needs alpha, loads after it, adds 1 to add's result, replaces mul, patches a class method, hooks a hook point.
mod("beta", {
  extra: { requires: ["reverie-core", "alpha"] },
  reverie: { reverieVersion: 1, id: "beta", claims: { types: [[1000, 1999]] }, edits: { types: [587] } },
  index: `"use strict";
module.exports = {
  patches(api) {
    api.patch("lib/math", "add", { postfix(ctx, result) { return result + 1; } });
    api.replace("lib/math", "mul", (original, a, b) => original(a, b) + 1000);
    api.patch("lib/math", "Thing.prototype.greet", { postfix(ctx, result) { return result + "!"; } });
    api.hooks.on("math.note", (value) => value + "-beta");
  },
  init(api) { (globalThis.__inits = globalThis.__inits || []).push(api.id); },
  dispose(api) { (globalThis.__disposed = globalThis.__disposed || []).push(api.id); },
};
` });
// gamma: requires a mod nobody has.
mod("gamma", { extra: { requires: ["missing-mod"] }, index: 'module.exports = { patches() { throw new Error("gamma should never load"); } };\n' });
// delta: disabled.
mod("delta", { disabled: true, index: 'module.exports = { patches() { throw new Error("delta should never load"); } };\n' });
// eps: a prefix that throws on every call, which must not stop add.
mod("eps", { index: `"use strict";
module.exports = {
  patches(api) { api.patch("lib/math", "add", { prefix() { throw new Error("eps is broken"); } }); },
  init(api) { api.provide("eps.counter", "1.2.0", { value: () => 7 }); },
};
` });
// zeta: replaces mul too, after beta, and claims an overlapping type range.
mod("zeta", {
  reverie: { reverieVersion: 1, id: "zeta", claims: { types: [[1500, 1600]] }, edits: { types: [587] } },
  index: `"use strict";
module.exports = { patches(api) { api.replace("lib/math", "mul", () => -1); } };
` });

const loader = path.join(root, "mods", "reverie-core", "loader.js");
// NODE_OPTIONS reads a backslash as an escape, so a Windows path must use forward slashes.
const env = { ...process.env, NODE_OPTIONS: `--require "${loader.split(path.sep).join("/")}"`, REVERIE_STANDALONE: "1", REVERIE_RELOAD_POLL_MS: "100" };
delete env.REVERIE_ROLE; delete env.REVERIE_SERVER_ROOT; delete env.REVERIE_LOCAL_DIR; delete env.REVERIE_DISABLE; delete env.REVERIE_GAME_PID;

const run = spawnSync(process.execPath, ["."], { cwd: path.join(root, "server"), env, encoding: "utf8", timeout: 30000 });
const line = (run.stdout || "").split(/\r?\n/).find((text) => text.startsWith("RESULT "));
const result = line ? JSON.parse(line.slice(7)) : null;

test("the fake server ran with the core preloaded", () => {
  assert.ok(result, `no RESULT line\nstdout:\n${run.stdout}\nstderr:\n${run.stderr}`);
});
if (result) {
  test("main thread is the game role", () => assert.strictEqual(result.role, "game"));
  test("prefixes in load order, postfixes in reverse, a throwing prefix is skipped", () => assert.strictEqual(result.add, 50));
  test("destructured import sees the patch", () => assert.strictEqual(result.add, 50));
  test("one replacement wins and the second mod's is refused", () => assert.strictEqual(result.mul, 1006));
  test("a dotted path patches a class method", () => assert.strictEqual(result.greet, "hi!"));
  test("hook points run handlers", () => assert.strictEqual(result.note, "x-beta"));
  test("init runs after boot, in load order, and sees other mods", () => assert.deepStrictEqual(result.inits, ["alpha+beta", "beta"]));
  test("a reloaded module is patched again", () => assert.strictEqual(result.addAfterReload, 50));
  test("worker threads get the patches", () => assert.deepStrictEqual(result.worker, { add: 50, role: "worker" }));
  test("child processes are left alone", () => assert.deepStrictEqual(result.child, { add: 3, role: "other" }));
  test("a mod's changed code reloads live and keeps its place in the order", () => {
    assert.strictEqual(result.alphaReload, "running");
    assert.strictEqual(result.addAfterAlphaReload, 500);
  });
  test("a mod disabled on disk unloads live through reload.json", () => {
    assert.strictEqual(result.betaState, "disabled");
    assert.deepStrictEqual(result.disposed, ["beta"]);
    assert.strictEqual(result.addAfterBetaOff, 400);
    assert.strictEqual(result.mulAfterBetaOff, 6);
    assert.strictEqual(result.noteAfterBetaOff, "x");
  });
  test("a mod attaches to a service a later mod provides, and again after its own reload", () => {
    assert.deepStrictEqual(result.svc, ["attach:7:eps", "detach", "attach:7:eps"]);
  });
  test("game files reach services through the global, by compatible version only", () => {
    assert.strictEqual(result.svcFromGame, 7);
    assert.strictEqual(result.svcWrongMajor, null);
  });
}
test("a broken prefix is reported against its mod", () => assert.match(run.stderr, /\[eps\] prefix on lib\/math#add failed/));

const statusFile = path.join(root, "_local", "reverie", "status.json");
const status = fs.existsSync(statusFile) ? JSON.parse(fs.readFileSync(statusFile, "utf8")) : null;
test("status.json is written after boot", () => assert.ok(status && status.booted));
if (status) {
  const state = Object.fromEntries(status.mods.map((m) => [m.id, m.state]));
  test("mod states", () => assert.deepStrictEqual(state, { "reverie-core": "running", alpha: "running", beta: "disabled", eps: "running", zeta: "degraded" }));
  test("missing requirement is skipped with a reason", () => assert.ok(status.skipped.some((s) => s.id === "gamma" && /missing-mod/.test(s.reason))));
  test("double replacement is a reported problem", () => assert.ok(status.patches.problems.some((p) => p.kind === "replace" && /zeta/.test(p.message))));
}

// The fake server disabled beta on disk; the CLI tests want it back.
if (fs.existsSync(path.join(root, "mods", "beta", "loader.js.disabled"))) {
  fs.renameSync(path.join(root, "mods", "beta", "loader.js.disabled"), path.join(root, "mods", "beta", "loader.js"));
}

function cli(...args) {
  return spawnSync(process.execPath, [path.join(root, "mods", "reverie-core", "cli.js"), ...args], { encoding: "utf8", env: { ...env, NODE_OPTIONS: "" } });
}
test("cli check finds the double replacement, the claim overlap and the shared edit", () => {
  const out = cli("check");
  assert.strictEqual(out.status, 1, out.stdout + out.stderr);
  assert.match(out.stdout, /lib\/math#mul is replaced by both beta and zeta/);
  assert.match(out.stdout, /types 1500-1600 claimed by zeta overlaps 1000-1999 claimed by beta/);
  assert.match(out.stdout, /types 587 is edited by beta, zeta/);
  assert.match(out.stdout, /gamma will not load/);
});
test("cli refuses to disable a mod another enabled mod requires", () => {
  const out = cli("disable", "alpha");
  assert.strictEqual(out.status, 1);
  assert.match(out.stderr, /beta requires alpha/);
});
test("cli enable and disable rename the loader like the launcher", () => {
  assert.strictEqual(cli("enable", "delta").status !== 2, true);
  assert.ok(fs.existsSync(path.join(root, "mods", "delta", "loader.js")));
  assert.strictEqual(cli("disable", "delta").status, 0);
  assert.ok(fs.existsSync(path.join(root, "mods", "delta", "loader.js.disabled")));
});
test("cli move changes the saved order and the resolver keeps requirements first", () => {
  cli("move", "beta", "1");
  const out = cli("order");
  const ids = out.stdout.split(/\r?\n/).map((l) => l.trim().split(/\s+/)[1]).filter(Boolean);
  assert.ok(ids.indexOf("alpha") < ids.indexOf("beta"), out.stdout);
});

// File edits at install: text regions, staged files and config keys, by the CLI and the helper.
const CRLF = String.fromCharCode(13, 10);
const sharedOriginal = ["// head", "// <a>", "exports.a = 1;", "// </a>", "// <b>", "exports.b = 2;", "// </b>", "// user", ""].join(CRLF);
write("server/src/lib/shared.js", sharedOriginal);
const sharedFile = path.join(root, "server", "src", "lib", "shared.js");
const readShared = () => fs.readFileSync(sharedFile, "utf8");
const region = (start, end, value, more = {}) => ({ path: "server/src/lib/shared.js", format: "text", start, end, value, ...more });
mod("eta", { disabled: true, reverie: { reverieVersion: 1, id: "eta", files: [
  region("// <a>", "// </a>", "\nexports.a = 10;\n"),
  { path: "server/src/lib/etaNew.js", format: "file", source: "staged/etaNew.js" },
  { path: "config/mods/eta.json", format: "json", key: ["eta", "on"], value: true },
] } });
write("mods/eta/staged/etaNew.js", "module.exports = 'eta';\n");
mod("theta", { disabled: true, reverie: { reverieVersion: 1, id: "theta", files: [region("// <b>", "// </b>", "\nexports.b = 20;\n")] } });
write("mods/theta/helper.js", 'require("../reverie-core/helper").main(__dirname);\n');
mod("iota", { disabled: true, reverie: { reverieVersion: 1, id: "iota", files: [region("// head", "// </a>", "\n")] } });
mod("kappa", { disabled: true, reverie: { reverieVersion: 1, id: "kappa", files: [region("// <b>", "// </b>", "\nexports.b = 99;\n")] } });
mod("lambda", { disabled: true, reverie: { reverieVersion: 1, id: "lambda", files: [region("// <a>", "// </a>", "\n", { originalSha256: "0".repeat(64) })] } });

function helper(modID, action, backend = "native") {
  const request = { protocol: "evejs_launcher_mod_v1", requestId: `r-${action}`, action,
    mod: { id: modID, version: "1.0.0", identity: "x", root, path: path.join(root, "mods", modID) },
    runtime: { backend, evejsRoot: root, clientRoot: "" }, profile: null, settings: { global: {}, profile: {} } };
  const requestFile = path.join(root, `${modID}-${action}.request.json`);
  const resultFile = path.join(root, `${modID}-${action}.result.json`);
  fs.writeFileSync(requestFile, JSON.stringify(request));
  const helperFile = path.join(root, "mods", modID, "helper.js");
  if (!fs.existsSync(helperFile)) fs.writeFileSync(helperFile, 'require("../reverie-core/helper").main(__dirname);\n');
  const out = spawnSync(process.execPath, [helperFile, "--request", requestFile, "--result", resultFile], { encoding: "utf8", env: { ...env, NODE_OPTIONS: "" } });
  assert.ok(fs.existsSync(resultFile), out.stdout + out.stderr);
  return JSON.parse(fs.readFileSync(resultFile, "utf8"));
}

test("helper install hands the launcher a text region in the file's own line endings", () => {
  const result = helper("theta", "install");
  assert.strictEqual(result.state, "ready", result.message);
  assert.strictEqual(result.requestId, "r-install");
  assert.deepStrictEqual(Object.keys(result).sort(), ["arguments", "contributions", "environment", "message", "protocol", "requestId", "restartRequired", "state", "success"]);
  assert.deepStrictEqual(result.contributions, [{ base: "evejs", path: "server/src/lib/shared.js", format: "text", key: ["// <b>", "// </b>"], value: `${CRLF}exports.b = 20;${CRLF}` }]);
  assert.strictEqual(readShared(), sharedOriginal, "the helper must not write the file itself");
});
// On Docker the server runs the game files built into its image, so the helper hands over no edits
// and writes nothing; the core makes the text edits as the files load (tested further down).
test("helper on Docker checks the mod and hands over no edits", () => {
  for (const action of ["install", "verify", "prepare_server_start"]) {
    const result = helper("theta", action, "docker");
    assert.strictEqual(result.state, "ready", `${action}: ${result.message}`);
    assert.deepStrictEqual(result.contributions, []);
  }
  assert.strictEqual(readShared(), sharedOriginal, "the helper must not write the file on Docker");
  assert.strictEqual(helper("lambda", "install", "docker").state, "failed", "an edit for another build is refused on Docker too");
  const staged = helper("eta", "install", "docker");
  assert.strictEqual(staged.state, "failed");
  assert.match(staged.message, /Native backend only/);
  assert.match(helper("theta", "install", "podman").message, /not podman/);
});
test("helper install refuses an edit written for another build", () => {
  const result = helper("lambda", "install");
  assert.strictEqual(result.state, "failed");
  assert.strictEqual(result.success, false);
  assert.match(result.message, /originalSha256/);
});
test("an edit whose hook point the build already carries is met with nothing written", () => {
  const builtFile = path.join(root, "server", "src", "lib", "builtIn.js");
  const builtText = ["// <c>", "// Reverie hook point, built into this tree", "exports.c = 3;", "// </c>", ""].join(CRLF);
  write("server/src/lib/builtIn.js", builtText);
  const edits = require(path.join(root, "mods", "reverie-core", "lib", "edits.js"));
  const xi = { id: "xi", dir: path.join(root, "mods", "xi"), reverie: { files: [
    { path: "server/src/lib/builtIn.js", format: "text", start: "// <c>", end: "// </c>", value: "\nexports.c = 30;\n",
      builtIn: "built into this tree", originalSha256: "0".repeat(64) }] } };
  const met = edits.resolveMod(xi, root);
  assert.deepStrictEqual(met.errors, []);
  assert.deepStrictEqual(met.contributions, []);
  assert.strictEqual(met.results[0].state, "builtin");
  // A marker the region's own text holds would read an applied edit as built in, so it is refused.
  xi.reverie.files[0].builtIn = "exports.c";
  assert.match(edits.resolveMod(xi, root).errors.join("\n"), /builtIn must be text the region itself does not contain/);
  // Without the marker in the file, the edit is checked against its build as before.
  xi.reverie.files[0].builtIn = "not in the file";
  assert.match(edits.resolveMod(xi, root).errors.join("\n"), /originalSha256/);
  assert.strictEqual(fs.readFileSync(builtFile, "utf8"), builtText);
});
test("helper install counts an installed client package as a met requirement", () => {
  // A client package has no loader.js, so the catalog never reads it as enabled.
  write("mods/mu-data/evejs-launcher.mod.json", manifest("mu-data", { kind: "client-package", activation: undefined, restart: "none" }));
  mod("nu", { disabled: true, extra: { requires: ["mu-data"] } });
  const result = helper("nu", "install");
  assert.strictEqual(result.state, "ready", result.message);
  mod("xi", { disabled: true, extra: { requires: ["missing-data"] } });
  const missing = helper("xi", "install");
  assert.strictEqual(missing.state, "failed");
  assert.match(missing.message, /requires missing-data/);
});
test("helper verify says a missing edit goes back at the next server start, and asks for nothing", () => {
  const result = helper("theta", "verify");
  assert.strictEqual(result.state, "ready", result.message);
  assert.match(result.message, /next time the game server starts/);
  assert.doesNotMatch(result.message, /[Dd]isable/);
});
test("helper puts back, before a server start, the edits an EveJS update took out", () => {
  // The update replaces release files and keeps mods/: the file holds the release's text again.
  const crypto = require("crypto");
  const releaseText = ["// <o>", "exports.o = 1;", "// </o>", "// <p>", "exports.p = 1;", "// </p>", ""].join(CRLF);
  const file = path.join(root, "server", "src", "lib", "updated.js");
  write("server/src/lib/updated.js", releaseText);
  // The game server's port, so the helper does not take a server running on this PC for its own.
  write("config/server.json", JSON.stringify({ network: { serverPort: 1 } }));
  const pin = (text) => crypto.createHash("sha256").update(text).digest("hex");
  const edit = (tag, more = {}) => ({ path: "server/src/lib/updated.js", format: "text", start: `// <${tag}>`, end: `// </${tag}>`, value: `\nexports.${tag} = 2;\n`, ...more });
  mod("omicron", { disabled: true, reverie: { reverieVersion: 1, id: "omicron", files: [
    edit("o", { originalSha256: pin("\nexports.o = 1;\n") }), edit("p", { originalSha256: pin("\nexports.p = 1;\n") })] } });
  const result = helper("omicron", "prepare_server_start");
  assert.strictEqual(result.state, "ready", result.message);
  assert.match(result.message, /put its changes back in server\/src\/lib\/updated\.js/);
  assert.deepStrictEqual(result.contributions, []);
  assert.deepStrictEqual(result.restartRequired, []);
  assert.strictEqual(fs.readFileSync(file, "utf8"), releaseText.replace("exports.o = 1;", "exports.o = 2;").replace("exports.p = 1;", "exports.p = 2;"));
  const kept = fs.readdirSync(path.join(root, "_local", "reverie", "repairs"));
  assert.strictEqual(kept.length, 1, "the replaced file is kept");
  assert.match(helper("omicron", "prepare_server_start").message, /is in place/);
  // Text that is not the release's own is never written over.
  fs.writeFileSync(file, releaseText.replace("exports.o = 1;", "exports.o = 7;"));
  const refused = helper("omicron", "prepare_server_start");
  assert.strictEqual(refused.state, "failed");
  assert.match(refused.message, /originalSha256/);
  assert.match(fs.readFileSync(file, "utf8"), /exports\.o = 7;/);
  // An edit with no pinned original has no proof of its place, so it is left for install.
  write("server/src/lib/updated.js", releaseText);
  mod("pi", { disabled: true, reverie: { reverieVersion: 1, id: "pi", files: [edit("o")] } });
  const unpinned = helper("pi", "prepare_server_start");
  assert.strictEqual(unpinned.state, "failed");
  assert.strictEqual(fs.readFileSync(file, "utf8"), releaseText);
});
test("helper writes a region in the line endings the launcher has on record", () => {
  // The launcher recorded the region when the file had LF, and the update brought it back in CRLF.
  const file = path.join(root, "server", "src", "lib", "updated.js");
  const releaseText = ["// <o>", "exports.o = 1;", "// </o>", "// <p>", "exports.p = 1;", "// </p>", ""].join(CRLF);
  const recorded = (tag) => ({ baseline: { value: `\nexports.${tag} = 1;\n` }, key: [`// <${tag}>`, `// </${tag}>`], layers: [{ owner: "omicron", state: { value: `\nexports.${tag} = 2;\n` } }] });
  write("_local/launcher-mods/contributions.json", JSON.stringify({ documents: { d1: { target: { path: file, format: "text" }, keys: { o: recorded("o"), p: recorded("p") } } } }));
  const asLauncherHasIt = releaseText.replace("\r\nexports.o = 1;\r\n", "\nexports.o = 2;\n").replace("\r\nexports.p = 1;\r\n", "\nexports.p = 2;\n");
  write("server/src/lib/updated.js", releaseText);
  assert.strictEqual(helper("omicron", "prepare_server_start").state, "ready");
  assert.strictEqual(fs.readFileSync(file, "utf8"), asLauncherHasIt);
  assert.match(helper("omicron", "prepare_server_start").message, /is in place/);
  // Reverie Core 0.4.3 and 0.4.4 wrote the region in the file's line endings. Any action mends it.
  write("server/src/lib/updated.js", releaseText.replace("exports.o = 1;", "exports.o = 2;").replace("exports.p = 1;", "exports.p = 2;"));
  assert.strictEqual(helper("omicron", "prepare_disable").state, "ready");
  assert.strictEqual(fs.readFileSync(file, "utf8"), asLauncherHasIt);
  fs.rmSync(path.join(root, "_local", "launcher-mods"), { recursive: true });
});
test("helper leaves a region the launcher has not recorded for the launcher's install", () => {
  // The launcher recorded region o of this mod. Region p came with a version copied in by hand.
  const file = path.join(root, "server", "src", "lib", "updated.js");
  const releaseText = ["// <o>", "exports.o = 1;", "// </o>", "// <p>", "exports.p = 1;", "// </p>", ""].join(CRLF);
  const recorded = (tag) => ({ baseline: { value: `\r\nexports.${tag} = 1;\r\n` }, key: [`// <${tag}>`, `// </${tag}>`], layers: [{ owner: "omicron", state: { value: `\r\nexports.${tag} = 2;\r\n` } }] });
  write("_local/launcher-mods/contributions.json", JSON.stringify({ documents: { d1: { target: { path: file, format: "text" }, keys: { o: recorded("o") } } } }));
  write("server/src/lib/updated.js", releaseText);
  const verified = helper("omicron", "verify");
  assert.strictEqual(verified.state, "ready", verified.message);
  assert.match(verified.message, /did not install this copy of omicron/);
  const started = helper("omicron", "prepare_server_start");
  assert.strictEqual(started.state, "ready", started.message);
  assert.match(started.message, /put its changes back in server\/src\/lib\/updated\.js/);
  assert.match(started.message, /with its Update button or with Remove and then Add ZIP/);
  assert.strictEqual(fs.readFileSync(file, "utf8"), releaseText.replace("exports.o = 1;", "exports.o = 2;"), "o is put back and p is left");
  // Once the launcher records p too, the next start puts it back.
  write("_local/launcher-mods/contributions.json", JSON.stringify({ documents: { d1: { target: { path: file, format: "text" }, keys: { o: recorded("o"), p: recorded("p") } } } }));
  assert.strictEqual(helper("omicron", "prepare_server_start").state, "ready");
  assert.strictEqual(fs.readFileSync(file, "utf8"), releaseText.replace("exports.o = 1;", "exports.o = 2;").replace("exports.p = 1;", "exports.p = 2;"));
  fs.rmSync(path.join(root, "_local", "launcher-mods"), { recursive: true });
});
test("cli enable applies a region, a staged file and a config key", () => {
  // enable ends with check, which fails on this tree's deliberate errors, so look for the line.
  const out = cli("enable", "eta");
  assert.match(out.stdout, /eta is enabled/, out.stdout + out.stderr);
  assert.strictEqual(readShared(), sharedOriginal.replace("exports.a = 1;", "exports.a = 10;"));
  assert.strictEqual(fs.readFileSync(path.join(root, "server", "src", "lib", "etaNew.js"), "utf8"), "module.exports = 'eta';\n");
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(root, "config", "mods", "eta.json"), "utf8")).eta.on, true);
});
test("a second mod's region in the same file sits beside the first", () => {
  const out = cli("enable", "theta");
  assert.match(out.stdout, /theta is enabled/, out.stdout + out.stderr);
  assert.match(readShared(), /exports\.a = 10;\r\n\/\/ <\/a>\r\n\/\/ <b>\r\nexports\.b = 20;/);
});
test("helper verify is ready once the edit is in place", () => assert.strictEqual(helper("theta", "verify").state, "ready"));
test("a region that overlaps another mod's is refused and nothing changes", () => {
  const before = readShared();
  const out = cli("enable", "iota");
  assert.strictEqual(out.status, 1);
  assert.match(out.stderr, /overlaps one held by eta/);
  assert.strictEqual(readShared(), before);
  assert.ok(fs.existsSync(path.join(root, "mods", "iota", "loader.js.disabled")));
});
test("the same region with different text is refused", () => {
  const out = cli("enable", "kappa");
  assert.strictEqual(out.status, 1);
  assert.match(out.stderr, /theta already holds this region with different text/);
});
test("disable restores only its own edits and keeps the user's", () => {
  fs.writeFileSync(sharedFile, readShared().replace("// user", "// user edit"));
  const out = cli("disable", "eta");
  assert.strictEqual(out.status, 0, out.stdout + out.stderr);
  assert.strictEqual(readShared(), sharedOriginal.replace("exports.b = 2;", "exports.b = 20;").replace("// user", "// user edit"));
  assert.ok(!fs.existsSync(path.join(root, "server", "src", "lib", "etaNew.js")));
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(root, "config", "mods", "eta.json"), "utf8")), { eta: {} });
});
test("disable refuses when its region was edited by hand, and changes nothing", () => {
  const edited = readShared().replace("exports.b = 20;", "exports.b = 21;");
  fs.writeFileSync(sharedFile, edited);
  const out = cli("disable", "theta");
  assert.strictEqual(out.status, 1);
  assert.match(out.stderr, /edited after this mod changed it/);
  assert.strictEqual(readShared(), edited);
  assert.ok(fs.existsSync(path.join(root, "mods", "theta", "loader.js")));
});

// Login scripts: the core's own client script goes first whenever the layer adds or edits types.
const loginScripts = require(path.join(CORE, "lib", "loginScripts"));
test("login scripts send the core's icon fix first when the layer has types", () => {
  const emptyMods = path.join(root, "no-mods");
  fs.mkdirSync(emptyMods, { recursive: true });
  const none = loginScripts.buildSources({ types: [], typeEdits: [], scripts: [] }, { modsDir: emptyMods });
  assert.strictEqual(none.sources.length, 0);
  const { sources, problems } = loginScripts.buildSources({ types: [{ typeID: 990001 }], scripts: [] }, { modsDir: emptyMods });
  assert.deepStrictEqual(problems, []);
  assert.strictEqual(sources.length, 1);
  assert.strictEqual(sources[0].id, "reverie.reverie-core");
  assert.match(sources[0].source, /^# Reverie preamble/);
  assert.match(sources[0].source, /def patch_icons\(\):/);
  assert.ok(!sources[0].source.includes("\r"));
  const edits = loginScripts.buildSources({ typeEdits: [{ typeID: 34 }] }, { modsDir: emptyMods });
  assert.strictEqual(edits.sources[0].id, "reverie.reverie-core");
});

// The launcher starts the server before it writes a new mod's layer into the client, and login
// scripts can only be registered at start, so they come from the installed mods' composition.
test("login scripts come from the installed mods when the client's layer is behind them", () => {
  const log = { warn() {}, info() {} };
  const saved = { mods: [{ id: "alpha", version: "1.0.0" }], scripts: [{ mod: "alpha", file: "a.py" }] };
  const freshLayer = { mods: [{ id: "alpha", version: "1.0.0" }, { id: "beta", version: "0.1.0" }], scripts: [{ mod: "alpha", file: "a.py" }, { mod: "beta", file: "b.py" }] };
  let composed = 0;
  const stub = (installed, errors = []) => ({
    layerMods: () => ({ mods: installed }),
    compose: () => { composed += 1; return { layer: freshLayer, errors }; },
  });
  const active = { active: true, layer: saved };
  const same = loginScripts.scriptLayer(active, log, stub([{ id: "alpha", version: "1.0.0" }]));
  assert.strictEqual(same.layer, saved);
  assert.strictEqual(same.fresh, false);
  assert.strictEqual(composed, 0, "an up-to-date client layer is used without composing");
  const added = loginScripts.scriptLayer(active, log, stub([{ id: "alpha", version: "1.0.0" }, { id: "beta", version: "0.1.0" }]));
  assert.strictEqual(added.layer, freshLayer);
  assert.strictEqual(added.fresh, true);
  const updated = loginScripts.scriptLayer(active, log, stub([{ id: "alpha", version: "1.1.0" }]));
  assert.strictEqual(updated.fresh, true, "an updated mod's scripts come from the new composition");
  const firstInstall = loginScripts.scriptLayer({ active: false, layer: null, reason: "the client is not patched yet" }, log, stub([{ id: "alpha", version: "1.0.0" }]));
  assert.strictEqual(firstInstall.layer, freshLayer, "a first install sends the scripts before the client was ever patched");
  const broken = loginScripts.scriptLayer(active, log, stub([{ id: "beta", version: "0.1.0" }], ["claims overlap"]));
  assert.strictEqual(broken.layer, saved, "a composition with errors falls back to the saved layer");
  const offBroken = loginScripts.scriptLayer({ active: false, layer: null }, log, stub([{ id: "beta", version: "0.1.0" }], ["claims overlap"]));
  assert.strictEqual(offBroken.layer, null);
});

// The client patch's ledger: a layer of login scripts alone changes no client file, but the server
// sends scripts only for the layer the ledger names, so the ledger has to stay.
test("a script-only layer keeps the client patch ledger, an empty one removes it", () => {
  const savedLocal = process.env.REVERIE_LOCAL_DIR;
  process.env.REVERIE_LOCAL_DIR = path.join(root, "_patch_local");
  try {
    const patchLib = require(path.join(root, "mods", "reverie-core", "client", "patch"));
    const tq = path.join(root, "fake-client");
    fs.mkdirSync(tq, { recursive: true });
    fs.writeFileSync(path.join(tq, require(path.join(root, "mods", "reverie-core", "client", "resfiles")).TEST_CLIENT_MARKER), "");
    const indexes = { tq, write() { throw new Error("nothing to write"); }, find() { return null; }, replace() {}, save() {} };
    const built = (hasScripts) => ({ indexes, outputs: [], dropped: [], layerSha256: "abc", languages: ["en-us"], hasScripts });
    patchLib.apply(built(true), { log() {} });
    assert.strictEqual(patchLib.readLedger().layerSha256, "abc");
    assert.deepStrictEqual(patchLib.readLedger().resources, {});
    patchLib.apply(built(false), { log() {} });
    assert.strictEqual(patchLib.readLedger(), null);
  } finally {
    if (savedLocal === undefined) delete process.env.REVERIE_LOCAL_DIR; else process.env.REVERIE_LOCAL_DIR = savedLocal;
  }
});

// The patch follows the client and EveJS folders the launcher is set to. It runs in a process of
// its own (test/clientFolders.js), because lib/paths.js fixes its folders when it is first loaded.
test("the client patch follows a copied, moved, shared or updated client folder", () => {
  const work = path.join(root, "client-folders");
  const fakeRoot = path.join(work, "evejs");
  fs.mkdirSync(path.join(fakeRoot, "server"), { recursive: true });
  const out = spawnSync(process.execPath, [path.join(CORE, "test", "clientFolders.js"), CORE, path.join(work, "clients")], {
    encoding: "utf8", timeout: 60000,
    env: { ...process.env, NODE_OPTIONS: "", REVERIE_REPO_ROOT: fakeRoot, REVERIE_LOCAL_DIR: path.join(fakeRoot, "_local") },
  });
  assert.strictEqual(out.status, 0, (out.stderr || out.stdout || "").slice(-1500));
});

// The launcher runs the installed helper before it updates it, so the released 0.1.2 helper has
// to get through its own update on this core (test/olderHelper.js).
test("the Reverie Client Data 0.1.2 helper can be updated from a client another EveJS folder patched", () => {
  const out = spawnSync(process.execPath, [path.join(CORE, "test", "olderHelper.js"), CORE, path.join(root, "older-helper")], {
    encoding: "utf8", timeout: 60000, env: { ...process.env, NODE_OPTIONS: "" },
  });
  assert.strictEqual(out.status, 0, (out.stderr || out.stdout || "").slice(-1500));
});

// The hook bus alone: revision() moves on every change to the handlers and on nothing else.
test("hook revision counts handlers turned on and off, not calls", () => {
  const saved = globalThis[Symbol.for("reverie.hooks")];
  try {
    const bus = require(path.join(CORE, "lib", "hooks")).createHooks({ log: { error() {} } });
    const face = globalThis[Symbol.for("reverie.hooks")];
    const start = face.revision();
    const offA = bus.on("a", 0, "x.rows", (rows) => rows.concat(1));
    assert.strictEqual(face.revision(), start + 1);
    assert.deepStrictEqual(face.run("x.rows", []), [1]);
    assert.strictEqual(face.revision(), start + 1);
    bus.off("b", "x.rows", null);
    assert.strictEqual(face.revision(), start + 1, "removing nothing is no change");
    offA();
    assert.strictEqual(face.revision(), start + 2);
    bus.on("a", 0, "x.rows", () => undefined);
    bus.removeMod("a");
    assert.strictEqual(face.revision(), start + 4);
  } finally {
    globalThis[Symbol.for("reverie.hooks")] = saved;
  }
});

// The resolver alone.
const order = require(path.join(CORE, "lib", "order"));
const rec = (id, more = {}) => ({ id, folder: id, kind: "loader", enabled: true, errors: [], requires: [], loadAfter: [], loadBefore: [], conflicts: [], ...more });
test("resolver keeps the saved order where edges allow", () => {
  const { order: list } = order.resolve([rec("a"), rec("b"), rec("c")], ["c", "a", "b"]);
  assert.deepStrictEqual(list.map((m) => m.id), ["c", "a", "b"]);
});
test("resolver honours loadBefore and loadAfter", () => {
  const { order: list } = order.resolve([rec("a", { loadAfter: ["c"] }), rec("b", { loadBefore: ["a"] }), rec("c")], ["a", "b", "c"]);
  assert.deepStrictEqual(list.map((m) => m.id), ["b", "c", "a"]);
});
test("resolver reports a cycle and loads the rest", () => {
  const { order: list, skipped } = order.resolve([rec("a", { loadAfter: ["b"] }), rec("b", { loadAfter: ["a"] }), rec("c")]);
  assert.deepStrictEqual(list.map((m) => m.id), ["c"]);
  assert.strictEqual(skipped.filter((s) => /cycle/.test(s.reason)).length, 2);
});
test("resolver: a declared conflict leaves out the later mod, and its dependents", () => {
  const { order: list, skipped } = order.resolve([rec("a", { conflicts: ["b"] }), rec("b"), rec("c", { requires: ["b"] })], ["a", "b", "c"]);
  assert.deepStrictEqual(list.map((m) => m.id), ["a"]);
  assert.deepStrictEqual(skipped.map((s) => s.id).sort(), ["b", "c"]);
});
test("resolver: a requirement on an installed client package is met, a missing one is not", () => {
  const client = rec("client-data", { kind: "client-package", enabled: false });
  const { order: list } = order.resolve([rec("core"), client, rec("feature", { requires: ["core", "client-data"] })]);
  assert.deepStrictEqual(list.map((m) => m.id), ["core", "feature"]);
  const { skipped } = order.resolve([rec("core"), rec("feature", { requires: ["core", "client-data"] })]);
  assert.deepStrictEqual(skipped.map((s) => s.id), ["feature"]);
});

// The service registry alone.
const servicesLib = require(path.join(CORE, "lib", "services"));
function registry() {
  const errors = [];
  return { errors, services: servicesLib.createServices({ log: { info() {}, warn() {}, error: (m) => errors.push(m) } }) };
}
test("service versions: same major, same or newer minor", () => {
  const ok = servicesLib.satisfies;
  assert.ok(ok("1.4.2", 1) && ok("1.4.2", "1.3") && ok("1.4.2", "1.4.2") && ok("1.4.2", undefined));
  assert.ok(!ok("1.4.2", 2) && !ok("1.4.2", "1.5") && !ok("1.4.2", "1.4.3") && !ok("2.0", 1));
});
test("services: when() attaches now or later, cleans up when the provider goes, and follows it back", () => {
  const { services, errors } = registry();
  const log = [];
  services.when("bots", "bot-jobs", 1, (jobs, from) => { log.push(`attach ${jobs.name} ${from.mod}`); return () => log.push("detach"); });
  services.provide("botmod", "bot-jobs", "1.0.0", { name: "a" });
  services.removeMod("botmod");
  services.provide("botmod", "bot-jobs", "1.1.0", { name: "b" });
  services.when("late", "bot-jobs", "1.1", (jobs) => { log.push(`late ${jobs.name}`); });
  assert.deepStrictEqual(log, ["attach a botmod", "detach", "attach b botmod", "late b"]);
  assert.deepStrictEqual(errors, []);
});
test("services: a second provider of one name is refused; a wrong major is not attached", () => {
  const { services } = registry();
  services.provide("one", "holds", "2.0", {});
  assert.throws(() => services.provide("two", "holds", "2.0", {}), /already provided by one/);
  let attached = false;
  services.when("user", "holds", 1, () => { attached = true; });
  assert.strictEqual(attached, false);
  assert.strictEqual(services.use("holds", 1), null);
  assert.ok(services.use("holds", 2));
});
test("services: removing the user mod runs its cleanups in reverse, and a throwing attach is logged", () => {
  const { services, errors } = registry();
  const log = [];
  services.provide("p", "s", "1", {});
  services.when("u", "s", () => () => log.push("first"));
  services.when("u", "s", () => () => log.push("second"));
  services.when("u", "s", () => { throw new Error("boom"); });
  services.removeMod("u");
  assert.deepStrictEqual(log, ["second", "first"]);
  assert.ok(errors.some((e) => /boom/.test(e)));
  assert.deepStrictEqual(services.status().used, []);
});
test("services: an async attach that settles after the provider left still cleans up", async () => {
  const { services } = registry();
  const log = [];
  services.provide("p", "s", "1", {});
  let release;
  services.when("u", "s", () => new Promise((resolve) => { release = () => resolve(() => log.push("cleaned")); }));
  services.removeMod("p");
  release();
  await new Promise((r) => setImmediate(r));
  assert.deepStrictEqual(log, ["cleaned"]);
});

// ---------------------------------------------------------------- market stock
// A market database with only the seed_stock table (market-common's own definition), and a stand-in
// market server that answers Health and AdjustSeedStock the way the real one does.
const marketLocal = path.join(root, "market-local");
process.env.REVERIE_LOCAL_DIR = marketLocal;
for (const name of ["paths", "marketStock"]) delete require.cache[require.resolve(path.join(CORE, "lib", name))];
const marketStockLib = require(path.join(CORE, "lib", "marketStock"));
const repoServer = path.resolve(CORE, "..", "..", "server");
let Sqlite = null;
try { Sqlite = require(require.resolve("better-sqlite3", { paths: [repoServer] })); } catch (_) { /* no SQLite here */ }
const marketFile = path.join(root, "market.sqlite");
function marketDb() { const db = new Sqlite(marketFile); db.pragma("busy_timeout = 5000"); return db; }
function seedMarket() {
  const db = marketDb();
  db.exec(`CREATE TABLE IF NOT EXISTS seed_stock (station_id INTEGER NOT NULL, solar_system_id INTEGER NOT NULL,
    constellation_id INTEGER NOT NULL, region_id INTEGER NOT NULL, type_id INTEGER NOT NULL, price REAL NOT NULL,
    quantity INTEGER NOT NULL, initial_quantity INTEGER NOT NULL, price_version INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL, PRIMARY KEY (station_id, type_id)) WITHOUT ROWID`);
  const put = db.prepare("INSERT INTO seed_stock VALUES (?, 30, 20, 10, ?, ?, ?, ?, 1, 'then')");
  put.run(1, 100, 1000, 50, 50);   // the type to stock like, at two stations
  put.run(2, 100, 1100, 40, 40);
  put.run(2, 300, 5, 9, 9);        // the seeder already sells the new type at station 2
  db.close();
}
const rowsOf = (typeID) => { const db = marketDb(); const out = db.prepare("SELECT station_id, price, quantity FROM seed_stock WHERE type_id = ? ORDER BY station_id").all(typeID); db.close(); return out; };
function fakeMarket() {
  const calls = [];
  return {
    calls,
    async call(method, params) {
      calls.push([method, params]);
      if (method === "Health") return { database_path: marketFile };
      if (method === "AdjustSeedStock") {
        const db = marketDb();
        const row = db.prepare("SELECT quantity FROM seed_stock WHERE station_id = ? AND type_id = ?").get(params.station_id, params.type_id);
        if (!row) { db.close(); throw new Error(`seed stock not found for station ${params.station_id} type ${params.type_id}`); }
        if (params.new_quantity !== undefined) db.prepare("UPDATE seed_stock SET quantity = ? WHERE station_id = ? AND type_id = ?").run(params.new_quantity, params.station_id, params.type_id);
        db.close();
        return {};
      }
      throw new Error(`unexpected ${method}`);
    },
  };
}
if (Sqlite) {
  test("market stock: stocked like another type, at its price ratio, beside the seeder's own rows, and taken back", async () => {
    seedMarket();
    let active = true;
    const market = fakeMarket();
    const logs = [];
    const stock = marketStockLib.createMarketStock({
      typeLayer: { layer: () => ({ marketStock: [{ typeID: 300, like: 100, basePrice: 2000, likeBasePrice: 1000, mod: "m" }] }) },
      host: { isModActive: () => active },
      log: { info: (m) => logs.push(m), warn: (m) => logs.push(m), error: (m) => logs.push(m) },
      client: market,
      blueprints: null,
    });
    const first = await stock.sync("test");
    assert.match(first.result, /added 1 rows/, JSON.stringify(first));
    assert.deepStrictEqual(rowsOf(300), [{ station_id: 1, price: 2000, quantity: 50 }, { station_id: 2, price: 5, quantity: 9 }]);
    assert.ok(market.calls.some(([m, p]) => m === "AdjustSeedStock" && p.station_id === 1 && p.delta_quantity === 0), "caches dropped for the new row");
    const ledger = JSON.parse(fs.readFileSync(marketStockLib.LEDGER(), "utf8"));
    assert.deepStrictEqual(ledger.databases[marketFile].rows, [{ stationID: 1, typeID: 300, mod: "m" }]);

    market.calls.length = 0;
    assert.strictEqual((await stock.sync("again")).result, "in place");
    assert.ok(!market.calls.some(([m]) => m === "AdjustSeedStock"), "a second sync changes nothing");

    // A reseed drops the row; the next sync puts it back.
    { const db = marketDb(); db.prepare("DELETE FROM seed_stock WHERE station_id = 1 AND type_id = 300").run(); db.close(); }
    assert.match((await stock.sync("reseed")).result, /added 1 rows, 1 lost to a reseed/);

    active = false;
    assert.match((await stock.sync("off")).result, /removed 1/);
    assert.deepStrictEqual(rowsOf(300), [{ station_id: 2, price: 5, quantity: 9 }], "only the seeder's row is left");
    assert.ok(market.calls.some(([m, p]) => m === "AdjustSeedStock" && p.station_id === 1 && p.new_quantity === 0), "emptied through the market first");
    assert.strictEqual(rowsOf(100).length, 2, "the type it was stocked like is untouched");
  });
  test("market stock: with the core gone, the helper's offline removal deletes only recorded rows", async () => {
    let active = true;
    const stock = marketStockLib.createMarketStock({
      typeLayer: { layer: () => ({ marketStock: [{ typeID: 300, like: 100, basePrice: 2000, likeBasePrice: 1000, mod: "m" }] }) },
      host: { isModActive: () => active },
      log: { info() {}, warn() {}, error() {} },
      client: fakeMarket(),
      blueprints: null,
    });
    // Runs after the test above has settled (this test's own promise is not in the list yet).
    await Promise.all([...pending]);
    await stock.sync("offline");
    assert.strictEqual(rowsOf(300).length, 2);
    assert.match(marketStockLib.removeAllOffline(repoServer), /1 rows\) was taken out/);
    assert.deepStrictEqual(rowsOf(300), [{ station_id: 2, price: 5, quantity: 9 }]);
    assert.strictEqual(marketStockLib.removeAllOffline(repoServer), "", "nothing left to remove the second time");
  });

  // Tech I blueprints in every region: a market of its own with the market server's summary
  // tables. Region 10 is seeded at station 1 and sells blueprint 500 only; region 11 has two NPC
  // stations in one system and one in another, and the seed left it empty.
  const blueprintFile = path.join(root, "market-blueprints.sqlite");
  const blueprintDb = () => { const db = new Sqlite(blueprintFile); db.pragma("busy_timeout = 5000"); return db; };
  const blueprintStockLib = require(path.join(CORE, "lib", "blueprintStock"));
  const blueprintWanted = () => ({
    blueprints: [{ typeID: 500, basePrice: 1000 }, { typeID: 501, basePrice: 4000 }],
    stations: [
      { stationID: 1, solarSystemID: 30, constellationID: 20, regionID: 10, name: "Seeded", security: 0.9, services: 5 },
      { stationID: 7, solarSystemID: 31, constellationID: 21, regionID: 11, name: "Lone", security: -0.2, services: 9 },
      { stationID: 8, solarSystemID: 32, constellationID: 21, regionID: 11, name: "Busy A", security: -0.4, services: 3 },
      { stationID: 9, solarSystemID: 32, constellationID: 21, regionID: 11, name: "Busy B", security: -0.4, services: 6 },
    ],
  });
  function seedBlueprintMarket() {
    const db = blueprintDb();
    db.exec(`CREATE TABLE seed_stock (station_id INTEGER NOT NULL, solar_system_id INTEGER NOT NULL,
        constellation_id INTEGER NOT NULL, region_id INTEGER NOT NULL, type_id INTEGER NOT NULL, price REAL NOT NULL,
        quantity INTEGER NOT NULL, initial_quantity INTEGER NOT NULL, price_version INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL, PRIMARY KEY (station_id, type_id)) WITHOUT ROWID;
      CREATE TABLE stations (station_id INTEGER PRIMARY KEY, solar_system_id INTEGER NOT NULL, constellation_id INTEGER NOT NULL,
        region_id INTEGER NOT NULL, station_name TEXT NOT NULL, security REAL NOT NULL);
      CREATE TABLE seed_buy_orders (station_id INTEGER NOT NULL, type_id INTEGER NOT NULL);
      CREATE TABLE market_orders (order_id INTEGER PRIMARY KEY, station_id INTEGER NOT NULL, region_id INTEGER NOT NULL,
        type_id INTEGER NOT NULL, price REAL NOT NULL, vol_remaining INTEGER NOT NULL, bid INTEGER NOT NULL, state TEXT NOT NULL);
      CREATE TABLE region_summaries (region_id INTEGER NOT NULL, type_id INTEGER NOT NULL, best_ask_price REAL,
        total_ask_quantity INTEGER NOT NULL, best_ask_station_id INTEGER, best_bid_price REAL, total_bid_quantity INTEGER NOT NULL,
        best_bid_station_id INTEGER, updated_at TEXT NOT NULL, PRIMARY KEY (region_id, type_id)) WITHOUT ROWID;
      CREATE TABLE system_seed_summaries (solar_system_id INTEGER NOT NULL, type_id INTEGER NOT NULL, best_ask_price REAL,
        total_ask_quantity INTEGER NOT NULL, best_ask_station_id INTEGER, best_bid_price REAL, total_bid_quantity INTEGER NOT NULL,
        best_bid_station_id INTEGER, updated_at TEXT NOT NULL, PRIMARY KEY (solar_system_id, type_id)) WITHOUT ROWID;
      INSERT INTO stations VALUES (1, 30, 20, 10, 'Seeded', 0.9);
      INSERT INTO seed_stock VALUES (1, 30, 20, 10, 100, 50, 700, 700, 1, 'then');
      INSERT INTO seed_stock VALUES (1, 30, 20, 10, 500, 1080, 700, 700, 1, 'then');
      INSERT INTO region_summaries VALUES (10, 500, 1080, 700, 1, NULL, 0, NULL, 'then');
      INSERT INTO system_seed_summaries VALUES (30, 500, 1080, 700, 1, NULL, 0, NULL, 'then');`);
    db.close();
  }
  const blueprintRows = () => { const db = blueprintDb(); const out = db.prepare("SELECT station_id, type_id, price, quantity FROM seed_stock WHERE type_id IN (500, 501) ORDER BY station_id, type_id").all(); db.close(); return out; };
  const blueprintCount = (table) => { const db = blueprintDb(); const out = db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n; db.close(); return out; };
  function blueprintMarket() {
    const calls = [];
    return {
      calls,
      async call(method, params) {
        calls.push([method, params]);
        if (method === "Health") return { database_path: blueprintFile };
        const db = blueprintDb();
        try {
          if (!db.prepare("SELECT 1 FROM seed_stock WHERE station_id = ? AND type_id = ?").get(params.station_id, params.type_id)) throw new Error("seed stock not found");
          if (params.new_quantity !== undefined) db.prepare("UPDATE seed_stock SET quantity = ? WHERE station_id = ? AND type_id = ?").run(params.new_quantity, params.station_id, params.type_id);
        } finally { db.close(); }
        return {};
      },
    };
  }
  test("market stock: every Tech I blueprint is sold in every region, at the market's price, and taken back", async () => {
    await Promise.all([...pending]);
    seedBlueprintMarket();
    let on = true;
    const market = blueprintMarket();
    // A mod's own blueprint, 600, is stocked like blueprint 500, so it follows 500 to the new hub.
    const stock = marketStockLib.createMarketStock({
      typeLayer: { layer: () => ({ marketStock: [{ typeID: 600, like: 500, basePrice: 2000, likeBasePrice: 1000, mod: "m" }] }) },
      host: { isModActive: () => true },
      log: { info() {}, warn() {}, error() {} },
      client: market,
      blueprints: { enabled: () => on, stamp: () => 0, wanted: blueprintWanted },
    });
    const modRows = () => { const db = blueprintDb(); const out = db.prepare("SELECT station_id FROM seed_stock WHERE type_id = 600 ORDER BY station_id").all().map((row) => row.station_id); db.close(); return out; };
    const first = await stock.sync("test");
    assert.match(first.result, /added 3 Tech I blueprint rows/, JSON.stringify(first));
    assert.deepStrictEqual(modRows(), [1, 9], "the mod's blueprint went to the hub in the same sync");
    // 500 sells for 1,080 against a base price of 1,000, so 501 goes on at 1.08 times its own.
    assert.deepStrictEqual(blueprintRows(), [
      { station_id: 1, type_id: 500, price: 1080, quantity: 700 },
      { station_id: 1, type_id: 501, price: 4320, quantity: 700 },
      { station_id: 9, type_id: 500, price: 1080, quantity: 700 },
      { station_id: 9, type_id: 501, price: 4320, quantity: 700 },
    ], "region 11's hub is the best-served station of its busiest system");
    assert.deepStrictEqual(first.blueprints, { rows: 3, regions: 2 });
    { const db = blueprintDb();
      assert.deepStrictEqual(db.prepare("SELECT best_ask_price, total_ask_quantity, best_ask_station_id FROM region_summaries WHERE region_id = 11 AND type_id = 501").get(), { best_ask_price: 4320, total_ask_quantity: 700, best_ask_station_id: 9 });
      assert.deepStrictEqual(db.prepare("SELECT best_ask_price, best_ask_station_id FROM system_seed_summaries WHERE solar_system_id = 32 AND type_id = 500").get(), { best_ask_price: 1080, best_ask_station_id: 9 });
      assert.strictEqual(db.prepare("SELECT station_name FROM stations WHERE station_id = 9").get().station_name, "Busy B", "the market learns of a station the seed left out");
      db.close(); }
    assert.ok(market.calls.some(([m, p]) => m === "AdjustSeedStock" && p.station_id === 9 && p.delta_quantity === 0), "the market server is told at the new station");

    market.calls.length = 0;
    assert.strictEqual((await stock.sync("again")).result, "in place");
    assert.ok(!market.calls.some(([m]) => m === "AdjustSeedStock"));

    on = false;
    const off = await stock.sync("off");
    assert.match(off.result, /removed 3 Tech I blueprint rows/, JSON.stringify(off));
    assert.deepStrictEqual(blueprintRows(), [{ station_id: 1, type_id: 500, price: 1080, quantity: 700 }], "only the seed's own blueprint row is left");
    assert.ok(market.calls.some(([m, p]) => m === "AdjustSeedStock" && p.station_id === 9 && p.new_quantity === 0), "the last row at a station is emptied through the market server");
    assert.deepStrictEqual(modRows(), [1], "the mod's blueprint left the hub with the blueprint it is stocked like");
    assert.strictEqual(blueprintCount("stations"), 1, "the station that was added is gone again");
    assert.strictEqual(blueprintCount("region_summaries"), 1);
    assert.strictEqual(blueprintCount("system_seed_summaries"), 1);

    // On again, then removed with no server running.
    on = true;
    await stock.sync("on");
    assert.strictEqual(blueprintRows().length, 4);
    assert.match(marketStockLib.removeAllOffline(repoServer), /5 rows\) was taken out/);
    assert.strictEqual(blueprintRows().length, 1);
    assert.deepStrictEqual(modRows(), []);
    assert.strictEqual(blueprintCount("stations"), 1);
    assert.strictEqual(blueprintCount("region_summaries"), 1);
  });
  // 0.6.2. A mod's stock placed at a named set of stations, on the same market: station 1 is
  // seeded and sells type 100 for 50, station 8 is a school the seed left out.
  test("market stock: stock placed at a set of stations goes to each one, at the market's price, and is taken back (0.6.2)", async () => {
    await Promise.all([...pending]);
    let active = true;
    const market = blueprintMarket();
    const asked = [];
    const stock = marketStockLib.createMarketStock({
      typeLayer: { layer: () => ({ marketStock: [
        { typeID: 700, like: 100, basePrice: 2000, likeBasePrice: 1000, mod: "m", at: "schools" },
        { typeID: 701, like: 999, basePrice: 300, likeBasePrice: 100, mod: "m", at: "schools" },
      ] }) },
      host: { isModActive: () => active },
      log: { info() {}, warn() {}, error() {} },
      client: market,
      blueprints: null,
      stationsAt: (set) => { asked.push(set); return [
        { stationID: 1, solarSystemID: 30, constellationID: 20, regionID: 10, name: "Seeded", security: 0.9 },
        { stationID: 8, solarSystemID: 32, constellationID: 21, regionID: 11, name: "School", security: 0.6 },
      ]; },
    });
    const placed = () => { const db = blueprintDb(); const out = db.prepare("SELECT station_id, type_id, price, quantity FROM seed_stock WHERE type_id IN (700, 701) ORDER BY station_id, type_id").all(); db.close(); return out; };
    const first = await stock.sync("test");
    assert.match(first.result, /added 4 rows/, JSON.stringify(first));
    assert.deepStrictEqual([...new Set(asked)], ["schools"]);
    // 100 sells for 50 against a base price of 1,000, so 700 goes on at 2,000 / 1,000 of that.
    // Nobody sells 999, so 701 goes on at its own base price with the default quantity.
    assert.deepStrictEqual(placed(), [
      { station_id: 1, type_id: 700, price: 100, quantity: 700 },
      { station_id: 1, type_id: 701, price: 300, quantity: 1000 },
      { station_id: 8, type_id: 700, price: 100, quantity: 700 },
      { station_id: 8, type_id: 701, price: 300, quantity: 1000 },
    ]);
    { const db = blueprintDb();
      assert.strictEqual(db.prepare("SELECT station_name FROM stations WHERE station_id = 8").get().station_name, "School", "the market learns of a school the seed left out");
      assert.deepStrictEqual(db.prepare("SELECT best_ask_price, total_ask_quantity, best_ask_station_id FROM region_summaries WHERE region_id = 11 AND type_id = 700").get(), { best_ask_price: 100, total_ask_quantity: 700, best_ask_station_id: 8 });
      assert.deepStrictEqual(db.prepare("SELECT best_ask_price, best_ask_station_id FROM system_seed_summaries WHERE solar_system_id = 32 AND type_id = 701").get(), { best_ask_price: 300, best_ask_station_id: 8 });
      db.close(); }
    const touches = market.calls.filter(([m, p]) => m === "AdjustSeedStock" && p.delta_quantity === 0).map(([, p]) => p.station_id);
    assert.deepStrictEqual(touches.sort(), [1, 8], "the market server is told once at each station");
    const ledger = JSON.parse(fs.readFileSync(marketStockLib.LEDGER(), "utf8")).databases[blueprintFile];
    assert.deepStrictEqual(ledger.rows[0], { stationID: 1, typeID: 700, mod: "m", at: "schools" });
    assert.deepStrictEqual(ledger.stations, [8]);

    market.calls.length = 0;
    assert.strictEqual((await stock.sync("again")).result, "in place");
    assert.ok(!market.calls.some(([m]) => m === "AdjustSeedStock"));

    active = false;
    assert.match((await stock.sync("off")).result, /removed 4/);
    assert.deepStrictEqual(placed(), []);
    assert.strictEqual(blueprintCount("stations"), 1, "the school that was added is gone again");
    assert.strictEqual(blueprintCount("region_summaries"), 1);
    assert.strictEqual(blueprintCount("system_seed_summaries"), 1);
    assert.strictEqual(blueprintRows().length, 1, "the seed's own rows are untouched");
  });
  test("market bids: a buy order at each station of a set, with the summaries, repriced and taken back (0.6.2)", async () => {
    await Promise.all([...pending]);
    const marketBidsLib = require(path.join(CORE, "lib", "marketBids"));
    const bidFile = path.join(root, "market-bids.sqlite");
    const bidDb = () => { const db = new Sqlite(bidFile); db.pragma("busy_timeout = 5000"); return db; };
    { const db = bidDb();
      db.exec(`CREATE TABLE seed_stock (station_id INTEGER NOT NULL, solar_system_id INTEGER NOT NULL,
          constellation_id INTEGER NOT NULL, region_id INTEGER NOT NULL, type_id INTEGER NOT NULL, price REAL NOT NULL,
          quantity INTEGER NOT NULL, initial_quantity INTEGER NOT NULL, price_version INTEGER NOT NULL DEFAULT 1,
          updated_at TEXT NOT NULL, PRIMARY KEY (station_id, type_id)) WITHOUT ROWID;
        CREATE TABLE seed_buy_orders (station_id INTEGER NOT NULL, solar_system_id INTEGER NOT NULL,
          constellation_id INTEGER NOT NULL, region_id INTEGER NOT NULL, type_id INTEGER NOT NULL, price REAL NOT NULL,
          quantity INTEGER NOT NULL, initial_quantity INTEGER NOT NULL, price_version INTEGER NOT NULL DEFAULT 1,
          updated_at TEXT NOT NULL, PRIMARY KEY (station_id, type_id)) WITHOUT ROWID;
        CREATE TABLE stations (station_id INTEGER PRIMARY KEY, solar_system_id INTEGER NOT NULL, constellation_id INTEGER NOT NULL,
          region_id INTEGER NOT NULL, station_name TEXT NOT NULL, security REAL NOT NULL);
        CREATE TABLE market_orders (order_id INTEGER PRIMARY KEY, station_id INTEGER NOT NULL, region_id INTEGER NOT NULL,
          type_id INTEGER NOT NULL, price REAL NOT NULL, vol_remaining INTEGER NOT NULL, bid INTEGER NOT NULL, state TEXT NOT NULL,
          source TEXT NOT NULL DEFAULT 'player');
        CREATE TABLE region_summaries (region_id INTEGER NOT NULL, type_id INTEGER NOT NULL, best_ask_price REAL,
          total_ask_quantity INTEGER NOT NULL, best_ask_station_id INTEGER, best_bid_price REAL, total_bid_quantity INTEGER NOT NULL,
          best_bid_station_id INTEGER, updated_at TEXT NOT NULL, PRIMARY KEY (region_id, type_id)) WITHOUT ROWID;
        CREATE TABLE system_seed_summaries (solar_system_id INTEGER NOT NULL, type_id INTEGER NOT NULL, best_ask_price REAL,
          total_ask_quantity INTEGER NOT NULL, best_ask_station_id INTEGER, best_bid_price REAL, total_bid_quantity INTEGER NOT NULL,
          best_bid_station_id INTEGER, updated_at TEXT NOT NULL, PRIMARY KEY (solar_system_id, type_id)) WITHOUT ROWID;
        INSERT INTO stations VALUES (1, 30, 20, 10, 'Seeded', 0.9);
        INSERT INTO seed_buy_orders VALUES (1, 30, 20, 10, 100, 40, 5000, 5000, 1, 'then');
        INSERT INTO seed_buy_orders VALUES (1, 30, 20, 10, 801, 7, 5000, 5000, 1, 'then');`);
      db.close(); }
    const calls = [];
    const market = { async call(method, params) {
      calls.push([method, params]);
      if (method === "Health") return { database_path: bidFile };
      const db = bidDb();
      try { if (!db.prepare("SELECT 1 FROM seed_stock WHERE station_id = ? AND type_id = ?").get(params.station_id, params.type_id)) throw new Error("seed stock not found"); } finally { db.close(); }
      return {};
    } };
    let wanted = [{ typeID: 800, price: 6000, at: "systems", mod: "m" }, { typeID: 801, price: 9000, at: "systems", mod: "m" }];
    let active = true;
    const bids = marketBidsLib.createMarketBids({
      typeLayer: { layer: () => ({ marketBids: wanted }) },
      host: { isModActive: () => active },
      log: { info() {}, warn() {}, error() {} },
      client: market,
      stationsAt: () => [
        { stationID: 1, solarSystemID: 30, constellationID: 20, regionID: 10, name: "Seeded", security: 0.9 },
        { stationID: 7, solarSystemID: 31, constellationID: 21, regionID: 11, name: "Lone", security: -0.2 },
        { stationID: 9, solarSystemID: 32, constellationID: 21, regionID: 11, name: "Busy", security: -0.4 },
      ],
    });
    const placed = () => { const db = bidDb(); const out = db.prepare("SELECT station_id, type_id, price, quantity FROM seed_buy_orders WHERE type_id IN (800, 801) ORDER BY station_id, type_id").all(); db.close(); return out; };
    const count = (table) => { const db = bidDb(); const out = db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n; db.close(); return out; };
    const first = await bids.sync("test");
    // The seeder's own bid for 801 at station 1 stands; every other place gets one, with the
    // quantity the seeder gives its own.
    assert.match(first.result, /wrote 5 buy orders/, JSON.stringify(first));
    assert.deepStrictEqual(placed(), [
      { station_id: 1, type_id: 800, price: 6000, quantity: 5000 },
      { station_id: 1, type_id: 801, price: 7, quantity: 5000 },
      { station_id: 7, type_id: 800, price: 6000, quantity: 5000 },
      { station_id: 7, type_id: 801, price: 9000, quantity: 5000 },
      { station_id: 9, type_id: 800, price: 6000, quantity: 5000 },
      { station_id: 9, type_id: 801, price: 9000, quantity: 5000 },
    ]);
    { const db = bidDb();
      assert.deepStrictEqual(db.prepare("SELECT best_bid_price, total_bid_quantity, best_bid_station_id, best_ask_price FROM region_summaries WHERE region_id = 11 AND type_id = 800").get(),
        { best_bid_price: 6000, total_bid_quantity: 10000, best_bid_station_id: 7, best_ask_price: null });
      assert.deepStrictEqual(db.prepare("SELECT best_bid_price, best_bid_station_id FROM system_seed_summaries WHERE solar_system_id = 32 AND type_id = 801").get(), { best_bid_price: 9000, best_bid_station_id: 9 });
      assert.strictEqual(db.prepare("SELECT COUNT(*) AS n FROM stations").get().n, 3, "the market learns of the stations the seed left out");
      assert.strictEqual(db.prepare("SELECT COUNT(*) AS n FROM seed_stock").get().n, 0, "the stock rows made for the calls are gone again");
      db.close(); }
    // One call for each region and type that changed: 800 in two regions, 801 in one.
    assert.strictEqual(calls.filter(([m, p]) => m === "AdjustSeedStock" && p.delta_quantity === 0).length, 3);
    const ledger = JSON.parse(fs.readFileSync(marketBidsLib.LEDGER(), "utf8")).databases[bidFile];
    assert.deepStrictEqual(ledger.rows[0], { stationID: 1, typeID: 800, price: 6000, mod: "m", at: "systems" });
    assert.deepStrictEqual(ledger.stations.sort(), [7, 9]);

    calls.length = 0;
    assert.strictEqual((await bids.sync("again")).result, "in place");
    assert.ok(!calls.some(([m]) => m === "AdjustSeedStock"));

    wanted = [{ typeID: 800, price: 6500, at: "systems", mod: "m" }, { typeID: 801, price: 9000, at: "systems", mod: "m" }];
    assert.match((await bids.sync("price")).result, /repriced 3/);
    assert.strictEqual(placed().filter((row) => row.type_id === 800 && row.price === 6500).length, 3);

    active = false;
    assert.match((await bids.sync("off")).result, /removed 5/);
    assert.deepStrictEqual(placed(), [{ station_id: 1, type_id: 801, price: 7, quantity: 5000 }], "the seeder's own bid is untouched");
    assert.strictEqual(count("stations"), 1, "the stations that were added are gone again");
    assert.strictEqual(count("region_summaries"), 0);
    assert.strictEqual(count("system_seed_summaries"), 0);

    active = true;
    await bids.sync("on");
    assert.match(marketBidsLib.removeAllOffline(repoServer), /\(5\) were taken out/);
    assert.strictEqual(placed().length, 1);
    assert.strictEqual(marketBidsLib.removeAllOffline(repoServer), "", "nothing left to remove the second time");
  });

  test("market bids: a running mod hands its entries over, fills only what nobody bids for, and keeps its rows across a restart", async () => {
    await Promise.all([...pending]);
    const marketBidsLib = require(path.join(CORE, "lib", "marketBids"));
    const bidFile = path.join(root, "market-bids.sqlite");
    const bidDb = () => { const db = new Sqlite(bidFile); db.pragma("busy_timeout = 5000"); return db; };
    const market = { async call(method) { if (method === "Health") return { database_path: bidFile }; return {}; } };
    const make = () => marketBidsLib.createMarketBids({
      typeLayer: { layer: () => ({ marketBids: [{ typeID: 900, price: 50, at: "systems", mod: "layered" }] }) },
      host: { isModActive: () => true },
      log: { info() {}, warn() {}, error() {} },
      client: market,
      stationsAt: () => [{ stationID: 7, solarSystemID: 31, constellationID: 21, regionID: 11, name: "Lone", security: -0.2 }],
    });
    const placed = () => { const db = bidDb(); const out = db.prepare("SELECT type_id, price FROM seed_buy_orders WHERE station_id = 7 ORDER BY type_id").all(); db.close(); return out; };
    const bids = make();
    // 801 has the seeder's bid at station 1, so the entry that fills only unbid types is left
    // out; 900 is the layer's and keeps the layer's price; a price of nothing is dropped.
    await bids.set("live", [
      { typeID: 801, price: 9000, at: "systems", unbidOnly: true },
      { typeID: 802, price: 300, at: "systems", unbidOnly: true },
      { typeID: 900, price: 1, at: "systems" },
      { typeID: 803, price: 0, at: "systems" },
      { typeID: 804, price: 5, at: "nowhere" },
    ]);
    assert.deepStrictEqual(placed(), [{ type_id: 802, price: 300 }, { type_id: 900, price: 50 }]);
    // After a restart the mod has not spoken yet, and its rows stay until it does.
    const restarted = make();
    assert.strictEqual((await restarted.sync("start")).result, "in place");
    assert.deepStrictEqual(placed(), [{ type_id: 802, price: 300 }, { type_id: 900, price: 50 }]);
    await restarted.set("live", []);
    assert.deepStrictEqual(placed(), [{ type_id: 900, price: 50 }]);
    marketBidsLib.removeAllOffline(repoServer);
    assert.deepStrictEqual(placed(), []);
  });

  test("market bids: the systems set is one station a solar system, the one with the most services", () => {
    const srcRoot = path.join(root, "bid-src");
    fs.mkdirSync(path.join(srcRoot, "services", "_shared"), { recursive: true });
    fs.writeFileSync(path.join(srcRoot, "services", "_shared", "referenceData.js"), `module.exports = { TABLE: { STATIONS: "stations" }, readStaticRows: () => [
      { stationID: 5, solarSystemID: 30, constellationID: 20, regionID: 10, stationName: "A", serviceIDs: [1] },
      { stationID: 6, solarSystemID: 30, constellationID: 20, regionID: 10, stationName: "B", serviceIDs: [1, 2] },
      { stationID: 4, solarSystemID: 31, constellationID: 20, regionID: 10, stationName: "C", serviceIDs: [1] },
      { stationID: 3, solarSystemID: 31, constellationID: 20, regionID: 10, stationName: "D", serviceIDs: [2] },
    ] };\n`);
    assert.deepStrictEqual(blueprintStockLib.stationsAt("systems", srcRoot).map((station) => station.stationID), [3, 6]);
  });

  test("market stock: the Tech I blueprint list keeps Tech I products with a market group and a price", () => {
    const fakeSrc = path.join(root, "blueprint-src");
    fs.mkdirSync(path.join(fakeSrc, "services", "_shared"), { recursive: true });
    fs.writeFileSync(path.join(fakeSrc, "services", "_shared", "referenceData.js"), `
      const types = [
        { typeID: 1, published: true, marketGroupID: 2, basePrice: 100 }, { typeID: 11, published: true, metaGroupID: 1 },
        { typeID: 2, published: true, marketGroupID: 2, basePrice: 100 }, { typeID: 12, published: true, metaGroupID: 2 },
        { typeID: 3, published: true, marketGroupID: 0, basePrice: 100 }, { typeID: 13, published: true },
        { typeID: 4, published: true, marketGroupID: 2, basePrice: 100 }, { typeID: 14, published: true, metaGroupID: 54 },
        { typeID: 5, published: true, marketGroupID: 2, basePrice: 100 }, { typeID: 15, published: true },
      ];
      const make = (blueprintTypeID, productTypeID) => ({ blueprintTypeID, productTypeID, activities: { manufacturing: {} } });
      module.exports = {
        TABLE: { ITEM_TYPES: "itemTypes", STATIONS: "stations" },
        readStaticRows: (table) => table === "itemTypes" ? types : [],
        readStaticTable: (name) => name === "industryBlueprints"
          ? { blueprintDefinitions: [make(1, 11), make(2, 12), make(3, 13), make(4, 14), make(5, 15)] }
          : { typesByTypeID: { 15: { attributes: { 422: 2 } } } },
      };`);
    assert.deepStrictEqual(blueprintStockLib.tech1Blueprints(fakeSrc).map((entry) => entry.typeID), [1, 4]);
  });
} else {
  console.log("--    market stock tests skipped: better-sqlite3 is not in the repo's server folder");
}

// The type layer's after pass (core 0.3.0): contributions from other mods, ctx.require, and the
// edit rights that edits.categories, edits.groups and contributors give. A tree of its own, so the
// mods above never reach the composer.
{
  const composeRoot = path.join(root, "compose");
  const put = (file, value) => {
    fs.mkdirSync(path.dirname(path.join(composeRoot, file)), { recursive: true });
    fs.writeFileSync(path.join(composeRoot, file), typeof value === "string" ? value : JSON.stringify(value, null, 2));
  };
  fs.cpSync(CORE, path.join(composeRoot, "mods", "reverie-core"), { recursive: true, filter: (src) => !src.startsWith(path.join(CORE, "test")) });
  put("_local/gameStore/data/itemTypes/data.json", { types: [
    { typeID: 100, groupID: 10, categoryID: 6, basePrice: 100, typeName: "Hull" },
    { typeID: 200, groupID: 20, categoryID: 6, basePrice: 200, typeName: "Other hull" },
    { typeID: 300, groupID: 30, categoryID: 7, basePrice: 300, typeName: "Module" },
    { typeID: 400, groupID: 40, categoryID: 8, basePrice: 400, typeName: "Charge" },
  ] });
  put("_local/gameStore/data/typeDogma/data.json", { typesByTypeID: {}, attributeTypesByID: {}, effectTypesByID: {} });
  const layerMod = (id, reverie, layer, more = {}) => {
    put(`mods/${id}/evejs-launcher.mod.json`, manifest(id, more));
    put(`mods/${id}/loader.js`, 'require("../reverie-core/register")(__dirname);\n');
    put(`mods/${id}/reverie.json`, { reverieVersion: 1, id, client: { layer: "layer.js" }, ...reverie });
    put(`mods/${id}/layer.js`, layer);
  };
  const row = (typeID, groupID, categoryID) => ({ typeID, groupID, categoryID, basePrice: 50, typeName: `T${typeID}` });
  // "base" loads first and reads what the later mods hand it in its after pass.
  layerMod("base", { claims: { types: [9001] }, edits: { categories: [6], groups: [40] } }, `"use strict";
exports.build = () => ({ types: [{ typeID: 9001, cloneFrom: 100, row: ${JSON.stringify(row(9001, 10, 6))} }], clientData: { built: true } });
exports.after = (ctx) => {
  const given = ctx.contributions();
  let outside = null;
  try { ctx.require("partner", "../base/layer.js"); } catch (error) { outside = error.message; }
  return {
    clientData: { given: given.map((c) => ({ mod: c.mod, version: c.version, data: c.data })),
      helper: ctx.require("partner", "helper.js").name, missing: ctx.require("nobody", "x.js"), outside },
    typeEdits: [
      { typeID: 9101, row: { typeName: "Edited partner type" } },
      { typeID: 300, row: { typeName: "Listed by partner" } },
      { typeID: 200, row: { typeName: "In category 6" } },
      { typeID: 400, row: { typeName: "In group 40" } },
      { typeID: 9201, row: { typeName: "Not mine to edit" } },
    ],
  };
};
`);
  // "partner" hands base data from its build, which wins over reverie.json's, and lists type 300.
  // It also gives its own type reprocessing materials, and tries to give some to CCP's type 300 (core 0.5.0).
  layerMod("partner", { claims: { types: [9101] }, edits: { types: [300] }, contributes: { base: { from: "reverie.json" } } }, `"use strict";
exports.build = () => ({ types: [{ typeID: 9101, cloneFrom: 100, row: ${JSON.stringify(row(9101, 10, 6))} }], contributes: { base: { from: "layer" } },
  materials: [{ typeID: 9101, materials: [{ materialTypeID: 400, quantity: 12.4 }], family: "fuel" }, { typeID: 300, materials: [{ materialTypeID: 400, quantity: 1 }] }] });
`, { version: "2.1.0" });
  put("mods/partner/helper.js", 'module.exports = { name: "partner helper" };\n');
  // "quiet" contributes a file; "stray" points outside itself; "loner" adds a type in category 7
  // without contributing, so base may not touch it.
  layerMod("quiet", { contributes: { base: "data/forBase.json" } }, "exports.build = () => ({});\n");
  put("mods/quiet/data/forBase.json", { bays: [1, 2] });
  layerMod("stray", { contributes: { base: "../partner/helper.js" } }, "exports.build = () => ({});\n");
  layerMod("zloner", { claims: { types: [9201] } }, `exports.build = () => ({ types: [{ typeID: 9201, cloneFrom: 300, row: ${JSON.stringify(row(9201, 30, 7))} }] });\n`);
  // "intree" finds its feature in this tree's own files and stays out (core 0.4.0); "elsewhere"
  // names a file this tree does not have, so its layer goes in.
  put("server/src/services/local/feature.js", "// the tree's own copy of the feature\n");
  layerMod("intree", { claims: { types: [9301] }, localBuild: ["server/src/services/missing.js", "server/src/services/local/feature.js"] },
    `exports.build = () => ({ types: [{ typeID: 9301, cloneFrom: 100, row: ${JSON.stringify(row(9301, 10, 6))} }] });\n`);
  layerMod("elsewhere", { claims: { types: [9401] }, localBuild: ["server/src/services/missing.js"] },
    `exports.build = () => ({ types: [{ typeID: 9401, cloneFrom: 100, row: ${JSON.stringify(row(9401, 10, 6))} }] });\n`);

  const saved = {};
  for (const key of ["REVERIE_REPO_ROOT", "REVERIE_SERVER_ROOT", "REVERIE_LOCAL_DIR"]) { saved[key] = process.env[key]; delete process.env[key]; }
  let composed = null;
  try { composed = require(path.join(composeRoot, "mods", "reverie-core", "client", "compose")).compose(); } finally {
    for (const [key, value] of Object.entries(saved)) if (value !== undefined) process.env[key] = value;
  }
  const { layer, errors } = composed;
  const data = layer.clientData.base || {};
  const edited = new Map(layer.typeEdits.map((edit) => [edit.typeID, edit.row.typeName]));

  test("compose: the after pass merges its clientData over the build's", () => assert.strictEqual(data.built, true));
  test("compose: a mod whose feature the tree already has stays out, with a note; one whose file is missing goes in", () => {
    const typeIDs = new Set(layer.types.map((type) => type.typeID));
    assert.ok(!typeIDs.has(9301));
    assert.ok(typeIDs.has(9401));
    assert.ok(composed.notes.some((note) => note === "intree: left out, since this tree has it in its own files (server/src/services/local/feature.js)"), composed.notes.join("\n"));
  });
  test("compose: contributions arrive in load order, a layer's own over reverie.json's, a file read from the mod", () => {
    assert.deepStrictEqual(data.given, [
      { mod: "partner", version: "2.1.0", data: { from: "layer" } },
      { mod: "quiet", version: "1.0.0", data: { bays: [1, 2] } },
    ]);
  });
  test("compose: a contribution file outside its mod is refused", () => {
    assert.ok(errors.some((error) => /^stray: its contribution to base .*outside the mod/.test(error)), errors.join("\n"));
  });
  test("compose: ctx.require reads another mod's file, null for a missing mod, and never leaves that mod", () => {
    assert.strictEqual(data.helper, "partner helper");
    assert.strictEqual(data.missing, null);
    assert.match(String(data.outside), /reaches outside that mod/);
  });
  test("compose: edit rights from a contributor's types, its edits.types, edits.categories and edits.groups", () => {
    assert.strictEqual(edited.get(9101), "Edited partner type");
    assert.strictEqual(edited.get(300), "Listed by partner");
    assert.strictEqual(edited.get(200), "In category 6");
    assert.strictEqual(edited.get(400), "In group 40");
  });
  test("compose: a type outside every right stays unedited", () => {
    assert.ok(!edited.has(9201));
    assert.ok(errors.some((error) => error === "base: edits type 9201, which it does not list in reverie.json edits.types"), errors.join("\n"));
    assert.strictEqual(errors.length, 3, errors.join("\n"));
  });
  test("compose: a mod gives reprocessing materials to its own types only", () => {
    assert.deepStrictEqual(layer.materials, [{ typeID: 9101, materials: [{ materialTypeID: 400, quantity: 12 }], recyclable: true, refinable: false, skillTypeID: 0, family: "fuel", mod: "partner" }]);
    assert.ok(errors.includes("partner: gives materials to type 300, which it does not add"), errors.join("\n"));
  });
  test("compose: an item no layer gave materials is named as one that cannot be reprocessed", () => {
    assert.ok(composed.unreprocessable.some((item) => item.typeID === 9201 && item.mod === "zloner"), JSON.stringify(composed.unreprocessable));
    assert.ok(composed.notes.some((note) => note.startsWith("zloner: type 9201 (") && note.includes("cannot be reprocessed")), composed.notes.join("\n"));
  });
}

// Reprocessing materials for what mods add (core 0.6.3, client/defaultMaterials.js): from the
// blueprint, with a Tech I input counted as its own materials, else from the variation parent,
// else from the type the item was cloned from.
{
  const { derive } = require(path.join(CORE, "client", "defaultMaterials"));
  const game = new Map([
    [34, { typeID: 34, categoryID: 4 }], [35, { typeID: 35, categoryID: 4 }], [11399, { typeID: 11399, categoryID: 4 }],
    [500, { typeID: 500, categoryID: 7, portionSize: 1, name: "Old Laser" }], [600, { typeID: 600, categoryID: 7, portionSize: 1 }],
    [700, { typeID: 700, categoryID: 8, portionSize: 100, name: "Old Missile" }],
  ]);
  const gameMaterials = new Map([[500, [{ materialTypeID: 34, quantity: 9 }]], [600, [{ materialTypeID: 35, quantity: 7 }]]]);
  const type = (typeID, categoryID, more = {}) => ({ typeID, mod: "m", cloneFrom: more.cloneFrom || 0, client: { variationParentTypeID: more.parent || null }, row: { typeID, categoryID, portionSize: more.portion || 1, name: `T${typeID}` } });
  const blueprint = (productTypeID, quantity, materials) => ({ mod: "m", definition: { activities: { manufacturing: { products: [{ typeID: productTypeID, quantity }], materials } } } });
  const result = derive({
    types: [
      type(9000, 7), type(9001, 7, { parent: 9000 }), type(9002, 7, { parent: 9000 }), type(9003, 8, { portion: 100 }),
      type(9004, 7, { cloneFrom: 600 }), type(9005, 7), type(9006, 17), type(9007, 7),
    ],
    typeEdits: [{ typeID: 500, row: { name: "Cutter" } }, { typeID: 600, row: {} }, { typeID: 700, row: {} }, { typeID: 9000, row: {} }],
    blueprintEdits: [{ blueprintTypeID: 701, mods: ["m"], activities: { manufacturing: { products: [{ typeID: 700, quantity: 100 }], materials: [{ typeID: 34, quantity: 60 }] } } }],
    blueprints: [
      blueprint(9000, 1, [{ typeID: 34, quantity: 100 }, { typeID: 35, quantity: 20 }]),
      blueprint(9002, 1, [{ typeID: 9000, quantity: 1 }, { typeID: 11399, quantity: 3 }]),
      blueprint(9003, 100, [{ typeID: 34, quantity: 50 }]),
      blueprint(500, 1, [{ typeID: 34, quantity: 40 }]),
      blueprint(9006, 1, [{ typeID: 34, quantity: 5 }]),
    ],
    materials: [{ typeID: 9007, materials: [{ materialTypeID: 35, quantity: 1 }] }],
    tables: { itemType: (id) => game.get(Number(id)) || null, materials: (id) => gameMaterials.get(Number(id)) || [] },
  });
  const given = new Map(result.materials.map((entry) => [entry.typeID, entry]));
  const list = (typeID) => (given.get(typeID) || { materials: [] }).materials.map((m) => [m.materialTypeID, m.quantity]);
  test("default materials: a module gives what its blueprint takes", () => assert.deepStrictEqual(list(9000), [[34, 100], [35, 20]]));
  test("default materials: a version with no blueprint gives what its variation parent gives", () => assert.deepStrictEqual(list(9001), [[34, 100], [35, 20]]));
  test("default materials: a Tech II blueprint's Tech I input counts as its own materials", () => assert.deepStrictEqual(list(9002), [[34, 100], [35, 20], [11399, 3]]));
  test("default materials: a charge built in batches gives a batch's materials per portion", () => assert.deepStrictEqual(list(9003), [[34, 50]]));
  test("default materials: an item with neither takes the materials of the type it was cloned from", () => assert.deepStrictEqual(list(9004), [[35, 7]]));
  test("default materials: an item with nothing to go on is reported, a commodity is left alone, and a layer's own entry is kept", () => {
    assert.deepStrictEqual(result.missing.map((item) => item.typeID), [9005]);
    assert.ok(!given.has(9006) && !given.has(9007));
  });
  test("default materials: an edited game type built from a layer blueprint gives that blueprint's materials, with its row", () => {
    assert.deepStrictEqual(list(500), [[34, 40]]);
    assert.deepStrictEqual(given.get(500).row, { name: "Cutter", groupID: 0, categoryID: 7, groupName: "", portionSize: 1, basePrice: 0, published: true });
    assert.ok(!given.has(600));
  });
  test("default materials: an edited game type whose game blueprint a mod rewrote gives the rewritten materials", () => {
    assert.deepStrictEqual(list(700), [[34, 60]]);
    assert.strictEqual(given.get(700).mod, "m");
  });
  test("default materials: no type gets two entries, a type one mod adds and another edits included", () => {
    assert.strictEqual(result.materials.length, new Set(result.materials.map((entry) => entry.typeID)).size);
    assert.ok(!given.get(9000).row);
  });
}

// A protocol 2 localization pickle (the shape Scarlet's own tools write) is decoded and written
// again, and str keys must stay str: the client's ParseToken refuses unicode keys in a token table.
test("pickle: a decoded localization file keeps its str keys as str when written again", () => {
  const pickle = require(path.join(CORE, "client", "pickle"));
  const bytes = (text) => new pickle.PyBytes(Buffer.from(text, "latin1"));
  const token = new Map([[bytes("conditionalValues"), []], [bytes("variableType"), 10], [bytes("variableName"), bytes("IP")]]);
  const messages = new Map([[40, pickle.tuple("Unable to connect to {IP}.", null, new Map([["{IP}", token]]))]]);
  const original = pickle.dumps(pickle.tuple(bytes("en-us"), messages));
  assert.ok(pickle.dumps(pickle.loads(original)).equals(original), "a plain round trip changes the bytes");
  const added = pickle.loads(pickle.addMessages(original, { 41: "Added" }));
  added[1].delete(41);
  assert.ok(pickle.dumps(added).equals(original), "adding a message changed the entries already there");
});

// The launcher refuses a helper message with a control character, a lone surrogate or more than
// 4096 characters, and then shows its own refusal in place of the reason.
test("helper: every message is plain text the launcher accepts", () => {
  const helper = require(path.join(CORE, "helper"));
  const accepted = (text) => typeof text === "string" && Array.from(text).length <= 4096 &&
    !Array.from(text).some((c) => c.codePointAt(0) < 32 || (c.codePointAt(0) >= 0xd800 && c.codePointAt(0) <= 0xdfff));
  assert.strictEqual(helper.plainMessage("one\r\ntwo\n\n  three\tfour"), "one; two; three four");
  assert.strictEqual(helper.plainMessage("Wrote 3 files."), "Wrote 3 files.");
  for (const text of ["a\nb", "x".repeat(9000), "lone \ud800 surrogate", "\u0000\u001b[31mred", "", null, undefined, new Error("at\n    stack").stack]) {
    const out = helper.plainMessage(text);
    assert.ok(accepted(out) && out.length > 0, JSON.stringify(out).slice(0, 80));
  }
  const error = new Error("The installed mods' type layers do not fit together:\nfirst\nsecond");
  error.lines = ["first", "second\n    at somewhere"];
  assert.strictEqual(helper.plainMessage(helper.errorText(error)), "The installed mods' type layers do not fit together: first; second");
});

// The Docker image's shape: game files that are never edited, no _local in the EveJS folder, and
// EVEJS_DATA_ROOT naming the data volume. A mod's text edit must reach the code as it compiles,
// again after a hot reload, and never reach the disk; the core's state goes to the data root.
const dockerRoot = fs.mkdtempSync(path.join(os.tmpdir(), "reverie-docker-"));
{
  const put = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(dockerRoot, file)), { recursive: true });
    fs.writeFileSync(path.join(dockerRoot, file), text);
  };
  fs.cpSync(path.join(root, "mods", "reverie-core"), path.join(dockerRoot, "mods", "reverie-core"), { recursive: true });
  const editedOriginal = ["\"use strict\";", "// <rate>", "const rate = 1;", "// </rate>", "module.exports = { rate: () => rate };", ""].join(CRLF);
  put("server/package.json", JSON.stringify({ name: "fake", type: "commonjs" }));
  put("server/src/lib/edited.js", editedOriginal);
  put("server/check.js", [
    "\"use strict\";",
    "const first = require(\"./src/lib/edited\").rate();",
    "delete require.cache[require.resolve(\"./src/lib/edited\")];",
    "const again = require(\"./src/lib/edited\").rate();",
    "const core = globalThis[Symbol.for(\"reverie.core\")];",
    "const fs = require(\"fs\");",
    "const path = require(\"path\");",
    "const published = fs.existsSync(path.join(core.paths.handoffDir, \"typeLayer.json\"));",
    "const before = core.typeLayer.status();",
    "fs.writeFileSync(path.join(core.paths.handoffDir, \"clientPatch.json\"), JSON.stringify({ layerSha256: before.sha256 }));",
    "const after = core.typeLayer.status();",
    "const layerFile = path.join(core.paths.reverieDir, \"typeLayer.json\");",
    "const sameLayer = fs.existsSync(layerFile) && fs.readFileSync(layerFile).equals(fs.readFileSync(path.join(core.paths.handoffDir, \"typeLayer.json\")));",
    "console.log(\"RESULT \" + JSON.stringify({ first, again, localDir: core.paths.localDir, sources: core.patcher.status().sources,",
    "  published, sameLayer, before: before.active, after: after.active, afterReason: after.reason, reloadFile: core.paths.reloadFile }));",
    "",
  ].join("\n"));
  const lf = (text) => text.replace(/\r\n/g, "\n");
  const regionText = lf(editedOriginal).split("// <rate>")[1].split("// </rate>")[0];
  const sha = require("crypto").createHash("sha256").update(regionText).digest("hex");
  put("mods/nu/evejs-launcher.mod.json", manifest("nu"));
  put("mods/nu/loader.js", 'require("../reverie-core/register")(__dirname);\n');
  put("mods/nu/edits/rate.js", "\nconst rate = 25;\n");
  put("mods/nu/reverie.json", JSON.stringify({ reverieVersion: 1, id: "nu", files: [
    { path: "server/src/lib/edited.js", format: "text", start: "// <rate>", end: "// </rate>", valueFile: "edits/rate.js", originalSha256: sha },
  ] }));
  const dockerLoader = path.join(dockerRoot, "mods", "reverie-core", "loader.js").split(path.sep).join("/");
  const dockerEnv = { ...env, NODE_OPTIONS: `--require "${dockerLoader}"`, REVERIE_ROLE: "game", REVERIE_IN_CONTAINER: "1", EVEJS_DATA_ROOT: path.join(dockerRoot, "data"), EVEJS_GAMESTORE_DATA_DIR: path.join(dockerRoot, "data", "gameStore", "data") };
  const dockerRun = spawnSync(process.execPath, ["check.js"], { cwd: path.join(dockerRoot, "server"), env: dockerEnv, encoding: "utf8", timeout: 30000 });
  const dockerLine = (dockerRun.stdout || "").split(/\r?\n/).find((text) => text.startsWith("RESULT "));
  const docker = dockerLine ? JSON.parse(dockerLine.slice(7)) : null;
  test("a text edit reaches the code as it compiles, with the file left alone", () => {
    assert.ok(docker, `no RESULT line\nstdout:\n${dockerRun.stdout}\nstderr:\n${dockerRun.stderr}`);
    assert.strictEqual(docker.first, 25, `${JSON.stringify(docker.sources)}\nstderr:\n${dockerRun.stderr}`);
    assert.strictEqual(docker.again, 25, "a hot reload compiles the file again, with the edit");
    assert.deepStrictEqual(docker.sources.filter((s) => s.file === "server/src/lib/edited.js"),
      [{ file: "server/src/lib/edited.js", mods: ["nu"], applied: ["nu: server/src/lib/edited.js"], problems: [] }]);
    assert.strictEqual(fs.readFileSync(path.join(dockerRoot, "server", "src", "lib", "edited.js"), "utf8"), editedOriginal);
  });
  test("with EVEJS_DATA_ROOT set and no _local, the core keeps its state in the data root", () => {
    assert.ok(docker);
    assert.strictEqual(path.resolve(docker.localDir), path.resolve(dockerRoot, "data"));
    assert.ok(!fs.existsSync(path.join(dockerRoot, "_local")), "nothing goes to the EveJS folder's _local");
  });
  test("in a container the server composes the layer for the launcher, and takes the ledger from mods/", () => {
    assert.ok(docker);
    assert.strictEqual(docker.published, true, "the layer is in mods/reverie-core/_handoff");
    assert.strictEqual(docker.sameLayer, true, "the server reads the same bytes it handed over");
    assert.strictEqual(docker.before, false, "off until the client has the layer");
    assert.strictEqual(docker.after, true, docker.afterReason);
    assert.strictEqual(path.resolve(docker.reloadFile), path.resolve(dockerRoot, "mods", "reverie-core", "_handoff", "reload.json"));
  });
  // The launcher's side of it, on the host: the helper takes the server's layer and hands the
  // ledger back (test/dockerHandoff.js, in a process of its own since lib/paths.js fixes its folders).
  test("on the host the client patch takes the server's layer and gives the ledger back", () => {
    const out = spawnSync(process.execPath, [path.join(__dirname, "dockerHandoff.js"), path.join(dockerRoot, "mods", "reverie-core"), dockerRoot], {
      encoding: "utf8",
      env: { ...env, NODE_OPTIONS: "", REVERIE_BACKEND: "docker", REVERIE_REPO_ROOT: dockerRoot, REVERIE_LOCAL_DIR: path.join(dockerRoot, "hostLocal") },
    });
    assert.strictEqual(out.status, 0, out.stdout + out.stderr);
    assert.match(out.stdout, /^ok/m);
  });
}

// applySource alone: an edit already in the file, a built-in hook point and a region from another
// build are left as they are, and the last is reported.
test("applySource leaves an applied region, a built-in hook point and another build's text alone", () => {
  const edits = require(path.join(CORE, "lib", "edits"));
  const dir = path.join(root, "mods", "omicron");
  const one = { mod: { id: "omicron", dir }, edit: { path: "server/x.js", format: "text", start: "// <a>", end: "// </a>", value: "\nA = 2;\n" } };
  const source = ["// <a>", "A = 1;", "// </a>", ""].join(CRLF);
  const out = edits.applySource(source, [one]);
  assert.strictEqual(out.text, ["// <a>", "A = 2;", "// </a>", ""].join(CRLF));
  assert.deepStrictEqual(out.applied, ["omicron: server/x.js"]);
  assert.strictEqual(edits.applySource(out.text, [one]).applied.length, 0);
  const built = { ...one, edit: { ...one.edit, builtIn: "hook point here" } };
  assert.strictEqual(edits.applySource(`${source}// hook point here${CRLF}`, [built]).applied.length, 0);
  const pinned = { ...one, edit: { ...one.edit, originalSha256: "0".repeat(64) } };
  const refused = edits.applySource(source, [pinned]);
  assert.strictEqual(refused.text, source);
  assert.match(refused.problems.join("\n"), /originalSha256/);
});

// 0.6.1. A worker thread that has never read a static table has no cache to drop, and loading
// the game's table module there would open the game store in that thread.
test("the live type layer request loads no game module (0.6.1)", () => {
  const { createTypeLayer } = require(path.join(CORE, "lib", "typeLayer"));
  const layer = createTypeLayer({ hooks: { on() {} }, log: null });
  const loadedBefore = new Set(Object.keys(require.cache));
  const out = layer.applyLive();
  const loadedNow = Object.keys(require.cache).filter((file) => !loadedBefore.has(file));
  assert.deepStrictEqual(loadedNow, []);
  assert.deepStrictEqual(out.cleared, ["itemTypeRegistry"]);
});

test("a reload request takes in the one written just before it (0.6.1)", () => {
  const requests = require(path.join(CORE, "lib", "reloadRequest"));
  const file = path.join(root, "requests", "reload.json");
  const now = Date.parse("2026-12-08T12:00:00.000Z");
  requests.write({ mods: [], typeLayer: true }, { file, now });
  const second = requests.write({ mods: ["Alpha"] }, { file, now: now + 1000 });
  assert.deepStrictEqual(second.mods, ["Alpha"]);
  assert.strictEqual(second.typeLayer, true);
  const third = requests.write({ mods: ["alpha", "beta"] }, { file, now: now + 2000 });
  assert.deepStrictEqual(third.mods, ["Alpha", "beta"]);
  assert.strictEqual(third.typeLayer, true);
  // An old request has been read by every thread, so it is not carried on.
  const later = requests.write({ mods: ["gamma"] }, { file, now: now + 2000 + requests.YOUNG_MS + 1 });
  assert.deepStrictEqual(later.mods, ["gamma"]);
  assert.strictEqual(later.typeLayer, undefined);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, "utf8")).mods, ["gamma"]);
});

test("the fullscreen fix finds every path the client's exe starts through and keeps a pilot's own choice", () => {
  const display = require(path.join(CORE, "client", "display"));
  assert.strictEqual(display.withFlag(null), "~ HIGHDPIAWARE");
  assert.strictEqual(display.withFlag(""), "~ HIGHDPIAWARE");
  assert.strictEqual(display.withFlag("~ DISABLEDXMAXIMIZEDWINDOWEDMODE"), "~ DISABLEDXMAXIMIZEDWINDOWEDMODE HIGHDPIAWARE");
  assert.strictEqual(display.withFlag("~ HIGHDPIAWARE"), null);
  assert.strictEqual(display.withFlag("~ DPIUNAWARE"), null);
  assert.strictEqual(display.withFlag("~ GDIDPISCALING DPIUNAWARE"), null);
  const base = path.join(root, "display");
  const tq = path.join(base, "client", "tq");
  fs.mkdirSync(path.join(tq, "bin64"), { recursive: true });
  fs.writeFileSync(path.join(tq, "bin64", "exefile.exe"), "");
  const otherTq = path.join(base, "other", "tq");
  fs.mkdirSync(path.join(otherTq, "bin64"), { recursive: true });
  fs.writeFileSync(path.join(otherTq, "bin64", "exefile.exe"), "");
  const profiles = path.join(base, "appdata", "EveJS-Launcher", "Installations", "abc", "Profiles");
  fs.mkdirSync(path.join(profiles, "one"), { recursive: true });
  fs.mkdirSync(path.join(profiles, "two"), { recursive: true });
  fs.symlinkSync(tq, path.join(profiles, "one", "tq"), "junction");
  fs.symlinkSync(otherTq, path.join(profiles, "two", "tq"), "junction");
  const found = display.exePaths(tq, { appData: path.join(base, "appdata") });
  assert.deepStrictEqual(found, [path.join(tq, "bin64", "exefile.exe"), path.join(profiles, "one", "tq", "bin64", "exefile.exe")]);
});

Promise.all(pending).then(() => {
  fs.rmSync(dockerRoot, { recursive: true, force: true });
  fs.rmSync(root, { recursive: true, force: true });
  console.log(failures ? `${failures} failed` : "all passed");
  process.exitCode = failures ? 1 : 0;
});
