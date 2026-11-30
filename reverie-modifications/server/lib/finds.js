"use strict";

// Modified finds (doc/REVERIE_MODIFICATIONS.md "Modified finds"). While mutaplasmids are retired,
// the weave's rolled finds (space/weaveFinds.js) stop being abyssal modules. The module the find
// would have been made from comes out of the wreck already modified with this mod's own
// schematics, as if a pilot out there had worked on it before it was lost. The changes are the
// schematics' fixed ones, so a find is never better than what a pilot could make with the same
// tiers, and it can be modified further from where it stands.
//
// The rates are `drops.finds` in server/catalogue.json, read again whenever that file changes:
//   tiers      weights of tiers I to V, by depth (3 to 6)
//   families   [fewest, most] schematic families worked into one module, by depth
//   fill       [least, most] share of the tier's ceiling each family reaches
//
// Nothing here touches the game: index.js hands in the module's type, group and standard
// values and puts the result in the wreck.

const catalogue = () => require("./catalogue");
const engine = () => require("./engine");
const { weighted } = require("./drops");

const MAX_APPLICATIONS = 40;

function rulesFor(depth) {
  const finds = ((catalogue().current().raw.drops) || {}).finds || {};
  const level = String(Math.max(3, Math.min(6, Math.trunc(Number(depth) || 3))));
  return {
    tiers: (finds.tiers || {})[level] || [0, 1, 0, 0, 0],
    families: (finds.families || {})[level] || [1, 1],
    fill: Array.isArray(finds.fill) ? finds.fill : [0.5, 1],
  };
}

const between = ([low, high], random) => low + (high - low) * random();

// A record for a module of this type, as engine.applyRecord builds one, or null when no
// schematic works on it. `families` limits the choice (tests); by default every family that
// works on the group.
function modify({ groupID, baseAttrs, depth, random = Math.random, families = null }) {
  const cat = catalogue().current();
  const rules = rulesFor(depth);
  const pool = (families || catalogue().familiesForGroup(groupID)).slice();
  if (!pool.length) return null;
  const wanted = Math.max(1, Math.round(between(rules.families, random)));
  let record = null;
  let tierUsed = 0;
  while (pool.length && (record ? Object.keys(record.applied).length : 0) < wanted) {
    const family = pool.splice(Math.floor(random() * pool.length), 1)[0];
    const index = weighted(rules.tiers, random);
    if (index < 0) break;
    const tier = index + 1;
    // How far toward the tier's ceiling this family is taken on the module.
    const target = Math.min(1, Math.max(0.05, between(rules.fill, random))) * engine().ceilingOf(cat, tier);
    let applied = 0;
    for (let step = 0; step < MAX_APPLICATIONS; step += 1) {
      const result = engine().preview({ family, tier, groupID, baseAttrs, record, cat });
      if (!result.ok) break;
      const primary = result.changes.find((change) => change.benefit);
      const good = engine().goodOf(cat, primary.attr, groupID);
      record = engine().applyRecord(record, result, { family, tier, characterID: 0 });
      applied += 1;
      if (primary.deltaAfter * good >= target - 1e-9) break;
    }
    if (applied) tierUsed = Math.max(tierUsed, tier);
  }
  return record ? { record, tier: tierUsed } : null;
}

module.exports = { modify, rulesFor };
