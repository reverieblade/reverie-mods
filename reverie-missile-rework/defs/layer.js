"use strict";

// Reverie's Missile Rework, the type layer (doc/REVERIE_MISSILES.md, reverie-core client/compose.js).
//
//   build(ctx)  adds the mod's two attributes
//   after(ctx)  runs once every mod's types exist, and edits
//                 every missile launcher          its cycle time, times the cycle factor
//                 every missile                   its damage and base price, times the damage
//                                                 factor, and the two factors as attributes
//                 every missile's blueprint       its materials, times the damage factor
//               Missiles another mod adds in the same groups (Reverie's Field Ammunition) are
//               reworked with CCP's, which is why this is the after pass.
//
// With the mod's "enabled" setting off, neither changes a type and missiles are the game's own.
// build also hands the "newLook" setting to client/scripts/missiles.py as clientData.look, whether
// the numbers are on or off.

const fs = require("fs");
const path = require("path");
const catalog = require("./catalog");

const { ATTR, MESSAGE } = catalog;

function settings() {
  const read = (file) => {
    try {
      const parsed = JSON.parse(fs.readFileSync(file, "utf8").replace(/^﻿/, ""));
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch (_) {
      return {};
    }
  };
  const root = path.join(__dirname, "..");
  return { ...read(path.join(root, "server", "defaults.json")), ...read(path.join(root, "preferences.json")) };
}

const ATTRIBUTE_DEFS = [
  {
    attributeID: ATTR.damageFactor, name: "missileReworkDamageFactor", nameMessageID: MESSAGE.damageFactor, tooltipMessageID: MESSAGE.damageFactorTip,
    displayText: "Rework Damage Factor", tooltip: "How many times its original damage and material this missile has under Reverie's Missile Rework.",
  },
  {
    attributeID: ATTR.cycleFactor, name: "missileReworkCycleFactor", nameMessageID: MESSAGE.cycleFactor, tooltipMessageID: MESSAGE.cycleFactorTip,
    displayText: "Rework Cycle Factor", tooltip: "How many times longer a launcher takes between two of these missiles under Reverie's Missile Rework.",
  },
];

function build(ctx) {
  const prefs = settings();
  const factors = catalog.factorsFrom(prefs);
  const look = catalog.lookFrom(prefs);
  if (!factors.enabled) return { clientData: { look } };
  const template = ctx.attributeType(ATTR.template);
  if (!template) throw new Error(`attribute ${ATTR.template} is not in the game's data`);
  const messages = {};
  const attributes = ATTRIBUTE_DEFS.map((def) => {
    messages[String(def.nameMessageID)] = def.displayText;
    messages[String(def.tooltipMessageID)] = def.tooltip;
    return {
      attributeID: def.attributeID, cloneFrom: ATTR.template, nameMessageID: def.nameMessageID, tooltipMessageID: def.tooltipMessageID,
      server: {
        attributeID: def.attributeID, attributeName: def.name, name: def.name, description: def.tooltip,
        iconID: template.iconID == null ? null : template.iconID, defaultValue: 0, published: false,
        displayName: def.displayText, unitID: template.unitID || null, stackable: true, highIsGood: true,
        categoryID: template.categoryID || 0, dataType: 4, displayWhenZero: false,
        maxAttributeID: null, minAttributeID: null, chargeRechargeTimeID: null,
      },
    };
  });
  return { attributes, messages, clientData: { damage: factors.damage, cycle: factors.cycle, look } };
}

function after(ctx) {
  const factors = catalog.factorsFrom(settings());
  if (!factors.enabled) return {};
  const launcherGroups = new Set(catalog.LAUNCHER_GROUPS);
  const missileGroups = new Set(catalog.MISSILE_GROUPS);

  // CCP's types, then the ones other mods' layers add (their rows and dogma are in the layer).
  const candidates = [];
  for (const row of ctx.itemTypes()) {
    const groupID = Number(row.groupID);
    if (!launcherGroups.has(groupID) && !missileGroups.has(groupID)) continue;
    const record = ctx.typeDogma(row.typeID);
    candidates.push({ typeID: Number(row.typeID), groupID, basePrice: Number(row.basePrice) || 0, attributes: (record && record.attributes) || {} });
  }
  for (const type of (ctx.layers && ctx.layers.types) || []) {
    const row = type.row || {};
    const groupID = Number(row.groupID);
    if (!launcherGroups.has(groupID) && !missileGroups.has(groupID)) continue;
    candidates.push({ typeID: Number(type.typeID), groupID, basePrice: Number(row.basePrice) || 0, attributes: (type.dogma && type.dogma.attributes) || {} });
  }

  const typeEdits = [];
  const reworked = new Set();
  let launchers = 0;
  for (const type of candidates) {
    const value = (id) => Number(type.attributes[String(id)] ?? type.attributes[id]) || 0;
    if (launcherGroups.has(type.groupID)) {
      if (value(ATTR.speed) <= 0) continue;
      typeEdits.push({ typeID: type.typeID, dogma: { setAttributes: { [ATTR.speed]: Math.round(value(ATTR.speed) * factors.cycle) } } });
      launchers += 1;
      continue;
    }
    const setAttributes = { [ATTR.damageFactor]: factors.damage, [ATTR.cycleFactor]: factors.cycle };
    let any = false;
    for (const id of catalog.DAMAGE_ATTRIBUTES) {
      if (value(id) <= 0) continue;
      setAttributes[id] = catalog.round(value(id) * factors.damage);
      any = true;
    }
    if (!any) continue;
    const edit = { typeID: type.typeID, dogma: { setAttributes } };
    if (type.basePrice > 0) {
      const basePrice = Math.round(type.basePrice * factors.damage);
      edit.client = { basePrice };
      edit.row = { basePrice };
    }
    typeEdits.push(edit);
    reworked.add(type.typeID);
  }

  // A blueprint that makes a reworked missile takes the damage factor's share of material.
  const blueprintEdits = [];
  for (const row of ctx.itemTypes()) {
    if (Number(row.categoryID) !== catalog.BLUEPRINT_CATEGORY_ID) continue;
    const definition = ctx.blueprint(row.typeID);
    const manufacturing = definition && definition.activities && definition.activities.manufacturing;
    if (!manufacturing || !Array.isArray(manufacturing.materials) || !manufacturing.materials.length) continue;
    const products = manufacturing.products || [];
    if (!products.length || !products.every((product) => reworked.has(Number(product.typeID)))) continue;
    blueprintEdits.push({
      blueprintTypeID: Number(row.typeID),
      activities: {
        manufacturing: {
          ...JSON.parse(JSON.stringify(manufacturing)),
          materials: manufacturing.materials.map((material) => ({ ...material, quantity: Math.max(1, Math.round(Number(material.quantity) * factors.damage)) })),
        },
      },
    });
  }

  return { typeEdits, blueprintEdits, clientData: { damage: factors.damage, cycle: factors.cycle, launchers, missiles: reworked.size, blueprints: blueprintEdits.length } };
}

module.exports = { MOD_ID: catalog.MOD_ID, build, after };
