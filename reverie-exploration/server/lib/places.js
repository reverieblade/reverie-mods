"use strict";

// What there is to survey in a system, and which of it a probe reaches.
//
// Planets, the star and asteroid belts come from the game's own map of every system
// (space/worldData), so known space and wormhole space are covered alike. Ice fields and gas
// clouds are read from the system's scene, where the game places them.
//
// A subject: { key, kind, look, name, title, units, typeID, itemIDs, noun, kindKey, ... }.
//   key      what a pilot's record is kept under: planet:<itemID>, star:<itemID>,
//            belt:<itemID>, ice:<anchor itemID>, gas:<anchor itemID or site ID>, fix
//   kind     planet, star, system, belt, ice, gas
//   look     which observations describe it and which picture heads its report
//   name     as it reads inside a sentence ("Jita IV", "Jita's star", "the position of Jita")
//   title    its report's title in the Survey Log
//   itemIDs  the objects in space that are this subject, which the overview shows in green
//
// A probe reaches (the same rule for the finish and for the probe window's destination):
//   planetary     the nearest planet within range that lies ahead of the ship (within CONE_DEG of
//                 the heading, or wider when the planet fills more of the view)
//   field probes  the field of their kind within range that lies closest to the heading
//   stellar       the star, when it lies ahead within range
//   astrometric   the system, from anywhere

const { game, tryGame, seeded, toInt } = require("./game");

const CONE_DEG = 20;

const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const length = (v) => Math.hypot(v.x, v.y, v.z);
const toDeg = (rad) => (rad * 180) / Math.PI;
const point = (raw) => ({ x: Number(raw && raw.x) || 0, y: Number(raw && raw.y) || 0, z: Number(raw && raw.z) || 0 });
function unit(v) {
  const size = length(v || { x: 0, y: 0, z: 0 });
  return size > 0 ? { x: v.x / size, y: v.y / size, z: v.z / size } : { x: 1, y: 0, z: 0 };
}
// Degrees between the heading and the line from origin to target.
function angleTo(origin, heading, target) {
  const toward = unit(sub(target, origin));
  const dot = Math.max(-1, Math.min(1, heading.x * toward.x + heading.y * toward.y + heading.z * toward.z));
  return toDeg(Math.acos(dot));
}
const article = (word) => (/^[aeiou]/i.test(String(word)) ? "an" : "a");

// ---- What each kind of thing is worth ---------------------------------------------------

// Planet types of the game's map, by type ID. Temperate worlds are worth most to know about,
// gas and barren worlds least; a shattered planet is rare and outranks them all.
const PLANETS = Object.freeze({
  11: { look: "temperate", units: 10, noun: "a temperate world" },
  12: { look: "ice", units: 3, noun: "an ice world" },
  13: { look: "gas", units: 2, noun: "a gas giant" },
  2014: { look: "oceanic", units: 7, noun: "an oceanic world" },
  2015: { look: "lava", units: 5, noun: "a lava world" },
  2016: { look: "barren", units: 2, noun: "a barren world" },
  2017: { look: "storm", units: 5, noun: "a storm world" },
  2063: { look: "plasma", units: 5, noun: "a plasma world" },
  30889: { look: "shattered", units: 12, noun: "a shattered world" },
  73911: { look: "barren", units: 2, noun: "a barren world" },
});
const UNKNOWN_PLANET = Object.freeze({ look: "barren", units: 3, noun: "a barren world" });

// A star's look is the word in its type's name ("Sun K5 (Red Giant)"). A star pays by how rare
// its kind is on the game's map of 8,089 stars: the count of each kind is beside it. Any kind
// that is not listed pays as a rare star.
const STARS = Object.freeze({
  "orange radiant": { look: "radiant orange", units: 2 },            // 1,282
  "yellow small": { look: "small yellow", units: 2 },                // 1,026
  "orange": { look: "orange", units: 3 },                            // 885
  "yellow": { look: "yellow", units: 3 },                            // 870
  "orange bright": { look: "bright orange", units: 3 },              // 761
  "red giant": { look: "red giant", units: 3 },                      // 713
  "pink small": { look: "small pink", units: 4 },                    // 642
  "pink": { look: "pink", units: 4 },                                // 637
  "white dwarf": { look: "white dwarf", units: 7 },                  // 247
  "blue small": { look: "small blue", units: 7 },                    // 245
  "blue": { look: "blue", units: 7 },                                // 232
  "bright blue": { look: "bright blue", units: 8 },                  // 220
  "white": { look: "white", units: 8 },                              // 194
  "turbulent blue subgiant": { look: "turbulent blue subgiant", units: 12 }, // 106
  "gold immanence": { look: "gold immanence", units: 20 },           // 11, Pochven
  "divine immanence": { look: "divine immanence", units: 20 },       // 6, Pochven
  "fruitful immanence": { look: "fruitful immanence", units: 20 },   // 5, Pochven
  "glory immanence": { look: "glory immanence", units: 20 },         // 5, Pochven
  "disrupted blue small": { look: "disrupted small blue", units: 30 }, // 1
  "captured blue small": { look: "captured small blue", units: 30 },   // 1
});
const RARE_STAR_UNITS = 12;
function starOf(typeName) {
  const match = /\(([^)]+)\)/.exec(String(typeName || ""));
  const words = match ? match[1].trim().toLowerCase() : "";
  const known = STARS[words] || (words ? { look: words, units: RARE_STAR_UNITS } : { look: "yellow", units: 3 });
  const noun = /(giant|dwarf|subgiant)$/.test(known.look) ? `${article(known.look)} ${known.look}` : `${article(known.look)} ${known.look} star`;
  return { ...known, noun };
}

// Ice fields stand in few systems, so a survey of one pays three times a gas cloud's.
const FIELDS = Object.freeze({
  belt: { look: "rock", units: 4, noun: "an asteroid belt" },
  ice: { look: "ice", units: 15, noun: "an ice field" },
  gas: { look: "gas", units: 5, noun: "a gas cloud" },
});
const SYSTEM_UNITS = 6;

// ---- The game's map and scenes ----------------------------------------------------------

const world = () => game("space/worldData");
function systemOf(systemID) {
  try { return world().getSolarSystemByID(toInt(systemID)) || null; } catch (_) { return null; }
}
const systemName = (systemID) => { const row = systemOf(systemID); return (row && row.solarSystemName) || `System ${toInt(systemID)}`; };
function celestials(systemID) {
  try { return world().getCelestialsForSystem(toInt(systemID)) || []; } catch (_) { return []; }
}
function belts(systemID) {
  try { return world().getAsteroidBeltsForSystem(toInt(systemID)) || []; } catch (_) { return []; }
}
function typeName(typeID) {
  const row = (tryGame("services/inventory/itemTypeRegistry") || { resolveItemByTypeID: () => null }).resolveItemByTypeID(toInt(typeID));
  return (row && row.name) || "";
}

function sceneOfSession(session) {
  try {
    const runtime = game("space/runtime");
    return (typeof runtime.getSceneForSession === "function" && runtime.getSceneForSession(session)) || null;
  } catch (_) {
    return null;
  }
}
// The ordinary scene of a system that is loaded now (never an Abyssal room), or null.
function sceneOfSystem(systemID) {
  try {
    const runtime = game("space/runtime");
    const scenes = runtime.scenes;
    if (!scenes || typeof scenes.values !== "function") return null;
    for (const scene of scenes.values()) {
      if (!scene || toInt(scene.systemID) !== toInt(systemID)) continue;
      const descriptor = scene.sceneDescriptor || {};
      if (descriptor.kind && descriptor.kind !== "solarSystem" && descriptor.kind !== "solar-system") continue;
      return scene;
    }
  } catch (_) { /* no scene */ }
  return null;
}

// The ice fields and gas clouds standing in a scene: [{ kind, key, name, position, itemIDs }].
function fieldsIn(scene) {
  const out = new Map();
  const entities = scene && Array.isArray(scene.staticEntities) ? scene.staticEntities : [];
  const group = (id, kind, name) => {
    if (!out.has(id)) out.set(id, { kind, key: `${kind}:${id}`, name, positions: [], anchor: null, itemIDs: [] });
    return out.get(id);
  };
  for (const entity of entities) {
    if (!entity) continue;
    if (entity.generatedMiningSite === true && (entity.generatedMiningSiteKind === "ice" || entity.generatedMiningSiteKind === "gas")) {
      const kind = entity.generatedMiningSiteKind;
      const index = toInt(entity.generatedMiningSiteIndex);
      const field = group(`${kind}${index}`, kind, `${kind === "gas" ? "Gas Field" : "Ice Field"} ${index + 1}`);
      field.itemIDs.push(toInt(entity.itemID));
      if (entity.generatedMiningSiteAnchor === true) {
        field.anchor = point(entity.position);
        field.key = `${kind}:${toInt(entity.itemID)}`;
        if (entity.itemName) field.name = String(entity.itemName);
      } else {
        field.positions.push(point(entity.position));
      }
    } else if (entity.dungeonMaterializedGasSite === true && entity.dungeonMaterializedGasSiteID != null) {
      const field = group(`site${entity.dungeonMaterializedGasSiteID}`, "gas", "Gas Cloud");
      field.key = `gas:site${entity.dungeonMaterializedGasSiteID}`;
      field.itemIDs.push(toInt(entity.itemID));
      field.positions.push(point(entity.position));
    } else if (entity.kind === "gasCloud" && entity.dungeonMaterializedMiningRock === true && toInt(entity.dungeonSiteID) > 0) {
      // EveJS 261130 builds a gas site's clouds as the site's own content, without the older flag.
      const field = group(`site${toInt(entity.dungeonSiteID)}`, "gas", "Gas Cloud");
      field.key = `gas:site${toInt(entity.dungeonSiteID)}`;
      field.itemIDs.push(toInt(entity.itemID));
      field.positions.push(point(entity.position));
    }
  }
  return [...out.values()].map((field) => {
    const count = field.positions.length || 1;
    const centre = field.anchor || field.positions.reduce((sum, p) => ({ x: sum.x + p.x / count, y: sum.y + p.y / count, z: sum.z + p.z / count }), { x: 0, y: 0, z: 0 });
    return { kind: field.kind, key: field.key, name: field.name, position: centre, itemIDs: field.itemIDs.filter((id) => id > 0) };
  });
}

// ---- Subjects ---------------------------------------------------------------------------

// Every subject of this kind in the system: planet, star, system, belt, ice, gas. Ice and gas
// need the system's scene.
function subjectsOfKind(kind, systemID, scene) {
  const system = systemName(systemID);
  const out = [];
  if (kind === "planet" || kind === "star") {
    const rows = celestials(systemID);
    const star = rows.find((row) => toInt(row.groupID) === 6) || null;
    const starAt = star ? point(star.position) : { x: 0, y: 0, z: 0 };
    if (kind === "star") {
      if (star) {
        const info = starOf(typeName(star.typeID));
        out.push({ key: `star:${toInt(star.itemID)}`, kind: "star", look: info.look, name: `${system}'s star`, title: star.itemName || `${system} - Star`,
          units: info.units, noun: info.noun, kindKey: `star:${info.look}`, typeID: toInt(star.typeID), itemIDs: [toInt(star.itemID)],
          position: starAt, radius: Number(star.radius) || 0 });
      }
      return out;
    }
    for (const row of rows) {
      if (toInt(row.groupID) !== 7) continue;
      const info = PLANETS[toInt(row.typeID)] || UNKNOWN_PLANET;
      const position = point(row.position);
      out.push({ key: `planet:${toInt(row.itemID)}`, kind: "planet", look: info.look, name: row.itemName, title: row.itemName,
        units: info.units, noun: info.noun, kindKey: `planet:${info.look}`, typeID: toInt(row.typeID), itemIDs: [toInt(row.itemID)],
        itemID: toInt(row.itemID), orbitM: length(sub(position, starAt)), position, radius: Number(row.radius) || 0 });
    }
    return out;
  }
  if (kind === "system") {
    const star = celestials(systemID).find((row) => toInt(row.groupID) === 6) || null;
    out.push({ key: "fix", kind: "system", look: "system", name: `the position of ${system}`, title: `${system} - Astrometric Fix`,
      units: SYSTEM_UNITS, noun: null, kindKey: null, typeID: star ? toInt(star.typeID) : 0, itemIDs: [], position: null, radius: 0 });
    return out;
  }
  if (kind === "belt") {
    for (const row of belts(systemID)) {
      out.push({ key: `belt:${toInt(row.itemID)}`, kind: "belt", look: FIELDS.belt.look, name: row.itemName, title: row.itemName,
        units: FIELDS.belt.units, noun: FIELDS.belt.noun, kindKey: "field:belt", typeID: 0, itemIDs: [toInt(row.itemID)],
        position: point(row.position), radius: 0 });
    }
    return out;
  }
  for (const field of fieldsIn(scene)) {
    if (field.kind !== kind) continue;
    const info = FIELDS[kind];
    // A gas site has no name of its own that the pilot sees, so a sentence calls it "the gas cloud".
    const said = /^Gas Cloud$/.test(field.name) ? "the gas cloud" : field.name;
    out.push({ key: field.key, kind, look: info.look, name: `${said} in ${system}`, title: `${system} - ${field.name}`,
      units: info.units, noun: info.noun, kindKey: `field:${kind}`, typeID: 0, itemIDs: field.itemIDs, position: field.position, radius: 0 });
  }
  return out;
}

const kindOfProbe = (probe) => (probe.subject === "field" ? probe.fieldKind : probe.subject);

// The probe's subjects with how far each is from `origin` and how far off `heading` it lies.
function subjectsFor(probe, systemID, scene, origin, heading) {
  const from = point(origin);
  const dir = unit(point(heading));
  return subjectsOfKind(kindOfProbe(probe), systemID, scene).map((subject) => {
    if (!subject.position) return { ...subject, distanceM: 0, angleDeg: 0, coneDeg: 180 };
    const centreDistance = length(sub(subject.position, from));
    const radius = subject.radius;
    // A body that fills more of the view than the cone counts wherever its disc is.
    const discDeg = radius > 0 && centreDistance > radius ? toDeg(Math.asin(radius / centreDistance)) : radius > 0 ? 180 : 0;
    return { ...subject, distanceM: Math.max(0, centreDistance - radius), angleDeg: angleTo(from, dir, subject.position), coneDeg: Math.max(CONE_DEG, discDeg) };
  });
}

// The subject a probe launched from `origin` along `heading` reaches, or null.
function subjectFor(probe, systemID, scene, origin, heading) {
  const within = subjectsFor(probe, systemID, scene, origin, heading).filter((subject) => subject.distanceM <= probe.rangeM);
  if (probe.subject === "system") return within[0] || null;
  if (probe.subject === "field") return within.sort((a, b) => a.angleDeg - b.angleDeg)[0] || null;
  const ahead = within.filter((subject) => subject.angleDeg <= subject.coneDeg);
  return ahead.sort((a, b) => a.distanceM - b.distanceM)[0] || null;
}

// The subjects a complete survey of the system needs: every planet, the star and the fix.
function requiredOf(systemID) {
  return ["planet", "star", "system"].flatMap((kind) => subjectsOfKind(kind, systemID, null));
}

// ---- What a survey observes -------------------------------------------------------------

// One observation per subject, the same for every pilot (drawn from the system and the subject).
const OBSERVATIONS = Object.freeze({
  temperate: [
    "The readings show a stable nitrogen-oxygen atmosphere over broad shallow seas, and the coastal plains carry a thin cover of photosynthetic life.",
    "Its temperate belt is wide enough to keep water liquid across most of the surface, although the planet's steep axial tilt gives it harsh seasons.",
    "The survey found faint geometric traces beneath the sediment of one continent, which may be the remains of a settlement that appears in no colonial record.",
  ],
  oceanic: [
    "A single ocean covers the whole surface to a depth of several hundred kilometres, and the probe could find no land anywhere beneath the cloud.",
    "The ocean is rich in dissolved salts and organic compounds, and strong thermal currents rise from vents along the sea floor.",
    "Large floating mats of algae drift across the equatorial waters, and their colour changes as the light of the star moves over them.",
  ],
  ice: [
    "The crust is a shell of water ice many kilometres thick, and the readings suggest a liquid ocean beneath it that is kept warm by tidal heating.",
    "Nitrogen frost covers most of the surface, and plumes of vapour vent from long fractures near the poles.",
    "The surface is old and heavily cratered, which suggests that the planet has seen little geological activity for a very long time.",
  ],
  gas: [
    "The upper atmosphere is mostly hydrogen and helium, banded by winds that run at well over a thousand kilometres an hour.",
    "A storm system larger than most terrestrial planets turns slowly in the southern hemisphere, and the readings show that it has stood for centuries.",
    "Traces of heavier gases rise in the planet's upwellings, and a refinery able to reach them could draw useful isotopes from the atmosphere.",
  ],
  lava: [
    "Most of the surface is molten or freshly cooled, and the probe recorded eruptions along several fault lines while the survey ran.",
    "The planet orbits close enough to its star to keep its crust soft, and tidal stress drives volcanic activity across the whole surface.",
    "Heavy metals are unusually abundant in the lava flows, which would make the planet valuable to any mining venture equipped to work there.",
  ],
  barren: [
    "The planet has almost no atmosphere, and its surface is a mixture of dust, broken rock and exposed metal ores.",
    "Deep impact basins scar the surface, and the readings show concentrations of metallic ore at the bottom of the largest of them.",
    "Long straight ridges run across one hemisphere, and the probe could not determine whether they formed naturally.",
  ],
  storm: [
    "Electrical storms of continental scale run through the upper atmosphere, and the probe logged lightning discharges every few seconds.",
    "Beneath the shallow, high-pressure atmosphere lies a rocky surface that winds have scoured smooth over a very long time.",
    "The atmosphere is rich in complex hydrocarbons, which give the clouds their colour and would make them a useful source of chemicals.",
  ],
  plasma: [
    "Plasma storms sweep across the night side, and the surface rock beneath them has been scorched black by long exposure.",
    "The planet's magnetic field is unusually strong, and it channels the star's radiation into bright sheets of plasma above both poles.",
    "Radiation levels at the surface are lethal, although the readings suggest valuable heavy elements in the scorched crust.",
  ],
  shattered: [
    "The planet was torn apart when its star flared, and the probe mapped a cloud of molten fragments that still hold loosely to the shape of the world they came from.",
    "Glowing fractures run through what is left of the crust, and the readings show the core exposed to space along most of one hemisphere.",
    "The debris around the planet is rich in heavy metals from the exposed core, although the radiation there would destroy most mining equipment within hours.",
  ],
  belt: [
    "The belt is made up of dense metallic rock, and its larger asteroids hold ore in quantities worth a mining fleet's time.",
    "Most of the asteroids in the belt are fragments of a single body that broke apart, and their composition is unusually uniform.",
    "The survey mapped the belt's rocks and the ore they hold, and found that several of the largest asteroids are hollow.",
  ],
  iceField: [
    "The ice in the field is old and clear, and its chunks hold isotopes in concentrations that a fuel operation would value.",
    "Volatile gases are trapped in layers within the chunks, which suggests that the field formed in the cold outer reaches of the system and drifted inward.",
    "The field is small, although its ice is rich in heavy water and in the isotopes that ships burn as fuel.",
  ],
  gasCloud: [
    "The cloud is dense near its centre and thins out over many kilometres, and its composition changes from one layer to the next.",
    "The readings show compounds in the cloud that the probe's library could not identify, and a laboratory will have to study them before anyone knows what they are worth.",
    "The cloud glows faintly where the star's light reaches it, and slow currents move through it as though something were stirring it.",
  ],
  star: [
    "The star burns steadily, and its spectrum shows the heavy elements of an older generation of stars.",
    "The probe recorded strong flare activity across the star's surface, and the planets of the system are exposed to frequent bursts of radiation.",
    "The star's light dims by a small amount over a regular period, which suggests that a dark companion orbits close to it.",
  ],
  system: [
    "The fix places the system a small but measurable distance from where the public charts put it, and the navigation bureaus will have to correct their figures for every route that passes through.",
    "The probe measured the neighbouring stars against one another along its whole baseline, and several of them lie closer than their light alone would suggest.",
    "The surrounding stars shifted against one another while the probe was in flight by slightly more than its instruments can account for, and the probe has flagged the system for a second measurement.",
  ],
});
function observationOf(systemID, subject) {
  const table = subject.kind === "planet" ? OBSERVATIONS[subject.look]
    : subject.kind === "ice" ? OBSERVATIONS.iceField
      : subject.kind === "gas" ? OBSERVATIONS.gasCloud
        : OBSERVATIONS[subject.kind];
  if (!table || !table.length) return "";
  const random = seeded(`${toInt(systemID)}:survey:${subject.key}`);
  return table[Math.floor(random() * table.length)];
}

module.exports = {
  CONE_DEG, PLANETS, STARS, FIELDS, SYSTEM_UNITS, OBSERVATIONS,
  systemOf, systemName, typeName, starOf, sceneOfSession, sceneOfSystem, fieldsIn,
  subjectsOfKind, subjectsFor, subjectFor, requiredOf, observationOf, kindOfProbe, unit, point,
};
