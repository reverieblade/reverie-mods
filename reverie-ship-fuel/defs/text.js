"use strict";

// Everything a player reads from Reverie's Ship Fuel: type names are in catalog.js, descriptions
// here. Written to match CCP's own ice product, fuel block and gas descriptions.

const BURNS_FIRST = "A reactor burns the fuel with the largest recharge bonus in its fuel bay first.";
const pct = (share) => `${Math.round(share * 100)}%`;

function fuelLines(grade, extra = []) {
  return [
    `Each unit holds ${grade.gj} GJ of energy.`,
    ...(grade.bonus > 0 ? [`Increases capacitor recharge rate by ${pct(grade.bonus)} while it burns in the ship's reactor.`] : []),
    BURNS_FIRST,
    ...extra,
  ];
}

function pressurized(element, grade) {
  return [
    `Pressurized ${element} Fuel is made by compressing ${element.toLowerCase()} isotopes together with heavy water and liquid ozone. The heavy water moderates the reaction inside a ship's reactor, so that the reactor draws more energy out of each unit than it would from the raw isotopes, and the capacitor recharges a little faster while it burns. Most capsuleers who fly far from a station carry it in place of the isotopes themselves.`,
    "",
    ...fuelLines(grade, ["Any ship's reactor can burn it, whatever the ship's race."]),
  ].join("\n");
}

const DESCRIPTIONS = {
  condensate: (grade) => [
    "Volatile Condensate Fuel is the light fraction that boils off when Serocin Hydrocarbonate is cracked, and it burns hot and fast in a ship's reactor. Combat pilots value it because a capacitor recovers quickly while it burns, although it has to be stored in bulky pressurized canisters, so a fuel bay full of it runs dry far sooner than one full of isotopes.",
    "",
    ...fuelLines(grade, ["May be obtained by reprocessing Serocin Hydrocarbonate, Cytoserocin Polyol Gel or Fullerene Plasma Resin."]),
  ].join("\n"),
  distillate: (grade) => [
    "Refined Distillate Fuel is the heavy fraction that refiners crack out of Cytoserocin Polyol Gel and refine until it burns slowly and evenly. A small volume of it carries a great deal of energy, which has made it the fuel of choice for long patrols and expeditions where a pilot cannot count on finding a station.",
    "",
    ...fuelLines(grade, ["May be obtained by reprocessing Cytoserocin Polyol Gel or Fullerene Plasma Resin."]),
  ].join("\n"),
  plasma: (grade) => [
    "Fullerene Plasma Fuel is cracked from Fullerene Plasma Resin, and it carries superheated plasma inside fullerene cages that release it violently once they reach a reactor's core. It is far too costly to cruise on, so pilots who can afford it move a load into the fuel bay shortly before a fight and let it carry their capacitor through the engagement, knowing that the bulky canisters will not last long.",
    "",
    ...fuelLines(grade, ["May be obtained by reprocessing Fullerene Plasma Resin."]),
  ].join("\n"),
  myko: () => [
    "Serocin Hydrocarbonate is a thick, oily polymer that refiners make by dissolving Mykoserocin crystals in heavy water and hydrocarbons, with a little strontium clathrate to keep the mixture from separating. No reactor can burn it as it is, but a reprocessing plant cracks it into Volatile Condensate Fuel and a small amount of each of the four isotopes.",
    "",
    "Any colour of Mykoserocin can be used to make it, although some colours yield more of it than others.",
    "It must be reprocessed in portions of 100 units.",
  ].join("\n"),
  cyto: () => [
    "Cytoserocin Polyol Gel forms when Serocin Hydrocarbonate reacts with Cytoserocin, atmospheric gases and liquid ozone inside a biochemical reactor, and the heavier polymer that results sets into a clear gel that is the source of Refined Distillate Fuel. Reprocessing cracks it into distillate fuel along with a lighter fraction of Volatile Condensate Fuel.",
    "",
    "Any colour of Cytoserocin can be used to make it, although some colours yield more of it than others.",
    "It must be reprocessed in portions of 100 units.",
  ].join("\n"),
  fullerite: () => [
    "Fullerene Plasma Resin is Cytoserocin Polyol Gel that has been thickened with Fullerite and powdered C-540 graphite until it sets into a dark, waxy resin. The graphite holds the fullerene cages open long enough for them to take on a charge, and reprocessing cracks the resin into Fullerene Plasma Fuel, with Refined Distillate Fuel and Volatile Condensate Fuel as lighter fractions.",
    "",
    "Any kind of Fullerite can be used to make it, although some kinds yield more of it than others.",
    "It must be reprocessed in portions of 100 units.",
  ].join("\n"),
};

function scoopDescription(share) {
  return [
    "The fuel scoop is a modified ice mining laser that vaporizes the ice it cuts and captures only the isotopes released. It is operated in the same way as an ice mining laser and depletes the targeted ice chunk at the normal rate.",
    "",
    `The scoop recovers ${pct(share)} of the isotopes contained in the ice, of the type that the ice would normally yield, and delivers them to the fuel bay, or to the cargo hold once the fuel bay is full. All other materials in the ice are lost.`,
    "",
    "Because it keeps only the isotopes, the scoop needs no room in the hold for the ice it cuts, which lets a stranded pilot in a small ship refuel far from the nearest station or refinery.",
  ].join("\n");
}

// CCP's text for the four ice mining lasers, without "Used on Expedition Frigates."
const ICE_LASER_DESCRIPTION = "A unit used to extract valuable materials from ice asteroids.";

module.exports = { pressurized, DESCRIPTIONS, scoopDescription, ICE_LASER_DESCRIPTION };
