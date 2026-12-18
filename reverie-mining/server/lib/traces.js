"use strict";

// What a rock carries besides its ore (doc/REVERIE_MINING.md).
//
// A rock's makeup is worked out from what it is (its item ID, its ore type and its size) and the
// server's seed, so it needs no storage, comes out the same after a reload or a restart, and a
// scanner can read it before the rock is mined. Nothing here touches the game; server/index.js
// hands the result to the pilot's holds.
//
//   makeup(rock, data, config)       -> { profile, size, richness, materials: [{ typeID, name, share }] } or null
//   unitsFor(makeup, m3, config, rnd) -> [{ typeID, quantity }] for m3 of ore taken from the rock

function hash(text) {
  let value = 0x811c9dc5;
  const input = String(text);
  for (let index = 0; index < input.length; index += 1) {
    value ^= input.charCodeAt(index);
    value = Math.imul(value, 0x01000193) >>> 0;
  }
  return value >>> 0;
}

function mulberry32(seed) {
  let state = seed >>> 0;
  return function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

const SIZES = ["small", "medium", "large", "huge"];

function sizeOf(m3, bands) {
  const limits = Array.isArray(bands) ? bands : [];
  for (let index = 0; index < limits.length && index < SIZES.length - 1; index += 1) {
    if (m3 < Number(limits[index])) return SIZES[index];
  }
  return SIZES[Math.min(SIZES.length - 1, limits.length)];
}

function pick(weights, random) {
  const total = weights.reduce((sum, weight) => sum + Math.max(0, Number(weight) || 0), 0);
  if (total <= 0) return 0;
  let roll = random() * total;
  for (let index = 0; index < weights.length; index += 1) {
    roll -= Math.max(0, Number(weights[index]) || 0);
    if (roll < 0) return index;
  }
  return weights.length - 1;
}

function meanRichness(bands) {
  const list = Array.isArray(bands) ? bands : [];
  const total = list.reduce((sum, band) => sum + Math.max(0, Number(band.chance) || 0), 0);
  if (total <= 0) return 1;
  return list.reduce((sum, band) => sum + Math.max(0, Number(band.chance) || 0) * ((Number(band.min) + Number(band.max)) / 2), 0) / total;
}

// The chance a rock of this size carries nothing, as a fraction.
function pureChance(counts) {
  const row = Array.isArray(counts) ? counts : [];
  const total = row.reduce((sum, weight) => sum + Math.max(0, Number(weight) || 0), 0);
  return total > 0 ? Math.max(0, Number(row[0]) || 0) / total : 0;
}

// Every material an ore can carry, with its weight: the ones it lists, its "else" spread evenly
// over the rest it may draw (inorganic for rock; for ice, any but the listed-only ones), and the
// stray weight spread over everything.
function candidates(profile, data) {
  const living = new Set(data.living || []);
  const listedOnly = new Set(data.listedOnly || []);
  const listed = profile.weights || {};
  const rest = Object.keys(data.materials || {}).filter((name) =>
    !(name in listed) && !listedOnly.has(name) && (profile.ice === true || !living.has(name)));
  const out = Object.entries(listed)
    .filter(([name]) => data.materials && data.materials[name])
    .map(([name, weight]) => ({ name, weight: Math.max(0, Number(weight) || 0) }));
  const elseWeight = Math.max(0, Number(profile.else) || 0);
  if (elseWeight > 0 && rest.length) {
    for (const name of rest) out.push({ name, weight: elseWeight / rest.length });
  }
  // A stray weight spread over everything this kind of rock or ice could hold, listed only or
  // not, so any trace can turn up anywhere and no place owns one.
  const stray = data.stray || {};
  const strayWeight = Math.max(0, Number(stray.weight) || 0);
  if (strayWeight > 0) {
    const never = new Set(profile.ice === true ? stray.rockOnly || [] : [...(stray.iceOnly || []), ...living]);
    const open = Object.keys(data.materials || {}).filter((name) => !never.has(name));
    const byName = new Map(out.map((entry) => [entry.name, entry]));
    for (const name of open) {
      const entry = byName.get(name);
      if (entry) entry.weight += strayWeight / open.length;
      else out.push({ name, weight: strayWeight / open.length });
    }
  }
  return out.filter((entry) => entry.weight > 0);
}

function makeup(rock, data, config) {
  const ore = data.ores && data.ores[String(rock.typeID)];
  const profile = ore && data.profiles && data.profiles[ore.profile];
  if (!profile) return null;
  const m3 = Math.max(0, Number(rock.quantity) || 0) * Math.max(0, Number(rock.unitVolume) || 0);
  const size = sizeOf(m3, (config.sizes || {})[profile.ice ? "ice" : "ore"]);
  const counts = (config.counts || {})[size] || [100];
  const random = mulberry32(hash(`${config.seed || ""}:${rock.rockID}:${rock.typeID}:${rock.quantity}`));

  let count = pick(counts, random);
  if (profile.cousin) count += Math.max(0, Math.trunc(Number(config.cousinExtra) || 0));
  const pool = candidates(profile, data);
  count = Math.min(count, pool.length);

  const bands = Array.isArray(config.richness) ? config.richness : [];
  const band = bands[pick(bands.map((entry) => entry.chance), random)] || { min: 1, max: 1 };
  const rolled = Number(band.min) + (Number(band.max) - Number(band.min)) * random();
  // Each size averages the baseline per cubic metre: rocks with nothing in them are made up for
  // by the rest. Grade and cousin richness come on top.
  const scale = 1 / (meanRichness(bands) * Math.max(0.01, 1 - pureChance(counts)));
  const richness = rolled * scale * (Number(ore.richness) || 1) * (profile.cousin ? Math.max(0, Number(config.cousinRichness) || 1) : 1);

  const materials = [];
  const left = pool.slice();
  for (let index = 0; index < count && left.length; index += 1) {
    const chosen = left.splice(pick(left.map((entry) => entry.weight), random), 1)[0];
    // A heavier material tends to take a larger share, so the first drawn is usually the largest.
    const share = -Math.log(1 - random()) * chosen.weight;
    materials.push({ typeID: data.materials[chosen.name], name: chosen.name, share });
  }
  const total = materials.reduce((sum, entry) => sum + entry.share, 0);
  for (const entry of materials) entry.share = total > 0 ? entry.share / total : 0;
  materials.sort((a, b) => b.share - a.share);
  return { profile: ore.profile, ice: profile.ice === true, cousin: profile.cousin === true, size, m3, richness, materials };
}

// perUnit: units of material in one unit of what is handed out (1 for the material itself, 20 for
// a trace ore). The rounding is random, so the average stays exact at any size of cycle.
function unitsFor(rockMakeup, m3, config, random = Math.random, perUnit = 1) {
  if (!rockMakeup || !rockMakeup.materials.length || !(m3 > 0) || !(perUnit > 0)) return [];
  const perM3 = Math.max(0, Number(config.unitsPerM3) || 0) * Math.max(0, Number(config.amount ?? 1) || 0);
  const out = [];
  for (const entry of rockMakeup.materials) {
    const exact = (m3 * perM3 * rockMakeup.richness * entry.share) / perUnit;
    const quantity = Math.floor(exact + random());
    if (quantity > 0) out.push({ typeID: entry.typeID, quantity });
  }
  return out;
}

module.exports = { hash, mulberry32, sizeOf, pick, meanRichness, pureChance, candidates, makeup, unitsFor, SIZES };
