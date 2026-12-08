"use strict";

// The rules for pirates in asteroid belts, as EVE has them (doc/REVERIE_SPAWNS.md gives the
// sources). Everything here is plain data and arithmetic, so the test runs it without a game.
//
//   security    EVE decides by the security a pilot sees, which is the true security rounded to
//               one decimal (and anything between 0 and 0.05 shown as 0.1).
//   tiers       no belt pirates at 0.9 and 1.0, frigates only in the rest of high security,
//               cruisers and now and then a battleship in low security, battleships with
//               frigate escorts in null security.
//   regions     the pirates of the five regions the game has under the wrong flag.

function shownSecurity(trueSecurity) {
  const value = Number(trueSecurity);
  if (!Number.isFinite(value)) return 0;
  if (value > 0 && value < 0.05) return 0.1;
  return Math.round(value * 10) / 10 + 0; // + 0 turns -0 into 0
}

// Highest first. `from` is the lowest shown security a tier covers.
const TIERS = Object.freeze([
  Object.freeze({ id: "none", from: 0.9, band: "highsec", none: true }),
  Object.freeze({ id: "high-upper", from: 0.7, band: "highsec", minCount: 1, maxCount: 2, hullWeights: Object.freeze({ frigate: 1 }) }),
  Object.freeze({ id: "high-lower", from: 0.5, band: "highsec", minCount: 1, maxCount: 3, hullWeights: Object.freeze({ frigate: 1 }) }),
  Object.freeze({ id: "low-upper", from: 0.3, band: "lowsec", minCount: 2, maxCount: 3, hullWeights: Object.freeze({ frigate: 6, destroyer: 4, cruiser: 5, battlecruiser: 1 }) }),
  Object.freeze({ id: "low-lower", from: 0.1, band: "lowsec", minCount: 2, maxCount: 4, hullWeights: Object.freeze({ destroyer: 3, cruiser: 6, battlecruiser: 4, battleship: 1 }) }),
  Object.freeze({ id: "null-upper", from: -0.4, band: "nullsec", minCount: 3, maxCount: 4, hullWeights: Object.freeze({ frigate: 2, cruiser: 5, battlecruiser: 4, battleship: 3 }) }),
  Object.freeze({ id: "null-lower", from: -Infinity, band: "nullsec", minCount: 3, maxCount: 5, hullWeights: Object.freeze({ frigate: 2, cruiser: 3, battlecruiser: 4, battleship: 6 }) }),
]);

function tierFor(trueSecurity) {
  const shown = shownSecurity(trueSecurity);
  return TIERS.find((tier) => shown >= tier.from) || TIERS[TIERS.length - 1];
}

// Region -> the pirates Dotlan's region table lists there, for the regions where the game's own
// table differs.
const REGION_PIRATES = Object.freeze({
  10000031: "angels", // Impass
  10000046: "serpentis", // Fade
  10000052: "blood", // Kador
  10000056: "angels", // Feythabolis
  10000067: "blood", // Genesis
});

// A faction commander is "slightly stronger than normal belt rats for the given area" (EVE
// University, "Belt rat"), so it flies a hull the system's ordinary pirates fly. The game picks a
// commander from the whole pool, battleships included, whatever the system.
const COMMANDER_POOLS = Object.freeze({
  blood: "dark blood",
  sanshas: "true sansha",
  serpentis: "shadow serpentis",
  angels: "domination",
  guristas: "dread guristas",
});

const HULLS = Object.freeze(["battleship", "battlecruiser", "cruiser", "destroyer", "frigate"]);

// The hull class a profile names, read the way the game reads it (beltRatRuntime
// profileMatchesHullClass). -> one of HULLS, or null.
function hullOf(profile) {
  if (!profile || typeof profile !== "object") return null;
  const text = [profile.profileID, profile.sourceProfileName || profile.name, profile.description, profile.sourceShipNameTemplate || profile.shipNameTemplate,
    ...(Array.isArray(profile.aliases) ? profile.aliases : [])]
    .join(" ").toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ");
  if (/(^|[^a-z])battle ?cruiser([^a-z]|$)/.test(text)) return "battlecruiser";
  for (const hull of HULLS) {
    if (hull !== "battlecruiser" && new RegExp(`(^|[^a-z])${hull}([^a-z]|$)`).test(text)) return hull;
  }
  return null;
}

function allowedHulls(tier) {
  return new Set(Object.entries((tier && tier.hullWeights) || {}).filter(([, weight]) => weight > 0).map(([hull]) => hull));
}

// What one belt check should do in a system.
//   -> { none: true } or { tier, minCount, maxCount, hullWeights, factionKey, skipSpecials }
// `resolution` is the game's own answer for the system's pirates ({ source, regionID }). A system
// a pirate faction holds keeps that faction; only an answer taken from the region is corrected.
function planFor({ trueSecurity, resolution, highSecSpecials }) {
  const tier = tierFor(trueSecurity);
  if (tier.none) return { none: true, tier: tier.id };
  const fromRegion = resolution && resolution.source === "region";
  const factionKey = fromRegion ? REGION_PIRATES[Number(resolution.regionID)] || null : null;
  return {
    none: false,
    tier: tier.id,
    minCount: tier.minCount,
    maxCount: tier.maxCount,
    hullWeights: tier.hullWeights,
    commanderHulls: allowedHulls(tier),
    factionKey,
    skipSpecials: tier.band === "highsec" && highSecSpecials !== true,
  };
}

module.exports = { shownSecurity, TIERS, tierFor, REGION_PIRATES, COMMANDER_POOLS, HULLS, hullOf, allowedHulls, planFor };
