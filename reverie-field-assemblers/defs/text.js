"use strict";

// Reverie's Field Assemblers and Deployables, the text players read: type descriptions, written
// in EVE's own voice (CLAUDE.md "Game text must read like EVE"). Modules follow CCP's pattern of a
// functional paragraph, then any operating rules as plain lines of their own. Numbers that the
// attributes tab already shows (fitting, cycle time, bay size, the build time multiplier) are not
// repeated here.

const pct = (share) => `${Math.round(Number(share) * 100)}%`;

function assembler(kind, { droneBay = false } = {}) {
  const reaction = kind.activity === "reaction";
  const paragraphs = [];
  if (reaction) {
    paragraphs.push(`A compact reactor that produces ${kind.builds} in space from a single loaded reaction formula, which is loaded into the module in the same way as a charge. Each reaction draws its input materials from the ship's holds and delivers the products to the ship's holds once the reaction is complete.`);
    paragraphs.push("A reaction takes longer in the field than it would in a refinery, and a formula is never used up however many reactions it runs. Deactivating the module before a reaction is complete cancels it and returns its materials to the holds they were taken from. If the ship has no room for the products, they are ejected in a container beside the ship.");
  } else {
    paragraphs.push(`Manufactures ${kind.builds} in space from a single loaded blueprint, which may be an original or a copy and is loaded into the module in the same way as a charge. Each job draws its materials from the ship's holds and delivers the finished product to the ship's holds once the job is complete.`);
    paragraphs.push("A job takes longer in the field than it would in a station, although the blueprint's material and time efficiency apply as normal, and a blueprint copy loses one run for each job. Deactivating the module before a job is complete cancels the job and returns its materials to the holds they were taken from. If the ship has no room for the finished product, it is ejected in a container beside the ship.");
  }
  if (droneBay) {
    paragraphs.push("The module houses a drone bay of its own and adds to the ship's drone bandwidth while it is fitted, so a ship that has no drone bay can launch and control the drones it builds.");
  }
  const loaded = reaction ? "formula" : "blueprint";
  const job = reaction ? "reaction" : "job";
  paragraphs.push([
    `A loaded ${loaded} cannot be unloaded or exchanged while a ${job} is in progress.`,
    "The module may remain active while the ship is in warp.",
  ].join("\n"));
  return paragraphs.join("\n\n");
}

function centrifuge(row, yieldShare) {
  return [
    `A compact ice refinery designed to be carried aboard a ship. Each cycle draws one unit of ice from the ice hold, mining hold or cargo hold and extracts ${pct(yieldShare)} of the isotopes it contains, which are delivered to the fuel bay, or to the cargo hold once the fuel bay is full.`,
    "The centrifuge recovers isotopes only, and the heavy water, liquid ozone and strontium clathrates are discarded with the waste slurry. It is therefore less efficient than a station refinery, although the pilot pays no station tax and does not have to leave the field.",
    "The centrifuge processes one unit of ice in the time an Ice Harvester II takes to cut one, and the Ice Harvesting skill and any ship bonus or upgrade that shortens an ice harvester's cycle shortens the centrifuge's cycle in the same way, so that one centrifuge keeps pace with one harvester.",
    [
      "When the module is deactivated, the current cycle is allowed to finish. If the cycle is interrupted in any other way, such as by docking, jumping or running out of capacitor, the ice being processed is lost.",
      "The module may remain active while the ship is in warp.",
    ].join("\n"),
  ].join("\n\n");
}

// withShipFuel: Reverie's Ship Fuel is installed, so the plant also cracks its fuel polymers.
function reprocessor(row, efficiency, volumePerCycleM3, { withShipFuel = false } = {}) {
  const paragraphs = [
    `A compact reprocessing plant for alloys, compounds and salvaged scrap. Each cycle draws up to ${volumePerCycleM3} m3 of a single alloy or kind of scrap from the ship's holds, beginning with the salvage hold, and breaks it down into minerals in the same way as a station's reprocessing plant.`,
    `The plant operates at ${pct(efficiency)} efficiency before the Scrapmetal Processing skill is applied, which is lower than a station can offer, although the pilot pays no station tax and does not have to leave the field. The recovered minerals are delivered to the mineral hold, or to the cargo hold once the mineral hold is full.`,
  ];
  if (withShipFuel) {
    paragraphs.push("The plant also cracks fuel polymers such as Serocin Hydrocarbonate into ship fuel at the same efficiency, taking them in whole portions as a station does, and delivers the fuel to the fuel bay, or to the cargo hold once the fuel bay is full.");
  }
  paragraphs.push([
    `When the module is deactivated, the current cycle is allowed to finish. If the cycle is interrupted in any other way, such as by docking, jumping or running out of capacitor, the ${withShipFuel ? "material" : "alloy"} being processed is returned to the hold it was taken from.`,
    "The module may remain active while the ship is in warp.",
  ].join("\n"));
  return paragraphs.join("\n\n");
}

// The paragraph a processing module adds when Reverie's Holds and Bays gives it a bay.
function processingBay(row) {
  return row.bay.kind === "fuel"
    ? "The module also provides a fuel bay of its own, which is added to the ship's fuel bay."
    : "The module also provides a mineral hold of its own, which is added to any mineral hold the ship already has.";
}

// withShipFuel: Reverie's Ship Fuel is installed, so the refinery burns its fuels as well.
const refinery = (withShipFuel = false) => [
  `Outer Ring Excavations designed the mobile field refinery for prospectors who work too far from a station to haul their ore home, and it has since become a common sight wherever capsuleers mine without a station to sell to. Once it has been deployed and has completed its activation process, the refinery draws ore, ice and salvaged alloys out of its own cargo bay a portion at a time and breaks them down into the minerals and products they contain, burning ${withShipFuel ? "isotopes or ship fuel" : "isotopes"} from the same bay while it works. A refinery that is fed ice recovers far more isotopes than it burns, so a capsuleer who keeps it supplied can leave it running for as long as the ice lasts.`,
  "",
  "Refines ore, ice, salvaged alloys and scrap at its owner's reprocessing skills.",
  withShipFuel
    ? "Burns isotopes of any kind or ship fuel from its cargo bay while it refines, and will not start without either.\nShip fuel lasts longer than isotopes in proportion to the energy it holds, and the least energetic fuel in the bay is burned first."
    : "Burns isotopes of any kind from its cargo bay while it refines, and will not start without them.",
  "",
  "Once launched into space a mobile field refinery takes one minute to activate, during which time it is extremely vulnerable to attack. If a fully activated refinery with high shields comes under attack, it will enter a 48 hour reinforcement period once damaged below 25% shield hitpoints, and it stops refining until the reinforcement ends.",
  "",
  "May not be deployed within 6km of another Mobile Depot or Mobile Field Refinery, 50km of Stargates, Stations or Upwell Structures, 40km of a Starbase, or within 75km of a Moon Mining Beacon.",
  "",
  "Automatically decays if abandoned for thirty days.",
].join("\n");
const REFINERY = refinery(false);

// The planetary deployables (catalog.js DEPLOYABLES, key "planetary"), one opening paragraph each.
const PLANETARY_OPENINGS = Object.freeze({
  basic: (fuel) => `When CONCORD retired the old starbase arrays, engineers of the Thukker Tribe bought up the hulls of the reprocessing arrays left behind and refitted them to process the raw planetary resources that prospectors now refine out of asteroid ore and ice. The Mobile Planetary Refinery does the work of a colony's basic industry facility in open space, and its owner only has to choose which schematic it runs. Once it has been deployed and has completed its activation process, the refinery draws raw resources from its own cargo bay one cycle at a time and processes them into basic commodities, burning ${fuel} from the same bay while it works.`,
  advanced: (fuel) => `The Thukker Tribe gave the hulls of the retired starbase reactor arrays the same treatment as the reprocessing arrays, and the Mobile Planetary Factory that came of the work does everything a colony's advanced industry facility can do. Its owner chooses a schematic, and once it has been deployed and has completed its activation process, the factory draws basic or refined commodities from its own cargo bay one cycle at a time and combines them into refined or specialized commodities, burning ${fuel} from the same bay while it works.`,
  hightech: (fuel) => `The Mobile High-Tech Assembly Plant is built inside the hull of a retired equipment assembly array, which Thukker engineers fitted with the clean rooms and precision tooling of a colony's high-tech production plant so that caravans could assemble the most valuable planetary goods far from any world. Its owner chooses a schematic, and once it has been deployed and has completed its activation process, the plant draws specialized commodities from its own cargo bay one cycle at a time and assembles them into advanced commodities, burning ${fuel} from the same bay while it works.`,
});

function planetary(kind, { withShipFuel = false } = {}) {
  const fuel = withShipFuel ? "isotopes or ship fuel" : "isotopes";
  const name = kind.name.replace(/^Mobile /, "").toLowerCase();
  return [
    PLANETARY_OPENINGS[kind.facility](fuel),
    "",
    "Runs one planetary schematic at a time, chosen in the structure's own window, and needs no blueprint.",
    "Each cycle takes as long as it would in a planetary colony, and the inputs are taken from the cargo bay when the cycle ends.",
    withShipFuel
      ? "Burns isotopes of any kind or ship fuel from its cargo bay while it works, and will not run without either."
      : "Burns isotopes of any kind from its cargo bay while it works, and will not run without them.",
    "",
    `Once launched into space a ${name} takes one minute to activate, during which time it is extremely vulnerable to attack. If a fully activated ${name} with high shields comes under attack, it will enter a 48 hour reinforcement period once damaged below 25% shield hitpoints, and it stops working until the reinforcement ends.`,
    "",
    `May not be deployed within 6km of another Mobile Depot or ${kind.name}, 50km of Stargates, Stations or Upwell Structures, 40km of a Starbase, or within 75km of a Moon Mining Beacon.`,
    "",
    "Automatically decays if abandoned for thirty days.",
  ].join("\n");
}

// The manufacturing deployables (catalog.js DEPLOYABLES, key "industry"), by role.
const INDUSTRY_TEXT = Object.freeze({
  plant: {
    opening: (fuel) => `When CONCORD retired the old starbase arrays, engineers of the Thukker Tribe stripped the assembly lines out of the equipment assembly arrays and rebuilt them inside the hulls of corporate hangar arrays, and caravans now anchor the Mobile Manufacturing Plant wherever they need modules, ammunition and supplies made on the spot. The plant can manufacture anything an equipment assembly array could, although it cannot build ships. Once it has been deployed and has completed its activation process, the plant works from a blueprint kept in its own cargo bay, takes each run's materials from the same bay and places the finished products beside them, burning ${fuel} while it works.`,
    rules: [
      "Manufactures from one blueprint at a time, chosen in the structure's own window, and cannot build ships.",
      "The blueprint stays in the cargo bay, and a blueprint copy loses one run for each run completed.",
      "Each run takes longer than it would in a station, and its materials are taken from the cargo bay when the run ends.",
    ],
  },
  shipyard: {
    opening: (fuel) => `Thukker engineers built the Mobile Shipyard from the gantries of the retired ship assembly arrays so that a capsuleer could raise a new ship far from any station, a little at a time and with whatever materials could be hauled out to it. Its owner chooses a ship blueprint kept in the yard's cargo bay, and once the yard has been deployed and has completed its activation process, the new hull takes shape beside it as the work goes on. The yard takes each material from its cargo bay as the construction reaches it and burns ${fuel} while it works, so a ship can be built up over many trips, and when the hull is complete the yard launches the finished ship into space beside it, ready for its owner to board.`,
    rules: [
      "Builds one ship at a time from a blueprint chosen in the structure's own window, and cannot build capital ships.",
      "The blueprint stays in the cargo bay, and a blueprint copy loses one run for each ship completed.",
      "Construction continues for as long as the yard has fuel and materials, and a ship under construction waits when the cargo bay runs short of either.",
      "Materials already worked into an unfinished ship are returned to the cargo bay if the yard is given another blueprint or is scooped.",
    ],
  },
});

function industry(kind, { withShipFuel = false } = {}) {
  const fuel = withShipFuel ? "isotopes or ship fuel" : "isotopes";
  const name = kind.name.replace(/^Mobile /, "").toLowerCase();
  const role = INDUSTRY_TEXT[kind.role];
  return [
    role.opening(fuel),
    "",
    ...role.rules,
    withShipFuel
      ? "Burns isotopes of any kind or ship fuel from its cargo bay while it works, and will not run without either."
      : "Burns isotopes of any kind from its cargo bay while it works, and will not run without them.",
    "",
    `Once launched into space a ${name} takes one minute to activate, during which time it is extremely vulnerable to attack. If a fully activated ${name} with high shields comes under attack, it will enter a 48 hour reinforcement period once damaged below 25% shield hitpoints, and it stops working until the reinforcement ends.`,
    "",
    `May not be deployed within 6km of another Mobile Depot or ${kind.name}, 50km of Stargates, Stations or Upwell Structures, 40km of a Starbase, or within 75km of a Moon Mining Beacon.`,
    "",
    "Automatically decays if abandoned for thirty days.",
  ].join("\n");
}

module.exports = { assembler, centrifuge, reprocessor, processingBay, refinery, REFINERY, planetary, industry };
