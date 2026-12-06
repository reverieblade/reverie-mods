"use strict";

// The Ammunition Workbench (doc/REVERIE_AMMO.md): what the client's window shows, loading a
// design into a Munitions Field Assembler, learning a schematic, and the recipe the assembler asks
// for each time a job starts.
//
//   view(moduleID, selection, session)   the families, their slots and parts (each marked known or
//                                        not), the chosen round's numbers and what a batch takes
//                                        against what the ship's holds have
//   load(moduleID, selection, session)   hands the design to the assembler
//   clear(moduleID, session)             takes the design out again
//   learn(itemID, session)               learns a schematic, which is used up
//   recipe(key, context)                 for the "field-modules" service, see its lib/assembler.js
//
// A selection is { family, size, parts: [one part key per slot] }. A round's numbers are read
// from its type as the server has it, so anything another mod changes (the missile rework's
// damage) shows as it will be fired.

const catalog = require("../../defs/catalog");
const text = require("../../defs/text");
const ids = require("../../defs/ids.json");
const game = require("./game");
const pilots = require("./pilots");
const settings = require("./settings");

const { toInt } = game;
const SOURCE = "field-ammo";
const ASSEMBLER_KIND = "munitions";
const TECH_ONE = 1;
const ATTR = Object.freeze({
  hp: 9, velocity: 37, em: 114, explosive: 116, kinetic: 117, thermal: 118, range: 120, chargeSize: 128,
  tracking: 244, flightMs: 281, capacitor: 317, falloff: 517, explosionVelocity: 653, radius: 654,
  crystalChance: 783, crystalDamage: 784, volume: 161,
});

class Refusal extends Error {}
const refuse = (message) => { throw new Refusal(message); };

const fieldModules = () => game.use("field-modules", "1.1");
const rework = () => game.use("missile-rework", "1");
// How many times the material a round takes under Reverie's Missile Rework: what the rework says
// that round's type was reworked by, so 1 without the rework and 1 for anything but a missile.
function materialMultiplier(typeID) {
  const service = rework();
  try {
    const factor = service && typeof service.materialMultiplier === "function" ? Number(service.materialMultiplier(toInt(typeID))) : 1;
    return Number.isFinite(factor) && factor > 0 ? factor : 1;
  } catch (_) { return 1; }
}

// ---------------------------------------------------------------------------- selections

function resolve(selection) {
  const family = catalog.familyOf(selection && selection.family);
  const size = catalog.sizeOf(family, selection && selection.size);
  const parts = catalog.partsOf(family, selection && selection.parts);
  if (!family || !size || !parts) return null;
  const key = catalog.roundKey(family, size, parts);
  return { family, size, parts, key, typeID: toInt(ids.rounds[key]), name: catalog.roundName(family, size, parts) };
}

function fromKey(key) {
  const [family, size, code] = String(key || "").split(":");
  return resolve({ family, size, parts: String(code || "").split("-") });
}

const isKnown = (characterID, family, slot, part) => part.starter || pilots.knows(characterID, catalog.schematicKey(family, slot, part));
function unknownParts(characterID, round) {
  return round.family.slots.map((slot, index) => ({ slot, part: round.parts[index] }))
    .filter(({ slot, part }) => !isKnown(characterID, round.family, slot, part)).map(({ part }) => part.name);
}

// A part that burns another mod's fuel can be chosen only where that fuel exists. A round built
// with one keeps working after that mod is removed, but no more of it can be built.
const partOffered = (part) => !part.needs || part.cost.every(([typeID]) => game.typeOf(typeID));
const partsAway = (round) => round.parts.filter((part) => !partOffered(part));
const awayText = (parts) => `the ${text.listText(parts.map((part) => part.name))} ${parts.length === 1 ? "burns" : "burn"} a fuel from Reverie's Ship Fuel, which is not installed`;

function starterSelection(family = catalog.FAMILIES[0], size = family.sizes[0]) {
  return { family: family.key, size: size.key, parts: family.slots.map((slot) => slot.parts.find((part) => part.starter).key) };
}

// ---------------------------------------------------------------------------- Tech I input

// The Tech I rounds a batch is rebuilt from: any Tech I charge of the round's group and size.
let techOneCache = null;
function techOneTypes(family, size) {
  if (!techOneCache) techOneCache = new Map();
  const groupID = catalog.groupOf(family, size);
  const key = `${groupID}:${size.chargeSize || 0}`;
  if (!techOneCache.has(key)) {
    const found = new Set();
    for (const row of game.listTypes()) {
      if (!row || toInt(row.groupID) !== groupID || toInt(row.metaGroupID) !== TECH_ONE || toInt(row.typeID) >= catalog.TYPE_RANGE.fuelRounds[0]) continue;
      if (row.published === false || row.published === 0) continue;
      if (size.chargeSize && toInt(game.attributesOf(row.typeID)[ATTR.chargeSize]) !== size.chargeSize) continue;
      found.add(toInt(row.typeID));
    }
    techOneCache.set(key, found);
  }
  return techOneCache.get(key);
}

const inputNoun = (family, size, count) => {
  const one = family.missile ? size.noun : `${size.name.toLowerCase()} ${family.noun}`;
  if (count === 1) return one;
  return /o$/.test(one) ? `${one}es` : `${one}s`;
};

// Which Tech I stacks a batch takes, the largest holdings first. -> { lines, have }
function techOneLines(family, size, inputs, wanted) {
  const allowed = techOneTypes(family, size);
  const held = new Map();
  for (const entry of inputs || []) {
    if (allowed.has(toInt(entry.typeID))) held.set(toInt(entry.typeID), (held.get(toInt(entry.typeID)) || 0) + toInt(entry.quantity));
  }
  const have = [...held.values()].reduce((sum, quantity) => sum + quantity, 0);
  const lines = [];
  let left = wanted;
  for (const [typeID, quantity] of [...held].sort((a, b) => b[1] - a[1] || a[0] - b[0])) {
    if (left <= 0) break;
    const take = Math.min(left, quantity);
    lines.push({ typeID, quantity: take });
    left -= take;
  }
  return { lines, have };
}

// ---------------------------------------------------------------------------- what a batch is

const timeSecondsOf = (family) => Math.max(1, Math.round(family.timeSeconds * Math.max(0.01, settings.number("timeMultiplier", 1))));

// The assembler's question at the start of every job.
function recipe(key, context = {}) {
  if (settings.flag("enabled", true) === false) return { ok: false, message: "ammunition designs are switched off on this server" };
  const round = fromKey(key);
  if (!round || !round.typeID || !game.typeOf(round.typeID)) return { ok: false, message: "its design is for a round this server does not have" };
  const missing = unknownParts(context.characterID, round);
  if (missing.length) return { ok: false, message: `you have not learned the ${text.listText(missing)}` };
  const away = partsAway(round);
  if (away.length) return { ok: false, message: awayText(away) };
  const batch = catalog.batchOf(round.family, round.size);
  const input = techOneLines(round.family, round.size, context.inputs, batch);
  if (input.have < batch) {
    return {
      ok: false,
      message: `a batch of ${round.name} is rebuilt from ${batch.toLocaleString("en-US")} Tech I ${inputNoun(round.family, round.size, batch)} and the ship's holds have ${input.have.toLocaleString("en-US")}`,
    };
  }
  return {
    ok: true,
    productTypeID: round.typeID,
    quantity: batch,
    materials: [...input.lines, ...catalog.billOf(round.family, round.size, round.parts, materialMultiplier(round.typeID))],
    timeSeconds: timeSecondsOf(round.family),
  };
}

// ---------------------------------------------------------------------------- the window

const signed = (fraction) => `${fraction > 0 ? "+" : "−"}${Math.round(Math.abs(fraction) * 100)}%`;
const number = (value, digits = 1) => Number(value).toLocaleString("en-US", { maximumFractionDigits: digits });

// The round's numbers, from its type on the server, each beside the same number for the plain
// round of its kind and size (every slot's first part), which the window calls Standard.
// -> [{ attr, name, value, standard, delta, better }]: the two values as text, delta the change
// from standard as a share of it (0 when there is none), better whether that change helps.
function numbersOf(round) {
  const attributes = round && round.typeID ? game.attributesOf(round.typeID) || {} : {};
  const value = (id) => Number(attributes[String(id)] ?? attributes[id]) || 0;
  const out = [];
  const add = (key, name, attr, amount, shown, lowerIsBetter = false) => out.push({ key, name, attr, amount, shown, lowerIsBetter });
  for (const [label, id] of [["EM damage", ATTR.em], ["Thermal damage", ATTR.thermal], ["Kinetic damage", ATTR.kinetic], ["Explosive damage", ATTR.explosive]]) {
    add(`damage${id}`, label, id, value(id), number(value(id)));
  }
  if (round.family.missile) {
    add("velocity", "Velocity", ATTR.velocity, value(ATTR.velocity), `${number(value(ATTR.velocity), 0)} m/s`);
    add("flight", "Flight time", ATTR.flightMs, value(ATTR.flightMs), `${number(value(ATTR.flightMs) / 1000, 2)} s`);
    add("radius", "Explosion radius", ATTR.radius, value(ATTR.radius), `${number(value(ATTR.radius))} m`, true);
    add("explosionVelocity", "Explosion velocity", ATTR.explosionVelocity, value(ATTR.explosionVelocity), `${number(value(ATTR.explosionVelocity))} m/s`);
    const volume = Number((game.typeOf(round.typeID) || {}).volume) || 0;
    add("volume", "Volume", ATTR.volume, volume, `${number(volume, 4)} m3`, true);
    return out;
  }
  // A turret round's range, falloff and tracking are multipliers on the gun's own.
  for (const [key, label, id] of [["range", "Optimal range", ATTR.range], ["falloff", "Falloff", ATTR.falloff], ["tracking", "Tracking speed", ATTR.tracking]]) {
    const factor = value(id) || 1;
    add(key, label, id, factor, Math.abs(factor - 1) > 1e-6 ? signed(factor - 1) : "0%");
  }
  const capacitor = value(ATTR.capacitor);
  add("capacitor", "Capacitor need", ATTR.capacitor, 1 + capacitor / 100, capacitor ? signed(capacitor / 100) : "0%", true);
  if (round.family.key === "crystal") {
    const wear = value(ATTR.crystalChance) * value(ATTR.crystalDamage);
    const shots = wear > 0 ? value(ATTR.hp) / wear : 0;
    add("shots", "Shots before it breaks", ATTR.hp, shots, shots ? number(shots, 0) : "", false);
  }
  return out;
}

function statRows(round) {
  const plain = resolve(starterSelection(round.family, round.size));
  const standard = new Map((plain && plain.typeID && game.typeOf(plain.typeID) ? numbersOf(plain) : []).map((row) => [row.key, row]));
  const rows = [];
  const numbers = numbersOf(round);
  const damageOf = (list) => list.filter((row) => row.key.startsWith("damage")).reduce((sum, row) => sum + row.amount, 0);
  const total = damageOf(numbers);
  const totalStandard = damageOf([...standard.values()]);
  for (const row of numbers) {
    const base = standard.get(row.key);
    // A number that is nothing on both rounds (a damage type neither deals) is left out.
    if (!row.amount && !(base && base.amount)) continue;
    if (!row.shown && !(base && base.shown)) continue;
    // A warhead that deals another kind of damage is a different round, not a loss. A damage
    // type is shown only for a round that deals it, and compared by the two rounds' whole damage,
    // so its standard value is what this round would deal with no part changing its damage.
    const damage = row.key.startsWith("damage");
    if (damage && !row.amount) continue;
    let delta = base && base.amount ? row.amount / base.amount - 1 : 0;
    let standardShown = base ? base.shown : row.shown;
    if (damage) {
      delta = totalStandard > 0 ? total / totalStandard - 1 : 0;
      standardShown = number(row.amount / (1 + delta));
    }
    const changed = Math.abs(delta) > 1e-6;
    rows.push({
      attr: row.attr,
      name: row.name,
      value: row.shown,
      standard: standardShown,
      delta: changed ? delta : 0,
      better: changed ? (delta > 0) !== row.lowerIsBetter : null,
    });
  }
  return rows;
}

// What one part changes, as [label, value] pairs for its row in the window.
const CHANGE_LABELS = [
  ["damage", "Damage"], ["range", "Optimal range"], ["falloff", "Falloff"], ["tracking", "Tracking speed"],
  ["velocity", "Velocity"], ["flight", "Flight time"], ["radius", "Explosion radius"],
  ["explosionVelocity", "Explosion velocity"], ["volume", "Volume"],
];
const MIX_LABELS = [["em", "EM"], ["thermal", "Thermal"], ["kinetic", "Kinetic"], ["explosive", "Explosive"]];
function partChanges(part) {
  const effects = part.effects;
  const out = [];
  if (effects.mix) {
    for (const [name, label] of MIX_LABELS) if (effects.mix[name] > 0) out.push([label, `${Math.round(effects.mix[name] * 100)}%`]);
  }
  for (const [name, label] of CHANGE_LABELS) {
    const factor = Number(effects[name]);
    if (Number.isFinite(factor) && Math.abs(factor - 1) > 1e-6) out.push([label, signed(factor - 1)]);
  }
  if (effects.capacitor) out.push(["Capacitor need", signed(effects.capacitor / 100)]);
  if (effects.shots) out.push(["Shots", number(effects.shots, 0)]);
  return out;
}

// The type whose icon stands for a part: the material it is named for, which is not always the
// one it takes most of (a Mexallon Casing is mostly Tritanium).
function partIcon(part) {
  const named = part.cost.find(([typeID]) => game.typeName(typeID) === part.material);
  return toInt((named || part.cost[0] || [])[0]);
}

function moduleOf(moduleID, characterID) {
  const service = fieldModules();
  if (!service) refuse("The workbench needs Reverie's Field Assemblers and Deployables to be running.");
  const item = game.findItem(moduleID);
  const kind = item && service.kindOf(item.typeID);
  if (!kind || kind.key !== ASSEMBLER_KIND || toInt(item.ownerID) !== toInt(characterID)) {
    refuse("Ammunition is designed at a Munitions Field Assembler fitted to your ship.");
  }
  return { service, item, kind };
}

// The most batches one load can ask for.
const MOST_BATCHES = 1000;

function loadedDesign(service, shipID, characterID, moduleID) {
  let entry = null;
  try { entry = ((service.view(shipID, characterID) || {}).modules || {})[String(moduleID)] || null; } catch (_) { entry = null; }
  return entry && entry.design && entry.source === SOURCE ? entry : null;
}

function view(moduleID, selection, session) {
  const where = game.sessionInfo(session);
  if (!where.characterID) refuse("You need to be in your ship to use the workbench.");
  const { service, item, kind } = moduleOf(moduleID, where.characterID);
  const shipID = toInt(item.locationID);
  const loaded = loadedDesign(service, shipID, where.characterID, item.itemID);
  let round = resolve(selection) || (loaded && fromKey(loaded.key)) || resolve(starterSelection());
  // A part that is no longer offered gives way to the slot's plain part.
  if (partsAway(round).length) {
    const plain = starterSelection(round.family, round.size).parts;
    round = resolve({ family: round.family.key, size: round.size.key, parts: round.parts.map((part, index) => (partOffered(part) ? part.key : plain[index])) }) || round;
  }
  const inputs = service.inputs(shipID, where.characterID) || [];
  const held = new Map();
  for (const entry of inputs) held.set(toInt(entry.typeID), (held.get(toInt(entry.typeID)) || 0) + toInt(entry.quantity));

  // A part's own cost in each family, at the chosen round's rate or the family's plain round's.
  const multiplierOf = (family) => materialMultiplier(round.family === family ? round.typeID : (resolve(starterSelection(family)) || {}).typeID);
  const families = catalog.FAMILIES.map((family) => ({
    key: family.key,
    label: family.missile ? "Missile" : family.label,
    // Each size carries its plain round's type, for the icon beside it in the window.
    sizes: family.sizes.map((size) => ({ key: size.key, name: size.name, typeID: toInt((resolve(starterSelection(family, size)) || {}).typeID) })),
    slots: family.slots.map((slot) => ({
      key: slot.key,
      name: slot.name,
      // A part that burns another mod's fuel is offered only where that fuel exists.
      parts: slot.parts.filter(partOffered).map((part) => ({
        key: part.key, name: part.name, known: isKnown(where.characterID, family, slot, part),
        typeID: partIcon(part),
        // The schematic that teaches the part, for its Show Info (a stock part has none).
        schematicTypeID: part.starter ? 0 : toInt(ids.schematics[catalog.schematicKey(family, slot, part)]),
        changes: partChanges(part),
        cost: catalog.billOf(family, round.family === family ? round.size : family.sizes[0], [part], multiplierOf(family))
          .filter(() => part.cost.length)
          .map((line) => ({ typeID: line.typeID, name: game.typeName(line.typeID), quantity: line.quantity, have: held.get(line.typeID) || 0 })),
      })),
    })),
  }));

  const batch = catalog.batchOf(round.family, round.size);
  const input = techOneLines(round.family, round.size, inputs, batch);
  const bill = catalog.billOf(round.family, round.size, round.parts, materialMultiplier(round.typeID))
    .map((line) => ({ typeID: line.typeID, name: game.typeName(line.typeID), quantity: line.quantity, have: held.get(line.typeID) || 0 }));
  const unknown = unknownParts(where.characterID, round);
  const exists = Boolean(round.typeID && game.typeOf(round.typeID));
  return {
    ok: true,
    enabled: settings.flag("enabled", true) !== false,
    module: { itemID: toInt(item.itemID), name: kind.name },
    families,
    selection: { family: round.family.key, size: round.size.key, parts: round.parts.map((part) => part.key) },
    round: {
      typeID: exists ? round.typeID : 0,
      name: round.name,
      batch,
      timeSeconds: timeSecondsOf(round.family),
      stats: exists ? statRows(round) : [],
      input: {
        name: `Tech I ${inputNoun(round.family, round.size, batch)}`, quantity: batch, have: input.have,
        // The type its tile shows: what the batch would take first, or else any round that would do.
        typeID: toInt((input.lines[0] || {}).typeID) || [...techOneTypes(round.family, round.size)].sort((a, b) => a - b)[0] || 0,
      },
      bill,
      unknown,
      ready: exists && !unknown.length,
    },
    loaded: loaded ? { key: loaded.key, name: loaded.name, typeID: toInt(loaded.typeID), batches: toInt(loaded.batches) } : null,
    mostBatches: MOST_BATCHES,
  };
}

function load(moduleID, selection, session) {
  const where = game.sessionInfo(session);
  if (!where.characterID) refuse("You need to be in your ship to use the workbench.");
  if (settings.flag("enabled", true) === false) refuse("Ammunition designs are switched off on this server.");
  const { service, item, kind } = moduleOf(moduleID, where.characterID);
  const round = resolve(selection);
  if (!round) refuse("That design could not be read.");
  if (!round.typeID || !game.typeOf(round.typeID)) refuse(`This server does not have ${round.name} yet. Its client data needs to be applied.`);
  const unknown = unknownParts(where.characterID, round);
  if (unknown.length) refuse(`You have not learned the ${text.listText(unknown)}.`);
  const away = partsAway(round);
  if (away.length) refuse(`${awayText(away).replace(/^t/, "T")}.`);
  // How many batches one activation builds. A selection that names none builds until it is stopped.
  const batches = Math.min(MOST_BATCHES, Math.max(0, toInt(selection && selection.batches)));
  const result = service.setDesign(item.itemID, where.characterID,
    { source: SOURCE, version: "1", key: round.key, label: round.name, productTypeID: round.typeID, batches }, session);
  if (!result || !result.ok) refuse((result && result.message) || "The design could not be loaded.");
  const what = batches > 0 ? `${batches.toLocaleString("en-US")} ${batches === 1 ? "batch" : "batches"} of ${round.name}` : round.name;
  return { ok: true, message: `The ${kind.name} has been set to build ${what}. Activate the module to begin.` };
}

function clear(moduleID, session) {
  const where = game.sessionInfo(session);
  const { service, item } = moduleOf(moduleID, where.characterID);
  const result = service.clearDesign(item.itemID, where.characterID, session);
  if (!result || !result.ok) refuse((result && result.message) || "The design could not be cleared.");
  return { ok: true, message: "The design has been cleared." };
}

// ---------------------------------------------------------------------------- schematics

let schematicByType = null;
function schematicOf(typeID) {
  if (!schematicByType) {
    schematicByType = new Map(catalog.schematics().map((entry) => [toInt(ids.schematics[entry.key]), entry]));
  }
  return schematicByType.get(toInt(typeID)) || null;
}

function learn(itemID, session) {
  const where = game.sessionInfo(session);
  if (!where.characterID) refuse("You need to be in a ship or docked to learn a schematic.");
  const item = game.findItem(itemID);
  const schematic = item && schematicOf(item.typeID);
  if (!schematic) refuse("That item is not an ammunition schematic.");
  if (!game.inReach(item, session)) {
    refuse(`The ${schematic.name} must be in one of your ship's holds, or in your hangar where you are docked, before you can learn it.`);
  }
  if (pilots.knows(where.characterID, schematic.key)) refuse(`You already know the ${schematic.name}.`);
  // The pilot learns it before the item is used up, so a failure to save never costs the
  // schematic. If the item then cannot be used, the learning is taken back.
  try {
    pilots.learn(where.characterID, schematic.key);
  } catch (error) {
    game.warn(`could not save what character ${where.characterID} has learned: ${error && error.message}`);
    refuse(`The ${schematic.name} could not be learned right now. It has not been used up.`);
  }
  const consumed = game.itemStore().consumeInventoryItemQuantity(item.itemID, 1, { removeContents: true });
  if (!consumed || consumed.success !== true) {
    try { pilots.forget(where.characterID, schematic.key); } catch (error) {
      game.warn(`could not take back a part learned by character ${where.characterID}: ${error && error.message}`);
    }
    refuse(`The ${schematic.name} could not be used.`);
  }
  game.sync(session, (consumed.data && consumed.data.changes) || []);
  return { ok: true, message: `You have learned the ${schematic.name}, and can now choose the ${schematic.part.name} for your ${text.PLURAL[schematic.family.key]} at an Ammunition Workbench.` };
}

module.exports = { Refusal, SOURCE, view, load, clear, learn, recipe, resolve, fromKey, schematicOf, techOneLines, statRows, starterSelection };
