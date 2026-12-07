"use strict";

// The Ice Centrifuge and the Field Reprocessor, ported from Scarlet's shipSystems/fieldCentrifuge.js
// and fieldReprocessor.js (doc/FUEL_AND_ICE.md, doc/FIELD_REPROCESSOR.md). Both are mid slot
// modules that take one batch from the ship's holds when a cycle starts and deliver the result
// when it ends, so one poll runs both.
//
//   Ice Centrifuge   one unit of ice with isotopes (from the ice hold, the mining hold, the cargo
//                    hold, then any other bay) a cycle; its isotopes x centrifugeYieldPercent go to
//                    the fuel bay (the module brings one through Reverie's Holds and Bays), then
//                    cargo, then a can beside the ship. With no ice aboard the module keeps cycling
//                    empty and fills its drum the moment ice arrives, since a miner starts it with
//                    the harvesters and the first ice lands a cycle later.
//   Field Reprocessor  up to reprocessorM3PerCycle of one alloy or compound (group 355, at least one
//                    unit; the salvage hold, cargo, then any other bay) a cycle; the minerals, at
//                    reprocessorEfficiencyPercent x the pilot's Scrapmetal Processing multiplier as a
//                    station works it out and with no tax, go to the mineral hold (the module brings
//                    one), then cargo, then a can. With Reverie's Ship Fuel it also cracks the fuel
//                    polymers, in whole portions at the same yield, and the fuel goes to the fuel bay.
//
// A stop the pilot asks for waits for the cycle to end (the runtime's deferred stop), so the batch
// finishes. Any other stop loses the ice in the centrifuge's drum, as in Scarlet, while the
// reprocessor gives its alloy back to the hold it came from. Batches are written to
// _local/reverie-field-assemblers/processing.json, and a batch a restart cut off goes back to its
// hold on the first poll.

const fs = require("fs");
const path = require("path");

const game = require("./game");
const storage = require("./storage");
const fieldStop = require("./fieldStop");
const settings = require("./settings");
const catalog = require("../../defs/catalog");

const { toInt, fmt } = game;
const CARGO_FLAG = 5;
const ICE_FIRST = Object.freeze([181, 134, CARGO_FLAG]); // ice hold, mining hold, cargo
const ALLOY_FIRST = Object.freeze([137, CARGO_FLAG]); // salvage hold, cargo
const FINISH_GRACE_MS = 1500; // an effect gone this close to its cycle end ran the cycle out
const AUTO_REPEAT = 1000;
const SHARED = Symbol.for("reverie.fieldAssemblers.processing");

function shared() {
  if (!globalThis[SHARED]) {
    globalThis[SHARED] = {
      dir: null, batches: new Map(), orphans: [], ticking: false, lastError: "",
      totals: { batches: 0, lost: 0, returned: 0, refused: 0, restored: 0 },
    };
  }
  return globalThis[SHARED];
}

const centrifugeShare = () => Math.min(1, Math.max(0, settings.number("centrifugeYieldPercent", catalog.processingByKey("centrifuge").yieldShare * 100) / 100));
const reprocessorEfficiency = () => Math.min(1, Math.max(0, settings.number("reprocessorEfficiencyPercent", catalog.processingByKey("reprocessor").efficiency * 100) / 100));
const reprocessorM3 = () => Math.max(0, settings.number("reprocessorM3PerCycle", catalog.processingByKey("reprocessor").volumePerCycleM3));

// ---------------------------------------------------------------------------- the record on disk

const file = () => (shared().dir ? path.join(shared().dir, "processing.json") : null);

function setDir(dir) {
  const rt = shared();
  if (rt.dir === dir) return;
  rt.dir = dir;
  let saved = null;
  try { saved = JSON.parse(fs.readFileSync(file(), "utf8")); } catch (_) { saved = null; }
  if (saved && saved.totals) Object.assign(rt.totals, saved.totals);
  if (!rt.batches.size) rt.orphans = Object.values((saved && saved.batches) || {}).filter((b) => b && Array.isArray(b.receipts));
}

function save() {
  const target = file();
  if (!target) return;
  const rt = shared();
  const batches = {};
  for (const [moduleID, batch] of rt.batches) batches[String(moduleID)] = batch;
  for (const orphan of rt.orphans) batches[`orphan:${orphan.moduleID}`] = orphan;
  try {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const tmp = `${target}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, savedAt: new Date().toISOString(), totals: rt.totals, batches }, null, 1));
    fs.renameSync(tmp, target);
  } catch (error) {
    game.warn(`could not write ${target}: ${error && error.message}`);
  }
}

// ---------------------------------------------------------------------------- what goes in

function typeMaterials(typeID) {
  try {
    return (game.need("services/reprocessing/reprocessingStaticData").getTypeMaterials(toInt(typeID)) || [])
      .map((row) => ({ materialTypeID: toInt(row.materialTypeID), quantity: Math.max(0, toInt(row.quantity)) }))
      .filter((row) => row.materialTypeID > 0 && row.quantity > 0);
  } catch (_) {
    return [];
  }
}

// The isotope one unit of ice refines into, or null (the heavy-water ices, anything else).
function isotopeOf(typeID) {
  const row = typeMaterials(typeID).find((m) => catalog.ISOTOPE_TYPE_IDS.includes(m.materialTypeID));
  return row ? { isotopeTypeID: row.materialTypeID, perUnit: row.quantity } : null;
}

// Scrap the reprocessor breaks down besides the alloys: CCP's Metal Scraps, and with Reverie's
// Salvage and Reclamation the composite scrap of advanced wrecks too, which gives composites
// rather than minerals and so lands in the cargo hold.
const METAL_SCRAPS = Object.freeze([15331, 30497]);
function isScrap(typeID) {
  const id = toInt(typeID);
  if (METAL_SCRAPS.includes(id)) return true;
  try {
    const salvage = game.use("salvage", "1.1");
    return Boolean(salvage && typeof salvage.scrapTypeIDs === "function" && salvage.scrapTypeIDs().includes(id));
  } catch (_) {
    return false;
  }
}

// The materials one unit of an alloy or a piece of scrap holds, or null when it is neither.
function alloyMaterials(typeID) {
  if (toInt((game.typeOf(typeID) || {}).groupID) !== catalog.ALLOY_GROUP_ID && !isScrap(typeID)) return null;
  const rows = typeMaterials(typeID);
  return rows.length ? rows : null;
}

// A fuel polymer of Reverie's Ship Fuel (Serocin Hydrocarbonate and the rest), which the reprocessor
// cracks into fuel: a type whose every reprocessing output is a fuel Ship Fuel's service names, so
// ice (heavy water, ozone) never counts. -> { rows, portion } per portion, or null. The user,
// 2026-12-05: the Field Reprocessor refines ship fuel, not the Fuel Field Assembler.
function polymerMaterials(typeID) {
  const shipFuel = game.use("ship-fuel", "1");
  if (!shipFuel || typeof shipFuel.isFuel !== "function") return null;
  const type = game.typeOf(typeID) || {};
  // Alloys are the reprocessor's already, and ore and ice (category 25) are the centrifuge's.
  if (toInt(type.groupID) === catalog.ALLOY_GROUP_ID || toInt(type.categoryID) === 25) return null;
  const rows = typeMaterials(typeID);
  if (!rows.length || !rows.every((row) => shipFuel.isFuel(row.materialTypeID))) return null;
  let portion = 1;
  try {
    const profile = game.need("services/reprocessing/reprocessingStaticData").getReprocessingProfile(toInt(typeID));
    portion = Math.max(1, toInt(profile && profile.portionSize, 1));
  } catch (_) { portion = 1; }
  return { rows, portion };
}

// What the reprocessor makes of a type: { rows, portion, cracks } or null.
function reprocessable(typeID) {
  const alloy = alloyMaterials(typeID);
  if (alloy) return { rows: alloy, portion: 1, cracks: false };
  const polymer = polymerMaterials(typeID);
  return polymer ? { ...polymer, cracks: true } : null;
}

// The ship's stacks of what this module takes, the preferred bays first: [{ typeID, flag, held }].
function firstInput(characterID, shipID, preferred, accepts) {
  const rank = (flag) => { const at = preferred.indexOf(flag); return at >= 0 ? at - preferred.length : flag; };
  const all = storage.inputs(shipID, characterID);
  const heldOf = new Map();
  for (const row of all) heldOf.set(row.typeID, (heldOf.get(row.typeID) || 0) + row.quantity);
  // accepts(typeID, held): held is the ship's whole stock of that type.
  const rows = all.filter((row) => accepts(row.typeID, heldOf.get(row.typeID))).sort((a, b) => rank(a.flag) - rank(b.flag));
  if (!rows.length) return null;
  const { typeID, flag } = rows[0];
  return { typeID, flag, held: heldOf.get(typeID) };
}

// The pilot's yield on an alloy: the module's efficiency x the skill and implant multiplier a
// station would use.
function alloyYield(characterID, typeID) {
  const efficiency = reprocessorEfficiency();
  try {
    let record = {};
    try { record = game.need("services/character/characterState").getCharacterRecord(toInt(characterID)) || {}; } catch (_) { record = {}; }
    const value = Number(game.need("services/reprocessing/reprocessingRuntime").getReprocessingYieldForType({
      characterID: toInt(characterID),
      dockedKind: "station",
      stationRecord: { reprocessingEfficiency: efficiency },
      skillMap: game.need("services/skills/skillState").getCachedCharacterSkillMap(toInt(characterID)),
      implants: Array.isArray(record.implants) ? record.implants : [],
    }, toInt(typeID)));
    return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : efficiency;
  } catch (_) {
    return efficiency;
  }
}

// One cycle's batch for this module: { take: { typeID, quantity }, outputs: [{ typeID, quantity }],
// describe } or { refusal } or { waiting }.
const PLANS = {
  centrifuge(characterID, shipID) {
    const ice = firstInput(characterID, shipID, ICE_FIRST, (typeID) => { const i = isotopeOf(typeID); return Boolean(i && i.perUnit > 0); });
    if (!ice) return { waiting: "there is no ice with isotopes in any of the ship's holds" };
    const isotope = isotopeOf(ice.typeID);
    const output = Math.max(0, Math.floor(isotope.perUnit * centrifugeShare() + 1e-6));
    return { take: { typeID: ice.typeID, quantity: 1 }, outputs: output > 0 ? [{ typeID: isotope.isotopeTypeID, quantity: output }] : [] };
  },
  reprocessor(characterID, shipID) {
    // A polymer is taken in whole portions, as a station takes it, and at least one portion.
    const alloy = firstInput(characterID, shipID, ALLOY_FIRST, (typeID, held) => {
      const what = reprocessable(typeID);
      return Boolean(what && held >= what.portion);
    });
    if (!alloy) {
      const polymers = game.use("ship-fuel", "1") ? ", compounds, scrap or fuel polymers" : ", compounds or scrap";
      return { refusal: `there are no alloys${polymers} in any of the ship's holds` };
    }
    const what = reprocessable(alloy.typeID);
    const volume = game.unitVolume(alloy.typeID);
    const byVolume = volume > 0 ? Math.floor(reprocessorM3() / volume + 1e-6) : alloy.held;
    const portions = Math.max(1, Math.floor(Math.max(1, byVolume) / what.portion));
    const units = Math.max(0, Math.min(Math.floor(alloy.held / what.portion), portions) * what.portion);
    const share = alloyYield(characterID, alloy.typeID);
    const outputs = what.rows
      .map((row) => ({ typeID: row.materialTypeID, quantity: Math.floor(row.quantity * (units / what.portion) * share + 1e-6) }))
      .filter((row) => row.quantity > 0);
    return { take: { typeID: alloy.typeID, quantity: units }, outputs, share, cracks: what.cracks };
  },
};

// ---------------------------------------------------------------------------- batches

function stopModule(spot, moduleID, effectState) {
  try { fieldStop.stopModule(spot, moduleID, effectState, "fieldProcessing"); } catch (_) { /* already stopped */ }
}

function startBatch(moduleID, spot, effectState, row) {
  const { session, scene, entity } = spot;
  const characterID = toInt((session && session.characterID) || entity.characterID || entity.pilotCharacterID);
  const shipID = toInt(entity.itemID);
  const rt = shared();
  const refuse = (why) => {
    rt.totals.refused += 1;
    game.tell(session, `The ${row.name} has stopped because ${why}.`);
    stopModule(spot, moduleID, effectState);
    return null;
  };
  const plan = PLANS[row.key](characterID, shipID);
  if (plan.waiting) {
    if (effectState.fieldProcessingWaiting !== true) {
      effectState.fieldProcessingWaiting = true;
      game.tell(session, `The ${row.name} has nothing to process yet and will start as soon as ice reaches one of the ship's holds.`);
    }
    return null;
  }
  if (plan.refusal) return refuse(plan.refusal);
  const check = storage.bill(shipID, characterID, [plan.take]);
  if (!check.complete) return refuse(`the ${game.typeName(plan.take.typeID)} could not be found in the ship's holds`);
  if (plan.outputs.length) {
    const volume = plan.outputs.reduce((sum, out) => sum + out.quantity * game.unitVolume(out.typeID), 0);
    const room = storage.fits(shipID, characterID, plan.outputs[0].typeID, 0, check.freed, { volume });
    if (!room.fits) {
      const what = plan.outputs.length === 1 ? `${fmt(plan.outputs[0].quantity)} ${game.typeName(plan.outputs[0].typeID)}` : `another ${volume.toFixed(2)} m3 of ${plan.cracks ? "fuel" : "minerals"}`;
      return refuse(`the ${room.name} and the rest of the ship's holds have no room for ${what}`);
    }
  }
  const taken = storage.take(shipID, characterID, [plan.take], session);
  if (!taken.success) return refuse(`the ${game.typeName(plan.take.typeID)} could not be taken from the hold`);
  const now = scene.getCurrentSimTimeMs();
  const durationMs = Math.max(1000, Number(effectState.durationMs) || row.durationMs);
  const nextCycle = Number(effectState.nextCycleAtMs) || 0;
  const token = `${toInt(moduleID)}:${Date.now()}`;
  effectState.fieldProcessingToken = token;
  effectState.fieldProcessingWaiting = false;
  const batch = {
    moduleID: toInt(moduleID), key: row.key, typeID: row.typeID, characterID, shipID,
    inputTypeID: plan.take.typeID, units: plan.take.quantity, outputs: plan.outputs, share: plan.share, cracks: plan.cracks === true,
    receipts: taken.receipts, startedAtMs: now, endsAtMs: nextCycle > now ? nextCycle : now + durationMs, token,
  };
  rt.batches.set(toInt(moduleID), batch);
  save();
  return batch;
}

// The cycle ended: the outputs into the ship's holds, the rest into a can beside the ship.
function finishBatch(batch, spot) {
  const rt = shared();
  rt.batches.delete(batch.moduleID);
  rt.totals.batches += 1;
  const row = catalog.processingOf(batch.typeID) || { name: "module" };
  const granted = storage.grant(batch.shipID, batch.characterID, batch.outputs, spot.session);
  let lostUnits = 0;
  let canned = false;
  if (granted.left.length) {
    if (game.dropCan(spot, batch.characterID, granted.left)) canned = true;
    else lostUnits = granted.left.reduce((sum, entry) => sum + toInt(entry.quantity), 0);
  }
  const listed = game.joinList(batch.outputs.map((out) => `${fmt(out.quantity)} ${game.typeName(out.typeID)}`))
    || "nothing, because there was too little to make a whole unit";
  // Name the holds the outputs went to, so the pilot knows which window to open.
  const holdNames = [...new Set((granted.placed || []).map((p) => storage.holdName(p.flag)))];
  const into = holdNames.length ? ` and put ${batch.outputs.length === 1 && toInt(batch.outputs[0].quantity) === 1 ? "it" : "them"} in your ${game.joinList(holdNames)}` : "";
  const where = [
    canned ? "some ejected in a container beside the ship because the holds are full" : "",
    lostUnits ? `${fmt(lostUnits)} units lost because there was no room for them` : "",
  ].filter(Boolean).join(" and ");
  const input = game.typeName(batch.inputTypeID);
  const tail = `${into}${where ? `, with ${where}` : ""}.`;
  if (batch.cracks) {
    game.tell(spot.session, `The ${row.name} cracked ${fmt(batch.units)} ${input} into ${listed}${tail}`);
  } else {
    const verb = batch.key === "centrifuge" ? "extracted" : "recovered";
    const units = batch.key === "centrifuge" ? "the" : fmt(batch.units);
    game.tell(spot.session, `The ${row.name} ${verb} ${listed} from ${units} ${input}${tail}`);
  }
  save();
}

// A batch that ends before its cycle is over. The reprocessor puts its alloy back in the hold it
// came from; the centrifuge's ice is lost, as in Scarlet.
function loseBatch(batch, session, why) {
  const rt = shared();
  rt.batches.delete(batch.moduleID);
  const row = catalog.processingOf(batch.typeID) || { name: "module" };
  const what = toInt(batch.units) === 1 ? game.typeName(batch.inputTypeID) : `${fmt(batch.units)} ${game.typeName(batch.inputTypeID)}`;
  if (batch.key === "reprocessor") {
    const back = storage.giveBack(batch.receipts || [], batch.characterID, session);
    if (!back.left.length) {
      rt.totals.returned += 1;
      const flag = toInt(((batch.receipts[0] || {}).taken || [])[0] && batch.receipts[0].taken[0].flag) || CARGO_FLAG;
      game.tell(session, `The ${what} being processed in the ${row.name} was returned to the ${storage.holdName(flag)} because ${why}.`);
      save();
      return;
    }
  }
  rt.totals.lost += 1;
  game.tell(session, `The ${what} being processed in the ${row.name} was lost because ${why}.`);
  save();
}

function whyGone(batch, session) {
  if (!session) return "you logged off";
  if (game.isDocked(session)) return "the ship docked";
  if (game.shipOfSession(session) !== toInt(batch.shipID)) return "you left the ship";
  return "the module stopped before the cycle ended";
}

function restoreOrphans() {
  const rt = shared();
  if (!rt.orphans.length) return;
  const orphans = rt.orphans;
  rt.orphans = [];
  for (const batch of orphans) {
    try {
      const back = storage.giveBack(batch.receipts || [], batch.characterID, game.sessionOf(batch.characterID));
      rt.totals.restored += 1;
      if (back.left.length) game.warn(`batch on ${batch.moduleID} cut off by a restart: ${JSON.stringify(back.left)} could not be returned to ship ${batch.shipID}`);
    } catch (error) {
      game.warn(`batch on ${batch.moduleID} cut off by a restart could not be given back: ${error && error.message}`);
    }
  }
  save();
}

// ---------------------------------------------------------------------------- the poll

function handleActive(moduleID, effectState, spot, row) {
  const rt = shared();
  const now = spot.scene.getCurrentSimTimeMs();
  // A refusal that came in the activation's own tick stops the module now.
  if (fieldStop.settlePendingStop(spot, moduleID, effectState, "fieldProcessing")) return;
  let batch = rt.batches.get(moduleID) || null;
  if (effectState.remainingCycles === 1 && effectState.pendingDeactivation !== true) {
    effectState.remainingCycles = null;
    effectState.repeat = AUTO_REPEAT;
  }
  if (batch && batch.token !== effectState.fieldProcessingToken) {
    // A new activation the poll did not see the gap of.
    if (now >= batch.endsAtMs - FINISH_GRACE_MS) finishBatch(batch, spot);
    else loseBatch(batch, spot.session, "the module was restarted");
    batch = null;
  }
  if (batch && now >= batch.endsAtMs) {
    finishBatch(batch, spot);
    batch = null;
  }
  if (batch || effectState.pendingDeactivation === true) return;
  // Wait for the runtime to move the effect to its next cycle before taking the next batch, so
  // one cycle never counts twice.
  const nextCycle = Number(effectState.nextCycleAtMs) || 0;
  if (nextCycle > 0 && nextCycle <= now + 250) return;
  startBatch(moduleID, spot, effectState, row);
}

function sessions() {
  try { return game.need("services/chat/sessionRegistry").getSessions() || []; } catch (_) { return []; }
}

function tick() {
  const rt = shared();
  if (rt.ticking) return;
  rt.ticking = true;
  try {
    restoreOrphans();
    const seen = new Set();
    for (const session of sessions()) {
      const shipID = game.shipOfSession(session);
      if (!shipID || game.isDocked(session)) continue;
      const spot = game.inSpace(session, shipID);
      const effects = spot && spot.entity.activeModuleEffects;
      if (!(effects instanceof Map) || effects.size === 0) continue;
      for (const [rawID, effectState] of effects) {
        const row = effectState && catalog.processingOf(effectState.typeID);
        if (!row) continue;
        const moduleID = toInt(rawID);
        seen.add(moduleID);
        game.keepThroughWarp(effectState);
        handleActive(moduleID, effectState, spot, row);
      }
    }
    for (const [moduleID, batch] of [...rt.batches]) {
      if (seen.has(moduleID)) continue;
      const session = game.sessionOf(batch.characterID);
      const spot = game.isDocked(session) ? null : game.inSpace(session, batch.shipID);
      const now = spot ? spot.scene.getCurrentSimTimeMs() : 0;
      // The reprocessor's cycle under way runs to its end while the ship is still in space.
      if (spot && batch.key === "reprocessor" && now < batch.endsAtMs - FINISH_GRACE_MS) continue;
      if (spot && now >= batch.endsAtMs - FINISH_GRACE_MS) finishBatch(batch, spot);
      else loseBatch(batch, session, whyGone(batch, session));
    }
    rt.lastError = "";
  } catch (error) {
    if (rt.lastError !== error.message) game.warn(`processing tick: ${error.stack || error.message}`);
    rt.lastError = error.message;
  } finally {
    rt.ticking = false;
  }
}

function status() {
  const rt = shared();
  return {
    centrifugeYield: centrifugeShare(),
    reprocessorEfficiency: reprocessorEfficiency(),
    reprocessorM3PerCycle: reprocessorM3(),
    batches: [...rt.batches.values()].map((batch) => ({ ...batch, input: game.typeName(batch.inputTypeID) })),
    orphans: rt.orphans.length,
    totals: { ...rt.totals },
    lastError: rt.lastError,
  };
}

module.exports = { setDir, save, tick, status, isotopeOf, isScrap, alloyMaterials, polymerMaterials, alloyYield, PLANS, _shared: shared };
