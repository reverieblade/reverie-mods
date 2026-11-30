"use strict";

// The matcher's `world` (lib/matcher.js) built from the running server's own static data, so the
// families match the modules this server really has, CCP's and any a mod adds. tools/sdeWorld.js
// builds the same shape from the SDE files for the offline tools and tests.
//
// It is built once on first use and kept: the static data does not change while the server runs,
// and the catalogue asks for the world on every reread of catalogue.json.

const CATEGORY_MODULE = 7;

function create(api) {
  let built = null;
  return function world() {
    if (built) return built;
    const registry = api.require("services/inventory/itemTypeRegistry");
    const fitting = api.require("services/fitting/liveFittingState");
    const reference = api.require("services/_shared/referenceData");
    const dogma = reference.readStaticTable(reference.TABLE.TYPE_DOGMA) || {};
    const attributeTypes = dogma.attributeTypesByID || {};
    const types = registry.listItemTypes()
      .filter((row) => Number(row.categoryID) === CATEGORY_MODULE && row.published !== false)
      .map((row) => ({ typeID: Number(row.typeID), groupID: Number(row.groupID) }));
    const outputs = new Map();
    built = {
      moduleTypes: () => types,
      attrs: (typeID) => fitting.getTypeDogmaAttributes(typeID) || {},
      slot: (typeID) => fitting.getRequiredSlotFamily(typeID) || null,
      outputs(typeID) {
        if (!outputs.has(typeID)) {
          const out = [];
          for (const effect of fitting.getTypeEffectRecords(typeID) || []) {
            for (const modifier of (effect && effect.modifierInfo) || []) {
              const attr = Number(modifier && modifier.modifyingAttributeID);
              if (attr > 0 && !out.includes(attr)) out.push(attr);
            }
          }
          outputs.set(typeID, out);
        }
        return outputs.get(typeID);
      },
      attribute(attributeID) {
        const row = attributeTypes[String(attributeID)];
        return row ? { unitID: row.unitID, highIsGood: row.highIsGood, key: row.name, name: row.displayName || row.attributeName || row.name } : null;
      },
    };
    return built;
  };
}

module.exports = { create };
