"use strict";

// The calls the client makes (server/index.js adds them to dynamicItemService), each answered
// with plain objects that index.js sends as JSON text. doc/REVERIE_MODIFICATIONS.md.
//
//   info(itemID)                     the modification window: the module's stats, the recipes
//                                    the pilot knows for it, what each needs and would do
//   apply(itemID, familyKey, tier)   one application
//   learn(itemID)                    learns a schematic, which is used up
//   book()                           the recipe book: every recipe the pilot knows
//   attributes(itemIDs)              per-item values for the client's fitting and Show Info
//   mine()                           the same for every modified module the pilot owns

const catalogue = () => require("./catalogue");
const engine = () => require("./engine");
const pilots = () => require("./pilots");
const g = () => require("./game");
const layer = () => require("../../defs/layer");

class Refusal extends Error {}
const refuse = (message) => { throw new Refusal(message); };

const toInt = (value, fallback = 0) => {
  const n = Math.trunc(Number(value));
  return Number.isFinite(n) ? n : fallback;
};
const percent = (fraction) => `${Math.round(Math.abs(fraction) * 1000) / 10}%`;

function typeName(typeID) {
  const type = g().game().type(typeID);
  return (type && type.name) || `type ${typeID}`;
}

function statName(attr) {
  const entry = catalogue().current().attributes[String(attr)];
  if (!entry) return `attribute ${attr}`;
  // Lower case for the middle of a sentence, but an acronym such as CPU keeps its capitals.
  return String(entry.name).split(" ").map((word) => (/[A-Z].*[A-Z]/.test(word) ? word : word.toLowerCase())).join(" ");
}

// Plain words for the kinds of module, the same the client's windows use, so a notice says
// "turrets" rather than "energy weapons, projectile weapons and hybrid weapons".
const KIND_WORDS = new Map();
// many: the kind in a list; one and ones: a spare module of that kind, singular and plural.
for (const [groupIDs, many, one, ones] of [
  [[53, 55, 74], "turrets", "turret", "turrets"],
  [[1986], "entropic disintegrators", "entropic disintegrator", "entropic disintegrators"],
  [[4060], "vorton projectors", "vorton projector", "vorton projectors"],
  [[506, 507, 508, 509, 510, 511, 524, 771, 1245, 1673, 1674], "missile launchers", "launcher", "launchers"],
  [[862], "bomb launchers", "bomb launcher", "bomb launchers"],
  [[46], "afterburners and microwarpdrives", "propulsion module", "propulsion modules"],
  [[40, 1156], "shield boosters", "shield booster", "shield boosters"],
  [[62, 1199], "armor repairers", "armor repairer", "armor repairers"],
  [[65], "stasis webifiers", "stasis webifier", "stasis webifiers"],
  [[1672], "stasis grapplers", "stasis grappler", "stasis grapplers"],
  [[52], "warp scramblers and disruptors", "scrambler or disruptor", "scramblers or disruptors"],
  [[71], "energy neutralizers", "energy neutralizer", "energy neutralizers"],
  [[68], "energy nosferatu", "energy nosferatu", "energy nosferatu"],
  [[54, 464, 483], "mining lasers and strip miners", "mining laser", "mining lasers"],
  [[737, 4138], "gas harvesters", "gas harvester", "gas harvesters"],
  [[77, 1700], "shield hardeners", "shield hardener", "shield hardeners"],
  [[328, 1699], "armor hardeners", "armor hardener", "armor hardeners"],
  [[295], "shield amplifiers", "shield amplifier", "shield amplifiers"],
  [[98], "armor coatings", "armor coating", "armor coatings"],
  [[326], "energized membranes", "energized membrane", "energized membranes"],
  [[76], "capacitor boosters", "capacitor booster", "capacitor boosters"],
  [[212], "sensor boosters", "sensor booster", "sensor boosters"],
  [[213], "tracking computers", "tracking computer", "tracking computers"],
  [[211], "tracking enhancers", "tracking enhancer", "tracking enhancers"],
  [[209], "remote tracking computers", "remote tracking computer", "remote tracking computers"],
  [[1396], "missile guidance computers", "missile guidance computer", "missile guidance computers"],
  [[1395], "missile guidance enhancers", "missile guidance enhancer", "missile guidance enhancers"],
  [[201], "ECM modules", "ECM module", "ECM modules"],
  [[208], "sensor dampeners", "sensor dampener", "sensor dampeners"],
  [[291], "weapon disruptors", "weapon disruptor", "weapon disruptors"],
  [[379], "target painters", "target painter", "target painters"],
  [[59], "gyrostabilizers", "gyrostabilizer", "gyrostabilizers"],
  [[205], "heat sinks", "heat sink", "heat sinks"],
  [[302], "magnetic field stabilizers", "magnetic field stabilizer", "magnetic field stabilizers"],
  [[367], "ballistic control systems", "ballistic control system", "ballistic control systems"],
  [[1988], "entropic radiation sinks", "entropic radiation sink", "entropic radiation sinks"],
  [[645], "drone damage amplifiers", "drone damage amplifier", "drone damage amplifiers"],
  [[1122], "salvagers", "salvager", "salvagers"],
  // Reverie's Salvage gives its hull cutters a group of their own.
  [[990050], "hull cutters", "hull cutter", "hull cutters"],
  [[990055], "hull cutter upgrades", "hull cutter upgrade", "hull cutter upgrades"],
  [[650], "tractor beams", "tractor beam", "tractor beams"],
  [[41, 1697], "remote shield boosters", "remote shield booster", "remote shield boosters"],
  [[325, 1698, 2018], "remote armor repairers", "remote armor repairer", "remote armor repairers"],
  [[63], "hull repairers", "hull repairer", "hull repairers"],
  [[585], "remote hull repairers", "remote hull repairer", "remote hull repairers"],
  [[67], "remote capacitor transmitters", "remote capacitor transmitter", "remote capacitor transmitters"],
  [[290], "remote sensor boosters", "remote sensor booster", "remote sensor boosters"],
  [[72], "smart bombs", "smart bomb", "smart bombs"],
  [[60], "damage controls", "damage control", "damage controls"],
  [[1150], "reactive armor hardeners", "reactive armor hardener", "reactive armor hardeners"],
  [[38], "shield extenders", "shield extender", "shield extenders"],
  [[39], "shield rechargers", "shield recharger", "shield rechargers"],
  [[338], "shield boost amplifiers", "shield boost amplifier", "shield boost amplifiers"],
  [[770], "shield flux coils", "shield flux coil", "shield flux coils"],
  [[329], "armor plates", "armor plate", "armor plates"],
  [[78], "reinforced bulkheads", "reinforced bulkhead", "reinforced bulkheads"],
  [[43], "capacitor rechargers", "capacitor recharger", "capacitor rechargers"],
  [[61], "capacitor batteries", "capacitor battery", "capacitor batteries"],
  [[767], "capacitor power relays", "capacitor power relay", "capacitor power relays"],
  [[768], "capacitor flux coils", "capacitor flux coil", "capacitor flux coils"],
  [[766], "power diagnostic systems", "power diagnostic system", "power diagnostic systems"],
  [[769], "reactor control units", "reactor control unit", "reactor control units"],
  [[339], "micro auxiliary power cores", "micro auxiliary power core", "micro auxiliary power cores"],
  [[285], "co-processors", "co-processor", "co-processors"],
  [[210], "signal amplifiers", "signal amplifier", "signal amplifiers"],
  [[514], "signal distortion amplifiers", "signal distortion amplifier", "signal distortion amplifiers"],
  [[762], "inertial stabilizers", "inertial stabilizer", "inertial stabilizers"],
  [[763], "nanofiber internal structures", "nanofiber internal structure", "nanofiber internal structures"],
  [[764], "overdrive injector systems", "overdrive injector system", "overdrive injector systems"],
  [[765], "expanded cargoholds", "expanded cargohold", "expanded cargoholds"],
  [[49], "mining survey chipsets", "mining survey chipset", "mining survey chipsets"],
  [[546], "mining upgrades", "mining upgrade", "mining upgrades"],
  [[1223, 1238], "scanning arrays", "scanning array", "scanning arrays"],
  [[644], "drone navigation computers", "drone navigation computer", "drone navigation computers"],
  [[646], "omnidirectional tracking links", "omnidirectional tracking link", "omnidirectional tracking links"],
  [[1292], "omnidirectional tracking enhancers", "omnidirectional tracking enhancer", "omnidirectional tracking enhancers"],
  [[647], "drone link augmentors", "drone link augmentor", "drone link augmentors"],
  [[407], "fighter support units", "fighter support unit", "fighter support units"],
  [[4067], "vorton tuning systems", "vorton tuning system", "vorton tuning systems"],
]) {
  for (const groupID of groupIDs) KIND_WORDS.set(groupID, { many, one, ones });
}

function kindWords(groupIDs) {
  const words = [];
  for (const groupID of groupIDs) {
    const known = KIND_WORDS.get(toInt(groupID));
    const name = known ? known.many : String(g().game().groupName(groupID) || "").toLowerCase();
    if (name && !words.includes(name)) words.push(name);
  }
  return words;
}

// "100 more units of Smashed Trigger Unit", as EVE counts a stack.
function unitsOf(count, name) {
  return `${count.toLocaleString("en-US")} more ${count === 1 ? "unit" : "units"} of ${name}`;
}

// A slot's title ("Sleeper Components") as it reads inside a sentence, keeping proper names.
function inSentence(title) {
  return String(title || "").split(" ").map((word) => (/^(Sleeper|Triglavian|Tech)$/.test(word) ? word : word.toLowerCase())).join(" ");
}

function listText(parts) {
  if (parts.length <= 1) return parts[0] || "";
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

// The required skills a pilot still lacks for a schematic, as "Jury Rigging III" (catalogue
// `requiredSkills`). None when the server does not ask for skills (setting `requireSkills`).
// null when the game cannot say what the pilot has, which is logged and refused, so a failed
// read never lets a pilot past the skills.
function missingSkills(characterID, schematic) {
  if (require("./settings").current().requireSkills === false) return [];
  const game = g().game();
  if (typeof game.skillLevel !== "function") return [];
  try {
    return (schematic.skills || []).filter((skill) => game.skillLevel(characterID, skill.typeID) < skill.level)
      .map((skill) => `${typeName(skill.typeID)} ${catalogue().ROMAN[skill.level]}`);
  } catch (error) {
    game.log(`could not read the skills of character ${characterID}: ${error && error.message}`);
    return null;
  }
}

function skillsRefusal(characterID, schematic, doing) {
  const missing = missingSkills(characterID, schematic);
  if (missing === null) return `Your skills could not be checked, so you cannot ${doing} the ${schematic.name} right now.`;
  return missing.length ? `You need ${listText(missing)} to ${doing} the ${schematic.name}.` : "";
}

function refuseWithoutSkills(characterID, schematic, doing) {
  const refusal = skillsRefusal(characterID, schematic, doing);
  if (refusal) refuse(refusal);
}

// The module as this pilot can reach it, or a refusal.
function reachableModule(itemID, session) {
  const where = g().sessionInfo(session);
  if (!where.characterID) refuse("You need to be in a ship or docked to modify a module.");
  const item = g().game().itemStore().findItemById(toInt(itemID));
  if (!item) refuse("That module could not be found.");
  const type = g().game().type(item.typeID);
  if (!type || toInt(type.categoryID) !== 7) refuse(`The ${typeName(item.typeID)} is not a module, so it cannot be modified.`);
  const place = g().placeOf(item, session);
  if (!place) refuse(`The ${type.name} must be fitted to your ship, in one of its holds, or in your hangar where you are docked before you can modify it.`);
  if (g().isMutated(item)) refuse(`The ${type.name} has been mutated, and mutated modules cannot be modified.`);
  return { item, type, place, where };
}

function refusalText(result, family, tier, moduleName) {
  switch (result.reason) {
    case "group":
      return `The ${family.name} schematic cannot be used on the ${moduleName}.`;
    case "missing-stat":
    case "no-cost":
      return `The ${moduleName} has none of the systems the ${family.name} schematic works on.`;
    case "ceiling":
      return `The ${statName(result.attr)} of this ${moduleName} is already as far as a tier ${catalogue().ROMAN[tier]} schematic can take it, a change of ${percent(result.ceiling)} from standard.`;
    case "maximum":
      return `The ${statName(result.attr)} of this ${moduleName} is already as high as it can go.`;
    case "cost-limit":
      return `Another application would change the ${statName(result.attr)} of this ${moduleName} by more than ${percent(result.costLimit)} from standard, which is as far as it can safely go.`;
    default:
      return `The ${family.name} schematic cannot be applied to this ${moduleName}.`;
  }
}

// The pilot's choices for one application, as the client sends them: { spares: [itemID, ...],
// slots: { key: typeID } }. Anything missing or not usable falls back to the default.
function choicesOf(raw) {
  let value = raw;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch (_) {
      value = null;
    }
  }
  const out = { spares: [], slots: {} };
  if (!value || typeof value !== "object") return out;
  if (Array.isArray(value.spares)) out.spares = value.spares.map((id) => toInt(id)).filter((id) => id > 0);
  if (value.slots && typeof value.slots === "object") {
    for (const [key, typeID] of Object.entries(value.slots)) out.slots[String(key)] = toInt(typeID);
  }
  return out;
}

// The spare modules this application takes: the pilot's picks that are still in reach, in their
// order, and then the cheapest others. One entry per module, so a stack can appear twice.
function chooseSpares(options, need, picks) {
  const left = new Map(options.map((option) => [option.itemID, option.quantity]));
  const chosen = [];
  for (const itemID of picks) {
    if (chosen.length >= need) break;
    if ((left.get(itemID) || 0) > 0) {
      chosen.push(itemID);
      left.set(itemID, left.get(itemID) - 1);
    }
  }
  for (const option of options) {
    while (chosen.length < need && (left.get(option.itemID) || 0) > 0) {
      chosen.push(option.itemID);
      left.set(option.itemID, left.get(option.itemID) - 1);
    }
  }
  return chosen;
}

// What the pilot owns for each of the tier's choice slots, and the type each one will use: the
// pilot's pick if there is enough of it, else the type held in the largest amount.
function slotViews(needs, ctx, picks) {
  return needs.slots.map((slot) => {
    const options = [];
    for (const [typeID, have] of ctx.counts) {
      const type = g().game().type(typeID);
      if (type && slot.groups.includes(toInt(type.groupID)) && have > 0) options.push({ typeID, name: type.name, have });
    }
    options.sort((a, b) => b.have - a.have || a.name.localeCompare(b.name));
    const picked = options.find((option) => option.typeID === picks[slot.key] && option.have >= slot.quantity);
    const chosen = picked || options[0] || null;
    return {
      key: slot.key, name: slot.name, rule: slot.rule, groups: slot.groups, quantity: slot.quantity,
      typeID: chosen ? chosen.typeID : sampleOf(slot.groups), chosen: chosen ? chosen.typeID : 0,
      have: chosen ? chosen.have : 0, options,
    };
  });
}

// A type to stand for a slot that has nothing in it yet: the cheapest published type of its first group.
const SAMPLES = new Map();
function sampleOf(groups) {
  const key = groups.join(",");
  if (!SAMPLES.has(key)) {
    const rows = (g().game().listTypes ? g().game().listTypes() : [])
      .filter((row) => toInt(row.groupID) === toInt(groups[0]) && row.published !== false)
      .sort((a, b) => (Number(a.basePrice) || 0) - (Number(b.basePrice) || 0) || toInt(a.typeID) - toInt(b.typeID));
    SAMPLES.set(key, rows.length ? toInt(rows[0].typeID) : 0);
  }
  return SAMPLES.get(key);
}

// The spare modules the pilot could give up for this module, cheapest first, worked out once for
// all of the window's recipes.
function spareOptionsOf(ctx) {
  if (!ctx.spareOptions) {
    ctx.spareOptions = g().spareModules(ctx.characterID, ctx.session, ctx.item.typeID, ctx.item.itemID).map((item) => ({
      itemID: toInt(item.itemID), typeID: toInt(item.typeID), name: typeName(item.typeID),
      quantity: g().quantityOf(item), meta: Number(g().game().baseAttributes(item.typeID)["633"]) || 0,
      place: g().placeOf(item, ctx.session) || "",
    }));
  }
  return ctx.spareOptions;
}

// How a spare module is described: any version of the module, or a module of the same kind.
function spareRule(ctx) {
  const flavour = g().flavourOf(ctx.item.typeID);
  if (flavour.rootTypeID) return `Any version of the ${typeName(flavour.rootTypeID)}`;
  const kind = KIND_WORDS.get(toInt(ctx.groupID));
  return kind ? `Any ${kind.one} of the same kind as this one` : "Any module of the same kind as this one";
}

// One recipe as the window shows it.
function recipeView(family, tier, ctx, picks = choicesOf(null)) {
  const cat = catalogue().current();
  const schematic = family.schematics[tier - 1];
  const result = engine().preview({ family, tier, groupID: ctx.groupID, baseAttrs: ctx.baseAttrs, record: ctx.record, cat });
  const needs = engine().componentsOf(family, tier, ctx.size, cat);
  const components = needs.items.map((need) => ({
    typeID: need.typeID, name: typeName(need.typeID), quantity: need.quantity, have: ctx.counts.get(need.typeID) || 0,
  }));
  const spareOptions = needs.spare ? spareOptionsOf(ctx) : [];
  const spareHave = spareOptions.reduce((sum, option) => sum + option.quantity, 0);
  const spareChosen = chooseSpares(spareOptions, needs.spare, picks.spares);
  const slots = slotViews(needs, ctx, picks.slots);
  const missing = components.filter((entry) => entry.have < entry.quantity);
  const enough = missing.length === 0 && spareChosen.length >= needs.spare && slots.every((slot) => slot.have >= slot.quantity);
  // A pilot who learned a schematic without its skills (before skills were asked for, or with the
  // setting off) sees why the window will not apply it, the same way an online module is shown.
  const blocked = skillsRefusal(ctx.characterID, schematic, "apply") || ctx.blocked;
  return {
    family: family.key, name: family.name, kind: family.kind, tier, roman: catalogue().ROMAN[tier],
    schematicTypeID: schematic.typeID, schematicName: schematic.name,
    ok: result.ok, refusal: result.ok ? null : refusalText(result, family, tier, ctx.type.name),
    fraction: result.ok ? result.fraction : 0,
    // How far this tier may take a gain, and how far any cost may go, both as fractions of the
    // module's standard value, so the window can draw each change against its limit.
    ceiling: engine().ceilingOf(cat, tier),
    costLimit: Number(cat.tiers.costLimit) || 0.6,
    changes: result.ok ? result.changes.map((change) => ({ ...change, name: catalogue().current().attributes[String(change.attr)].name })) : [],
    components,
    slots,
    spare: {
      need: needs.spare, have: spareHave, groupName: ctx.type.groupName || "",
      rule: needs.spare ? spareRule(ctx) : "",
      options: spareOptions,
      chosen: spareChosen,
      // "1 x Spare Turret": any module of the same kind will do, so the row names the kind.
      label: (() => {
        const kind = KIND_WORDS.get(toInt(ctx.groupID));
        const word = kind ? (needs.spare === 1 ? kind.one : kind.ones) : (needs.spare === 1 ? "module" : "modules");
        return `Spare ${word.replace(/\b(?!or\b)\w/g, (letter) => letter.toUpperCase())}`;
      })(),
    },
    enough, blocked,
    canApply: result.ok && enough && !blocked,
    skills: (schematic.skills || []).map((skill) => ({ typeID: skill.typeID, name: typeName(skill.typeID), level: skill.level })),
  };
}

function context(itemID, session) {
  const { item, type, place, where } = reachableModule(itemID, session);
  const cat = catalogue().current();
  const baseAttrs = g().game().baseAttributes(item.typeID);
  const record = g().recordOf(item);
  const online = place === "fitted" && g().game().isOnline(item);
  return {
    item, type, place, session, characterID: where.characterID, groupID: toInt(type.groupID), baseAttrs, record, cat,
    size: engine().sizeOf(baseAttrs, cat),
    counts: g().componentCounts(where.characterID, session),
    blocked: online ? `The ${type.name} must be taken offline before it can be modified.` : null,
  };
}

function statsView(ctx) {
  const cat = ctx.cat;
  const attrs = new Set();
  const around = new Set(((ctx.record && ctx.record.around) || []).map(toInt));
  for (const family of catalogue().familiesForGroup(ctx.groupID)) {
    for (const stat of family.stats) {
      const attr = stat.main ? toInt(cat.mainStat[String(ctx.groupID)]) : toInt(stat.attr);
      const base = Number(ctx.baseAttrs[String(attr)]);
      const centred = Boolean(stat.around);
      if (attr > 0 && Number.isFinite(base) && (centred ? Math.abs(base - 1) > 1e-9 : base !== 0)) {
        attrs.add(attr);
        if (centred) around.add(attr);
      }
    }
  }
  for (const attr of Object.keys((ctx.record && ctx.record.deltas) || {})) attrs.add(toInt(attr));
  return [...attrs].sort((a, b) => a - b).map((attr) => {
    const base = Number(ctx.baseAttrs[String(attr)]) || 0;
    const delta = Number(((ctx.record && ctx.record.deltas) || {})[String(attr)]) || 0;
    const good = engine().goodOf(cat, attr, ctx.groupID);
    return {
      attr, name: (cat.attributes[String(attr)] || {}).name || `Attribute ${attr}`, base,
      value: engine().valueOf(base, delta, around.has(attr)), delta, better: delta * good > 0,
    };
  });
}

function info(itemID, session) {
  const ctx = context(itemID, session);
  const known = pilots().known(ctx.characterID);
  const recipes = [];
  // The same recipes by family, for the window's one panel per family with a tier choice.
  const families = [];
  let unknown = 0;
  for (const family of catalogue().familiesForGroup(ctx.groupID)) {
    const tiers = (Array.isArray(known[family.key]) ? known[family.key] : []).map(toInt).filter((tier) => tier >= 1).sort((a, b) => a - b);
    if (!tiers.length) {
      unknown += 1;
      continue;
    }
    const views = tiers.map((tier) => recipeView(family, tier, ctx));
    recipes.push(...views);
    families.push({
      family: family.key, name: family.name, kind: family.kind, known: tiers, recipes: views,
      schematics: family.schematics.map((entry) => ({ tier: entry.tier, typeID: entry.typeID, name: entry.name })),
    });
  }
  const appliedKeys = Object.keys((ctx.record && ctx.record.applied) || {});
  const cat = catalogue().current();
  const applied = appliedKeys.map((key) => {
    const count = ctx.record.applied[key];
    const [familyKey, tier] = key.split(":");
    const family = catalogue().family(familyKey);
    // What these applications did. A record from before effects were kept can still be read when
    // one schematic made every change; otherwise the share of each is not known.
    let effects = ctx.record.effects && ctx.record.effects[key];
    if (!effects && appliedKeys.length === 1) effects = ctx.record.deltas || {};
    const changes = effects ? Object.entries(effects).map(([attr, delta]) => ({
      attr: toInt(attr), name: (cat.attributes[String(attr)] || {}).name || `Attribute ${attr}`,
      delta: Number(delta) || 0, benefit: (Number(delta) || 0) * engine().goodOf(cat, toInt(attr), ctx.groupID) > 0,
    })) : null;
    return { family: familyKey, name: family ? family.name : familyKey, tier: toInt(tier), roman: catalogue().ROMAN[toInt(tier)] || "", count: toInt(count), changes };
  });
  return {
    itemID: toInt(ctx.item.itemID), typeID: toInt(ctx.item.typeID), name: ctx.type.name, groupID: ctx.groupID,
    place: ctx.place, blocked: ctx.blocked, modified: Boolean(ctx.record), size: ctx.size,
    stats: statsView(ctx), applied, recipes, families, unknownFamilies: unknown,
    by: ctx.record ? toInt(ctx.record.by) : 0, count: ctx.record ? toInt(ctx.record.count) : 0,
    fit: fitView(session),
  };
}

// The active ship's fit for the window's sidebar: every module in a high, medium or low slot,
// whether a schematic works on it, whether it has been modified, and whether it is online.
function fitView(session) {
  return g().fittedModules(session).map(({ item, type, slot, flagID }) => ({
    itemID: toInt(item.itemID), typeID: toInt(item.typeID), name: type.name, slot, flagID,
    modifiable: catalogue().familiesForGroup(toInt(type.groupID)).length > 0 && !g().isMutated(item),
    modified: g().isModified(item),
    online: Boolean(g().game().isOnline(item)),
  }));
}

function apply(itemID, familyKey, tier, choices, session) {
  const ctx = context(itemID, session);
  const picks = choicesOf(choices);
  const family = catalogue().family(familyKey);
  const level = toInt(tier);
  if (!family || level < 1 || level > catalogue().MAX_TIER) refuse("That modification is not known.");
  const schematic = family.schematics[level - 1];
  if (!pilots().knows(ctx.characterID, family.key, level)) refuse(`You have not learned the ${schematic.name}.`);
  refuseWithoutSkills(ctx.characterID, schematic, "apply");
  if (ctx.blocked) refuse(ctx.blocked);
  const view = recipeView(family, level, ctx, picks);
  if (!view.ok) refuse(view.refusal);
  if (!view.enough) {
    const parts = view.components.filter((entry) => entry.have < entry.quantity)
      .map((entry) => unitsOf(entry.quantity - entry.have, entry.name));
    for (const slot of view.slots.filter((entry) => entry.have < entry.quantity)) {
      parts.push(slot.chosen
        ? unitsOf(slot.quantity - slot.have, typeName(slot.chosen))
        : `${slot.quantity.toLocaleString("en-US")} ${inSentence(slot.name)} of one type`);
    }
    if (view.spare.chosen.length < view.spare.need) {
      const more = view.spare.need - view.spare.chosen.length;
      const kind = KIND_WORDS.get(toInt(ctx.groupID));
      parts.push(kind
        ? `${more} spare ${more === 1 ? kind.one : kind.ones}`
        : `${more} spare ${more === 1 ? "module" : "modules"} of the same kind`);
    }
    refuse(`You need ${listText(parts)} to apply the ${schematic.name}.`);
  }
  // Worked out again just before the change, from the same record the components were checked for.
  const result = engine().preview({ family, tier: level, groupID: ctx.groupID, baseAttrs: ctx.baseAttrs, record: ctx.record, cat: ctx.cat });
  if (!result.ok) refuse(refusalText(result, family, level, ctx.type.name));
  const needs = engine().componentsOf(family, level, ctx.size, ctx.cat);
  // The choice slots are taken as the types the pilot settled on, like any other component.
  for (const slot of view.slots) needs.items.push({ typeID: slot.chosen, quantity: slot.quantity });
  const taken = g().takeComponents(ctx.characterID, session, needs, view.spare.chosen);
  if (!taken.ok) refuse(`The components for the ${schematic.name} could not be taken from your ${ctx.place === "hangar" ? "hangar" : "ship"}.`);
  const record = engine().applyRecord(ctx.record, result, { family, tier: level, characterID: ctx.characterID });
  const attributes = engine().attributesOf(record, ctx.baseAttrs);
  const baseAttributes = {};
  for (const attr of Object.keys(record.deltas)) baseAttributes[attr] = Number(ctx.baseAttrs[attr]) || 0;
  const written = g().writeModule(ctx.item, record, attributes, baseAttributes, schematic.typeID);
  if (!written.ok) {
    taken.undo();
    refuse(`The ${ctx.type.name} could not be modified, and your components have been returned.`);
  }
  g().game().sync(session, [...taken.changes, ...written.changes]);
  try {
    pilots().noteModified(ctx.characterID);
  } catch (error) {
    g().game().log(`could not count a modification by character ${ctx.characterID}: ${error && error.message}`);
  }
  // Stats that end at the same place share one phrase ("its CPU usage and powergrid usage to
  // 96% of standard"), so the notice never says the same figure twice. The notice gives numbers
  // only: a value as a share of the module's standard value, or a multiplier's own value.
  const byEnd = new Map();
  for (const change of result.changes.filter((entry) => entry.benefit)) {
    const share = Math.round((1 + change.deltaAfter) * 1000) / 10;
    const end = Math.abs(change.deltaAfter) < 1e-6
      ? "back to standard"
      : (change.around ? `to ${Math.round(change.valueAfter * 1000) / 1000}` : `to ${share}% of standard`);
    if (!byEnd.has(end)) byEnd.set(end, []);
    byEnd.get(end).push(statName(change.attr));
  }
  const better = [...byEnd].map(([end, names]) => `${listText(names)} ${end}`);
  const moduleID = toInt(written.item && written.item.itemID, toInt(ctx.item.itemID));
  return {
    ok: true,
    itemID: moduleID,
    // A module split from a stack has a new item ID, and the client drops the old one's values.
    previousItemID: toInt(ctx.item.itemID),
    values: valuesOf({ ...ctx.item, itemID: moduleID }, record),
    fitted: ctx.place === "fitted",
    message: `You have applied the ${schematic.name} to the ${ctx.type.name}, bringing its ${listText(better)}.`,
  };
}

function learn(itemID, session) {
  const where = g().sessionInfo(session);
  if (!where.characterID) refuse("You need to be in a ship or docked to learn a schematic.");
  const store = g().game().itemStore();
  const item = store.findItemById(toInt(itemID));
  const schematic = item && catalogue().schematicOf(item.typeID);
  if (!schematic) refuse("That item is not a modification schematic.");
  if (!g().placeOf(item, session) || g().placeOf(item, session) === "fitted") {
    refuse(`The ${schematic.name} must be in one of your ship's holds, or in your hangar where you are docked, before you can learn it.`);
  }
  if (pilots().knows(where.characterID, schematic.family, schematic.tier)) refuse(`You already know the ${schematic.name}.`);
  refuseWithoutSkills(where.characterID, schematic, "learn");
  // The pilot learns it before the item is used up, so a failure to save what they know never
  // costs them the schematic. If the item then cannot be used, the learning is taken back.
  try {
    pilots().learn(where.characterID, schematic.family, schematic.tier);
  } catch (error) {
    g().game().log(`could not save what character ${where.characterID} has learned: ${error && error.message}`);
    refuse(`The ${schematic.name} could not be learned right now. It has not been used up.`);
  }
  const consumed = store.consumeInventoryItemQuantity(item.itemID, 1, { removeContents: true });
  if (!consumed || consumed.success !== true) {
    try { pilots().forget(where.characterID, schematic.family, schematic.tier); } catch (error) {
      g().game().log(`could not take back a schematic learned by character ${where.characterID}: ${error && error.message}`);
    }
    refuse(`The ${schematic.name} could not be used.`);
  }
  g().game().sync(session, (consumed.data && consumed.data.changes) || []);
  const family = catalogue().family(schematic.family);
  return {
    ok: true,
    message: `You have learned the ${schematic.name}, and can now apply it to ${family.works || listText(kindWords(family.groupIDs))}.`,
  };
}

function book(session) {
  const where = g().sessionInfo(session);
  const known = pilots().known(where.characterID);
  const cat = catalogue().current();
  // A family for another mod's modules is left out where the server has none of them.
  const families = cat.families.filter((family) => family.active !== false).map((family) => {
    const tiers = Array.isArray(known[family.key]) ? known[family.key] : [];
    return {
      family: family.key, name: family.name, kind: family.kind, tiers,
      groups: family.groupIDs.map((groupID) => ({ groupID, name: g().game().groupName(groupID) || `Group ${groupID}`, word: (KIND_WORDS.get(toInt(groupID)) || {}).many || "" })),
      // A family that works on most modules says so in the catalogue's `works`, not in a list of twenty kinds.
      works: family.works || listText(kindWords(family.groupIDs)),
      stats: family.stats.map((stat) => {
        const attr = toInt(stat.attr);
        // Read for the family's own modules, so a painter's signature radius counts as a gain.
        const good = attr ? engine().goodOf(cat, attr, family.groupIDs.find((groupID) => {
          const entry = cat.attributes[String(attr)];
          return entry && entry.groups && entry.groups[String(groupID)] !== undefined;
        })) : -1;
        // A main-function entry is a cost unless it is a `gain`; a drawback entry is a cost unless it shrinks.
        const benefit = stat.main ? Boolean(stat.gain) : stat.penalty ? Boolean(stat.shrink) : Number(stat.step) * good > 0;
        const fromTier = toInt(stat.fromTier) || 1;
        // The change one full application makes at each tier, as a signed fraction of the
        // module's own value (a main-function entry is unsigned, since its direction depends on
        // the module), or null at the tiers that do not change this stat.
        const steps = [1, 2, 3, 4, 5].map((tier) => {
          if (tier < fromTier) return null;
          const scale = Number(((benefit ? cat.tiers.stepScale : cat.tiers.costScale || cat.tiers.stepScale) || [])[tier - 1]) || 1;
          const step = (stat.main || stat.penalty ? Math.abs(Number(stat.step) || 0) : Number(stat.step) || 0) * scale;
          return Math.round(step * 1e6) / 1e6;
        });
        return {
          attr, main: Boolean(stat.main), penalty: Boolean(stat.penalty), optional: Boolean(stat.optional), fromTier, steps, benefit,
          name: stat.main ? "Main function" : stat.penalty ? "Drawback" : (cat.attributes[String(attr)] || {}).name || `Attribute ${attr}`,
        };
      }),
      // What one application takes at each tier, for a module of size 1. Salvage and minerals
      // are multiplied by the module's size (`sizes`); spare modules are not.
      materials: [1, 2, 3, 4, 5].map((tier) => {
        const needs = engine().componentsOf(family, tier, 1, cat);
        return {
          tier, items: needs.items.map((need) => ({ typeID: need.typeID, name: typeName(need.typeID), quantity: need.quantity })), spare: needs.spare,
          slots: needs.slots.map((slot) => ({ key: slot.key, name: slot.name, rule: slot.rule, quantity: slot.quantity, typeID: sampleOf(slot.groups) })),
        };
      }),
      descriptions: [1, 2, 3, 4, 5].map((tier) => {
        try {
          // The paragraph about this family; the rest of the item description is the same on every schematic.
          return layer().description(family, tier, cat).split("\n\n")[0];
        } catch (_) {
          return "";
        }
      }),
      schematics: family.schematics.map((entry) => ({ typeID: entry.typeID, tier: entry.tier, name: entry.name })),
    };
  });
  return {
    families,
    // The kinds in market order, so the book groups its families the way the market does.
    kinds: layer().KINDS.map((kind) => ({ key: kind.key, name: kind.market })),
    ceilings: cat.tiers.ceilings || [],
    stepScale: cat.tiers.stepScale || [],
    // Module sizes as the materials scale with them, smallest first.
    sizes: [...new Set(Object.values((cat.sizes || {}).chargeSize || {}).map(Number))].sort((a, b) => a - b),
    knownCount: families.reduce((sum, family) => sum + family.tiers.length, 0),
  };
}

// What the client lays over a modified module's type.
function valuesOf(item, record) {
  const base = g().game().baseAttributes(item.typeID);
  return {
    typeID: toInt(item.typeID),
    attributes: engine().attributesOf(record, base),
    base: Object.fromEntries(Object.keys(record.deltas || {}).map((attr) => [attr, Number(base[attr]) || 0])),
    applied: record.applied || {},
    by: toInt(record.by),
    count: toInt(record.count),
  };
}

// The values for the items the client asks about, whoever owns them (a module in a contract, on
// another pilot's ship or still in an NPC wreck shows its changes too).
function attributes(itemIDs) {
  const out = {};
  const store = g().game().itemStore();
  for (const raw of Array.isArray(itemIDs) ? itemIDs : []) {
    const itemID = toInt(raw);
    const wreckItem = typeof g().game().wreckItem === "function" ? g().game().wreckItem : () => null;
    const item = store.findItemById(itemID) || wreckItem(itemID);
    const record = item && g().recordOf(item);
    if (record) out[String(itemID)] = valuesOf({ ...item, itemID }, record);
  }
  return { items: out };
}

// Every modified module the pilot owns, which the client fetches at login and after moving, and
// every module group a family works on (the matcher's, so the menu entry follows catalogue.json
// without a client patch).
function mine(session) {
  const where = g().sessionInfo(session);
  const out = {};
  const groups = catalogue().moduleGroups();
  if (!where.characterID) return { items: out, groups };
  const store = g().game().itemStore();
  for (const item of store.listCharacterItems(where.characterID, { categoryID: 7 }) || []) {
    const record = g().recordOf(item);
    if (record) out[String(item.itemID)] = valuesOf(item, record);
  }
  return { items: out, groups };
}

module.exports = { info, apply, learn, book, attributes, mine, valuesOf, Refusal, refusalText, KIND_WORDS, chooseSpares, choicesOf };
