"use strict";

// File edits a mod makes when it is installed, in the EveJS Launcher's contribution format, so
// the launcher can apply them in its journal, keep each mod's edits apart, and restore them on
// disable or removal (docs/how-to-make-a-mod/reference/helpers.md, "Staged whole-file
// contributions" and "Independent text regions").
//
// A mod declares them in reverie.json under "files":
//
//   { "path": "server/src/space/modules/salvagerRuntime.js", "format": "text",
//     "start": "// <unique start anchor>", "end": "// <unique end anchor>",
//     "valueFile": "edits/salvagerRuntime.region.js",   (or "value": "...")
//     "originalSha256": "<sha-256 of the text between the anchors in the supported build>" }
//   { "path": "server/src/services/x/newFile.js", "format": "file", "source": "staged/newFile.js" }
//   { "path": "config/mods/reverie-salvage.json", "format": "json", "key": ["enabled"], "value": true }
//
// The anchors stay in the file and must each occur exactly once, start before end. Only the text
// between them changes. originalSha256 pins the build the region was written for: when EveJS
// changes that text, the edit is refused instead of guessed. The value and the anchors (which may
// span lines) take the file's own line endings, since files in EveJS mix LF and CRLF.
//
// A text edit may carry "builtIn": a string that only a file already holding the hook point
// contains, and that the edit's own text never does. When the file has it, the edit is
// met as it stands (state "builtin"): nothing is written, owned or restored. The Scarlet tree
// carries the core's hook points this way, and so would an EveJS release that took them upstream.

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const MAX_VALUE = 65536;
const MAX_ANCHOR = 128;
const MAX_FILE = 8 * 1024 * 1024;
const MAX_ENTRIES = 512;
const CONFIG_FORMATS = { json: [".json"], ini: [".ini"], yaml: [".yaml", ".yml"] };

function sha256(value) { return crypto.createHash("sha256").update(value).digest("hex"); }

function safeRelative(text) {
  const value = String(text || "");
  if (!value || value.includes("\\") || path.isAbsolute(value) || /^[a-zA-Z]:/.test(value)) return false;
  return value.split("/").every((part) => part && part !== "." && part !== ".." && !/[<>:"|?*\u0000-\u001f]/.test(part) && !/[ .]$/.test(part));
}

function decode(buffer) {
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) return { bom: buffer.subarray(0, 3), text: buffer.subarray(3).toString("utf8") };
  return { bom: Buffer.alloc(0), text: buffer.toString("utf8") };
}

function newlineOf(text) {
  const crlf = (text.match(/\r\n/g) || []).length;
  const lf = (text.match(/\n/g) || []).length - crlf;
  return crlf > lf ? "\r\n" : "\n";
}

// A region value or an anchor that spans lines, in the target file's own line endings.
function withNewline(text, newline) {
  return String(text).replace(/\r\n/g, "\n").split("\n").join(newline);
}

function count(text, needle) {
  let total = 0;
  for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + needle.length)) total += 1;
  return total;
}

// Where a text region is: { before, region, after } or an error string.
function locate(text, start, end) {
  if (count(text, start) !== 1) return `the start anchor occurs ${count(text, start)} times; it must occur exactly once`;
  if (count(text, end) !== 1) return `the end anchor occurs ${count(text, end)} times; it must occur exactly once`;
  const from = text.indexOf(start) + start.length;
  const to = text.indexOf(end);
  if (to < from) return "the end anchor comes before the start anchor";
  return { before: text.slice(0, from), region: text.slice(from, to), after: text.slice(to) };
}

// One declared edit, checked against the installation at `root`. Returns
// { contribution, state, error } where state is "original", "applied" or "missing".
function resolveEdit(mod, edit, root) {
  const label = `${mod.id}: ${edit && edit.path}`;
  const out = (fields) => ({ label, ...fields });
  if (!edit || typeof edit !== "object") return out({ error: "an entry in files is not an object" });
  const base = edit.base || "evejs";
  if (base !== "evejs") return out({ error: `base "${base}" is not supported here; client files are composed by the core` });
  if (!safeRelative(edit.path)) return out({ error: "the path must be relative, with forward slashes and no . or .. parts" });
  const target = path.join(root, ...edit.path.split("/"));
  const format = edit.format;

  if (format === "text" || format === "file") {
    if (!edit.path.startsWith("server/")) return out({ error: "text and file edits must target server/" });
    if (/\.(json|ini|ya?ml|sqlite3?|db)$/i.test(edit.path)) return out({ error: "configuration and database files cannot be overlaid; use a json, ini or yaml key edit" });
    if (/(^|\/)_local\/gamestore(\/|$)/i.test(edit.path)) return out({ error: "GameStore data is not an edit target" });
  } else if (CONFIG_FORMATS[format]) {
    if (!edit.path.startsWith("config/")) return out({ error: "configuration key edits must target config/" });
    if (!CONFIG_FORMATS[format].some((ext) => edit.path.toLowerCase().endsWith(ext))) return out({ error: `a ${format} edit needs a ${CONFIG_FORMATS[format].join(" or ")} file` });
    if (!Array.isArray(edit.key) || !edit.key.length || edit.key.some((k) => typeof k !== "string" || !k || k.length > 128)) return out({ error: "key must be a list of 1-32 nonempty strings" });
    const value = edit.value;
    if (!(value === null || ["string", "boolean"].includes(typeof value) || (typeof value === "number" && Number.isFinite(value)))) return out({ error: "a configuration value must be a string, number, boolean or null" });
    return out({ state: "unknown", contribution: { base: "evejs", path: edit.path, format, key: edit.key, value } });
  } else {
    return out({ error: `format "${format}" is not one of text, file, json, ini, yaml` });
  }

  if (format === "file") {
    if (!safeRelative(edit.source)) return out({ error: "source must be a relative path inside the mod folder" });
    const sourceFile = path.join(mod.dir, ...edit.source.split("/"));
    if (!fs.existsSync(sourceFile)) return out({ error: `the staged file ${edit.source} is missing from the mod` });
    const staged = fs.readFileSync(sourceFile);
    if (staged.length > MAX_FILE) return out({ error: "the staged file is larger than 8 MiB" });
    let state = "missing";
    if (fs.existsSync(target)) {
      const current = fs.readFileSync(target);
      state = current.equals(staged) ? "applied" : "original";
      if (state === "original" && edit.originalSha256 && sha256(current) !== edit.originalSha256) {
        return out({ error: "the file differs from the build this mod supports (originalSha256); update the mod for this EveJS version" });
      }
    }
    return out({ state, target, staged, pinned: Boolean(edit.originalSha256), contribution: { base: "evejs", path: edit.path, format: "file", source: edit.source } });
  }

  // Text region.
  let start = String(edit.start || "");
  let end = String(edit.end || "");
  if (!start || !end || start.length > MAX_ANCHOR || end.length > MAX_ANCHOR) return out({ error: "start and end anchors are required, at most 128 characters each" });
  let value = edit.value;
  if (edit.valueFile !== undefined) {
    if (!safeRelative(edit.valueFile)) return out({ error: "valueFile must be a relative path inside the mod folder" });
    const valuePath = path.join(mod.dir, ...edit.valueFile.split("/"));
    if (!fs.existsSync(valuePath)) return out({ error: `the region file ${edit.valueFile} is missing from the mod` });
    value = fs.readFileSync(valuePath, "utf8").replace(/^﻿/, "");
  }
  if (typeof value !== "string") return out({ error: "a text edit needs value or valueFile" });
  if (!fs.existsSync(target)) return out({ error: "the file to edit does not exist in this EveJS installation" });
  const { text } = decode(fs.readFileSync(target));
  const newline = newlineOf(text);
  value = withNewline(value, newline);
  start = withNewline(start, newline);
  end = withNewline(end, newline);
  if (value.length > MAX_VALUE) return out({ error: "the region text is longer than 65,536 characters" });
  const found = locate(text, start, end);
  // A build that already carries this hook point (a tree that wrote it in by hand, or an EveJS
  // release that took it upstream) needs no edit: nothing is written or owned. The marker must be
  // text the mod's own region never holds, so an applied edit is never mistaken for a built-in one.
  if (edit.builtIn !== undefined) {
    if (typeof edit.builtIn !== "string" || !edit.builtIn) return out({ error: "builtIn must be a nonempty string" });
    const marker = withNewline(edit.builtIn, newline);
    if (value.includes(marker)) return out({ error: "builtIn must be text the region itself does not contain" });
    if (text.includes(marker)) return out({ state: "builtin", target, contribution: null });
  }
  if (typeof found === "string") return out({ error: `${found} (an EveJS update may have changed this file)` });
  let state;
  if (found.region === value) state = "applied";
  // The same text with other line endings is the edit as the launcher recorded it, see repair.
  else if (found.region.replace(/\r\n/g, "\n") === value.replace(/\r\n/g, "\n")) { state = "applied"; value = found.region; }
  else if (!edit.originalSha256 || sha256(found.region.replace(/\r\n/g, "\n")) === edit.originalSha256) state = "original";
  else return out({ error: "the text between the anchors differs from the build this mod supports (originalSha256); update the mod for this EveJS version" });
  return out({ state, target, region: found, value, pinned: Boolean(edit.originalSha256), contribution: { base: "evejs", path: edit.path, format: "text", key: [start, end], value } });
}

// Every declared edit of a mod. Returns { contributions, results, errors }.
function resolveMod(mod, root) {
  const list = Array.isArray(mod.reverie && mod.reverie.files) ? mod.reverie.files : [];
  const results = list.map((edit) => resolveEdit(mod, edit, root));
  const errors = results.filter((r) => r.error).map((r) => `${r.label}: ${r.error}`);
  if (list.length > MAX_ENTRIES) errors.push(`${mod.id}: more than ${MAX_ENTRIES} file edits`);
  // Two of this mod's own regions in one file must not overlap.
  const byFile = new Map();
  for (const r of results) {
    if (r.error || !r.region) continue;
    const span = [r.region.before.length, r.region.before.length + r.region.region.length];
    for (const other of byFile.get(r.target) || []) {
      if (span[0] < other[1] && other[0] < span[1]) errors.push(`${r.label}: two regions of this mod overlap`);
    }
    byFile.set(r.target, [...(byFile.get(r.target) || []), span]);
  }
  return { contributions: errors.length ? [] : results.map((r) => r.contribution).filter(Boolean), results, errors };
}

// What the launcher's record (_local/launcher-mods/contributions.json) says of a mod's text
// regions. The launcher records each region with the line endings the file had when the mod was
// installed, and treats any other text there as an edit it does not know, so `asRecorded` gives
// the region's text as recorded. `unrecorded(result)` is true for a region the launcher has no
// layer of, once it knows any region of the mod by file and key.
function launcherRecordOf(results, launcherRecord) {
  const lf = (text) => String(text).replace(/\r\n/g, "\n");
  let recorded = null;
  const entriesFor = (target) => {
    if (!launcherRecord) return [];
    if (recorded === null) {
      try { recorded = Object.values(JSON.parse(fs.readFileSync(launcherRecord, "utf8").replace(/^﻿/, "")).documents || {}); } catch (error) { recorded = []; }
    }
    const wanted = path.resolve(target).toLowerCase();
    const out = [];
    for (const doc of recorded) {
      if (!doc || !doc.target || doc.target.format !== "text" || path.resolve(String(doc.target.path)).toLowerCase() !== wanted) continue;
      for (const entry of Object.values(doc.keys || {})) if (entry) out.push(entry);
    }
    return out;
  };
  const sameKey = (entry, key) => Array.isArray(entry.key) && Array.isArray(key) && entry.key.length === 2
    && lf(entry.key[0]) === lf(key[0]) && lf(entry.key[1]) === lf(key[1]);
  // The recorded text of this region, or null when the launcher has no layer with this value.
  const recordedValue = (target, key, value) => {
    for (const entry of entriesFor(target)) {
      if (!sameKey(entry, key)) continue;
      for (const layer of entry.layers || []) {
        const text = layer && layer.state && layer.state.value;
        if (typeof text === "string" && lf(text) === lf(value)) return text;
      }
    }
    return null;
  };
  const texts = (results || []).filter((r) => !r.error && r.contribution && r.contribution.format === "text" && r.target);
  const knowsMod = texts.some((r) => entriesFor(r.target).some((entry) => sameKey(entry, r.contribution.key)));
  return {
    knowsMod,
    asRecorded: (target, key, value) => recordedValue(target, key, value) || value,
    unrecorded: (result) => Boolean(knowsMod && result && result.contribution && result.contribution.format === "text" && result.target
      && recordedValue(result.target, result.contribution.key, result.contribution.value) === null),
  };
}

// Puts back the edits an EveJS update took out, before the server starts (the launcher's
// prepare_server_start contract, docs/how-to-make-a-mod/reference/evejs-upgrades.md). The update
// replaces release files and keeps mods/, so the launcher still records each edit as this mod's
// and the file holds the release's text again. Only an edit whose place is proven is written: a
// text region whose current text is the build's own (originalSha256), or a staged file that is
// absent or is the build's own. The bytes replaced are kept under `backupDir` first, and each file
// is swapped in whole. The text written is exactly what install hands the launcher, so the
// launcher's record of the edit is true again and disable still restores it.
//
// Once the launcher has recorded any region of this mod, its record decides: a region it has not
// recorded (a mod version copied in by hand, or one whose install has not run) is left for the
// launcher's install, never written here. Written outside the journal, the launcher would take it
// for the file's own text when it records the install, and disable would never take it out.
// Returns { written: [paths], skipped: [labels], unrecorded: [paths] }.
function repair(results, { backupDir, launcherRecord } = {}) {
  const written = [];
  const skipped = [];
  const unrecorded = [];
  const record = launcherRecordOf(results, launcherRecord);
  const swap = (target, bytes) => {
    const temp = `${target}.${process.pid}.reverie.tmp`;
    fs.writeFileSync(temp, bytes);
    fs.renameSync(temp, target);
  };
  let serial = 0;
  const keep = (result) => {
    if (!backupDir || !fs.existsSync(result.target)) return;
    fs.mkdirSync(backupDir, { recursive: true });
    serial += 1;
    fs.copyFileSync(result.target, path.join(backupDir, `${serial}-${path.basename(result.target)}`));
  };
  for (const result of results) {
    if (result.error || !result.contribution || (result.state !== "original" && result.state !== "missing")) continue;
    const edit = result.contribution;
    if (edit.format === "file") {
      if (result.state === "original" && !result.pinned) { skipped.push(result.label); continue; }
      keep(result);
      fs.mkdirSync(path.dirname(result.target), { recursive: true });
      swap(result.target, result.staged);
      written.push(edit.path);
    } else if (edit.format === "text" && result.pinned) {
      if (record.unrecorded(result)) { unrecorded.push(edit.path); continue; }
      // Read again: an earlier edit of this mod may have just changed the same file.
      const { bom, text } = decode(fs.readFileSync(result.target));
      const found = locate(text, edit.key[0], edit.key[1]);
      if (typeof found === "string" || found.region !== result.region.region) { skipped.push(result.label); continue; }
      keep(result);
      swap(result.target, Buffer.concat([bom, Buffer.from(found.before + record.asRecorded(result.target, edit.key, edit.value) + found.after, "utf8")]));
      written.push(edit.path);
    } else {
      skipped.push(result.label);
    }
  }
  return { written: [...new Set(written)], skipped, unrecorded: [...new Set(unrecorded)] };
}

// Puts each applied text region into the line endings the launcher has on record for it. A
// repair by Reverie Core 0.4.3 or 0.4.4 wrote the region in the file's own line endings, which
// the launcher then reads as an edit it does not know and refuses to remove or update the mod.
// Only line endings change, so nothing is backed up. Returns the paths written.
function matchRecord(results, launcherRecord) {
  const lf = (text) => String(text).replace(/\r\n/g, "\n");
  let docs;
  try { docs = Object.values(JSON.parse(fs.readFileSync(launcherRecord, "utf8").replace(/^﻿/, "")).documents || {}); } catch (error) { return []; }
  const written = [];
  for (const result of results) {
    if (result.error || result.state !== "applied" || !result.contribution || result.contribution.format !== "text") continue;
    const wanted = path.resolve(result.target).toLowerCase();
    const { bom, text } = decode(fs.readFileSync(result.target));
    const found = locate(text, result.contribution.key[0], result.contribution.key[1]);
    if (typeof found === "string") continue;
    let recorded = null;
    for (const doc of docs) {
      if (!doc || !doc.target || doc.target.format !== "text" || path.resolve(String(doc.target.path)).toLowerCase() !== wanted) continue;
      for (const entry of Object.values(doc.keys || {})) {
        for (const layer of (entry && entry.layers) || []) {
          const value = layer && layer.state && layer.state.value;
          if (typeof value === "string" && lf(value) === lf(found.region)) recorded = value;
        }
      }
    }
    if (recorded === null || recorded === found.region) continue;
    const temp = `${result.target}.${process.pid}.reverie.tmp`;
    fs.writeFileSync(temp, Buffer.concat([bom, Buffer.from(found.before + recorded + found.after, "utf8")]));
    fs.renameSync(temp, result.target);
    written.push(result.contribution.path);
  }
  return [...new Set(written)];
}

// The text edits of enabled mods, applied to a game file's source as Node compiles it, with
// nothing written to disk (lib/patcher.js). This is how the edits reach the Docker image, whose
// game files are built in and never edited, and a Native install whose files the launcher has not
// edited. A region the file already holds, or a hook point built into it, is left as it is, and a
// region whose text is not the supported build's (originalSha256) is left alone and reported.
//   entries: [{ mod, edit }], the text edits that name this file
// Returns { text, applied: [labels], problems: [messages] }.
function applySource(source, entries) {
  let text = String(source);
  const applied = [];
  const problems = [];
  const newline = newlineOf(text);
  for (const { mod, edit } of entries) {
    const label = `${mod.id}: ${edit.path}`;
    let value = edit.value;
    try {
      if (edit.valueFile !== undefined) {
        if (!safeRelative(edit.valueFile)) throw new Error("valueFile must be a relative path inside the mod folder");
        value = fs.readFileSync(path.join(mod.dir, ...edit.valueFile.split("/")), "utf8").replace(/^﻿/, "");
      }
    } catch (error) { problems.push(`${label}: ${error.message}`); continue; }
    if (typeof value !== "string" || !edit.start || !edit.end) { problems.push(`${label}: a text edit needs start, end and value or valueFile`); continue; }
    value = withNewline(value, newline);
    if (typeof edit.builtIn === "string" && edit.builtIn && text.includes(withNewline(edit.builtIn, newline))) continue;
    const found = locate(text, withNewline(edit.start, newline), withNewline(edit.end, newline));
    if (typeof found === "string") { problems.push(`${label}: ${found}`); continue; }
    const lf = (part) => part.replace(/\r\n/g, "\n");
    if (lf(found.region) === lf(value)) continue;
    if (edit.originalSha256 && sha256(lf(found.region)) !== edit.originalSha256) {
      problems.push(`${label}: the text between the anchors differs from the build this mod supports (originalSha256)`);
      continue;
    }
    text = found.before + value + found.after;
    applied.push(label);
  }
  return { text, applied, problems };
}

// The sha-256 a mod author puts in originalSha256 for a region or a file as it is now.
function fingerprint(root, edit) {
  const target = path.join(root, ...String(edit.path).split("/"));
  const buffer = fs.readFileSync(target);
  if (edit.format === "file") return sha256(buffer);
  const { text } = decode(buffer);
  const newline = newlineOf(text);
  const found = locate(text, withNewline(edit.start, newline), withNewline(edit.end, newline));
  if (typeof found === "string") throw new Error(found);
  return sha256(found.region.replace(/\r\n/g, "\n"));
}

module.exports = { resolveEdit, resolveMod, repair, launcherRecordOf, matchRecord, applySource, fingerprint, locate, decode, newlineOf, sha256, MAX_VALUE, MAX_ANCHOR, MAX_FILE };
