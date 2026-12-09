"use strict";
// Fullscreen below the monitor's own resolution.
//
// The client's exe is only "system" DPI aware. With Windows display scaling above 100%, picking
// Fullscreen at a lower resolution switches the display mode, the monitor's scaling drops, and
// Windows then shrinks the game's window by the difference: at 125% a 1920x1080 fullscreen window
// comes out 1536x864 in the top left corner of the display.
//
// Windows' own cure is the compatibility setting "Override high DPI scaling behaviour: Application",
// kept per exe path under HKCU\...\AppCompatFlags\Layers as "~ HIGHDPIAWARE". With it the client is
// per-monitor aware and the window is never resized behind its back. The setting goes on the
// client's exe and on every EveJS Launcher profile that points at this client, because a profile
// starts the exe through its own folder and Windows keys the setting by that path.
//
// It takes effect at the client's next start, needs no closed client and no administrator rights,
// and is taken out again with the client patch if nobody changed it since.

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const KEY = "HKCU\\Software\\Microsoft\\Windows NT\\CurrentVersion\\AppCompatFlags\\Layers";
const FLAG = "HIGHDPIAWARE";
// A pilot who chose one of Windows' other scaling overrides for the exe keeps it.
const OTHER_CHOICE = /\b(DPIUNAWARE|GDIDPISCALING)\b/i;

const real = (folder) => {
  try { return fs.realpathSync.native(folder).toLowerCase(); } catch (error) { return null; }
};

// Every path the client's exe is started through: its own, and the launcher profiles' junctions.
function exePaths(tq, { appData = process.env.APPDATA } = {}) {
  const found = [];
  const add = (folder) => {
    const exe = path.join(folder, "bin64", "exefile.exe");
    if (fs.existsSync(exe) && !found.some((other) => other.toLowerCase() === exe.toLowerCase())) found.push(exe);
  };
  add(path.resolve(tq));
  const target = real(tq);
  const installations = appData ? path.join(appData, "EveJS-Launcher", "Installations") : null;
  if (!target || !installations) return found;
  const folders = (folder) => {
    try { return fs.readdirSync(folder, { withFileTypes: true }).filter((entry) => entry.isDirectory() || entry.isSymbolicLink()).map((entry) => path.join(folder, entry.name)); } catch (error) { return []; }
  };
  for (const installation of folders(installations)) {
    for (const profile of folders(path.join(installation, "Profiles"))) {
      const profileTq = path.join(profile, "tq");
      if (real(profileTq) === target) add(profileTq);
    }
  }
  return found;
}

const reg = (args) => spawnSync("reg", args, { encoding: "utf8", windowsHide: true });

function readValue(exe) {
  const out = reg(["query", KEY, "/v", exe]);
  if (out.status !== 0) return null;
  const match = String(out.stdout || "").match(/REG_SZ\s+(.*)/);
  return match ? match[1].trim() : "";
}

// The value with the flag in it, or null when it is there already or the pilot chose otherwise.
function withFlag(value) {
  const current = String(value || "").trim();
  if (new RegExp(`\\b${FLAG}\\b`, "i").test(current) || OTHER_CHOICE.test(current)) return null;
  return current ? `${current} ${FLAG}` : `~ ${FLAG}`;
}

// Sets the override wherever it is missing. Returns the exe paths it was written for.
function ensure(tq, { dryRun = false, log = () => {}, appData } = {}) {
  if (process.platform !== "win32" || !tq) return [];
  const written = [];
  for (const exe of exePaths(tq, { appData })) {
    const next = withFlag(readValue(exe));
    if (!next) continue;
    if (!dryRun && reg(["add", KEY, "/v", exe, "/t", "REG_SZ", "/d", next, "/f"]).status !== 0) continue;
    written.push(exe);
  }
  if (written.length) log(`Fullscreen at any resolution now fills the display (set for ${written.length} client path${written.length === 1 ? "" : "s"}; it applies when the client next starts).`);
  return written;
}

// Takes the override out again where it is still exactly what ensure() wrote.
function clear(tq, { dryRun = false, appData } = {}) {
  if (process.platform !== "win32" || !tq) return [];
  const cleared = [];
  for (const exe of exePaths(tq, { appData })) {
    if (readValue(exe) !== `~ ${FLAG}`) continue;
    if (!dryRun && reg(["delete", KEY, "/v", exe, "/f"]).status !== 0) continue;
    cleared.push(exe);
  }
  return cleared;
}

module.exports = { ensure, clear, exePaths, withFlag, FLAG };
