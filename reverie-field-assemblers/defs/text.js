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

module.exports = { assembler, centrifuge, reprocessor, processingBay, refinery, REFINERY };
