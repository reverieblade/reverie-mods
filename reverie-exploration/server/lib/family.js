"use strict";

// Reverie's Exploration: every type the mod adds, from one table, so the server and the client
// patch (defs/layer.js) agree.
//
//   probes       six survey probes, charges cloned from Quest Survey Probe I (18626). They keep
//                its group (492), so every Survey Probe Launcher takes them and the game's own
//                survey probe runtime launches and flies them. What one finds when it arrives is
//                decided by server/lib/probes.js and surveys.js.
//   data         six kinds of survey data, commodities cloned from Interstellar Navigation Logs
//                (56708), in a market group of their own under Trade Goods. Reverie's Data
//                counts them as data and has NPC stations bid for them.
//   launcher     the Expedition Survey Probe Launcher I, a copy of Survey Probe Launcher I (33270,
//                group 1226) with a frigate's fitting cost, which also takes Core Scanner Probes.
//   blueprints   one for each probe (cloned from 32839) and one for the launcher (from 33271).
//
// Only ever append to PROBES and DATA once a client has been patched: probe = 997_000 + index,
// data = 997_100 + index, probe blueprint = 997_500 + index.

const FIRST_PROBE_TYPE_ID = 997_000;
const FIRST_DATA_TYPE_ID = 997_100;
const FIRST_LAUNCHER_TYPE_ID = 997_200;
const FIRST_BLUEPRINT_TYPE_ID = 997_500;
const FIRST_LAUNCHER_BLUEPRINT_TYPE_ID = 997_600;
const TYPE_RANGE = Object.freeze([997_000, 997_999]);

const PROBE_CLONE_SOURCE = 18626; // Quest Survey Probe I
const DATA_CLONE_SOURCE = 56708; // Interstellar Navigation Logs: a commodity with no dogma
const PROBE_CLONE_BLUEPRINT = 32839; // Quest Survey Probe I Blueprint
const LAUNCHER_CLONE_SOURCE = 33270; // Survey Probe Launcher I
const LAUNCHER_CLONE_BLUEPRINT = 33271; // Survey Probe Launcher I Blueprint
const AU = 149_597_870_700;

const GROUP = Object.freeze({ surveyProbe: 492, surveyProbeLauncher: 1226, scannerProbe: 479 });
const ATTR = Object.freeze({
  power: 30,
  cpu: 50,
  requiredSkill1: 182,
  requiredSkill2: 183,
  requiredSkill1Level: 277,
  requiredSkill2Level: 278,
  explosionDelay: 281, // the flight: how long until the probe reports, ms
  chargeGroup1: 604, // the stock launcher takes survey probes through chargeGroup2 (605)
  maxScanRange: 2697, // how far along the ship's heading the probe reaches, m
});
const SKILL = Object.freeze({ astrometrics: 3412, survey: 3551, industry: 3380 });

// Every core probe is 0.1 m3 and every combat probe 1 m3, which is also how CCP's Core Probe
// Launcher keeps combat probes out.
const CORE_SCANNER_PROBE_MAX_VOLUME = 0.1;

const MARKET_GROUPS = Object.freeze({
  probes: Object.freeze({ marketGroupID: 1200 }), // Survey Probes
  probeBlueprints: Object.freeze({ marketGroupID: 1521 }),
  launchers: Object.freeze({ marketGroupID: 1717 }),
  launcherBlueprints: Object.freeze({ marketGroupID: 1716 }),
  data: Object.freeze({
    marketGroupID: 990_126, parentGroupID: 19, templateMarketGroupID: 20, name: "Survey Data",
    description: "Surveys of planets, stars, asteroid belts and other bodies returned by survey probes.",
  }),
});

// Icons of the mod's own: each probe is CCP's probe charge with glass of the kind's colour, and
// its data is a holo slate of the same colour with a picture of what was surveyed. Each takes an
// icon ID and a sheet cell that nothing else uses.
// The client patch replaces the image file behind each ID, so each ID is one the client's icon
// table holds, whose image the client ships, that no type, group or attribute in the SDE uses,
// that shares its image with no used icon and that no other Reverie mod claims (checked against
// the SDE's icons.jsonl, every mod's claims and the client's resource index on 2026-12-08).
const icon = (iconID, sheet, file) => Object.freeze({ iconID, resource: `res:/ui/texture/icons/${sheet}.png`, file: `client/assets/${file}` });
const ICONS = Object.freeze({
  planetary: Object.freeze({ probe: icon(1163, "27_64_11", "probe_planetary.png"), data: icon(2654, "48_64_16", "survey_planetary.png") }),
  geological: Object.freeze({ probe: icon(1169, "27_64_15", "probe_geological.png"), data: icon(2693, "51_64_7", "survey_geological.png") }),
  cryogenic: Object.freeze({ probe: icon(1170, "27_64_14", "probe_cryogenic.png"), data: icon(2835, "52_64_9", "survey_cryogenic.png") }),
  gas: Object.freeze({ probe: icon(1463, "25_64_9", "probe_gas.png"), data: icon(3949, "95_64_7", "survey_gas.png") }),
  stellar: Object.freeze({ probe: icon(1464, "25_64_10", "probe_stellar.png"), data: icon(3954, "95_64_15", "survey_stellar.png") }),
  astrometric: Object.freeze({ probe: icon(2562, "12_64_3", "probe_astrometric.png"), data: icon(10152, "100_64_7", "survey_astrometric.png") }),
  // The rarer kinds of data have no probe of their own (checked the same way on 2026-12-10).
  xenobiological: Object.freeze({ data: icon(93, "3_64_15", "survey_xenobiological.png") }),
  archaeological: Object.freeze({ data: icon(95, "3_64_14", "survey_archaeological.png") }),
  anomaly: Object.freeze({ data: icon(1667, "4_64_5", "survey_anomaly.png") }),
  sleeper: Object.freeze({ data: icon(10154, "100_64_12", "survey_sleeper.png") }),
  conduit: Object.freeze({ data: icon(21600, "127_64_6", "survey_conduit.png") }),
});
const icons = () => Object.values(ICONS).flatMap((pair) => [pair.probe, pair.data]).filter(Boolean);

// What each probe surveys and how. `subject`: planet, star, system (the astrometric fix), or a
// field of `fieldKind` (belt, ice, gas). `delayMs` is the flight and `rangeM` the reach; both
// are the probe's attributes, which the game's launch reads.
const ORIGIN = "Sanctuary, the research arm of the Sisters of EVE, designed the probe for its own survey expeditions and later licensed the design to independent capsuleers. The survey it returns is written to the launching ship's Data Storage.";
const PROBE_RULE = "Can be launched from Survey Probe Launchers.\nThe probe is lost if the ship leaves the system before the survey is finished.";
const once = (what) => `Each pilot can survey a given ${what} only once.`;
const PROBES = Object.freeze([
  {
    key: "planetary", name: "Planetary Survey Probe I", subject: "planet", what: "planet",
    delayMs: 90_000, rangeM: 100_000_000, basePrice: 12_000,
    description: [
      "The planetary survey probe is launched in the direction of a nearby planet, where it settles into a low orbit and broadcasts back a survey of the world's surface, atmosphere and interior.",
      ORIGIN,
      [PROBE_RULE, "The probe surveys the first planet along the direction the ship is facing when it is launched.", once("planet")].join("\n"),
    ].join("\n\n"),
  },
  {
    key: "geological", name: "Geological Survey Probe I", subject: "field", fieldKind: "belt", what: "asteroid belt",
    delayMs: 45_000, rangeM: 5_000_000, basePrice: 8_000,
    description: [
      "The geological survey probe is launched toward a nearby asteroid belt, where it passes among the rocks and broadcasts back their size, density and composition.",
      ORIGIN,
      [PROBE_RULE, "The probe surveys the asteroid belt closest to the direction the ship is facing when it is launched.", once("asteroid belt")].join("\n"),
    ].join("\n\n"),
  },
  {
    key: "cryogenic", name: "Cryogenic Survey Probe I", subject: "field", fieldKind: "ice", what: "ice field",
    delayMs: 45_000, rangeM: 5_000_000, basePrice: 9_000,
    description: [
      "The cryogenic survey probe is launched toward a nearby ice field, where it samples the chunks and broadcasts back the isotopes and other volatiles they hold.",
      ORIGIN,
      [PROBE_RULE, "The probe surveys the ice field closest to the direction the ship is facing when it is launched.", once("ice field")].join("\n"),
    ].join("\n\n"),
  },
  {
    key: "gas", name: "Gas Cloud Survey Probe I", subject: "field", fieldKind: "gas", what: "gas cloud",
    delayMs: 45_000, rangeM: 5_000_000, basePrice: 9_000,
    description: [
      "The gas cloud survey probe is launched toward a nearby gas cloud, where it drifts through the cloud and broadcasts back its composition and density.",
      ORIGIN,
      [PROBE_RULE, "The probe surveys the gas cloud closest to the direction the ship is facing when it is launched.", once("gas cloud")].join("\n"),
    ].join("\n\n"),
  },
  {
    key: "stellar", name: "Stellar Survey Probe I", subject: "star", what: "star",
    delayMs: 120_000, rangeM: Math.round(2 * AU), basePrice: 15_000,
    description: [
      "The stellar survey probe is launched toward the star of a system and records its light, mass and activity for as long as its shielding holds out against the heat.",
      ORIGIN,
      [PROBE_RULE, "The probe surveys the star when the ship is facing it and is close enough when the probe is launched.", once("star")].join("\n"),
    ].join("\n\n"),
  },
  {
    key: "astrometric", name: "Astrometric Survey Probe I", subject: "system", what: "system",
    delayMs: 180_000, rangeM: Math.round(10 * AU), basePrice: 20_000,
    description: [
      "The astrometric survey probe flies a long baseline away from the ship and measures the positions of the surrounding stars from both ends of it, which fixes the place of the system it was launched in among its neighbours more precisely than any chart on public record.",
      ORIGIN,
      [PROBE_RULE, "The probe can be launched in any direction from anywhere in a system.", once("system")].join("\n"),
    ].join("\n\n"),
  },
]);

// The probes school stations sell beside the launcher (defs/layer.js): the ones whose subject
// every system has in plain sight. Ice fields and gas clouds have to be found first, so their
// probes are left to be built.
const SCHOOL_PROBES = Object.freeze(["planetary", "geological", "stellar", "astrometric"]);

// The data, one kind per probe (same order). `bid`: what NPC stations pay for a unit unless the
// settings say otherwise (server/defaults.json "bids").
const DATA = Object.freeze([
  {
    key: "planetary", name: "Planetary Survey Data", bid: 6_000,
    description: "A planetary survey broadcast by a probe from low orbit, recording a world's surface, atmosphere and interior in enough detail to plan a landing or an extraction. Colonial developers and the cartographic offices of every empire keep their records of the cluster's planets current with surveys like this one, and they pay independent pilots for each world that has not yet been sent to them.",
  },
  {
    key: "geological", name: "Geological Survey Data", bid: 5_000,
    description: "A geological survey of an asteroid belt, recording the size, density and composition of its rocks and the ore each is likely to hold. Belts are mined out and replenished constantly, so mining corporations and refineries buy fresh surveys wherever they are offered, since a well documented belt is the first thing any mining operation needs.",
  },
  {
    key: "cryogenic", name: "Cryogenic Survey Data", bid: 6_000,
    description: "A survey of an ice field, recording the isotopes and other volatiles locked in its chunks and how deep the deposits run. Ice is what keeps capital ships and starbases fuelled, and the corporations that trade in fuel pay well for any survey that shows them where the next field can be worked.",
  },
  {
    key: "gas", name: "Gas Cloud Survey Data", bid: 6_000,
    description: "A spectrographic survey of an interstellar gas cloud, recording its composition, its density and the way it drifts. The gases harvested from such clouds go into boosters and advanced polymers, and both the pharmaceutical houses and the reaction industry buy every survey that could lead them to a new source.",
  },
  {
    key: "stellar", name: "Stellar Survey Data", bid: 8_000,
    description: "A record of a star's light, mass and activity, broadcast by a probe on its way into the star. Stellar observatories have paid closely for such records ever since stars across the cluster began to behave in ways their models could not explain, and a survey of an unusual star is worth considerably more to them than one of an ordinary sun.",
  },
  {
    key: "astrometric", name: "Astrometric Survey Data", bid: 10_000,
    description: "An astrometric fix taken by a probe along a long baseline, recording where a system lies among the stars around it. Stargate engineers and the navigation bureaus of the empires depend on fixes like this to keep their charts true, and they are especially eager for fixes taken in wormhole space, where almost nothing has been charted at all.",
  },
  // The rarer kinds, which no probe records by itself. A planetary survey writes the first three
  // when the planet has the feature (traits.js), and any survey in wormhole space or in Pochven
  // may write one of the last two (space.js).
  {
    key: "xenobiological", name: "Xenobiological Survey Data", bid: 20_000,
    description: "A survey of life that owes nothing to human settlement, recorded by a probe above a world with a native biosphere or with an ocean sealed beneath its crust. Very few planets in the cluster carry life that arrived before the colonists did, and the biotechnology firms and university faculties that study such worlds compete with one another for every new record of one.",
  },
  {
    key: "archaeological", name: "Archaeological Survey Data", bid: 40_000,
    description: "A survey of ruins on a planet's surface or of wreckage left in its orbit, recorded in enough detail for an expedition to know where to begin digging. The remains of the civilisations that came before the empires are scattered thinly across the cluster, and the archaeological societies and private collectors who search for them will pay a great deal to learn of a site before their rivals do.",
  },
  {
    key: "anomaly", name: "Anomaly Survey Data", bid: 75_000,
    description: "A record of something a survey probe found on a planet and could not explain, such as a signal that falls silent when it is approached or a structure made of no material the probe could name. The Sisters of EVE and the intelligence services of every empire buy records like this one at whatever price is asked, and none of them has ever said what becomes of the worlds that the records describe.",
  },
  {
    key: "sleeper", name: "Sleeper Survey Data", bid: 30_000,
    description: "A record of Sleeper construction that a survey probe passed on its way through a wormhole system, with the position, the size and the power readings of whatever it found there. The Sleepers left their enclaves throughout Anoikis and their drones still guard most of them, so the researchers who study that lost civilisation depend on passing probes for their first sight of a site, and they pay accordingly.",
  },
  {
    key: "conduit", name: "Conduit Survey Data", bid: 45_000,
    description: "A record of Triglavian structures that a survey probe passed in Pochven, taken while the probe was still able to transmit. The Triglavian Collective tolerates few visitors in the systems it took from the empires, and what little is known of the conduits and stellar works it has built there comes from records like this one, which EDENCOM's analysts and the Sisters of EVE both buy.",
  },
]);

// The kinds of data that are worth a pilot's journey: [key, ...].
const RARE_DATA = Object.freeze(["xenobiological", "archaeological", "anomaly", "sleeper", "conduit"]);

// The stock Survey Probe Launcher I needs 220 tf, which no frigate can spare. Ours is a copy in
// the same group, so the game's launch code and the one-launcher-per-ship rule apply unchanged.
const LAUNCHERS = Object.freeze([
  {
    key: "expedition", name: "Expedition Survey Probe Launcher I", cpu: 25, power: 1, basePrice: 40_000,
    description: [
      "Launcher for <a href=showinfo:18635>Survey Probes</a>, built by Sanctuary for the frigates that the Sisters of EVE send on survey expeditions, which cannot spare the processing power that a standard survey probe launcher demands.",
      "Sanctuary's engineers also widened its loading rails so that the same launcher fires <a href=showinfo:30013>Core Scanner Probes</a>, sparing an expedition pilot the second launcher a scan would otherwise need.",
      "Note: Only one survey probe launcher can be fitted per ship.",
    ].join("\n\n"),
  },
]);

const freezeAll = (list) => Object.freeze(list.map((entry) => Object.freeze(entry)));

let builtProbes = null;
function probes() {
  if (!builtProbes) {
    builtProbes = freezeAll(PROBES.map((def, index) => ({
      typeID: FIRST_PROBE_TYPE_ID + index,
      key: def.key,
      name: def.name,
      description: def.description,
      cloneFrom: PROBE_CLONE_SOURCE,
      basePrice: def.basePrice,
      icon: ICONS[def.key].probe,
      marketGroupID: MARKET_GROUPS.probes.marketGroupID,
      subject: def.subject,
      fieldKind: def.fieldKind || null,
      what: def.what,
      rangeM: def.rangeM,
      delayMs: def.delayMs,
      skills: [[SKILL.astrometrics, 1], [SKILL.survey, 1]],
      attributes: {
        [ATTR.explosionDelay]: def.delayMs,
        [ATTR.maxScanRange]: def.rangeM,
        [ATTR.requiredSkill1]: SKILL.astrometrics,
        [ATTR.requiredSkill1Level]: 1,
        [ATTR.requiredSkill2]: SKILL.survey,
        [ATTR.requiredSkill2Level]: 1,
      },
    })));
  }
  return builtProbes;
}

let builtData = null;
function dataTypes() {
  if (!builtData) {
    builtData = freezeAll(DATA.map((def, index) => ({
      typeID: FIRST_DATA_TYPE_ID + index,
      key: def.key,
      name: def.name,
      description: def.description,
      cloneFrom: DATA_CLONE_SOURCE,
      icon: ICONS[def.key].data,
      bid: def.bid,
      basePrice: def.bid,
      marketGroupID: MARKET_GROUPS.data.marketGroupID,
    })));
  }
  return builtData;
}

let builtLaunchers = null;
function launchers() {
  if (!builtLaunchers) {
    builtLaunchers = freezeAll(LAUNCHERS.map((def, index) => ({
      typeID: FIRST_LAUNCHER_TYPE_ID + index,
      key: def.key,
      name: def.name,
      description: def.description,
      cloneFrom: LAUNCHER_CLONE_SOURCE,
      basePrice: def.basePrice,
      marketGroupID: MARKET_GROUPS.launchers.marketGroupID,
      skills: [[SKILL.astrometrics, 3]],
      attributes: {
        [ATTR.cpu]: def.cpu,
        [ATTR.power]: def.power,
        [ATTR.chargeGroup1]: GROUP.scannerProbe,
        [ATTR.requiredSkill1]: SKILL.astrometrics,
        [ATTR.requiredSkill1Level]: 3,
      },
    })));
  }
  return builtLaunchers;
}

// Blueprints. A probe is tech 1 and plain minerals, and one run makes one probe. The launcher's
// blueprint keeps the recipe of the blueprint it was copied from.
const PROBE_RECIPE = Object.freeze({ time: 300, materials: [[34, 600], [35, 220], [36, 60], [37, 12]], skills: [[SKILL.industry, 1]] });
let builtBlueprints = null;
function blueprints() {
  if (!builtBlueprints) {
    builtBlueprints = freezeAll([
      ...probes().map((product, index) => ({
        typeID: FIRST_BLUEPRINT_TYPE_ID + index, kind: "probe", productTypeID: product.typeID, productName: product.name,
        name: `${product.name} Blueprint`, cloneFrom: PROBE_CLONE_BLUEPRINT, productCloneFrom: PROBE_CLONE_SOURCE, icon: product.icon,
        marketGroupID: MARKET_GROUPS.probeBlueprints.marketGroupID, basePrice: product.basePrice * 100,
        manufacturing: PROBE_RECIPE,
        description: `This blueprint is used to manufacture the ${product.name}. ${product.description.split("\n")[0]}`,
      })),
      ...launchers().map((product, index) => ({
        typeID: FIRST_LAUNCHER_BLUEPRINT_TYPE_ID + index, kind: "launcher", productTypeID: product.typeID, productName: product.name,
        name: `${product.name} Blueprint`, cloneFrom: LAUNCHER_CLONE_BLUEPRINT, productCloneFrom: LAUNCHER_CLONE_SOURCE, icon: null,
        marketGroupID: MARKET_GROUPS.launcherBlueprints.marketGroupID, basePrice: product.basePrice * 10,
        manufacturing: null,
        description: `This blueprint is used to manufacture the ${product.name}, a survey probe launcher light enough for a frigate that also fires Core Scanner Probes.`,
      })),
    ]);
  }
  return builtBlueprints;
}

const materialList = (pairs) => pairs.map(([typeID, quantity]) => ({ quantity, typeID }));
const skillList = (pairs) => pairs.map(([typeID, level]) => ({ level, typeID }));
function manufacturingActivity(blueprint) {
  const m = blueprint.manufacturing;
  return { materials: materialList(m.materials), products: [{ quantity: 1, typeID: blueprint.productTypeID }], skills: skillList(m.skills), time: m.time };
}

const probeOf = (typeID) => probes().find((probe) => probe.typeID === Number(typeID)) || null;
const probeByKey = (key) => probes().find((probe) => probe.key === key) || null;
const dataFor = (key) => dataTypes().find((entry) => entry.key === key) || null;
const launcherOf = (typeID) => launchers().find((launcher) => launcher.typeID === Number(typeID)) || null;
const isModType = (typeID) => Number(typeID) >= TYPE_RANGE[0] && Number(typeID) <= TYPE_RANGE[1];

module.exports = {
  FIRST_PROBE_TYPE_ID, FIRST_DATA_TYPE_ID, FIRST_LAUNCHER_TYPE_ID, FIRST_BLUEPRINT_TYPE_ID, FIRST_LAUNCHER_BLUEPRINT_TYPE_ID, TYPE_RANGE,
  PROBE_CLONE_SOURCE, DATA_CLONE_SOURCE, PROBE_CLONE_BLUEPRINT, LAUNCHER_CLONE_SOURCE, LAUNCHER_CLONE_BLUEPRINT,
  AU, GROUP, ATTR, SKILL, CORE_SCANNER_PROBE_MAX_VOLUME, MARKET_GROUPS, ICONS, icons,
  probes, dataTypes, launchers, blueprints, manufacturingActivity, SCHOOL_PROBES, RARE_DATA,
  probeOf, probeByKey, dataFor, launcherOf, isModType,
};
