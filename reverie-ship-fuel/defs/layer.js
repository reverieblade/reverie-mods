"use strict";

// Reverie's Ship Fuel, type layer (reverie-core/client/compose.js): the new fuels, the polymers
// they are cracked from, the blueprints and reaction formulas, the Fuel Scoop, a fuel bay on every
// ship, the ice mining lasers' fitting limit and the mod's ten icons, for the client patch and the
// server alike.
// The numbers are in catalog.js and the text in text.js.

const catalog = require("./catalog");
const text = require("./text");

const clone = (value) => JSON.parse(JSON.stringify(value));

const ICE_PRODUCTS_MARKET_GROUP = 1033;
const FEEDSTOCK_CLONE = 25237; // Pure Standard Blue Pill Booster, Biochemical Material (712)
const MESSAGE = Object.freeze({ type: 9_715_000, blueprint: 9_715_500, iceLaser: 9_715_990 });

const ATTR = Object.freeze({
  capacitorNeed: 6, power: 30, cpu: 50, maxRange: 54, duration: 73, miningAmount: 77,
  requiredSkill1: 182, requiredSkill1Level: 277, techLevel: 422, metaLevel: 633,
  canFitShipGroup01: 1298, canFitShipType1: 1302, capacitorCapacity: 482, capacitorRechargeMs: 55,
});
const SKILL_MINING = 3386;
const SHIP_CATEGORY_ID = 6;

function dogmaCopy(base, typeID, typeName, set = {}, remove = []) {
  if (!base) return null;
  const attributes = { ...(base.attributes || {}) };
  for (const id of remove) delete attributes[String(id)];
  for (const [id, value] of Object.entries(set)) attributes[String(id)] = value;
  const effects = [...(base.effects || [])];
  return { typeID, typeName, attributeCount: Object.keys(attributes).length, effectCount: effects.length, attributes, effects };
}

function build(ctx) {
  const rowOf = (typeID) => {
    const row = ctx.itemType(typeID);
    if (!row) throw new Error(`type ${typeID} is not in itemTypes`);
    return row;
  };
  const messages = {};
  const types = [];
  const typeEdits = [];
  const blueprints = [];
  const materials = [];
  const marketStock = [];
  let typeIndex = 0;
  const named = (name, description) => {
    const nameID = MESSAGE.type + typeIndex * 2;
    typeIndex += 1;
    messages[String(nameID)] = name;
    if (description) messages[String(nameID + 1)] = description;
    return description ? { typeNameID: nameID, descriptionID: nameID + 1 } : { typeNameID: nameID };
  };

  // ------------------------------------------------------------------ the fuels
  const isotopeRow = rowOf(catalog.ISOTOPES[0].typeID);
  for (const fuel of catalog.NEW_FUELS) {
    const grade = catalog.gradeOf(fuel.grade);
    const description = fuel.isotope ? text.pressurized(fuel.isotope.element, grade) : text.DESCRIPTIONS[fuel.key](grade);
    const fields = { volume: grade.volume, basePrice: fuel.basePrice, iconID: fuel.iconID, marketGroupID: ICE_PRODUCTS_MARKET_GROUP, portionSize: 1, published: true };
    types.push({
      typeID: fuel.typeID,
      cloneFrom: isotopeRow.typeID,
      client: { ...named(fuel.name, description), ...fields },
      row: { ...isotopeRow, typeID: fuel.typeID, name: fuel.name, ...fields, raceID: fuel.isotope ? fuel.isotope.raceID : null },
      dogma: dogmaCopy(ctx.typeDogma(isotopeRow.typeID), fuel.typeID, fuel.name),
      skills: null,
    });
  }

  // ------------------------------------------------------------------ the unrefined polymers ("feedstocks")
  const feedstockRow = rowOf(FEEDSTOCK_CLONE);
  for (const feedstock of catalog.FEEDSTOCKS) {
    const fields = { volume: feedstock.volume, basePrice: feedstock.basePrice, iconID: feedstock.iconID, marketGroupID: ICE_PRODUCTS_MARKET_GROUP, portionSize: catalog.FEEDSTOCK_PORTION, published: true };
    types.push({
      typeID: feedstock.typeID,
      cloneFrom: FEEDSTOCK_CLONE,
      client: { ...named(feedstock.name, text.DESCRIPTIONS[feedstock.key]()), ...fields },
      row: { ...feedstockRow, typeID: feedstock.typeID, name: feedstock.name, ...fields },
      dogma: dogmaCopy(ctx.typeDogma(FEEDSTOCK_CLONE), feedstock.typeID, feedstock.name),
      skills: null,
    });
    materials.push({
      typeID: feedstock.typeID,
      materials: feedstock.cracksInto.map(([materialTypeID, quantity]) => ({ materialTypeID, quantity })),
      recyclable: true,
      family: "fuel",
    });
  }

  // ------------------------------------------------------------------ the scoop
  const scoop = catalog.SCOOP;
  const laserRow = rowOf(scoop.cloneFrom);
  const scoopFields = { basePrice: scoop.basePrice, published: true };
  types.push({
    typeID: scoop.typeID,
    cloneFrom: scoop.cloneFrom,
    client: { ...named(scoop.name, text.scoopDescription(scoop.isotopeShare)), ...scoopFields },
    row: { ...laserRow, typeID: scoop.typeID, name: scoop.name, ...scoopFields },
    dogma: dogmaCopy(ctx.typeDogma(scoop.cloneFrom), scoop.typeID, scoop.name, {
      [ATTR.capacitorNeed]: scoop.capacitorNeed, [ATTR.duration]: scoop.durationMs, [ATTR.power]: scoop.power,
      [ATTR.cpu]: scoop.cpu, [ATTR.maxRange]: scoop.rangeM, [ATTR.miningAmount]: scoop.miningAmountM3,
      [ATTR.requiredSkill1]: SKILL_MINING, [ATTR.requiredSkill1Level]: 1, [ATTR.techLevel]: 1, [ATTR.metaLevel]: 0,
    }, catalog.ICE_LASER_LIMITS),
    skills: { [SKILL_MINING]: 1 },
  });

  // ------------------------------------------------------------------ blueprints and formulas
  const blueprintNamed = (index, name) => {
    const id = MESSAGE.blueprint + index;
    messages[String(id)] = name;
    return id;
  };
  const productRow = (typeID) => {
    const own = types.find((type) => type.typeID === typeID);
    return own ? own.row : rowOf(typeID);
  };
  const recipes = [
    ...catalog.blueprints(),
    {
      typeID: scoop.blueprintTypeID, kind: "manufacturing", name: `${scoop.name} Blueprint`, cloneFrom: scoop.blueprintCloneFrom,
      productTypeID: scoop.typeID, quantity: 1, time: scoop.blueprint.time, skills: scoop.blueprint.skills,
      basePrice: scoop.basePrice * 10, materials: scoop.blueprint.materials,
    },
  ];
  recipes.forEach((recipe, index) => {
    const sourceRow = rowOf(recipe.cloneFrom);
    const definition = ctx.blueprint(recipe.cloneFrom);
    if (!definition) throw new Error(`blueprint ${recipe.cloneFrom} has no definition`);
    const product = productRow(recipe.productTypeID);
    const nameID = blueprintNamed(index, recipe.name);
    const iconID = recipe.kind === "reaction" ? Number(sourceRow.iconID) || null : Number(product.iconID) || Number(sourceRow.iconID) || null;
    const fields = { basePrice: recipe.basePrice, published: true, ...(iconID ? { iconID } : {}) };
    types.push({
      typeID: recipe.typeID,
      cloneFrom: recipe.cloneFrom,
      client: { typeNameID: nameID, ...fields },
      row: { ...sourceRow, typeID: recipe.typeID, name: recipe.name, raceID: null, ...fields },
      dogma: dogmaCopy(ctx.typeDogma(recipe.cloneFrom), recipe.typeID, recipe.name),
      skills: null,
    });
    const activity = {
      materials: recipe.materials.map(([typeID, quantity]) => ({ quantity, typeID })),
      products: [{ quantity: recipe.quantity, typeID: recipe.productTypeID }],
      skills: clone(recipe.skills),
      time: recipe.time,
    };
    const activities = recipe.kind === "reaction"
      ? { reaction: activity }
      : { copying: { time: Math.round(recipe.time * 0.8) }, manufacturing: activity,
        research_material: { time: Math.round(recipe.time * 0.35) }, research_time: { time: Math.round(recipe.time * 0.35) } };
    const maxProductionLimit = recipe.kind === "reaction" ? 1000 : 200;
    blueprints.push({
      blueprintTypeID: recipe.typeID,
      cloneFrom: recipe.cloneFrom,
      definition: {
        ...clone(definition),
        blueprintTypeID: recipe.typeID, blueprintName: recipe.name,
        productTypeID: recipe.productTypeID, productName: product.name,
        productGroupID: Number(product.groupID), productGroupName: product.groupName,
        productCategoryID: Number(product.categoryID), productCategoryName: product.categoryID === 7 ? "Module" : "Material",
        maxProductionLimit, published: true, activities,
      },
      client: { activities, maxProductionLimit },
    });
    marketStock.push({ typeID: recipe.typeID, like: recipe.cloneFrom, basePrice: recipe.basePrice });
  });

  // ------------------------------------------------------------------ CCP's types
  // The ice mining lasers fit any ship.
  messages[String(MESSAGE.iceLaser)] = text.ICE_LASER_DESCRIPTION;
  for (const typeID of catalog.ICE_LASERS) {
    if (!ctx.itemType(typeID)) continue;
    typeEdits.push({ typeID, client: { descriptionID: MESSAGE.iceLaser }, row: {}, dogma: { removeAttributes: [...catalog.ICE_LASER_LIMITS] } });
  }

  // A fuel bay on every ship, unless its own is bigger.
  const bays = [];
  for (const row of ctx.itemTypes()) {
    if (!row || Number(row.categoryID) !== SHIP_CATEGORY_ID) continue;
    const dogma = ctx.typeDogma(row.typeID);
    if (!dogma) continue;
    const attributes = dogma.attributes || {};
    const ccp = Number(attributes[String(catalog.FUEL_BAY_ATTRIBUTE_ID)]) || 0;
    const ours = catalog.fuelBayCapacity(catalog.peakRecharge(attributes[String(ATTR.capacitorCapacity)], attributes[String(ATTR.capacitorRechargeMs)]));
    if (ours <= ccp) continue;
    typeEdits.push({ typeID: Number(row.typeID), row: {}, dogma: { setAttributes: { [catalog.FUEL_BAY_ATTRIBUTE_ID]: ours } } });
    bays.push([Number(row.typeID), ours]);
  }

  return {
    types, typeEdits, blueprints, materials, messages, marketStock,
    icons: Object.values(catalog.ICONS).map((icon) => ({ ...icon })),
    clientData: { fuels: [...catalog.fuelTable().values()], bays: bays.length },
  };
}

module.exports = { build, MESSAGE };
