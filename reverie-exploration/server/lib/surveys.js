"use strict";

// What a finished survey probe records, and each pilot's record of what they have surveyed.
//
// The survey data goes into the launching ship's Data Storage through Reverie's Data (its "data"
// service; what does not fit there is written to data chips in the cargo hold). A survey pays:
//
//   units of the subject (places.js) plus the units of a planet's traits (traits.js),
//     x the hull's sensor quality (0.75 to 1.25, from its strongest sensor),
//     x `firstBonus` when no pilot on this server has surveyed the subject before,
//     x `unitsPercent` / 100,
//   + `newKindUnits` for each kind of thing the pilot has never surveyed before (a planet type, a
//     trait, a star's look, a kind of field),
//   + `completePercent` of what the system's surveys recorded, on the survey that completes the
//     pilot's record of the system (every planet, the star and the astrometric fix).
//
// Each pilot surveys a subject once. A survey that a full Data Storage cut short keeps what is
// owed (`short`), and the next probe aimed at the subject recovers it.
//
// State: <_local>/reverie-exploration/surveys.json, written on every survey:
//   pilots    { [characterID]: { [systemID]: { [subjectKey]: { probe, name, units, first, atMs,
//               itemIDs, traits?, kinds?, kindUnits?, short? } } } }
//   firsts    { [systemID]: { [subjectKey]: { characterID, atMs } } }
//   kinds     { [characterID]: { [kindKey]: atMs } }
//   complete  { [characterID]: { [systemID]: { atMs, units } } }

const { game, tryGame, service, stateFile, readState, writeState, number, log, toInt, sessionOf, notify } = require("./game");
const family = require("./family");
const places = require("./places");
const traitTable = require("./traits");
const surveyLog = require("./surveyLog");

const STATE_KEY = Symbol.for("reverie.exploration.surveys");
const fmt = (n) => Math.round(n).toLocaleString("en-US");
const file = () => stateFile("surveys.json");

function runtime() {
  if (!globalThis[STATE_KEY]) globalThis[STATE_KEY] = { state: null, totals: { probes: 0, surveys: 0, units: 0, nothing: 0, repeats: 0, recovered: 0 }, recent: [] };
  return globalThis[STATE_KEY];
}
function load() {
  const rt = runtime();
  if (!rt.state) {
    rt.state = readState(file());
    for (const key of ["pilots", "firsts", "kinds", "complete"]) if (!rt.state[key] || typeof rt.state[key] !== "object") rt.state[key] = {};
  }
  return rt.state;
}
function save() {
  try { writeState(file(), load()); } catch (error) { log().warn(`[reverie-exploration] could not save the surveys: ${error.message}`); }
}
function note(entry) {
  const rt = runtime();
  rt.recent.unshift({ at: new Date().toISOString(), ...entry });
  if (rt.recent.length > 30) rt.recent.length = 30;
}

const firstBonus = () => number("firstBonus", 2, 1, 100);
const unitsPercent = () => number("unitsPercent", 100, 0, 10_000);
const newKindUnits = () => number("newKindUnits", 5, 0, 1000);
const completePercent = () => number("completePercent", 25, 0, 1000);

function surveyOf(characterID, systemID, subjectKey) {
  const pilot = load().pilots[String(toInt(characterID))];
  const system = pilot && pilot[String(toInt(systemID))];
  return (system && system[subjectKey]) || null;
}
function recordSurvey(characterID, systemID, subjectKey, entry) {
  const pilots = load().pilots;
  const pilot = pilots[String(toInt(characterID))] || (pilots[String(toInt(characterID))] = {});
  const system = pilot[String(toInt(systemID))] || (pilot[String(toInt(systemID))] = {});
  system[subjectKey] = entry;
}

// The objects in space this pilot has surveyed in the system, which the overview shows in green.
function surveyedItems(characterID, systemID) {
  const system = (load().pilots[String(toInt(characterID))] || {})[String(toInt(systemID))] || {};
  const out = new Set();
  for (const entry of Object.values(system)) for (const id of (entry && entry.itemIDs) || []) if (toInt(id) > 0) out.add(toInt(id));
  return [...out];
}

// How well the launching hull's sensors read the probe's broadcast: 0.75 to 1.25.
const SENSORS = ["scanRadarStrength", "scanLadarStrength", "scanMagnetometricStrength", "scanGravimetricStrength"];
function qualityOf(shipTypeID) {
  let strongest = 0;
  try {
    const fitting = game("services/fitting/liveFittingState");
    for (const name of SENSORS) strongest = Math.max(strongest, Number(fitting.getTypeAttributeValue(toInt(shipTypeID), name)) || 0);
  } catch (_) { strongest = 0; }
  return 0.75 + 0.5 * Math.max(0, Math.min(1, strongest / 30));
}

function typeOf(typeID) {
  try { return game("services/inventory/itemTypeRegistry").resolveItemByTypeID(toInt(typeID)) || null; } catch (_) { return null; }
}

// Puts units of a data type aboard the ship. -> { stored, left }.
function store(session, characterID, shipID, data, units) {
  const dataService = service("data", "1");
  if (!dataService || !(toInt(shipID) > 0) || !typeOf(data.typeID)) return { stored: 0, left: units };
  let result = null;
  try {
    result = dataService.grant(toInt(shipID), data.typeID, units, { characterID: toInt(characterID), session });
  } catch (error) {
    log().warn(`[reverie-exploration] survey data not stored: ${error.message}`);
  }
  if (!result) return { stored: 0, left: units };
  if (result.onChips > 0) {
    notify(session, `Your ship's Data Storage is full, so ${fmt(result.onChips)} units of ${data.name} were written to a data chip in your cargo hold.`);
  }
  if (result.left > 0) {
    notify(session, `Your ship's Data Storage is full, so ${fmt(result.left)} units of ${data.name} could not be stored. Once you have made room, another probe aimed at the same subject will recover them.`);
  }
  return { stored: toInt(result.stored), left: toInt(result.left) };
}

// The kinds a survey of this subject adds to a pilot's collection: [{ key, noun }].
function kindsOf(subject, traits) {
  const out = [];
  if (subject.kindKey && subject.noun) out.push({ key: subject.kindKey, noun: subject.noun });
  for (const trait of traits) out.push({ key: `trait:${trait.key}`, noun: trait.noun });
  return out;
}

// Whether this pilot has now surveyed every required subject of the system, and if so the bonus
// units. It is recorded, so it pays once per pilot and system.
function completion(characterID, systemID) {
  const complete = load().complete;
  const mine = complete[String(toInt(characterID))] || {};
  if (mine[String(toInt(systemID))]) return null;
  const required = places.requiredOf(systemID);
  if (!required.some((subject) => subject.kind === "planet" || subject.kind === "star")) return null;
  const surveyed = (load().pilots[String(toInt(characterID))] || {})[String(toInt(systemID))] || {};
  if (!required.every((subject) => surveyed[subject.key])) return null;
  const recorded = required.reduce((sum, subject) => sum + (Number(surveyed[subject.key].units) || 0), 0);
  const units = Math.round(recorded * completePercent() / 100);
  (complete[String(toInt(characterID))] || (complete[String(toInt(characterID))] = {}))[String(toInt(systemID))] = { atMs: Date.now(), units };
  return { units };
}

// Tells the pilot's client that the log and the surveyed objects changed.
function push(session, characterID, systemID, reportID) {
  if (!session || typeof session.sendNotification !== "function") return;
  try {
    session.sendNotification("OnReverieExploration", "clientID",
      [JSON.stringify({ newest: reportID || "", systemID: toInt(systemID), surveyed: surveyedItems(characterID, systemID) })]);
  } catch (_) { /* no client */ }
}

// The system's fix borrows its star's picture, and is not a star.
// A field has no single type either, so its kind is named.
const KIND_STATUS = Object.freeze({ system: "Solar System", ice: "Ice Field", gas: "Gas Cloud" });
const statusOf = (subject) => KIND_STATUS[subject.kind] || (subject.typeID ? (typeOf(subject.typeID) || {}).name || "" : "");

// A survey a full Data Storage cut short: the probe recovers what is still owed.
function recoverSurvey(job, subject, entry) {
  const { session, characterID, shipID, probe, systemID } = job;
  const data = family.dataFor(entry.probe || probe.key);
  const owedUnits = Math.round(Number(entry.short) || 0);
  const result = store(session, characterID, shipID, data, owedUnits);
  entry.short = result.left;
  if (!entry.short) delete entry.short;
  save();
  if (!result.stored) return { nothing: "Data Storage still full", subject: subject.key, left: result.left };
  runtime().totals.recovered += 1;
  const body = result.left
    ? `The ${probe.name} recovered part of the survey of ${subject.name} that your ship's Data Storage could not take before, and ${fmt(result.left)} units are still owed.`
    : `The ${probe.name} recovered the rest of the survey of ${subject.name} that your ship's Data Storage could not take before.`;
  const report = surveyLog.record(characterID, {
    title: subject.title, source: probe.name, system: places.systemName(systemID), status: statusOf(subject), picture: subject.typeID, look: subject.look,
    rewards: [{ label: "Recovered survey", quantity: result.stored, typeID: data.typeID, name: data.name }],
    body: [body],
    links: [{ text: data.name, href: `showinfo:${data.typeID}` }],
  });
  notify(session, `The ${probe.name} has recovered ${fmt(result.stored)} units of ${data.name} from your survey of ${subject.name}.`);
  push(session, characterID, systemID, report && report.id);
  return { subject: subject.key, name: subject.name, units: result.stored, recovered: true, stored: result.stored, left: result.left };
}

// A probe of ours has finished its flight. job: { session, characterID, shipID, shipTypeID,
// systemID, scene, probe, origin, heading, subject? (given by a test) }. -> what happened.
function survey(job) {
  const rt = runtime();
  rt.totals.probes += 1;
  const { session, characterID, shipID, probe } = job;
  const systemID = toInt(job.systemID);
  const system = places.systemName(systemID);
  const subject = job.subject || places.subjectFor(probe, systemID, job.scene, job.origin, job.heading);
  if (!subject) {
    rt.totals.nothing += 1;
    notify(session, `The ${probe.name} found no ${probe.what} within reach of its course, so it had nothing to survey.`);
    note({ characterID, systemID, probe: probe.key, nothing: true });
    return { nothing: "nothing within reach" };
  }
  const earlier = surveyOf(characterID, systemID, subject.key);
  if (earlier && Number(earlier.short) > 0) return recoverSurvey({ ...job, systemID }, subject, earlier);
  if (earlier) {
    rt.totals.repeats += 1;
    notify(session, `You have already surveyed ${subject.name}, so the ${probe.name} had nothing new to record there.`);
    return { nothing: "surveyed already", subject: subject.key };
  }
  const firsts = load().firsts[String(systemID)] || (load().firsts[String(systemID)] = {});
  const first = !firsts[subject.key];
  if (first) firsts[subject.key] = { characterID: toInt(characterID), atMs: Date.now() };
  const quality = qualityOf(job.shipTypeID);
  // A planet's traits are revealed by the survey and add their units.
  const traits = subject.kind === "planet" ? traitTable.readingsOf(systemID, subject) : [];
  const baseUnits = subject.units + traits.reduce((sum, trait) => sum + trait.units, 0);
  const plainUnits = Math.max(1, Math.round(baseUnits * quality * unitsPercent() / 100));
  const surveyUnits = Math.max(plainUnits, Math.round(baseUnits * quality * (first ? firstBonus() : 1) * unitsPercent() / 100));
  // The kinds this pilot has never surveyed before each add to the survey.
  const collection = load().kinds[String(toInt(characterID))] || (load().kinds[String(toInt(characterID))] = {});
  const newKinds = kindsOf(subject, traits).filter((kind) => !collection[kind.key]);
  for (const kind of newKinds) collection[kind.key] = Date.now();
  const kindUnits = Math.round(newKinds.length * newKindUnits() * unitsPercent() / 100);
  const units = surveyUnits + kindUnits;
  const data = family.dataFor(probe.key);
  recordSurvey(characterID, systemID, subject.key, { probe: probe.key, name: subject.name, units, first, atMs: Date.now(), itemIDs: subject.itemIDs || [],
    ...(traits.length ? { traits: traits.map((trait) => trait.key) } : {}),
    ...(newKinds.length ? { kinds: newKinds.map((kind) => kind.key), kindUnits } : {}) });
  // The survey that completes the pilot's record of the system pays a share of the whole.
  const completed = completion(characterID, systemID);
  const completeUnits = completed ? completed.units : 0;
  const result = store(session, characterID, shipID, data, units + completeUnits);
  // What did not fit stays owed on the survey, for the next probe aimed at the subject.
  if (result.left > 0) surveyOf(characterID, systemID, subject.key).short = result.left;
  save();
  rt.totals.surveys += 1;
  rt.totals.units += units + completeUnits;
  note({ characterID, systemID, subject: subject.key, units, first, ...(result.left ? { left: result.left } : {}), ...(completed ? { complete: completeUnits } : {}) });
  log().info(`[reverie-exploration] ${characterID} surveyed ${subject.name} (${subject.key}) in ${system}: ${units} ${data.name}${first ? ", first on record" : ""}${completed ? `, system complete (+${completeUnits})` : ""}`);
  const observation = places.observationOf(systemID, subject);
  const traitLines = traits.map((trait) => trait.reading).join(" ");
  const reward = (label, quantity) => ({ label, quantity, typeID: data.typeID, name: data.name });
  const rewards = [reward("Survey", plainUnits), reward("First survey on record", surveyUnits - plainUnits),
    reward("New to your catalogue", kindUnits), reward("System fully surveyed", completeUnits)];
  const leftLine = result.left ? (result.stored
    ? `Your ship's Data Storage filled up before the transfer was finished, so ${fmt(result.left)} units of the survey could not be stored. Once you have made room, another ${probe.name} aimed at ${subject.name} will recover them.`
    : `Your ship's Data Storage is full, so none of the survey could be stored. Once you have made room, another ${probe.name} aimed at ${subject.name} will recover it.`)
    : "";
  const report = surveyLog.record(characterID, {
    title: subject.title, source: probe.name, system, status: statusOf(subject), picture: subject.typeID, look: subject.look, rewards,
    body: [observation, traitLines, leftLine],
    links: [{ text: data.name, href: `showinfo:${data.typeID}` }],
  });
  notify(session, `The ${probe.name} has finished its survey of ${subject.name}, and its report is in your Survey Log.${completed ? ` ${system} has now been fully surveyed.` : ""}`);
  push(session, characterID, systemID, report && report.id);
  tell({ characterID: toInt(characterID), systemID, subject: subject.key, kind: subject.kind, name: subject.name, probe: probe.key,
    dataTypeID: data.typeID, units: units + completeUnits, first, newKinds: newKinds.length, systemComplete: Boolean(completed) });
  return { subject: subject.key, name: subject.name, units, first, stored: result.stored, left: result.left, observation,
    traits: traits.map((trait) => trait.key), kinds: newKinds.map((kind) => kind.key), kindUnits, complete: completeUnits, reportID: report && report.id };
}

// Other mods hear of each new survey (the "exploration" service's onSurvey). One listener per
// mod, kept on globalThis so a reload of either mod leaves one and only one in place.
const LISTENERS_KEY = Symbol.for("reverie.exploration.listeners");
const listeners = () => globalThis[LISTENERS_KEY] || (globalThis[LISTENERS_KEY] = new Map());
function onSurvey(modID, listener) {
  const key = String(modID || "");
  if (!key || typeof listener !== "function") throw new Error("onSurvey needs a mod ID and a function");
  listeners().set(key, listener);
  return () => { if (listeners().get(key) === listener) listeners().delete(key); };
}
function tell(event) {
  for (const [modID, listener] of listeners()) {
    try {
      listener(event);
    } catch (error) {
      log().warn(`[reverie-exploration] ${modID}'s survey listener failed: ${(error && error.stack) || error}`);
    }
  }
}

// What one of the pilot's probes in flight will survey, for the client's survey probe window:
// { ours, destination (null: nothing within reach) }.
function destinationOf(characterID, probeID) {
  let item = null;
  try { item = game("services/inventory/itemStore").findItemById(toInt(probeID)); } catch (_) { item = null; }
  const probe = item ? family.probeOf(item.typeID) : null;
  if (!probe) return { ours: false };
  const upstream = tryGame("services/exploration/probes/surveyProbeRuntime");
  const probeState = upstream ? upstream.getSurveyProbeStateFromSource(item) : null;
  if (!probeState) return { ours: true, destination: null };
  const owner = toInt(probeState.ownerID || probeState.launcherCharacterID || item.ownerID);
  if (owner && toInt(characterID) && owner !== toInt(characterID)) return { ours: true, destination: null };
  const systemID = toInt(probeState.solarSystemID || item.locationID);
  const subject = places.subjectFor(probe, systemID, places.sceneOfSystem(systemID), probeState.origin, probeState.direction);
  if (!subject) return { ours: true, destination: null };
  return { ours: true, destination: subject.kind === "system" ? places.systemName(systemID) : subject.title, kind: subject.kind };
}

// Takes a pilot's surveys and reports off the record (tests).
function forget(characterID) {
  const saved = load();
  const key = String(toInt(characterID));
  for (const [systemID, subjects] of Object.entries(saved.pilots[key] || {})) {
    const firsts = saved.firsts[systemID];
    for (const subjectKey of Object.keys(subjects || {})) {
      if (firsts && firsts[subjectKey] && toInt(firsts[subjectKey].characterID) === toInt(characterID)) delete firsts[subjectKey];
    }
    if (firsts && !Object.keys(firsts).length) delete saved.firsts[systemID];
  }
  delete saved.pilots[key];
  delete saved.kinds[key];
  delete saved.complete[key];
  save();
  surveyLog.forget(characterID);
}

function status() {
  const rt = runtime();
  return { file: file(), totals: { ...rt.totals }, pilots: Object.keys(load().pilots).length, recent: rt.recent.slice(0, 10) };
}

module.exports = { survey, destinationOf, surveyedItems, surveyOf, qualityOf, forget, status, push, sessionOf, onSurvey, _testing: { load, kindsOf, completion } };
