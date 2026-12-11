"use strict";

// Reverie Salvage's type layer (reverie-core/client/compose.js): everything the
// mod changes in the game's type data, for the client patch and the server
// alike, built from the same tables the server code uses
// (server/lib/cuttingLaserCatalog.js and salvageModuleFamily.js).
//
//   group       Hull Cutter (990050), a copy of Mining Laser
//   attributes  the cutting numbers (7900-7904) shown on a cutter's Attributes tab
//   typeEdits   the three tech 1 cutters (CCP's unpublished mining lasers: name,
//               icon, group, market, cutting numbers in place of the mining ones),
//               Salvager I and II (their place on the meta ladder), the twelve
//               hull alloys (volume), the four hull panels (unused wreck types:
//               name and debris model) and the cutters' three blueprints (CCP's
//               unpublished mining laser blueprints)
//   types       the module family's new cutters and salvagers and their blueprints
//   blueprints  the family blueprints' recipes; blueprintEdits the cutters' own
//   icons       six cutter icons over CCP icon IDs no type uses
//   messages    names and descriptions in 9_710_000-9_710_999
//   clientData  what client/scripts/salvage.py needs: the panels' models, every
//               cutter type and the cutter group
//   marketStock the six tech 1 blueprints, sold wherever the market sells
//               Salvager I Blueprint (reverie-core/lib/marketStock.js), and the
//               reclamation missile blueprints wherever their Scourge ones are
//   types       also the eighteen reclamation missiles, six Tech I and twelve
//               Tech II (copies of the Scourge missiles with no damage), their
//               blueprints and the Reclamation Canister
//               (server/lib/reclamationMissiles.js)
//   icons       also the reclamation missile's icon, on every charge and blueprint
//   groups      also Hull Cutter Upgrade (990055), a copy of Mining Upgrade
//   attributes  also the upgrades' two bonuses (7905, 7906)
//   effects     the one effect an upgrade carries (13920), which changes every cutter on the ship
//   types       also the nine hull cutter upgrades and their two blueprints, in the module family
//   materials   what an upgrade and a composite scrap reprocess into
//   marketStock also the tech 1 cutters, sold wherever the market sells Salvager I, and the
//               tech 1 upgrade wherever it sells Mining Laser Upgrade I
//
// Message IDs (two per item, the description one after the name):
//   9_710_000            the Hull Cutter group, 9_710_001 the Hull Cutter Upgrade group
//   9_710_010 + i        attribute names, 9_710_020 + i their tooltips
//   9_710_040 + 2i       the three tech 1 cutters
//   9_710_060 + 2i       the four panels
//   9_710_080 + 2i       the three cutter blueprints
//   9_710_100 + 2n       family types, n = typeID - 992_000
//   9_710_400 + 2n       family blueprints, n = typeID - 992_500
//   9_710_800 + 2n       composite scrap, n = typeID - 992_900
//   9_710_850 + 2i       the six reclamation missiles, i = typeID - 992_800
//   9_710_870 + 2i       their blueprints, i = typeID - 992_810
//   9_710_890            the Reclamation Canister
//   9_710_900 + 2j       the twelve Tech II reclamation missiles, j their place in VARIANTS
//   9_710_930 + 2j       their blueprints

const path = require("path");

const lib = (name) => require(path.join(__dirname, "..", "server", "lib", name));

const MESSAGE = Object.freeze({
  group: 9_710_000,
  upgradeGroup: 9_710_001,
  attributeName: 9_710_010,
  attributeTooltip: 9_710_020,
  cutter: 9_710_040,
  panel: 9_710_060,
  cutterBlueprint: 9_710_080,
  familyType: 9_710_100,
  familyBlueprint: 9_710_400,
  compositeScrap: 9_710_800,
  reclamationMissile: 9_710_850,
  reclamationBlueprint: 9_710_870,
  reclamationCanister: 9_710_890,
  reclamationVariant: 9_710_900,
  reclamationVariantBlueprint: 9_710_930,
});

// The damage attributes a reclamation missile sets to 0 (EM, explosive, kinetic, thermal), and
// the three required-skill pairs its copy of the Scourge missile carries.
const DAMAGE_ATTRIBUTES = Object.freeze([114, 116, 117, 118]);
const SKILL_ATTRIBUTES = Object.freeze([[182, 277], [183, 278], [184, 279]]);

const METAL_SCRAPS_TYPE_ID = 15331; // the composite scraps' template

const CUTTER_MARKET_GROUP_ID = 1715; // Salvagers, Salvager I's market group
const SALVAGER_BLUEPRINT_TYPE_ID = 25862; // the family blueprints' template
const WRECK_GROUP_ID = 186;
const BLUEPRINT_CATEGORY_ID = 9;
const MODULE_CATEGORY_ID = 7;

// The cutters' icons take over icon IDs no CCP type, group, market group,
// attribute or effect uses, each with its own 64 px file in client/assets.
const ICONS = Object.freeze({
  careful: { iconID: 1063, resource: "res:/ui/texture/icons/5_64_16.png", file: "client/assets/cutter_careful.png" },
  precision: { iconID: 1665, resource: "res:/ui/texture/icons/5_64_6.png", file: "client/assets/cutter_precision.png" },
  breaker: { iconID: 1036, resource: "res:/ui/texture/icons/2_64_6.png", file: "client/assets/cutter_breaker.png" },
  torch: { iconID: 1459, resource: "res:/ui/texture/icons/25_64_5.png", file: "client/assets/cutter_torch.png" },
  reclaimer: { iconID: 1460, resource: "res:/ui/texture/icons/25_64_6.png", file: "client/assets/cutter_reclaimer.png" },
  breacher: { iconID: 1461, resource: "res:/ui/texture/icons/25_64_7.png", file: "client/assets/cutter_breacher.png" },
  // Every reclamation missile, Tech I and II, and its blueprint (tools/ClientMods/make_reclamation_icons.py).
  reclamation: { iconID: 1158, resource: "res:/ui/texture/icons/27_64_7.png", file: "client/assets/reclamation_missile.png" },
  // Every hull cutter upgrade and its blueprint (tools/ClientMods/make_cutter_upgrade_icon.py).
  upgrade: { iconID: 1445, resource: "res:/ui/texture/icons/3_64_7.png", file: "client/assets/cutter_upgrade.png" },
});

const SALVAGER_TYPE_ID = 25861; // Salvager I, which the tech 1 cutters are stocked like
const MINING_LASER_UPGRADE_TYPE_ID = 22542;
const MINING_LASER_UPGRADE_BLUEPRINT_TYPE_ID = 22543; // what the tech 1 upgrade is stocked like

const clone = (value) => JSON.parse(JSON.stringify(value));

// A server dogma record with the variant's attributes on top (null removes one), and with the
// effects it drops and gains.
function dogmaWith(base, typeID, typeName, changes, { addEffects = [], removeEffects = [] } = {}) {
  const attributes = { ...(base.attributes || {}) };
  for (const [id, value] of Object.entries(changes || {})) {
    if (value === null) delete attributes[id];
    else attributes[id] = value;
  }
  const effects = [...(base.effects || [])].map(Number).filter((id) => !removeEffects.includes(id));
  for (const id of addEffects) if (!effects.includes(id)) effects.push(id);
  return { typeID, typeName, attributeCount: Object.keys(attributes).length, effectCount: effects.length, attributes, effects };
}

const splitChanges = (changes) => ({
  setAttributes: Object.fromEntries(Object.entries(changes).filter(([, v]) => v !== null)),
  removeAttributes: Object.entries(changes).filter(([, v]) => v === null).map(([id]) => Number(id)),
});

const skillsOf = (pairs) => Object.fromEntries(pairs.map(([skillTypeID, level]) => [String(skillTypeID), level]));

// A tier's place on the meta ladder, as types.fsdbinary has it. A tech 1 has no
// parent, so the field is left out (null) rather than set to 0.
const ladderFields = (variant) => ({
  metaGroupID: variant.metaGroupID,
  metaLevel: variant.metaLevel,
  techLevel: variant.techLevel,
  variationParentTypeID: variant.variationParentTypeID || null,
});

function build(ctx) {
  const catalog = lib("cuttingLaserCatalog");
  const family = lib("salvageModuleFamily");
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
  const messages = {};
  const named = (id, name, description) => {
    for (const taken of description ? [id, id + 1] : [id]) {
      if (messages[String(taken)] !== undefined) throw new Error(`message ${taken} (${name}) is already "${messages[String(taken)]}"`);
    }
    messages[String(id)] = name;
    if (description) messages[String(id + 1)] = description;
    return { typeNameID: id, ...(description ? { descriptionID: id + 1 } : {}) };
  };

  // ---------------------------------------------------------------- group and attributes
  const cutterGroup = family.CUTTER_GROUP;
  messages[String(MESSAGE.group)] = cutterGroup.name;
  const groups = [{
    groupID: cutterGroup.groupID, cloneFrom: cutterGroup.templateGroupID, name: cutterGroup.name,
    nameMessageID: MESSAGE.group, categoryID: cutterGroup.categoryID,
  }];
  // The hull cutter upgrades' group, a copy of Mining Upgrade, and the effect they carry.
  const upgradeGroup = family.UPGRADE_GROUP;
  messages[String(MESSAGE.upgradeGroup)] = upgradeGroup.name;
  groups.push({
    groupID: upgradeGroup.groupID, cloneFrom: upgradeGroup.templateGroupID, name: upgradeGroup.name,
    nameMessageID: MESSAGE.upgradeGroup, categoryID: upgradeGroup.categoryID,
  });
  const groupOf = (groupID) => (groupID === upgradeGroup.groupID ? upgradeGroup : cutterGroup);
  const effects = [{ effectID: family.UPGRADE_EFFECT_ID, server: family.upgradeEffect() }];
  const attributes = [...family.CUTTER_ATTRIBUTES, ...family.UPGRADE_ATTRIBUTES].map((def, index) => {
    const template = ctx.attributeType(def.templateID);
    if (!template) throw new Error(`cutter attribute ${def.attributeID} has no template attribute ${def.templateID}`);
    const nameMessageID = MESSAGE.attributeName + index;
    const tooltipMessageID = MESSAGE.attributeTooltip + index;
    messages[String(nameMessageID)] = def.displayText;
    messages[String(tooltipMessageID)] = def.tooltip;
    return {
      attributeID: def.attributeID, cloneFrom: def.templateID, nameMessageID, tooltipMessageID,
      server: {
        attributeID: def.attributeID, attributeName: def.name, name: def.name, description: def.tooltip,
        iconID: template.iconID == null ? null : template.iconID, defaultValue: 0, published: true,
        displayName: def.displayText, unitID: def.unitID, stackable: true, highIsGood: def.highIsGood,
        categoryID: template.categoryID || 0, dataType: 4, displayWhenZero: false,
        maxAttributeID: null, minAttributeID: null, chargeRechargeTimeID: null,
      },
    };
  });

  const typeEdits = [];
  const types = [];
  const blueprints = [];
  const blueprintEdits = [];
  const iconOfKind = (kind) => (kind ? ICONS[kind] : null);

  // ---------------------------------------------------------------- the family on the ladder
  // Existing types (the three cutters, Salvager I and II) are edited; every
  // other variant is a new type copied from its family's tech 1.
  const cutterIDs = Object.keys(catalog.CUTTER_TYPES).map(Number).sort((a, b) => a - b);
  const salvagerPrice = Number(rowOf(family.CLONE_SOURCE.salvager).basePrice) || 0;
  const t1Price = new Map();
  for (const variant of family.variants()) {
    // CCP's old mining lasers have no basePrice; a cutter then starts from Salvager I's.
    if (variant.tier === "t1") t1Price.set(variant.family, Number(rowOf(variant.cloneFrom).basePrice) || salvagerPrice);
  }
  const iconByType = new Map();
  for (const variant of family.variants()) {
    const icon = iconOfKind(variant.icon);
    if (variant.existing) {
      const edit = {
        typeID: variant.typeID,
        client: ladderFields(variant),
        row: {},
        dogma: splitChanges(variant.attributes),
      };
      const cutter = catalog.CUTTER_TYPES[variant.typeID];
      if (cutter) {
        // A tech 1 cutter: CCP's unpublished mining laser, renamed and put on the market.
        const index = cutterIDs.indexOf(variant.typeID);
        Object.assign(edit.client, named(MESSAGE.cutter + index * 2, cutter.name, cutter.description), {
          iconID: icon.iconID, marketGroupID: CUTTER_MARKET_GROUP_ID, published: true, groupID: cutterGroup.groupID,
          basePrice: t1Price.get(variant.family),
        });
        edit.row = {
          name: cutter.name, published: true, marketGroupID: CUTTER_MARKET_GROUP_ID, iconID: icon.iconID,
          groupID: cutterGroup.groupID, groupName: cutterGroup.name, basePrice: t1Price.get(variant.family),
        };
        iconByType.set(variant.typeID, icon.iconID);
      }
      typeEdits.push(edit);
      continue;
    }
    const source = rowOf(variant.cloneFrom);
    const iconID = icon ? icon.iconID : Number(source.iconID) || 0;
    iconByType.set(variant.typeID, iconID);
    const basePrice = Math.round(t1Price.get(variant.family) * variant.priceFactor);
    // Cutters and upgrades move to their own groups; salvagers stay in their source's.
    const groupID = variant.groupID || Number(source.groupID);
    const groupName = variant.groupID ? groupOf(variant.groupID).name : source.groupName;
    types.push({
      typeID: variant.typeID,
      cloneFrom: variant.cloneFrom,
      client: {
        ...named(MESSAGE.familyType + (variant.typeID - family.FIRST_TYPE_ID) * 2, variant.name, variant.description),
        iconID, published: true, marketGroupID: CUTTER_MARKET_GROUP_ID, groupID, basePrice, ...ladderFields(variant),
      },
      row: {
        ...source, typeID: variant.typeID, name: variant.name, published: true, marketGroupID: CUTTER_MARKET_GROUP_ID,
        iconID, basePrice, groupID, groupName,
      },
      dogma: dogmaWith(dogmaOf(variant.cloneFrom), variant.typeID, variant.name, variant.attributes,
        { addEffects: variant.addEffects || [], removeEffects: variant.removeEffects || [] }),
      skills: skillsOf(variant.skills),
    });
  }
  // The tech 1 cutters are sold wherever the market sells Salvager I, and the tech 1 upgrade
  // wherever it sells Mining Laser Upgrade I, so a new pilot can buy the tools as well as build
  // them. Salvager I itself is CCP's and on the market already. Better models come from loot,
  // invention and manufacturing.
  const moduleStock = family.variants()
    .filter((variant) => variant.tier === "t1" && variant.kind !== "salvager")
    .map((variant) => ({
      typeID: variant.typeID,
      like: variant.kind === "upgrade" ? MINING_LASER_UPGRADE_TYPE_ID : SALVAGER_TYPE_ID,
      basePrice: Math.round(t1Price.get(variant.family) * variant.priceFactor),
    }));

  // ---------------------------------------------------------------- alloys and panels
  for (const typeID of [...catalog.ALLOY_TYPE_IDS].sort((a, b) => a - b)) {
    const row = rowOf(typeID);
    const minerals = ctx.materials(typeID).map((material) => {
      const mineral = rowOf(material.materialTypeID);
      return { quantity: Number(material.quantity), volume: Number(mineral.volume) };
    });
    if (!minerals.length) throw new Error(`alloy ${typeID} (${row.name}) refines into nothing`);
    const volume = catalog.alloyVolumeFromMinerals(minerals);
    typeEdits.push({ typeID, client: { volume }, row: { volume } });
  }
  // ---------------------------------------------------------------- composite scrap
  // Six new commodities made on Metal Scraps, each reprocessing into moon
  // composites (server/lib/compositeScrap.js).
  const composite = lib("compositeScrap");
  const scrapRow = rowOf(METAL_SCRAPS_TYPE_ID);
  const scrapDogma = ctx.typeDogma(METAL_SCRAPS_TYPE_ID);
  const materials = [];
  // What a hull cutter upgrade gives when it is reprocessed.
  for (const entry of family.upgradeReprocessing()) {
    for (const [materialTypeID] of entry.materials) rowOf(materialTypeID);
    materials.push({
      typeID: entry.typeID,
      materials: entry.materials.map(([materialTypeID, quantity]) => ({ materialTypeID, quantity })),
      recyclable: true,
    });
  }
  for (const scrap of composite.SCRAPS) {
    for (const [materialTypeID] of scrap.contents) rowOf(materialTypeID);
    const fields = { volume: scrap.volume, basePrice: scrap.basePrice, iconID: scrap.iconID, portionSize: 1, published: true };
    types.push({
      typeID: scrap.typeID,
      cloneFrom: METAL_SCRAPS_TYPE_ID,
      client: { ...named(MESSAGE.compositeScrap + (scrap.typeID - composite.FIRST_TYPE_ID) * 2, scrap.name, composite.descriptionOf(scrap)), ...fields },
      row: { ...scrapRow, typeID: scrap.typeID, name: scrap.name, ...fields },
      dogma: scrapDogma ? dogmaWith(scrapDogma, scrap.typeID, scrap.name, {}) : null,
      skills: null,
    });
    materials.push({
      typeID: scrap.typeID,
      materials: scrap.contents.map(([materialTypeID, quantity]) => ({ materialTypeID, quantity })),
      recyclable: true,
    });
  }

  const panelIDs = Object.keys(catalog.PANEL_TYPES).map(Number).sort((a, b) => a - b);
  const clientPanels = {};
  panelIDs.forEach((typeID, index) => {
    const row = rowOf(typeID);
    if (Number(row.groupID) !== WRECK_GROUP_ID) throw new Error(`panel type ${typeID} (${row.name}) is not a wreck`);
    const panel = catalog.PANEL_TYPES[typeID];
    const text = catalog.PANEL_TEXT[panel.kind];
    typeEdits.push({
      typeID,
      client: { ...named(MESSAGE.panel + index * 2, text.name, text.description), graphicID: panel.graphicID },
      row: { name: text.name, graphicID: panel.graphicID },
    });
    clientPanels[String(typeID)] = [panel.graphicID, panel.modelRadius];
  });

  // ---------------------------------------------------------------- the cutters' own blueprints
  const inventions = family.originalBlueprintInventions(catalog.CUTTER_BLUEPRINTS);
  const cutterBlueprintIDs = Object.keys(catalog.CUTTER_BLUEPRINTS).map(Number).sort((a, b) => a - b);
  const salvagerBlueprintPrice = Number(rowOf(SALVAGER_BLUEPRINT_TYPE_ID).basePrice) || 0;
  // Every tech 1 blueprint is sold where the market sells Salvager I Blueprint, so each cutter
  // can be built from the start; tech 2 ones come only from invention.
  const marketStock = [...moduleStock];
  cutterBlueprintIDs.forEach((typeID, index) => {
    const row = rowOf(typeID);
    if (Number(row.categoryID) !== BLUEPRINT_CATEGORY_ID) throw new Error(`type ${typeID} (${row.name}) is not a blueprint`);
    if (!ctx.blueprint(typeID)) throw new Error(`blueprint ${typeID} has no definition`);
    const blueprint = catalog.CUTTER_BLUEPRINTS[typeID];
    const product = catalog.CUTTER_TYPES[blueprint.productTypeID];
    const iconID = iconByType.get(blueprint.productTypeID);
    const description = `This blueprint is used to manufacture the ${product.name}. ${product.description.split("\n")[0]}`;
    const basePrice = Math.round(salvagerBlueprintPrice * (blueprint.priceFactor || 1));
    typeEdits.push({
      typeID,
      client: {
        ...named(MESSAGE.cutterBlueprint + index * 2, blueprint.name, description),
        iconID, marketGroupID: catalog.CUTTER_BLUEPRINT_MARKET_GROUP_ID, published: true, basePrice,
      },
      row: { name: blueprint.name, published: true, marketGroupID: catalog.CUTTER_BLUEPRINT_MARKET_GROUP_ID, iconID, basePrice },
    });
    marketStock.push({ typeID, like: SALVAGER_BLUEPRINT_TYPE_ID, basePrice });
    const invention = inventions[typeID];
    blueprintEdits.push({
      blueprintTypeID: typeID,
      activities: {
        manufacturing: catalog.cutterBlueprintManufacturing(typeID),
        invention: invention ? family.inventionActivity(invention) : null,
      },
      definition: {
        blueprintName: blueprint.name, productTypeID: blueprint.productTypeID, productName: product.name,
        productGroupID: cutterGroup.groupID, productGroupName: cutterGroup.name, productCategoryID: MODULE_CATEGORY_ID,
        published: true,
      },
    });
  });

  // ---------------------------------------------------------------- the family's blueprints
  const template = rowOf(SALVAGER_BLUEPRINT_TYPE_ID);
  const templateDefinition = ctx.blueprint(SALVAGER_BLUEPRINT_TYPE_ID);
  if (!templateDefinition) throw new Error(`blueprint ${SALVAGER_BLUEPRINT_TYPE_ID} has no definition`);
  const templateDogma = ctx.typeDogma(SALVAGER_BLUEPRINT_TYPE_ID);
  for (const blueprint of family.blueprints()) {
    const product = family.variantOf(blueprint.productTypeID);
    const iconID = iconByType.get(blueprint.productTypeID) || Number(template.iconID) || 0;
    // The upgrade's tech 1 blueprint costs what Mining Laser Upgrade I Blueprint does, as the
    // upgrade costs what that module does. A cutter's costs one and a half times the salvager's.
    const t1BlueprintPrice = product.kind === "upgrade"
      ? Number(rowOf(MINING_LASER_UPGRADE_BLUEPRINT_TYPE_ID).basePrice) || 0
      : (Number(template.basePrice) || 0) * 1.5;
    const basePrice = Math.round(t1BlueprintPrice * (blueprint.techLevel === 2 ? 10 / 1.5 : 1));
    const description = `This blueprint is used to manufacture the ${product.name}. ${product.description.split("\n")[0]}`;
    const marketGroupID = catalog.CUTTER_BLUEPRINT_MARKET_GROUP_ID;
    types.push({
      typeID: blueprint.typeID,
      cloneFrom: SALVAGER_BLUEPRINT_TYPE_ID,
      client: {
        ...named(MESSAGE.familyBlueprint + (blueprint.typeID - family.FIRST_BLUEPRINT_TYPE_ID) * 2, blueprint.name, description),
        iconID, published: true, marketGroupID, basePrice, techLevel: blueprint.techLevel, metaGroupID: blueprint.metaGroupID,
      },
      row: { ...template, typeID: blueprint.typeID, name: blueprint.name, published: true, marketGroupID, iconID, basePrice },
      dogma: templateDogma ? dogmaWith(templateDogma, blueprint.typeID, blueprint.name, {}) : null,
      skills: {},
    });
    if (blueprint.techLevel === 1) marketStock.push({ typeID: blueprint.typeID, like: SALVAGER_BLUEPRINT_TYPE_ID, basePrice });
    const activities = clone(templateDefinition.activities || {});
    delete activities.invention;
    activities.manufacturing = family.manufacturingActivity(blueprint);
    if (blueprint.invention) activities.invention = family.inventionActivity(blueprint.invention);
    const productGroup = groupOf(product.groupID);
    blueprints.push({
      blueprintTypeID: blueprint.typeID,
      cloneFrom: SALVAGER_BLUEPRINT_TYPE_ID,
      definition: {
        ...clone(templateDefinition),
        blueprintTypeID: blueprint.typeID, blueprintName: blueprint.name,
        productTypeID: blueprint.productTypeID, productName: product.name,
        productGroupID: productGroup.groupID, productGroupName: productGroup.name, productCategoryID: MODULE_CATEGORY_ID,
        published: true, activities,
      },
      client: { activities, maxProductionLimit: templateDefinition.maxProductionLimit },
    });
  }

  // ---------------------------------------------------------------- reclamation missiles
  // Each charge is a copy of the Scourge missile of its class with the damage taken off, so it
  // keeps the launcher group, size, skills and flight; its blueprint is a copy of the Scourge
  // blueprint making it (server/lib/reclamationMissiles.js). Tech I blueprints are sold where the
  // Scourge ones are and invent the Tech II ones, as the Scourge blueprints invent theirs; Tech II
  // blueprints come only from invention and take the Tech I reclamation charge where the Scourge
  // recipe takes the Tech I Scourge charge.
  const reclamation = lib("reclamationMissiles");
  const reclamationIcon = ICONS.reclamation.iconID;
  const byTemplateBlueprint = new Map(reclamation.ALL.map((charge) => [charge.templateBlueprintTypeID, charge]));
  const parentOf = (charge) => (charge.parent ? reclamation.CLASSES.find((entry) => entry.key === charge.parent) : null);
  reclamation.ALL.forEach((charge) => {
    const t2 = charge.techLevel === 2;
    const index = t2 ? reclamation.VARIANTS.indexOf(charge) : reclamation.CLASSES.indexOf(charge);
    const parent = parentOf(charge);
    const source = rowOf(charge.templateTypeID);
    const sourceDogma = dogmaOf(charge.templateTypeID);
    const basePrice = Math.round((Number(source.basePrice) || 0) * 1.5);
    const zeroDamage = Object.fromEntries(DAMAGE_ATTRIBUTES.map((id) => [id, 0]));
    const skills = {};
    for (const [skillAttribute, levelAttribute] of SKILL_ATTRIBUTES) {
      const skillTypeID = Number((sourceDogma.attributes || {})[skillAttribute]);
      if (skillTypeID > 0) skills[String(skillTypeID)] = Number((sourceDogma.attributes || {})[levelAttribute]) || 1;
    }
    // A Tech II charge is a variation of its Tech I reclamation charge, not of Scourge.
    const ladder = parent ? { variationParentTypeID: parent.typeID } : {};
    const chargeMessage = (t2 ? MESSAGE.reclamationVariant : MESSAGE.reclamationMissile) + index * 2;
    types.push({
      typeID: charge.typeID,
      cloneFrom: charge.templateTypeID,
      client: { ...named(chargeMessage, charge.name, charge.description), published: true, basePrice, iconID: reclamationIcon, ...ladder },
      row: { ...source, typeID: charge.typeID, name: charge.name, published: true, basePrice, iconID: reclamationIcon },
      dogma: dogmaWith(sourceDogma, charge.typeID, charge.name, zeroDamage),
      skills: Object.keys(skills).length ? skills : null,
    });

    const blueprintRow = rowOf(charge.templateBlueprintTypeID);
    const blueprintDefinition = ctx.blueprint(charge.templateBlueprintTypeID);
    if (!blueprintDefinition) throw new Error(`blueprint ${charge.templateBlueprintTypeID} has no definition`);
    const blueprintName = `${charge.name} Blueprint`;
    const blueprintPrice = Math.round((Number(blueprintRow.basePrice) || 0) * (t2 ? 1 : 1.5));
    const description = `This blueprint is used to manufacture the ${charge.name}. ${charge.description.split("\n")[0]}`;
    const blueprintMessage = (t2 ? MESSAGE.reclamationVariantBlueprint : MESSAGE.reclamationBlueprint) + index * 2;
    types.push({
      typeID: charge.blueprintTypeID,
      cloneFrom: charge.templateBlueprintTypeID,
      client: { ...named(blueprintMessage, blueprintName, description), published: true, basePrice: blueprintPrice, iconID: reclamationIcon },
      row: { ...blueprintRow, typeID: charge.blueprintTypeID, name: blueprintName, published: true, basePrice: blueprintPrice, iconID: reclamationIcon },
      dogma: ctx.typeDogma(charge.templateBlueprintTypeID)
        ? dogmaWith(ctx.typeDogma(charge.templateBlueprintTypeID), charge.blueprintTypeID, blueprintName, {})
        : null,
      skills: {},
    });
    if (!t2) marketStock.push({ typeID: charge.blueprintTypeID, like: charge.templateBlueprintTypeID, basePrice: blueprintPrice });
    const activities = clone(blueprintDefinition.activities || {});
    // A Tech I blueprint invents the Tech II reclamation blueprints in place of the Scourge ones;
    // a Tech II blueprint invents nothing.
    if (activities.invention && !t2) {
      activities.invention.products = (activities.invention.products || [])
        .filter((product) => byTemplateBlueprint.has(Number(product.typeID)))
        .map((product) => ({ ...product, typeID: byTemplateBlueprint.get(Number(product.typeID)).blueprintTypeID }));
      if (!activities.invention.products.length) delete activities.invention;
    } else {
      delete activities.invention;
    }
    if (!activities.manufacturing) throw new Error(`blueprint ${charge.templateBlueprintTypeID} manufactures nothing`);
    activities.manufacturing.products = (activities.manufacturing.products || [{ quantity: 100 }])
      .slice(0, 1).map((product) => ({ ...product, typeID: charge.typeID }));
    if (parent) {
      activities.manufacturing.materials = (activities.manufacturing.materials || []).map((material) =>
        (Number(material.typeID) === parent.templateTypeID ? { ...material, typeID: parent.typeID } : material));
    }
    blueprints.push({
      blueprintTypeID: charge.blueprintTypeID,
      cloneFrom: charge.templateBlueprintTypeID,
      definition: {
        ...clone(blueprintDefinition),
        blueprintTypeID: charge.blueprintTypeID, blueprintName,
        productTypeID: charge.typeID, productName: charge.name,
        published: true, activities,
      },
      client: { activities, maxProductionLimit: blueprintDefinition.maxProductionLimit },
    });
  });
  // The canister a capture leaves, a copy of Cargo Container.
  const canister = reclamation.CANISTER;
  const canisterRow = rowOf(canister.templateTypeID);
  const canisterDogma = ctx.typeDogma(canister.templateTypeID);
  types.push({
    typeID: canister.typeID,
    cloneFrom: canister.templateTypeID,
    client: { ...named(MESSAGE.reclamationCanister, canister.name, canister.description), published: true, marketGroupID: null, basePrice: 0 },
    row: { ...canisterRow, typeID: canister.typeID, name: canister.name, published: true, marketGroupID: null, basePrice: 0 },
    dogma: canisterDogma ? dogmaWith(canisterDogma, canister.typeID, canister.name, {}) : null,
    skills: null,
  });

  return {
    groups,
    attributes,
    effects,
    types,
    typeEdits,
    blueprints,
    blueprintEdits,
    materials,
    messages,
    icons: Object.values(ICONS).map((icon) => ({ ...icon })),
    marketStock,
    // With Reverie's Holds and Bays: every salvager carries a Salvage Hold
    // and the Field Reclaimer a Mineral Hold, larger from tech II up, as in
    // the Scarlet build. Holds puts the bay on the module in its after pass.
    contributes: { "reverie-holds": { moduleBays: moduleBays(family) } },
    clientData: {
      panels: clientPanels,
      cutters: family.variants().filter((variant) => variant.kind === "cutter").map((variant) => variant.typeID),
      cutterGroup: cutterGroup.groupID,
      // Every reclamation charge and its warhead style, for its look in flight (salvage.py).
      reclamation: Object.fromEntries(reclamation.ALL.map((charge) => [String(charge.typeID), charge.style || "standard"])),
    },
  };
}

// The bays salvage's modules carry: { salvager: [base, from tech II], ... }.
const MODULE_BAYS = Object.freeze({
  salvager: { bay: "salvage", m3: [500, 750] },
  reclaimer: { bay: "mineral", m3: [1000, 1500] },
});

function moduleBays(family) {
  const out = [];
  for (const variant of family.variants()) {
    const spec = MODULE_BAYS[variant.family];
    if (!spec) continue;
    out.push({ typeID: variant.typeID, bay: spec.bay, m3: variant.metaLevel >= 5 ? spec.m3[1] : spec.m3[0] });
  }
  return out;
}

module.exports = { build, MESSAGE, ICONS, MODULE_BAYS, moduleBays };
