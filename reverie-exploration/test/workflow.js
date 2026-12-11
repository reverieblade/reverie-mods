"use strict";

// Runs inside the test install (test/run.js) in a process started with REVERIE_TYPE_LAYER=server,
// so the type layer is on from boot as on a trial server. One pilot's Rifter goes through the
// mod's own code and the game's: the probes, data and launcher are server types, the subjects of
// a system come from the game's map, a probe's course picks the planet ahead, a survey pays into
// Data Storage once and is on record, a full Data Storage leaves the rest owed for the next
// probe, a finished probe in a scene is surveyed and removed by the tick, the launcher lets
// Core Scanner Probes through and refuses combat probes, and the client's calls answer.

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const core = globalThis[Symbol.for("reverie.core")];
const game = (relative) => require(core.paths.resolveTarget(relative));
const own = (name) => require(path.join(__dirname, "..", "server", "lib", name));

let failures = 0;
let stopped = false;
function check(name, fn) {
  if (stopped) { console.log(`--    skipped: ${name}`); return; }
  try { fn(); console.log(`ok    ${name}`); } catch (error) {
    failures += 1;
    stopped = true; // each step needs the one before it
    console.log(`FAIL  ${name}\n      ${String(error && error.stack || error).split("\n").join("\n      ")}`);
  }
}

const RIFTER = 587;
const NAV_LOGS = 56708;
const CORE_PROBE = 30013;
const COMBAT_PROBE = 30028;
const HIGH_SLOT = 27;
const CARGO = 5;
const DATA_FLAG = 199;
const CHARACTER_ID = 140000916;
const OTHER_CHARACTER_ID = 140000917;
const STATION_ID = 60003760;
const SYSTEM_ID = 30000142; // Jita

const family = own("family");
const places = own("places");
const surveys = own("surveys");
const surveyLog = own("surveyLog");
const traits = own("traits");
const launcher = own("launcher");
const probes = own("probes");

const registry = game("services/inventory/itemTypeRegistry");
const itemStore = game("services/inventory/itemStore");
const fittingRuntime = game("_secondary/fitting/fittingRuntime");
const liveFitting = game("services/fitting/liveFittingState");
const data = core.services.use("data", "1");

const notices = [];
const pushes = [];
const session = { characterID: CHARACTER_ID, charid: CHARACTER_ID, userid: 1, solarsystemid2: SYSTEM_ID, solarsystemid: SYSTEM_ID,
  sendNotification(name, scope, args) {
    if (name === "OnReverieExploration") pushes.push(JSON.parse(args[0]));
    else if (name === "OnRemoteMessage" && args[0] === "CustomNotify") notices.push(args[1].entries[0][1]);
  } };

let ship = null;
const refresh = () => {
  ship = itemStore.findItemById(ship.itemID);
  fittingRuntime.invalidateShipFittingSnapshot(CHARACTER_ID, ship.itemID);
  fittingRuntime.invalidateShipFittingSnapshot(0, ship.itemID);
};
const inFlag = (flag, typeID) => (itemStore.listContainerItems(null, ship.itemID, flag) || [])
  .filter((item) => typeID === undefined || Number(item.typeID) === typeID)
  .reduce((sum, item) => sum + (Number(item.singleton) === 1 ? 1 : Number(item.stacksize ?? item.quantity ?? 0)), 0);
const emptyFlag = (flag) => {
  for (const item of itemStore.listContainerItems(null, ship.itemID, flag) || []) itemStore.removeInventoryItem(item.itemID);
  refresh();
};
const grantTo = (locationID, flag, typeID, quantity, options) => {
  const granted = itemStore.grantItemToCharacterLocation(CHARACTER_ID, locationID, flag, typeID, quantity, options);
  assert.ok(granted && granted.success, `no ${typeID} at ${locationID}/${flag}: ${granted && granted.errorMsg}`);
  return granted.data.items[0];
};
const job = (probeKey, extra = {}) => ({ session, characterID: CHARACTER_ID, shipID: ship.itemID, shipTypeID: RIFTER, systemID: SYSTEM_ID,
  scene: null, probe: family.probeByKey(probeKey), ...extra });
const toward = (from, to) => ({ x: to.x - from.x, y: to.y - from.y, z: to.z - from.z });

check("the mods are loaded, the layer is on, and every patch landed", () => {
  assert.ok(core.typeLayer.status().active, core.typeLayer.status().reason);
  const states = Object.fromEntries(core.status().mods.map((mod) => [mod.id, mod.state]));
  for (const id of ["reverie-holds", "reverie-data", "reverie-exploration"]) assert.ok(["patched", "running"].includes(states[id]), `${id} is ${states[id]}`);
  assert.deepStrictEqual(core.patcher.status().problems, []);
  assert.ok(data, "the data service is missing");
});

check("the probes, the data, the launcher and the blueprints are server types", () => {
  for (const probe of family.probes()) {
    const type = registry.resolveItemByTypeID(probe.typeID);
    assert.strictEqual(type && type.name, probe.name);
    assert.strictEqual(Number(type.groupID), family.GROUP.surveyProbe);
    const attributes = liveFitting.getTypeDogmaAttributes(probe.typeID) || {};
    assert.strictEqual(Number(attributes[family.ATTR.explosionDelay]), probe.delayMs);
    assert.strictEqual(Number(attributes[family.ATTR.maxScanRange]), probe.rangeM);
  }
  for (const entry of family.dataTypes()) {
    assert.strictEqual((registry.resolveItemByTypeID(entry.typeID) || {}).name, entry.name);
    assert.strictEqual(data.isData(entry.typeID), true, `${entry.name} is not data`);
  }
  const launcherType = registry.resolveItemByTypeID(family.launchers()[0].typeID);
  assert.strictEqual(launcherType && launcherType.name, "Expedition Survey Probe Launcher I");
  assert.strictEqual(Number(launcherType.groupID), family.GROUP.surveyProbeLauncher);
  const attributes = liveFitting.getTypeDogmaAttributes(launcherType.typeID) || {};
  assert.strictEqual(Number(attributes[family.ATTR.chargeGroup1]), family.GROUP.scannerProbe);
  assert.strictEqual(Number(attributes[family.ATTR.cpu]), 25);
  for (const blueprint of family.blueprints()) assert.strictEqual(Number((registry.resolveItemByTypeID(blueprint.typeID) || {}).categoryID), 9, blueprint.name);
  const layer = own("game").layerData();
  assert.deepStrictEqual(layer && layer.probeTypes, [997000, 997005]);
  const ownStock = core.typeLayer.layer().marketStock.filter((entry) => entry.mod === "reverie-exploration");
  const stock = ownStock.filter((entry) => !entry.at).map((entry) => entry.typeID);
  assert.deepStrictEqual(stock.sort(), family.blueprints().map((blueprint) => blueprint.typeID).sort());
  assert.strictEqual(ownStock.filter((entry) => entry.at === "schools").length, 5, "the launcher and four probes at school stations");
  // A new character has the skills for all of it: Astrometrics III and Survey III.
  const schools = require(path.join(__dirname, "..", "..", "reverie-core", "lib", "blueprintStock")).stationsAt("schools");
  assert.ok(schools.length >= 100, `${schools.length} school stations`);
  assert.ok(schools.every((station) => station.regionID > 0 && station.solarSystemID > 0));
  // The core bids for the six kinds of data at one station in every system that has a station.
  const ownBids = core.typeLayer.layer().marketBids.filter((entry) => entry.mod === "reverie-exploration");
  assert.deepStrictEqual(ownBids.map((entry) => entry.typeID).sort(), family.dataTypes().map((data) => data.typeID).sort());
  assert.ok(ownBids.every((entry) => entry.at === "systems" && entry.price > 0));
  const systems = require(path.join(__dirname, "..", "..", "reverie-core", "lib", "blueprintStock")).stationsAt("systems");
  assert.ok(systems.length >= 1000, `${systems.length} systems with a station`);
  assert.strictEqual(new Set(systems.map((station) => station.solarSystemID)).size, systems.length);
});

let planets = [];
let star = null;
check("a system's subjects come from the game's map: its planets, its star, its belts and the fix", () => {
  planets = places.subjectsOfKind("planet", SYSTEM_ID, null);
  assert.ok(planets.length >= 4, `${planets.length} planets in Jita`);
  for (const planet of planets) {
    assert.match(planet.key, /^planet:\d+$/);
    assert.ok(planet.units > 0 && planet.noun && planet.kindKey, JSON.stringify(planet));
    assert.deepStrictEqual(planet.itemIDs, [planet.itemID]);
    assert.ok(planet.orbitM > 0);
  }
  [star] = places.subjectsOfKind("star", SYSTEM_ID, null);
  assert.ok(star && /^star:\d+$/.test(star.key) && star.name === "Jita's star", JSON.stringify(star));
  assert.match(star.noun, /^an? .+/);
  const belts = places.subjectsOfKind("belt", SYSTEM_ID, null);
  for (const belt of belts) assert.match(belt.name, /Asteroid Belt/);
  const [fix] = places.subjectsOfKind("system", SYSTEM_ID, null);
  assert.deepStrictEqual([fix.key, fix.name, fix.title], ["fix", "the position of Jita", "Jita - Astrometric Fix"]);
  assert.strictEqual(places.requiredOf(SYSTEM_ID).length, planets.length + 2);
  // Wormhole space is on the same map.
  assert.ok(places.subjectsOfKind("planet", 31000005, null).length > 0, "no planets in a wormhole system");
  assert.deepStrictEqual(places.starOf("Sun K5 (Red Giant)"), { look: "red giant", units: 3, noun: "a red giant" });
  assert.deepStrictEqual(places.starOf("Sun G5 (Pink Small)"), { look: "small pink", units: 4, noun: "a small pink star" });
  assert.deepStrictEqual(places.starOf("Sun A0 (Disrupted Blue Small)"), { look: "disrupted small blue", units: 30, noun: "a disrupted small blue star" });
  assert.deepStrictEqual(places.starOf("Sun B5 (Turbulent Blue Subgiant)"), { look: "turbulent blue subgiant", units: 12, noun: "a turbulent blue subgiant" });
});

check("a probe's course decides its subject: the planet ahead, the belt nearest the heading, the star in range", () => {
  const planetary = family.probeByKey("planetary");
  const target = planets[0];
  const origin = { x: target.position.x + target.radius + 50_000_000, y: target.position.y, z: target.position.z };
  const ahead = places.subjectFor(planetary, SYSTEM_ID, null, origin, toward(origin, target.position));
  assert.strictEqual(ahead && ahead.key, target.key);
  assert.ok(Math.abs(ahead.distanceM - 50_000_000) < 1000, `distance ${ahead.distanceM}`);
  const away = places.subjectFor(planetary, SYSTEM_ID, null, origin, toward(target.position, origin));
  assert.ok(!away || away.key !== target.key, "the planet behind the ship was surveyed");
  const far = { x: target.position.x + target.radius + 500_000_000, y: target.position.y, z: target.position.z };
  const beyond = places.subjectFor(planetary, SYSTEM_ID, null, far, toward(far, target.position));
  assert.ok(!beyond || beyond.key !== target.key, "a planet beyond the probe's range was surveyed");
  const stellar = family.probeByKey("stellar");
  const nearStar = { x: star.position.x + star.radius + family.AU, y: star.position.y, z: star.position.z };
  assert.strictEqual((places.subjectFor(stellar, SYSTEM_ID, null, nearStar, toward(nearStar, star.position)) || {}).key, star.key);
  assert.strictEqual(places.subjectFor(stellar, SYSTEM_ID, null, nearStar, toward(star.position, nearStar)), null);
  assert.strictEqual((places.subjectFor(family.probeByKey("astrometric"), SYSTEM_ID, null, origin, { x: 0, y: 1, z: 0 }) || {}).key, "fix");
  assert.strictEqual(places.subjectFor(family.probeByKey("cryogenic"), SYSTEM_ID, null, origin, { x: 1, y: 0, z: 0 }), null, "an ice field with no scene");
  // Ice fields and gas clouds are read from the scene.
  const scene = { staticEntities: [
    { generatedMiningSite: true, generatedMiningSiteAnchor: true, generatedMiningSiteKind: "ice", generatedMiningSiteIndex: 0, itemID: 5001, itemName: "Ice Field 1", position: { x: origin.x + 1_000_000, y: origin.y, z: origin.z } },
    { generatedMiningSite: true, generatedMiningSiteKind: "ice", generatedMiningSiteIndex: 0, itemID: 5002, position: { x: origin.x + 1_001_000, y: origin.y, z: origin.z } },
    { dungeonMaterializedGasSite: true, dungeonMaterializedGasSiteID: 77, itemID: 5003, position: { x: origin.x, y: origin.y + 2_000_000, z: origin.z } },
  ] };
  const ice = places.subjectFor(family.probeByKey("cryogenic"), SYSTEM_ID, scene, origin, { x: 1, y: 0, z: 0 });
  assert.deepStrictEqual([ice.key, ice.title, ice.itemIDs], ["ice:5001", "Jita - Ice Field 1", [5001, 5002]]);
  const gas = places.subjectFor(family.probeByKey("gas"), SYSTEM_ID, scene, origin, { x: 1, y: 0, z: 0 });
  assert.deepStrictEqual([gas.key, gas.itemIDs], ["gas:site77", [5003]]);
  assert.strictEqual(gas.name, "the gas cloud in Jita");
  // EveJS 261130 builds a gas site's clouds as the site's content, with other flags.
  const siteScene = { staticEntities: [
    { kind: "gasCloud", dungeonMaterializedMiningRock: true, dungeonSiteID: 88, itemID: 5004, position: { x: origin.x + 50_000, y: origin.y, z: origin.z } },
    { kind: "gasCloud", dungeonMaterializedMiningRock: true, dungeonSiteID: 88, itemID: 5005, position: { x: origin.x + 60_000, y: origin.y, z: origin.z } },
    { kind: "asteroid", dungeonMaterializedMiningRock: true, dungeonSiteID: 89, itemID: 5006, position: { x: origin.x + 70_000, y: origin.y, z: origin.z } },
  ] };
  const siteGas = places.subjectFor(family.probeByKey("gas"), SYSTEM_ID, siteScene, origin, { x: 1, y: 0, z: 0 });
  assert.deepStrictEqual([siteGas.key, siteGas.title, siteGas.itemIDs], ["gas:site88", "Jita - Gas Cloud", [5004, 5005]]);
});

let firstSurvey = null;
check("a survey pays into Data Storage, is on record, and reaches the log and the client", () => {
  const wrote = game("gameStore/index").write("characters", `/${CHARACTER_ID}`, {
    characterID: CHARACTER_ID, characterName: "Survey Pilot", stationID: STATION_ID, solarSystemID: SYSTEM_ID,
  });
  assert.ok(wrote && wrote.success !== false, `no pilot: ${wrote && wrote.errorMsg}`);
  const spawned = itemStore.spawnShipInStationHangar(CHARACTER_ID, STATION_ID, registry.resolveItemByTypeID(RIFTER));
  assert.ok(spawned && spawned.success, `no ship: ${spawned && spawned.errorMsg}`);
  ship = spawned.data;
  surveys.forget(CHARACTER_ID);
  surveys.forget(OTHER_CHARACTER_ID);
  const target = planets[0];
  const origin = { x: target.position.x + target.radius + 50_000_000, y: target.position.y, z: target.position.z };
  const quality = surveys.qualityOf(RIFTER);
  assert.ok(quality > 0.75 && quality <= 1.25, `quality ${quality}`);
  const found = traits.readingsOf(SYSTEM_ID, target);
  assert.deepStrictEqual(traits.readingsOf(SYSTEM_ID, target), found, "a planet's traits changed between two looks");
  const base = target.units + found.reduce((sum, trait) => sum + trait.units, 0);
  const result = surveys.survey(job("planetary", { origin, heading: toward(origin, target.position) }));
  firstSurvey = result;
  assert.strictEqual(result.subject, target.key);
  assert.strictEqual(result.first, true);
  assert.strictEqual(result.kinds.length, 1 + found.length);
  assert.strictEqual(result.kindUnits, 5 * (1 + found.length));
  assert.strictEqual(result.units, Math.round(base * quality * 2) + result.kindUnits);
  assert.strictEqual(result.stored + result.left, result.units);
  const dataType = family.dataFor("planetary").typeID;
  assert.strictEqual(inFlag(DATA_FLAG, dataType), result.stored);
  assert.strictEqual(inFlag(CARGO, dataType), 0, "survey data in the cargo hold");
  assert.deepStrictEqual(surveys.surveyedItems(CHARACTER_ID, SYSTEM_ID), [target.itemID]);
  const listed = surveyLog.list(CHARACTER_ID);
  assert.strictEqual(listed.entries.length, 1);
  assert.strictEqual(listed.entries[0].title, target.title);
  const report = surveyLog.entry(CHARACTER_ID, listed.newest);
  assert.strictEqual(report.source, "Planetary Survey Probe I");
  assert.strictEqual(report.system, "Jita");
  assert.strictEqual(report.picture, target.typeID);
  assert.ok(report.body[0] && places.OBSERVATIONS[target.look].includes(report.body[0]), report.body[0]);
  assert.deepStrictEqual(report.rewards.map((reward) => reward.label), ["Survey", "First survey on record", "New to your catalogue"]);
  assert.strictEqual(report.rewards.reduce((sum, reward) => sum + reward.quantity, 0), result.units);
  assert.match(notices[notices.length - 1], /^The Planetary Survey Probe I has finished its survey of .+, and its report is in your Survey Log\.$/);
  assert.deepStrictEqual(pushes[pushes.length - 1], { newest: listed.newest, systemID: SYSTEM_ID, surveyed: [target.itemID] });
  // The same pilot is not paid for the same planet twice.
  const before = inFlag(DATA_FLAG, dataType);
  const again = surveys.survey(job("planetary", { origin, heading: toward(origin, target.position) }));
  assert.strictEqual(again.nothing, "surveyed already");
  assert.strictEqual(inFlag(DATA_FLAG, dataType), before);
  assert.match(notices[notices.length - 1], /^You have already surveyed /);
  // Another pilot is, without the bonus for the first survey on record.
  const other = surveys.survey({ ...job("planetary", { origin, heading: toward(origin, target.position) }), characterID: OTHER_CHARACTER_ID, session: null, shipID: 0 });
  assert.strictEqual(other.first, false);
  assert.strictEqual(other.units, Math.round(base * quality) + other.kindUnits);
  assert.strictEqual(other.left, other.units, "data was stored with no ship");
  // A probe with nothing ahead says so.
  const nothing = surveys.survey(job("cryogenic", { origin, heading: { x: 1, y: 0, z: 0 } }));
  assert.strictEqual(nothing.nothing, "nothing within reach");
  assert.strictEqual(notices[notices.length - 1], "The Cryogenic Survey Probe I found no ice field within reach of its course, so it had nothing to survey.");
});

check("a full Data Storage leaves the rest owed, and the next probe at the subject recovers it", () => {
  emptyFlag(DATA_FLAG);
  const each = Number(registry.resolveItemByTypeID(NAV_LOGS).volume);
  const room = data.driveSize(RIFTER);
  const filler = Math.floor(room / each) - 2;
  assert.strictEqual(data.grant(ship.itemID, NAV_LOGS, filler, { characterID: CHARACTER_ID, session }).stored, filler);
  const result = surveys.survey(job("stellar", { subject: star }));
  assert.ok(result.units > 2, `${result.units} units`);
  assert.strictEqual(result.stored, 2);
  assert.strictEqual(result.left, result.units - 2);
  assert.strictEqual(surveys.surveyOf(CHARACTER_ID, SYSTEM_ID, star.key).short, result.left);
  assert.ok(notices.some((text) => /could not be stored\. Once you have made room, another probe aimed at the same subject will recover them\.$/.test(text)));
  const stuck = surveys.survey(job("stellar", { subject: star }));
  assert.strictEqual(stuck.nothing, "Data Storage still full");
  emptyFlag(DATA_FLAG);
  const recovered = surveys.survey(job("stellar", { subject: star }));
  assert.deepStrictEqual([recovered.recovered, recovered.stored, recovered.left], [true, result.left, 0]);
  assert.strictEqual(surveys.surveyOf(CHARACTER_ID, SYSTEM_ID, star.key).short, undefined);
  assert.strictEqual(inFlag(DATA_FLAG, family.dataFor("stellar").typeID), result.left);
  assert.strictEqual(surveyLog.entry(CHARACTER_ID, surveyLog.list(CHARACTER_ID).newest).rewards[0].label, "Recovered survey");
  assert.strictEqual(surveys.survey(job("stellar", { subject: star })).nothing, "surveyed already");
});

check("the survey that completes a system pays a share of the whole, once", () => {
  let last = null;
  for (const planet of planets.slice(1)) {
    emptyFlag(DATA_FLAG);
    last = surveys.survey(job("planetary", { subject: planet }));
    assert.strictEqual(last.complete, 0, "the system was complete before its fix");
  }
  emptyFlag(DATA_FLAG);
  const [fix] = places.subjectsOfKind("system", SYSTEM_ID, null);
  // Another mod hears of the survey through the "exploration" service, once, and a listener
  // that throws does not stop the survey.
  const service = core.services.use("exploration", "1");
  assert.ok(service, "the exploration service is not provided");
  const heard = [];
  service.onSurvey("test-first", () => { throw new Error("a listener that fails"); });
  service.onSurvey("test-mod", (event) => heard.push({ old: true, event }));
  const remove = service.onSurvey("test-mod", (event) => heard.push(event));
  const done = surveys.survey(job("astrometric", { subject: fix }));
  assert.strictEqual(heard.length, 1, "a mod that asks twice is told once");
  assert.strictEqual(heard[0].characterID, CHARACTER_ID);
  assert.strictEqual(heard[0].subject, fix.key);
  assert.strictEqual(heard[0].systemComplete, true);
  assert.strictEqual(heard[0].units, done.units + done.complete);
  remove();
  service.onSurvey("test-first", () => {})();
  assert.ok(service.surveyOf(CHARACTER_ID, SYSTEM_ID, fix.key), "the service does not know the survey");
  assert.strictEqual(service.surveyOf(CHARACTER_ID, SYSTEM_ID, "planet:1"), null);
  const recorded = places.requiredOf(SYSTEM_ID).reduce((sum, subject) => sum + surveys.surveyOf(CHARACTER_ID, SYSTEM_ID, subject.key).units, 0);
  assert.strictEqual(done.complete, Math.round(recorded * 0.25));
  assert.match(notices[notices.length - 1], / Jita has now been fully surveyed\.$/);
  const report = surveyLog.entry(CHARACTER_ID, done.reportID);
  assert.strictEqual(report.rewards[report.rewards.length - 1].label, "System fully surveyed");
  assert.strictEqual(surveys.surveyedItems(CHARACTER_ID, SYSTEM_ID).length, planets.length + 1);
  const repeats = [];
  const forget = service.onSurvey("test-mod", (event) => repeats.push(event));
  assert.strictEqual(surveys.survey(job("astrometric", { subject: fix })).nothing, "surveyed already");
  assert.strictEqual(repeats.length, 0, "a repeat is not a survey");
  forget();
});

check("the Stellar Log gathers the pilot's systems, a system's page and the catalogue from their surveys", () => {
  const stellarLog = own("stellarLog");  // A belt survey, so the page and the catalogue have a field.
  const [belt] = places.subjectsOfKind("belt", SYSTEM_ID, null);
  if (belt) { emptyFlag(DATA_FLAG); surveys.survey(job("geological", { subject: belt })); }
  const record = surveys._testing.load().pilots[String(CHARACTER_ID)][String(SYSTEM_ID)];
  const count = Object.keys(record).length;
  assert.strictEqual(count, planets.length + 2 + (belt ? 1 : 0));

  const listed = stellarLog.list(CHARACTER_ID);
  assert.strictEqual(listed.pilot, "Survey Pilot");
  assert.strictEqual(listed.systems.length, 1);
  const row = listed.systems[0];
  assert.deepStrictEqual([row.systemID, row.name, row.region, row.security], [SYSTEM_ID, "Jita", "The Forge", 0.9]);
  assert.deepStrictEqual([row.planets, row.surveys, row.firstOnRecord, row.fullySurveyed], [planets.length, count, true, true]);
  assert.deepStrictEqual(row.star, { look: star.look, radius: star.radius, typeID: star.typeID });
  assert.match(row.firstSeen, /^\d{4}-\d\d-\d\dT/);
  assert.ok(row.lastSeen >= row.firstSeen);
  assert.deepStrictEqual(listed.totals, { systems: 1, firsts: Object.values(record).filter((entry) => entry.first).length, surveys: count, fullySurveyed: 1 });
  assert.ok(listed.totals.firsts >= planets.length, "the pilot's first surveys are not counted");
  // A pilot with no surveys has an empty log, and another pilot's surveys are their own.
  assert.deepStrictEqual(stellarLog.list(999).systems, []);
  assert.strictEqual(stellarLog.list(OTHER_CHARACTER_ID).systems[0].surveys, 1);
  assert.strictEqual(stellarLog.list(OTHER_CHARACTER_ID).systems[0].fullySurveyed, false);

  const page = stellarLog.system(CHARACTER_ID, SYSTEM_ID);
  assert.deepStrictEqual([page.systemID, page.name, page.region, page.fullySurveyed], [SYSTEM_ID, "Jita", "The Forge", true]);
  assert.strictEqual(page.size.planets, planets.length);
  assert.ok(page.size.outerAU > 0);
  assert.deepStrictEqual([page.star.typeID, page.star.look, page.stars.length], [star.typeID, star.look, 1]);
  assert.ok(places.OBSERVATIONS.star.includes(page.star.survey.observation));
  assert.strictEqual(page.planets.length, planets.length);
  for (let i = 1; i < page.planets.length; i += 1) assert.ok(page.planets[i].orbitAU >= page.planets[i - 1].orbitAU, "the planets are not in orbit order");
  for (const planet of page.planets) {
    const subject = planets.find((candidate) => candidate.name === planet.name);
    assert.ok(planet.name.startsWith("Jita ") && planet.numeral === planet.name.slice(5), `${planet.name}: ${planet.numeral}`);
    assert.ok(planet.typeName && planet.radius > 0, JSON.stringify(planet));
    assert.ok(planet.survey && planet.survey.units > 0 && planet.survey.observation, `${planet.name} has no survey`);
    assert.deepStrictEqual(planet.survey.traits, traits.readingsOf(SYSTEM_ID, subject).map((trait) => ({ key: trait.key, name: trait.name, reading: trait.reading })));
  }
  assert.ok(places.OBSERVATIONS.system.includes(page.fix.observation));
  if (belt) {
    assert.deepStrictEqual(page.fields.map((field) => [field.key, field.kind, field.look, field.word, field.label]), [[belt.key, "belt", "rock", "Asteroid belt", belt.name]]);
    assert.ok(places.OBSERVATIONS.belt.includes(page.fields[0].survey.observation));
  }
  assert.strictEqual(page.surveyList.length, count);
  assert.ok(page.surveyList.some((survey) => survey.key === "fix" && survey.name === "Astrometric fix"));
  assert.strictEqual(page.completeSurvey.units, firstSurvey ? surveys._testing.load().complete[String(CHARACTER_ID)][String(SYSTEM_ID)].units : -1);
  // The other pilot's page shows every planet the map has, and a survey on the one they surveyed.
  const theirs = stellarLog.system(OTHER_CHARACTER_ID, SYSTEM_ID);
  assert.strictEqual(theirs.planets.filter((planet) => planet.survey).length, 1);
  assert.strictEqual(theirs.planets.length, planets.length);
  assert.deepStrictEqual([theirs.star.survey, theirs.fix, theirs.completeSurvey, theirs.fields], [null, null, null, []]);
  assert.deepStrictEqual(stellarLog.system(CHARACTER_ID, 30000144), { error: "This system is not in your stellar log." });

  const catalogue = stellarLog.catalogue(CHARACTER_ID);
  const looks = [...new Set(planets.map((planet) => planet.look))];
  assert.deepStrictEqual(catalogue.types.map((card) => card.key).sort(), looks.sort());
  assert.strictEqual(catalogue.types.reduce((sum, card) => sum + card.count, 0), planets.length);
  for (const card of catalogue.types) {
    assert.ok(card.known && card.typeID > 0 && /^Planet \(/.test(card.name) && card.units > 0, JSON.stringify(card));
    assert.deepStrictEqual([card.first.system, card.first.region, card.first.atMs], ["Jita", "The Forge", undefined]);
    assert.ok(planets.some((planet) => planet.name === card.first.planet));
  }
  assert.deepStrictEqual(catalogue.stars.map((cell) => [cell.look, cell.primary, cell.first.system]), [[star.look, 1, "Jita"]]);
  const held = new Set(planets.flatMap((planet) => traits.readingsOf(SYSTEM_ID, planet).map((trait) => trait.key)));
  assert.deepStrictEqual(catalogue.traits.map((cell) => cell.key).sort(), [...held].sort());
  assert.deepStrictEqual(catalogue.fields.map((cell) => [cell.key, cell.name, cell.count]), belt ? [["belt", "Asteroid Belt", 1]] : []);
  assert.strictEqual(catalogue.planets.length, planets.length);
  assert.ok(catalogue.planets.every((planet) => planet.systemID === SYSTEM_ID && planet.survey.units > 0 && planet.atMs === undefined));
  assert.deepStrictEqual(catalogue.totals, { planets: planets.length, surveyed: planets.length, firsts: catalogue.planets.filter((planet) => planet.survey.first).length,
    fullySurveyed: 1, types: { have: looks.length }, stars: { have: 1 }, traits: { have: held.size }, fields: { have: belt ? 1 : 0 },
    systemFeatures: { have: 0 } });
  assert.deepStrictEqual([catalogue.systemFeatures, page.fix.traits], [[], []], "Jita has a feature");
  assert.deepStrictEqual(stellarLog.catalogue(999).planets, []);

  // The same three answers through the client's calls.
  require(path.join(__dirname, "..", "server", "index.js")).init(globalThis[Symbol.for("reverie.exploration.api")]);
  const Service = game("services/dogma/dynamicItemService");
  const call = (name, args) => JSON.parse(Service.prototype[name].call({}, args, { ...session, shipid: ship.itemID }));
  assert.deepStrictEqual(call("Handle_ReverieExplorationStellarLog", []), { ok: true, ...JSON.parse(JSON.stringify(listed)) });
  assert.deepStrictEqual(call("Handle_ReverieExplorationStellarSystem", [SYSTEM_ID]), { ok: true, ...JSON.parse(JSON.stringify(page)) });
  assert.strictEqual(call("Handle_ReverieExplorationStellarSystem", [30000144]).error, "This system is not in your stellar log.");
  assert.deepStrictEqual(call("Handle_ReverieExplorationCatalogue", []), { ok: true, ...JSON.parse(JSON.stringify(catalogue)) });
  // The survey log's list takes a limit for the window's poll, and counts the reports.
  const newest = call("Handle_ReverieExplorationLog", [1]);
  assert.deepStrictEqual([newest.entries.length, newest.total], [1, surveyLog.list(CHARACTER_ID).entries.length]);});

check("rare stars and ice fields record more, and an astrometric survey is paid for a system's features", () => {
  const features = own("features");
  const stellarLog = own("stellarLog");
  // Units follow how many of each star the map holds.
  const units = (name) => places.STARS[name].units;
  assert.ok(units("orange radiant") < units("pink") && units("pink") < units("white dwarf") && units("white dwarf") < units("turbulent blue subgiant"));
  assert.ok(units("turbulent blue subgiant") < units("gold immanence") && units("gold immanence") < units("captured blue small"));
  assert.deepStrictEqual([places.FIELDS.ice.units, places.FIELDS.belt.units < places.FIELDS.ice.units], [15, true]);
  // Known space has none, a wormhole system has its effect, and the special systems their own.
  assert.deepStrictEqual(features.featuresOf(SYSTEM_ID), []);
  const HOLE = 31000019;
  const held = features.featuresOf(HOLE);
  assert.deepStrictEqual(held.map((feature) => [feature.key, feature.name, feature.units, feature.class]), [["blackHole", "Black Hole", 14, 1]]);
  assert.ok(features.FEATURES.blackHole.readings.includes(held[0].reading));
  assert.deepStrictEqual(features.featuresOf(HOLE), held, "a system's features changed between two looks");
  const worldData = game("space/worldData");
  const effects = {};
  const TURNUR = 30002086;
  for (const row of worldData.getSolarSystems()) if (row.visualEffect && Number(row.solarSystemID) !== TURNUR) effects[row.visualEffect] = effects[row.visualEffect] || Number(row.solarSystemID);
  // Turnur carries the shattered mark in known space, and is not a shattered system.
  assert.deepStrictEqual(features.featuresOf(TURNUR), []);
  for (const [effect, key] of Object.entries(features.VISUAL_EFFECTS)) {
    assert.ok(effects[effect], `no system with ${effect}`);
    assert.ok(features.featuresOf(effects[effect]).some((feature) => feature.key === key), `${effects[effect]} has no ${key}`);
  }
  // The astrometric survey of the black hole system records the feature and a new kind for it.
  surveys.forget(CHARACTER_ID);
  emptyFlag(DATA_FLAG);
  const [fix] = places.subjectsOfKind("system", HOLE, null);
  const quality = surveys.qualityOf(RIFTER);
  const result = surveys.survey(job("astrometric", { subject: fix, systemID: HOLE, random: () => 0.999 }));
  assert.deepStrictEqual(result.features, ["blackHole"]);
  assert.deepStrictEqual([result.space, result.rare], ["wormhole", []]);
  assert.ok(result.kinds.includes("feature:blackHole"), result.kinds.join(","));
  assert.strictEqual(result.kindUnits, 5 * result.kinds.length);
  assert.strictEqual(result.units, Math.round((fix.units + 14) * quality * 2.5 * (result.first ? 2 : 1)) + result.kindUnits);
  const report = surveyLog.entry(CHARACTER_ID, surveyLog.list(CHARACTER_ID).newest);
  assert.ok(report.body.includes(held[0].reading), "the report does not carry the black hole's reading");
  const page = stellarLog.system(CHARACTER_ID, HOLE);
  assert.deepStrictEqual(page.fix.traits, [{ key: "blackHole", name: "Black Hole", reading: held[0].reading }]);
  const catalogue = stellarLog.catalogue(CHARACTER_ID);
  assert.deepStrictEqual(catalogue.systemFeatures.map((cell) => [cell.key, cell.name, cell.count, cell.first.system]), [["blackHole", "Black Hole", 1, page.name]]);
  assert.deepStrictEqual(catalogue.totals.systemFeatures, { have: 1 });
});

check("a survey outside high security space records more, and rarer kinds of data are written beside the probe's own", () => {
  const space = own("space");
  const family = own("family");
  const worldData = game("space/worldData");
  const systems = worldData.getSolarSystems();
  const idOf = (row) => Number(row.solarSystemID);
  const high = systems.find((row) => Number(row.security) >= 0.5 && !row.visualEffect);
  const low = systems.find((row) => Number(row.security) > 0 && Number(row.security) < 0.45 && !row.visualEffect);
  const nul = systems.find((row) => Number(row.security) <= 0 && idOf(row) < 31000000 && !row.visualEffect);
  const hole = systems.find((row) => idOf(row) >= 31000000 && idOf(row) < 32000000 && !row.visualEffect);
  const shattered = systems.find((row) => row.visualEffect === "SHATTEREDWORMHOLE_OVERLAY" && idOf(row) >= 31000000);
  assert.strictEqual(space.classOf(30002086).key, "low", "Turnur is paid as a shattered wormhole system");
  const pochven = systems.find((row) => row.visualEffect === "TRIGLAVIAN_HOME");
  const thera = systems.find((row) => row.visualEffect === "THERA");
  const classes = [high, low, nul, hole, shattered, pochven, thera].map((row) => space.classOf(idOf(row)));
  assert.deepStrictEqual(classes.map((entry) => [entry.key, entry.percent, entry.rare, entry.rareChance]), [
    ["high", 100, null, 0], ["low", 150, null, 0], ["null", 200, null, 0], ["wormhole", 250, "sleeper", 0.15],
    ["shattered", 300, "sleeper", 0.3], ["pochven", 300, "conduit", 0.15], ["wormhole", 250, "sleeper", 0.15]]);
  // The roll: nothing in known space, and 1 to 3 units of the space's own data elsewhere.
  assert.strictEqual(space.rareOf(idOf(nul), () => 0), null);
  assert.strictEqual(space.rareOf(idOf(hole), () => 0.5), null);
  const passed = space.rareOf(idOf(hole), () => 0);
  assert.deepStrictEqual([passed.key, passed.units, typeof passed.line], ["sleeper", 1, "string"]);
  assert.strictEqual(space.rareOf(idOf(pochven), () => 0.1).key, "conduit");
  // Every rare kind of data is a type of the mod's own with a bid above the probes' data.
  const plainBids = Math.max(...family.dataTypes().filter((data) => !family.RARE_DATA.includes(data.key)).map((data) => data.bid));
  for (const key of family.RARE_DATA) assert.ok(family.dataFor(key).bid > plainBids, `${key} is bid no more than plain data`);
  // A belt in null security records twice what it does in high security, and says why.
  const belt = { key: "belt:test-space", kind: "belt", kindKey: "field:belt", noun: "an asteroid belt", name: "a test belt", title: "Test Belt", units: 4, itemIDs: [] };
  const quality = surveys.qualityOf(RIFTER);
  surveys.forget(CHARACTER_ID);
  emptyFlag(DATA_FLAG);
  const plain = surveys.survey(job("geological", { subject: belt, systemID: idOf(high), random: () => 0.999 }));
  const far = surveys.survey(job("geological", { subject: belt, systemID: idOf(nul), random: () => 0.999 }));
  assert.deepStrictEqual([plain.space, plain.spaceUnits], ["high", 0]);
  assert.strictEqual(far.space, "null");
  assert.strictEqual(far.spaceUnits, Math.round(4 * quality * 2) - Math.round(4 * quality));
  assert.strictEqual(far.units - far.kindUnits, Math.round(4 * quality * 2 * (far.first ? 2 : 1)));
  const farReport = surveyLog.entry(CHARACTER_ID, surveyLog.list(CHARACTER_ID).newest);
  assert.ok(farReport.rewards.some((reward) => reward.label === "Null Security Space" && reward.quantity === far.spaceUnits), JSON.stringify(farReport.rewards));
  // A survey in wormhole space that passes Sleeper construction writes it as Sleeper Survey Data.
  const lucky = surveys.survey(job("geological", { subject: belt, systemID: idOf(hole), random: () => 0 }));
  assert.deepStrictEqual(lucky.rare, [{ key: "sleeper", label: "Sleeper Structure", units: 1 }]);
  assert.deepStrictEqual([lucky.rareStored, lucky.rareLeft], [1, 0]);
  const sleeper = family.dataFor("sleeper");
  const luckyReport = surveyLog.entry(CHARACTER_ID, surveyLog.list(CHARACTER_ID).newest);
  assert.ok(luckyReport.rewards.some((reward) => reward.typeID === sleeper.typeID && reward.quantity === 1 && reward.name === "Sleeper Survey Data"));
  assert.ok(space._testing && luckyReport.body.some((line) => /Sleeper/.test(line)), "the report does not mention what the probe passed");
  // A planet's life, remains and unexplained things are written as data of their own.
  const planetTraits = own("traits");
  const byData = {};
  for (const [key, trait] of Object.entries(planetTraits.TRAITS)) if (trait.data) (byData[trait.data] || (byData[trait.data] = [])).push(key);
  assert.deepStrictEqual(byData, { xenobiological: ["subsurface", "biosphere"], archaeological: ["wreckage", "ruins"], anomaly: ["signal", "monolith"] });
  for (const trait of Object.values(planetTraits.TRAITS)) assert.ok(trait.data ? trait.units === 0 && trait.dataUnits > 0 : trait.units > 0);
  let target = null;
  for (const row of systems) {
    if (Number(row.security) < 0.5 || row.visualEffect) continue;
    for (const planet of places.subjectsOfKind("planet", idOf(row), null)) {
      const found = planetTraits.readingsOf(idOf(row), planet);
      if (found.some((trait) => trait.data)) { target = { systemID: idOf(row), planet, found }; break; }
    }
    if (target) break;
  }
  assert.ok(target, "no planet in high security space has a trait written as rare data");
  const world = surveys.survey(job("planetary", { subject: target.planet, systemID: target.systemID, random: () => 0.999 }));
  const expected = target.found.filter((trait) => trait.data).map((trait) => ({ key: trait.data, label: trait.name, units: trait.dataUnits * (world.first ? 2 : 1) }));
  assert.deepStrictEqual(world.rare, expected);
  const plainTraitUnits = target.found.reduce((sum, trait) => sum + trait.units, 0);
  assert.strictEqual(world.units - world.kindUnits, Math.round((target.planet.units + plainTraitUnits) * quality * (world.first ? 2 : 1)));
  // A full Data Storage keeps the rare data owed, and the next probe recovers it.
  assert.strictEqual(typeof surveys.surveyOf(CHARACTER_ID, target.systemID, target.planet.key).rare, "object");
});

check("a geological or gas survey may turn up a site of the game's own, above the system's usual ore", () => {
  const finds = own("finds");
  const worldData = game("space/worldData");
  const systems = worldData.getSolarSystems();
  const high = systems.find((row) => Number(row.security) >= 0.5);
  const low = systems.find((row) => Number(row.security) > 0 && Number(row.security) < 0.45);
  const nul = systems.find((row) => Number(row.security) < 0 && Number(row.solarSystemID) < 31000000);
  assert.deepStrictEqual([finds.usualTier(high.solarSystemID), finds.usualTier(low.solarSystemID), finds.usualTier(nul.solarSystemID)], [1, 3, 4]);
  assert.deepStrictEqual(Object.keys(finds.TIERS), ["2", "3", "4", "5", "6"]);
  const authority = game("services/dungeon/dungeonAuthority");
  let haveTemplates = false;
  try { haveTemplates = Boolean(authority.getTemplateByID(finds.TIERS[2].templateID)); } catch (_) { haveTemplates = false; }
  if (!haveTemplates) console.log("   --    this EveJS has no site templates, so the deposits' contents are not checked");
  for (const [tier, spec] of haveTemplates ? Object.entries(finds.TIERS) : []) {
    const template = authority.getTemplateByID(spec.templateID);
    assert.ok(template && String(template.siteFamily).toLowerCase() === "ore", `tier ${tier}: ${spec.templateID} is not an ore site`);
    const contents = finds._testing.oreHints(Number(tier), () => 0.5);
    assert.ok(contents.ores.length >= 1 && contents.moon.length === 2, JSON.stringify(contents));
    assert.strictEqual(contents.hints.miningRocks.length, template.populationHints.miningRocks.length + 2);
    // The game seats no more rocks than the deposit's cap, so the cap grows by the six added.
    const cap = (hints) => Number((hints.exactContentCaps || {}).miningRocks) || 0;
    if (cap(template.populationHints)) assert.strictEqual(cap(contents.hints), cap(template.populationHints) + 6, `tier ${tier}: the cap leaves the moon ore out`);
    for (const name of contents.moon) {
      assert.ok(spec.moon.includes(name), `${name} is not tier ${tier} moon ore`);
      const type = registry.resolveItemByName(name);
      assert.ok(type && type.match && contents.hints.miningRocks.some((rock) => Number(rock.typeID) === Number(type.match.typeID) && rock.count === 3 && rock.quantity >= 2000), name);
    }
  }
  // A find stands on about the belt's own orbit, away from the belt.
  const belt = places.subjectsOfKind("belt", SYSTEM_ID, null)[0] || { kind: "belt", key: "belt:1", position: { x: 200_000_000_000, y: 1_000_000_000, z: 100_000_000_000 } };
  const spot = finds._testing.placeFor(belt.position, () => 0.5);
  const flat = (point) => Math.hypot(point.x, point.z);
  assert.ok(flat(spot) > flat(belt.position) * 0.8 && flat(spot) < flat(belt.position) * 1.2);
  assert.ok(Math.hypot(spot.x - belt.position.x, spot.z - belt.position.z) > 1_000_000_000, "the find stands in the belt");
  // No roll for a planet, none on a miss, and none with no scene to stand in.
  assert.strictEqual(finds.roll({ systemID: SYSTEM_ID, random: () => 0 }, planets[0], "Jita"), null);
  assert.strictEqual(finds.roll({ systemID: SYSTEM_ID, random: () => 0.99, scene: { systemID: SYSTEM_ID } }, belt, "Jita"), null);
  assert.strictEqual(finds.roll({ systemID: SYSTEM_ID, random: () => 0 }, belt, "Jita"), null);
  assert.strictEqual(finds._testing.gasTemplateOf(SYSTEM_ID, { key: "gas:site1" }), null, "Jita has a gas site in an empty game");
  assert.strictEqual(finds._testing.sentenceList(["Kernite", "Omber", "Zeolites"]), "Kernite, Omber and Zeolites");
});

check("a finished probe in a scene is surveyed and removed by the tick, and other probes go on to the game", () => {
  const upstream = game("services/exploration/probes/surveyProbeRuntime");
  assert.notStrictEqual(upstream.tickScene.name, "", "the tick is not wrapped");
  surveys.forget(CHARACTER_ID);
  emptyFlag(DATA_FLAG);
  const target = planets[1];
  const origin = { x: target.position.x + target.radius + 20_000_000, y: target.position.y, z: target.position.z };
  const probeType = family.probeByKey("planetary").typeID;
  const state = (probeID, completeAtMs) => ({ ownerID: CHARACTER_ID, launcherCharacterID: CHARACTER_ID, sourceShipID: ship.itemID, solarSystemID: SYSTEM_ID,
    probeID, typeID: probeType, launchedAtMs: 1, completeAtMs, chargeConsumed: true, origin, direction: places.unit(toward(origin, target.position)) });
  const entity = (probeID, completeAtMs) => ({ itemID: probeID, typeID: probeType, categoryID: 8, groupID: 492,
    customInfo: upstream._testing.buildCustomInfoWithState("", state(probeID, completeAtMs)) });
  const removed = [];
  const scene = { systemID: SYSTEM_ID, staticEntities: [], dynamicEntities: new Map([[9001, entity(9001, 1000)], [9002, entity(9002, 9_000_000)]]),
    getSessions: () => [], sessions: new Map(),
    destroyInventoryBackedDynamicEntity(id) { removed.push(id); this.dynamicEntities.delete(id); return { success: true }; } };
  const seen = [];
  const outcome = probes.tick((givenScene) => { seen.push([...givenScene.dynamicEntities.keys()]); return { completed: 0, rolledBack: 0, results: [] }; }, scene, 5000);
  assert.deepStrictEqual(outcome, { completed: 0, rolledBack: 0, results: [] });
  assert.deepStrictEqual(removed, [9001]);
  assert.deepStrictEqual(seen, [[9002]], "the game's tick saw the finished probe");
  assert.ok(surveys.surveyOf(CHARACTER_ID, SYSTEM_ID, target.key), "the probe's survey is not on record");
  assert.ok(inFlag(DATA_FLAG, family.dataFor("planetary").typeID) > 0);
  // The probe window's destination for a probe in flight.
  const flying = grantTo(ship.itemID, CARGO, probeType, 1);
  itemStore.updateInventoryItem(flying.itemID, (row) => ({ ...row, customInfo: upstream._testing.buildCustomInfoWithState("", state(flying.itemID, 9_000_000)) }));
  assert.deepStrictEqual(surveys.destinationOf(CHARACTER_ID, flying.itemID), { ours: true, destination: target.title, kind: "planet" });
  assert.deepStrictEqual(surveys.destinationOf(CHARACTER_ID, ship.itemID), { ours: false });
  itemStore.removeInventoryItem(flying.itemID);
  // A probe whose system stood still while it flew (nobody was there, its pilot included) is
  // removed without a survey, even when its flight is over by then.
  const other = planets[2];
  const otherOrigin = { x: other.position.x + other.radius + 20_000_000, y: other.position.y, z: other.position.z };
  const left = { itemID: 9003, typeID: probeType, categoryID: 8, groupID: 492,
    customInfo: upstream._testing.buildCustomInfoWithState("", { ...state(9003, 30_000), origin: otherOrigin, direction: places.unit(toward(otherOrigin, other.position)) }) };
  scene.dynamicEntities = new Map([[9003, left]]);
  const pass = () => ({ completed: 0, rolledBack: 0, results: [] });
  probes.tick(pass, scene, 10_000);
  probes.tick(pass, scene, 20_000);
  assert.deepStrictEqual(removed, [9001], "a probe in flight was removed");
  probes.tick(pass, scene, 60_000);
  assert.deepStrictEqual(removed, [9001, 9003], "the probe left behind was not removed");
  assert.strictEqual(surveys.surveyOf(CHARACTER_ID, SYSTEM_ID, other.key), null, "a probe left behind recorded its survey");
});

check("the launcher lets Core Scanner Probes through, and refuses combat probes and a second kind while probes are out", () => {
  const DogmaService = game("services/dogma/dogmaService");
  const prototype = (DogmaService.prototype ? DogmaService : DogmaService.DogmaService || DogmaService.default).prototype;
  for (const name of ["_resolveValidatedSurveyProbeLaunchContext", "_launchSurveyProbeFromContext", "_throwProbeLaunchUserError", "Handle_LoadAmmo"]) {
    assert.strictEqual(typeof prototype[name], "function", `${name} is not on the dogma service`);
  }
  const moduleItem = grantTo(ship.itemID, HIGH_SLOT, family.launchers()[0].typeID, 1, { singleton: 1 });
  itemStore.updateInventoryItem(moduleItem.itemID, (row) => ({ ...row, singleton: 1, moduleState: { online: true } }));
  refresh();
  const module = itemStore.findItemById(moduleItem.itemID);
  assert.strictEqual(launcher.isOurLauncher(module), true);
  assert.strictEqual(launcher.isCoreScannerProbe(CORE_PROBE), true);
  assert.strictEqual(launcher.isCoreScannerProbe(COMBAT_PROBE), false);
  assert.strictEqual(liveFitting.isChargeCompatibleWithModule(module.typeID, CORE_PROBE), true, "the launcher does not take core probes");
  assert.strictEqual(liveFitting.isChargeCompatibleWithModule(module.typeID, family.probeByKey("planetary").typeID), true, "the launcher does not take survey probes");
  // The replacement is what the dogma service itself calls: its group refusal no longer throws
  // for our launcher, and still throws for another module.
  assert.doesNotThrow(() => prototype._throwProbeLaunchUserError.call(Object.create(prototype), "INVALID_LAUNCHER", module));
  assert.throws(() => prototype._throwProbeLaunchUserError.call(Object.create(prototype), "INVALID_LAUNCHER", { typeID: 33270, groupID: 1226 }));
  // The scanner launch's group refusal passes for our launcher, and for no other module or reason.
  let thrown = 0;
  const original = () => { thrown += 1; };
  launcher.throwProbeLaunchError(original, "INVALID_LAUNCHER", module);
  assert.strictEqual(thrown, 0);
  launcher.throwProbeLaunchError(original, "NO_CHARGES", module);
  launcher.throwProbeLaunchError(original, "INVALID_LAUNCHER", { typeID: 33270, groupID: 1226 });
  assert.strictEqual(thrown, 2);
  // An empty launcher, or one with survey probes, launches the game's way.
  let stock = 0;
  const dogma = { _resolveValidatedProbeLaunchContext: () => ({ moduleItem: module, requestedCount: 8 }), _launchProbesFromContext: (s, context) => ({ launched: context.requestedCount }) };
  launcher.resolveContext(dogma, () => { stock += 1; return { stock: true }; }, session, module.itemID);
  assert.strictEqual(stock, 1);
  const cores = grantTo(ship.itemID, CARGO, CORE_PROBE, 8);
  const loaded = itemStore.updateInventoryItem(cores.itemID, (row) => ({ ...row, flagID: module.flagID }));
  assert.ok(loaded && loaded.success);
  refresh();
  assert.strictEqual(launcher.holdsScannerProbes(module.itemID), true);
  const context = launcher.resolveContext(dogma, () => { stock += 1; }, session, module.itemID);
  assert.strictEqual(context.reverieScannerLaunch, true);
  assert.deepStrictEqual(launcher.launchFromContext(dogma, () => { stock += 1; }, session, context), { launched: 8 });
  launcher.launchFromContext(dogma, () => { stock += 1; }, session, { moduleItem: module });
  assert.strictEqual(stock, 2);
  // Loading.
  const combat = grantTo(ship.itemID, CARGO, COMBAT_PROBE, 1);
  const survey = grantTo(ship.itemID, CARGO, family.probeByKey("planetary").typeID, 5);
  const args = (chargeID) => [ship.itemID, { type: "list", items: [module.itemID] }, { type: "list", items: [chargeID] }, ship.itemID];
  const unwrap = (value) => (value && value.type === "list" ? value.items : value);
  assert.strictEqual(launcher.refusalFor(args(combat.itemID), session, unwrap),
    "Expedition Survey Probe Launcher I can launch Core Scanner Probes, but combat scanner probes need an Expanded Probe Launcher.");
  assert.strictEqual(launcher.refusalFor(args(survey.itemID), session, unwrap), null);
  assert.strictEqual(launcher.refusalFor(args(cores.itemID), session, unwrap), null);
  const before = notices.length;
  assert.strictEqual(launcher.refuseLoad(args(combat.itemID), session, unwrap), true);
  assert.strictEqual(notices.length, before + 1);
});

check("NPC loot gains survey probes and the launcher, each less often than ammunition", () => {
  const loot = own("loot");
  const family = own("family");
  const always = () => 0;
  const never = () => 0.999999;
  assert.deepStrictEqual(loot.roll({ random: never }), []);
  const drops = loot.roll({ random: always });
  assert.strictEqual(drops.length, 2);
  assert.ok(family.probes().some((probe) => probe.typeID === drops[0].typeID), `not a probe: ${JSON.stringify(drops[0])}`);
  assert.strictEqual(drops[0].quantity, loot.PROBE_STACK[0]);
  assert.deepStrictEqual(drops[1], { typeID: family.launchers()[0].typeID, quantity: 1 });
  const top = loot.roll({ random: () => 0.004 });
  assert.strictEqual(top.length, 2);
  // 1.5 in 100 for probes and 0.5 in 100 for the launcher, by the defaults.
  assert.strictEqual(loot.roll({ random: () => 0.014 }).length, 1);
  assert.strictEqual(loot.roll({ random: () => 0.016 }).length, 0);
  // Through the game's own loot roll.
  const npcLoot = game("space/npc/npcLoot");
  const entries = npcLoot.rollNpcLootEntries({ entries: [], minEntries: 1, maxEntries: 1 }, { random: always, source: {} });
  assert.ok(Array.isArray(entries) && entries.some((entry) => entry.typeID === family.launchers()[0].typeID), `no launcher in ${JSON.stringify(entries)}`);
  assert.ok(entries.some((entry) => family.probes().some((probe) => probe.typeID === entry.typeID) && entry.quantity >= 2));
  const quiet = npcLoot.rollNpcLootEntries({ entries: [], minEntries: 0, maxEntries: 0 }, { random: always, source: {} });
  assert.ok(!quiet.some((entry) => entry.typeID === family.launchers()[0].typeID), "a table with no random loot gained a launcher");
});

check("the client's calls answer in JSON on the dynamic item service", () => {
  // The core runs a mod's init once the server has booted, which this process never does.
  require(path.join(__dirname, "..", "server", "index.js")).init(globalThis[Symbol.for("reverie.exploration.api")]);
  const Service = game("services/dogma/dynamicItemService");
  const call =(name, args) => JSON.parse(Service.prototype[name].call({}, args, { ...session, shipid: ship.itemID }));
  const listed = call("Handle_ReverieExplorationLog", []);
  assert.strictEqual(listed.ok, true);
  assert.ok(listed.entries.length >= 1 && listed.newest === listed.entries[0].id);
  const report = call("Handle_ReverieExplorationReport", [listed.newest]);
  assert.strictEqual(report.ok && report.id, listed.newest);
  assert.match(call("Handle_ReverieExplorationReport", ["nope"]).error, /no longer in your survey log/);
  const surveyed = call("Handle_ReverieExplorationSurveyed", []);
  assert.deepStrictEqual([surveyed.systemID, surveyed.surveyed], [SYSTEM_ID, surveys.surveyedItems(CHARACTER_ID, SYSTEM_ID)]);
  assert.deepStrictEqual(call("Handle_ReverieExplorationProbe", [ship.itemID]), { ok: true, ours: false });
  assert.ok(fs.existsSync(path.join(core.paths.localDir, "reverie-exploration", "surveys.json")), "the surveys are not on disk");
  assert.ok(fs.existsSync(path.join(core.paths.localDir, "reverie-exploration", "surveyLog.json")), "the survey log is not on disk");
});

console.log(failures ? `-- ${failures} failed` : "-- workflow passed");
// The store's writes are flushed by the game's own exit path.
setTimeout(() => process.exit(failures ? 1 : 0), 200);
