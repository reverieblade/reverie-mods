"use strict";

// Reverie Salvage (README.md, "Reclamation missiles"): missiles with a capture
// warhead, one for each Tech I missile class, loaded in the ordinary launchers.
// A reclamation missile fired at a locked wreck does no damage to it on impact.
// The warhead anchors itself and works a share of the wreck's hull loose over
// its work time (captureSeconds), while the wreck's damage climbs, as a survey
// probe's flight ends in data. When the time is up, the alloys freed from that
// share of the hull and a share of the wreck's salvage parts are left in a
// Reclamation Canister beside the wreck for the pilot to collect. Nothing goes
// to the ship. When the hull is used up the wreck goes, as it does under a
// cutter, and its own cargo is left for looting (reclamationCaptures.js).
//
// The capture is crude next to a careful hull cut: it reaches less of the
// hull's metal and breaks some of the parts. Its range is the trade. The type
// layer (defs/layer.js) makes the charges from CCP's Scourge missiles of each
// class, with the damage taken off, so they keep their launcher group, skills,
// flight and explosion numbers.

// A capture is a three-band cutting profile (cuttingLaserCatalog.PROFILES) in
// all but its HP, which is taken per hit instead of per cycle:
//   hpPerHit       wreck HP one hit breaks away at no skill (Salvaging adds 5% a
//                  level, as it does for the cutters)
//   commonReach, midReach, rareReach
//                  the share of the hull's plating, middle and core minerals a
//                  capture frees as alloys
//   partsFactor    the wreck's salvage parts roll, times this, when a capture is
//                  the first thing to work the wreck (a careful cut keeps 1.25)
const CAPTURE = Object.freeze({
  key: "capture",
  commonReach: 0.45,
  midReach: 0.3,
  rareReach: 0.1,
  partsFactor: 0.6,
});

// A rocket takes a frigate wreck in one hit (its floor is 655 HP) and a light
// missile a destroyer's (1000); a torpedo takes a battleship wreck (a Tempest
// is about 25,000 HP) in three or four. captureSeconds is how long the warhead
// works the wreck before the haul reaches the ship (EVEJS_CAPTURE_TIME scales it).
const CLASSES = Object.freeze([
  Object.freeze({
    key: "rocket", typeID: 992800, blueprintTypeID: 992810,
    templateTypeID: 266, templateBlueprintTypeID: 1220, hpPerHit: 700, captureSeconds: 10,
    name: "Reclamation Rocket",
    description:
      "A small rocket fitted with a capture warhead. On impact the warhead anchors itself to a wreck and spends " +
      "several seconds cutting plating and salvage loose, then seals what it has recovered in a canister beside the wreck for the pilot to collect." +
      "\n\nNote: This rocket can only be fired at a wreck, and does no damage.",
  }),
  Object.freeze({
    key: "light", typeID: 992801, blueprintTypeID: 992811,
    templateTypeID: 210, templateBlueprintTypeID: 811, hpPerHit: 1000, captureSeconds: 12,
    name: "Reclamation Light Missile",
    description:
      "A light missile fitted with a capture warhead. It reaches much farther than a rocket, which lets a pilot " +
      "recover salvage from wrecks that lie well outside the reach of a tractor beam." +
      "\n\nNote: This missile can only be fired at a wreck, and does no damage.",
  }),
  Object.freeze({
    key: "heavyAssault", typeID: 992802, blueprintTypeID: 992812,
    templateTypeID: 20307, templateBlueprintTypeID: 26762, hpPerHit: 2000, captureSeconds: 15,
    name: "Reclamation Heavy Assault Missile",
    description:
      "A capture warhead designed for use with heavy assault launchers. Heavy assault missiles can be fired " +
      "at a greater rate than heavy missiles, at the expense of effective range." +
      "\n\nNote: This missile can only be fired at a wreck, and does no damage.",
  }),
  Object.freeze({
    key: "heavy", typeID: 992803, blueprintTypeID: 992813,
    templateTypeID: 209, templateBlueprintTypeID: 810, hpPerHit: 2500, captureSeconds: 20,
    name: "Reclamation Heavy Missile",
    description:
      "A heavy missile fitted with a capture warhead that is large enough to work a cruiser wreck apart " +
      "in a few hits, leaving the plating and salvage it recovers in a canister beside the wreck." +
      "\n\nNote: This missile can only be fired at a wreck, and does no damage.",
  }),
  Object.freeze({
    key: "cruise", typeID: 992804, blueprintTypeID: 992814,
    templateTypeID: 203, templateBlueprintTypeID: 804, hpPerHit: 6000, captureSeconds: 25,
    name: "Reclamation Cruise Missile",
    description:
      "A long-range missile fitted with a capture warhead, built for salvage crews who would rather work " +
      "a battlefield's wrecks apart from a safe distance and fly in for the canisters once it is quiet." +
      "\n\nNote: This missile can only be fired at a wreck, and does no damage.",
  }),
  Object.freeze({
    key: "torpedo", typeID: 992805, blueprintTypeID: 992815,
    templateTypeID: 267, templateBlueprintTypeID: 1221, hpPerHit: 8000, captureSeconds: 30,
    name: "Reclamation Torpedo",
    description:
      "An ultra-heavy capture torpedo. While it is a slow projectile and its warhead needs some time to do its work, " +
      "a single torpedo can recover a large share of a battleship wreck." +
      "\n\nNote: This torpedo can only be fired at a wreck, and does no damage.",
  }),
]);

// Tech II: two sidegrades of each class, copied from the Scourge Tech II missiles so they keep
// those missiles' flight, skills and launcher, and invented from the Tech I reclamation
// blueprints as the Scourge ones are from theirs. A heavy warhead (Fury, Rage) takes a larger
// bite of the wreck with every hit and wastes more of it; a fine one (Precision, Javelin) takes a
// smaller bite, works longer and frees more metal and parts.
const STYLES = Object.freeze({
  heavy: Object.freeze({ hpFactor: 1.6, timeFactor: 1, commonReach: 0.34, midReach: 0.22, rareReach: 0.06, partsFactor: 0.4 }),
  fine: Object.freeze({ hpFactor: 0.7, timeFactor: 1.3, commonReach: 0.6, midReach: 0.45, rareReach: 0.2, partsFactor: 0.85 }),
});

const NOUN = Object.freeze({ rocket: "rocket", torpedo: "torpedo" });
const noteFor = (parent) => `\n\nNote: This ${NOUN[parent.key] || "missile"} can only be fired at a wreck, and does no damage.`;
const firstParagraph = (parent) => parent.description.split("\n")[0];

const TEXT = Object.freeze({
  heavy: (parent) =>
    `A modified version of the ${parent.name}. Its heavier capture warhead tears a much larger share of a wreck ` +
    "loose with every hit, but it works so roughly that more of the hull's metal is lost and more of the salvage is broken.",
  fine: (parent) =>
    `A modified version of the ${parent.name}. Its finer capture warhead takes a smaller share of a wreck with each ` +
    "hit and needs longer to work it, but it frees more of the hull's metal as alloys and breaks far less of the salvage.",
  javelin: (parent) =>
    `A modified version of the ${parent.name}. It can reach higher velocity than the ${parent.name}, and its finer ` +
    "capture warhead takes a smaller share of a wreck with each hit, freeing more of the hull's metal as alloys and " +
    "breaking far less of the salvage.",
});

// [parent class, prefix, style, text, typeID, blueprintTypeID, Scourge template, its blueprint]
const VARIANT_ROWS = [
  ["rocket", "Rage", "heavy", "heavy", 992830, 992850, 24471, 24472],
  ["rocket", "Javelin", "fine", "javelin", 992831, 992851, 24477, 24605],
  ["light", "Fury", "heavy", "heavy", 992832, 992852, 24495, 24496],
  ["light", "Precision", "fine", "fine", 992833, 992853, 24501, 24502],
  ["heavyAssault", "Rage", "heavy", "heavy", 992834, 992854, 2679, 2680],
  ["heavyAssault", "Javelin", "fine", "javelin", 992835, 992855, 24492, 24614],
  ["heavy", "Fury", "heavy", "heavy", 992836, 992856, 2629, 2630],
  ["heavy", "Precision", "fine", "fine", 992837, 992857, 24513, 24514],
  ["cruise", "Fury", "heavy", "heavy", 992838, 992858, 24533, 24534],
  ["cruise", "Precision", "fine", "fine", 992839, 992859, 24541, 24542],
  ["torpedo", "Rage", "heavy", "heavy", 992840, 992860, 24521, 24522],
  ["torpedo", "Javelin", "fine", "javelin", 992841, 992861, 24529, 24530],
];

const VARIANTS = Object.freeze(VARIANT_ROWS.map(([parentKey, prefix, style, text, typeID, blueprintTypeID, templateTypeID, templateBlueprintTypeID]) => {
  const parent = CLASSES.find((entry) => entry.key === parentKey);
  const factors = STYLES[style];
  return Object.freeze({
    key: `${parentKey}${prefix}`, parent: parentKey, style, techLevel: 2,
    typeID, blueprintTypeID, templateTypeID, templateBlueprintTypeID,
    hpPerHit: Math.round(parent.hpPerHit * factors.hpFactor),
    captureSeconds: Math.round(parent.captureSeconds * factors.timeFactor),
    name: parent.name.replace("Reclamation ", `Reclamation ${prefix} `),
    description: `${firstParagraph(parent)}\n\n${TEXT[text](parent)}${noteFor(parent)}`,
  });
}));

// The canister a capture leaves, a copy of Cargo Container in its group.
const CANISTER = Object.freeze({
  typeID: 992820,
  templateTypeID: 23, // Cargo Container
  name: "Reclamation Canister",
  description:
    "A shell of hardened binding foam left behind by a capture warhead, holding the plating and salvage that the " +
    "warhead recovered from a wreck. The foam keeps the contents together until the pilot who fired the warhead " +
    "comes to open the canister or pulls it in with a tractor beam.",
});

// Every charge, Tech I first.
const ALL = Object.freeze([...CLASSES, ...VARIANTS]);
const BY_TYPE = new Map(ALL.map((entry) => [entry.typeID, entry]));

function classForType(typeID) {
  return BY_TYPE.get(Number(typeID)) || null;
}

function isReclamationCharge(typeID) {
  return BY_TYPE.has(Number(typeID));
}

// The cutting profile one hit of this charge works the wreck with.
function profileForCharge(typeID) {
  const entry = classForType(typeID);
  if (!entry) return null;
  const style = entry.style ? STYLES[entry.style] : null;
  const reach = style
    ? { commonReach: style.commonReach, midReach: style.midReach, rareReach: style.rareReach, partsFactor: style.partsFactor }
    : {};
  return { ...CAPTURE, ...reach, hpPerHit: entry.hpPerHit, captureSeconds: entry.captureSeconds, charge: entry.key };
}

module.exports = { CAPTURE, CLASSES, VARIANTS, STYLES, ALL, CANISTER, classForType, isReclamationCharge, profileForCharge };
