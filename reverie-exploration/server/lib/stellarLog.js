"use strict";

// The Stellar Log: a pilot's record of every system they have surveyed, one page per system, and
// a catalogue of the kinds of thing their probes have recorded. Ported from Scarlet's
// server/src/space/stellarLog.js, with the same three answers (list, system, catalogue) in the
// same shapes, less everything that belongs to the hyperweave (seals, glyphs, familiarity, depth,
// phenomena, rare worlds, points of interest, connections, who holds a system).
//
// Nothing is stored here. Every answer is gathered from what the pilot already holds:
//   surveys.js    which subjects the pilot surveyed in which system, what each paid, which were
//                 first on record, and which systems are fully surveyed
//   places.js     the game's own map: a system's star, planets and belts
//   traits.js     what a planetary survey read on a planet
//
// A system is in the log once the pilot has surveyed anything in it. Its page lists every planet
// the map shows there (New Eden's charts are public), and a planet carries a survey only once a
// probe of the pilot's has recorded it. Fields are listed once surveyed. The catalogue names only
// the kinds the pilot has surveyed, and never says how many kinds there are.

const { tryGame, toInt } = require("./game");
const places = require("./places");
const traitTable = require("./traits");
const featureTable = require("./features");
const surveys = require("./surveys");

const AU = 149_597_870_700;
const FIELD_WORDS = Object.freeze({ belt: "Asteroid belt", ice: "Ice field", gas: "Gas cloud" });
const FIELD_NAMES = Object.freeze({ belt: "Asteroid Belt", ice: "Ice Field", gas: "Gas Cloud" });
const ROMAN = [[1000, "M"], [900, "CM"], [500, "D"], [400, "CD"], [100, "C"], [90, "XC"], [50, "L"], [40, "XL"], [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]];

const iso = (atMs) => (Number(atMs) > 0 ? new Date(Number(atMs)).toISOString() : "");
const round = (value, places_ = 2) => Number((Number(value) || 0).toFixed(places_));
function roman(number) {
  let left = Math.max(0, toInt(number));
  let out = "";
  for (const [value, letters] of ROMAN) while (left >= value) { out += letters; left -= value; }
  return out;
}

function pilotName(characterID) {
  try {
    const store = tryGame("gameStore/index");
    const found = store && store.read("characters", `/${toInt(characterID)}`);
    return (found && found.success !== false && found.data && found.data.characterName) || "";
  } catch (_) {
    return "";
  }
}

// The pilot's surveys by system: { [systemID]: { [subjectKey]: entry } }.
const recordOf = (characterID) => surveys._testing.load().pilots[String(toInt(characterID))] || {};
const completeOf = (characterID) => surveys._testing.load().complete[String(toInt(characterID))] || {};

// A subject's survey as the window shows it, or null.
function surveyView(systemID, subject, entry) {
  if (!entry) return null;
  return { units: toInt(entry.units), first: entry.first === true, at: iso(entry.atMs), observation: places.observationOf(systemID, subject) };
}

// The system's star and planets from the map, the planets in orbit order.
function bodiesOf(systemID) {
  const [star] = places.subjectsOfKind("star", systemID, null);
  const planets = places.subjectsOfKind("planet", systemID, null).sort((a, b) => a.orbitM - b.orbitM);
  return { star: star || null, planets };
}

// A planet's numeral: what follows the system's name in its own ("Jita IV" is IV), or its place in orbit.
function numeralOf(systemName, planet, index) {
  const name = String(planet.name || "");
  return name.startsWith(`${systemName} `) && name.length > systemName.length + 1 ? name.slice(systemName.length + 1) : roman(index);
}

// One system's line in the log.
function rowOf(characterID, systemID, surveyed, complete) {
  const map = places.systemOf(systemID) || {};
  const { star, planets } = bodiesOf(systemID);
  const entries = Object.values(surveyed || {}).filter(Boolean);
  const times = entries.map((entry) => Number(entry.atMs) || 0).filter((atMs) => atMs > 0);
  return {
    systemID: toInt(systemID),
    name: places.systemName(systemID),
    region: map.regionName || "",
    security: round(map.security, 1),
    star: star ? { look: star.look, radius: star.radius, typeID: star.typeID } : null,
    planets: planets.length,
    surveys: entries.length,
    firstOnRecord: entries.some((entry) => entry.first === true),
    fullySurveyed: Boolean(complete && complete[String(toInt(systemID))]),
    firstSeen: times.length ? iso(Math.min(...times)) : "",
    lastSeen: times.length ? iso(Math.max(...times)) : "",
  };
}

// The log's front page: { characterID, pilot, systems: [row], totals }, the systems newest first.
function list(characterID) {
  const record = recordOf(characterID);
  const complete = completeOf(characterID);
  const systems = Object.keys(record)
    .filter((systemID) => Object.keys(record[systemID] || {}).length)
    .map((systemID) => rowOf(characterID, systemID, record[systemID], complete))
    .sort((a, b) => (a.lastSeen < b.lastSeen ? 1 : a.lastSeen > b.lastSeen ? -1 : a.systemID - b.systemID));
  let firsts = 0;
  for (const subjects of Object.values(record)) for (const entry of Object.values(subjects || {})) if (entry && entry.first === true) firsts += 1;
  return {
    characterID: toInt(characterID),
    pilot: pilotName(characterID),
    systems,
    totals: {
      systems: systems.length,
      firsts,
      surveys: systems.reduce((sum, row) => sum + row.surveys, 0),
      fullySurveyed: systems.filter((row) => row.fullySurveyed).length,
    },
  };
}

const fieldKindOf = (key) => { const kind = String(key).split(":")[0]; return FIELD_WORDS[kind] ? kind : null; };

// The features of a system that the pilot's astrometric survey of it recorded.
function featuresHeld(systemID, entry) {
  const held = new Set(((entry && entry.features) || []).map(String));
  return held.size ? featureTable.featuresOf(systemID).filter((feature) => held.has(feature.key)) : [];
}

// One system's page, or { error } for a system the pilot has surveyed nothing in.
function system(characterID, systemID) {
  const id = toInt(systemID);
  const surveyed = recordOf(characterID)[String(id)] || {};
  if (!Object.keys(surveyed).length) return { error: "This system is not in your stellar log." };
  const complete = completeOf(characterID);
  const row = rowOf(characterID, id, surveyed, complete);
  const { star, planets } = bodiesOf(id);
  const starView = star ? {
    name: star.title, typeID: star.typeID, typeName: places.typeName(star.typeID), look: star.look, radius: star.radius,
    survey: surveyView(id, star, surveyed[star.key]),
  } : null;
  const planetViews = planets.map((planet, at) => {
    const entry = surveyed[planet.key];
    const survey = surveyView(id, planet, entry);
    if (survey) {
      const held = new Set((entry.traits || []).map(String));
      survey.traits = traitTable.readingsOf(id, planet).filter((trait) => held.has(trait.key))
        .map((trait) => ({ key: trait.key, name: trait.name, reading: trait.reading }));
    }
    return {
      index: at + 1, numeral: numeralOf(row.name, planet, at + 1), name: planet.name, typeID: planet.typeID, typeName: places.typeName(planet.typeID),
      look: planet.look, orbitAU: round(planet.orbitM / AU), radius: planet.radius, survey,
    };
  });
  // The fields the pilot's probes have surveyed here, in the order they were surveyed.
  const fields = Object.entries(surveyed)
    .filter(([key]) => fieldKindOf(key))
    .sort((a, b) => (Number(a[1].atMs) || 0) - (Number(b[1].atMs) || 0))
    .map(([key, entry]) => {
      const kind = fieldKindOf(key);
      const subject = { key, kind, look: places.FIELDS[kind].look };
      const label = String(entry.name || FIELD_NAMES[kind]).replace(new RegExp(` in ${row.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`), "");
      return { key, kind, look: subject.look, word: FIELD_WORDS[kind], label, survey: surveyView(id, subject, entry) };
    });
  const [fixSubject] = places.subjectsOfKind("system", id, null);
  const fix = fixSubject ? surveyView(id, fixSubject, surveyed[fixSubject.key]) : null;
  // The system's features that the astrometric survey recorded, listed as a planet's traits are.
  if (fix) fix.traits = featuresHeld(id, surveyed[fixSubject.key]).map((feature) => ({ key: feature.key, name: feature.name, reading: feature.reading }));
  const done = complete[String(id)] || null;
  return {
    ...row,
    size: { planets: planets.length, outerAU: planets.length ? round(planets[planets.length - 1].orbitM / AU) : 0, starRadius: star ? star.radius : 0 },
    star: starView,
    stars: starView ? [starView] : [],
    planets: planetViews,
    moons: [],
    fields,
    fix,
    surveyList: Object.entries(surveyed)
      .map(([key, entry]) => ({ key, name: key === "fix" ? "Astrometric fix" : String(entry.name || key), units: toInt(entry.units), first: entry.first === true, at: iso(entry.atMs), atMs: Number(entry.atMs) || 0 }))
      .sort((a, b) => a.atMs - b.atMs)
      .map(({ atMs, ...rest }) => rest),
    completeSurvey: done ? { at: iso(done.atMs), units: toInt(done.units) } : null,
  };
}

// The catalogue: the kinds of planet, star, planet feature, system feature and field the pilot has surveyed, and
// every planet surveyed, newest first. Only what the pilot has surveyed is sent.
function catalogue(characterID) {
  const record = recordOf(characterID);
  const complete = completeOf(characterID);
  const types = new Map();
  const stars = new Map();
  const features = new Map();
  const fields = new Map();
  const systemFeatures = new Map();
  const planetRows = [];
  // The first of a kind is the earliest survey of it.
  const earliest = (held, first) => (!held.first || first.atMs < held.first.atMs ? first : held.first);
  for (const [systemKey, surveyed] of Object.entries(record)) {
    if (!Object.keys(surveyed || {}).length) continue;
    const systemID = toInt(systemKey);
    const map = places.systemOf(systemID) || {};
    const systemName = places.systemName(systemID);
    const region = map.regionName || "";
    const { star, planets } = bodiesOf(systemID);
    planets.forEach((planet, at) => {
      const entry = surveyed[planet.key];
      if (!entry) return;
      const atMs = Number(entry.atMs) || 0;
      const where = { systemID, system: systemName, region, planet: planet.name, at: iso(atMs), atMs };
      const card = types.get(planet.look) || { key: planet.look, name: places.typeName(planet.typeID), rare: false, known: true, typeID: planet.typeID,
        count: 0, surveyed: 0, firsts: 0, units: 0, first: null };
      card.count += 1;
      card.surveyed += 1;
      card.firsts += entry.first === true ? 1 : 0;
      card.units += toInt(entry.units);
      card.first = earliest(card, where);
      if (card.first === where) { card.typeID = planet.typeID; card.name = places.typeName(planet.typeID); }
      types.set(planet.look, card);
      const held = new Set((entry.traits || []).map(String));
      const traits = traitTable.readingsOf(systemID, planet).filter((trait) => held.has(trait.key));
      for (const trait of traits) {
        const cell = features.get(trait.key) || { key: trait.key, name: trait.name, known: true, count: 0, first: null };
        cell.count += 1;
        cell.first = earliest(cell, where);
        features.set(trait.key, cell);
      }
      planetRows.push({ systemID, system: systemName, region, index: at + 1, name: planet.name, key: planet.look, look: planet.look, rare: false,
        typeID: planet.typeID, typeName: places.typeName(planet.typeID), orbitAU: round(planet.orbitM / AU), radius: planet.radius, at: iso(atMs), atMs,
        survey: { units: toInt(entry.units), first: entry.first === true, at: iso(atMs) }, traits: traits.map((trait) => ({ key: trait.key, name: trait.name })) });
    });
    if (star && surveyed[star.key]) {
      const atMs = Number(surveyed[star.key].atMs) || 0;
      const where = { systemID, system: systemName, region, at: iso(atMs), atMs };
      const cell = stars.get(star.look) || { look: star.look, typeID: star.typeID, name: places.typeName(star.typeID), known: true, primary: 0, companion: 0, first: null };
      cell.primary += 1;
      cell.first = earliest(cell, where);
      if (cell.first === where) { cell.typeID = star.typeID; cell.name = places.typeName(star.typeID); }
      stars.set(star.look, cell);
    }
    for (const feature of featuresHeld(systemID, surveyed.fix)) {
      const atMs = Number(surveyed.fix.atMs) || 0;
      const where = { systemID, system: systemName, region, at: iso(atMs), atMs };
      const cell = systemFeatures.get(feature.key) || { key: feature.key, name: feature.name, known: true, count: 0, first: null };
      cell.count += 1;
      cell.first = earliest(cell, where);
      systemFeatures.set(feature.key, cell);
    }
    for (const [key, entry] of Object.entries(surveyed)) {
      const kind = fieldKindOf(key);
      if (!kind || !entry) continue;
      const atMs = Number(entry.atMs) || 0;
      const where = { systemID, system: systemName, region, at: iso(atMs), atMs };
      const cell = fields.get(kind) || { key: kind, name: FIELD_NAMES[kind], look: places.FIELDS[kind].look, known: true, count: 0, surveyed: 0, first: null };
      cell.count += 1;
      cell.surveyed += 1;
      cell.first = earliest(cell, where);
      fields.set(kind, cell);
    }
  }
  const plain = (first) => { if (!first) return null; const { atMs, ...rest } = first; return rest; };
  const byFirst = (rows) => rows.sort((a, b) => (a.first ? a.first.atMs : 0) - (b.first ? b.first.atMs : 0)).map((row) => ({ ...row, first: plain(row.first) }));
  planetRows.sort((a, b) => b.atMs - a.atMs || a.systemID - b.systemID || a.index - b.index);
  return {
    characterID: toInt(characterID),
    pilot: pilotName(characterID),
    totals: {
      planets: planetRows.length,
      surveyed: planetRows.length,
      firsts: planetRows.filter((planet) => planet.survey.first).length,
      fullySurveyed: Object.keys(complete).length,
      types: { have: types.size },
      stars: { have: stars.size },
      traits: { have: features.size },
      fields: { have: fields.size },
      systemFeatures: { have: systemFeatures.size },
    },
    types: byFirst([...types.values()]),
    stars: byFirst([...stars.values()]),
    traits: byFirst([...features.values()]),
    fields: byFirst([...fields.values()]),
    systemFeatures: byFirst([...systemFeatures.values()]),
    planets: planetRows.map(({ atMs, ...rest }) => rest),
  };
}

function status() {
  const pilots = surveys._testing.load().pilots;
  return { pilots: Object.keys(pilots).length, systems: Object.values(pilots).reduce((sum, record) => sum + Object.keys(record || {}).length, 0) };
}

module.exports = { list, system, catalogue, status, _testing: { roman, numeralOf } };
