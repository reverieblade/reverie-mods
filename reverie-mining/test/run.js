"use strict";

// Offline test for Reverie's Mining:
//
//   node mods/reverie-mining/test/run.js ["<EveJS root>"]
//
// The weights and the ore table are checked as data, the roll is run over many rocks to check
// the agreed rates and shares, and the grant is run against stand-ins for the holds. Last, the
// tree's mining cycle is read to check that it still returns what the mod reads.

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const MOD = path.resolve(__dirname, "..");
const root = path.resolve(process.argv[2] || path.join(MOD, "..", ".."));

let failures = 0;
function test(name, fn) {
  try {
    fn();
    console.log(`ok    ${name}`);
  } catch (error) {
    failures += 1;
    console.log(`FAIL  ${name}\n      ${String(error && error.stack || error).split("\n").join("\n      ")}`);
  }
}

const traces = require(path.join(MOD, "server", "lib", "traces"));
const settings = require(path.join(MOD, "server", "lib", "settings"));
const mod = require(path.join(MOD, "server", "index"));
const catalog = require(path.join(MOD, "defs", "catalog"));
const defaults = JSON.parse(fs.readFileSync(path.join(MOD, "server", "defaults.json"), "utf8"));
const data = settings.data();
const living = new Set(data.living);
const ORE = { Veldspar: 1230, VeldsparIV: 46689, Banidine: 28617, Arkonor: 22, Gelidus: 16268, ClearIcicle: 16262, Zeolites: 45490, GlisteningZeolites: 46281 };

const compoundNames = new Set(catalog.COMPOUNDS.map((ore) => ore.name));

test("every profile's material weights and else come to 100, by materials the mod knows, and compounds come on top", () => {
  const listed = new Set();
  for (const [name, profile] of Object.entries(data.profiles)) {
    const planetary = Object.entries(profile.weights).filter(([material]) => !compoundNames.has(material));
    const sum = planetary.reduce((a, [, b]) => a + b, 0) + profile.else;
    assert.strictEqual(sum, 100, `${name} comes to ${sum}`);
    for (const material of Object.keys(profile.weights)) assert.ok(data.materials[material], `${name} lists ${material}`);
    if (!profile.ice) {
      for (const material of Object.keys(profile.weights)) assert.ok(!living.has(material), `${name} is rock and lists ${material}`);
    }
    for (const material of Object.keys(profile.weights).filter((key) => compoundNames.has(key))) {
      listed.add(material);
      assert.strictEqual(catalog.byMaterial.get(material).ice, profile.ice === true, `${name} lists ${material}, which belongs in ${profile.ice ? "rock" : "ice"}`);
    }
  }
  // Every compound lies somewhere, and only where a profile names it.
  assert.deepStrictEqual([...listed].sort(), [...compoundNames].sort());
  for (const name of compoundNames) {
    assert.ok(data.listedOnly.includes(name), `${name} is listed only`);
    assert.strictEqual(data.materials[name], catalog.byMaterial.get(name).typeID, `${name} maps to its own type`);
  }
  assert.ok(!("securityLean" in data), "no trace leans by security");
  // The stray lists name every compound once, by the kind of body it belongs in.
  const strayKinds = [...data.stray.rockOnly, ...data.stray.iceOnly];
  assert.deepStrictEqual(strayKinds.slice().sort(), [...compoundNames].sort());
  for (const name of data.stray.iceOnly) assert.ok(catalog.byMaterial.get(name).ice, `${name} is an ice trace`);
  for (const name of data.stray.rockOnly) assert.ok(!catalog.byMaterial.get(name).ice, `${name} is a rock trace`);
});

test("every rock trace can come from every rock, and every ice trace from every ice", () => {
  for (const [name, profile] of Object.entries(data.profiles)) {
    const can = new Set(traces.candidates(profile, data).map((entry) => entry.name));
    for (const ore of catalog.ORES) {
      if (ore.ice !== (profile.ice === true)) continue;
      assert.ok(can.has(ore.traceName), `${name} can never hold ${ore.traceName}`);
    }
    // Ice holds any material but the rock compounds; rock holds no living material and no ice
    // compound.
    for (const traceName of can) {
      const never = profile.ice ? data.stray.rockOnly.includes(traceName) : living.has(traceName) || data.stray.iceOnly.includes(traceName);
      assert.ok(!never, `${name} could hold ${traceName}`);
    }
  }
});

test("a compound's description names the ores it lies in", () => {
  const { DESCRIPTIONS } = require(path.join(MOD, "defs", "text"));
  const weaveOnly = new Set(["Talassonite", "Rakovene", "Bezdnacine"]);
  for (const ore of catalog.COMPOUNDS) {
    const text = DESCRIPTIONS[ore.key]();
    const hosts = Object.entries(data.profiles).filter(([name, profile]) => profile.weights[ore.name] && !weaveOnly.has(name)).map(([name]) => name);
    for (const host of hosts) assert.ok(text.includes(host), `${ore.name}'s description leaves out ${host}`);
    assert.ok(!/security/i.test(text), `${ore.name}'s description names security`);
  }
});

test("every compound lies in at least one rock dealt at high-sec and one dealt at null-sec", () => {
  // The demo's stock belts deal ores by security band (server/src/space/asteroids/asteroidService.js).
  const highSec = ["Veldspar", "Scordite", "Pyroxeres", "Plagioclase", "Omber", "Kernite", "Jaspet"];
  const nullSec = ["Dark Ochre", "Gneiss", "Crokite", "Bistot", "Arkonor", "Mercoxit", "Spodumain"];
  for (const name of data.stray.rockOnly) {
    const hosts = Object.entries(data.profiles).filter(([, profile]) => profile.weights[name]).map(([profileName]) => profileName);
    assert.ok(hosts.some((host) => highSec.includes(host)), `${name} lies only in ${hosts.join(", ")}`);
    assert.ok(hosts.some((host) => nullSec.includes(host)), `${name} lies only in ${hosts.join(", ")}`);
  }
});

test("the ore table covers every ore family and leaves out the prizes and event resources", () => {
  for (const id of Object.values(ORE)) assert.ok(data.ores[String(id)], `type ${id}`);
  for (const id of [77118, 77524, 60771, 72935, 49789, 50015, 97559]) assert.ok(!data.ores[String(id)], `type ${id} should carry nothing`);
  const used = new Set(Object.values(data.ores).map((ore) => ore.profile));
  for (const profile of Object.keys(data.profiles)) assert.ok(used.has(profile), `no type uses ${profile}`);
  assert.strictEqual(data.ores["46689"].richness, 1.15);
  assert.strictEqual(data.ores["92371"].richness, 0.5);
  assert.strictEqual(data.ores["46281"].richness, 2);
});

test("the material IDs are the SDE's planetary materials", () => {
  const sdeRoot = path.join(root, "_local", "sde");
  const folder = fs.existsSync(sdeRoot) ? fs.readdirSync(sdeRoot).filter((name) => /jsonl$/.test(name)).sort().pop() : null;
  if (!folder) return console.log("      (no SDE in this tree, skipped)");
  const names = new Map();
  for (const line of fs.readFileSync(path.join(sdeRoot, folder, "types.jsonl"), "utf8").split(/\r?\n/)) {
    if (!line) continue;
    const type = JSON.parse(line);
    if (Object.values(data.materials).includes(type._key)) names.set(type._key, type.name.en);
  }
  for (const [name, typeID] of Object.entries(data.materials)) {
    if (compoundNames.has(name)) assert.ok(!names.has(typeID), `${name}'s type ${typeID} is not an SDE type`);
    else assert.strictEqual(names.get(typeID), name);
  }
});

const rockOf = (typeID, rockID, quantity, unitVolume) => ({ rockID, typeID, quantity, unitVolume });

test("a rock comes out the same every time, and the seed reshuffles every rock", () => {
  const rock = rockOf(ORE.Veldspar, 40000123, 200000, 0.1);
  assert.deepStrictEqual(traces.makeup(rock, data, defaults), traces.makeup(rock, data, defaults));
  let differ = 0;
  for (let index = 0; index < 50; index += 1) {
    const each = rockOf(ORE.Veldspar, 40000000 + index, 200000, 0.1);
    const a = traces.makeup(each, data, defaults);
    const b = traces.makeup(each, data, { ...defaults, seed: "another" });
    if (JSON.stringify(a.materials) !== JSON.stringify(b.materials)) differ += 1;
  }
  assert.ok(differ > 25, `only ${differ} of 50 rocks changed with the seed`);
});

test("the size bands sort the game's rocks", () => {
  assert.strictEqual(traces.sizeOf(20000, defaults.sizes.ore), "small");
  assert.strictEqual(traces.sizeOf(33800, defaults.sizes.ore), "medium");
  assert.strictEqual(traces.sizeOf(45000, defaults.sizes.ore), "large");
  assert.strictEqual(traces.sizeOf(3000000, defaults.sizes.ore), "huge");
  assert.strictEqual(traces.sizeOf(1500000, defaults.sizes.ice), "small");
  assert.strictEqual(traces.sizeOf(4500000, defaults.sizes.ice), "huge");
});

// Many rocks of one ore and size: -> { pure, counts, perM3, firstLargest, materials }
function survey(typeID, quantity, unitVolume, rocks = 20000) {
  const counts = {};
  const materials = {};
  let pure = 0;
  let units = 0;
  let firstLargest = 0;
  let mixed = 0;
  let next = 1;
  const random = () => { next = (next * 16807) % 2147483647; return next / 2147483647; };
  for (let index = 0; index < rocks; index += 1) {
    const rockMakeup = traces.makeup(rockOf(typeID, 90000000 + index, quantity, unitVolume), data, defaults);
    const count = rockMakeup.materials.length;
    counts[count] = (counts[count] || 0) + 1;
    if (!count) pure += 1;
    for (const entry of rockMakeup.materials) materials[entry.name] = (materials[entry.name] || 0) + entry.share;
    if (count > 1) {
      mixed += 1;
      if (rockMakeup.materials[0].share >= rockMakeup.materials[1].share) firstLargest += 1;
    }
    for (const entry of traces.unitsFor(rockMakeup, 10, defaults, random)) units += entry.quantity;
  }
  return { pure: pure / rocks, counts, perM3: units / (rocks * 10), firstLargest: mixed ? firstLargest / mixed : 1, materials };
}

test("a cubic metre of a plain ore averages the agreed 13 1/3 units at every size", () => {
  for (const quantity of [200000, 350000, 1000000, 20000000]) {
    const result = survey(ORE.Veldspar, quantity, 0.1);
    assert.ok(Math.abs(result.perM3 - 13.3333) < 0.5, `${quantity} units of Veldspar gave ${result.perM3.toFixed(2)} per m3`);
  }
});

test("small rocks are often pure, huge ones seldom, and big rocks hold more kinds", () => {
  const small = survey(ORE.Veldspar, 200000, 0.1);
  const huge = survey(ORE.Veldspar, 20000000, 0.1);
  assert.ok(Math.abs(small.pure - 0.35) < 0.02, `small pure ${small.pure}`);
  assert.ok(Math.abs(huge.pure - 0.03) < 0.01, `huge pure ${huge.pure}`);
  assert.ok(!small.counts[4] && !small.counts[5], "a small rock holds three kinds at most");
  assert.ok(huge.counts[5] > 0, "a huge rock can hold five kinds");
});

test("an ore leans towards its own materials", () => {
  const result = survey(ORE.Arkonor, 200000, 16);
  const order = Object.entries(result.materials).sort((a, b) => b[1] - a[1]).map(([name]) => name);
  assert.strictEqual(order[0], "Noble Metals");
  assert.strictEqual(order[1], "Suspended Plasma");
  assert.ok(result.firstLargest > 0.6, `first drawn was largest in ${result.firstLargest}`);
});

test("living materials come only from ice, and Complex Organisms mostly from the ices that list it", () => {
  for (const typeID of [ORE.Veldspar, ORE.Arkonor, ORE.Zeolites, ORE.Banidine]) {
    const result = survey(typeID, 2000000, 0.1, 4000);
    for (const name of Object.keys(result.materials)) assert.ok(!living.has(name), `${typeID} gave ${name}`);
  }
  const icicle = survey(ORE.ClearIcicle, 3000, 1000, 4000);
  assert.ok(icicle.materials.Microorganisms > 0);
  const gelidus = survey(ORE.Gelidus, 3000, 1000, 4000);
  const organisms = (result) => (result.materials["Complex Organisms"] || 0) / Object.values(result.materials).reduce((a, b) => a + b, 0);
  assert.ok(organisms(icicle) > 0, "Complex Organisms can stray into Clear Icicle");
  assert.ok(organisms(gelidus) > organisms(icicle) * 4, `Gelidus ${organisms(gelidus)} against Clear Icicle ${organisms(icicle)}`);
});

test("grades and cousins are richer, and a cousin is never pure", () => {
  const base = survey(ORE.Veldspar, 200000, 0.1).perM3;
  assert.ok(Math.abs(survey(ORE.VeldsparIV, 200000, 0.1).perM3 / base - 1.15) < 0.05);
  assert.ok(Math.abs(survey(ORE.GlisteningZeolites, 3000, 10).perM3 / survey(ORE.Zeolites, 3000, 10).perM3 - 2) < 0.1);
  const cousin = survey(ORE.Banidine, 200000, 0.1);
  assert.strictEqual(cousin.pure, 0);
  // Three times as rich per rock that carries anything; a plain small rock carries nothing a third of the time.
  assert.ok(Math.abs(cousin.perM3 / (base / (1 - 0.35)) - 3) < 0.15, `cousin ${cousin.perM3} against ${base}`);
});

test("the amount setting scales the materials and 0 turns them off", () => {
  const rockMakeup = traces.makeup(rockOf(ORE.Arkonor, 1, 200000, 16), data, defaults);
  const units = (amount) => traces.unitsFor(rockMakeup, 1000, { ...defaults, amount }, () => 0.5).reduce((sum, entry) => sum + entry.quantity, 0);
  assert.strictEqual(units(0), 0);
  if (rockMakeup.materials.length) assert.ok(Math.abs(units(2) / units(1) - 2) < 0.01);
});

// ---- The grant, against stand-ins -----------------------------------------------------

// ---- Belts ------------------------------------------------------------------------------

const belts = require(path.join(MOD, "server", "lib", "belts"));
const rocks = require(path.join(MOD, "server", "lib", "rocks"));
const MOON_ORES = new Set([...defaults.rare.tiers, ...defaults.belt.seams.tiers].flatMap((tier) => tier.types));

// A belt like the game's: 20 to 60 rocks, mostly its main ore, radii like the shells'.
function beltOf(beltID, mainTypeID = ORE.Veldspar, otherTypeID = 1228) {
  let next = beltID % 2147483646 + 1;
  const random = () => { next = (next * 16807) % 2147483647; return next / 2147483647; };
  const count = 20 + Math.floor(random() * 41);
  const out = [];
  for (let index = 0; index < count; index += 1) {
    const radius = 500 + random() * 1300;
    out.push({ rockID: beltID * 1000 + index + 1, typeID: random() < 0.7 ? mainTypeID : otherTypeID, weight: rocks.weightOf(radius, {}) });
  }
  return out;
}

const SEAM_TIERS = defaults.belt.seams.tiers;
const noSeams = { ...defaults, belt: { ...defaults.belt, seams: {} } };
const noVeins = { ...defaults, belt: { ...defaults.belt, veins: {} } };

function beltSurvey(count = 2000, security = "high", config = defaults, mainTypeID = ORE.Veldspar, otherTypeID = 1228) {
  const out = { traceVolume: 0, volume: 0, traceCounts: {}, takenOver: 0, rocks: 0, beltsWithTakeover: 0, mainShares: [], takenShares: [], rare: 0, tiers: {},
    seams: 0, seamRocks: 0, seamTiers: {}, seamShares: [], veins: {}, beltMax: [], byType: {}, strayBelts: 0 };
  for (let beltID = 1; beltID <= count; beltID += 1) {
    const list = beltOf(40000000 + beltID, mainTypeID, otherTypeID);
    const plan = belts.planBelt(list, { systemID: 30000142, beltID: 40000000 + beltID, security }, data, config);
    const kinds = new Set();
    const traceVolumes = new Map();
    let beltVolume = 0;
    let taken = 0;
    let seamType = 0;
    for (const rock of list) {
      const makeup = plan.get(rock.rockID);
      const sum = makeup.parts.reduce((acc, part) => acc + part.share, 0);
      assert.ok(Math.abs(sum - 1) < 1e-9, `rock ${rock.rockID} parts come to ${sum}`);
      assert.ok(makeup.parts.every((part) => part.share > 0), `rock ${rock.rockID} has an empty part`);
      assert.strictEqual(makeup.mainTypeID, makeup.parts[0].typeID);
      for (const part of makeup.parts) {
        if (part.kind === "trace") {
          kinds.add(part.typeID);
          out.traceVolume += part.share * rock.weight;
          traceVolumes.set(part.typeID, (traceVolumes.get(part.typeID) || 0) + part.share * rock.weight);
          out.byType[part.typeID] = (out.byType[part.typeID] || 0) + part.share * rock.weight;
        }
        // Rare finds, read with seams switched off (a seam's residue is a moon part too).
        if (part.kind === "moon" && part !== makeup.parts[0]) {
          out.rare += 1;
          const tier = defaults.rare.tiers.findIndex((t) => t.types.includes(part.typeID));
          out.tiers[tier] = (out.tiers[tier] || 0) + 1;
        }
      }
      if (makeup.parts[0].kind === "moon") {
        out.seamRocks += 1;
        out.seamShares.push(makeup.parts[0].share);
        if (!seamType) {
          seamType = makeup.parts[0].typeID;
          out.seams += 1;
          const tier = SEAM_TIERS.findIndex((t) => t.types.includes(seamType));
          out.seamTiers[tier] = (out.seamTiers[tier] || 0) + 1;
        }
      }
      beltVolume += rock.weight;
      out.volume += rock.weight;
      out.rocks += 1;
      if (makeup.parts[0].kind === "trace") { taken += 1; out.takenShares.push(makeup.parts[0].share); }
    }
    out.beltMax.push(Math.max(0, ...traceVolumes.values()) / beltVolume);
    // A stray is a trace that none of the belt's rocks lists.
    const listed = new Set(list.flatMap((rock) => Object.keys(data.profiles[data.ores[String(rock.typeID)].profile].weights)));
    if ([...kinds].some((typeID) => !listed.has(catalog.byTypeID.get(typeID).traceName))) out.strayBelts += 1 / count;
    out.traceCounts[kinds.size] = (out.traceCounts[kinds.size] || 0) + 1;
    out.takenOver += taken;
    if (taken) out.beltsWithTakeover += 1;
  }
  out.fraction = out.traceVolume / out.volume;
  return out;
}

test("a belt plan comes out the same every time and keeps every rock whole", () => {
  const list = beltOf(40000077);
  const context = { systemID: 30000142, beltID: 40000077, security: "low" };
  const a = belts.planBelt(list, context, data, defaults);
  const b = belts.planBelt([...list].reverse(), context, data, defaults);
  assert.deepStrictEqual([...a.entries()], [...b.entries()]);
  const c = belts.planBelt(list, context, data, { ...defaults, seed: "another" });
  assert.notDeepStrictEqual([...a.entries()], [...c.entries()]);
});

test("belts average the agreed 13 1/3 units per cubic metre and hold one to three traces", () => {
  const result = beltSurvey();
  const expected = belts.traceFraction(defaults);
  assert.ok(Math.abs(result.fraction / expected - 1) < 0.05, `traces take ${result.fraction.toFixed(4)} of the belts, against ${expected.toFixed(4)}`);
  const total = Object.values(result.traceCounts).reduce((a, b) => a + b, 0);
  for (const [count, share] of [[1, 0.4], [2, 0.4], [3, 0.2]]) {
    assert.ok(Math.abs((result.traceCounts[count] || 0) / total - share) < 0.04, `${count} traces in ${result.traceCounts[count]} of ${total} belts`);
  }
  assert.ok(!result.traceCounts[0] && !result.traceCounts[4], JSON.stringify(result.traceCounts));
  console.log(`      ${(result.takenOver / result.rocks * 100).toFixed(1)}% of rocks are taken over, in ${(result.beltsWithTakeover / 2000 * 100).toFixed(0)}% of belts; traces take ${(result.fraction * 100).toFixed(2)}% of the volume`);
  assert.ok(result.takenOver > 0 && result.takenOver / result.rocks < 0.1, `${result.takenOver} of ${result.rocks} rocks taken over`);
  assert.ok(result.beltsWithTakeover / 2000 > 0.3 && result.beltsWithTakeover / 2000 < 0.9, `${result.beltsWithTakeover} belts with a trace ore rock`);
  assert.ok(result.takenShares.every((share) => share > 0.3), "a rock is taken over only by a large share");
});

test("every trace ore in a belt reaches some of its ordinary rocks, so a gathered one leaves a hint", () => {
  let gatheredOnly = 0;
  for (let beltID = 1; beltID <= 500; beltID += 1) {
    const list = beltOf(40000000 + beltID);
    const plan = belts.planBelt(list, { systemID: 30000142, beltID: 40000000 + beltID, security: "high" }, data, defaults);
    const inBelt = new Set();
    const inOrdinary = new Set();
    // A motherlode can take over most of a belt, leaving too few ordinary rocks to hint at
    // anything; such a belt is a find in itself.
    if (list.filter((rock) => plan.get(rock.rockID).parts[0].kind === "ore").length < list.length / 2) continue;
    for (const rock of list) {
      const makeup = plan.get(rock.rockID);
      for (const part of makeup.parts) {
        if (part.kind !== "trace") continue;
        inBelt.add(part.typeID);
        if (makeup.parts[0].kind === "ore") inOrdinary.add(part.typeID);
      }
    }
    for (const typeID of inBelt) if (!inOrdinary.has(typeID)) gatheredOnly += 1;
  }
  assert.strictEqual(gatheredOnly, 0, `${gatheredOnly} trace ores lie only in the rocks they took over`);
  const without = { ...defaults, belt: { ...defaults.belt, gatheredResidue: [0, 0] } };
  const list = beltOf(40000077);
  const context = { systemID: 30000142, beltID: 40000077, security: "high" };
  const hostsOf = (plan) => [...plan.entries()].filter(([, makeup]) => makeup.parts[0].kind === "trace").map(([rockID]) => rockID);
  const a = hostsOf(belts.planBelt(list, context, data, defaults));
  const b = hostsOf(belts.planBelt(list, context, data, without));
  assert.ok(a.every((rockID) => b.includes(rockID)), "the residue moves no host to another rock");
});

test("rare moon finds follow the security odds and the tiers", () => {
  const odds = {};
  for (const security of ["high", "low", "null", "wormhole"]) {
    const result = beltSurvey(security === "high" ? 4000 : 1500, security, noSeams);
    odds[security] = result.rare / result.rocks;
    assert.ok(Math.abs(odds[security] / defaults.rare.chance[security] - 1) < 0.3, `${security}: ${odds[security].toFixed(4)} against ${defaults.rare.chance[security]}`);
    if (security === "wormhole") {
      const tiers = [0, 1, 2].map((tier) => (result.tiers[tier] || 0) / result.rare);
      assert.ok(tiers[0] > 0.6 && tiers[1] > 0.1 && tiers[2] < 0.12, `tiers ${tiers.map((t) => t.toFixed(2)).join(", ")}`);
    }
  }
  console.log(`      finds per rock: ${Object.entries(odds).map(([k, v]) => `${k} 1 in ${Math.round(1 / v)}`).join(", ")}`);
});

test("rich veins and motherlodes come at their odds, fill a belt, and keep the average", () => {
  const veins = defaults.belt.veins;
  assert.ok(Math.abs(belts.veinMean(veins) - 1.39) < 1e-9, `the veins average ${belts.veinMean(veins)}`);
  const random = traces.mulberry32(7);
  const counts = {};
  for (let index = 0; index < 200000; index += 1) {
    const vein = belts.rollVein(veins, random);
    counts[vein.name] = (counts[vein.name] || 0) + 1;
    if (vein.name === "rich") assert.ok(vein.scale >= 3 && vein.scale <= 5);
    if (vein.name === "motherlode") assert.strictEqual(vein.scale, 10);
  }
  assert.ok(Math.abs(counts.rich / 200000 - 0.1) < 0.005 && Math.abs(counts.motherlode / 200000 - 0.01) < 0.002, JSON.stringify(counts));
  const withVeins = beltSurvey(3000, "high", noSeams);
  const without = beltSurvey(3000, "high", { ...noSeams, belt: { ...noSeams.belt, veins: {} } });
  const expected = belts.traceFraction(defaults);
  for (const result of [withVeins, without]) {
    assert.ok(Math.abs(result.fraction / expected - 1) < 0.06, `traces take ${result.fraction.toFixed(4)} against ${expected.toFixed(4)}`);
  }
  const over = (result, share) => result.beltMax.filter((value) => value > share).length / result.beltMax.length;
  console.log(`      one trace holds over 15% of the belt in ${(over(withVeins, 0.15) * 100).toFixed(1)}% of belts (${(over(without, 0.15) * 100).toFixed(1)}% without veins), over 30% in ${(over(withVeins, 0.3) * 100).toFixed(1)}%`);
  assert.ok(over(withVeins, 0.15) > over(without, 0.15) * 2, "veins make belts with a lot of one trace");
  assert.ok(over(withVeins, 0.3) > 0.003, "a motherlode can fill much of a belt");
});

test("moon ore seams follow the security odds, and every tier can be found at every security", () => {
  const lines = [];
  for (const security of ["high", "low", "null", "wormhole"]) {
    const count = security === "high" ? 5000 : 2500;
    const result = beltSurvey(count, security);
    const odds = result.seams / count;
    const chance = defaults.belt.seams.chance[security];
    assert.ok(Math.abs(odds / chance - 1) < 0.2, `${security}: seams in ${odds.toFixed(4)} of belts against ${chance}`);
    for (let tier = 0; tier < defaults.belt.seams.tiers.length; tier += 1) assert.ok(result.seamTiers[tier] > 0, `${security} has no tier ${tier} seam`);
    const perSeam = result.seamRocks / result.seams;
    assert.ok(perSeam >= 2 && perSeam <= 6, `${perSeam} rocks a seam`);
    assert.ok(result.seamShares.every((share) => share > 0.3), "a seam rock is mostly its moon ore");
    lines.push(`${security} 1 in ${Math.round(1 / odds)} (${perSeam.toFixed(1)} rocks)`);
  }
  console.log(`      seams per belt: ${lines.join(", ")}`);
});

test("compound trace ores lie mostly in the ores that list them, any can turn up in any belt, and security changes nothing", () => {
  const veldspar = beltSurvey(1500, "high", defaults, ORE.Veldspar, 1228);
  const share = (result, typeID) => (result.byType[typeID] || 0) / result.traceVolume;
  const rockTraces = catalog.ORES.filter((ore) => !ore.ice);
  for (const ore of rockTraces) assert.ok(veldspar.byType[ore.typeID] > 0, `no ${ore.name} in 1,500 Veldspar and Scordite belts`);
  assert.ok(share(veldspar, 974015) > share(veldspar, 974018) * 2, "Magnetite, which Veldspar lists, beats Pitchblende there");
  // With seams and rare finds (whose odds do follow security) left out, a belt's traces are the
  // same at any security.
  const plain = { ...noSeams, rare: { ...defaults.rare, chance: {} } };
  const high = beltSurvey(1500, "high", plain, ORE.Arkonor, 11396);
  const deep = beltSurvey(1500, "null", plain, ORE.Arkonor, 11396);
  assert.deepStrictEqual(high.byType, deep.byType, "an Arkonor belt is the same whatever its security");
  // How often a belt holds a trace none of its rocks lists.
  const listedBy = (profileNames) => new Set(profileNames.flatMap((name) => Object.keys(data.profiles[name].weights)));
  const own = listedBy(["Veldspar", "Scordite"]);
  const strays = rockTraces.filter((ore) => !own.has(ore.traceName)).reduce((sum, ore) => sum + share(veldspar, ore.typeID), 0);
  console.log(`      Pitchblende is ${(share(veldspar, 974018) * 100).toFixed(1)}% of Veldspar belts' traces and ${(share(high, 974018) * 100).toFixed(1)}% of Arkonor belts'; traces that neither Veldspar nor Scordite lists are ${(strays * 100).toFixed(1)}% of their belts' traces; belts with one: ${(veldspar.strayBelts * 100).toFixed(0)}%`);
  assert.ok(strays > 0.08 && strays < 0.35, `strays are ${strays}`);
  // Ice compounds only through ice.
  const ice = traces.makeup(rockOf(16263, 5, 1000, 1000), data, defaults);
  for (let index = 0; index < 400; index += 1) {
    const made = traces.makeup(rockOf(ORE.Veldspar, 9000 + index, 200000, 0.1), data, defaults);
    assert.ok(made.materials.every((m) => !catalog.byMaterialTypeID.get(m.typeID).ice), "an ice trace ore in rock");
  }
  assert.ok(ice, "Glacial Mass has a profile");
});

test("a cut gives each part at its share of the rock, and a rock mined as another type is turned round", () => {
  const makeup = { baseTypeID: ORE.Veldspar, mainTypeID: ORE.Veldspar, parts: [
    { typeID: ORE.Veldspar, kind: "ore", share: 0.8 }, { typeID: 974001, kind: "trace", share: 0.18 }, { typeID: 45498, kind: "moon", share: 0.02 }] };
  const volumes = new Map([[ORE.Veldspar, 0.1], [974001, 0.1], [45498, 10]]);
  // 800 units of Veldspar is 80 m3, cut from 100 m3 of rock.
  const out = belts.unitsWith(makeup, ORE.Veldspar, 800, volumes, () => 0.5);
  assert.deepStrictEqual(out, [{ typeID: 974001, quantity: 180 }, { typeID: 45498, quantity: 0 }].filter((entry) => entry.quantity > 0));
  const turned = rocks.forYield(makeup, 974001);
  assert.deepStrictEqual(turned.parts.map((part) => [part.typeID, part.share]), [[974001, 0.8], [ORE.Veldspar, 0.18], [45498, 0.02]]);
  const replaced = rocks.forYield(makeup, 1228);
  assert.deepStrictEqual(replaced.parts[0], { typeID: 1228, kind: "ore", share: 0.8 });
});

// A scene with one belt of rocks as asteroidService builds them, and stand-ins for the game.
function sceneWithBelt(beltID, rockCount = 60) {
  const entities = [];
  let next = 7;
  const random = () => { next = (next * 16807) % 2147483647; return next / 2147483647; };
  for (let index = 0; index < rockCount; index += 1) {
    entities.push({ kind: "asteroid", generatedAsteroid: true, beltID, itemID: beltID * 1000 + index + 1, radius: 500 + random() * 1300,
      miningYieldTypeID: ORE.Veldspar, slimTypeID: ORE.Veldspar, slimGroupID: 462, slimCategoryID: 25, itemName: "Veldspar", slimName: "Veldspar" });
  }
  return { systemID: 30000142, staticEntities: entities, getEntityByID: (id) => entities.find((entity) => entity.itemID === id) || null };
}

const typeRecord = (typeID) => {
  const ore = catalog.byTypeID.get(typeID);
  if (ore) return { typeID, name: ore.name, groupID: catalog.GROUP_ID, categoryID: 25, volume: catalog.UNIT_VOLUME };
  if (MOON_ORES.has(typeID)) return { typeID, name: `moon ${typeID}`, groupID: 1921, categoryID: 25, volume: 10 };
  return { typeID, name: `ore ${typeID}`, groupID: 462, categoryID: 25, volume: typeID === ORE.Arkonor ? 16 : 0.1 };
};

test("a belt's rocks are taken over before the mining state reads them, and read back the same", () => {
  let found = null;
  for (let beltID = 40000001; beltID < 40000200 && !found; beltID += 1) {
    const scene = sceneWithBelt(beltID);
    const deps = { config: defaults, data, stamp: "x", resolveType: typeRecord, securityOf: () => "high", quantityScale: 0.08 };
    const taken = rocks.takeOver(scene, deps);
    if (taken && scene.staticEntities.some((entity) => catalog.byTypeID.has(entity.miningYieldTypeID))) found = { scene, deps, taken };
  }
  assert.ok(found, "no belt of 200 had a trace ore rock");
  const { scene, deps } = found;
  const rock = scene.staticEntities.find((entity) => catalog.byTypeID.has(entity.miningYieldTypeID));
  const ore = catalog.byTypeID.get(rock.miningYieldTypeID);
  assert.deepStrictEqual([rock.slimTypeID, rock.slimGroupID, rock.itemName], [ore.typeID, catalog.GROUP_ID, ore.name]);
  const state = { yieldTypeID: ore.typeID, yieldKind: "ore", originalQuantity: 100000, unitVolume: 0.1 };
  const makeup = rocks.makeupFor(scene, rock, state, deps);
  assert.strictEqual(makeup.parts[0].typeID, ore.typeID);
  assert.ok(makeup.parts.some((part) => part.typeID === ORE.Veldspar), "a trace ore rock keeps some of its belt's ore");
  // A second pass leaves the belt as it is.
  assert.strictEqual(rocks.takeOver(scene, deps), 0);
  assert.strictEqual(rocks.makeupFor(scene, rock, state, deps).parts[0].share, makeup.parts[0].share);
});

// ---- The grant, against stand-ins -----------------------------------------------------

test("a cycle that took ore hands the rest of its cut to the holds; others hand nothing", () => {
  const grants = [];
  const warnings = [];
  let layer = true;
  const registry = { resolveItemByTypeID: (typeID) => (!layer && catalog.byTypeID.has(typeID) ? null : typeRecord(typeID)) };
  const holds = { grant: (shipID, entries, options) => { grants.push({ shipID, entries, options }); return { placed: entries.map((e) => ({ ...e, flag: 134 })), left: [] }; } };
  const states = new Map([[501, { yieldTypeID: ORE.Arkonor, yieldKind: "ore", originalQuantity: 1000000, remainingQuantity: 900000, unitVolume: 16 }],
    [502, { yieldTypeID: 16264, yieldKind: "ice", originalQuantity: 3000, remainingQuantity: 3000, unitVolume: 1000 }],
    [503, { yieldTypeID: 30375, yieldKind: "gas", originalQuantity: 9000, remainingQuantity: 9000, unitVolume: 10 }]]);
  const entities = new Map([[501, { itemID: 501 }], [502, { itemID: 502 }], [503, { itemID: 503 }], [504, { itemID: 504, dungeonMaterializedMiningRock: true }]]);
  states.set(504, states.get(501));
  mod._bind({
    require: (target) => target.endsWith("miningRuntimeState") ? { getMineableState: (scene, id) => states.get(id) || null }
      : target.endsWith("itemTypeRegistry") ? registry
        : { isAirRock: () => false },
    use: () => holds,
    log: { info() {}, warn(line) { warnings.push(line); } },
  });
  const scene = { systemID: 30000142, staticEntities: [], getEntityByID: (id) => entities.get(id) || null };
  const ship = { itemID: 9001, kind: "ship", session: { characterID: 140000001 } };
  // An Arkonor rock outside a belt that carries something.
  let rock = null;
  for (let id = 501; !rock; id += 1000) {
    entities.set(id, { itemID: id });
    states.set(id, states.get(501));
    const described = mod.describe(scene, id);
    if (described.parts.length > 1) {
      rock = mod.rockFor(scene, id);
      rock.makeup = { baseTypeID: described.baseTypeID, mainTypeID: described.mainTypeID, parts: described.parts };
    }
  }
  assert.strictEqual(rock.makeup.parts[0].typeID, ORE.Arkonor);
  const result = (quantity, extra = {}) => ({ success: true, data: { targetID: rock.rockID, yieldTypeID: ORE.Arkonor, transferredQuantity: quantity, ...extra } });
  const granted = mod.grantFor(rock, ship, result(100), () => 0.5);
  assert.strictEqual(grants.length, 1);
  assert.strictEqual(grants[0].shipID, 9001);
  assert.strictEqual(grants[0].options.characterID, 140000001);
  const partTypes = new Set(rock.makeup.parts.slice(1).map((part) => part.typeID));
  assert.ok(granted.entries.length > 0 && granted.entries.every((entry) => partTypes.has(entry.typeID)), "only the rock's other parts are handed out");
  // 100 units of Arkonor is 1,600 m3 of ore, cut from 1,600 / share m3 of rock.
  const rockM3 = (100 * 16) / rock.makeup.parts[0].share;
  for (const entry of granted.entries) {
    const part = rock.makeup.parts.find((p) => p.typeID === entry.typeID);
    assert.ok(Math.abs(entry.quantity - (rockM3 * part.share) / typeRecord(entry.typeID).volume) <= 1, `${entry.typeID}: ${entry.quantity}`);
  }
  // Ice keeps its traces on top.
  const ice = mod.rockFor(scene, 502);
  assert.ok(ice, "an ice chunk carries traces");
  ice.makeup = traces.makeup(ice, data, defaults);
  // Without the type layer nothing is handed out, and the log says so once.
  layer = false;
  assert.strictEqual(mod.grantFor(rock, ship, result(100), () => 0.5), null);
  assert.strictEqual(mod.grantFor(rock, ship, result(100), () => 0.5), null);
  assert.strictEqual(warnings.length, 1, warnings.join("; "));
  layer = true;
  assert.strictEqual(grants.length, 1);
  assert.strictEqual(mod.grantFor(rock, ship, result(0)), null);
  assert.strictEqual(mod.grantFor(rock, ship, result(10, { duplicate: true })), null);
  assert.strictEqual(mod.grantFor(rock, ship, result(10, { dryCycle: true })), null);
  assert.strictEqual(mod.grantFor(rock, ship, { success: false, stopReason: "cargo" }), null);
  assert.strictEqual(grants.length, 1);
  assert.strictEqual(mod.rockFor(scene, 503), null, "gas carries none");
  assert.strictEqual(mod.rockFor(scene, 504), null, "a mission rock carries none");
});

test("security classes follow EVE's rounding, and J-space is wormhole space", () => {
  const systems = { 1: 0.46, 2: 0.44, 3: 0.04, 4: 0.06, 5: -0.4 };
  mod._bind({ require: () => ({ getSolarSystemByID: (id) => ({ securityStatus: systems[id] }) }), use: () => null, log: { info() {}, warn() {} } });
  assert.deepStrictEqual([1, 2, 3, 4, 5, 31000005].map(mod.securityOf), ["high", "low", "null", "low", "null", "wormhole"]);
});

// ---- The type layer ---------------------------------------------------------------------

test("every material has one trace ore, and the ores' icons are 64 by 64 pictures of their own", () => {
  const materialIDs = Object.values(data.materials).map(Number).sort((a, b) => a - b);
  assert.deepStrictEqual(catalog.ORES.map((ore) => ore.traceTypeID).sort((a, b) => a - b), materialIDs);
  for (const ore of catalog.SINGLES) assert.strictEqual(data.materials[ore.material], ore.materialTypeID, ore.name);
  assert.strictEqual(catalog.ORES.length, 30);
  // The client's resource index is lower case, and Core's patcher looks paths up as written.
  for (const ore of catalog.ORES) assert.strictEqual(ore.icon.resource, ore.icon.resource.toLowerCase(), `${ore.name}'s icon path`);
  assert.deepStrictEqual(catalog.ORES.map((ore) => ore.typeID), catalog.ORES.map((_, index) => catalog.TYPE_BASE + index));
  assert.strictEqual(new Set(catalog.ORES.map((ore) => ore.name)).size, catalog.ORES.length);
  assert.strictEqual(new Set(catalog.ORES.map((ore) => ore.icon.resource.toLowerCase())).size, catalog.ORES.length);
  assert.strictEqual(new Set(catalog.ORES.map((ore) => ore.iconID)).size, catalog.ORES.length);
  // A compound holds two planetary materials and something else, main material first.
  const planetary = new Set(Object.values(data.materials).filter((id) => id < catalog.TYPE_BASE));
  for (const ore of catalog.COMPOUNDS) {
    const outputs = catalog.byMaterial.get(ore.name).outputs;
    assert.ok(planetary.has(outputs[0].materialTypeID) && planetary.has(outputs[1].materialTypeID), `${ore.name} holds two planetary materials`);
    assert.ok(outputs.some((output) => !planetary.has(output.materialTypeID)), `${ore.name} holds a mineral or moon material`);
    assert.ok(outputs[0].quantity >= outputs[1].quantity, `${ore.name}'s main material comes first`);
    assert.ok(ore.accent && ore.accent.length === 3, `${ore.name} has an accent`);
  }
  for (const ore of catalog.ORES) {
    const png = fs.readFileSync(path.join(MOD, ...ore.icon.file.split("/")));
    assert.ok(png.readUInt32BE(0) === 0x89504e47 && png.readUInt32BE(16) === 64 && png.readUInt32BE(20) === 64, `${ore.icon.file} is not a 64 by 64 PNG`);
  }
  const claims = JSON.parse(fs.readFileSync(path.join(MOD, "reverie.json"), "utf8")).claims;
  assert.deepStrictEqual([...claims.icons].sort((a, b) => a - b), catalog.ICON_SLOTS.map((slot) => slot.iconID).sort((a, b) => a - b));
});

test("the type layer composes with the tree's mods, and every trace ore refines into its material", () => {
  const composeFile = path.join(root, "mods", "reverie-core", "client", "compose.js");
  if (!fs.existsSync(composeFile) || !fs.existsSync(path.join(root, "mods", "reverie-mining"))) return console.log("      (no Reverie Core and Mining in this tree, skipped)");
  const { layer, errors, unreprocessable } = require(composeFile).compose({ modsDir: path.join(root, "mods") });
  assert.deepStrictEqual(errors, []);
  assert.deepStrictEqual(unreprocessable, []);
  const own = (list) => list.filter((entry) => entry.mod === "reverie-mining");
  const types = own(layer.types);
  assert.strictEqual(types.length, catalog.ORES.length);
  for (const ore of catalog.ORES) {
    const type = types.find((entry) => entry.typeID === ore.typeID);
    assert.ok(type, `${ore.name} is not in the layer`);
    // The Asteroid category is what puts it in the mining hold.
    assert.deepStrictEqual([type.row.categoryID, type.row.groupID, type.row.volume, type.row.portionSize, type.client.iconID],
      [25, catalog.GROUP_ID, catalog.UNIT_VOLUME, catalog.PORTION, ore.iconID], ore.name);
    const entry = own(layer.materials).find((material) => material.typeID === ore.typeID);
    assert.ok(entry, `${ore.name} has no materials entry`);
    assert.deepStrictEqual(entry.materials, ore.outputs.map((output) => ({ ...output })));
    assert.strictEqual(entry.materials[0].materialTypeID, ore.materialTypeID);
    const second = entry.materials[1].materialTypeID;
    assert.ok(second < catalog.TYPE_BASE && Object.values(data.materials).includes(second), `${ore.name}'s second material is planetary`);
    assert.ok(entry.refinable && entry.family === (ore.ice ? "ice" : "ore"), `${ore.name} is not refined as ${ore.ice ? "ice" : "ore"}`);
    assert.strictEqual(entry.skillTypeID, ore.ice ? 18025 : 60377, `${ore.name}'s processing skill`);
    assert.strictEqual(type.dogma.attributes["790"], entry.skillTypeID, `${ore.name} shows its processing skill`);
    for (const id of [type.client.typeNameID, type.client.descriptionID]) assert.ok(layer.messages[String(id)], `${ore.name} lacks message ${id}`);
    assert.ok(!/(^|[.:] )It /.test(layer.messages[String(type.client.descriptionID)]), `${ore.name}'s description has a sentence starting with "It"`);
  }
  assert.strictEqual(own(layer.groups).length, 1);
  assert.strictEqual(own(layer.marketGroups).length, 1);
  assert.strictEqual(own(layer.icons).length, catalog.ORES.length);
  // The client script draws each trace ore rock like the ore its icon was painted from.
  const client = layer.clientData["reverie-mining"];
  assert.strictEqual(client.group, catalog.GROUP_ID);
  for (const ore of catalog.ORES) {
    assert.deepStrictEqual(client.looks[String(ore.typeID)], {
      key: ore.key, lookOf: ore.lookOf, ramp: ore.ramp, ...(ore.accent ? { accent: ore.accent } : {}),
      ...(ore.ice ? { ice: true } : {}), ...(ore.tune ? { tune: ore.tune } : {}),
    });
    // A look's tuning holds only the three values mining.py reads, in its ranges.
    for (const [name, value] of Object.entries(ore.tune || {})) {
      if (name === "vivid") assert.strictEqual(value, true, `${ore.name} vivid`);
      else {
        assert.ok(name === "shade" || name === "shine", `${ore.name} tune.${name}`);
        assert.ok(value > 0 && value <= 2, `${ore.name} tune.${name} is ${value}`);
      }
    }
  }
  assert.ok(own(layer.scripts).some((script) => script.file === "client/scripts/mining.py"), "the client script is in the layer");
});

test("every refining output and rock look is the SDE type it should be", () => {
  const sdeRoot = path.join(root, "_local", "sde");
  const folder = fs.existsSync(sdeRoot) ? fs.readdirSync(sdeRoot).filter((name) => /jsonl$/.test(name)).sort().pop() : null;
  if (!folder) return console.log("      (no SDE in this tree, skipped)");
  const wanted = new Map([[34, "Tritanium"], [35, "Pyerite"], [36, "Mexallon"], [37, "Isogen"], [38, "Nocxium"], [39, "Zydrine"], [40, "Megacyte"],
    [16272, "Heavy Water"], [16273, "Liquid Ozone"], [16275, "Strontium Clathrates"], [16633, "Hydrocarbons"], [16634, "Atmospheric Gases"],
    [16635, "Evaporite Deposits"], [16636, "Silicates"], [16637, "Tungsten"], [16638, "Titanium"], [16639, "Scandium"], [16640, "Cobalt"],
    [16641, "Chromium"], [16642, "Vanadium"],
    [1228, "Scordite"], [1223, "Bistot"], [22, "Arkonor"], [1227, "Omber"], [18, "Plagioclase"], [1224, "Pyroxeres"], [1226, "Jaspet"],
    [1232, "Dark Ochre"], [1231, "Hemorphite"], [1229, "Gneiss"], [21, "Hedbergite"], [16267, "Dark Glitter"], [16262, "Clear Icicle"],
    [16265, "White Glaze"], [16268, "Gelidus"],
    [52306, "Talassonite"], [19, "Spodumain"], [11396, "Mercoxit"], [52315, "Rakovene"], [1230, "Veldspar"], [1225, "Crokite"],
    [20, "Kernite"], [52316, "Bezdnacine"], [45498, "Otavite"], [45494, "Cobaltite"], [45502, "Carnotite"], [45490, "Zeolites"],
    [16263, "Glacial Mass"], [16266, "Glare Crust"]]);
  const planetary = new Set(Object.values(data.materials).filter((id) => id < catalog.TYPE_BASE));
  const groups = new Map();
  for (const line of fs.readFileSync(path.join(sdeRoot, folder, "types.jsonl"), "utf8").split(/\r?\n/)) {
    if (!line) continue;
    const type = JSON.parse(line);
    if (wanted.has(type._key)) assert.strictEqual(type.name.en, wanted.get(type._key), `type ${type._key}`);
    if (MOON_ORES.has(type._key)) groups.set(type._key, type.groupID);
  }
  for (const ore of catalog.ORES) {
    for (const output of ore.outputs) assert.ok(planetary.has(output.materialTypeID) || wanted.has(output.materialTypeID), `${ore.name} names ${output.materialTypeID}`);
    assert.ok(wanted.has(ore.lookOf), `${ore.name} looks like ${ore.lookOf}`);
  }
  defaults.rare.tiers.forEach((tier, index) => {
    for (const id of tier.types) assert.strictEqual(groups.get(id), 1921 + index, `moon ore ${id} is R${16 * 2 ** index}`);
  });
  // Seams: R4 to R64, by tier.
  const seamGroups = [1884, 1920, 1921, 1922, 1923];
  defaults.belt.seams.tiers.forEach((tier, index) => {
    for (const id of tier.types) assert.strictEqual(groups.get(id), seamGroups[index], `seam ore ${id} is in group ${seamGroups[index]}`);
  });
});

test("removing the mod turns trace ore into its material and moves it out of mining holds", () => {
  let Database = null;
  try { Database = require(require.resolve("better-sqlite3", { paths: [path.join(root, "server")] })); } catch (_) { /* none here */ }
  if (!Database) return console.log("      (no better-sqlite3 in this tree, skipped)");
  const purge = require(path.join(MOD, "purge"));
  const source = fs.readFileSync(path.join(MOD, "purge.js"), "utf8");
  for (const ore of catalog.ORES) assert.ok(source.includes(`[${ore.typeID}, ${ore.materialTypeID}]`), `the purge maps ${ore.name}`);
  // The save's items view takes upserts; a table and a trigger stand in for it.
  const db = new Database(":memory:");
  db.exec("CREATE TABLE store (key TEXT PRIMARY KEY, json TEXT); CREATE VIEW items AS SELECT key, json FROM store;"
    + " CREATE TRIGGER items_insert INSTEAD OF INSERT ON items BEGIN INSERT OR REPLACE INTO store (key, json) VALUES (NEW.key, NEW.json); END;"
    + " CREATE TRIGGER items_delete INSTEAD OF DELETE ON items BEGIN DELETE FROM store WHERE key = OLD.key; END;");
  const put = db.prepare("INSERT INTO items (key, json) VALUES (?, ?)");
  const item = (itemID, typeID, quantity, flagID) => put.run(String(itemID), JSON.stringify({ itemID, typeID, ownerID: 140000001, locationID: 9001, flagID, quantity, stacksize: quantity, singleton: 0, itemName: "x", volume: 0.1 }));
  item(1, 974000, 50, 134); // Siderite in a mining hold
  item(2, 974014, 3, 4);    // Permafrost in a hangar
  item(3, 1230, 100, 134);  // Veldspar, left alone
  const tables = { itemTypes: { types: [
    { typeID: 2267, name: "Base Metals", groupID: 1032, categoryID: 42, mass: 0, volume: 0.005 },
    { typeID: 2287, name: "Complex Organisms", groupID: 1035, categoryID: 42, mass: 0, volume: 0.005 },
  ] } };
  let backups = 0;
  const outcome = purge({ db, table: (name) => tables[name], backup: () => { backups += 1; }, log: () => {} });
  const read = (key) => JSON.parse(db.prepare("SELECT json FROM items WHERE key = ?").get(key).json);
  assert.deepStrictEqual([read("1").typeID, read("1").quantity, read("1").flagID, read("1").volume], [2267, 1000, 5, 0.005]);
  assert.deepStrictEqual([read("2").typeID, read("2").quantity, read("2").flagID], [2287, 60, 4]);
  assert.deepStrictEqual([read("3").typeID, read("3").flagID], [1230, 134]);
  assert.strictEqual(backups, 1);
  assert.ok(/2 stacks of trace ore were turned/.test(outcome.message), outcome.message);
  assert.ok(/1 stack moved from mining holds/.test(outcome.message), outcome.message);
  assert.strictEqual(purge({ db, table: (name) => tables[name], backup: () => { backups += 1; }, log: () => {} }).message, "Reverie's Mining left nothing in the saved game to tidy.");
  assert.strictEqual(backups, 1);
});

// ---- The tree's mining cycle -------------------------------------------------------------

test("the tree's mining cycle still returns what the mod reads", () => {
  const file = path.join(root, "server", "src", "services", "mining", "miningRuntime.js");
  if (!fs.existsSync(file)) return console.log("      (no EveJS tree here, skipped)");
  const text = fs.readFileSync(file, "utf8");
  assert.ok(/function executeMiningCycle\(\s*scene,\s*entity,\s*effectState,/.test(text));
  assert.ok(/^\s*executeMiningCycle,/m.test(text), "executeMiningCycle is exported");
  assert.ok(/miningRuntime(?:ForCycle)?\.executeMiningCycle\(/.test(
    fs.readFileSync(path.join(root, "server", "src", "space", "runtime", "scene", "tick.js"), "utf8")), "the tick calls it through the module");
  assert.ok(text.includes("yieldTypeID: mineableState.yieldTypeID,"));
  assert.ok(text.includes("transferredQuantity,"));
  assert.ok(text.includes("duplicate: true"));
  const state = fs.readFileSync(path.join(root, "server", "src", "services", "mining", "miningRuntimeState.js"), "utf8");
  assert.ok(/^\s*getMineableState,/m.test(state));
  for (const field of ["originalQuantity", "unitVolume", "yieldKind"]) assert.ok(state.includes(field), field);
  // The cut works through the cycle's efficiency.
  assert.ok(/const effectiveMiningVolume = miningVolume \* efficiency;/.test(text), "a cycle's volume follows its efficiency");
  assert.ok(text.includes("transferredQuantity <= 0 && miningResult.wastedQuantity <= 0"), "an empty cut still returns cargo");
  // The belts are built, then read by the mining state from the rock's own yield type.
  const asteroids = fs.readFileSync(path.join(root, "server", "src", "space", "asteroids", "asteroidService.js"), "utf8");
  for (const name of ["handleSceneCreated", "resetSceneAsteroidFields"]) assert.ok(new RegExp(`^\\s*${name},`, "m").test(asteroids), `${name} is exported`);
  for (const field of ["generatedAsteroid: true", "miningYieldTypeID: typeRow.typeID", "beltID: belt.itemID"]) assert.ok(asteroids.includes(field), field);
  assert.ok(/asteroidService\.handleSceneCreated\(scene\)/.test(
    fs.readFileSync(path.join(root, "server", "src", "space", "runtime", "spaceRuntime", "sceneRegistry.js"), "utf8")), "the scene registry builds belts through the module");
  assert.ok(/asteroidService\.resetSceneAsteroidFields\(/.test(state), "a reset goes through the module");
  assert.ok(/toInt\(entity && entity\.miningYieldTypeID, 0\)/.test(state), "the mining state reads the rock's yield type first");
});

console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exitCode = failures ? 1 : 0;
