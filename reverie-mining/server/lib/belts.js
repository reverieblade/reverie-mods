"use strict";

// What each rock of an asteroid belt is made of (doc/REVERIE_MINING.md, "A belt holds its share
// of each trace").
//
// A belt rolls its own makeup: one to three trace ores drawn from the weights of the ores its
// rocks are made of, and how much of the belt's volume each takes, so that the belt averages the
// agreed planetary units per cubic metre. Each trace then lies spread thinly through many rocks,
// gathered into a few rocks that it takes over, or both. The belt's volume of each trace is kept
// across its rocks. One trace in ten is a rich vein, and one in a hundred a motherlode, which
// gathers into as many rocks as it needs. Any trace can turn up in any belt (server/weights.json
// "stray"), and none depends on the system's security. Now and then a belt holds a seam of one of
// CCP's moon ores, of any tier, gathered into a few rocks of its own. Separately, a rock may hold a little of one of CCP's
// higher moon ores, a rare find whose odds grow from high-sec to wormholes.
//
// A rock's makeup is a list of parts by share of its volume, and its largest part names the rock.
// The plan is worked out from the belt's own rocks (their item IDs, ores and radii, all frozen by
// the belt's generation) and the server's seed, so it comes out the same on every scene load and
// needs no storage. Nothing here touches the game.
//
//   planBelt(rocks, context, data, config) -> Map(rockID -> makeup)
//     rocks    [{ rockID, typeID, weight }]  weight is in proportion to the rock's volume
//     context  { systemID, beltID, security: "high" | "low" | "null" | "wormhole" }
//   makeup  { baseTypeID, mainTypeID, parts: [{ typeID, kind: "ore" | "trace" | "moon", share }] }

const traces = require("./traces");
const catalog = require("../../defs/catalog");

const TOTAL_CAP = 0.95;

function between(random, range, fallback) {
  const [low, high] = Array.isArray(range) && range.length === 2 ? range.map(Number) : fallback;
  return low + (high - low) * random();
}

// The share of a belt's volume its traces take on average: the agreed units per cubic metre, as
// trace ore by volume.
function traceFraction(config) {
  const perM3 = Math.max(0, Number(config.unitsPerM3) || 0) * Math.max(0, Number(config.amount ?? 1) || 0);
  return (perM3 / catalog.MATERIAL_PER_UNIT) * catalog.UNIT_VOLUME;
}

// The average a vein multiplies a trace by, so that dividing every trace by it keeps the belt's
// average at the agreed rate.
function veinMean(veins) {
  let mean = 1;
  for (const vein of Object.values(veins || {})) {
    const chance = Math.max(0, Number(vein && vein.chance) || 0);
    const scale = Array.isArray(vein.scale) ? (Number(vein.scale[0]) + Number(vein.scale[1])) / 2 : Number(vein.scale) || 1;
    mean += chance * (scale - 1);
  }
  return Math.max(0.01, mean);
}

// Whether a trace is a rich vein or a motherlode, from its own stream so that the rest of the
// belt's plan does not hang on it: { name, scale }, or { name: null, scale: 1 }.
function rollVein(veins, random) {
  let roll = random();
  for (const [name, vein] of Object.entries(veins || {})) {
    const chance = Math.max(0, Number(vein && vein.chance) || 0);
    if (roll < chance) {
      const scale = Array.isArray(vein.scale) ? between(random, vein.scale, [1, 1]) : Number(vein.scale) || 1;
      return { name, scale };
    }
    roll -= chance;
  }
  return { name: null, scale: 1 };
}

// Trace ores a belt can draw, weighted by its ores' volumes and their own weights. The system's
// security plays no part: any trace can turn up in any belt.
function beltCandidates(rocks, data) {
  const weightByOre = new Map();
  for (const rock of rocks) weightByOre.set(rock.typeID, (weightByOre.get(rock.typeID) || 0) + rock.weight);
  const total = [...weightByOre.values()].reduce((sum, weight) => sum + weight, 0) || 1;
  const pool = new Map();
  let richness = 0;
  for (const [typeID, weight] of weightByOre) {
    const ore = data.ores && data.ores[String(typeID)];
    const profile = ore && data.profiles && data.profiles[ore.profile];
    if (!profile || profile.ice) continue;
    richness += (weight / total) * (Number(ore.richness) || 1);
    const listed = traces.candidates(profile, data);
    const sum = listed.reduce((acc, entry) => acc + entry.weight, 0) || 1;
    for (const entry of listed) {
      const traceOre = catalog.byMaterial.get(entry.name);
      if (!traceOre || traceOre.ice) continue;
      pool.set(traceOre.typeID, (pool.get(traceOre.typeID) || 0) + (weight / total) * (entry.weight / sum));
    }
  }
  return { pool: [...pool.entries()].filter(([, weight]) => weight > 0).map(([typeID, weight]) => ({ typeID, weight })).sort((a, b) => a.typeID - b.typeID), richness };
}

function rareFind(rock, context, config, seed) {
  const rare = config.rare || {};
  const chance = Math.max(0, Number((rare.chance || {})[context.security]) || 0);
  if (!(chance > 0)) return null;
  const random = traces.mulberry32(traces.hash(`${seed}:rare:${rock.rockID}`));
  if (random() >= chance) return null;
  const tiers = Array.isArray(rare.tiers) ? rare.tiers : [];
  const tier = tiers[traces.pick(tiers.map((entry) => entry.weight), random)];
  const types = tier && Array.isArray(tier.types) ? tier.types : [];
  if (!types.length) return null;
  return { typeID: Number(types[Math.floor(random() * types.length)]), kind: "moon", share: between(random, rare.share, [0.01, 0.04]) };
}

function planBelt(rocks, context, data, config) {
  const plan = new Map();
  const list = (rocks || []).filter((rock) => rock && rock.rockID > 0 && rock.weight > 0)
    .sort((a, b) => a.rockID - b.rockID);
  if (!list.length) return plan;
  const belt = config.belt || {};
  const seed = `${config.seed || ""}:belt:${context.systemID}:${context.beltID}`;
  const random = traces.mulberry32(traces.hash(`${seed}:${list.length}`));
  const totalWeight = list.reduce((sum, rock) => sum + rock.weight, 0);
  const shares = new Map(list.map((rock) => [rock.rockID, new Map()]));
  const add = (rockID, typeID, share) => {
    const row = shares.get(rockID);
    row.set(typeID, (row.get(typeID) || 0) + share);
  };

  const hosted = new Set();
  const spreadCap = Math.max(0.01, Number(belt.spreadCap) || 0.4);
  // Gathers `amount` into up to `count` rocks no other trace has taken, each at hostShare of its
  // volume; returns the volume placed.
  const gather = (typeID, amount, count, stream, shareRange) => {
    let placed = 0;
    const free = list.filter((rock) => !hosted.has(rock.rockID));
    for (let index = 0; index < count && amount - placed > 1e-9 && free.length; index += 1) {
      const host = free.splice(Math.floor(stream() * free.length), 1)[0];
      const take = Math.min(amount - placed, between(stream, shareRange, [0.5, 0.9]) * host.weight);
      add(host.rockID, typeID, take / host.weight);
      hosted.add(host.rockID);
      placed += take;
    }
    return placed;
  };
  // Spreads `volume` through a share of the belt's rocks, each taking an exponential share, never
  // more than spreadCap of one rock; what a capped rock cannot take goes to the others.
  const spreadThrough = (typeID, volume, stream) => {
    let left = volume;
    const reach = between(stream, belt.spreadReach, [0.6, 0.9]);
    const takers = list.filter(() => stream() < reach).map((rock) => ({ rock, draw: -Math.log(1 - stream()) }));
    for (let pass = 0; pass < 4 && left > 1e-9 && takers.length; pass += 1) {
      const open = takers.filter((entry) => !entry.full);
      const scale = open.reduce((sum, entry) => sum + entry.draw * entry.rock.weight, 0);
      if (!(scale > 0)) break;
      let placed = 0;
      for (const entry of open) {
        const current = shares.get(entry.rock.rockID).get(typeID) || 0;
        let share = (left * entry.draw) / scale;
        if (current + share >= spreadCap && !hosted.has(entry.rock.rockID)) {
          share = Math.max(0, spreadCap - current);
          entry.full = true;
        }
        add(entry.rock.rockID, typeID, share);
        placed += share * entry.rock.weight;
      }
      left -= placed;
    }
  };

  const { pool, richness: oreRichness } = beltCandidates(list, data);
  const fraction = traceFraction(config);
  const veins = belt.veins || {};
  const veinScale = veinMean(veins);
  if (pool.length && fraction > 0) {
    const count = Math.min(pool.length, traces.pick(belt.traceCounts || [0, 40, 40, 20], random));
    const bands = Array.isArray(config.richness) ? config.richness : [];
    const band = bands[traces.pick(bands.map((entry) => entry.chance), random)] || { min: 1, max: 1 };
    const beltRichness = (Number(band.min) + (Number(band.max) - Number(band.min)) * random()) / traces.meanRichness(bands);
    const chosen = [];
    const left = pool.slice();
    for (let index = 0; index < count && left.length; index += 1) {
      const entry = left.splice(traces.pick(left.map((candidate) => candidate.weight), random), 1)[0];
      chosen.push({ typeID: entry.typeID, weight: -Math.log(1 - random()) * entry.weight });
    }
    const chosenWeight = chosen.reduce((sum, entry) => sum + entry.weight, 0) || 1;
    const lies = belt.lie || { spread: 50, gathered: 33, both: 17 };
    const lieNames = Object.keys(lies);
    const hostRange = Array.isArray(belt.hosts) ? belt.hosts.map(Number) : [1, 4];
    for (const trace of chosen) {
      // Now and then a trace is a rich vein or a motherlode, many times its usual share. Every
      // trace is lowered by the veins' average, so belts still average the agreed rate.
      const vein = rollVein(veins, traces.mulberry32(traces.hash(`${seed}:vein:${trace.typeID}`)));
      let volume = fraction * beltRichness * oreRichness * (trace.weight / chosenWeight) * totalWeight * (vein.scale / veinScale);
      trace.volume = volume;
      trace.vein = vein.name;
      let lie = lieNames[traces.pick(lieNames.map((name) => lies[name]), random)];
      // A vein lies in rocks of its own, so a pilot who finds one finds a field of it.
      if (vein.name && lie === "spread") lie = "gathered";
      if (lie !== "spread") {
        // A gathered trace leaves a little of itself spread through the belt, so a pilot mining
        // ordinary rocks sees a few units of it and knows its rocks are somewhere near. The
        // residue has its own stream, so the belt's hosts are the ones it had without it.
        const residue = traces.mulberry32(traces.hash(`${seed}:residue:${trace.typeID}`));
        const kept = lie === "both" ? 0.5 : 1 - between(residue, belt.gatheredResidue, [0, 0]);
        const rolledHosts = Math.max(1, Math.round(between(random, hostRange, [1, 4])));
        // A vein takes as many rocks as it needs.
        volume -= gather(trace.typeID, volume * kept, vein.name ? Infinity : rolledHosts, random, belt.hostShare);
      }
      if (volume > 1e-9) spreadThrough(trace.typeID, volume, random);
    }
  }

  // A seam of one of CCP's moon ores, gathered into a few rocks it takes over, with a little
  // spread through the rest. It comes on top of the planetary traces, from its own stream. Any
  // tier can be found in any belt; a seam is only found more often away from high-sec, as rare
  // finds are.
  const seams = belt.seams || {};
  const seamRandom = traces.mulberry32(traces.hash(`${seed}:seam`));
  const moonTypes = new Set();
  const seamChance = Math.max(0, Number(typeof seams.chance === "object" && seams.chance ? seams.chance[context.security] : seams.chance) || 0);
  if (seamChance > 0 && seamRandom() < seamChance) {
    const tiers = (Array.isArray(seams.tiers) ? seams.tiers : [])
      .filter((tier) => Array.isArray(tier.types) && tier.types.length);
    const tier = tiers[traces.pick(tiers.map((entry) => entry.weight), seamRandom)];
    if (tier) {
      const typeID = Math.trunc(Number(tier.types[Math.floor(seamRandom() * tier.types.length)]));
      moonTypes.add(typeID);
      const count = Math.max(1, Math.round(between(seamRandom, seams.hosts, [2, 6])));
      const placed = gather(typeID, Infinity, count, seamRandom, seams.hostShare || belt.hostShare);
      const residue = placed * between(seamRandom, seams.residue || belt.gatheredResidue, [0.1, 0.2]);
      if (residue > 0) spreadThrough(typeID, residue, seamRandom);
    }
  }

  for (const rock of list) {
    const row = shares.get(rock.rockID);
    const sum = [...row.values()].reduce((acc, share) => acc + share, 0);
    const squeeze = sum > TOTAL_CAP ? TOTAL_CAP / sum : 1;
    const parts = [...row.entries()].map(([typeID, share]) => ({ typeID, kind: moonTypes.has(typeID) ? "moon" : "trace", share: share * squeeze }))
      .filter((part) => part.share > 1e-6);
    const traceTotal = parts.reduce((acc, part) => acc + part.share, 0);
    parts.push({ typeID: rock.typeID, kind: "ore", share: 1 - traceTotal });
    const rare = rareFind(rock, context, config, seed);
    if (rare) {
      parts.sort((a, b) => b.share - a.share);
      const from = parts.find((part) => part.kind === "ore" && part.share > rare.share * 2) || parts[0];
      rare.share = Math.min(rare.share, from.share / 2);
      from.share -= rare.share;
      parts.push(rare);
    }
    // The largest part names the rock; on a tie the rock stays its own ore.
    parts.sort((a, b) => b.share - a.share || (a.kind === "ore" ? -1 : b.kind === "ore" ? 1 : 0));
    plan.set(rock.rockID, { baseTypeID: rock.typeID, mainTypeID: parts[0].typeID, parts });
  }
  return plan;
}

// The units of each other part that come out with `mainUnits` of the mined part.
//   unitVolumes  Map(typeID -> m3 per unit)
function unitsWith(makeup, minedTypeID, mainUnits, unitVolumes, random = Math.random) {
  if (!makeup || !(mainUnits > 0)) return [];
  const mined = makeup.parts.find((part) => part.typeID === minedTypeID);
  const minedVolume = unitVolumes.get(minedTypeID);
  if (!mined || !(mined.share > 0) || !(minedVolume > 0)) return [];
  const rockM3 = (mainUnits * minedVolume) / mined.share;
  const out = [];
  for (const part of makeup.parts) {
    if (part.typeID === minedTypeID) continue;
    const volume = unitVolumes.get(part.typeID);
    if (!(volume > 0)) continue;
    const quantity = Math.floor((rockM3 * part.share) / volume + random());
    if (quantity > 0) out.push({ typeID: part.typeID, quantity });
  }
  return out;
}

module.exports = { planBelt, unitsWith, traceFraction, beltCandidates, rareFind, veinMean, rollVein };
