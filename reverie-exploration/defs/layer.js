"use strict";

// Reverie's Exploration's type layer (reverie-core/client/compose.js): the survey probes, the
// survey data, the Expedition Survey Probe Launcher and their blueprints, for the client patch
// and the server alike, built from server/lib/family.js.
//
//   marketGroups  Survey Data under Trade Goods (990126)
//   types         6 probes, 6 kinds of data, the launcher and 7 blueprints
//   blueprints    their recipes
//   icons         a 64 px icon each for the probes and the data
//   messages      names and descriptions in 9_742_000-9_742_999
//   marketStock   the blueprints, each sold wherever the blueprint it was copied from is sold,
//                 and the launcher with four of the probes at every school station
//   contributes   the six kinds of data to Reverie's Data, with the price NPC stations bid
//   clientData    what the login script needs: which types are our probes
//
// Message IDs (two per item, the description one after the name):
//   9_742_010          the market group
//   9_742_100 + 2i     probes         9_742_200 + 2i   data
//   9_742_300 + 2i     launchers      9_742_400 + 2i   probe blueprints
//   9_742_500 + 2i     launcher blueprints

const fs = require("fs");
const path = require("path");

const family = require(path.join(__dirname, "..", "server", "lib", "family"));

const MOD_ID = "reverie-exploration";
const MESSAGE = Object.freeze({ marketGroup: 9_742_010, probe: 9_742_100, data: 9_742_200, launcher: 9_742_300, blueprint: 9_742_400, launcherBlueprint: 9_742_500 });
const BLUEPRINT_CATEGORY_ID = 9;

const clone = (value) => JSON.parse(JSON.stringify(value));

// A server dogma record with the variant's attributes on top.
function dogmaWith(base, typeID, typeName, changes) {
  const attributes = { ...((base && base.attributes) || {}) };
  for (const [id, value] of Object.entries(changes || {})) {
    if (value === null) delete attributes[id];
    else attributes[id] = value;
  }
  const effects = ((base && base.effects) || []).map(Number);
  return { typeID, typeName, attributeCount: Object.keys(attributes).length, effectCount: effects.length, attributes, effects };
}

const skillsOf = (pairs) => Object.fromEntries(pairs.map(([skillTypeID, level]) => [String(skillTypeID), level]));

function readJson(file) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8").replace(/^﻿/, ""));
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (_) {
    return {};
  }
}

// The player's saved settings (the launcher's Configure form) over the mod's defaults. The layer
// is composed when the client is brought up to date, so a change applies at the next game launch.
function settings() {
  const defaults = readJson(path.join(__dirname, "..", "server", "defaults.json"));
  const preferences = readJson(path.join(__dirname, "..", "preferences.json"));
  return { ...defaults, ...preferences };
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
    messages[String(id + 1)] = description;
    return { typeNameID: id, descriptionID: id + 1 };
  };
  const saved = settings();

  const group = family.MARKET_GROUPS.data;
  messages[String(MESSAGE.marketGroup)] = group.name;
  messages[String(MESSAGE.marketGroup + 1)] = group.description;
  const marketGroups = [{
    marketGroupID: group.marketGroupID, cloneFrom: group.templateMarketGroupID, parentGroupID: group.parentGroupID,
    nameMessageID: MESSAGE.marketGroup, descriptionMessageID: MESSAGE.marketGroup + 1, hasTypes: true,
  }];

  const types = [];
  const marketStock = [];

  // ---------------------------------------------------------------- probes
  const probeSource = rowOf(family.PROBE_CLONE_SOURCE);
  const probeDogma = ctx.typeDogma(family.PROBE_CLONE_SOURCE);
  if (!probeDogma) throw new Error(`type ${family.PROBE_CLONE_SOURCE} has no typeDogma record`);
  family.probes().forEach((probe, index) => {
    const iconID = probe.icon.iconID;
    types.push({
      typeID: probe.typeID,
      cloneFrom: probe.cloneFrom,
      client: {
        ...named(MESSAGE.probe + index * 2, probe.name, probe.description),
        iconID, published: true, marketGroupID: probe.marketGroupID, basePrice: probe.basePrice,
        metaGroupID: 1, metaLevel: 0, techLevel: 1, variationParentTypeID: null,
      },
      row: { ...probeSource, typeID: probe.typeID, name: probe.name, published: true, marketGroupID: probe.marketGroupID, iconID, basePrice: probe.basePrice },
      dogma: dogmaWith(probeDogma, probe.typeID, probe.name, probe.attributes),
      skills: skillsOf(probe.skills),
    });
  });

  // ---------------------------------------------------------------- data
  const dataSource = rowOf(family.DATA_CLONE_SOURCE);
  const bids = {};
  family.dataTypes().forEach((data, index) => {
    const iconID = data.icon.iconID;
    const savedBid = Number(saved[`bid${data.key[0].toUpperCase()}${data.key.slice(1)}`]);
    const bid = savedBid > 0 ? savedBid : data.bid;
    bids[String(data.typeID)] = bid;
    const dogma = ctx.typeDogma(family.DATA_CLONE_SOURCE);
    types.push({
      typeID: data.typeID,
      cloneFrom: data.cloneFrom,
      client: {
        ...named(MESSAGE.data + index * 2, data.name, data.description),
        iconID, published: true, marketGroupID: data.marketGroupID, basePrice: bid,
      },
      row: { ...dataSource, typeID: data.typeID, name: data.name, published: true, marketGroupID: data.marketGroupID, iconID, basePrice: bid },
      dogma: dogma ? dogmaWith(dogma, data.typeID, data.name, {}) : null,
      skills: {},
    });
  });

  // ---------------------------------------------------------------- launcher
  const launcherSource = rowOf(family.LAUNCHER_CLONE_SOURCE);
  const launcherDogma = ctx.typeDogma(family.LAUNCHER_CLONE_SOURCE);
  if (!launcherDogma) throw new Error(`type ${family.LAUNCHER_CLONE_SOURCE} has no typeDogma record`);
  family.launchers().forEach((launcher, index) => {
    types.push({
      typeID: launcher.typeID,
      cloneFrom: launcher.cloneFrom,
      client: {
        ...named(MESSAGE.launcher + index * 2, launcher.name, launcher.description),
        published: true, marketGroupID: launcher.marketGroupID, basePrice: launcher.basePrice,
        metaGroupID: 1, metaLevel: 0, techLevel: 1, variationParentTypeID: null,
      },
      row: { ...launcherSource, typeID: launcher.typeID, name: launcher.name, published: true, marketGroupID: launcher.marketGroupID,
        basePrice: launcher.basePrice, metaGroupID: 1 },
      dogma: dogmaWith(launcherDogma, launcher.typeID, launcher.name, launcher.attributes),
      skills: skillsOf(launcher.skills),
    });
  });

  // ---------------------------------------------------------------- school stock
  // A new pilot's first work: the launcher and the probes that need no site to be found first
  // are sold at every school station (the core's "schools" set), priced from what the market
  // asks for the game's own survey probe and survey probe launcher.
  if (saved.equipmentAtSchools !== false) {
    for (const probe of family.probes()) {
      if (family.SCHOOL_PROBES.includes(probe.key)) marketStock.push({ typeID: probe.typeID, like: probe.cloneFrom, basePrice: probe.basePrice, at: "schools" });
    }
    for (const launcher of family.launchers()) marketStock.push({ typeID: launcher.typeID, like: launcher.cloneFrom, basePrice: launcher.basePrice, at: "schools" });
  }

  // ---------------------------------------------------------------- blueprints
  const blueprints = [];
  const blueprintsOnMarket = saved.blueprintsOnMarket !== false;
  let probeBlueprints = 0;
  let launcherBlueprints = 0;
  for (const blueprint of family.blueprints()) {
    const template = rowOf(blueprint.cloneFrom);
    if (Number(template.categoryID) !== BLUEPRINT_CATEGORY_ID) throw new Error(`type ${blueprint.cloneFrom} is not a blueprint`);
    const templateDefinition = ctx.blueprint(blueprint.cloneFrom);
    if (!templateDefinition) throw new Error(`blueprint ${blueprint.cloneFrom} has no definition`);
    const templateDogma = ctx.typeDogma(blueprint.cloneFrom);
    const productRow = rowOf(blueprint.productCloneFrom);
    const messageID = blueprint.kind === "probe" ? MESSAGE.blueprint + (probeBlueprints++) * 2 : MESSAGE.launcherBlueprint + (launcherBlueprints++) * 2;
    const iconID = blueprint.icon ? blueprint.icon.iconID : template.iconID;
    types.push({
      typeID: blueprint.typeID,
      cloneFrom: blueprint.cloneFrom,
      client: {
        ...named(messageID, blueprint.name, blueprint.description),
        iconID, published: true, marketGroupID: blueprint.marketGroupID, basePrice: blueprint.basePrice, techLevel: 1, metaGroupID: 1,
      },
      row: { ...template, typeID: blueprint.typeID, name: blueprint.name, published: true, marketGroupID: blueprint.marketGroupID, iconID, basePrice: blueprint.basePrice },
      dogma: templateDogma ? dogmaWith(templateDogma, blueprint.typeID, blueprint.name, {}) : null,
      skills: {},
    });
    if (blueprintsOnMarket) marketStock.push({ typeID: blueprint.typeID, like: blueprint.cloneFrom, basePrice: blueprint.basePrice });
    const activities = clone(templateDefinition.activities || {});
    delete activities.invention;
    if (blueprint.manufacturing) {
      activities.manufacturing = family.manufacturingActivity(blueprint);
    } else {
      activities.manufacturing = { ...clone(activities.manufacturing || {}), products: [{ quantity: 1, typeID: blueprint.productTypeID }] };
    }
    blueprints.push({
      blueprintTypeID: blueprint.typeID,
      cloneFrom: blueprint.cloneFrom,
      definition: {
        ...clone(templateDefinition),
        blueprintTypeID: blueprint.typeID, blueprintName: blueprint.name,
        productTypeID: blueprint.productTypeID, productName: blueprint.productName,
        productGroupID: productRow.groupID, productGroupName: productRow.groupName, productCategoryID: productRow.categoryID,
        published: true, activities,
      },
      client: { activities, maxProductionLimit: templateDefinition.maxProductionLimit },
    });
  }

  const probeIDs = family.probes().map((probe) => probe.typeID);
  return {
    marketGroups,
    types,
    blueprints,
    messages,
    icons: family.icons().map((entry) => ({ ...entry })),
    marketStock,
    // Reverie Core writes the buy orders (core 0.6.2): one station in every solar system that
    // has an NPC station bids for each kind of survey data, and the market gives an NPC buy order
    // the range of its region, so the data sells from any station in a region that has one.
    marketBids: Object.entries(bids).map(([typeID, price]) => ({ typeID: Number(typeID), price, at: "systems" })),
    contributes: {
      "reverie-data": { types: family.dataTypes().map((data) => data.typeID) },
    },
    clientData: {
      probeTypes: [Math.min(...probeIDs), Math.max(...probeIDs)],
      dataTypes: family.dataTypes().map((data) => data.typeID),
      launcherTypes: family.launchers().map((launcher) => launcher.typeID),
      greenIcons: saved.greenIcons !== false,
    },
  };
}

module.exports = { build, MESSAGE, MOD_ID };
