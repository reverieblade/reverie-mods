"use strict";
// The EveJS Launcher helper for Reverie's client data (launcher helper API 1, a client-package
// helper). The launcher runs it only while the EVE client is closed:
//
//   install, recover   compose the installed Reverie mods' type layer and write it into the client
//   verify             before each launch: the client has the layer the installed mods compose to
//                      now, and gets it if a Reverie mod was enabled, disabled or updated since
//   prepare_disable,   put every client file Reverie changed back to the client's own
//   prepare_remove
//
// The real work is reverie-core/client/run.js, the same code as `cli.js client apply`. Each ready
// reply carries a bound receipt at <client tq>/_local/mod-receipts/reverie-client.json.

const fs = require("fs");
const path = require("path");

const PROTOCOL = "evejs_launcher_mod_v1";
const RECEIPT = "_local/mod-receipts/reverie-client.json";
const ACTIONS = new Set(["install", "verify", "recover", "prepare_disable", "prepare_remove"]);

function option(argv, name) {
  const index = argv.indexOf(name);
  if (index < 2 || !argv[index + 1]) throw new Error(`Missing ${name}`);
  return argv[index + 1];
}

// The launcher takes a message only as one line of plain text (no line break or other control
// character, at most 4,096 characters) and otherwise shows "Helper message must be bounded plain
// text" in place of the reason. This copy serves when the installed Reverie Core is older than
// 0.4.2 and has no plainMessage of its own.
function plain(text) {
  const lines = String(text === undefined || text === null ? "" : text).split(/\r\n|\r|\n/)
    .map((line) => line.replace(/[\u0000-\u001f\u007f]+/g, " ").trim()).filter(Boolean);
  const joined = lines.join("; ").replace(/:; /g, ": ").replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, "?");
  const chars = Array.from(joined);
  if (chars.length > 4096) return `${chars.slice(0, 4093).join("")}...`;
  return joined || "The helper gave no reason.";
}

// A list of problems keeps the first line of each, so a stack trace stays out of the popup.
function errorText(error) {
  if (error && Array.isArray(error.lines) && error.lines.length) {
    const head = String(error.message || "").split(/\r\n|\r|\n/)[0];
    return [head, ...error.lines.map((line) => String(line).split(/\r\n|\r|\n/)[0])].join("\n");
  }
  return error && error.message ? error.message : String(error);
}

function reply(request, fields) {
  const out = {
    protocol: PROTOCOL,
    requestId: request && typeof request.requestId === "string" ? request.requestId : "",
    success: fields.state !== "failed",
    state: fields.state,
    message: plain(fields.message),
    restartRequired: fields.restartRequired || [],
    contributions: [],
    environment: {},
    arguments: [],
  };
  if (fields.receipt) out.receipt = { base: "client", path: RECEIPT, state: fields.receipt, schemaVersion: 1 };
  return out;
}

function receiptFile(clientRoot) { return path.join(clientRoot, ...RECEIPT.split("/")); }

const sameFolder = (a, b) => path.resolve(String(a)).toLowerCase() === path.resolve(String(b)).toLowerCase();

// The receipt the client carries. One written by this install is returned as it is. One written
// from another EveJS folder means the player kept the client and changed the EveJS folder: the
// patch is taken over (reverie-core client/run.js adoptClient), so nothing has to be restored by
// hand. One that names another client folder means this folder is a copy of a patched client, or
// that client moved or renamed, and the patch is taken over the same way. Only a patch whose
// record cannot be found anywhere is refused.
function readReceipt(request, run) {
  const clientRoot = request.runtime.clientRoot;
  const file = receiptFile(clientRoot);
  if (!fs.existsSync(file)) return null;
  let receipt;
  try { receipt = JSON.parse(fs.readFileSync(file, "utf8").replace(/^﻿/, "")); } catch (error) { return null; }
  if (!receipt || receipt.schemaVersion !== 1) return null;
  if (receipt.modIdentity === request.mod.identity && receipt.clientRoot === clientRoot) return receipt;
  // The other install had already put the client's own files back.
  if (receipt.state === "restored") return null;
  const fromRoot = String(receipt.modIdentity || "").split("|")[0];
  const here = receipt.clientRoot && sameFolder(receipt.clientRoot, clientRoot);
  // A folder the receipt does not name is a copy of the patched client, or that client moved or renamed.
  const copyOf = here ? null : receipt.clientRoot;
  if (typeof run.adoptClient === "function" && run.adoptClient({ tq: clientRoot, fromRoot, copyOf })) return { ...receipt, adopted: true };
  // A client update since then replaced every file Reverie had written, so nothing is left to take over.
  if (typeof run.clientHasPatch === "function" && run.clientHasPatch(clientRoot) === false) return null;
  throw new Error(`This client holds a Reverie patch made in ${receipt.clientRoot || "another folder"} from ${fromRoot || "another EveJS folder"} by an older Reverie Core, and the record of it cannot be found. Use a fresh copy of the client.`);
}

function writeReceipt(request, state, extra) {
  const file = receiptFile(request.runtime.clientRoot);
  for (const dir of [path.dirname(path.dirname(file)), path.dirname(file)]) {
    if (fs.existsSync(dir) && fs.lstatSync(dir).isSymbolicLink()) throw new Error(`${dir} is a link; the receipt is not written through links.`);
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const body = { schemaVersion: 1, modIdentity: request.mod.identity, clientRoot: request.runtime.clientRoot, state, at: new Date().toISOString(), ...extra };
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(body, null, 2));
  fs.renameSync(temp, file);
}

const modList = (mods) => (mods || []).map((m) => `${m.id} ${m.version}`).join(", ") || "no mods";

function handle(request, coreDir) {
  if (!request || request.protocol !== PROTOCOL) return reply(request, { state: "failed", message: "Unsupported helper protocol." });
  if (!ACTIONS.has(request.action)) return reply(request, { state: "failed", message: `Reverie Client Data does not handle ${request.action}.` });
  const runtime = request.runtime || {};
  if (!runtime.clientRoot || !fs.existsSync(path.join(runtime.clientRoot, "resfileindex.txt"))) {
    return reply(request, { state: "failed", message: "The client folder the launcher gave has no resfileindex.txt." });
  }
  if (!runtime.evejsRoot || !fs.existsSync(path.join(runtime.evejsRoot, "server"))) {
    return reply(request, { state: "failed", message: "The EveJS folder the launcher gave has no server folder." });
  }
  // Paths resolve against the launcher's EveJS root before any core module loads. On the Docker
  // backend the game server composes the items in its container and this side writes them into
  // the client, the two passing them through mods/ (reverie-core client/handoff.js).
  process.env.REVERIE_REPO_ROOT = runtime.evejsRoot;
  if (runtime.backend === "docker") process.env.REVERIE_BACKEND = "docker";
  const run = require(path.join(coreDir, "client", "run"));
  const lines = [];
  const log = (line) => lines.push(line);
  const receipt = readReceipt(request, run);
  const tq = runtime.clientRoot;

  const doInstall = (verb) => {
    let out;
    try { out = run.install({ tq, log }); } catch (error) {
      // Docker only: the server has not started since the mods were installed, so it has not
      // composed their items. The client launches as it is, which the server agrees with, since it
      // turns the items on only for a client that has them, and the next launch writes them in.
      if (!error || !error.notComposed) throw error;
      writeReceipt(request, "active", { layerSha256: null, mods: [] });
      return reply(request, { state: "ready", message: `${error.message} Until then the client has none of the mods' items.`, receipt: "active", restartRequired: [] });
    }
    writeReceipt(request, "active", { layerSha256: out.layerSha256, mods: out.layer.mods });
    const message = out.unchanged
      ? `The client already has the items of ${modList(out.layer.mods)}.`
      : `${verb.replace("{mods}", modList(out.layer.mods))} A running game server takes them within a few seconds.`;
    return reply(request, { state: "ready", message: [message, out.moved].filter(Boolean).join(" "), receipt: "active", restartRequired: [] });
  };
  const doRestore = () => {
    const out = run.remove({ tq, log });
    writeReceipt(request, "restored", {});
    // A file that a client update or another tool put in place since is not Reverie's to restore.
    const left = out.left.length ? ` ${out.left.length} files that a client update or another tool changed since were left as they are.` : "";
    return reply(request, { state: "ready", message: `${out.moved || "The client's own files are back in place."}${left}`, receipt: "restored", restartRequired: [] });
  };

  switch (request.action) {
    case "install": return doInstall("Wrote the items of {mods} into the client.");
    case "prepare_disable":
    case "prepare_remove": return doRestore();
    case "recover": return receipt && receipt.state === "restored" ? doRestore() : doInstall("Recovered the client and wrote the items of {mods} into it.");
    case "verify": {
      if (receipt && receipt.state === "restored") return reply(request, { state: "ready", message: "Reverie Client Data is off.", receipt: "restored" });
      // Docker only: the launcher may have restarted the game server just before this launch, so
      // wait up to 45 seconds for it to compose the changed mods' items (the launcher allows 2 minutes).
      if (runtime.backend === "docker") process.env.REVERIE_HANDOFF_WAIT_MS = "45000";
      const state = run.check({ tq });
      if (state.ok && receipt && receipt.state === "active" && !receipt.adopted) return reply(request, { state: "ready", message: `The client has the items of ${modList(state.mods)}.`, receipt: "active" });
      // The mod list changed since install: bring the client up to it now, while it is closed.
      return doInstall("Updated the client with the items of {mods}.");
    }
    default: return reply(request, { state: "failed", message: `Reverie Client Data does not handle ${request.action}.` });
  }
}

function main(argv = process.argv) {
  let request = null;
  let result;
  try {
    request = JSON.parse(fs.readFileSync(option(argv, "--request"), "utf8").replace(/^﻿/, ""));
    const coreDir = path.join(path.dirname(__dirname), "reverie-core");
    if (!fs.existsSync(path.join(coreDir, "client", "run.js"))) throw new Error("Reverie Core is not installed beside this mod.");
    result = handle(request, coreDir);
  } catch (error) {
    // The whole error goes to stderr, which the launcher keeps beside the request as stderr.log.
    console.error(error && error.stack ? error.stack : String(error));
    result = reply(request, { state: "failed", message: errorText(error) });
  }
  fs.writeFileSync(option(argv, "--result"), JSON.stringify(result));
  if (!result.success) process.exitCode = 1;
}

module.exports = { handle, main, PROTOCOL, RECEIPT };

if (require.main === module) main();
