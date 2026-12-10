"use strict";

// Reverie's Data's type layer (reverie-core/client/compose.js): the Starship Datacore, the data
// chips, the Data Storage Extensions and their blueprints, for the client patch and the server
// alike, built from server/lib/family.js.
//
//   attributes    Data Storage Added (7913)
//   marketGroups  Data Chips under Cargo Containers, and Data Storage Extensions in each of Holds
//                 and Bays' "Bay Extensions" folders (990124, 990125, 990129)
//   types         the datacore, 5 chips, 18 extensions and 11 blueprints
//   blueprints    their recipes (chips and tech 1 extensions built, tech 2 extensions invented)
//   icons         a 64 px icon each for the chips, the datacore and Data Storage
//   messages      names and descriptions in 9_741_000-9_741_999
//   marketStock   the chips and the tech 1 blueprints, each sold wherever the item it was copied
//                 from is sold (the extensions are built or looted, as Holds and Bays' are)
//   contributes   Data Storage to Holds and Bays' client side, as a bay on every ship
//   clientData    the flag and attribute, and after(ctx)'s lists
//
// after(ctx) reads what other mods contribute to this one:
//
//   contributes: { "reverie-data": { types: [typeID], groups: [groupID], bids: { typeID: ISK } } }
//
// Those types and groups count as data (server/lib/rules.js), and `bids` is the price a unit NPC
// stations pay (server/lib/bids.js). It also lists every kind of data with its base price
// (clientData.market), which the buy orders read.
//
// Message IDs (two per item, the description one after the name):
//   9_741_000, 9_741_001   the attribute's name and tooltip
//   9_741_010 + 2i         the market groups, in family.MARKET_GROUPS order
//   9_741_100 + 2n         the datacore, chips and extensions, n = typeID - 991_000
//   9_741_400 + 2n         blueprints, n = typeID - 991_500

const fs = require("fs");
const path = require("path");

const family = require(path.join(__dirname, "..", "server", "lib", "family"));
const rules = require(path.join(__dirname, "..", "server", "lib", "rules"));

const MOD_ID = "reverie-data";
const MESSAGE = Object.freeze({ attributeName: 9_741_000, attributeTooltip: 9_741_001, marketGroup: 9_741_010, type: 9_741_100, blueprint: 9_741_400 });
const FIRST_TYPE_ID = 991_000;
const FIRST_BLUEPRINT_MESSAGE_TYPE_ID = 991_500;
const MODULE_CATEGORY_ID = 7;
const BLUEPRINT_CATEGORY_ID = 9;
const CAPACITY_ATTRIBUTE_ID = 38;
const VOLUME_ATTRIBUTE_ID = 161;
// Data kinds the game leaves out of the market (edits.types in reverie.json), and the game's own
// group for the one it lists (Interstellar Navigation Logs, in Industrial Goods).
const UNLISTED_DATA_TYPE_IDS = Object.freeze([2900, 19730, 28827]);
const DATA_MARKET_GROUP_ID = 20;

const clone = (value) => JSON.parse(JSON.stringify(value));

// A server dogma record with the variant's attributes on top (null removes one) and effects
// taken off.
function dogmaWith(base, typeID, typeName, changes, removeEffects = []) {
  const attributes = { ...((base && base.attributes) || {}) };
  for (const [id, value] of Object.entries(changes || {})) {
    if (value === null) delete attributes[id];
    else attributes[id] = value;
  }
  const removed = new Set(removeEffects.map(Number));
  const effects = ((base && base.effects) || []).map(Number).filter((id) => !removed.has(id));
  return { typeID, typeName, attributeCount: Object.keys(attributes).length, effectCount: effects.length, attributes, effects };
}

const skillsOf = (pairs) => Object.fromEntries(pairs.map(([skillTypeID, level]) => [String(skillTypeID), level]));

// The player's saved settings (the launcher's Configure form). The layer is composed when the
// client is brought up to date, so a change here applies at the next game launch.
function preferences() {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "preferences.json"), "utf8").replace(/^﻿/, ""));
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (_) {
    return {};
  }
}

function build(ctx) {
  const rowOf = (typeID) => {
    const row = ctx.itemType(typeID);
    if (!row) throw new Error(`type ${typeID} is not in itemTypes`);
    return row;
  };
  const messages = {};
  const named = (id, name, description) => {
    messages[String(id)] = name;
    if (description) messages[String(id + 1)] = description;
    return { typeNameID: id, ...(description ? { descriptionID: id + 1 } : {}) };
  };
  const typeMessage = (typeID) => MESSAGE.type + (typeID - FIRST_TYPE_ID) * 2;
  const blueprintsOnMarket = preferences().blueprintsOnMarket !== false;

  // ---------------------------------------------------------------- attribute, market groups
  const attributes = family.ATTRIBUTES.map((def) => {
    const template = ctx.attributeType(def.templateID);
    if (!template) throw new Error(`attribute ${def.attributeID} has no template attribute ${def.templateID}`);
    messages[String(MESSAGE.attributeName)] = def.displayText;
    messages[String(MESSAGE.attributeTooltip)] = def.tooltip;
    return {
      attributeID: def.attributeID, cloneFrom: def.templateID, nameMessageID: MESSAGE.attributeName, tooltipMessageID: MESSAGE.attributeTooltip,
      server: {
        attributeID: def.attributeID, attributeName: def.name, name: def.name, description: def.tooltip,
        iconID: template.iconID == null ? null : template.iconID, defaultValue: 0, published: true,
        displayName: def.displayText, unitID: def.unitID, stackable: true, highIsGood: def.highIsGood,
        categoryID: template.categoryID || 0, dataType: 4, displayWhenZero: false,
        maxAttributeID: null, minAttributeID: null, chargeRechargeTimeID: null,
      },
    };
  });
  const marketGroups = Object.values(family.MARKET_GROUPS).map((mg, index) => {
    const nameMessageID = MESSAGE.marketGroup + index * 2;
    messages[String(nameMessageID)] = mg.name;
    messages[String(nameMessageID + 1)] = mg.description;
    return {
      marketGroupID: mg.marketGroupID, cloneFrom: mg.templateMarketGroupID, parentGroupID: mg.parentGroupID,
      nameMessageID, descriptionMessageID: nameMessageID + 1, ...(mg.iconID ? { iconID: mg.iconID } : {}), hasTypes: true,
    };
  });

  const types = [];
  const marketStock = [];

  // ---------------------------------------------------------------- the datacore and the chips
  for (const container of [family.DATACORE, ...family.chips()]) {
    const source = rowOf(container.cloneFrom);
    const iconID = container.icon.iconID;
    const sizes = { capacity: container.capacity, ...(container.volume != null ? { volume: container.volume } : {}) };
    types.push({
      typeID: container.typeID,
      cloneFrom: container.cloneFrom,
      client: {
        ...named(typeMessage(container.typeID), container.name, container.description),
        iconID, published: container.published, marketGroupID: container.marketGroupID, basePrice: container.basePrice, ...sizes,
      },
      row: { ...source, typeID: container.typeID, name: container.name, published: container.published,
        marketGroupID: container.marketGroupID, iconID, basePrice: container.basePrice, ...sizes },
      dogma: dogmaWith(ctx.typeDogma(container.cloneFrom), container.typeID, container.name, {
        [CAPACITY_ATTRIBUTE_ID]: container.capacity,
        ...(container.volume != null ? { [VOLUME_ATTRIBUTE_ID]: container.volume } : {}),
      }),
      skills: {},
    });
    if (container.published) marketStock.push({ typeID: container.typeID, like: container.cloneFrom, basePrice: container.basePrice });
  }

  // ---------------------------------------------------------------- the extensions
  const extensionSource = rowOf(family.EXTENSION_CLONE_SOURCE);
  const extensionDogma = ctx.typeDogma(family.EXTENSION_CLONE_SOURCE);
  if (!extensionDogma) throw new Error(`type ${family.EXTENSION_CLONE_SOURCE} has no typeDogma record`);
  for (const variant of family.extensions()) {
    const iconID = variant.icon.iconID;
    types.push({
      typeID: variant.typeID,
      cloneFrom: variant.cloneFrom,
      client: {
        ...named(typeMessage(variant.typeID), variant.name, variant.description),
        iconID, published: true, marketGroupID: variant.marketGroupID, groupID: variant.groupID, basePrice: variant.basePrice,
        metaGroupID: variant.metaGroupID, metaLevel: variant.metaLevel, techLevel: variant.techLevel,
        variationParentTypeID: variant.variationParentTypeID || null,
      },
      row: { ...extensionSource, typeID: variant.typeID, name: variant.name, published: true, marketGroupID: variant.marketGroupID,
        iconID, basePrice: variant.basePrice, groupID: variant.groupID, groupName: family.BAY_EXTENSION_GROUP_NAME },
      dogma: dogmaWith(extensionDogma, variant.typeID, variant.name, variant.attributes, variant.removeEffects),
      skills: skillsOf(variant.skills),
    });
  }

  // ---------------------------------------------------------------- the blueprints
  const blueprints = [];
  const productOf = (typeID) => family.chipOf(typeID) || family.extensionOf(typeID);
  for (const blueprint of family.blueprints()) {
    const template = rowOf(blueprint.cloneFrom);
    if (Number(template.categoryID) !== BLUEPRINT_CATEGORY_ID) throw new Error(`type ${blueprint.cloneFrom} is not a blueprint`);
    const templateDefinition = ctx.blueprint(blueprint.cloneFrom);
    if (!templateDefinition) throw new Error(`blueprint ${blueprint.cloneFrom} has no definition`);
    const templateDogma = ctx.typeDogma(blueprint.cloneFrom);
    const product = productOf(blueprint.productTypeID);
    const productRow = rowOf(product.cloneFrom);
    const isChip = blueprint.kind === "chip";
    const basePrice = isChip ? blueprint.basePrice
      : Math.round((Number(template.basePrice) || 0) * blueprint.buildScale * (blueprint.techLevel === 2 ? 10 : 1));
    const iconID = blueprint.icon.iconID;
    const description = `This blueprint is used to manufacture the ${product.name}. ${product.description.split("\n")[0]}`;
    types.push({
      typeID: blueprint.typeID,
      cloneFrom: blueprint.cloneFrom,
      client: {
        ...named(MESSAGE.blueprint + (blueprint.typeID - FIRST_BLUEPRINT_MESSAGE_TYPE_ID) * 2, blueprint.name, description),
        iconID, published: true, marketGroupID: blueprint.marketGroupID, basePrice,
        techLevel: blueprint.techLevel, metaGroupID: blueprint.metaGroupID,
      },
      row: { ...template, typeID: blueprint.typeID, name: blueprint.name, published: true, marketGroupID: blueprint.marketGroupID, iconID, basePrice },
      dogma: templateDogma ? dogmaWith(templateDogma, blueprint.typeID, blueprint.name, {}) : null,
      skills: {},
    });
    if (blueprint.techLevel === 1 && blueprintsOnMarket) marketStock.push({ typeID: blueprint.typeID, like: blueprint.cloneFrom, basePrice });
    const activities = clone(templateDefinition.activities || {});
    delete activities.invention;
    activities.manufacturing = family.manufacturingActivity(blueprint);
    if (blueprint.invention) activities.invention = family.inventionActivity(blueprint.invention);
    blueprints.push({
      blueprintTypeID: blueprint.typeID,
      cloneFrom: blueprint.cloneFrom,
      definition: {
        ...clone(templateDefinition),
        blueprintTypeID: blueprint.typeID, blueprintName: blueprint.name,
        productTypeID: blueprint.productTypeID, productName: product.name,
        productGroupID: isChip ? productRow.groupID : family.BAY_EXTENSION_GROUP_ID,
        productGroupName: isChip ? productRow.groupName : family.BAY_EXTENSION_GROUP_NAME,
        productCategoryID: isChip ? productRow.categoryID : MODULE_CATEGORY_ID,
        published: true, activities,
      },
      client: { activities, maxProductionLimit: templateDefinition.maxProductionLimit },
    });
  }

  // Three kinds of data are in no market group, so the client offers no "Sell This Item" for them
  // although stations bid. They go where the game keeps Interstellar Navigation Logs.
  const typeEdits = UNLISTED_DATA_TYPE_IDS
    .filter((typeID) => { const row = ctx.itemType(typeID); return row && !(Number(row.marketGroupID) > 0); })
    .map((typeID) => ({
      typeID,
      client: { marketGroupID: DATA_MARKET_GROUP_ID },
      row: { marketGroupID: DATA_MARKET_GROUP_ID },
    }));

  return {
    attributes,
    marketGroups,
    types,
    typeEdits,
    blueprints,
    messages,
    icons: Object.values(family.ICONS).map((icon) => ({ ...icon })),
    marketStock,
    contributes: {
      "reverie-holds": {
        clientBays: [{
          flag: family.DATA_STORAGE_FLAG, invType: "ShipDataStorage", name: "Data Storage",
          icon: family.ICONS.storage.resource, openLabel: "Open Data Storage", everyShip: true,
        }],
      },
    },
    clientData: {
      flag: family.DATA_STORAGE_FLAG,
      attributeID: family.ATTR.dataStorageAdded,
      partners: { types: [], groups: [], bids: {} },
      market: {},
    },
  };
}

// What other mods name as data, and every kind of data with its base price.
function after(ctx) {
  const ids = (list) => (Array.isArray(list) ? list.map(Number).filter((n) => Number.isInteger(n) && n > 0) : []);
  const partners = { types: new Set(), groups: new Set(), bids: {} };
  const problems = [];
  const layerRow = (typeID) => {
    const own = ctx.layers.types.find((type) => Number(type.typeID) === Number(typeID));
    return (own && own.row) || ctx.itemType(typeID) || null;
  };
  for (const contribution of ctx.contributions()) {
    const data = contribution.data || {};
    for (const typeID of ids(data.types)) {
      if (layerRow(typeID)) partners.types.add(typeID);
      else problems.push(`${contribution.mod}: data type ${typeID} is not a known type`);
    }
    for (const groupID of ids(data.groups)) partners.groups.add(groupID);
    const bids = data.bids && typeof data.bids === "object" ? data.bids : {};
    for (const [typeID, price] of Array.isArray(bids) ? bids.map((bid) => [bid && bid.typeID, bid && bid.price]) : Object.entries(bids)) {
      if (layerRow(typeID) && Number(price) > 0) partners.bids[String(Number(typeID))] = Number(price);
      else problems.push(`${contribution.mod}: bid ${JSON.stringify([typeID, price])} names no known type or price`);
    }
  }
  const types = new Set([...rules.DATA_TYPE_IDS, ...partners.types]);
  const groups = new Set([...rules.DATA_GROUP_IDS, ...partners.groups]);
  const market = {};
  const consider = (row) => {
    if (!row || row.published === false || Number(row.categoryID) === BLUEPRINT_CATEGORY_ID) return;
    if (!types.has(Number(row.typeID)) && !groups.has(Number(row.groupID))) return;
    market[String(Number(row.typeID))] = Number(row.basePrice) || 0;
  };
  for (const row of ctx.itemTypes()) consider(row);
  for (const type of ctx.layers.types) consider(type.row);
  return {
    clientData: {
      partners: { types: [...partners.types].sort((a, b) => a - b), groups: [...partners.groups].sort((a, b) => a - b), bids: partners.bids },
      market,
      problems,
    },
  };
}

module.exports = { build, after, MESSAGE, MOD_ID };
