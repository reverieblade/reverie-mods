"use strict";

// The crew record, _local/reverie-wingmen/crew.json. One contract per hired bot:
//
//   botID, name        the bot pilot
//   employerID         the player who hired it
//   motherID           the ship it lives aboard (an itemID with a Ship Maintenance Bay)
//   hullID             the stored ship it is assigned to fly, or 0
//   fee, hiredAt       what was paid and when
//   state              aboard, flying, lost, docked (waiting in a station, away from the mother) or
//                      helm (holding the helm of the mother itself after the player left it)
//   order              follow, engage, guard, mine, salvage, loot or return, while flying
//   targetID           the engage target, while engaging
//   flyingHullID       the hull it is flying now, while flying (the mother's itemID at the helm)
//   ammoTypes          {moduleID: chargeTypeID}, the charge each gun last took, so an empty gun
//                      reloads the same kind at the next launch
//   leftHullID         a hull the pilot docked and left in a station hangar, put back in the bay
//                      when the pilot rejoins the mother there
//   motherStationID    the station the mother is parked in while the player flies another ship
//   helmOrder          hold, come, align, warp, dock or back, at the helm
//   helmTargetID       what the helm order aims at (an align or warp target, a station)
//   helmCloak          true while the helm keeps the mother cloaked
//   employerAwaySince  when the player logged off with the helm held (it docks after
//                      helmLogoffDockSeconds)
//
// The file is the only state that matters across a reload or restart, so every change is written
// at once. The record is held on globalThis so a reloaded copy of this file shares it.

const fs = require("fs");
const path = require("path");

const SHARED = Symbol.for("reverie.wingmen.crew");
const shared = globalThis[SHARED] || (globalThis[SHARED] = { dir: null, contracts: null, mtimeMs: 0 });

function file() {
  return shared.dir ? path.join(shared.dir, "crew.json") : null;
}

function setDir(dir) {
  if (shared.dir !== dir) {
    shared.dir = dir;
    shared.contracts = null;
  }
}

function load() {
  if (shared.contracts) return shared.contracts;
  shared.contracts = {};
  const target = file();
  if (!target) return shared.contracts;
  try {
    const parsed = JSON.parse(fs.readFileSync(target, "utf8").replace(/^﻿/, ""));
    const contracts = parsed && parsed.contracts && typeof parsed.contracts === "object" ? parsed.contracts : {};
    for (const [key, value] of Object.entries(contracts)) {
      if (value && Number(value.botID) > 0) shared.contracts[key] = value;
    }
  } catch (_) {
    // no file yet
  }
  return shared.contracts;
}

function save() {
  const target = file();
  if (!target) return;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const temp = `${target}.tmp`;
  fs.writeFileSync(temp, JSON.stringify({ version: 1, contracts: load() }, null, 2));
  fs.renameSync(temp, target);
}

function list() {
  return Object.values(load());
}

function get(botID) {
  return load()[String(Math.trunc(Number(botID)) || 0)] || null;
}

function forEmployer(characterID) {
  const id = Math.trunc(Number(characterID)) || 0;
  return list().filter((contract) => Number(contract.employerID) === id);
}

function aboard(motherID) {
  const id = Math.trunc(Number(motherID)) || 0;
  return list().filter((contract) => Number(contract.motherID) === id);
}

function put(contract) {
  load()[String(contract.botID)] = contract;
  save();
  return contract;
}

function update(botID, changes) {
  const contract = get(botID);
  if (!contract) return null;
  Object.assign(contract, changes);
  save();
  return contract;
}

function remove(botID) {
  const contracts = load();
  const key = String(Math.trunc(Number(botID)) || 0);
  const had = Boolean(contracts[key]);
  delete contracts[key];
  if (had) save();
  return had;
}

module.exports = { setDir, list, get, forEmployer, aboard, put, update, remove };
