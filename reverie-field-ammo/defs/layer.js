"use strict";

// Reverie's Field Ammunition, type layer (reverie-core/client/compose.js): one type for every round
// the workbench can piece together, one schematic for every part that is learned, and the
// schematics' group, for the client patch and the server alike.
// The parts and their numbers are in catalog.js, the text in text.js and the type IDs in ids.json.
//
// A round is a copy of the Tech I charge of its group and size that it looks most like (the same
// main damage type, then the nearest range), so it takes that charge's model and skill. Its icon
// is the mod's own for its kind and main damage (catalog.ICONS). It is not on the market, and it
// reprocesses into the Tech I round and the parts' materials it was built from (roundMaterials).

const catalog = require("./catalog");
const text = require("./text");
const ids = require("./ids.json");

const SCHEMATIC_TEMPLATE_TYPE_ID = 20114; // a datacore
const SCHEMATIC_TEMPLATE_GROUP_ID = 333; // Datacores
const SCHEMATIC_CATEGORY_ID = 17;
const SCHEMATIC_BASE_PRICE = 250_000;
const TECH_ONE = 1;

const ATTR = Object.freeze({
  hp: 9, velocity: 37, explosive: 116, kinetic: 117, thermal: 118, em: 114,
  range: 120, chargeSize: 128, tracking: 244, flightMs: 281, capacitor: 317, falloff: 517,
  explosionVelocity: 653, radius: 654, flyRange: 779,
  crystalChance: 783, crystalDamage: 784, crystalWears: 786,
  skill1: 182, skill2: 183, skill3: 184, skill1Level: 277, skill2Level: 278, skill3Level: 279,
});
const EFFECT = Object.freeze({ range: 596, falloff: 599, tracking: 600, capacitor: 804, flyRange: 1173 });
const DAMAGE = Object.freeze([["em", ATTR.em], ["thermal", ATTR.thermal], ["kinetic", ATTR.kinetic], ["explosive", ATTR.explosive]]);

const num = (value) => Number(value) || 0;
const attrOf = (dogma, id) => num(dogma && dogma.attributes && dogma.attributes[String(id)]);
const damageOf = (dogma) => Object.fromEntries(DAMAGE.map(([name, id]) => [name, attrOf(dogma, id)]));
const totalOf = (damage) => DAMAGE.reduce((sum, [name]) => sum + num(damage[name]), 0);
const mainOf = (damage) => DAMAGE.map(([name]) => name).reduce((best, name) => (num(damage[name]) > num(damage[best]) ? name : best), "em");

// The Tech I charges of one group (and size, for turret charges), each with its dogma.
function techOneCharges(ctx, groupID, chargeSize) {
  const out = [];
  for (const row of ctx.itemTypes()) {
    if (!row || Number(row.groupID) !== groupID || Number(row.metaGroupID) !== TECH_ONE || !row.published) continue;
    if (Number(row.typeID) >= catalog.TYPE_RANGE.fuelRounds[0]) continue;
    const dogma = ctx.typeDogma(row.typeID);
    if (!dogma) continue;
    if (chargeSize && attrOf(dogma, ATTR.chargeSize) !== chargeSize) continue;
    const damage = damageOf(dogma);
    if (totalOf(damage) <= 0) continue;
    out.push({ row, dogma, damage, total: totalOf(damage), main: mainOf(damage), range: attrOf(dogma, ATTR.range) || 1 });
  }
  if (!out.length) throw new Error(`group ${groupID}${chargeSize ? ` size ${chargeSize}` : ""} has no Tech I charge`);
  return out.sort((a, b) => Number(a.row.typeID) - Number(b.row.typeID));
}

// What the Tech I round a fabricated one is made from has, for catalog.compose.
function baseOf(family, charges) {
  const best = charges.reduce((a, b) => (b.total > a.total ? b : a));
  if (!family.missile) return { damage: best.total };
  return {
    damage: best.total,
    velocity: attrOf(best.dogma, ATTR.velocity),
    flightMs: attrOf(best.dogma, ATTR.flightMs),
    radius: attrOf(best.dogma, ATTR.radius),
    explosionVelocity: attrOf(best.dogma, ATTR.explosionVelocity),
    volume: num(best.row.volume),
  };
}

function lookalike(charges, stats) {
  const main = mainOf(stats.damage);
  const range = stats.range || 1;
  const score = (charge) => (charge.main === main ? 0 : 10) + Math.abs(charge.range - range);
  return charges.reduce((a, b) => (score(b) < score(a) ? b : a));
}

function skillsOf(dogma) {
  const skills = {};
  for (const [skill, level] of [[ATTR.skill1, ATTR.skill1Level], [ATTR.skill2, ATTR.skill2Level], [ATTR.skill3, ATTR.skill3Level]]) {
    const typeID = attrOf(dogma, skill);
    if (typeID > 0) skills[typeID] = attrOf(dogma, level) || 1;
  }
  return Object.keys(skills).length ? skills : null;
}

// The attributes a round sets on its copy of the Tech I charge, and the effects it needs for them.
function roundDogma(family, stats) {
  const set = {};
  for (const [name, id] of DAMAGE) set[id] = stats.damage[name];
  if (family.missile) {
    set[ATTR.velocity] = stats.velocity;
    set[ATTR.flightMs] = stats.flightMs;
    set[ATTR.radius] = stats.radius;
    set[ATTR.explosionVelocity] = stats.explosionVelocity;
    return { set, effects: [] };
  }
  set[ATTR.range] = stats.range;
  set[ATTR.flyRange] = stats.range;
  set[ATTR.tracking] = stats.tracking;
  set[ATTR.falloff] = stats.falloff;
  const effects = [EFFECT.range, EFFECT.tracking, EFFECT.falloff];
  // A projectile gun has no capacitor need for a charge to change.
  if (family.key !== "projectile") {
    set[ATTR.capacitor] = stats.capacitor;
    effects.push(EFFECT.capacitor);
  }
  if (stats.shots > 0) {
    set[ATTR.hp] = 1;
    set[ATTR.crystalWears] = 1;
    set[ATTR.crystalChance] = 0.5;
    set[ATTR.crystalDamage] = Math.round((2 / stats.shots) * 1e6) / 1e6;
  }
  return { set, effects };
}

function dogmaCopy(base, typeID, typeName, set, addEffects, remove = []) {
  const attributes = { ...(base.attributes || {}) };
  for (const id of remove) delete attributes[String(id)];
  for (const [id, value] of Object.entries(set)) attributes[String(id)] = value;
  const effects = [...(base.effects || [])];
  for (const effectID of addEffects) if (!effects.includes(effectID)) effects.push(effectID);
  return { typeID, typeName, attributeCount: Object.keys(attributes).length, effectCount: effects.length, attributes, effects };
}

// What one portion of a round gives when it is reprocessed: the Tech I round it was rebuilt from
// and its parts' materials, the same things a batch takes (server/lib/bench.js recipe), so the
// game's own yield returns a share of what was spent and never more. A part's fuel is left out
// where Reverie's Ship Fuel is not installed, since the client would not know the type.
function roundMaterials(ctx, family, size, parts, source, fuelKnown) {
  const sourcePortion = Math.max(1, num(source.row.portionSize) || 1);
  const portion = portionOf(family, size, source);
  const perPortion = portion / catalog.batchOf(family, size);
  const totals = new Map();
  const add = (typeID, quantity) => totals.set(Number(typeID), (totals.get(Number(typeID)) || 0) + quantity);
  for (const material of ctx.materials(source.row.typeID)) add(material.materialTypeID, (num(material.quantity) * portion) / sourcePortion);
  for (const line of catalog.billOf(family, size, parts)) {
    if (!fuelKnown && FUEL_TYPES.has(line.typeID)) continue;
    add(line.typeID, line.quantity * perPortion);
  }
  return [...totals]
    .map(([materialTypeID, quantity]) => ({ materialTypeID, quantity: Math.floor(quantity + 1e-9) }))
    .filter((material) => material.quantity > 0)
    .sort((a, b) => a.materialTypeID - b.materialTypeID);
}
const FUEL_TYPES = new Set([catalog.M.condensateFuel, catalog.M.distillateFuel, catalog.M.plasmaFuel]);

// How many of a designed round are reprocessed together. CCP's ammunition goes in lots of 100, and
// a pilot rarely holds that many of one design (the user, 2026-12-08), so a designed round goes in
// lots of a tenth of its batch: 10 rounds or rockets, 5 light or heavy assault missiles, 2 heavy
// missiles, and one cruise missile, torpedo or crystal. The smallest stack a wreck holds is a fifth
// of a batch (server/lib/drops.js), so any stack a pilot finds can be reprocessed. The game counts
// materials in whole units for each lot, so a lot of one would give nothing for most small rounds.
const portionOf = (family, size, source) => Math.min(
  Math.max(1, Math.floor(catalog.batchOf(family, size) / 10)),
  Math.max(1, num(source.row.portionSize) || 1),
);

function build(ctx) {
  const messages = {};
  const types = [];
  const materials = [];
  const fuelKnown = Boolean(typeof ctx.require === "function" && ctx.require(catalog.SHIP_FUEL, "defs/catalog.js"));

  // ------------------------------------------------------------------ the rounds
  const chargeCache = new Map();
  const chargesFor = (family, size) => {
    const key = `${family.key}:${size.key}`;
    if (!chargeCache.has(key)) {
      const charges = techOneCharges(ctx, catalog.groupOf(family, size), family.missile ? 0 : size.chargeSize);
      chargeCache.set(key, { charges, base: baseOf(family, charges) });
    }
    return chargeCache.get(key);
  };

  // A part that burns one of Reverie's Ship Fuel's fuels can be chosen only where that mod is
  // installed (the workbench and the drops ask whether the fuel exists). Its rounds and its
  // schematic are types either way, so that removing Ship Fuel later never leaves a pilot holding
  // items the game no longer knows.
  catalog.eachRound((family, size, parts) => {
    const key = catalog.roundKey(family, size, parts);
    const typeID = Number(ids.rounds[key]);
    if (!typeID) throw new Error(`${key} has no type ID; run tools/assignIds.js`);
    const { charges, base } = chargesFor(family, size);
    const stats = catalog.compose(family, parts, base);
    const source = lookalike(charges, stats);
    const name = catalog.roundName(family, size, parts);
    const nameID = catalog.roundNameID(typeID);
    messages[String(nameID)] = name;
    messages[String(nameID + 1)] = text.roundDescription(family, size, parts, stats);
    const { set, effects } = roundDogma(family, stats);
    // The round's own icon, by its kind and the damage it mostly deals.
    const icon = catalog.ICONS[`${family.key}.${mainOf(stats.damage)}`];
    if (!icon) throw new Error(`${key} has no icon for ${family.key} rounds that mostly deal ${mainOf(stats.damage)} damage`);
    const fields = { published: true, marketGroupID: null, basePrice: 0, iconID: icon.iconID, portionSize: portionOf(family, size, source) };
    if (family.missile) fields.volume = stats.volume;
    types.push({
      typeID,
      cloneFrom: Number(source.row.typeID),
      client: { typeNameID: nameID, descriptionID: nameID + 1, ...fields },
      row: { ...source.row, typeID, name, ...fields, metaGroupID: null },
      dogma: dogmaCopy(source.dogma, typeID, name, set, effects),
      skills: skillsOf(source.dogma),
    });
    const gives = roundMaterials(ctx, family, size, parts, source, fuelKnown);
    if (gives.length) materials.push({ typeID, materials: gives, recyclable: true });
  });

  // ------------------------------------------------------------------ the schematics
  messages[String(catalog.MESSAGE.group)] = text.GROUP_NAME;
  const groups = [{
    groupID: catalog.SCHEMATIC_GROUP_ID, cloneFrom: SCHEMATIC_TEMPLATE_GROUP_ID, name: text.GROUP_NAME,
    nameMessageID: catalog.MESSAGE.group, categoryID: SCHEMATIC_CATEGORY_ID,
  }];
  // The schematics' market folder and one group in it for each kind of ammunition (catalog.MARKET).
  const marketGroups = [];
  const marketGroup = (marketGroupID, parentGroupID, name, description, hasTypes, iconID) => {
    const nameMessageID = catalog.MESSAGE.marketGroup + marketGroups.length * 2;
    messages[String(nameMessageID)] = name;
    messages[String(nameMessageID + 1)] = description;
    marketGroups.push({ marketGroupID, cloneFrom: catalog.MARKET.templateID, parentGroupID, nameMessageID, descriptionMessageID: nameMessageID + 1, iconID, hasTypes });
  };
  marketGroup(catalog.MARKET.folderID, catalog.MARKET.parentID, catalog.MARKET.folderName, catalog.MARKET.folderText, false,
    catalog.ICONS[`schematic.${catalog.FAMILIES[0].key}`].iconID);
  for (const family of catalog.FAMILIES) {
    const group = catalog.MARKET.groups[family.key];
    const sheet = catalog.ICONS[`schematic.${family.key}`];
    if (!group || !sheet) throw new Error(`${family.key} schematics have no market group or icon`);
    marketGroup(group.marketGroupID, catalog.MARKET.folderID, group.name, group.text, true, sheet.iconID);
  }

  const template = ctx.itemType(SCHEMATIC_TEMPLATE_TYPE_ID);
  if (!template) throw new Error(`type ${SCHEMATIC_TEMPLATE_TYPE_ID} is not in itemTypes`);
  const templateDogma = ctx.typeDogma(SCHEMATIC_TEMPLATE_TYPE_ID) || { attributes: {}, effects: [] };
  const schematicTypes = {};
  for (const schematic of catalog.schematics()) {
    const typeID = Number(ids.schematics[schematic.key]);
    if (!typeID) throw new Error(`${schematic.key} has no type ID; run tools/assignIds.js`);
    const nameID = catalog.MESSAGE.schematic + (typeID - catalog.TYPE_RANGE.schematics[0]) * 2;
    messages[String(nameID)] = schematic.name;
    messages[String(nameID + 1)] = text.schematicDescription(schematic.family, schematic.slot, schematic.part);
    const sheet = catalog.ICONS[`schematic.${schematic.family.key}`];
    if (!sheet) throw new Error(`${schematic.key} has no schematic icon for ${schematic.family.key} rounds`);
    const fields = { published: true, marketGroupID: catalog.MARKET.groups[schematic.family.key].marketGroupID, basePrice: SCHEMATIC_BASE_PRICE, groupID: catalog.SCHEMATIC_GROUP_ID, iconID: sheet.iconID };
    types.push({
      typeID,
      cloneFrom: SCHEMATIC_TEMPLATE_TYPE_ID,
      client: { typeNameID: nameID, descriptionID: nameID + 1, ...fields },
      row: { ...template, typeID, name: schematic.name, ...fields, groupName: text.GROUP_NAME, metaGroupID: null },
      dogma: dogmaCopy(templateDogma, typeID, schematic.name, {}, [], [ATTR.skill1, ATTR.skill1Level]),
      skills: null,
    });
    schematicTypes[schematic.key] = typeID;
  }

  return {
    groups,
    marketGroups,
    types,
    materials,
    messages,
    icons: Object.values(catalog.ICONS).map((icon) => ({ ...icon })),
    clientData: { groupID: catalog.SCHEMATIC_GROUP_ID, schematics: Object.values(schematicTypes) },
  };
}

module.exports = { build, ATTR, EFFECT, techOneCharges, baseOf, roundMaterials };
