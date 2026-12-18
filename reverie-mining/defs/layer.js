"use strict";

// Reverie's Mining, type layer (reverie-core/client/compose.js): the thirty trace ores, their
// group in the Asteroid category, their market group under Raw Materials, what they refine into
// and their icons, for the client patch and the server alike. The numbers are in catalog.js and
// the text in text.js.
//
// The trace ores are Asteroid-category types, so the game's mining hold takes them beside the
// rock's own ore. They are refined as ore, or as ice for the four living materials, with Simple
// Ore Processing or Ice Processing, so a refinery's bonuses and the pilot's skills apply to them
// as they do to CCP's ores.

const catalog = require("./catalog");
const text = require("./text");

const TEMPLATE_TYPE_ID = 1230; // Veldspar
const TEMPLATE_GROUP_ID = 462; // Veldspar
const TEMPLATE_MARKET_GROUP_ID = 518; // Veldspar
const RAW_MATERIALS_MARKET_GROUP_ID = 1031;
const ASTEROID_CATEGORY_ID = 25;

const MESSAGE = Object.freeze({
  type: catalog.MESSAGE_BASE, // two per ore: name, description
  group: catalog.MESSAGE_BASE + 990,
  marketGroup: catalog.MESSAGE_BASE + 992, // name, description
});

// Veldspar's attributes that tie a type to Veldspar or to mining it in space: the skill to mine
// it, its meta level and the basic ore it belongs to.
const DROPPED_ATTRIBUTES = Object.freeze([182, 277, 2699, 2711]);
const REPROCESSING_SKILL_TYPE = 790;

function dogmaCopy(base, typeID, typeName, skillTypeID) {
  if (!base) return null;
  const attributes = { ...(base.attributes || {}) };
  for (const id of DROPPED_ATTRIBUTES) delete attributes[String(id)];
  attributes[String(REPROCESSING_SKILL_TYPE)] = skillTypeID;
  const effects = [...(base.effects || [])];
  return { typeID, typeName, attributeCount: Object.keys(attributes).length, effectCount: effects.length, attributes, effects };
}

function build(ctx) {
  const template = ctx.itemType(TEMPLATE_TYPE_ID);
  if (!template) throw new Error(`type ${TEMPLATE_TYPE_ID} is not in itemTypes`);
  const templateDogma = ctx.typeDogma(TEMPLATE_TYPE_ID);
  const messages = {};

  messages[String(MESSAGE.group)] = text.GROUP_NAME;
  const groups = [{
    groupID: catalog.GROUP_ID, cloneFrom: TEMPLATE_GROUP_ID, name: text.GROUP_NAME,
    nameMessageID: MESSAGE.group, categoryID: ASTEROID_CATEGORY_ID,
  }];

  messages[String(MESSAGE.marketGroup)] = text.MARKET_GROUP.name;
  messages[String(MESSAGE.marketGroup + 1)] = text.MARKET_GROUP.description;
  const marketGroups = [{
    marketGroupID: catalog.MARKET_GROUP_ID, cloneFrom: TEMPLATE_MARKET_GROUP_ID, parentGroupID: RAW_MATERIALS_MARKET_GROUP_ID,
    nameMessageID: MESSAGE.marketGroup, descriptionMessageID: MESSAGE.marketGroup + 1,
    iconID: catalog.ORES[0].iconID, hasTypes: true,
  }];

  const types = [];
  const materials = [];
  catalog.ORES.forEach((ore, index) => {
    const typeNameID = MESSAGE.type + index * 2;
    messages[String(typeNameID)] = ore.name;
    messages[String(typeNameID + 1)] = text.DESCRIPTIONS[ore.key](ore);
    const fields = {
      groupID: catalog.GROUP_ID, marketGroupID: catalog.MARKET_GROUP_ID, iconID: ore.iconID,
      volume: catalog.UNIT_VOLUME, portionSize: catalog.PORTION, basePrice: ore.basePrice, published: true,
    };
    types.push({
      typeID: ore.typeID,
      cloneFrom: TEMPLATE_TYPE_ID,
      client: { typeNameID, descriptionID: typeNameID + 1, ...fields },
      row: {
        ...template, typeID: ore.typeID, name: ore.name, ...fields,
        groupName: text.GROUP_NAME, categoryID: ASTEROID_CATEGORY_ID, raceID: null,
      },
      dogma: dogmaCopy(templateDogma, ore.typeID, ore.name, ore.skillTypeID),
      skills: null,
    });
    materials.push({
      typeID: ore.typeID,
      materials: ore.outputs.map((output) => ({ ...output })),
      recyclable: false,
      refinable: true,
      skillTypeID: ore.skillTypeID,
      family: ore.ice ? "ice" : "ore",
    });
  });

  return {
    groups,
    marketGroups,
    types,
    materials,
    messages,
    icons: catalog.ORES.map((ore) => ({ ...ore.icon })),
    // For client/scripts/mining.py: a rock a trace ore has taken over is drawn with the models of
    // the ore its icon was painted from, recoloured with the icon's colours, and a compound's
    // veins and crystals take its accent.
    clientData: {
      group: catalog.GROUP_ID,
      looks: Object.fromEntries(catalog.ORES.map((ore) => [String(ore.typeID), {
        key: ore.key, lookOf: ore.lookOf, ramp: ore.ramp, ...(ore.accent ? { accent: ore.accent } : {}),
        ...(ore.ice ? { ice: true } : {}), ...(ore.tune ? { tune: ore.tune } : {}),
      }])),
    },
  };
}

module.exports = { build, MESSAGE, DROPPED_ATTRIBUTES };
