"use strict";

// Reverie's Wingmen, the server's half (doc/REVERIE_WINGMEN.md).
//
// A hired bot lives aboard the ship it was hired on. It is paused for the bot economy's
// director, so it does nothing of its own accord, and this file drives it.
//
// Launching: the player's own session launches the bot's assigned hull from the player's own
// Ship Maintenance Bay (ejectRuntime.launchShipFromMaintenanceContainer), so no fleet access to
// the bay is needed. The bot's pod is put beside it and boards it (space/transitions.boardSpaceShip),
// which hands the hull to the bot while it flies, as boarding any unowned ship does.
//
// Coming home: the bot ejects beside the mother ship, the hull goes back to the bay's owner with
// everything in it, and the player's session scoops it into the bay
// (ejectRuntime.scoopShipIntoActiveShipMaintenanceBay). The bot's pod is then taken out of space
// and the bot counts as aboard again.
//
// Everything the mod uses is in stock EveJS or the stock playerbots add-on. It was written
// against add-on 0.2.144 and checks for no version: a call the installed add-on lacks throws.

const crew = () => require("./crew");
const settings = () => require("./settings");
const pilotSkills = () => require("./skills");

const BAY_FLAG = 90;
const CAPSULE_GROUP_ID = 29;
const WEAPON_EFFECTS = ["targetAttack", "projectileFired", "useMissiles", "targetDisintegratorAttack", "ChainLightning"];
// Launchers that share useMissiles with weapons but fire probes, festival charges, bubbles, bombs
// or defenders.
const NOT_WEAPON_GROUPS = new Set([481, 501, 512, 589, 862, 1226]);

// What a wingman switches on by itself, by effect name (scratchpad survey of every module group).
const MODULE_ROLES = [
  // repairs, run while the layer is damaged
  { role: "shieldRepair", effects: ["shieldBoosting", "fueledShieldBoosting"] },
  { role: "armorRepair", effects: ["armorRepair", "fueledArmorRepair"] },
  { role: "hullRepair", effects: ["structureRepair"] },
  // hardeners and fire control, run while fighting
  { role: "combat", effects: [
    "modifyActiveShieldResonancePostPercent", "modifyActiveArmorResonancePostPercent", "adaptiveArmorHardener",
    "sensorBoosterActivePercentage", "gunneryMaxRangeFalloffTrackingSpeedBonus", "missileGuidanceComputerBonus4",
    "moduleBonusOmnidirectionalTrackingLink", "scanStrengthBonusPercentActivate",
  ] },
  // damage control while fighting; an assault damage control only when the hull is in danger
  { role: "assaultDamageControl", effects: ["moduleBonusAssaultDamageControl"] },
  { role: "damageControl", effects: ["damageControl"] },
  // capacitor boosters, when the capacitor runs low
  { role: "capBooster", effects: ["powerBooster"] },
  // command bursts, while the pilot is out with the fleet
  { role: "burst", effects: [
    "moduleBonusWarfareLinkArmor", "moduleBonusWarfareLinkInfo", "moduleBonusWarfareLinkShield",
    "moduleBonusWarfareLinkSkirmish", "moduleBonusWarfareLinkMining",
  ] },
  // smartbombs, only when nothing but the enemy is inside their blast
  { role: "smartbomb", effects: ["empWave"] },
  // cloaks, only on an order to the pilot at the helm of the mother ship
  { role: "cloak", effects: ["cloaking", "cloakingPrototype", "cloakingWarpSafe"] },
  // compressors, run while mining so the pilot compresses before it unloads
  { role: "compressor", effects: ["industrialItemCompression"] },
  // propulsion, run while the pilot has a long way to go
  { role: "prop", effects: ["moduleBonusAfterburner", "moduleBonusMicrowarpdrive"] },
  // tackle and electronic warfare, on the target while fighting
  { role: "tackle", effects: [
    "warpScrambleBlockMWDWithNPCEffect", "warpDisrupt", "remoteWebifierFalloff", "energyNeutralizerFalloff",
    "energyNosferatuFalloff", "remoteTargetPaintFalloff", "shipModuleTrackingDisruptor", "shipModuleGuidanceDisruptor",
    "remoteSensorDampFalloff", "remoteECMFalloff",
  ] },
  // remote repair, on the mother ship or another wingman while either is damaged
  { role: "remoteShield", effects: ["shipModuleRemoteShieldBooster", "shipModuleAncillaryRemoteShieldBooster"] },
  { role: "remoteArmor", effects: ["shipModuleRemoteArmorRepairer", "shipModuleAncillaryRemoteArmorRepairer", "ShipModuleRemoteArmorMutadaptiveRepairer"] },
  { role: "remoteHull", effects: ["shipModuleRemoteHullRepairer"] },
  // work
  { role: "mining", effects: ["miningLaser"] },
  { role: "gas", effects: ["miningClouds"] },
  { role: "salvager", effects: ["salvaging"] },
  { role: "tractor", effects: ["tractorBeamCan"] },
];
const HULL_CUTTER_GROUP = 990050;
// CCP's loot range for containers and wrecks.
const LOOT_RANGE_METERS = 2500;

let host = { require: (target) => { throw new Error(`not bound: ${target}`); }, log: () => {} };
function bind(binding) {
  host = binding;
  pilotSkills().bind(binding);
}
const need = (target) => host.require(target);

// Other Reverie mods the crew work with when they are installed, looked up where they are used so
// they come and go live (Reverie Core's service registry). Null when the mod is not there.
//   salvage   Reverie's Salvage and Reclamation: hull cutters, panels, the cutters' wreck rules
//   holds     Reverie's Holds and Bays: the bays a module or hull gives, and where items go
function partner(name, version) {
  try {
    const services = globalThis[Symbol.for("reverie.services")];
    return services ? services.use(name, version) : null;
  } catch (_) {
    return null;
  }
}
const salvageMod = () => partner("salvage", "1");
const holdsMod = () => partner("holds", "1.1");
//   field-modules  Reverie's Field Assemblers and Deployables: assemblers, the centrifuge and the
//                  reprocessor, which take no charges and hold a loaded blueprint in their own flag
const fieldModulesMod = () => partner("field-modules", "1.1");
const FIELD_LOADED_FLAG = 152;
const DATA_STORAGE_FLAG = 199;
const SALVAGE_HOLD_FLAG = 137;

class Refusal extends Error {}
const refuse = (text) => { throw new Refusal(text); };

const toInt = (value, fallback = 0) => {
  const n = Math.trunc(Number(value));
  return Number.isFinite(n) ? n : fallback;
};

// ---------------------------------------------------------------------------
// Game lookups

function addonPresent() {
  try {
    need("services/playerbots/playerBotRuntime");
    need("services/playerbots/playerBotSpaceRuntime");
    return true;
  } catch (_) {
    return false;
  }
}

const bots = () => need("services/playerbots/playerBotRuntime");
const botSpace = () => need("services/playerbots/playerBotSpaceRuntime");
const space = () => need("space/runtime");
const transitions = () => need("space/transitions");
const items = () => need("services/inventory/itemStore");
const eject = () => need("services/ship/ejectRuntime");
const characters = () => need("services/character/characterState");

function typeOf(typeID) {
  try {
    return need("services/inventory/itemTypeRegistry").resolveItemByTypeID(toInt(typeID)) || null;
  } catch (_) {
    return null;
  }
}

function typeName(typeID) {
  const type = typeOf(typeID);
  return (type && type.name) || `Type ${typeID}`;
}

function isCapsuleType(typeID) {
  const type = typeOf(typeID);
  return Boolean(type && toInt(type.groupID) === CAPSULE_GROUP_ID);
}

function sessionFor(characterID) {
  try {
    return need("services/chat/sessionRegistry").findSessionByCharacterID(toInt(characterID)) || null;
  } catch (_) {
    return null;
  }
}

function characterIDOf(session) {
  return toInt(session && (session.characterID || session.charid || session.charID));
}

function dockedAt(session) {
  return toInt(session && (session.stationid || session.stationID || session.structureid || session.structureID));
}

function activeShipID(session) {
  // A docked session keeps the _space of its last flight, so in a station that ship is stale.
  if (session && !dockedAt(session) && session._space && session._space.shipID) return toInt(session._space.shipID);
  const live = toInt(session && (session.shipid || session.shipID));
  if (live) return live;
  const ship = characters().getActiveShipRecord(characterIDOf(session));
  return toInt(ship && ship.itemID);
}

function hasMaintenanceBay(item) {
  try {
    return Boolean(item && eject().isShipMaintenanceBaySource(item));
  } catch (_) {
    return false;
  }
}

function bayShips(motherID) {
  return (items().listContainerItems(null, motherID, BAY_FLAG) || [])
    .filter((item) => item && toInt(item.categoryID) === 6);
}

function botRecord(botID) {
  try {
    return bots().getBotByCharacterID(toInt(botID)) || null;
  } catch (_) {
    return null;
  }
}

function botName(botID) {
  const bot = botRecord(botID);
  if (bot && bot.characterName) return bot.characterName;
  const character = characters().getCharacterRecord(toInt(botID));
  return (character && (character.characterName || character.name)) || `Pilot ${botID}`;
}

// The bot's ship entity in space, or null while it is docked or taken out of space.
function botInSpace(botID) {
  const bot = botRecord(botID);
  if (!bot) return null;
  const session = botSpace().getActorSession(bot);
  if (!session || !session._space) return { bot, session, scene: null, entity: null };
  const scene = space().getSceneForSession(session);
  const entity = scene ? scene.getShipEntityForSession(session) : null;
  return { bot, session, scene, entity };
}

// Where a ship launched from a maintenance bay inside a dungeon site appears: beside the source
// ship, carrying only its position. The stock launch copies the source's site scope onto the
// hull, and the scene refuses a player-owned hull with that scope as malformed
// (MALFORMED_ENTITY_SCOPE), so the bay's own "Launch" failed in every anomaly. Returns null outside
// a site, and in an Abyssal run, where the stock launch and its swap guard stay in charge.
// launch() below builds the same anchor from the mother it tracks; the patch on
// ShipService.Handle_LaunchFromContainer in index.js uses this one.
const SITE_SCOPE_FIELDS = ["dungeonSiteID", "dungeonSiteInstanceID", "dungeonCurrentInstanceID"];
const ABYSSAL_SCOPE_FIELDS = ["abyssalRunID", "evejsAbyssalInstanceID", "evejsAbyssalPocketInstanceID"];
function siteLaunchAnchor(session, sourceID) {
  try {
    const scene = session && session._space ? space().getSceneForSession(session) : null;
    const from = scene ? scene.getEntityByID(toInt(sourceID)) : null;
    if (!from || !from.position) return null;
    const own = scene.getShipEntityForSession(session);
    const set = (entity, field) => entity && entity[field] !== undefined && entity[field] !== null && entity[field] !== "" && entity[field] !== 0;
    if ([from, own].some((entity) => ABYSSAL_SCOPE_FIELDS.some((field) => set(entity, field)))) return null;
    if (!SITE_SCOPE_FIELDS.some((field) => set(from, field))) return null;
    return { systemID: from.systemID, position: from.position, direction: from.direction, radius: from.radius };
  } catch (_) {
    return null;
  }
}

function distance(left, right) {
  if (!left || !right || !left.position || !right.position) return Number.POSITIVE_INFINITY;
  const dx = Number(left.position.x) - Number(right.position.x);
  const dy = Number(left.position.y) - Number(right.position.y);
  const dz = Number(left.position.z) - Number(right.position.z);
  return Math.max(0, Math.hypot(dx, dy, dz) - (Number(left.radius) || 0) - (Number(right.radius) || 0));
}

// How far a warp to the target would carry the ship: from its centre to where the warp lands,
// which for a planet or moon is a long way short of it (the server's own landing distance).
function warpLength(ship, target) {
  if (!ship || !target || !ship.position || !target.position) return 0;
  const centre = Math.hypot(Number(ship.position.x) - Number(target.position.x),
    Number(ship.position.y) - Number(target.position.y), Number(ship.position.z) - Number(target.position.z));
  let stop = (Number(target.radius) || 0) + 2 * (Number(ship.radius) || 0);
  try {
    const landing = need("space/runtime/destinyMovementEngine").getWarpStopDistanceForTarget;
    if (typeof landing === "function") stop = Number(landing(ship, target, 0)) || stop;
  } catch (_) {
    // the surface distance stands in
  }
  return centre - stop;
}

// The mother ship in space, when the player flies it or a crew member holds its helm. session is
// whoever flies it; with nobody flying it, session is the player's and entity is null.
function motherInSpace(contract) {
  const session = sessionFor(contract.employerID);
  const motherID = toInt(contract.motherID);
  if (session && session._space && !dockedAt(session) && toInt(session._space.shipID) === motherID) {
    const scene = space().getSceneForSession(session);
    const entity = scene ? scene.getEntityByID(motherID) : null;
    return { session, scene, entity };
  }
  const helm = helmFor(motherID);
  if (helm && toInt(helm.botID) !== toInt(contract.botID)) {
    const at = botInSpace(helm.botID);
    if (at && at.entity && toInt(at.entity.itemID) === motherID) return { session: at.session, scene: at.scene, entity: at.entity, helm: true };
  }
  return { session, scene: null, entity: null };
}

// The crew member at the helm of this mother ship, if one is.
function helmFor(motherID) {
  const id = toInt(motherID);
  return id ? crew().list().find((c) => c.state === "helm" && toInt(c.motherID) === id) || null : null;
}

// The player's own ship in the given scene, whichever ship that is.
function playerShipIn(contract, scene) {
  const session = sessionFor(contract.employerID);
  if (!scene || !session || !session._space || dockedAt(session)) return null;
  return scene.getEntityByID(activeShipID(session)) || null;
}

// ---------------------------------------------------------------------------
// What the client shows

function statusOf(contract) {
  if (contract.state === "helm") {
    if (contract.docking) return "Docking";
    if (contract.helmOrder === "back") return "Handing back";
    if (contract.helmOrder === "come") return "Coming to you";
    if (contract.helmOrder === "align") return "Aligning";
    if (contract.helmOrder === "warp") return "Warping";
    if (contract.helmCloak) return contract.helmCloaked ? "Cloaked" : "Cloaking";
    return "At the helm";
  }
  if (contract.state === "aboard") return contract.hullID ? "Aboard" : "Aboard, no ship";
  if (contract.state === "docked") return "Docked";
  if (contract.state === "lost") return contract.docking ? "Docking" : "In a pod";
  if (contract.docking) return "Docking";
  if (contract.travelling) return "Travelling";
  if (contract.waiting) return "Waiting";
  if (contract.unloading) return "Unloading";
  if (contract.order === "engage") return "Engaging";
  if (contract.order === "guard") return contract.targetID ? "Engaging" : "Guarding";
  if (contract.order === "mine") return "Mining";
  if (contract.order === "salvage") return "Salvaging";
  if (contract.order === "loot") return "Looting";
  if (contract.order === "return") return "Returning";
  return contract.stayingBehind ? "Staying behind" : "Following";
}

function describeContract(contract) {
  const hull = contract.hullID ? items().findItemById(contract.hullID) : null;
  const flying = contract.flyingHullID ? items().findItemById(contract.flyingHullID) : null;
  // A pilot in its pod shows the pod; one aboard or docked with no ship shows an empty card.
  const pod = !flying && contract.state === "lost" && toInt(contract.ballID) ? items().findItemById(toInt(contract.ballID)) : null;
  const shown = contract.state === "lost" ? pod : (flying || hull);
  const motherItem = items().findItemById(toInt(contract.motherID));
  return {
    botID: toInt(contract.botID),
    name: botName(contract.botID),
    state: contract.state,
    order: contract.order || "",
    status: statusOf(contract),
    motherID: toInt(contract.motherID),
    motherName: motherItem ? typeName(motherItem.typeID) : "",
    motherStationID: motherStationOf(contract),
    helm: contract.state === "helm",
    helmOrder: contract.state === "helm" ? String(contract.helmOrder || "hold") : "",
    helmCloak: contract.state === "helm" && Boolean(contract.helmCloak),
    // Crew aboard a mother another crew member flies can launch from it while the player is away.
    motherFlown: contract.state === "aboard" && Boolean(helmFor(contract.motherID)),
    hullID: toInt(contract.hullID),
    flyingHullID: toInt(contract.flyingHullID),
    ballID: contract.state === "aboard" ? 0 : toInt(contract.ballID || contract.flyingHullID),
    typeID: toInt(shown && shown.typeID),
    typeName: shown ? typeName(shown.typeID) : "",
    targetID: toInt(contract.targetID),
    workTargetID: toInt(contract.workTargetID),
    stationID: contract.state === "docked" ? toInt(contract.stationID) : 0,
    fee: Number(contract.fee) || 0,
    cargo: cargoOf(contract),
  };
}

// How full the hold a pilot's work fills is, while it is in space: the fullest mining, gas, ice
// or asteroid hold when the ship has one, otherwise the cargo hold. The card draws it as a meter.
// Null aboard, docked, in a pod, or when the ship has no hold at all.
function cargoOf(contract) {
  if (contract.state === "aboard" || contract.state === "docked") return null;
  try {
    const here = botInSpace(contract.botID);
    if (!here || !here.entity) return null;
    const snapshot = need("services/mining/miningRuntime")._testing.getPlayerShipStorageSnapshot(here.entity);
    if (!snapshot || !snapshot.resourceState) return null;
    const holds = need("services/mining/miningInventory");
    const used = (flag) => Number(snapshot.usedByFlag && snapshot.usedByFlag.get(flag)) || 0;
    let best = null;
    for (const definition of holds.MINING_HOLD_DEFINITIONS || []) {
      const capacity = Number(holds.getShipHoldCapacityByFlag(snapshot.resourceState, definition.flagID)) || 0;
      if (capacity <= 0) continue;
      const hold = { name: definition.label, used: used(definition.flagID), capacity };
      if (!best || hold.used / hold.capacity > best.used / best.capacity) best = hold;
    }
    // A salvager's Salvage Hold, from Holds and Bays, is the hold its salvage fills.
    const bays = holdsMod();
    if (!best && bays && contract.order === "salvage") {
      try {
        const hull = items().findItemById(toInt(here.entity.itemID));
        const capacity = Number(bays.capacity(hull, SALVAGE_HOLD_FLAG, { characterID: toInt(hull && hull.ownerID) })) || 0;
        if (capacity > 0) best = { name: "Salvage Hold", used: Number(bays.used(hull, SALVAGE_HOLD_FLAG)) || 0, capacity };
      } catch (_) {
        // no Salvage Hold to show
      }
    }
    if (!best) {
      const capacity = Number(snapshot.resourceState.cargoCapacity) || 0;
      if (capacity <= 0) return null;
      best = { name: "Cargo Hold", used: used(CARGO_FLAG), capacity };
    }
    return { name: best.name, used: Math.round(best.used * 10) / 10, capacity: Math.round(best.capacity * 10) / 10 };
  } catch (_) {
    return null;
  }
}

function state(session) {
  const characterID = characterIDOf(session);
  if (!characterID) refuse("Select a character first.");
  const motherID = activeShipID(session);
  const mother = motherID ? items().findItemById(motherID) : null;
  const hasBay = hasMaintenanceBay(mother);
  const mine = crew().forEmployer(characterID);
  const assigned = new Map(mine.filter((c) => c.hullID).map((c) => [toInt(c.hullID), toInt(c.botID)]));
  return {
    addon: addonPresent(),
    characterID,
    fee: settings().number("signingFee", 500000),
    maxCrew: Math.max(0, toInt(settings().number("maxCrewPerShip", 0))),
    docked: dockedAt(session) > 0,
    mother: mother ? { itemID: motherID, typeID: toInt(mother.typeID), name: typeName(mother.typeID), hasBay } : null,
    crew: mine.map(describeContract),
    bay: hasBay ? bayShips(motherID).map((ship) => ({
      itemID: toInt(ship.itemID),
      typeID: toInt(ship.typeID),
      name: String(ship.customInfo || ship.itemName || "") || typeName(ship.typeID),
      typeName: typeName(ship.typeID),
      assignedTo: assigned.get(toInt(ship.itemID)) || 0,
    })) : [],
  };
}

// Bots docked in the player's station who are free to sign on.
function hireable(session) {
  const stationID = dockedAt(session);
  if (!stationID) return { pilots: [], reason: "Pilots can only be hired while you are docked with them." };
  if (!addonPresent()) return { pilots: [], reason: "No bot pilots fly on this server." };
  const busy = busyBotIDs();
  const pilots = [];
  for (const bot of bots().listBots() || []) {
    const botID = toInt(bot && bot.characterID);
    if (!botID || crew().get(botID) || busy.has(botID)) continue;
    if (bot.status === "paused" || bot.autonomyPaused === true) continue;
    const character = characters().getCharacterRecord(botID) || {};
    if (toInt(character.stationID || character.structureID) !== stationID) continue;
    pilots.push({ botID, name: bot.characterName || botName(botID), corporationID: toInt(character.corporationID) });
    if (pilots.length >= 40) break;
  }
  pilots.sort((a, b) => a.name.localeCompare(b.name));
  return { pilots, fee: settings().number("signingFee", 500000) };
}

function busyBotIDs() {
  try {
    const records = need("services/playerbots/playerBotOperationRecords");
    const operations = records.listReadOnlyActiveOperations(need("services/playerbots/playerBotOperationRuntime")) || [];
    return new Set(operations.filter((op) => op && op.kind !== "reverie-wingman").map((op) => toInt(op.characterID)));
  } catch (_) {
    return new Set();
  }
}

// ---------------------------------------------------------------------------
// Calls

// Bots whose signing fee is in flight, so a second click cannot hire the same pilot twice.
const signing = new Set();

async function hire(session, botID) {
  const id = toInt(botID);
  if (signing.has(id)) refuse("That pilot is already signing on.");
  signing.add(id);
  try {
    return await hireNow(session, id);
  } finally {
    signing.delete(id);
  }
}

async function hireNow(session, id) {
  const characterID = characterIDOf(session);
  if (!addonPresent()) refuse("No bot pilots fly on this server.");
  const stationID = dockedAt(session);
  if (!stationID) refuse("You can only hire a pilot while you are docked in the same station.");
  const bot = botRecord(id);
  if (!bot) refuse("That pilot is not available for hire.");
  if (crew().get(id)) refuse(`${bot.characterName} already serves aboard a ship.`);
  const character = characters().getCharacterRecord(id) || {};
  if (toInt(character.stationID || character.structureID) !== stationID) refuse(`${bot.characterName} is not docked in this station.`);
  if (busyBotIDs().has(id)) refuse(`${bot.characterName} is in the middle of a job and cannot sign on now.`);
  const motherID = activeShipID(session);
  const mother = motherID ? items().findItemById(motherID) : null;
  if (!hasMaintenanceBay(mother)) refuse("Your active ship needs a Ship Maintenance Bay before a pilot can live aboard it.");
  // 0 means no limit: the ships in the bay decide how many can fly.
  const max = Math.max(0, toInt(settings().number("maxCrewPerShip", 0)));
  if (max > 0 && crew().aboard(motherID).length >= max) refuse(`Your ${typeName(mother.typeID)} already carries ${max} crew, which is as many as this server lets one ship carry.`);

  const fee = Math.max(0, Math.round(settings().number("signingFee", 500000)));
  if (fee > 0) {
    const wallet = need("services/account/walletState");
    const balance = Number((wallet.getCharacterWallet(characterID) || {}).balance) || 0;
    if (balance < fee) refuse(`${bot.characterName} asks a signing fee of ${fee.toLocaleString("en-US")} ISK, which is more than you have in your wallet.`);
    // The synchronous wallet calls are switched off when the wallet runs as its own process.
    const paid = await wallet.transferCharacterBalanceAsync(characterID, id, fee, { description: `Signing fee paid to ${bot.characterName}` });
    if (!paid || paid.success === false) refuse("The signing fee could not be paid.");
  }

  const paused = need("services/playerbots/playerBotTaskRuntime").pauseBot(bot);
  if (paused && paused.success === false) host.log(`could not pause ${bot.characterName}: ${paused.message}`);
  // The pilot leaves its own ship in its hangar and comes aboard in its pod.
  leaveShipDocked(bot);
  try {
    // The add-on finds the bot by name, exact match first.
    const fleet = bots().addBotToPlayerFleet(session, bot.characterName);
    if (fleet && fleet.success === false) host.log(`fleet invite for ${bot.characterName}: ${fleet.message}`);
  } catch (error) {
    host.log(`fleet invite for ${bot.characterName} failed: ${error && error.message}`);
  }
  crew().put({
    botID: id,
    employerID: characterID,
    motherID,
    hullID: 0,
    fee,
    hiredAt: Date.now(),
    state: "aboard",
    order: "",
    targetID: 0,
    flyingHullID: 0,
  });
  ensureSkills(crew().get(id));
  return { message: `${bot.characterName} has signed on and lives aboard your ${typeName(mother.typeID)}.` };
}

// Every wingman flies with its skills at the pilotSkillLevel setting (lib/skills.js). A changed
// setting puts the bot's own skills back first, then grants the new level.
function ensureSkills(contract) {
  if (!contract) return;
  const level = Math.max(0, Math.min(5, toInt(settings().number("pilotSkillLevel", 5))));
  const had = contract.skillLevel === undefined ? -1 : toInt(contract.skillLevel);
  if (had === level) return;
  if (had > 0) pilotSkills().restore(contract.botID);
  if (level > 0) pilotSkills().grant(contract.botID, level);
  crew().update(contract.botID, { skillLevel: level });
}

function leaveShipDocked(bot) {
  const ship = characters().getActiveShipRecord(bot.characterID);
  if (!ship || isCapsuleType(ship.typeID)) return;
  const session = botSpace().getActorSession(bot);
  if (!dockedAt(session)) return;
  const ShipService = need("services/ship/shipService");
  new ShipService().Handle_LeaveShip([toInt(ship.itemID)], session, {});
}

function ownContract(session, botID) {
  const contract = crew().get(botID);
  if (!contract || toInt(contract.employerID) !== characterIDOf(session)) refuse("That pilot does not serve on your crew.");
  return contract;
}

function dismiss(session, botID) {
  const contract = ownContract(session, botID);
  if (contract.state === "helm") refuse(`${botName(botID)} is at the helm of your ${typeName(contract.flyingTypeID)}, so take the helm back before you let them go.`);
  if (contract.state !== "aboard" && contract.state !== "docked") refuse(`${botName(botID)} has to be aboard before you can let them go.`);
  const stationID = dockedAt(session);
  if (!stationID) refuse("You can let a pilot go only while you are docked, so they have somewhere to stay.");
  const bot = botRecord(botID);
  if (bot) {
    const botSession = botSpace().getActorSession(bot);
    if (dockedAt(botSession) !== stationID) {
      const moved = transitions().jumpSessionToStation(botSession, stationID);
      if (moved && moved.success === false) host.log(`could not move ${bot.characterName} to station ${stationID}: ${moved.errorMsg}`);
    }
    try {
      need("services/fleets/fleetRuntime").leaveFleet(botSession);
    } catch (_) {
      // leaving the fleet is a nicety
    }
    need("services/playerbots/playerBotTaskRuntime").resumeBot(bot);
  }
  pilotSkills().restore(botID);
  crew().remove(botID);
  return { message: `${botName(botID)} has left your crew.` };
}

function assign(session, botID, hullID) {
  const contract = ownContract(session, botID);
  if (contract.state !== "aboard") refuse(`${botName(botID)} can change ships only while aboard.`);
  const id = toInt(hullID);
  if (id) {
    const ship = items().findItemById(id);
    if (!ship || toInt(ship.locationID) !== toInt(contract.motherID) || toInt(ship.flagID) !== BAY_FLAG) {
      refuse("That ship is not in the maintenance bay of the ship this pilot lives on.");
    }
    const other = crew().forEmployer(contract.employerID).find((c) => toInt(c.hullID) === id && toInt(c.botID) !== toInt(botID));
    if (other) crew().update(other.botID, { hullID: 0 });
  }
  crew().update(botID, { hullID: id });
  return { message: id ? `${botName(botID)} will fly the ${typeName(items().findItemById(id).typeID)}.` : `${botName(botID)} has no ship assigned.` };
}

function launch(session, botID) {
  const contract = ownContract(session, botID);
  const name = botName(botID);
  if (contract.state !== "aboard") refuse(`${name} is already in space.`);
  if (!contract.hullID) refuse(`${name} has no ship assigned to fly.`);
  // The bay is worked by whoever flies the mother: the player, or the crew member at its helm.
  const mother = motherInSpace(contract);
  if (!mother.entity) {
    if (!session._space || dockedAt(session)) refuse("You have to be in space to launch your crew.");
    refuse(`${name} lives aboard another of your ships.`);
  }
  const launcher = mother.session;
  const hull = items().findItemById(contract.hullID);
  const inBay = Boolean(hull && toInt(hull.locationID) === toInt(contract.motherID) && toInt(hull.flagID) === BAY_FLAG);
  // A ship the bay would not take back floats beside the mother; the pilot boards it there.
  const floating = inBay ? null : floatingHullNear(launcher, contract);
  if (!inBay && !floating) {
    crew().update(botID, { hullID: 0 });
    refuse(`The ship assigned to ${name} is no longer in your maintenance bay.`);
  }
  const bot = botRecord(botID);
  if (!bot) refuse(`${name} is not a pilot this server knows.`);

  let entity = floating;
  let systemID = toInt(launcher._space.systemID);
  if (inBay) {
    // Launch beside a copy of the mother that carries only where it is. Inside a dungeon site
    // the stock launch gives the hull the site's child scope (dungeonSiteID/InstanceID), and a
    // player-owned hull with that scope but no dungeonCurrentInstanceID is refused as malformed
    // (entityScopeTags.clearPlayerShipGenericDungeonScope), so a ship could never leave the bay
    // in an anomaly. The pilot's own ego scope is set as it flies, as for any player ship.
    const anchorFrom = mother.entity;
    const anchor = anchorFrom ? {
      systemID: anchorFrom.systemID,
      position: anchorFrom.position,
      direction: anchorFrom.direction,
      radius: anchorFrom.radius,
    } : undefined;
    const launched = eject().launchShipFromMaintenanceContainer(launcher, toInt(contract.motherID), toInt(contract.hullID), anchor ? { launchAnchorEntity: anchor } : {});
    if (!launched || launched.success !== true) refuse(`The ${typeName(hull.typeID)} could not be launched (${launched && launched.errorMsg || "no reason given"}).`);
    entity = launched.data && launched.data.entity;
    systemID = toInt(launched.data && launched.data.systemID);
    refuelFromMother(contract, toInt(contract.hullID), toInt(contract.motherID));
    armFromMother(contract, toInt(contract.hullID), toInt(contract.motherID));
  }

  let botSession = null;
  try {
    botSession = podBeside(bot, systemID, entity);
    const boarded = transitions().boardSpaceShip(botSession, toInt(contract.hullID));
    if (!boarded || boarded.success !== true) throw new Error(boarded && boarded.errorMsg || "BOARD_FAILED");
  } catch (error) {
    host.log(`launching ${name} failed: ${error && error.stack || error}`);
    takeBackAfterFailedLaunch(launcher, contract, botSession, inBay);
    refuse(inBay
      ? `${name} could not board the ${typeName(hull.typeID)} (${error && error.message || error}), so it went back into your bay.`
      : `${name} could not board the ${typeName(hull.typeID)} (${error && error.message || error}).`);
  }
  ensureInFleet(session, bot);
  crew().update(botID, {
    state: "flying", order: "follow", targetID: 0, workTargetID: 0, unloading: false, waiting: false,
    docking: false, travelling: false, routeFailed: false,
    flyingHullID: toInt(contract.hullID), flyingTypeID: toInt(hull.typeID), ballID: toInt(contract.hullID),
    // What the ship carried when it left, so unloading at the mother takes only what was gathered.
    launchStock: holdItemIDs(toInt(contract.hullID)),
  });
  return { message: `${name} has launched in the ${typeName(hull.typeID)}.` };
}

// A ship keeps the fuel in its fuel bay when it goes into the maintenance bay (Reverie's Ship Fuel,
// or Scarlet's own rule). At launch the bay is topped up with isotopes from the mother's fleet
// hangar or cargo: the hull's own race's isotope first, then any other, up to the room in the
// hull's fuel bay. Only isotopes are taken, so a pilot never burns the player's better fuels, and
// nothing is made, so a mother with no isotopes launches the ship with what it already has.
const FUEL_BAY_FLAG = 133;
const ISOTOPE_VOLUME = 0.03;
const ISOTOPE_BY_RACE_ID = { 4: 16274, 1: 17888, 8: 17887, 2: 17889 };
const shipFuelMod = () => partner("ship-fuel", "1");
// Reverie's Ship Fuel first, then Scarlet's own fuel bay module. Null when neither is there.
function shipFuelBurns() {
  if (shipFuelMod()) return true;
  try {
    need("services/shipSystems/shipFuelBay");
    return true;
  } catch (_) {
    return false;
  }
}
function refuelFromMother(contract, hullID, motherID) {
  // Ship fuel is its own feature. A server without it has nothing to refuel.
  if (!shipFuelBurns()) return 0;
  try {
    const fitting = need("services/fitting/liveFittingState");
    const registry = need("services/inventory/itemTypeRegistry");
    const hull = items().findItemById(hullID);
    if (!hull) return 0;
    // With Holds and Bays the bay is as big as the fitted ship makes it (fuel bay extensions, an
    // Ice Centrifuge's bay); without it, the hull's own size.
    let capacity = 0;
    const holds = holdsMod();
    if (holds) {
      try { capacity = Number(holds.capacity(hull, FUEL_BAY_FLAG)) || 0; } catch (_) { capacity = 0; }
    }
    if (capacity <= 0) capacity = Number(fitting.getTypeAttributeValue(toInt(hull.typeID), "specialFuelBayCapacity")) || 0;
    if (capacity <= 0) return 0;
    const units = (item) => toInt(item.stacksize ?? item.quantity);
    // Room by volume, since the bay may hold fuels of other sizes.
    const usedM3 = (items().listContainerItems(null, hullID, FUEL_BAY_FLAG) || []).reduce((sum, item) => sum + stackVolume(item), 0);
    let room = Math.floor((capacity - usedM3) / ISOTOPE_VOLUME + 1e-6);
    if (room <= 0) return 0;
    const isotopes = Object.values(ISOTOPE_BY_RACE_ID);
    const own = ISOTOPE_BY_RACE_ID[toInt((registry.resolveItemByTypeID(toInt(hull.typeID)) || {}).raceID)];
    const wanted = own ? [own, ...isotopes.filter((id) => id !== own)] : isotopes;
    let moved = 0;
    for (const typeID of wanted) {
      // Not the mother's own fuel bay: that fuel keeps the mother running.
      for (const flag of [155, 5]) {
        for (const stack of items().listContainerItems(null, motherID, flag) || []) {
          if (room <= 0) return moved;
          if (toInt(stack.typeID) !== typeID) continue;
          const take = Math.min(room, units(stack));
          if (take <= 0) continue;
          const result = items().transferItemToOwnerLocation(toInt(stack.itemID), toInt(hull.ownerID) || toInt(contract.employerID), hullID, FUEL_BAY_FLAG, take);
          if (!result || result.success === false) {
            note(toInt(contract.botID), `could not refuel from stack ${stack.itemID}: ${result && result.errorMsg}`);
            continue;
          }
          tellPlayer(contract.employerID, result);
          room -= take;
          moved += take;
        }
      }
      if (moved > 0) break;
    }
    return moved;
  } catch (error) {
    note(toInt(contract.botID), `refuel failed: ${error && error.message || error}`);
    return 0;
  }
}

// Puts the bot's pod in space next to the launched hull, from wherever the bot is.
function podBeside(bot, systemID, hullEntity) {
  const session = botSpace().getActorSession(bot);
  const ship = characters().getActiveShipRecord(bot.characterID);
  if (dockedAt(session) && ship && !isCapsuleType(ship.typeID)) leaveShipDocked(bot);
  const inSystem = session._space && toInt(session._space.systemID) === systemID;
  if (!inSystem) {
    const character = characters().getCharacterRecord(bot.characterID) || {};
    if (!dockedAt(session) && toInt(character.solarSystemID) === systemID) {
      // getActorSpace is the exported name of the add-on's ensureActorInSpace.
      botSpace().getActorSpace(bot);
    } else {
      const jumped = transitions().jumpSessionToSolarSystem(session, systemID, { countsTowardJumpGoal: false });
      if (!jumped || jumped.success !== true) throw new Error(jumped && jumped.errorMsg || "JUMP_FAILED");
    }
  }
  const at = hullEntity && hullEntity.position ? hullEntity.position : null;
  if (at) {
    const offset = settings().number("launchOffsetMeters", 120) + (Number(hullEntity.radius) || 0);
    const point = { x: Number(at.x) + offset, y: Number(at.y), z: Number(at.z) };
    const moved = space().teleportSessionShipToPoint(session, point, { refreshOwnerSession: true });
    if (moved && moved.success === false) throw new Error(moved.errorMsg || "TELEPORT_FAILED");
  }
  return session;
}

// The pilot's assigned hull floating unpiloted in the player's own scene, owned by the player and
// within the boarding range of the stock boarding call.
const BOARD_RANGE_METERS = 6000;
function floatingHullNear(session, contract) {
  const scene = space().getSceneForSession(session);
  const hullEntity = scene ? scene.getEntityByID(toInt(contract.hullID)) : null;
  const motherEntity = scene ? scene.getEntityByID(toInt(contract.motherID)) : null;
  if (!hullEntity || !motherEntity || hullEntity.session) return null;
  const hull = items().findItemById(toInt(contract.hullID));
  if (!hull || (toInt(hull.ownerID) !== toInt(contract.employerID) && toInt(hull.ownerID) !== motherOwnerID(contract))) return null;
  return distance(hullEntity, motherEntity) <= BOARD_RANGE_METERS ? hullEntity : null;
}

function takeBackAfterFailedLaunch(playerSession, contract, botSession, fromBay = true) {
  if (fromBay) {
    try {
      const scooped = eject().scoopShipIntoActiveShipMaintenanceBay(playerSession, toInt(contract.hullID));
      if (!scooped || scooped.success !== true) host.log(`could not put hull ${contract.hullID} back: ${scooped && scooped.errorMsg}`);
    } catch (error) {
      host.log(`could not put hull ${contract.hullID} back: ${error && error.message}`);
    }
  }
  if (botSession && botSession._space) {
    try { space().detachSession(botSession, { broadcast: true, lifecycleReason: "reverie-wingman-aboard" }); } catch (_) { /* already out */ }
  }
}

function ensureInFleet(playerSession, bot) {
  try {
    const fleets = need("services/fleets/fleetRuntime");
    const mine = fleets.getFleetForCharacter(characterIDOf(playerSession));
    const theirs = fleets.getFleetForCharacter(bot.characterID);
    if (mine && theirs && (mine.fleetID === theirs.fleetID)) return;
    if (!theirs) bots().addBotToPlayerFleet(playerSession, bot.characterName);
  } catch (error) {
    host.log(`fleet check for ${bot.characterName}: ${error && error.message}`);
  }
}

function order(session, botID, kind, targetID) {
  const contract = ownContract(session, botID);
  const name = botName(botID);
  const what = String(kind || "").toLowerCase();
  if (what === "launch") return launch(session, botID);
  if (what === "move") return moveAboard(session, botID);
  if (what.startsWith("helm")) return helmOrder(session, botID, what.slice(4), targetID);
  if (contract.state === "helm") refuse(`${name} is at the helm of your ${typeName(contract.flyingTypeID)} and takes only helm orders.`);
  if (contract.state === "aboard") refuse(`${name} is aboard. Launch them first.`);
  if (contract.state === "docked") refuse(`${name} is waiting in a station and rejoins you when you come to that station or its system.`);
  const fresh = { targetID: 0, workTargetID: 0, unloading: false };
  if (what === "follow") {
    crew().update(botID, { order: "follow", ...fresh });
    ceaseFire(botID, true);
    return { message: `${name} is following you.` };
  }
  if (what === "return") {
    crew().update(botID, { order: "return", ...fresh });
    ceaseFire(botID, true);
    return { message: `${name} is coming home.` };
  }
  if (what === "guard" || what === "mine" || what === "salvage" || what === "loot") {
    if (contract.state === "lost") refuse(`${name} is in a pod and cannot do that.`);
    const here = botInSpace(botID);
    if (!here || !here.entity) refuse(`${name} is not in space.`);
    const has = (role) => modulesFor(here, role).length > 0;
    if (what === "guard" && !canFight(here)) refuse(`${name}'s ship has no weapons fitted and no drones aboard.`);
    if (what === "mine" && !has("mining") && !has("gas")) refuse(`${name}'s ship has no mining equipment fitted.`);
    if (what === "salvage" && !has("salvager") && !has("cutter")) {
      refuse(salvageMod() ? `${name}'s ship has no salvager or hull cutter fitted.` : `${name}'s ship has no salvager fitted.`);
    }
    // From a right-click on a rock or wreck, that object is the first one worked.
    crew().update(botID, { order: what, ...fresh, workTargetID: what === "guard" ? 0 : toInt(targetID) });
    ceaseFire(botID, true);
    const told = {
      guard: `${name} is guarding you and will fight whatever locks you or your crew.`,
      mine: `${name} is mining near you and will bring the ore to your hold.`,
      salvage: `${name} is salvaging the wrecks near you.`,
      loot: `${name} is looting the wrecks and containers near you.`,
    };
    return { message: told[what] };
  }
  if (what === "engage") {
    if (contract.state === "lost") refuse(`${name} is in a pod and cannot fight.`);
    const target = toInt(targetID);
    if (!target) refuse("Lock a target first, then order the engagement.");
    const here = botInSpace(botID);
    const entity = here && here.scene ? here.scene.getEntityByID(target) : null;
    if (!entity) refuse(`${name} cannot see that target from where they are.`);
    if (!canFight(here)) refuse(`${name}'s ship has no weapons fitted and no drones aboard.`);
    const allowed = need("services/playerbots/playerBotCombatRuntime").authorizeFleetAttackTarget(here.bot, entity, here.scene);
    if (!allowed || allowed.success !== true) refuse(`${name} will not attack that target. ${allowed && allowed.message || ""}`.trim());
    crew().update(botID, { order: "engage", targetID: target, workTargetID: 0, unloading: false });
    ceaseFire(botID, true);
    return { message: `${name} is engaging.` };
  }
  refuse("That is not an order a wingman knows.");
}

// ---------------------------------------------------------------------------
// The driver, once a tick for every wingman in space.

const lastError = new Map();
function note(botID, message) {
  if (lastError.get(botID) === message) return;
  lastError.set(botID, message);
  host.log(`wingman ${botID}: ${message}`);
}

function tick() {
  if (!addonPresent()) return [];
  try {
    deliverHeldMessages();
  } catch (_) {
    // A held message is a courtesy and never stops the crew.
  }
  const changed = new Set();
  const aboardByMother = new Map();
  for (const contract of crew().list()) {
    if (contract.state !== "aboard") continue;
    const motherID = toInt(contract.motherID);
    if (!aboardByMother.has(motherID)) aboardByMother.set(motherID, []);
    aboardByMother.get(motherID).push(contract);
  }
  for (const [motherID, aboard] of aboardByMother) {
    try {
      if (takeHelmIfLeft(motherID, aboard)) changed.add(toInt(aboard[0].employerID));
    } catch (error) {
      note(aboard[0].botID, `helm: ${error && error.message || error}`);
    }
  }
  for (const contract of crew().list()) {
    try {
      ensureSkills(contract);
    } catch (error) {
      note(contract.botID, `skills: ${error && error.message || error}`);
    }
    if (contract.state === "helm") {
      try {
        const before = statusOf(contract);
        driveHelm(contract);
        const after = crew().get(contract.botID);
        if (!after || statusOf(after) !== before || after.state !== contract.state) changed.add(toInt(contract.employerID));
      } catch (error) {
        note(contract.botID, `helm: ${error && error.message || error}`);
      }
      continue;
    }
    if (contract.state === "aboard") {
      try {
        if (checkAboard(contract)) changed.add(toInt(contract.employerID));
      } catch (error) {
        note(contract.botID, `aboard: ${error && error.message || error}`);
      }
      continue;
    }
    try {
      const before = statusOf(contract);
      drive(contract);
      const after = crew().get(contract.botID);
      if (!after || statusOf(after) !== before || after.state !== contract.state) changed.add(toInt(contract.employerID));
    } catch (error) {
      note(contract.botID, error && error.message || String(error));
    }
  }
  return [...changed];
}

// Crew aboard a mother that is no longer the player's. When it was lost in space (the player is
// in space, most likely in a pod) the crew eject in their pods beside the player and then dock at
// the nearest station. When it was sold, traded or given up in a station, they go ashore in the
// station where the player or they are, and wait. Returns true when the crew changed.
function checkAboard(contract) {
  const botID = toInt(contract.botID);
  if (!every(`aboard:${botID}`, 5000) || !motherGone(contract)) return false;
  const bot = botRecord(botID);
  if (!bot) return false;
  const name = botName(botID);
  const employer = sessionFor(contract.employerID);
  if (employer && employer._space && !dockedAt(employer)) {
    const scene = space().getSceneForSession(employer);
    const beside = scene ? scene.getEntityByID(activeShipID(employer)) : null;
    if (beside) {
      podBeside(bot, toInt(employer._space.systemID), beside);
      crew().update(botID, {
        state: "lost", order: "return", hullID: 0, flyingHullID: 0, ballID: 0, targetID: 0, workTargetID: 0,
        waiting: true, waitingSince: Date.now() - settings().number("waitBeforeDockSeconds", 60) * 1000,
      });
      notify(contract.employerID, `${name} ejected in a pod when your ship was lost and will dock at the nearest station to wait for you.`);
      return true;
    }
  }
  const botSession = botSpace().getActorSession(bot);
  const character = characters().getCharacterRecord(botID) || {};
  const stationID = dockedAt(employer) || dockedAt(botSession) || toInt(character.stationID);
  if (!stationID) return false;
  if (dockedAt(botSession) !== stationID) {
    const moved = transitions().jumpSessionToStation(botSession, stationID);
    if (moved && moved.success === false) note(botID, `could not go ashore at ${stationID}: ${moved.errorMsg}`);
  }
  crew().update(botID, { state: "docked", stationID, hullID: 0, order: "" });
  notify(contract.employerID, `Your ship that ${name} lived aboard is no longer yours, so ${name} has gone ashore at ${stationName(stationID)} and will wait for you there.`);
  return true;
}

// Moves a crew member aboard the ship the player is in, from another of the player's ships docked
// in the same station, or from the station itself.
function moveAboard(session, botID) {
  const contract = ownContract(session, botID);
  const name = botName(botID);
  const stationID = dockedAt(session);
  if (!stationID) refuse("Crew can change ships only while you are docked.");
  const shipID = activeShipID(session);
  const ship = items().findItemById(shipID);
  if (!hasMaintenanceBay(ship)) refuse("Your active ship needs a Ship Maintenance Bay before a pilot can live aboard it.");
  if (toInt(contract.motherID) === shipID && contract.state === "aboard") refuse(`${name} already lives aboard this ship.`);
  const here = contract.state === "aboard" ? motherStationOf(contract) : contract.state === "docked" ? toInt(contract.stationID) : 0;
  if (here !== stationID) refuse(`${name} has to be in this station before they can move aboard.`);
  const max = Math.max(0, toInt(settings().number("maxCrewPerShip", 0)));
  if (max > 0 && crew().aboard(shipID).length >= max) refuse(`Your ${typeName(ship.typeID)} already carries ${max} crew, which is as many as this server lets one ship carry.`);
  crew().update(botID, { state: "aboard", motherID: shipID, hullID: 0, stationID: 0, order: "", leftHullID: 0 });
  return { message: `${name} has moved aboard your ${typeName(ship.typeID)}.` };
}

// ---------------------------------------------------------------------------
// The helm. When the player leaves the mother in space for another ship (CCP's Launch for Self
// from the bay and then Board, or an eject), a crew member aboard takes the mother's helm, so it
// is never left drifting without a pilot. The stock boarding call makes that pilot the mother's
// owner with everything in it, so the contract records the helm on disk and every way the helm
// ends hands the mother and its contents back to the player.

// Mothers whose helm was just handed back, so the crew wait for the player to board before taking
// it again. Value: the time until which they wait, or Infinity until the player is seen aboard.
const helmHandedBack = new Map();

function takeHelmIfLeft(motherID, aboard) {
  if (!aboard.length || helmFor(motherID)) return false;
  if (!every(`helmcheck:${motherID}`, 2000)) return false;
  const employerID = toInt(aboard[0].employerID);
  const employer = sessionFor(employerID);
  if (!employer || !employer._space || dockedAt(employer)) return false;
  if (activeShipID(employer) === motherID) {
    helmHandedBack.delete(motherID);
    return false;
  }
  if (Date.now() < (helmHandedBack.get(motherID) || 0)) return false;
  const scene = space().getSceneForSession(employer);
  const entity = scene ? scene.getEntityByID(motherID) : null;
  if (!entity || entity.kind !== "ship" || entity.session || entity.destroyed === true) return false;
  const mother = items().findItemById(motherID);
  if (!mother || toInt(mother.ownerID) !== employerID) return false;
  // A pilot with no ship of their own to fly takes the helm first.
  const pilot = aboard.find((c) => !toInt(c.hullID)) || aboard[0];
  return takeHelm(pilot, employer, entity);
}

function takeHelm(contract, employer, entity) {
  const botID = toInt(contract.botID);
  const motherID = toInt(entity.itemID);
  const bot = botRecord(botID);
  if (!bot) return false;
  let botSession = null;
  try {
    botSession = podBeside(bot, toInt(employer._space.systemID), entity);
    const boarded = transitions().boardSpaceShip(botSession, motherID);
    if (!boarded || boarded.success !== true) throw new Error(boarded && boarded.errorMsg || "BOARD_FAILED");
  } catch (error) {
    note(botID, `could not take the helm of ${motherID}: ${error && error.message || error}`);
    if (botSession && botSession._space) {
      try { space().detachSession(botSession, { broadcast: true, lifecycleReason: "reverie-wingman-aboard" }); } catch (_) { /* already out */ }
    }
    helmHandedBack.set(motherID, Date.now() + 30000);
    return false;
  }
  ensureInFleet(employer, bot);
  crew().update(botID, {
    state: "helm", helmOrder: "hold", helmTargetID: 0, helmCloak: false, employerAwaySince: 0,
    flyingHullID: motherID, flyingTypeID: toInt(entity.typeID), ballID: motherID,
    order: "", targetID: 0, workTargetID: 0, docking: false, dockingAt: 0, waiting: false, waitingSince: 0,
  });
  helmIssued.delete(botID);
  notify(contract.employerID, `${botName(botID)} has taken the helm of your ${typeName(entity.typeID)} and is holding it where you left it.`);
  return true;
}

function entityLabel(entity) {
  if (!entity) return "there";
  if (entity.kind === "station") return stationName(entity.itemID);
  return String(entity.itemName || entity.name || "") || typeName(entity.typeID);
}

function helmOrder(session, botID, what, targetID) {
  const contract = ownContract(session, botID);
  const name = botName(botID);
  if (contract.state !== "helm") refuse(`${name} is not at the helm of any of your ships.`);
  const here = botInSpace(botID);
  if (!here || !here.entity) refuse(`${name} is not in space.`);
  const ship = typeName(here.entity.typeID);
  const target = toInt(targetID);
  const entity = target ? here.scene.getEntityByID(target) : null;
  const set = (patch) => {
    crew().update(botID, { helmTargetID: 0, docking: false, dockingAt: 0, ...patch });
    helmIssued.delete(botID);
  };
  if (what === "come") {
    if (!playerShipIn(contract, here.scene)) refuse(`${name} cannot see your ship from where your ${ship} is.`);
    set({ helmOrder: "come" });
    return { message: `${name} is bringing your ${ship} to you.` };
  }
  if (what === "hold") {
    set({ helmOrder: "hold" });
    return { message: `${name} is holding your ${ship} where it is.` };
  }
  if (what === "align") {
    if (!entity) refuse(`Choose something in space for ${name} to align your ${ship} to.`);
    set({ helmOrder: "align", helmTargetID: target });
    return { message: `${name} is aligning your ${ship} to ${entityLabel(entity)}.` };
  }
  if (what === "warp") {
    if (!entity) refuse(`Choose something in space for ${name} to warp your ${ship} to.`);
    if (warpLength(here.entity, entity) < 150000) refuse(`Your ${ship} is too close to ${entityLabel(entity)} to warp there.`);
    if (contract.helmCloak && !modulesFor(here, "cloak").some((module) => module.effectName === "cloakingWarpSafe")) {
      refuse(`Your ${ship} cannot warp while it is cloaked, so drop the cloak first.`);
    }
    set({ helmOrder: "warp", helmTargetID: target });
    return { message: `${name} is warping your ${ship} to ${entityLabel(entity)}.` };
  }
  if (what === "dock") {
    // From inside a station of the same system, the pilot brings the ship to dock beside the player.
    const playerStation = dockedAt(session);
    const besidePlayer = playerStation && here.scene.getEntityByID(playerStation) ? playerStation : 0;
    const stationID = entity && entity.kind === "station" ? target : besidePlayer || nearestStation(here);
    if (!stationID) refuse(`There is no station in this system where ${name} can dock your ${ship}.`);
    set({ helmOrder: "dock", helmTargetID: stationID, helmCloak: false });
    if (!target && playerStation && !besidePlayer) {
      return { message: `Your ${ship} is in another system, so ${name} is taking it in to dock at ${stationName(stationID)}, the nearest station there.` };
    }
    return { message: `${name} is taking your ${ship} in to dock at ${stationName(stationID)}.` };
  }
  if (what === "cloak") {
    if (!modulesFor(here, "cloak").length) refuse(`Your ${ship} has no cloaking device fitted.`);
    crew().update(botID, { helmCloak: true, helmCloaked: false, helmCloakSince: Date.now(), helmCloakWarned: false });
    return { message: `${name} is cloaking your ${ship}.` };
  }
  if (what === "uncloak") {
    crew().update(botID, { helmCloak: false, helmCloaked: false });
    return { message: `${name} has dropped the cloak on your ${ship}.` };
  }
  if (what === "back") {
    const own = playerShipIn(contract, here.scene);
    if (!own) refuse(`You have to be in space near your ${ship} to take its helm back.`);
    set({ helmOrder: "back", helmCloak: false });
    if (distance(here.entity, own) <= BOARD_RANGE_METERS) {
      const result = handHelmBack(crew().get(botID), here);
      if (result) return { message: result };
    }
    return { message: `${name} is bringing your ${ship} to you and will hand you the helm when you are close enough to board.` };
  }
  refuse("That is not an order the helm knows.");
}

// The one-shot movement a helm order gives (stop, align, warp), sent once per order; a warp that
// has not started is tried again every few seconds.
const helmIssued = new Map();

// Records whether a cloak the helm was told to run is really running, so the card says "Cloaked"
// only once it is. A cloak that will not engage (another ship or object within 2,000 m, or the
// ship locked by someone) is tried again every few seconds, and the player is told once why.
function helmCloakState(contract, here) {
  const botID = toInt(contract.botID);
  const active = activeEffects(here);
  const cloaked = Boolean(contract.helmCloak) && modulesFor(here, "cloak").some((module) => active.has(module.moduleID));
  if (cloaked !== Boolean(contract.helmCloaked)) crew().update(botID, { helmCloaked: cloaked });
  if (!contract.helmCloak || cloaked || contract.helmCloakWarned) return;
  if (Date.now() - toInt(contract.helmCloakSince) < 8000) return;
  crew().update(botID, { helmCloakWarned: true });
  notify(contract.employerID, `${botName(botID)} cannot cloak your ${typeName(here.entity.typeID)} while another ship or object is within 2,000 m of it, or while someone has it locked, and will keep trying until the cloak engages.`);
}

function driveHelm(contract) {
  const botID = toInt(contract.botID);
  const motherID = toInt(contract.motherID);
  const name = botName(botID);
  let here = botInSpace(botID);
  if (!here) return;
  if (!here.entity) {
    if (dockedAt(here.session)) {
      helmDocked(contract, here);
      return;
    }
    botSpace().getActorSpace(here.bot);
    here = botInSpace(botID);
    if (!here || !here.entity) return;
  }
  if (toInt(here.entity.itemID) !== motherID) {
    // The mother was destroyed under the pilot, who is in a pod now, or left it some other way.
    const pod = isCapsuleType(here.entity.typeID);
    crew().update(botID, {
      state: "lost", order: "return", helmOrder: "", helmCloak: false, flyingHullID: 0, hullID: 0,
      ballID: toInt(here.entity.itemID), targetID: 0, workTargetID: 0, docking: false, dockingAt: 0,
      waiting: true, waitingSince: Date.now() - settings().number("waitBeforeDockSeconds", 60) * 1000,
    });
    notify(contract.employerID, pod
      ? `${name} was at the helm when your ${typeName(contract.flyingTypeID)} was destroyed, and ejected in a pod.`
      : `${name} is no longer at the helm of your ${typeName(contract.flyingTypeID)}.`);
    return;
  }
  if (toInt(contract.ballID) !== motherID) crew().update(botID, { ballID: motherID });

  const employer = sessionFor(contract.employerID);
  if (!employer) {
    // The player logged off: the helm waits a while for them, then docks the mother.
    if (!toInt(contract.employerAwaySince)) {
      crew().update(botID, { employerAwaySince: Date.now() });
      return;
    }
    if (Date.now() - toInt(contract.employerAwaySince) < settings().number("helmLogoffDockSeconds", 180) * 1000) return;
    if (contract.helmCloak) crew().update(botID, { helmCloak: false });
    setRole(here, "cloak", false);
    const stationID = toInt(contract.dockingAt) || nearestStation(here);
    if (stationID) dockAt(crew().get(botID), here, stationID);
    return;
  }
  if (toInt(contract.employerAwaySince)) {
    crew().update(botID, { employerAwaySince: 0 });
    if (contract.helmOrder !== "dock" && contract.docking) {
      crew().update(botID, { docking: false, dockingAt: 0 });
      stopShip(here);
    }
  }

  const now = crew().get(botID);
  setRole(here, "cloak", Boolean(now.helmCloak));
  helmCloakState(now, here);
  // A ship decloaks when it runs a module, so a cloaked helm leaves them all as they are.
  if (!now.helmCloak) selfCare(here, false);

  const order = now.helmOrder || "hold";
  const target = toInt(now.helmTargetID);
  const issued = helmIssued.get(botID);
  const key = `${order}:${target}`;
  if (order === "dock") {
    if (target) dockAt(now, here, target);
    return;
  }
  if (order === "come" || order === "back") {
    const own = playerShipIn(now, here.scene);
    if (!own) {
      if (issued !== "lost-you") {
        helmIssued.set(botID, "lost-you");
        stopShip(here);
      }
      return;
    }
    const gap = distance(here.entity, own);
    if (order === "back" && gap <= BOARD_RANGE_METERS) {
      const result = handHelmBack(now, here);
      if (result) notify(now.employerID, result);
      return;
    }
    helmIssued.set(botID, key);
    if (now.helmCloak) {
      // Cloaked, the ship moves at sub-warp speed only.
      approachOnce(here, own, order === "back" ? 1000 : settings().number("followRange", 1500));
      return;
    }
    keepNear(here, own, order === "back" ? 1000 : settings().number("followRange", 1500), gap);
    return;
  }
  if (order === "warp") {
    const entity = target ? here.scene.getEntityByID(target) : null;
    if (here.entity.mode === "WARP") {
      helmIssued.set(botID, `${key}:warping`);
      return;
    }
    if (issued === `${key}:warping` || !entity) {
      // Landed, or the destination is gone: the helm holds where it is.
      crew().update(botID, { helmOrder: "hold", helmTargetID: 0 });
      helmIssued.set(botID, "hold:0");
      return;
    }
    if (every(`helmwarp:${botID}`, 5000)) {
      const result = botSpace().warp(here.bot, target);
      if (result && result.success === false) note(botID, `helm warp: ${result.message || result.errorMsg}`);
      if (result && result.deferred && warpLength(here.entity, entity) < 150000) {
        // The warp became a short sub-warp flight (the playerbots warp fallback), so the helm
        // holds rather than crawl there.
        crew().update(botID, { helmOrder: "hold", helmTargetID: 0 });
        helmIssued.set(botID, "");
        notify(now.employerID, `${botName(botID)} could not warp your ${typeName(here.entity.typeID)} to ${entityLabel(entity)} because it is too close, and is holding position.`);
      }
    }
    return;
  }
  if (issued === key) return;
  helmIssued.set(botID, key);
  if (order === "align" && target) {
    space().alignTo(here.session, target);
    return;
  }
  stopShip(here);
}

// The pilot leaves the helm beside the player: the mother and everything in it go back to the
// player, the player boards it, and the ship the player flew goes into its bay. Returns what the
// player is told, or null when the pilot could not leave the helm yet.
function handHelmBack(contract, here) {
  const botID = toInt(contract.botID);
  const name = botName(botID);
  const motherID = toInt(contract.motherID);
  const employer = sessionFor(contract.employerID);
  if (!employer || !employer._space) return null;
  const ship = typeName(here.entity.typeID);
  setRole(here, "cloak", false);
  const ejected = transitions().ejectSession(here.session);
  if (!ejected || ejected.success !== true) {
    note(botID, `could not leave the helm: ${ejected && ejected.errorMsg}`);
    return null;
  }
  const mother = items().findItemById(motherID);
  if (mother && toInt(mother.ownerID) !== toInt(contract.employerID)) {
    const handed = items().transferItemToOwnerLocation(motherID, toInt(contract.employerID), toInt(mother.locationID), toInt(mother.flagID), null, { reownContents: true });
    if (!handed || handed.success === false) note(botID, `could not hand the mother back: ${handed && handed.errorMsg}`);
    else tellPlayer(contract.employerID, handed);
  }
  // The crew wait for the player to board before anyone takes the helm again.
  helmHandedBack.set(motherID, Number.POSITIVE_INFINITY);
  const pod = botInSpace(botID);
  crew().update(botID, {
    state: "aboard", order: "", helmOrder: "", helmTargetID: 0, helmCloak: false, employerAwaySince: 0,
    flyingHullID: 0, ballID: 0, targetID: 0, workTargetID: 0, docking: false, dockingAt: 0, waiting: false,
  });
  helmIssued.delete(botID);

  const previousID = activeShipID(employer);
  const boarded = transitions().boardSpaceShip(employer, motherID);
  // The pilot's pod leaves space only now. Inside the board the player is briefly out of the
  // scene, and a scene with no session left runs a catch-up tick as the player is attached
  // again, which forgets what the player's client was told: the capsule the player boarded
  // from, and a hull stored a moment before, would stay on the player's screen until a dock.
  if (pod && pod.session && pod.session._space) {
    space().detachSession(pod.session, { broadcast: true, lifecycleReason: "reverie-wingman-aboard" });
  }
  if (!boarded || boarded.success !== true) {
    note(botID, `the player could not board ${motherID}: ${boarded && boarded.errorMsg}`);
    return `${name} has left the helm of your ${ship} and gone back aboard, so board it when you are ready.`;
  }
  const previous = items().findItemById(previousID);
  if (!previous || isCapsuleType(previous.typeID)) return `${name} has handed you the helm of your ${ship}.`;
  const scooped = eject().scoopShipIntoActiveShipMaintenanceBay(employer, previousID);
  if (!scooped || scooped.success !== true) {
    note(botID, `could not store the player's ${previousID}: ${scooped && scooped.errorMsg}`);
    return `${name} has handed you the helm of your ${ship}, but the bay would not take your ${typeName(previous.typeID)}, which waits beside you.`;
  }
  return `${name} has handed you the helm of your ${ship}, and your ${typeName(previous.typeID)} is back in its bay.`;
}

// The helm docked the mother: it goes back to the player in this station's hangar with
// everything in it, and the pilot stays aboard.
function helmDocked(contract, here) {
  const botID = toInt(contract.botID);
  const motherID = toInt(contract.motherID);
  if (!every(`helmdock:${botID}`, 3000)) return;
  const stationID = dockedAt(here.session);
  const active = characters().getActiveShipRecord(botID);
  if (active && toInt(active.itemID) === motherID) leaveShipDocked(here.bot);
  const mother = items().findItemById(motherID);
  if (mother && toInt(mother.ownerID) !== toInt(contract.employerID)) {
    const handed = items().transferItemToOwnerLocation(motherID, toInt(contract.employerID), stationID, HANGAR_FLAG, null, { reownContents: true });
    if (!handed || handed.success === false) {
      note(botID, `could not hand the docked mother back: ${handed && handed.errorMsg}`);
      return;
    }
    // A player docked in this station sees the ship arrive in their hangar.
    tellPlayer(contract.employerID, handed);
  }
  crew().update(botID, {
    state: "aboard", order: "", helmOrder: "", helmTargetID: 0, helmCloak: false, employerAwaySince: 0,
    flyingHullID: 0, ballID: 0, docking: false, dockingAt: 0, waiting: false, stationID: 0,
  });
  helmIssued.delete(botID);
  notify(contract.employerID, `${botName(botID)} docked your ${typeName(contract.flyingTypeID)} at ${stationName(stationID)}, where it waits in your hangar with the crew aboard.`);
}

function drive(contract) {
  const botID = toInt(contract.botID);
  if (contract.state === "docked") {
    rejoinFromStation(contract);
    return;
  }
  let here = botInSpace(botID);
  if (!here) return;
  if (!here.entity) {
    if (dockedAt(here.session)) {
      arrivedDocked(contract, here);
      return;
    }
    // After a restart or a detach the bot's ship is put back where it was saved.
    botSpace().getActorSpace(here.bot);
    here = botInSpace(botID);
    if (!here || !here.entity) return;
  }
  const flying = here.entity;
  if (contract.state === "flying" && isCapsuleType(flying.typeID)) {
    crew().update(botID, {
      state: "lost", order: "return", targetID: 0, workTargetID: 0, unloading: false, docking: false,
      hullID: 0, flyingHullID: 0, ballID: toInt(flying.itemID),
    });
    const lostType = toInt(contract.flyingTypeID);
    notify(contract.employerID, lostType
      ? `${botName(botID)} lost the ${typeName(lostType)} and is flying back to you in a pod.`
      : `${botName(botID)} lost their ship and is flying back to you in a pod.`);
    return;
  }
  if (toInt(contract.ballID) !== toInt(flying.itemID)) crew().update(botID, { ballID: toInt(flying.itemID) });
  if (contract.state === "flying" && !Array.isArray(contract.launchStock)) {
    crew().update(botID, { launchStock: holdItemIDs(toInt(flying.itemID)) });
  }

  const mother = motherInSpace(contract);
  const sameScene = mother.entity && mother.scene === here.scene;
  if (!sameScene) {
    awayFromMother(crew().get(botID), here, mother);
    return;
  }
  if (contract.waiting || contract.travelling || contract.docking || contract.routeFailed) {
    crew().update(botID, { waiting: false, travelling: false, docking: false, dockingAt: 0, waitingSince: 0, routeFailed: false });
  }
  const now = crew().get(botID);
  const gap = distance(flying, mother.entity);

  if (now.order === "return" || now.state === "lost") {
    setRole(here, "prop", gap > settings().number("propOnMeters", 8000));
    if (recallDrones(here)) return;
    if (gap <= settings().number("storeRange", 2000)) {
      comeAboard(now, here, mother);
      return;
    }
    keepNear(here, mother.entity, 500, gap);
    return;
  }

  let fighting = null;
  if (now.order === "engage") {
    const target = here.scene.getEntityByID(toInt(now.targetID));
    // A target can drop out of the scene lookup for a moment (a swarm NPC between materialisations)
    // and come back under the same ID, so the order is only given up after it has been gone a while.
    const missingKey = `missing:${botID}:${toInt(now.targetID)}`;
    if (!target || target.destroyed === true) {
      if (!throttles.has(missingKey)) throttles.set(missingKey, Date.now());
      if (target && target.destroyed === true || Date.now() - throttles.get(missingKey) > 10000) {
        throttles.delete(missingKey);
        host.log(`wingman ${botID}: target ${toInt(now.targetID)} ${target ? "destroyed" : "gone"}, following again`);
        crew().update(botID, { order: "follow", targetID: 0 });
        ceaseFire(botID, true);
      }
    } else {
      throttles.delete(missingKey);
      fighting = target;
    }
  } else if (now.order === "guard") {
    fighting = guardTarget(now, here, mother);
    // An NPC's lock can lapse for a tick while it cycles targets, so the pilot keeps on the
    // attacker it is fighting for a few seconds after the lock was last seen.
    const keepKey = `guardkeep:${botID}`;
    if (fighting) throttles.set(keepKey, Date.now());
    else if (toInt(now.targetID)) {
      const held = here.scene.getEntityByID(toInt(now.targetID));
      if (held && held.destroyed !== true && Date.now() - (throttles.get(keepKey) || 0) < 10000) fighting = held;
    }
    const id = toInt(fighting && fighting.itemID);
    if (id !== toInt(now.targetID)) {
      crew().update(botID, { targetID: id });
      if (!id) ceaseFire(botID, true);
    }
  }

  selfCare(here, Boolean(fighting));
  supportFriends(now, here, mother);
  chargeTick(now, here, Boolean(fighting));
  if (now.order !== "mine") setRole(here, "compressor", false);
  if (fighting) {
    engage(here, fighting);
    return;
  }
  // Under a crew member's helm the pilot follows the player's own ship and works near it, as the
  // orders promise ("near you"); holds still unload into the mother, which holds the bay.
  const lead = (mother.helm && playerShipIn(now, here.scene)) || mother.entity;
  const leadGap = lead === mother.entity ? gap : distance(flying, lead);
  // When the player flies off to another system in another ship while a crew member holds the
  // helm, the others stay with the mother, which holds the bay, until the player comes back.
  const employer = sessionFor(now.employerID);
  const behind = Boolean(mother.helm) && lead === mother.entity && Boolean(employer && employer._space && !dockedAt(employer))
    && toInt(employer._space.systemID) !== toInt(here.session._space && here.session._space.systemID);
  if (behind !== Boolean(now.stayingBehind)) {
    crew().update(botID, { stayingBehind: behind });
    const helm = behind ? helmFor(now.motherID) : null;
    if (helm) notify(now.employerID, `${botName(botID)} will stay with your ${typeName(mother.entity.typeID)} while ${botName(helm.botID)} holds its helm, and will follow you again when you come back to it.`);
  }
  // A pilot given work while it is still far behind (it had just come out of a warp after the
  // ship) warps the rest of the way before it starts, since work happens near the ship.
  const working = now.order === "mine" || now.order === "salvage" || now.order === "loot";
  if (working && !now.unloading && leadGap > settings().number("warpFollowMeters", 150000)) {
    keepNear(here, lead, settings().number("followRange", 1500), leadGap);
    return;
  }
  if (now.order === "mine") {
    mineTick(now, here, mother, gap, lead);
    return;
  }
  if (now.order === "salvage" || now.order === "loot") {
    wreckTick(now, here, mother, gap, lead);
    return;
  }
  if (recallDrones(here)) return;
  keepNear(here, lead, settings().number("followRange", 1500), leadGap);
}

function keepNear(here, motherEntity, range, gap) {
  setRole(here, "prop", gap > settings().number("propOnMeters", 8000));
  const warpAt = settings().number("warpFollowMeters", 150000);
  if (gap > warpAt && here.entity.mode !== "WARP") {
    const p = motherEntity.position;
    botSpace().warpToPoint(here.bot, { x: Number(p.x) + range, y: Number(p.y), z: Number(p.z) });
    return;
  }
  if (here.entity.mode === "WARP") return;
  approachOnce(here, motherEntity, range);
}

// Approaches an entity unless the ship already follows it at about that range.
// The server can clamp the range it was asked for (a 500 m follow becomes 1000 m), so the range
// last asked for counts as well as the one the ship reports, or the order would go out every tick.
const askedApproach = new Map();
function approachOnce(here, entity, range) {
  const botID = toInt(here.bot.characterID);
  const targetID = toInt(entity.itemID);
  const sameTarget = here.entity.mode === "FOLLOW" && toInt(here.entity.targetEntityID) === targetID;
  const reported = Number(here.entity.followRange) || 0;
  const asked = askedApproach.get(botID);
  const following = sameTarget && (Math.abs(reported - range) < 100 || (asked && asked.targetID === targetID && asked.range === range));
  if (following) return;
  askedApproach.set(botID, { targetID, range });
  botSpace().approach(here.bot, targetID, range);
}

// ---------------------------------------------------------------------------
// Away from the mother ship: follow it through a gate when there is a route, dock with it when it
// docks in this system, or wait a while and then dock at the nearest station.

const throttles = new Map();
function every(key, ms) {
  const now = Date.now();
  if ((throttles.get(key) || 0) > now) return false;
  throttles.set(key, now + ms);
  return true;
}

function systemOfStation(stationID) {
  try {
    const world = need("space/worldData");
    const station = world.getStationByID(toInt(stationID))
      || (typeof world.getStructureByID === "function" ? world.getStructureByID(toInt(stationID)) : null);
    return toInt(station && station.solarSystemID);
  } catch (_) {
    return 0;
  }
}

// The station the mother ship is parked in, whether or not the player is aboard it, or 0 while it
// is in space or gone.
function motherStationOf(contract) {
  const mother = items().findItemById(toInt(contract.motherID));
  if (!mother || toInt(mother.ownerID) !== toInt(contract.employerID) || toInt(mother.flagID) !== HANGAR_FLAG) return 0;
  return systemOfStation(mother.locationID) ? toInt(mother.locationID) : 0;
}

// A mother is still the player's while a crew member of theirs holds its helm, though the stock
// boarding call made that pilot its owner until the helm is handed back.
function motherGone(contract) {
  const mother = items().findItemById(toInt(contract.motherID));
  if (!mother || !hasMaintenanceBay(mother)) return true;
  if (toInt(mother.ownerID) === toInt(contract.employerID)) return false;
  const helm = helmFor(contract.motherID);
  return !(helm && toInt(helm.employerID) === toInt(contract.employerID) && toInt(mother.ownerID) === toInt(helm.botID));
}

function motherOwnerID(contract) {
  const mother = items().findItemById(toInt(contract.motherID));
  return toInt(mother && mother.ownerID) || toInt(contract.employerID);
}

function stationName(stationID) {
  try {
    const station = need("space/worldData").getStationByID(toInt(stationID));
    return (station && (station.stationName || station.itemName || station.name)) || `station ${stationID}`;
  } catch (_) {
    return `station ${stationID}`;
  }
}

function nearestStation(here) {
  let best = null;
  let bestGap = Number.POSITIVE_INFINITY;
  for (const entity of here.scene.staticEntities || []) {
    if (!entity || entity.kind !== "station") continue;
    const gap = distance(here.entity, entity);
    if (gap < bestGap) {
      best = entity;
      bestGap = gap;
    }
  }
  return best ? toInt(best.itemID) : 0;
}

function awayFromMother(contract, here, mother) {
  const botID = toInt(contract.botID);
  const employer = mother.session;
  const systemID = toInt(here.session._space && here.session._space.systemID);
  // A mother parked in a station of this system, even one the player has left for another ship,
  // is where the pilot goes home to.
  const motherStation = motherStationOf(contract);
  if (motherStation && systemOfStation(motherStation) === systemID) {
    dockAt(contract, here, motherStation);
    return;
  }
  const motherSystem = employer && employer._space && !dockedAt(employer) && activeShipID(employer) === toInt(contract.motherID)
    ? toInt(employer._space.systemID) : 0;
  if (motherSystem && motherSystem !== systemID && contract.state === "flying" && !contract.routeFailed) {
    if (!contract.travelling) {
      crew().update(botID, { travelling: true, waiting: false });
      ceaseFire(botID, true);
    }
    if (recallDrones(here)) return;
    if (!every(`route:${botID}`, 5000)) return;
    const step = botSpace().advanceSystemRoute(here.bot, motherSystem);
    if (step && step.success !== false) return;
    note(botID, `no route to ${motherSystem}: ${step && step.message}`);
    crew().update(botID, { travelling: false, routeFailed: true });
  }
  if (!contract.waiting) {
    crew().update(botID, { waiting: true, waitingSince: Date.now() });
    ceaseFire(botID, true);
    stopShip(here);
    return;
  }
  if (Date.now() - toInt(contract.waitingSince) < settings().number("waitBeforeDockSeconds", 60) * 1000) return;
  const station = toInt(contract.dockingAt) || nearestStation(here);
  if (station) dockAt(contract, here, station);
}

function dockAt(contract, here, stationID) {
  const botID = toInt(contract.botID);
  if (!contract.docking || toInt(contract.dockingAt) !== stationID) {
    crew().update(botID, { docking: true, dockingAt: stationID });
    ceaseFire(botID, true);
  }
  if (recallDrones(here)) return;
  const station = here.scene.getEntityByID(stationID);
  if (!station) return;
  if (here.entity.mode === "WARP") return;
  const gap = distance(here.entity, station);
  if (gap > settings().number("warpFollowMeters", 150000)) {
    if (every(`warp:${botID}`, 5000)) botSpace().warp(here.bot, stationID);
    return;
  }
  setRole(here, "prop", gap > settings().number("propOnMeters", 8000));
  if (every(`dock:${botID}`, 4000)) {
    const result = botSpace().dock(here.bot, stationID);
    if (result && result.success === false) note(botID, result.message);
  }
}

// The pilot has docked. With the mother docked in the same station the ship goes into its bay and
// the pilot comes aboard. Otherwise the ship goes to the employer's hangar there and the pilot
// waits in the station until the employer comes for them.
function arrivedDocked(contract, here) {
  const botID = toInt(contract.botID);
  const name = botName(botID);
  const stationID = dockedAt(here.session);
  const motherID = toInt(contract.motherID);
  const motherHere = motherStationOf(contract) === stationID;
  const ship = characters().getActiveShipRecord(botID);
  const hullID = ship && !isCapsuleType(ship.typeID) ? toInt(ship.itemID) : 0;
  const reset = { order: "", targetID: 0, workTargetID: 0, unloading: false, docking: false, dockingAt: 0,
    waiting: false, waitingSince: 0, travelling: false, routeFailed: false, flyingHullID: 0, ballID: 0, launchStock: null };
  if (!hullID) {
    if (motherHere) {
      crew().update(botID, { ...reset, state: "aboard", stationID: 0 });
      notify(contract.employerID, `${name} has come aboard your ${typeName(items().findItemById(motherID).typeID)}.`);
    } else {
      // Docked without being sent to dock: the pod was destroyed and the pilot woke in a clone.
      const podded = !contract.docking;
      crew().update(botID, { ...reset, state: "docked", stationID });
      notify(contract.employerID, podded
        ? `${name} lost their pod and woke in a new clone at ${stationName(stationID)}, where they will wait for you.`
        : `${name} docked at ${stationName(stationID)} in a pod and will wait for you there.`);
    }
    return;
  }
  leaveShipDocked(here.bot);
  if (motherHere && putInDockedBay(contract, hullID)) {
    crew().update(botID, { ...reset, state: "aboard", stationID: 0, hullID });
    notify(contract.employerID, `${name} docked and put the ${typeName(ship.typeID)} back in your maintenance bay.`);
    return;
  }
  const handed = items().transferItemToOwnerLocation(hullID, toInt(contract.employerID), stationID, HANGAR_FLAG, null, { reownContents: true });
  if (!handed || handed.success === false) note(botID, `could not hand hull ${hullID} over in the station: ${handed && handed.errorMsg}`);
  // A player docked in this station sees the ship arrive in their hangar.
  else tellPlayer(contract.employerID, handed);
  if (motherHere) {
    crew().update(botID, { ...reset, state: "aboard", stationID: 0, hullID: 0 });
    notify(contract.employerID, `${name} docked and came aboard, but your bay had no room for the ${typeName(ship.typeID)}, so it is in your hangar here.`);
  } else {
    // The pilot takes the ship back into the bay when it rejoins the mother in this station.
    crew().update(botID, { ...reset, state: "docked", stationID, hullID: 0, leftHullID: hullID });
    notify(contract.employerID, `${name} docked at ${stationName(stationID)}, left the ${typeName(ship.typeID)} in your hangar there and will wait for you.`);
  }
}

const HANGAR_FLAG = 4;

// Moves a docked hull into the docked mother's bay under CCP's bay rules: what the bay will not
// carry goes to the mother's fleet hangar or cargo, and the hull must fit in the bay's room.
function putInDockedBay(contract, hullID) {
  const motherID = toInt(contract.motherID);
  const mother = items().findItemById(motherID);
  const hull = items().findItemById(hullID);
  if (!mother || !hull) return false;
  const fitting = need("services/fitting/liveFittingState");
  const capacity = Number(fitting.getTypeAttributeValue(toInt(mother.typeID), "shipMaintenanceBayCapacity")) || 0;
  const used = bayShips(motherID).reduce((sum, ship) => sum + (Number((typeOf(ship.typeID) || {}).volume) || 0), 0);
  const volume = Number((typeOf(hull.typeID) || {}).volume) || 0;
  if (capacity > 0 && used + volume > capacity + 0.0001) return false;
  // What the pilot gathered goes to the mother's holds first, as it does in space. Without the
  // record of what the ship launched with, it would take the pilot's own ammo too, so then only
  // the bay's rules move anything.
  if (Array.isArray(contract.launchStock)) unloadGathered(contract, hullID, null);
  if (unloadForBay(contract, hullID, motherID) < 0) return false;
  const moved = items().transferItemToOwnerLocation(hullID, toInt(contract.employerID), motherID, BAY_FLAG, null, { reownContents: true });
  if (!moved || moved.success === false) {
    note(toInt(contract.botID), `could not put hull ${hullID} in the docked bay: ${moved && moved.errorMsg}`);
    return false;
  }
  // A player docked in the mother sees the ship arrive in the bay.
  tellPlayer(contract.employerID, moved);
  return true;
}

// A pilot waiting in a station rejoins when the mother is parked there, whether or not the player is
// aboard it, and takes back into the bay a ship it left in the hangar there. It flies out in its pod
// to the mother when the mother is in space in the same system. A pilot whose mother is gone moves
// aboard the player's ship when the player docks there in one with a maintenance bay.
function rejoinFromStation(contract) {
  const botID = toInt(contract.botID);
  const stationID = toInt(contract.stationID);
  const motherID = toInt(contract.motherID);
  if (!every(`rejoin:${botID}`, 3000)) return;
  if (motherStationOf(contract) === stationID) {
    let hullID = 0;
    const left = toInt(contract.leftHullID) ? items().findItemById(toInt(contract.leftHullID)) : null;
    if (left && toInt(left.locationID) === stationID && toInt(left.flagID) === HANGAR_FLAG
      && toInt(left.ownerID) === toInt(contract.employerID) && putInDockedBay(contract, toInt(left.itemID))) {
      hullID = toInt(left.itemID);
    }
    crew().update(botID, { state: "aboard", stationID: 0, order: "", leftHullID: 0, ...(hullID ? { hullID } : {}) });
    const mother = items().findItemById(motherID);
    notify(contract.employerID, hullID
      ? `${botName(botID)} has come back aboard your ${typeName(mother.typeID)} and put the ${typeName(items().findItemById(hullID).typeID)} back in its bay.`
      : `${botName(botID)} has come back aboard your ${typeName(mother.typeID)}.`);
    return;
  }
  const employer = sessionFor(contract.employerID);
  if (!employer) return;
  if (motherGone(contract) && dockedAt(employer) === stationID) {
    const ship = items().findItemById(activeShipID(employer));
    if (!hasMaintenanceBay(ship)) return;
    crew().update(botID, { state: "aboard", stationID: 0, order: "", motherID: toInt(ship.itemID), hullID: 0, leftHullID: 0 });
    notify(contract.employerID, `${botName(botID)} has moved aboard your ${typeName(ship.typeID)}.`);
    return;
  }
  if (activeShipID(employer) !== motherID) return;
  const inSystem = employer._space && !dockedAt(employer) && toInt(employer._space.systemID) === systemOfStation(stationID);
  if (!inSystem || !every(`undock:${botID}`, 10000)) return;
  const bot = botRecord(botID);
  if (!bot) return;
  const result = botSpace().undock(bot);
  if (result && result.success === false) {
    note(botID, `could not undock: ${result.message}`);
    return;
  }
  crew().update(botID, { state: "lost", order: "return", stationID: 0 });
}

function stopShip(here) {
  try {
    const BeyonceService = need("services/ship/beyonceService");
    new BeyonceService().Handle_CmdStop([], here.session);
  } catch (_) {
    // a ship that cannot stop is already still
  }
}

// The ship's online modules sorted by what the pilot uses them for, cached a few seconds per hull.
const fitCache = new Map();
function fitOf(here) {
  const hullID = toInt(here.entity.itemID);
  const cached = fitCache.get(hullID);
  if (cached && cached.until > Date.now()) return cached.roles;
  const fitting = need("services/fitting/liveFittingState");
  const roles = { weapon: [], cutter: [], all: [] };
  for (const entry of MODULE_ROLES) roles[entry.role] = [];
  const salvage = salvageMod();
  for (const module of fitting.getFittedModuleItems(here.bot.characterID, hullID) || []) {
    if (!fitting.isEffectivelyOnlineModule(module)) continue;
    const typeID = toInt(module.typeID);
    const groupID = toInt((typeOf(typeID) || {}).groupID);
    const has = (name) => fitting.typeHasEffectName(typeID, name) === true;
    const base = { moduleID: toInt(module.itemID), typeID, groupID, flagID: toInt(module.flagID) };
    roles.all.push(base);
    // A hull cutter is a mining laser by dogma. With Salvage and Reclamation installed it cuts
    // wrecks; without it the pilot leaves it alone and never mines with it.
    let cutter = groupID === HULL_CUTTER_GROUP;
    try {
      cutter = cutter || Boolean(salvage && salvage.isCutterType(typeID));
    } catch (_) {
      // an older salvage service
    }
    if (cutter) {
      if (salvage && has("miningLaser")) roles.cutter.push({ ...base, effectName: "miningLaser" });
      continue;
    }
    if ((has("turretFitted") || has("launcherFitted")) && !has("miningLaser") && !NOT_WEAPON_GROUPS.has(groupID)) {
      const effectName = WEAPON_EFFECTS.find(has);
      if (effectName) {
        roles.weapon.push({ ...base, effectName });
        continue;
      }
    }
    for (const entry of MODULE_ROLES) {
      const effectName = entry.effects.find(has);
      if (!effectName) continue;
      roles[entry.role].push({ ...base, effectName });
      break;
    }
  }
  fitCache.set(hullID, { until: Date.now() + 5000, roles });
  return roles;
}

function modulesFor(here, role) {
  return fitOf(here)[role] || [];
}

function weaponsOf(here) {
  return modulesFor(here, "weapon");
}

function activeEffects(here) {
  return here.entity.activeModuleEffects instanceof Map ? here.entity.activeModuleEffects : new Map();
}

// Switches one module on (at a target when given) or off. A refused activation, such as one out
// of range, short of capacitor or reloading, is not tried again for a few seconds.
function activate(here, module, targetID = null) {
  if (!every(`module:${module.moduleID}`, 0)) return false;
  try {
    new (need("services/dogma/dogmaService"))().Handle_Activate([module.moduleID, module.effectName, targetID ? toInt(targetID) : null, null], here.session);
    return true;
  } catch (_) {
    throttles.set(`module:${module.moduleID}`, Date.now() + 4000);
    return false;
  }
}

function deactivate(here, module) {
  try {
    new (need("services/dogma/dogmaService"))().Handle_Deactivate([module.moduleID, module.effectName], here.session);
  } catch (_) {
    // it stops on its own at the end of its cycle
  }
}

// on: true switches the role's modules on, false off, null leaves them as they are. With a target,
// a module running at another target is moved to this one.
function setRole(here, role, on, targetID = 0) {
  if (on === null || on === undefined) return;
  const active = activeEffects(here);
  for (const module of modulesFor(here, role)) {
    const effect = active.get(module.moduleID);
    if (on === false) {
      if (effect) deactivate(here, module);
      continue;
    }
    if (effect && (!targetID || toInt(effect.targetID) === toInt(targetID))) continue;
    if (effect) deactivate(here, module);
    else activate(here, module, targetID || null);
  }
}

function layers(entity) {
  const condition = (entity && entity.conditionState) || {};
  const shield = condition.shieldCharge === undefined ? 1 : Number(condition.shieldCharge);
  return {
    shield: Number.isFinite(shield) ? shield : 1,
    armor: 1 - (Number(condition.armorDamage) || 0),
    hull: 1 - (Number(condition.damage) || 0),
  };
}

// Repairs run while a layer is below 90% and stop when it is full again. Hardeners, fire control,
// ECCM and the damage control run while the pilot fights. A capacitor booster runs while the
// capacitor is low, an assault damage control while the hull is in danger, and command bursts
// whenever the pilot is out with the fleet and not in warp. Hardeners and repairers are overheated
// while the layer they hold is badly hurt, and cooled again before the heat burns them out.
function selfCare(here, fighting) {
  const state = layers(here.entity);
  const want = (fraction) => (fraction < 0.9 ? true : fraction >= 0.999 ? false : null);
  setRole(here, "shieldRepair", want(state.shield));
  setRole(here, "armorRepair", want(state.armor));
  setRole(here, "hullRepair", want(state.hull));
  setRole(here, "combat", fighting);
  setRole(here, "damageControl", fighting ? true : (state.shield >= 0.999 && state.armor >= 0.999 && state.hull >= 0.999 ? false : null));
  setRole(here, "assaultDamageControl", state.hull < 0.5 ? true : state.hull >= 0.9 ? false : null);
  const capacitor = capacitorOf(here.entity);
  const low = settings().number("capBoosterBelow", 0.35);
  setRole(here, "capBooster", capacitor < low ? true : capacitor >= Math.min(0.95, low + 0.3) ? false : null);
  setRole(here, "burst", here.entity.mode === "WARP" ? null : true);
  // The layer the pilot tanks on is the first one that holds damage.
  const tank = state.shield < 0.999 ? state.shield : state.armor < 0.999 ? state.armor : state.hull;
  const hot = fighting && tank < 0.4 ? true : (!fighting || tank > 0.7) ? false : null;
  overheatRole(here, ["shieldRepair", "armorRepair", "combat"], hot);
}

function capacitorOf(entity) {
  try {
    const ratio = Number(need("space/runtime/entityCapacitor").getEntityCapacitorRatio(entity));
    if (Number.isFinite(ratio)) return ratio;
  } catch (_) {
    // the stored ratio below
  }
  const stored = Number(entity && entity.capacitorChargeRatio);
  return Number.isFinite(stored) ? stored : 1;
}

// Overheats the active modules of the given roles (every role with null), or cools them, and with
// on null keeps them as they are. Heat spreads to the other modules in the same rack, so when any
// module in a rack reaches 60% heat damage the overheated modules there are cooled whatever the
// fight needs, and nothing in the rack burns out.
const overheated = new Map();
const rackOf = (flagID) => (flagID >= 11 && flagID <= 18 ? "low" : flagID >= 19 && flagID <= 26 ? "mid" : flagID >= 27 && flagID <= 34 ? "high" : "other");
function overheatRole(here, roles, on) {
  const hullID = toInt(here.entity.itemID);
  const mine = overheated.get(hullID) || new Set();
  if ((on === null || on === undefined) && !mine.size) return;
  const fit = fitOf(here);
  const list = roles ? roles.flatMap((role) => fit[role] || []) : fit.all;
  const active = activeEffects(here);
  const worst = new Map();
  for (const module of fit.all) {
    const item = items().findItemById(module.moduleID);
    const rack = rackOf(toInt(item && item.flagID));
    const damage = Number(item && item.moduleState && item.moduleState.damage) || 0;
    worst.set(rack, Math.max(worst.get(rack) || 0, damage));
  }
  for (const module of list) {
    const item = items().findItemById(module.moduleID);
    const hurt = (worst.get(rackOf(toInt(item && item.flagID))) || 0) >= 0.6;
    const heat = on === null || on === undefined
      ? mine.has(module.moduleID) && !hurt
      : on === true && active.has(module.moduleID) && !hurt;
    if (heat === mine.has(module.moduleID)) continue;
    if (!every(`heat:${module.moduleID}`, 3000)) continue;
    try {
      const record = need("space/runtime/moduleHeat").getModuleOverloadEffectRecord(item);
      if (!record || !record.effectID) continue;
      const result = heat
        ? space().overloadModule(here.session, item, toInt(record.effectID))
        : space().stopOverloadModule(here.session, item, toInt(record.effectID));
      if (result && result.success === false) continue;
      if (heat) mine.add(module.moduleID);
      else mine.delete(module.moduleID);
    } catch (_) {
      // a module that cannot be overheated is left as it is
    }
  }
  overheated.set(hullID, mine);
}

// The mother ship and every other wingman of the same employer in this scene.
function friendsOf(contract, here, mother) {
  const out = [mother.entity];
  // The player's own ship, when a crew member flies the mother and the player another ship.
  const own = playerShipIn(contract, here.scene);
  if (own && !out.includes(own)) out.push(own);
  for (const other of crew().forEmployer(contract.employerID)) {
    if (toInt(other.botID) === toInt(contract.botID) || other.state === "aboard" || other.state === "docked") continue;
    const entity = here.scene.getEntityByID(toInt(other.ballID));
    if (entity) out.push(entity);
  }
  return out;
}

// Remote repairers go to the most damaged friend below 90% in their layer, and stop when every
// friend is whole in that layer.
function supportFriends(contract, here, mother) {
  const kinds = [["remoteShield", "shield"], ["remoteArmor", "armor"], ["remoteHull", "hull"]];
  if (!kinds.some(([role]) => modulesFor(here, role).length)) return;
  const friends = friendsOf(contract, here, mother);
  for (const [role, layer] of kinds) {
    if (!modulesFor(here, role).length) continue;
    let worst = null;
    let worstValue = 1;
    let anyDamaged = false;
    for (const friend of friends) {
      const value = layers(friend)[layer];
      if (value < 0.999) anyDamaged = true;
      if (value < 0.9 && value < worstValue) {
        worst = friend;
        worstValue = value;
      }
    }
    if (!worst) {
      if (!anyDamaged) setRole(here, role, false);
      continue;
    }
    if (!isLocked(here, worst)) {
      lockOnce(here, worst);
      continue;
    }
    setRole(here, role, true, toInt(worst.itemID));
  }
}

function isLocked(here, entity) {
  return (space().getTargets(here.session) || []).map(Number).includes(toInt(entity.itemID));
}

// For Guard: the nearest ship (or the ship behind a drone) that has the mother or a wingman locked
// and that this pilot may attack. The current target is kept while it still qualifies.
function guardTarget(contract, here, mother) {
  const scene = here.scene;
  if (typeof scene.getTargetersForEntity !== "function" || !canFight(here)) return null;
  const friends = friendsOf(contract, here, mother);
  const ours = new Set([...friends.map((entity) => toInt(entity.itemID)), toInt(here.entity.itemID)]);
  const crewIDs = new Set(crew().forEmployer(contract.employerID).map((c) => toInt(c.botID)));
  crewIDs.add(toInt(contract.employerID));
  const combat = need("services/playerbots/playerBotCombatRuntime");
  const seen = new Map();
  for (const friend of friends) {
    for (const sourceID of scene.getTargetersForEntity(friend) || []) {
      let source = scene.getEntityByID(toInt(sourceID));
      if (!source) continue;
      if (String(source.kind || "").toLowerCase() !== "ship") {
        const controllerID = toInt(source.controllerID || source.controllerShipID || source.ownerShipID || source.droneControllerID);
        source = controllerID ? scene.getEntityByID(controllerID) || source : source;
      }
      const id = toInt(source.itemID);
      if (!id || ours.has(id) || seen.has(id)) continue;
      if (source.session && crewIDs.has(characterIDOf(source.session))) continue;
      seen.set(id, source);
    }
  }
  if (!seen.size) return null;
  const current = seen.get(toInt(contract.targetID));
  const allowed = (entity) => {
    try {
      const verdict = combat.authorizeFleetAttackTarget(here.bot, entity, scene);
      return Boolean(verdict && verdict.success === true);
    } catch (_) {
      return false;
    }
  };
  if (current && allowed(current)) return current;
  const sorted = [...seen.values()].sort((a, b) => distance(a, mother.entity) - distance(b, mother.entity));
  return sorted.find(allowed) || null;
}

// How far one weapon reaches with the charge it has loaded, from the fit's own dogma (skills,
// rigs, the hull's bonuses and the charge): a turret's optimal plus half its falloff, a
// launcher's missile velocity times flight time. Cached a few seconds per module and charge.
const reachCache = new Map();
function weaponReach(here, weapon) {
  const fitting = need("services/fitting/liveFittingState");
  const hullID = toInt(here.entity.itemID);
  const hull = items().findItemById(hullID);
  const ownerID = toInt(hull && hull.ownerID) || toInt(here.bot.characterID);
  const charge = fitting.getLoadedChargeByFlag(ownerID, hullID, weapon.flagID);
  const key = `${weapon.moduleID}:${toInt(charge && charge.typeID)}`;
  const cached = reachCache.get(key);
  if (cached && cached.until > Date.now()) return cached.reach;
  let reach = 0;
  try {
    const dogma = need("space/combat/weaponDogma");
    const snapshot = dogma.buildWeaponModuleSnapshot({
      characterID: toInt(here.bot.characterID), shipItem: hull, moduleItem: items().findItemById(weapon.moduleID), chargeItem: charge,
    });
    if (snapshot && dogma.isMissileWeaponFamily(snapshot.family)) {
      const attributes = snapshot.chargeAttributes || {};
      reach = (Number(attributes[37]) || 0) * (Number(attributes[281]) || 0) / 1000;
    } else if (snapshot) {
      reach = (Number(snapshot.optimalRange) || 0) + (Number(snapshot.falloff) || 0) / 2;
    }
  } catch (_) {
    reach = 0;
  }
  if (!(reach > 0)) {
    // the type's own range when the fit's dogma cannot be read
    reach = (Number(fitting.getTypeAttributeValue(weapon.typeID, "maxRange")) || 0)
      + (Number(fitting.getTypeAttributeValue(weapon.typeID, "falloff")) || 0) / 2;
  }
  reachCache.set(key, { until: Date.now() + 5000, reach });
  return reach;
}

// How far from a target the pilot fights: inside what the shortest-reaching weapon reaches with its
// loaded charge, and inside the ship's lock range. A ship with only drones fights at the
// engageRange setting.
// A pilot can fight with a weapon fitted, or with drones out or in the drone bay.
function canFight(here) {
  if (weaponsOf(here).length || controlledDrones(here).length) return true;
  return (items().listContainerItems(null, toInt(here.entity.itemID), 87) || []).some((item) => toInt(item.categoryID) === 18);
}

function engageDistance(here) {
  const fallback = settings().number("engageRange", 15000);
  let best = 0;
  for (const weapon of weaponsOf(here)) {
    const reach = weaponReach(here, weapon);
    if (reach > 0 && (!best || reach < best)) best = reach;
  }
  const lock = Number(here.entity.maxTargetRange) || 0;
  let range = best ? best * 0.85 : fallback;
  if (lock > 0) range = Math.min(range, lock * 0.9);
  return Math.max(500, Math.round(range));
}

// Orbits a target at a range unless already orbiting it at about that range.
function orbitOnce(here, entity, range) {
  const targetID = toInt(entity.itemID);
  if (here.entity.mode === "ORBIT" && toInt(here.entity.targetEntityID) === targetID
    && Math.abs((Number(here.entity.orbitDistance) || 0) - range) < 250) return;
  try {
    space().orbit(here.session, targetID, range);
  } catch (_) {
    approachOnce(here, entity, range);
  }
}

function engage(here, target) {
  const range = engageDistance(here);
  const gap = distance(here.entity, target);
  const orbiting = here.entity.mode === "ORBIT" && toInt(here.entity.targetEntityID) === toInt(target.itemID);
  if (here.entity.mode !== "WARP") {
    // Closer than about the fighting range the pilot orbits, and further out it closes in first.
    // An orbit already flying holds until the target pulls well away.
    if (settings().flag("orbitInCombat", true) && gap <= range * (orbiting ? 1.8 : 1.25)) orbitOnce(here, target, range);
    else approachOnce(here, target, range);
  }
  // Propulsion closes the gap, and keeps the orbit fast while the capacitor holds.
  setRole(here, "prop", gap > range + 3000 || (orbiting && capacitorOf(here.entity) > 0.3));
  smartbombs(here, target);
  if (!isLocked(here, target)) {
    lockOnce(here, target);
    return;
  }
  setRole(here, "weapon", true, toInt(target.itemID));
  setRole(here, "tackle", true, toInt(target.itemID));
  engageDrones(here, target);
}

// Smartbombs go off only while the target is inside their blast and every other ship or drone in
// it is one the pilot may attack, so they never touch the mother, the crew or a bystander.
function smartbombs(here, target) {
  const bombs = modulesFor(here, "smartbomb");
  if (!bombs.length) return;
  const fitting = need("services/fitting/liveFittingState");
  const blast = Math.min(...bombs.map((bomb) => Number(fitting.getTypeAttributeValue(bomb.typeID, "empFieldRange")) || 0));
  const clear = blast > 0 && distance(here.entity, target) < blast && blastIsClear(here, blast);
  setRole(here, "smartbomb", clear);
}

function blastIsClear(here, blast) {
  const combat = need("services/playerbots/playerBotCombatRuntime");
  const entities = here.scene.dynamicEntities && typeof here.scene.dynamicEntities.values === "function"
    ? here.scene.dynamicEntities.values() : [];
  for (const entity of entities) {
    if (!entity || entity === here.entity) continue;
    const kind = String(entity.kind || "").toLowerCase();
    if (kind !== "ship" && kind !== "drone" && kind !== "fighter") continue;
    if (distance(here.entity, entity) > blast + 500) continue;
    try {
      const verdict = combat.authorizeFleetAttackTarget(here.bot, entity, here.scene);
      if (!verdict || verdict.success !== true) return false;
    } catch (_) {
      return false;
    }
  }
  return true;
}

function controlledDrones(here) {
  try {
    return need("services/playerbots/playerBotCombatRuntime").getControlledDrones(here.scene, toInt(here.entity.itemID)) || [];
  } catch (_) {
    return [];
  }
}

function engageDrones(here, target) {
  const drones = need("services/drone/droneRuntime");
  let inSpace = controlledDrones(here);
  const launches = dronesToLaunch(here, inSpace);
  if (launches.length && every(`drones:${toInt(here.bot.characterID)}`, 3000)) {
    try {
      const result = drones.launchDronesForSession(here.session, launches);
      if (!result || result.success === false) host.log(`wingman ${toInt(here.bot.characterID)}: drone launch ${JSON.stringify(launches)} refused (${result && (result.errorMsg || result.message) || "no answer"})`);
    } catch (error) {
      host.log(`wingman ${toInt(here.bot.characterID)}: drone launch ${JSON.stringify(launches)} failed: ${error && error.message || error}`);
      return;
    }
    inSpace = controlledDrones(here);
  }
  const idle = inSpace.filter((drone) => toInt(drone.droneTargetID || drone.targetID) !== toInt(target.itemID)).map((drone) => toInt(drone.itemID));
  if (idle.length) {
    try { drones.commandEngage(here.session, idle, toInt(target.itemID)); } catch (_) { /* next tick */ }
  }
}

// [itemID, quantity] pairs that fill the drones in space up to five and the hull's bandwidth.
// The bay may hold stacks (a stack of three Hobgoblins is one item), so quantities are counted.
const MAX_ACTIVE_DRONES = 5;
function dronesToLaunch(here, inSpace) {
  const fitting = need("services/fitting/liveFittingState");
  const perDrone = (typeID) => Number(fitting.getTypeAttributeValue(toInt(typeID), "droneBandwidthUsed")) || 0;
  let room = MAX_ACTIVE_DRONES - inSpace.length;
  let bandwidth = (Number(fitting.getTypeAttributeValue(toInt(here.entity.typeID), "droneBandwidth")) || 0)
    - inSpace.reduce((sum, drone) => sum + perDrone(drone.typeID), 0);
  const out = [];
  const bay = (items().listContainerItems(null, toInt(here.entity.itemID), 87) || []).filter((item) => toInt(item.categoryID) === 18);
  for (const stack of bay) {
    if (room <= 0) break;
    const per = perDrone(stack.typeID);
    const count = toInt(stack.singleton) === 1 ? 1 : Math.max(1, toInt(stack.stacksize ?? stack.quantity));
    const fits = per > 0 ? Math.floor(bandwidth / per + 1e-6) : room;
    const n = Math.min(count, room, fits);
    if (n <= 0) continue;
    out.push([toInt(stack.itemID), n]);
    room -= n;
    bandwidth -= n * per;
  }
  return out;
}

// True while drones are still on their way home.
function recallDrones(here) {
  const inSpace = controlledDrones(here);
  if (!inSpace.length) return false;
  try {
    need("services/drone/droneRuntime").commandReturnBay(here.session, inSpace.map((drone) => toInt(drone.itemID)));
  } catch (_) {
    return false;
  }
  return true;
}

// Stops weapons and tackle, and with work true also mining, salvaging and tractor beams, so a
// new order starts clean. Repairs and remote repairs carry on under their own rules.
function ceaseFire(botID, work = false) {
  const here = botInSpace(botID);
  if (!here || !here.entity) return;
  if (!activeEffects(here).size) return;
  const roles = work
    ? ["weapon", "tackle", "smartbomb", "combat", "damageControl", "assaultDamageControl", "mining", "gas", "salvager", "cutter", "tractor", "compressor"]
    : ["weapon", "tackle", "smartbomb"];
  for (const role of roles) setRole(here, role, false);
  overheatRole(here, null, false);
}

function lockOnce(here, entity) {
  const id = toInt(entity && entity.itemID);
  if (id && every(`lock:${toInt(here.bot.characterID)}:${id}`, 3000)) botSpace().lockTarget(here.bot, id);
}

function minRange(modules, fallback) {
  const fitting = need("services/fitting/liveFittingState");
  let best = 0;
  for (const module of modules) {
    const reach = Number(fitting.getTypeAttributeValue(module.typeID, "maxRange")) || 0;
    if (reach > 0 && (!best || reach < best)) best = reach;
  }
  return best || fallback;
}

// ---------------------------------------------------------------------------
// Charges. A player's client reloads an empty gun from cargo by itself, and a bot has no client,
// so the pilot reloads here through the stock LoadAmmo call. An empty gun, launcher, capacitor
// booster or command burst takes a fresh load of the charge it last had, a burned-out crystal is
// swapped for a sound one, and a half-empty module is topped up between fights. Mining lasers take
// the crystal that suits the rock in front of them (mineTick).

const CHARGE_CATEGORY = 8;
const unitsOf = (item) => Math.max(0, toInt(item && (item.stacksize ?? item.quantity)));

function dogmaService() {
  return new (need("services/dogma/dogmaService"))();
}

function takesCharges(typeID) {
  // A field assembler names charge groups so that blueprints can be dropped on it, but it fires
  // nothing, so a pilot never loads it or reports it dry.
  const field = fieldModulesMod();
  try {
    if (field && (field.kindOf(toInt(typeID)) || field.processingOf(toInt(typeID)))) return false;
  } catch (_) {
    // Field Assemblers could not judge the type; the fitting state below still does
  }
  try {
    return need("services/fitting/liveFittingState").getModuleChargeGroupIDs(toInt(typeID)).size > 0;
  } catch (_) {
    return false;
  }
}

function hullOwnerID(here) {
  const hull = items().findItemById(toInt(here.entity.itemID));
  return toInt(hull && hull.ownerID) || toInt(here.bot.characterID);
}

function loadedCharge(here, module) {
  return need("services/fitting/liveFittingState").getLoadedChargeByFlag(hullOwnerID(here), toInt(here.entity.itemID), module.flagID);
}

// Charges in the ship's own holds, one entry per stack.
function heldCharges(hullID) {
  return (items().listContainerItems(null, toInt(hullID)) || [])
    .filter((item) => item && isHoldFlag(item.flagID) && toInt(item.categoryID) === CHARGE_CATEGORY && unitsOf(item) > 0);
}

function crystalBurnedOut(item) {
  if (!item) return false;
  const fitting = need("services/fitting/liveFittingState");
  const typeID = toInt(item.typeID);
  if (!(Number(fitting.getTypeAttributeValue(typeID, "crystalsGetDamaged")) > 0)) return false;
  const hp = Number(fitting.getTypeAttributeValue(typeID, "hp")) || 0;
  return hp > 0 && (Number(item.moduleState && item.moduleState.damage) || 0) >= hp;
}

function reloadPending(module) {
  if ((throttles.get(`reload:${module.moduleID}`) || 0) > Date.now()) return true;
  try {
    return Boolean(dogmaService()._getPendingModuleReload(module.moduleID));
  } catch (_) {
    return false;
  }
}

function loadCharge(here, module, stackID) {
  const hullID = toInt(here.entity.itemID);
  const reloadMs = Number(need("services/fitting/liveFittingState").getTypeAttributeValue(module.typeID, "reloadTime")) || 10000;
  try {
    dogmaService().Handle_LoadAmmo([hullID, [module.moduleID], [toInt(stackID)], hullID], here.session);
    // The module cannot be switched on again until the reload is done.
    throttles.set(`module:${module.moduleID}`, Date.now() + reloadMs + 500);
    throttles.set(`reload:${module.moduleID}`, Date.now() + reloadMs + 1500);
    return true;
  } catch (error) {
    note(toInt(here.bot.characterID), `could not load ${typeName(module.typeID)}: ${error && error.message || error}`);
    throttles.set(`reload:${module.moduleID}`, Date.now() + 10000);
    return false;
  }
}

function unloadCharge(here, module) {
  const hullID = toInt(here.entity.itemID);
  try {
    dogmaService().Handle_UnloadAmmo([hullID, [module.moduleID], hullID], here.session);
    return true;
  } catch (error) {
    note(toInt(here.bot.characterID), `could not unload ${typeName(module.typeID)}: ${error && error.message || error}`);
    return false;
  }
}

function chargeTick(contract, here, fighting) {
  const botID = toInt(contract.botID);
  if (!every(`charges:${botID}`, 2000)) return;
  const fitting = need("services/fitting/liveFittingState");
  const fit = fitOf(here);
  const lasers = new Set([...(fit.mining || []), ...(fit.gas || [])].map((module) => module.moduleID));
  const held = heldCharges(toInt(here.entity.itemID));
  const active = activeEffects(here);
  const remembered = contract.ammoTypes || {};
  for (const module of fit.all) {
    if (lasers.has(module.moduleID) || !takesCharges(module.typeID) || reloadPending(module)) continue;
    const loaded = loadedCharge(here, module);
    const count = unitsOf(loaded);
    const burned = crystalBurnedOut(loaded);
    if (loaded && count > 0 && !burned) {
      // A half-empty module is topped up between fights, from the same charge.
      if (fighting || active.has(module.moduleID)) continue;
      const capacity = Number(fitting.getModuleChargeCapacity(module.typeID, toInt(loaded.typeID))) || 0;
      if (!(capacity > 1) || count >= capacity * 0.5) continue;
      const same = held.find((stack) => toInt(stack.typeID) === toInt(loaded.typeID) && !crystalBurnedOut(stack));
      if (same) loadCharge(here, module, same.itemID);
      continue;
    }
    const wanted = toInt(loaded && loaded.typeID) || toInt(remembered[module.moduleID]);
    const usable = held.filter((stack) => fitting.isChargeCompatibleWithModule(module.typeID, toInt(stack.typeID)) && !crystalBurnedOut(stack));
    const pick = usable.find((stack) => toInt(stack.typeID) === wanted)
      || usable.sort((a, b) => unitsOf(b) - unitsOf(a))[0];
    if (!pick) {
      if (fighting && every(`dry:${module.moduleID}`, 600000)) {
        notify(contract.employerID, `${botName(botID)} has no charges left for the ${typeName(module.typeID)}.`);
      }
      continue;
    }
    if (active.has(module.moduleID)) deactivate(here, module);
    if (burned) unloadCharge(here, module);
    loadCharge(here, module, pick.itemID);
  }
}

// A mining laser that takes crystals carries the one that suits the rock: a matching crystal from
// the holds goes in, and with none to hand a crystal that does not suit is taken out, so the laser
// mines without one. Returns true while a laser is changing its crystal.
function crystalFor(here, module, yieldTypeID) {
  if (!takesCharges(module.typeID) || reloadPending(module)) return reloadPending(module);
  const fitting = need("services/fitting/liveFittingState");
  const suits = (typeID) => {
    const list = toInt(fitting.getTypeAttributeValue(toInt(typeID), "specializationAsteroidTypeList"));
    if (!list || !yieldTypeID) return false;
    try {
      return need("services/inventory/typeListAuthority").matchesTypeList({ typeID: toInt(yieldTypeID) }, list) === true;
    } catch (_) {
      return false;
    }
  };
  const loaded = loadedCharge(here, module);
  if (loaded && unitsOf(loaded) > 0 && !crystalBurnedOut(loaded) && suits(loaded.typeID)) return false;
  const spare = heldCharges(toInt(here.entity.itemID)).find((stack) => fitting.isChargeCompatibleWithModule(module.typeID, toInt(stack.typeID))
    && !crystalBurnedOut(stack) && suits(stack.typeID));
  if (!loaded && !spare) return false;
  if (activeEffects(here).has(module.moduleID)) deactivate(here, module);
  if (spare) {
    if (loaded && (crystalBurnedOut(loaded) || toInt(loaded.typeID) === toInt(spare.typeID))) unloadCharge(here, module);
    loadCharge(here, module, spare.itemID);
  } else {
    unloadCharge(here, module);
    throttles.set(`module:${module.moduleID}`, Date.now() + 1500);
  }
  return true;
}

// At launch the pilot takes charges from the mother's fleet hangar, cargo or ammo hold into the
// ship's cargo: reloadsCarried full loads of what each gun, launcher, capacitor booster and command
// burst has loaded, and for each crystal laser one of every crystal the mother carries that it can
// use, as far as 60% of the cargo hold. Nothing is made, so a mother with no charges
// launches the ship with only what it already carries. Remembers each module's charge, so an empty
// module reloads what it had.
const MOTHER_CHARGE_FLAGS = [155, 5, 143];
function armFromMother(contract, hullID, motherID) {
  try {
    const fitting = need("services/fitting/liveFittingState");
    const hull = items().findItemById(hullID);
    if (!hull) return 0;
    const ownerID = toInt(hull.ownerID);
    const reloads = Math.max(0, toInt(settings().number("reloadsCarried", 8)));
    const modules = (fitting.getFittedModuleItems(ownerID, hullID) || []).filter((module) => takesCharges(module.typeID));
    if (!modules.length) return 0;
    const ammoTypes = {};
    const want = new Map();
    const add = (typeID, count) => want.set(typeID, (want.get(typeID) || 0) + count);
    const motherStacks = MOTHER_CHARGE_FLAGS.flatMap((flag) => items().listContainerItems(null, motherID, flag) || [])
      .filter((item) => toInt(item.categoryID) === CHARGE_CATEGORY && unitsOf(item) > 0 && !crystalBurnedOut(item));
    for (const module of modules) {
      const loaded = fitting.getLoadedChargeByFlag(ownerID, hullID, module.flagID);
      const laser = fitting.typeHasEffectName(toInt(module.typeID), "miningLaser") === true;
      if (laser) {
        // One spare of each crystal type, the loaded one's included.
        const types = new Set(loaded ? [toInt(loaded.typeID)] : []);
        for (const stack of motherStacks) {
          if (fitting.isChargeCompatibleWithModule(module.typeID, toInt(stack.typeID))) types.add(toInt(stack.typeID));
        }
        for (const typeID of types) add(typeID, 1);
        continue;
      }
      // An empty gun takes the charge it can use that the mother carries most of, or the one
      // the pilot last remembered for it.
      let typeID = toInt(loaded && loaded.typeID);
      if (!typeID) {
        const remembered = toInt((contract.ammoTypes || {})[toInt(module.itemID)]);
        const usable = motherStacks.filter((stack) => fitting.isChargeCompatibleWithModule(module.typeID, toInt(stack.typeID)));
        const pick = usable.find((stack) => toInt(stack.typeID) === remembered)
          || usable.sort((a, b) => unitsOf(b) - unitsOf(a))[0];
        typeID = toInt(pick && pick.typeID);
      }
      if (!typeID) continue;
      ammoTypes[toInt(module.itemID)] = typeID;
      const capacity = Number(fitting.getModuleChargeCapacity(module.typeID, typeID)) || 0;
      // One load for the gun itself when it is empty, and the reloads on top.
      if (capacity > 0) add(typeID, capacity * (reloads + (loaded ? 0 : 1)));
    }
    crew().update(toInt(contract.botID), { ammoTypes });
    const cargoCapacity = Number((typeOf(hull.typeID) || {}).capacity) || 0;
    const cargoNow = (items().listContainerItems(null, hullID, CARGO_FLAG) || []).reduce((sum, stack) => sum + stackVolume(stack), 0);
    let room = cargoCapacity * 0.6 - cargoNow;
    let moved = 0;
    // With Holds and Bays installed, charges go into a bay of the ship that takes them (an Ammo
    // Hold) while it has room, and only then into cargo.
    const holds = holdsMod();
    const bayFor = (typeID) => {
      if (!holds) return null;
      try {
        return (holds.route(hull, typeID, { characterID: ownerID, cargo: false }) || [])[0] || null;
      } catch (_) {
        return null;
      }
    };
    for (const [typeID, count] of want) {
      const have = heldCharges(hullID).filter((stack) => toInt(stack.typeID) === typeID).reduce((sum, stack) => sum + unitsOf(stack), 0);
      let short = count - have;
      const volume = Number((typeOf(typeID) || {}).volume) || 0.01;
      for (const stack of motherStacks) {
        if (short <= 0) break;
        if (toInt(stack.typeID) !== typeID) continue;
        const bay = bayFor(typeID);
        const toBay = Boolean(bay) && (Number(bay.free) || 0) >= volume;
        const space = toBay ? Number(bay.free) : room;
        if (space < volume) break;
        const fresh = items().findItemById(toInt(stack.itemID));
        const take = Math.min(short, unitsOf(fresh), Math.floor(space / volume + 1e-6));
        if (take <= 0) continue;
        const result = items().transferItemToOwnerLocation(toInt(stack.itemID), ownerID, hullID, toBay ? toInt(bay.flag) : CARGO_FLAG, take);
        if (!result || result.success === false) {
          note(toInt(contract.botID), `could not take charges from stack ${stack.itemID}: ${result && result.errorMsg}`);
          continue;
        }
        tellPlayer(contract.employerID, result);
        short -= take;
        if (!toBay) room -= take * volume;
        moved += take;
      }
    }
    return moved;
  } catch (error) {
    note(toInt(contract.botID), `arming failed: ${error && error.message || error}`);
    return 0;
  }
}

// ---------------------------------------------------------------------------
// Compression. When the mother or the pilot's own ship runs a compressor, the pilot compresses
// the ore, ice and gas it gathered before it unloads, through the stock in-space compression call
// (inSpaceCompressionMgr.CompressItemInSpace), which asks for a fleet member within the
// compressor's range, as it would of a player.
function compressGathered(contract, here, mother) {
  if (!settings().flag("compressBeforeUnloading", true)) return 0;
  const facilities = [mother && mother.entity, here.entity].filter((entity) => {
    try {
      const lists = space().resolveCompressionFacilityTypelistsForEntity(entity);
      return Array.isArray(lists) && lists.length > 0;
    } catch (_) {
      return false;
    }
  });
  if (!facilities.length) return 0;
  const keep = new Set((contract.launchStock || []).map((id) => toInt(id)));
  const stacks = (items().listContainerItems(null, toInt(here.entity.itemID)) || [])
    .filter((item) => item && isHoldFlag(item.flagID) && !keep.has(toInt(item.itemID)) && toInt(item.categoryID) !== CHARGE_CATEGORY);
  let Service = null;
  try {
    Service = need("services/mining/inSpaceCompressionMgrService");
  } catch (_) {
    return 0;
  }
  let compressed = 0;
  for (const item of stacks) {
    for (const facility of facilities) {
      try {
        const result = new Service().Handle_CompressItemInSpace([toInt(item.itemID), toInt(facility.itemID)], here.session);
        if (result) {
          compressed += 1;
          break;
        }
      } catch (_) {
        // not a type this compressor takes
      }
    }
  }
  return compressed;
}

// A work order that cannot go on: the pilot follows again and the player is told why.
function giveUpWork(contract, text) {
  crew().update(toInt(contract.botID), { order: "follow", targetID: 0, workTargetID: 0, unloading: false });
  ceaseFire(toInt(contract.botID), true);
  notify(contract.employerID, text);
}

// ---------------------------------------------------------------------------
// Mining: the nearest asteroid, ice or gas cloud within workRange of the mother that the fitted
// equipment can work, until the hold is nearly full; then home to unload, then out again.

function laserKind(module) {
  if (module.effectName === "miningClouds") return "gas";
  return /\bice\b/i.test(typeName(module.typeID)) ? "ice" : "ore";
}

function mineableLeft(scene, entity) {
  try {
    const state = need("services/mining/miningRuntimeState").getMineableState(scene, toInt(entity.itemID));
    return state && toInt(state.remainingQuantity) > 0 ? state : null;
  } catch (_) {
    return null;
  }
}

function pickRock(here, site, lasers) {
  const kinds = new Set(lasers.map(laserKind));
  const reach = settings().number("workRange", 30000);
  let entries = [];
  try {
    entries = need("services/mining/miningNpcOperations").resolveAvailableMineableTargetEntries(here.scene, null, site, { localGridOnly: true }) || [];
  } catch (error) {
    note(toInt(here.bot.characterID), `mineable lookup failed: ${error && error.message}`);
  }
  let best = null;
  let bestGap = Number.POSITIVE_INFINITY;
  for (const entry of entries) {
    if (!entry || !entry.entity || !entry.state || !kinds.has(entry.state.yieldKind)) continue;
    if (distance(entry.entity, site) > reach) continue;
    const gap = distance(here.entity, entry.entity);
    if (gap < bestGap) {
      best = entry;
      bestGap = gap;
    }
  }
  return best;
}

function holdFull(here, yieldTypeID) {
  try {
    const snapshot = need("services/mining/miningRuntime")._testing.getPlayerShipStorageSnapshot(here.entity);
    if (!snapshot || !snapshot.resourceState) return false;
    const holds = need("services/mining/miningInventory");
    const flag = (yieldTypeID && holds.getPreferredMiningHoldFlagForType(snapshot.resourceState, toInt(yieldTypeID))) || CARGO_FLAG;
    const capacity = flag === CARGO_FLAG
      ? Number(snapshot.resourceState.cargoCapacity) || 0
      : Number(holds.getShipHoldCapacityByFlag(snapshot.resourceState, flag)) || 0;
    const used = Number(snapshot.usedByFlag && snapshot.usedByFlag.get(flag)) || 0;
    return capacity > 0 && capacity - used < capacity * 0.08;
  } catch (_) {
    return false;
  }
}

// site: the ship the work centres on (the mother, or the player's own ship under a crew helm).
function mineTick(contract, here, mother, gap, site = mother.entity) {
  const botID = toInt(contract.botID);
  const lasers = [...modulesFor(here, "mining"), ...modulesFor(here, "gas")];
  if (!lasers.length) {
    giveUpWork(contract, `${botName(botID)}'s ship has no mining equipment fitted, so they are following you.`);
    return;
  }
  let rock = toInt(contract.workTargetID) ? here.scene.getEntityByID(toInt(contract.workTargetID)) : null;
  let rockState = rock ? mineableLeft(here.scene, rock) : null;
  if (contract.unloading || holdFull(here, rockState && rockState.yieldTypeID)) {
    goUnload(contract, here, mother, gap);
    return;
  }
  if (!rockState) {
    // undefined while the scan waits its turn, null when the scan found nothing
    const pick = every(`scan:${botID}`, 3000) ? (pickRock(here, site, lasers) || null) : undefined;
    rock = pick && pick.entity;
    rockState = pick && pick.state;
    if (toInt(rock && rock.itemID) !== toInt(contract.workTargetID)) crew().update(botID, { workTargetID: toInt(rock && rock.itemID) });
    if (!rock) {
      setRole(here, "mining", false);
      setRole(here, "gas", false);
      if (pick === null && every(`nowork:${botID}`, 300000)) notify(contract.employerID, `${botName(botID)} can find nothing to mine near you and is staying close until there is.`);
      keepNear(here, site, settings().number("followRange", 1500), site === mother.entity ? gap : distance(here.entity, site));
      return;
    }
  }
  const usable = lasers.filter((module) => laserKind(module) === rockState.yieldKind);
  const reach = minRange(usable, 10000);
  const away = distance(here.entity, rock);
  setRole(here, "prop", away > reach + 5000);
  if (here.entity.mode !== "WARP") approachOnce(here, rock, Math.max(500, Math.round(reach * 0.5)));
  if (away > reach) return;
  if (!isLocked(here, rock)) {
    lockOnce(here, rock);
    return;
  }
  setRole(here, "compressor", true);
  const active = activeEffects(here);
  for (const module of usable) {
    // A laser changing its crystal for this rock waits for the reload.
    if (rockState.yieldKind === "ore" && crystalFor(here, module, rockState.yieldTypeID)) continue;
    const effect = active.get(module.moduleID);
    if (effect && toInt(effect.targetID) === toInt(rock.itemID)) continue;
    if (effect) deactivate(here, module);
    else activate(here, module, toInt(rock.itemID));
  }
}

// ---------------------------------------------------------------------------
// Salvage and Loot: wrecks and loot containers within workRange of the mother. Loot takes what is
// inside; Salvage loots first and then runs the salvagers. Tractor beams pull a wreck in when one
// is fitted. Only wrecks the crew may take from are touched: NPC wrecks and the wrecks of the
// employer, the crew and the fleet.

const botInventory = () => need("services/playerbots/playerBotInventoryRuntime");
const lootSkipped = new Map();

function hasLoot(entity) {
  const id = toInt(entity.itemID);
  if ((items().listContainerItems(null, id) || []).length) return true;
  try {
    return (need("space/npc/nativeNpcStore").listNativeWreckItemsForWreck(id) || []).length > 0;
  } catch (_) {
    return false;
  }
}

function mayTakeFrom(contract, entity) {
  if (entity.nativeNpcWreck === true) return true;
  const record = items().findItemById(toInt(entity.itemID));
  const owner = toInt(record && record.ownerID);
  if (!owner) return true;
  const employerID = toInt(contract.employerID);
  if (owner === employerID) return entity.kind === "wreck";
  if (crew().get(owner) && toInt(crew().get(owner).employerID) === employerID) return true;
  try {
    const fleets = need("services/fleets/fleetRuntime");
    const mine = fleets.getFleetForCharacter(employerID);
    const theirs = fleets.getFleetForCharacter(owner);
    if (mine && theirs && mine.fleetID === theirs.fleetID) return true;
  } catch (_) {
    // no fleets
  }
  // Another pilot's wreck or can; an owner with no character record is an NPC.
  return !characters().getCharacterRecord(owner);
}

function salvageable(entity) {
  if (entity.kind !== "wreck" && entity.nativeNpcWreck !== true) return false;
  try {
    return need("space/modules/salvagerRuntime").isSalvageableTarget(entity) === true;
  } catch (_) {
    return false;
  }
}

// With Salvage and Reclamation installed: a wreck with hull left for a cutter to work. Panels and
// cut-away wrecks are not.
function cuttable(entity) {
  const salvage = salvageMod();
  if (!salvage || !entity) return false;
  try {
    const record = salvage.cuttableRecordOf(entity);
    return Boolean(record) && Number(salvage.hullLeftShare(record)) > 0;
  } catch (_) {
    return false;
  }
}

function isPanel(entity) {
  const salvage = salvageMod();
  try {
    return Boolean(salvage && entity && salvage.isPanelEntity(entity));
  } catch (_) {
    return false;
  }
}

// What a pilot's ship can do to a wreck: { salvager, cutter }.
function wreckTools(here) {
  return { salvager: modulesFor(here, "salvager").length > 0, cutter: modulesFor(here, "cutter").length > 0 };
}

// Whether another crew member out on the same salvage work carries a cutter. Salvaging a wreck
// takes it out of space, so a pilot with only salvagers leaves a wreck with hull on it to the
// cutter and takes the panels that come off it.
function crewCuts(contract) {
  return crew().forEmployer(contract.employerID).some((other) => toInt(other.botID) !== toInt(contract.botID)
    && other.state === "flying" && other.order === "salvage" && other.cutter === true);
}

// What a pilot does with a wreck or can: loot it, cut it (a cutter with hull left on it), or
// salvage it (a salvager, a wreck no crew cutter wants, or a panel).
function wreckWork(contract, entity, salvaging, tools = { salvager: true, cutter: false }) {
  if (!entity || entity.destroyed === true) return null;
  if (entity.kind !== "wreck" && entity.kind !== "container" && entity.nativeNpcWreck !== true) return null;
  if (!mayTakeFrom(contract, entity)) return null;
  const loot = (lootSkipped.get(toInt(entity.itemID)) || 0) < Date.now() && hasLoot(entity);
  let cut = false;
  let salvage = false;
  if (salvaging) {
    const hull = cuttable(entity);
    if (hull && tools.cutter) cut = true;
    else if (tools.salvager && salvageable(entity) && !(hull && crewCuts(contract))) salvage = true;
  }
  return loot || cut || salvage ? { loot, cut, salvage } : null;
}

// The nearest hull panel within reach that the pilot may take, for the salvagers to work while
// the cutter is on the wreck.
function nearestPanel(contract, here, reach) {
  const entities = here.scene.dynamicEntities && typeof here.scene.dynamicEntities.values === "function"
    ? here.scene.dynamicEntities.values() : [];
  let best = null;
  let bestGap = reach;
  for (const entity of entities) {
    if (!entity || entity.destroyed === true || !isPanel(entity)) continue;
    const gap = distance(here.entity, entity);
    if (gap > bestGap || !mayTakeFrom(contract, entity)) continue;
    best = entity;
    bestGap = gap;
  }
  return best;
}

function pickWreck(contract, here, site, salvaging) {
  const reach = settings().number("workRange", 30000);
  const entities = here.scene.dynamicEntities && typeof here.scene.dynamicEntities.values === "function"
    ? here.scene.dynamicEntities.values() : [];
  const tools = wreckTools(here);
  let best = null;
  let bestGap = Number.POSITIVE_INFINITY;
  for (const entity of entities) {
    if (!entity || (entity.kind !== "wreck" && entity.kind !== "container")) continue;
    if (distance(entity, site) > reach) continue;
    const gap = distance(here.entity, entity);
    if (gap >= bestGap || !wreckWork(contract, entity, salvaging, tools)) continue;
    best = entity;
    bestGap = gap;
  }
  return best;
}

function cargoNearlyFull(here) {
  try {
    return Number(botInventory().getCargoBayFree(here.bot)) < 10;
  } catch (_) {
    return false;
  }
}

function wreckTick(contract, here, mother, gap, site = mother.entity) {
  const botID = toInt(contract.botID);
  const salvaging = contract.order === "salvage";
  const tools = wreckTools(here);
  if (salvaging && Boolean(contract.cutter) !== tools.cutter) crew().update(botID, { cutter: tools.cutter });
  if (contract.unloading || cargoNearlyFull(here)) {
    goUnload(contract, here, mother, gap);
    return;
  }
  let wreck = toInt(contract.workTargetID) ? here.scene.getEntityByID(toInt(contract.workTargetID)) : null;
  let work = wreckWork(contract, wreck, salvaging, tools);
  if (!work) {
    wreck = every(`scan:${botID}`, 3000) ? pickWreck(contract, here, site, salvaging) : null;
    work = wreckWork(contract, wreck, salvaging, tools);
    if (toInt(wreck && wreck.itemID) !== toInt(contract.workTargetID)) crew().update(botID, { workTargetID: toInt(wreck && wreck.itemID) });
    if (!work) {
      for (const role of ["salvager", "cutter", "tractor"]) setRole(here, role, false);
      keepNear(here, site, settings().number("followRange", 1500), site === mother.entity ? gap : distance(here.entity, site));
      return;
    }
  }
  const away = distance(here.entity, wreck);
  const tractors = modulesFor(here, "tractor");
  const tractorReach = minRange(tractors, 0);
  const salvageReach = minRange(modulesFor(here, "salvager"), 5000);
  const cutReach = minRange(modulesFor(here, "cutter"), 5000);
  const close = work.loot ? LOOT_RANGE_METERS * 0.9 : work.cut ? cutReach * 0.9 : salvageReach * 0.9;
  if (here.entity.mode !== "WARP") approachOnce(here, wreck, Math.max(250, Math.round(Math.min(close, 1000))));
  setRole(here, "prop", away > close + 5000);

  const pull = tractors.length > 0 && away > close && away <= tractorReach && !work.cut;
  const inReach = (work.salvage && away <= salvageReach) || (work.cut && away <= cutReach);
  if ((pull || inReach) && !isLocked(here, wreck)) lockOnce(here, wreck);
  if (pull && isLocked(here, wreck)) setRole(here, "tractor", true, toInt(wreck.itemID));
  else if (away <= close) setRole(here, "tractor", false);

  if (work.loot) {
    if (away > LOOT_RANGE_METERS) return;
    const result = botInventory().loadFromContainer(here.bot, toInt(wreck.itemID));
    if (result && result.error) {
      if (result.error === "NO_CARGO_CAPACITY_OR_TRANSFER") {
        goUnload(contract, here, mother, gap);
      } else {
        note(botID, `could not loot ${wreck.itemID}: ${result.error}`);
        lootSkipped.set(toInt(wreck.itemID), Date.now() + 600000);
      }
    }
    settleIntoBays(contract, here);
    return;
  }
  if (work.cut) {
    // The cutter works the wreck down, and the salvagers take apart the panels that come off it
    // in the meantime. The containers it sheds are looted once the wreck is gone.
    if (away <= cutReach && isLocked(here, wreck)) setRole(here, "cutter", true, toInt(wreck.itemID));
    const panel = tools.salvager ? nearestPanel(contract, here, salvageReach) : null;
    if (!panel) {
      setRole(here, "salvager", false);
    } else if (!isLocked(here, panel)) {
      lockOnce(here, panel);
    } else {
      setRole(here, "salvager", true, toInt(panel.itemID));
    }
    return;
  }
  setRole(here, "cutter", false);
  if (work.salvage && away <= salvageReach && isLocked(here, wreck)) setRole(here, "salvager", true, toInt(wreck.itemID));
}

// With Holds and Bays installed: what the pilot looted into its cargo moves on to the bay of its
// own ship that takes it (a salvager's Salvage Hold, say), as Loot All does for a player.
function settleIntoBays(contract, here) {
  const holds = holdsMod();
  if (!holds) return;
  const hullID = toInt(here.entity.itemID);
  const hull = items().findItemById(hullID);
  if (!hull) return;
  const keep = new Set((contract.launchStock || []).map((id) => toInt(id)));
  for (const item of items().listContainerItems(null, hullID, CARGO_FLAG) || []) {
    if (!item || keep.has(toInt(item.itemID))) continue;
    let bay = null;
    try {
      const volume = stackVolume(item);
      bay = (holds.route(hull, toInt(item.typeID), { characterID: toInt(hull.ownerID), cargo: false }) || [])
        .find((entry) => (Number(entry.free) || 0) + 0.0001 >= volume);
    } catch (_) {
      bay = null;
    }
    if (!bay) continue;
    const result = items().transferItemToOwnerLocation(toInt(item.itemID), toInt(item.ownerID), hullID, toInt(bay.flag));
    if (!result || result.success === false) note(toInt(contract.botID), `could not move ${item.itemID} into the ${bay.name}: ${result && result.errorMsg}`);
  }
}

// ---------------------------------------------------------------------------
// Unloading what a pilot gathered into the mother ship's holds.

// Flags that are holds, as opposed to fitted slots, rigs, subsystems, the drone bay, the fighter
// bay, a field assembler's loaded blueprint and Data Storage.
function isHoldFlag(flagID) {
  const flag = toInt(flagID);
  if (flag >= 11 && flag <= 34) return false;
  if (flag >= 92 && flag <= 99) return false;
  if (flag >= 125 && flag <= 132) return false;
  return flag !== 87 && flag !== 158 && flag !== BAY_FLAG && flag !== FIELD_LOADED_FLAG && flag !== DATA_STORAGE_FLAG;
}

function holdItemIDs(hullID) {
  return (items().listContainerItems(null, toInt(hullID)) || [])
    .filter((item) => item && isHoldFlag(item.flagID))
    .map((item) => toInt(item.itemID));
}

function stackVolume(item) {
  const units = Number(item.stacksize ?? item.quantity ?? 1);
  return (Number((typeOf(item.typeID) || {}).volume) || 0) * (units > 0 ? units : 1);
}

// The mother's holds an item may go to, best first, with their free room: with Holds and Bays
// installed, the bays that take it in that mod's route order (a Salvage Hold for salvage, a
// Mineral Hold for minerals); then a mining hold that takes the item, the fleet hangar and cargo.
function motherHolds(motherItem, motherEntity, item) {
  const out = [];
  const motherID = toInt(motherItem.itemID);
  const holds = holdsMod();
  if (holds) {
    try {
      for (const entry of holds.route(motherItem, toInt(item.typeID), { characterID: toInt(motherItem.ownerID), cargo: false }) || []) {
        if (toInt(entry.flag)) out.push({ flag: toInt(entry.flag), free: Number(entry.free) || 0 });
      }
    } catch (_) {
      // Holds could not judge this ship; the ship's own holds below still take it
    }
  }
  const used = (flag) => (items().listContainerItems(null, motherID, flag) || []).reduce((sum, stack) => sum + stackVolume(stack), 0);
  let snapshot = null;
  try {
    snapshot = motherEntity ? need("services/mining/miningRuntime")._testing.getPlayerShipStorageSnapshot(motherEntity) : null;
  } catch (_) {
    snapshot = null;
  }
  if (!snapshot) {
    // A docked mother has no ball, so its holds come from the fitted ship itself.
    try {
      const resourceState = need("services/fitting/liveFittingState").buildShipResourceState(toInt(motherItem.ownerID), motherItem);
      if (resourceState) snapshot = { resourceState };
    } catch (_) {
      snapshot = null;
    }
  }
  if (snapshot && snapshot.resourceState) {
    try {
      const holds = need("services/mining/miningInventory");
      const flag = holds.getPreferredMiningHoldFlagForType(snapshot.resourceState, toInt(item.typeID));
      if (flag) out.push({ flag, free: (Number(holds.getShipHoldCapacityByFlag(snapshot.resourceState, flag)) || 0) - used(flag) });
    } catch (_) {
      // no mining holds
    }
  }
  const fitting = need("services/fitting/liveFittingState");
  const fleet = Number(fitting.getTypeAttributeValue(toInt(motherItem.typeID), "fleetHangarCapacity")) || 0;
  if (fleet > 0) out.push({ flag: FLEET_HANGAR_FLAG, free: fleet - used(FLEET_HANGAR_FLAG) });
  const cargo = Number(snapshot && snapshot.resourceState && snapshot.resourceState.cargoCapacity) || Number((typeOf(motherItem.typeID) || {}).capacity) || 0;
  out.push({ flag: CARGO_FLAG, free: cargo - used(CARGO_FLAG) });
  return out;
}

// Moves everything the ship gathered since launch into the mother. Returns the number of stacks
// moved, or -1 when the mother had room for none of them.
function unloadGathered(contract, hullID, motherEntity) {
  const keep = new Set((contract.launchStock || []).map((id) => toInt(id)));
  const stacks = (items().listContainerItems(null, toInt(hullID)) || [])
    .filter((item) => item && isHoldFlag(item.flagID) && !keep.has(toInt(item.itemID)));
  if (!stacks.length) return 0;
  const motherID = toInt(contract.motherID);
  const mother = items().findItemById(motherID);
  if (!mother) return -1;
  let moved = 0;
  let refused = 0;
  for (const item of stacks) {
    const volume = stackVolume(item);
    const hold = motherHolds(mother, motherEntity, item).find((entry) => entry.free + 0.0001 >= volume);
    if (!hold) {
      refused += 1;
      continue;
    }
    const result = items().transferItemToOwnerLocation(toInt(item.itemID), toInt(contract.employerID), motherID, hold.flag);
    if (!result || result.success === false) {
      note(toInt(contract.botID), `could not unload item ${item.itemID}: ${result && result.errorMsg}`);
      refused += 1;
      continue;
    }
    // The player's client hears of the stack arriving in its hold, or the hold looks empty
    // until the player relogs.
    tellPlayer(toInt(contract.employerID), result);
    stackWithLike(contract, toInt(item.itemID), motherID, hold.flag);
    moved += 1;
  }
  return moved === 0 && refused > 0 ? -1 : moved;
}

// An unloaded stack joins a stack of the same type already in that hold, as it does when a player
// drops one there, so three trips of Metal Scraps make one stack and not three.
function stackWithLike(contract, itemID, motherID, flag) {
  const store = items();
  if (typeof store.mergeItemStacks !== "function") return;
  const moved = store.findItemById(itemID);
  if (!moved || toInt(moved.singleton) === 1) return;
  const like = (store.listContainerItems(null, motherID, flag) || []).find((stack) => stack
    && toInt(stack.itemID) !== itemID
    && toInt(stack.typeID) === toInt(moved.typeID)
    && toInt(stack.ownerID) === toInt(moved.ownerID)
    && toInt(stack.singleton) !== 1);
  if (!like) return;
  const result = store.mergeItemStacks(itemID, toInt(like.itemID));
  if (!result || result.success === false) {
    note(toInt(contract.botID), `could not stack item ${itemID} with ${like.itemID}: ${result && result.errorMsg}`);
    return;
  }
  tellPlayer(toInt(contract.employerID), result);
}

function goUnload(contract, here, mother, gap) {
  const botID = toInt(contract.botID);
  if (!contract.unloading) {
    crew().update(botID, { unloading: true, workTargetID: 0 });
    for (const role of ["mining", "gas", "salvager", "cutter", "tractor"]) setRole(here, role, false);
  }
  if (gap > settings().number("storeRange", 2000)) {
    keepNear(here, mother.entity, 500, gap);
    return;
  }
  compressGathered(crew().get(botID), here, mother);
  const moved = unloadGathered(crew().get(botID), toInt(here.entity.itemID), mother.entity);
  crew().update(botID, { unloading: false });
  if (moved < 0) giveUpWork(contract, `${botName(botID)} could not unload because your holds are full, so they stopped work and are following you.`);
}

// The hold a returning pilot unloads into: the mother's fleet hangar when it has one, else its
// cargo hold.
const FLEET_HANGAR_FLAG = 155;
const CARGO_FLAG = 5;
function unloadFlag(motherTypeID) {
  try {
    const capacity = Number(need("services/fitting/liveFittingState").getTypeAttributeValue(toInt(motherTypeID), "fleetHangarCapacity"));
    return capacity > 0 ? FLEET_HANGAR_FLAG : CARGO_FLAG;
  } catch (_) {
    return CARGO_FLAG;
  }
}

// A ship in a maintenance bay may carry only what CCP's rule allows (charges, modules, drones and
// a few fuels), plus what the server keeps with the ship: ice products in its fuel bay and a
// blueprint loaded in a Field Assembler (services/inventory/shipMaintenanceBayInventory.js).
// Anything else the ship picked up while flying is carried across to the mother's hold before the
// ship goes in. Returns the number of stacks moved, or -1 when one could not be moved.
function unloadForBay(contract, hullID, motherID) {
  const rules = need("services/inventory/shipMaintenanceBayInventory");
  const check = rules.validateShipMaintenanceBayContents(items().listContainerItems(null, hullID) || []);
  if (check.success) return 0;
  const mother = items().findItemById(motherID);
  const fallback = unloadFlag(mother && mother.typeID);
  let moved = 0;
  for (const itemID of check.rejectedItemIDs || []) {
    const item = items().findItemById(itemID);
    const hold = item && mother ? motherHolds(mother, null, item).find((entry) => entry.free + 0.0001 >= stackVolume(item)) : null;
    const flag = hold ? hold.flag : fallback;
    const result = items().transferItemToOwnerLocation(itemID, toInt(contract.employerID), motherID, flag);
    if (!result || result.success === false) {
      note(toInt(contract.botID), `could not unload item ${itemID}: ${result && result.errorMsg}`);
      return -1;
    }
    tellPlayer(toInt(contract.employerID), result);
    stackWithLike(contract, toInt(itemID), motherID, flag);
    moved += 1;
  }
  return moved;
}

// Unloads what the bay will not take, ejects beside the mother ship, hands the hull back to the
// bay's owner, scoops it and takes the pod out of space. When the bay still refuses the ship, the
// pilot boards it again and keeps flying beside the mother.
function comeAboard(contract, here, mother) {
  const botID = toInt(contract.botID);
  const hullID = contract.state === "lost" ? 0 : toInt(here.entity.itemID);
  if (hullID) {
    const motherID = toInt(contract.motherID);
    // What the pilot mined or looted goes to the mother's holds first, where there is room,
    // compressed first when a compressor runs.
    compressGathered(contract, here, mother);
    unloadGathered(contract, hullID, mother.entity);
    if (unloadForBay(contract, hullID, motherID) < 0) {
      giveUpReturn(contract, `${botName(botID)} could not unload the ship's hold, so the ship cannot go into your bay.`);
      return;
    }
    const ejected = transitions().ejectSession(here.session);
    if (!ejected || ejected.success !== true) {
      note(botID, `could not leave the ship: ${ejected && ejected.errorMsg}`);
      return;
    }
    // The bay takes only a hull its pilot owns: the player's, or the helm's while a crew member
    // flies the mother. The helm hands everything back to the player with the mother.
    const hull = items().findItemById(hullID);
    const owner = motherOwnerID(contract);
    if (hull && toInt(hull.ownerID) !== owner) {
      const handed = items().transferItemToOwnerLocation(hullID, owner, toInt(hull.locationID), toInt(hull.flagID), null, { reownContents: true });
      if (!handed || handed.success === false) note(botID, `could not hand the hull back: ${handed && handed.errorMsg}`);
    }
    const scooped = eject().scoopShipIntoActiveShipMaintenanceBay(mother.session, hullID);
    if (!scooped || scooped.success !== true) {
      note(botID, `could not store hull ${hullID}: ${scooped && scooped.errorMsg}`);
      const pod = botInSpace(botID);
      const reboarded = pod && pod.session ? transitions().boardSpaceShip(pod.session, hullID) : null;
      if (reboarded && reboarded.success === true) {
        giveUpReturn(contract, `${botName(botID)} brought the ship home, but your bay would not take it, so they are flying beside you again.`);
      } else {
        note(botID, `could not board hull ${hullID} again: ${reboarded && reboarded.errorMsg}`);
        crew().update(botID, { state: "lost", order: "return", flyingHullID: 0, ballID: 0 });
        notify(contract.employerID, `${botName(botID)} brought the ship home, but your bay would not take it and it waits beside you without a pilot.`);
      }
      return;
    }
  }
  const pod = botInSpace(botID);
  if (pod && pod.session && pod.session._space) {
    space().detachSession(pod.session, { broadcast: true, lifecycleReason: "reverie-wingman-aboard" });
  }
  crew().update(botID, {
    state: "aboard",
    order: "",
    targetID: 0,
    flyingHullID: 0,
    ballID: 0,
    waiting: false,
    workTargetID: 0,
    unloading: false,
    launchStock: null,
    // A pilot who comes home in a pod keeps the assignment; Launch drops it when the hull is gone.
    hullID: hullID || toInt(contract.hullID),
  });
}

// A return that cannot finish: the pilot goes back to following, so the driver does not retry it
// every tick, and the player is told why.
function giveUpReturn(contract, text) {
  crew().update(toInt(contract.botID), { order: "follow", targetID: 0 });
  notify(contract.employerID, text);
}

// The stock item store tells no client about a move, so every move the player could be looking at
// (a stack leaving their ship, a hull arriving in their bay or hangar, ammo loaded from their
// holds) is told to the player's client here, or the window would keep showing the old state.
function tellPlayer(characterID, result) {
  const session = sessionFor(characterID);
  const changes = result && result.data && result.data.changes;
  if (!session || !Array.isArray(changes)) return;
  for (const change of changes) {
    if (!change || !change.item) continue;
    try {
      characters().syncInventoryItemForSession(session, change.item, change.previousData || {});
    } catch (error) {
      note(toInt(characterID), `could not tell the client about item ${change.item.itemID}: ${error && error.message}`);
    }
  }
}

// Messages for a player who was offline when they were sent (the helm docking the mother after a
// logoff), kept on globalThis so a reload keeps them, and shown a little after the player is back.
const heldMessages = globalThis.__reverieWingmenHeldMessages || (globalThis.__reverieWingmenHeldMessages = new Map());

function notify(characterID, text) {
  const session = sessionFor(characterID);
  if (!session || typeof session.sendNotification !== "function") {
    const held = heldMessages.get(toInt(characterID)) || { texts: [], seenAt: 0 };
    held.texts = [...held.texts, String(text)].slice(-5);
    held.seenAt = 0;
    heldMessages.set(toInt(characterID), held);
    return;
  }
  session.sendNotification("OnRemoteMessage", "clientID", ["CustomNotify", { type: "dict", entries: [["notify", String(text)]] }]);
}

function deliverHeldMessages() {
  for (const [characterID, held] of heldMessages) {
    const session = sessionFor(characterID);
    if (!session || !characterIDOf(session)) {
      held.seenAt = 0;
      continue;
    }
    if (!held.seenAt) held.seenAt = Date.now();
    // The client shows nothing while it is still loading into the game.
    if (Date.now() - held.seenAt < 10000) continue;
    heldMessages.delete(characterID);
    for (const text of held.texts) notify(characterID, text);
  }
}

// Bots the mod drives and that must stay in space: the connection planner keeps them attached.
function activeWork() {
  return crew().list()
    .filter((contract) => contract.state === "flying" || contract.state === "lost" || contract.state === "helm")
    .map((contract) => ({ characterID: toInt(contract.botID), kind: "reverie-wingman", status: "active" }));
}

module.exports = {
  bind, Refusal, addonPresent, state, hireable, hire, dismiss, assign, launch, order, tick, activeWork, describeContract,
  siteLaunchAnchor,
};
