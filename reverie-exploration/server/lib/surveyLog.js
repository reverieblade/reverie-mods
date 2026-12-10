"use strict";

// The survey log: every survey a pilot's probes return, kept as one report each and listed
// newest first in the client's Survey Log window (client/scripts/exploration.py).
//
// A report: { id, atMs, title, source, system, status, body: [paragraph], links: [{ text, href }],
// picture (a type whose picture heads the report), look, rewards: [{ label, quantity, typeID,
// name }] }. Paragraphs may carry the client's markup (<a href=showinfo:...>).
//
// State: <_local>/reverie-exploration/surveyLog.json, read by mtime, written on every report,
// KEEP reports per pilot.

const fs = require("fs");
const { stateFile, writeState, log, toInt } = require("./game");

const KEEP = 400;
const file = () => stateFile("surveyLog.json");

let state = null;
let stateMtime = -1;
function load() {
  let mtime = 0;
  try { mtime = fs.statSync(file()).mtimeMs; } catch (_) { mtime = 0; }
  if (state && mtime === stateMtime) return state;
  try { state = JSON.parse(fs.readFileSync(file(), "utf8")) || {}; } catch (_) { state = {}; }
  if (!state.pilots || typeof state.pilots !== "object") state.pilots = {};
  if (!(Number(state.next) >= 0)) state.next = 0;
  stateMtime = mtime;
  return state;
}
function save() {
  try {
    writeState(file(), state);
    stateMtime = fs.statSync(file()).mtimeMs;
  } catch (error) {
    log().warn(`[reverie-exploration] could not save the survey log: ${error.message}`);
  }
}

// EVE's clock: "2026.11.22 13:05".
function clock(atMs) {
  const date = new Date(Number(atMs) || 0);
  const two = (n) => String(n).padStart(2, "0");
  return `${date.getUTCFullYear()}.${two(date.getUTCMonth() + 1)}.${two(date.getUTCDate())} ${two(date.getUTCHours())}:${two(date.getUTCMinutes())}`;
}

const text = (value, max = 4000) => String(value == null ? "" : value).slice(0, max);

// Adds a report for the pilot. -> the stored report, or null for no pilot.
function record(characterID, report) {
  const cid = toInt(characterID);
  if (!(cid > 0) || !report) return null;
  const held = load();
  const atMs = Date.now();
  held.next = (Number(held.next) || 0) + 1;
  const row = {
    id: `${atMs.toString(36)}${(held.next % 1296).toString(36).padStart(2, "0")}`,
    atMs,
    title: text(report.title, 200),
    source: text(report.source, 120),
    system: text(report.system, 120),
    status: text(report.status, 300),
    body: (Array.isArray(report.body) ? report.body : [report.body]).filter(Boolean).map((paragraph) => text(paragraph)),
    links: (Array.isArray(report.links) ? report.links : []).filter((link) => link && link.href)
      .map((link) => ({ text: text(link.text, 160), href: text(link.href, 200) })),
    picture: toInt(report.picture),
    look: text(report.look, 40),
    rewards: (Array.isArray(report.rewards) ? report.rewards : []).filter((reward) => reward && Number(reward.quantity) > 0)
      .map((reward) => ({ label: text(reward.label, 80), quantity: toInt(reward.quantity), typeID: toInt(reward.typeID), name: text(reward.name, 120) })),
  };
  const list = held.pilots[String(cid)] || (held.pilots[String(cid)] = []);
  list.unshift(row);
  if (list.length > KEEP) list.length = KEEP;
  save();
  return row;
}

// The pilot's reports, newest first: { entries: [{ id, atMs, time, title, system, picture, look }], newest, total }.
function list(characterID, { limit = 200 } = {}) {
  const rows = load().pilots[String(toInt(characterID))] || [];
  const count = Math.max(1, Math.min(KEEP, toInt(limit) || 200));
  return {
    entries: rows.slice(0, count).map((row) => ({ id: row.id, atMs: row.atMs, time: clock(row.atMs), title: row.title, system: row.system,
      picture: row.picture || 0, look: row.look || "" })),
    newest: rows.length ? rows[0].id : "",
    total: rows.length,
  };
}

// One report as the window shows it, or { error }.
function entry(characterID, id) {
  const rows = load().pilots[String(toInt(characterID))] || [];
  const row = rows.find((candidate) => candidate.id === String(id || ""));
  if (!row) return { error: "That report is no longer in your survey log." };
  return { ...row, time: clock(row.atMs) };
}

function forget(characterID) {
  const held = load();
  const key = String(toInt(characterID));
  const count = (held.pilots[key] || []).length;
  if (count) { delete held.pilots[key]; save(); }
  return count;
}

function status() {
  const pilots = load().pilots;
  return { file: file(), keep: KEEP, pilots: Object.keys(pilots).length, reports: Object.values(pilots).reduce((sum, rows) => sum + rows.length, 0) };
}

module.exports = { KEEP, record, list, entry, forget, status, clock };
