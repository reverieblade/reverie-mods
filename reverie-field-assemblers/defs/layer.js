"use strict";

// Reverie's Field Assemblers and Deployables, type layer (reverie-core/client/compose.js): the
// field assemblers, the field processing modules, the Mobile Field Refinery and their blueprints,
// for the client patch and the server alike. The numbers are in catalog.js and the text in text.js.
//
//   groups        Field Assembler, Ice Centrifuge and Field Reprocessor (990052-990054), copies of
//                 Mining Survey Chipset
//   attributes    Build Time Multiplier (7920)
//   marketGroups  Field Assemblers and Field Processing, under Ship Equipment and under its
//                 blueprints (990120-990123)
//   types         eight field assemblers (994000-994007), Ice Centrifuge I (995000), Field
//                 Reprocessor I (995002), the Mobile Field Refinery (987000), the planetary
//                 deployables (987001-987003, offered only with Reverie's Mining), the Mobile
//                 Manufacturing Plant and the Mobile Shipyard (987004, 987005) and their blueprints
//   contributes   to Reverie's Holds and Bays: the Drone Field Assembler's drone bay, the
//                 centrifuge's fuel bay and the reprocessor's mineral hold
//   clientData    what client/scripts/assemblers.py and deployables.py need
//
// In Scarlet, the tree this mod was ported from, the server's own files define the assemblers and
// processing modules and its own client patch carries them, so the game's tables already hold
// 994000 and 995000. Each family is then left out here, and the refinery still comes through.
//
// Message IDs, all in 9_714_000-9_714_999:
//   9_714_000 + 2i   deployables (name, then description), 9_714_500 + i their blueprints
//   9_714_100 + 2i   field assemblers, 9_714_600 + i their blueprints
//   9_714_200 + 2i   processing modules, 9_714_650 + i their blueprints
//   9_714_900 + i    groups
//   9_714_910        the attribute's name, 9_714_911 its tooltip
//   9_714_920 + 2i   market groups (name, then description)

const fs = require("fs");
const path = require("path");

const catalog = require("./catalog");
const text = require("./text");

const MOD_ID = catalog.MOD_ID;
const DEPLOYABLES = catalog.DEPLOYABLES;
const MESSAGE = Object.freeze({
  type: 9_714_000, blueprint: 9_714_500,
  assembler: 9_714_100, assemblerBlueprint: 9_714_600,
  processing: 9_714_200, processingBlueprint: 9_714_650,
  group: 9_714_900, attributeName: 9_714_910, attributeTooltip: 9_714_911, marketGroup: 9_714_920,
});
const ATTR = catalog.ATTR;
const SALVAGER = 25861; // what the market's module stock is priced and placed like

const clone = (value) => JSON.parse(JSON.stringify(value));
const skillsOf = (pairs) => Object.fromEntries(pairs.map(([skillTypeID, level]) => [String(skillTypeID), level]));

// The mod's settings as the server reads them (server/lib/settings.js): defaults.json, then the
// launcher's Configure form. The layer is composed when the client is brought up to date, so a
// change to a number the client shows applies at the next game launch.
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
const numberIn = (value, low, high, fallback) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(high, Math.max(low, n)) : fallback;
};

// A server dogma record with the changes on top (null removes an attribute) and effects added.
function dogmaWith(base, typeID, typeName, changes = {}, addEffects = []) {
  if (!base) return null;
  const attributes = { ...(base.attributes || {}) };
  for (const [id, value] of Object.entries(changes)) {
    if (value === null) delete attributes[String(id)];
    else attributes[String(id)] = value;
  }
  const effects = (base.effects || []).map(Number);
  for (const id of addEffects.map(Number)) if (!effects.includes(id)) effects.push(id);
  return { typeID, typeName, attributeCount: Object.keys(attributes).length, effectCount: effects.length, attributes, effects };
}

const materialList = (pairs) => pairs.map(([typeID, quantity]) => ({ quantity, typeID }));

// Which of catalog.SCARLET_FILES this EveJS tree has. ctx.scarletFiles overrides it in tests.
function scarletFiles(ctx) {
  if (ctx && ctx.scarletFiles && typeof ctx.scarletFiles === "object") return ctx.scarletFiles;
  let srcRoot = null;
  try {
    srcRoot = require(path.join(__dirname, "..", "..", "reverie-core", "lib", "paths")).srcRoot;
  } catch (_) {
    return {};
  }
  const out = {};
  for (const [key, rel] of Object.entries(catalog.SCARLET_FILES)) out[key] = fs.existsSync(path.join(srcRoot, ...rel.split("/")));
  return out;
}

function build(ctx) {
  const rowOf = (typeID) => {
    const row = ctx.itemType(typeID);
    if (!row) throw new Error(`type ${typeID} is not in itemTypes`);
    return row;
  };
  const dogmaOf = (typeID) => {
    const record = ctx.typeDogma(typeID);
    if (!record) throw new Error(`type ${typeID} has no typeDogma record`);
    return record;
  };
  const prefs = settings();
  // Scarlet adds its own assemblers and processing modules from services/shipSystems at run time
  // and in its client patch, so its static tables do not show them. The tree's files do.
  const files = scarletFiles(ctx);
  const scarlet = {
    assemblers: files.assemblers || Boolean(ctx.itemType(catalog.ASSEMBLER.firstTypeID)),
    processing: files.processing || Boolean(ctx.itemType(catalog.processingByKey("centrifuge").typeID)),
  };
  const partner = (id) => {
    try { return Boolean(ctx.require(id, "reverie.json")); } catch (_) { return false; }
  };
  const withHolds = partner("reverie-holds");
  const withShipFuel = partner("reverie-ship-fuel");
  const onMarket = prefs.sellOnMarket !== false;

  const messages = {};
  const named = (id, name, description) => {
    messages[String(id)] = name;
    if (description) messages[String(id + 1)] = description;
    return { typeNameID: id, ...(description ? { descriptionID: id + 1 } : {}) };
  };
  const groups = [];
  const attributes = [];
  const marketGroups = [];
  const types = [];
  const blueprints = [];
  const marketStock = [];
  const moduleBays = [];

  const addGroup = (group, index) => {
    messages[String(MESSAGE.group + index)] = group.name;
    groups.push({ groupID: group.groupID, cloneFrom: group.templateGroupID, name: group.name, nameMessageID: MESSAGE.group + index, categoryID: group.categoryID });
  };
  const addMarketGroups = (keys) => {
    catalog.MARKET_GROUPS.forEach((mg, index) => {
      if (!keys.includes(mg.key)) return;
      const nameMessageID = MESSAGE.marketGroup + index * 2;
      messages[String(nameMessageID)] = mg.name;
      messages[String(nameMessageID + 1)] = mg.description;
      marketGroups.push({
        marketGroupID: mg.marketGroupID, cloneFrom: mg.templateMarketGroupID, parentGroupID: mg.parentGroupID,
        nameMessageID, descriptionMessageID: nameMessageID + 1, iconID: null, hasTypes: true,
      });
    });
  };

  // A blueprint for one of the mod's modules: a copy of `cloneFrom` that manufactures it from the
  // catalog's minerals, with copying and research as the source blueprint has them.
  const blueprintTemplate = (typeID) => {
    const row = rowOf(typeID);
    const definition = ctx.blueprint(typeID);
    if (!definition) throw new Error(`blueprint ${typeID} has no definition`);
    return { row, definition, dogma: ctx.typeDogma(typeID) };
  };
  const addModuleBlueprint = ({ typeID, name, nameID, cloneFrom, product, recipe, marketGroupID, iconID }) => {
    const template = blueprintTemplate(cloneFrom);
    const basePrice = recipe.basePrice;
    types.push({
      typeID,
      cloneFrom,
      client: { ...named(nameID, name), iconID, published: true, marketGroupID, basePrice, techLevel: 1, metaGroupID: 1 },
      row: { ...template.row, typeID, name, published: true, marketGroupID, iconID, basePrice },
      dogma: dogmaWith(template.dogma, typeID, name),
      skills: {},
    });
    const activities = clone(template.definition.activities || {});
    delete activities.invention;
    activities.manufacturing = {
      materials: materialList(recipe.materials),
      products: [{ quantity: 1, typeID: product.typeID }],
      skills: [{ level: 1, typeID: catalog.SKILL.industry }],
      time: recipe.time,
    };
    blueprints.push({
      blueprintTypeID: typeID,
      cloneFrom,
      definition: {
        ...clone(template.definition),
        blueprintTypeID: typeID, blueprintName: name,
        productTypeID: product.typeID, productName: product.name,
        productGroupID: product.groupID, productGroupName: product.groupName, productCategoryID: catalog.CATEGORY.module,
        published: true, activities,
      },
      client: { activities, maxProductionLimit: template.definition.maxProductionLimit },
    });
    if (onMarket) marketStock.push({ typeID, like: cloneFrom, basePrice });
  };

  const moduleSource = (typeID) => ({ row: rowOf(typeID), dogma: dogmaOf(typeID) });
  const ladder = { metaGroupID: 1, metaLevel: 0, techLevel: 1, variationParentTypeID: null };

  // ---------------------------------------------------------------- the field assemblers
  const kindsOut = [];
  if (!scarlet.assemblers) {
    const group = catalog.GROUPS.assembler;
    addGroup(group, 0);
    const def = catalog.ATTRIBUTES[0];
    const template = ctx.attributeType(def.templateID);
    if (!template) throw new Error(`attribute ${def.attributeID} has no template attribute ${def.templateID}`);
    messages[String(MESSAGE.attributeName)] = def.displayText;
    messages[String(MESSAGE.attributeTooltip)] = def.tooltip;
    attributes.push({
      attributeID: def.attributeID, cloneFrom: def.templateID, nameMessageID: MESSAGE.attributeName, tooltipMessageID: MESSAGE.attributeTooltip,
      server: {
        attributeID: def.attributeID, attributeName: def.name, name: def.name, description: def.tooltip,
        iconID: template.iconID == null ? null : template.iconID, defaultValue: 0, published: true,
        displayName: def.displayText, unitID: def.unitID, stackable: true, highIsGood: def.highIsGood,
        categoryID: template.categoryID || 0, dataType: 4, displayWhenZero: false,
        maxAttributeID: null, minAttributeID: null, chargeRechargeTimeID: null,
      },
    });
    addMarketGroups(["assemblers", "assemblerBlueprints"]);

    const source = moduleSource(catalog.ASSEMBLER.cloneFrom);
    const multiplier = numberIn(prefs.buildTimeMultiplier, 0.1, 100, catalog.ASSEMBLER.buildTimeMultiplier);
    const reactionMultiplier = numberIn(prefs.reactionTimeMultiplier, 0.1, 100, catalog.ASSEMBLER.buildTimeMultiplier);
    const iconID = catalog.ASSEMBLER.iconID;
    const marketGroupID = catalog.marketGroupID("assemblers");
    for (const kind of catalog.kinds()) {
      const builds = withShipFuel && kind.buildsWithShipFuel ? kind.buildsWithShipFuel : kind.builds;
      const droneBay = Boolean(kind.droneBay) && withHolds;
      const description = text.assembler({ ...kind, builds }, { droneBay });
      const chargeGroups = {};
      catalog.CHARGE_GROUP_ATTRIBUTES.forEach((attributeID, index) => {
        chargeGroups[attributeID] = kind.blueprintGroups[index] == null ? null : kind.blueprintGroups[index];
      });
      const fitting = kind.fitting;
      types.push({
        typeID: kind.typeID,
        cloneFrom: catalog.ASSEMBLER.cloneFrom,
        client: {
          ...named(MESSAGE.assembler + kind.index * 2, kind.name, description),
          iconID, published: true, marketGroupID, groupID: group.groupID, basePrice: catalog.ASSEMBLER.basePrice,
          capacity: catalog.ASSEMBLER.capacity, ...ladder,
        },
        row: {
          ...source.row, typeID: kind.typeID, name: kind.name, published: true, marketGroupID, iconID,
          basePrice: catalog.ASSEMBLER.basePrice, groupID: group.groupID, groupName: group.name, capacity: catalog.ASSEMBLER.capacity,
        },
        dogma: dogmaWith(source.dogma, kind.typeID, kind.name, {
          [ATTR.capacitorNeed]: fitting.capacitorNeed,
          [ATTR.duration]: fitting.durationMs,
          [ATTR.power]: fitting.power,
          [ATTR.cpu]: fitting.cpu,
          [ATTR.capacity]: catalog.ASSEMBLER.capacity,
          [ATTR.surveyScanRange]: null,
          // The analyzer it is copied from fires once, and an assembler cycles until it is stopped.
          [ATTR.disallowRepeatingActivation]: null,
          [ATTR.requiredSkill1]: kind.skill,
          [ATTR.requiredSkill1Level]: 1,
          [ATTR.techLevel]: 1,
          [ATTR.metaLevel]: 0,
          [ATTR.metaGroupID]: 1,
          [ATTR.buildTimeMultiplier]: kind.activity === "reaction" ? reactionMultiplier : multiplier,
          ...chargeGroups,
        }),
        skills: skillsOf([[kind.skill, 1]]),
      });
      addModuleBlueprint({
        typeID: kind.blueprintTypeID, name: `${kind.name} Blueprint`, nameID: MESSAGE.assemblerBlueprint + kind.index,
        cloneFrom: catalog.ASSEMBLER.blueprintCloneFrom, recipe: catalog.ASSEMBLER.blueprint,
        product: { typeID: kind.typeID, name: kind.name, groupID: group.groupID, groupName: group.name },
        marketGroupID: catalog.marketGroupID("assemblerBlueprints"), iconID,
      });
      if (onMarket) marketStock.push({ typeID: kind.typeID, like: SALVAGER, basePrice: catalog.ASSEMBLER.basePrice });
      if (kind.droneBay) moduleBays.push({ typeID: kind.typeID, bay: "drone", m3: kind.droneBay.m3, mbit: kind.droneBay.mbit });
      kindsOut.push({
        key: kind.key, name: kind.name, typeID: kind.typeID, blueprintTypeID: kind.blueprintTypeID, activity: kind.activity,
        blueprintGroups: [...kind.blueprintGroups], productGroups: [...kind.productGroups],
      });
    }
  }

  // ---------------------------------------------------------------- the field processing modules
  const processingOut = [];
  if (!scarlet.processing) {
    addGroup(catalog.GROUPS.centrifuge, 1);
    addGroup(catalog.GROUPS.reprocessor, 2);
    addMarketGroups(["processing", "processingBlueprints"]);
    const marketGroupID = catalog.marketGroupID("processing");
    const yieldShare = numberIn(prefs.centrifugeYieldPercent, 1, 100, catalog.processingByKey("centrifuge").yieldShare * 100) / 100;
    const reprocessor = catalog.processingByKey("reprocessor");
    const efficiency = numberIn(prefs.reprocessorEfficiencyPercent, 1, 100, reprocessor.efficiency * 100) / 100;
    const perCycle = numberIn(prefs.reprocessorM3PerCycle, 1, 100_000, reprocessor.volumePerCycleM3);
    catalog.PROCESSING.forEach((row, index) => {
      const source = moduleSource(row.cloneFrom);
      const paragraphs = [row.key === "centrifuge" ? text.centrifuge(row, yieldShare) : text.reprocessor(row, efficiency, perCycle, { withShipFuel })];
      if (withHolds) paragraphs.push(text.processingBay(row));
      const description = paragraphs.join("\n\n");
      const [skill1, skill2] = row.skills;
      types.push({
        typeID: row.typeID,
        cloneFrom: row.cloneFrom,
        client: {
          ...named(MESSAGE.processing + index * 2, row.name, description),
          iconID: row.iconID, published: true, marketGroupID, groupID: row.group.groupID, basePrice: row.basePrice, ...ladder,
        },
        row: {
          ...source.row, typeID: row.typeID, name: row.name, published: true, marketGroupID, iconID: row.iconID,
          basePrice: row.basePrice, groupID: row.group.groupID, groupName: row.group.name,
        },
        dogma: dogmaWith(source.dogma, row.typeID, row.name, {
          [ATTR.capacitorNeed]: row.capacitorNeed,
          [ATTR.duration]: row.durationMs,
          [ATTR.power]: row.power,
          [ATTR.cpu]: row.cpu,
          [ATTR.surveyScanRange]: null,
          [ATTR.disallowRepeatingActivation]: null,
          // The centrifuge requires Ice Harvesting first, so the skill's, the barges' and the
          // upgrades' cycle bonuses reach it as they reach an ice harvester.
          [ATTR.requiredSkill1]: skill1[0],
          [ATTR.requiredSkill1Level]: skill1[1],
          [ATTR.requiredSkill2]: skill2 ? skill2[0] : null,
          [ATTR.requiredSkill2Level]: skill2 ? skill2[1] : null,
          [ATTR.techLevel]: 1,
          [ATTR.metaLevel]: 0,
          [ATTR.metaGroupID]: 1,
        }),
        skills: skillsOf(row.skills),
      });
      addModuleBlueprint({
        typeID: row.blueprintTypeID, name: `${row.name} Blueprint`, nameID: MESSAGE.processingBlueprint + index,
        cloneFrom: catalog.ASSEMBLER.blueprintCloneFrom, recipe: row.blueprint,
        product: { typeID: row.typeID, name: row.name, groupID: row.group.groupID, groupName: row.group.name },
        marketGroupID: catalog.marketGroupID("processingBlueprints"), iconID: row.iconID,
      });
      if (onMarket) marketStock.push({ typeID: row.typeID, like: SALVAGER, basePrice: row.basePrice });
      moduleBays.push({ typeID: row.typeID, bay: row.bay.kind, m3: row.bay.m3 });
      processingOut.push({ key: row.key, name: row.name, typeID: row.typeID });
    });
  }

  // ---------------------------------------------------------------- the deployables
  // The planetary deployables work only alongside Reverie's Mining. Without it their types stay in
  // the layer, so one already in the game is never an unknown item, but they are unpublished and
  // nobody sells them.
  const withMining = partner("reverie-mining");
  const deployables = [];
  DEPLOYABLES.forEach((item, index) => {
    const source = rowOf(item.cloneFrom);
    const blueprintSource = rowOf(item.blueprintCloneFrom);
    const definition = ctx.blueprint(item.blueprintCloneFrom);
    if (!definition) throw new Error(`blueprint ${item.blueprintCloneFrom} has no definition`);
    const planetary = item.key === "planetary";
    const industry = item.key === "industry";
    const offered = !planetary || withMining;
    const description = planetary ? text.planetary(item, { withShipFuel })
      : industry ? text.industry(item, { withShipFuel })
        : text.refinery(withShipFuel);
    // A planetary or manufacturing deployable wears a starbase array's model, shrunk by the login
    // script to its own radius, and its own radius is what the game knows it by.
    const shape = item.radius ? { radius: item.radius } : {};
    const market = offered ? {} : { marketGroupID: null };
    // The structure costs as many times a Mobile Depot as its blueprint costs times the depot's
    // blueprint (catalog.MOBILE_DEPOT_PRICE), and stations sell it wherever they sell its blueprint.
    const itemPrice = Math.round(catalog.MOBILE_DEPOT_PRICE * item.priceFactor);

    const nameID = MESSAGE.type + index * 2;
    types.push({
      typeID: item.typeID,
      cloneFrom: item.cloneFrom,
      client: {
        ...named(nameID, item.name, description),
        graphicID: item.graphicID, volume: item.volume, capacity: item.capacity, basePrice: itemPrice, published: offered, ...shape, ...market,
      },
      row: {
        ...source, typeID: item.typeID, name: item.name, graphicID: item.graphicID,
        volume: item.volume, capacity: item.capacity, basePrice: itemPrice, published: offered, ...shape, ...market,
      },
      dogma: dogmaWith(ctx.typeDogma(item.cloneFrom), item.typeID, item.name, { [ATTR.capacity]: item.capacity }),
      skills: null,
    });

    const blueprintName = `${item.name} Blueprint`;
    const basePrice = Math.round((Number(blueprintSource.basePrice) || 0) * item.priceFactor);
    types.push({
      typeID: item.blueprintTypeID,
      cloneFrom: item.blueprintCloneFrom,
      client: { ...named(MESSAGE.blueprint + index, blueprintName), graphicID: item.graphicID, basePrice, published: offered, ...market },
      row: { ...blueprintSource, typeID: item.blueprintTypeID, name: blueprintName, graphicID: item.graphicID, basePrice, published: offered, ...market },
      dogma: dogmaWith(ctx.typeDogma(item.blueprintCloneFrom), item.blueprintTypeID, blueprintName),
      skills: null,
    });

    const activities = clone(definition.activities || {});
    const manufacturing = activities.manufacturing;
    if (!manufacturing || !Array.isArray(manufacturing.products)) {
      throw new Error(`blueprint ${item.blueprintCloneFrom} does not manufacture anything`);
    }
    manufacturing.products = manufacturing.products.map((product) => (
      Number(product.typeID) === item.cloneFrom ? { ...product, typeID: item.typeID } : product
    ));
    if (Array.isArray(manufacturing.materials)) {
      manufacturing.materials = manufacturing.materials.map((material) => ({
        ...material, quantity: Math.max(1, Math.round(Number(material.quantity) * item.materialFactor)),
      }));
    }
    blueprints.push({
      blueprintTypeID: item.blueprintTypeID,
      cloneFrom: item.blueprintCloneFrom,
      definition: {
        ...clone(definition),
        blueprintTypeID: item.blueprintTypeID, blueprintName,
        productTypeID: item.typeID, productName: item.name,
        published: true, activities,
      },
      client: { activities, maxProductionLimit: definition.maxProductionLimit },
    });
    if (offered) {
      marketStock.push({ typeID: item.typeID, like: item.blueprintCloneFrom, basePrice: itemPrice });
      marketStock.push({ typeID: item.blueprintTypeID, like: item.blueprintCloneFrom, basePrice });
    }

    deployables.push({
      key: item.key, typeID: item.typeID, blueprintTypeID: item.blueprintTypeID, name: item.name,
      capacity: item.capacity, groupID: Number(source.groupID),
      ...(planetary ? {
        facility: item.facility, menuLabel: item.menuLabel, active: offered,
        modelScale: item.radius && item.modelRadius ? item.radius / item.modelRadius : 1,
      } : {}),
      ...(industry ? {
        role: item.role, menuLabel: item.menuLabel, active: true, radius: item.radius,
        modelScale: item.radius && item.modelRadius ? item.radius / item.modelRadius : 1,
      } : {}),
    });
  });

  // The client decides what can be launched, opened and scooped from its space-components data,
  // which is keyed by typeID and has no row for our types. The login script lends each one the
  // components of the type it was cloned from.
  const spaceComponents = {};
  DEPLOYABLES.forEach((item) => { spaceComponents[String(item.typeID)] = item.cloneFrom; });

  return {
    groups, attributes, marketGroups, types, blueprints, messages, marketStock,
    contributes: moduleBays.length ? { "reverie-holds": { moduleBays } } : {},
    clientData: {
      deployables, spaceComponents,
      // The field assemblers, for client/scripts/assemblers.py. Empty in Scarlet, whose own
      // evejs_assembler.py drives its assemblers, so the script then stays out of the way.
      assemblers: { kinds: kindsOut, loadedFlag: catalog.LOADED_FLAG, processing: processingOut, scarlet },
    },
  };
}

module.exports = { build, DEPLOYABLES, MESSAGE, MOD_ID };
