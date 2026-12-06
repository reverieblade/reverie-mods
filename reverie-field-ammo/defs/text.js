"use strict";

// Reverie's Field Ammunition: everything a pilot reads about a round or a schematic. The texts
// follow CCP's ammunition descriptions, which give the payload in a sentence or two and then the
// charge's effects as plain lines ("50% reduced optimal range.").

// One sentence for each part, written so that the sentences of a round's parts read as a
// paragraph. The key is "<family>.<slot>.<part>".
const PART = Object.freeze({
  "projectile.cartridge.T": "The Tritanium cartridge is the plain, thin-walled case that most projectile ammunition is loaded into.",
  "projectile.cartridge.F": "The Fernite Carbide cartridge is lighter than a metal case and lets the gun follow its target more easily, although the round sheds its speed sooner.",
  "projectile.cartridge.M": "The cartridge is drawn from a hard alloy of Mexallon and Tritanium, which carries the round further past its optimal range but makes for a heavier load that is slower to train on a target.",
  "projectile.cartridge.R": "A trace of Morphite in the cartridge alloy lets it be loaded well past the usual pressure, which gives the round a harder strike at the expense of both tracking and falloff.",
  "projectile.filler.MX": "Its filler is a penetrator of Mexallon alloy that does most of its harm on impact and the rest as it breaks up inside the hull.",
  "projectile.filler.IS": "Its Isogen filler discharges on impact as an electromagnetic pulse, with a small kinetic strike behind it.",
  "projectile.filler.NX": "Its filler of volatile Nocxium burns fiercely on impact and deals most of its damage as heat.",
  "projectile.filler.MG": "Its Megacyte filler detonates on impact, and nearly all of the damage it does is explosive.",
  "projectile.filler.HY": "Its filler is a small fusion charge of hydrogen isotopes, which divides its damage evenly between the blast and the heat.",
  "projectile.charge.1": "The Pyerite charge burns out quickly, so the round strikes hardest but only at close range.",
  "projectile.charge.2": "The Nocxium charge gives the round a longer reach than a plain charge does, for a modest loss of damage.",
  "projectile.charge.3": "The Rocket Fuel charge burns evenly along the whole barrel, so the round reaches the gun's full optimal range with about two thirds of the damage.",
  "projectile.charge.4": "The Fullerite charge keeps burning after the round has left the barrel, which carries it well past the gun's usual range but leaves little weight for the filler.",
  "projectile.charge.5": "The charge of Volatile Condensate Fuel carries the round as far as a Nocxium charge does and costs it less of its damage.",
  "projectile.charge.6": "The Refined Distillate charge burns evenly along the whole barrel, so the round reaches the gun's full optimal range and keeps more of its damage than a Rocket Fuel charge leaves it.",
  "projectile.charge.7": "The charge of Fullerene Plasma Fuel keeps burning long after the round has left the barrel, which carries it well past the gun's usual range with more weight left for the filler than a Fullerite charge allows.",

  "hybrid.core.MX": "Its core is a slug of Mexallon alloy, which strikes with kinetic force and carries a share of heat from the plasma around it.",
  "hybrid.core.NX": "Its Nocxium core is turned to plasma as it is fired, so most of the damage it does is thermal.",
  "hybrid.core.MG": "Its Megacyte core bursts when it strikes, which divides the damage evenly between the impact and the explosion.",
  "hybrid.core.TC": "Its core is a solid penetrator of Titanium Carbide that deals nothing but kinetic damage.",
  "hybrid.jacket.P": "The Pyerite jacket is a plain conductor that gives the rails or the cyclotron something to act on.",
  "hybrid.jacket.F": "The superconductive Fulleride jacket takes far less energy to launch, although a little of the charge's force is lost with it.",
  "hybrid.jacket.C": "The Crystalline Carbonide jacket leaves the barrel cleanly and makes the weapon quicker to track, but it draws more from the capacitor.",
  "hybrid.jacket.G": "The Ferrogel jacket holds the plasma tightly around the core, which makes for a harder strike and a considerably greater draw on the capacitor.",
  "hybrid.sabot.1": "The heavy Tritanium sabot is shed slowly, so the charge hits hardest at close range.",
  "hybrid.sabot.2": "The Mexallon sabot is lighter and gives the charge a longer reach, for a modest loss of damage.",
  "hybrid.sabot.3": "The Sylramic sabot weighs very little, so the charge reaches the weapon's full optimal range with about two thirds of the damage.",
  "hybrid.sabot.4": "The Phenolic sabot withstands a much hotter launch, which throws the charge well past the weapon's usual range but leaves room for only a small core.",

  "crystal.lattice.IS": "The Isogen lattice passes most of the beam's energy as electromagnetic damage.",
  "crystal.lattice.ZY": "The Zydrine lattice shifts the beam towards the infrared, so most of its damage is thermal.",
  "crystal.lattice.MG": "The Megacyte lattice divides the beam evenly between electromagnetic and thermal damage and lets more energy through, which the weapon's capacitor has to supply.",
  "crystal.lattice.PH": "The lattice is grown from Photonic Metamaterials, whose precise optical control keeps the beam on a moving target at the cost of some damage.",
  "crystal.dopant.1": "Its Nocxium dopant holds the beam at the short wavelengths that hit hardest and reach the least.",
  "crystal.dopant.2": "Its Morphite dopant lengthens the wavelength a little, which trades some damage for range.",
  "crystal.dopant.3": "Its Terahertz dopant moves the beam into a band that reaches the weapon's full optimal range with about two thirds of the damage.",
  "crystal.dopant.4": "Its Nonlinear dopant stretches the beam into the longest wavelengths, which carry well past the weapon's usual range and do the least damage.",
  "crystal.mount.T": "The crystal sits in a plain Tritanium mount.",
  "crystal.mount.W": "The Tungsten Carbide mount draws the heat away from the crystal so that it lasts far longer, although the weapon needs more capacitor to fire through it.",
  "crystal.mount.F": "The Fulleride mount feeds the crystal with very little loss, so the weapon uses less capacitor, but the crystal runs hot and wears out quickly.",
  "crystal.mount.M": "The Morphite alloy mount lets the crystal be driven harder for more damage, and it wears out sooner than in any other mount.",

  "missile.warhead.MX": "The Mexallon warhead is a hard alloy penetrator that deals kinetic damage.",
  "missile.warhead.IS": "The Isogen warhead discharges as an electromagnetic pulse.",
  "missile.warhead.NX": "The warhead is packed with volatile Nocxium and deals thermal damage.",
  "missile.warhead.MG": "The Megacyte warhead deals explosive damage.",
  "missile.warhead.EP": "The warhead is built around an EM Pulse Generator, which deals more electromagnetic damage than a mineral warhead and spreads it over a wider explosion.",
  "missile.warhead.PP": "The warhead is built around a Plasma Pulse Generator, which deals more thermal damage than a mineral warhead and spreads it over a wider explosion.",
  "missile.warhead.GP": "The warhead is built around a Graviton Pulse Generator, which deals more kinetic damage than a mineral warhead and spreads it over a wider explosion.",
  "missile.warhead.NP": "The warhead is built around a Nuclear Pulse Generator, which deals more explosive damage than a mineral warhead and spreads it over a wider explosion.",
  "missile.thruster.1": "The Plasma Thruster drives it much faster than the stock motor and burns out sooner.",
  "missile.thruster.2": "The Fusion Thruster burns for half as long again as the stock motor, at a lower speed.",
  "missile.thruster.3": "The Ion Thruster is both faster and longer burning than the stock motor, but its bulk means that fewer missiles fit in a launcher.",
  "missile.thruster.4": "The compact Magpulse Thruster leaves room for more missiles in a launcher and has a shorter burn.",
  "missile.thruster.5": "Its stock motor has been refuelled with Volatile Condensate Fuel, which makes the missile a little faster and lets it burn a little longer than the standard propellant does.",
  "missile.thruster.6": "Its stock motor burns Refined Distillate Fuel, a cleaner and denser propellant than its own, so the missile flies both faster and further.",
  "missile.thruster.7": "Its motor is fed with Fullerene Plasma Fuel, the most energetic fuel a ship's reactor can burn, which gives the missile a good deal more speed and a much longer flight.",
  "missile.casing.T": "The Tritanium casing fragments with the warhead, which adds to the damage and widens the explosion.",
  "missile.casing.M": "The casing of hard Mexallon alloy holds the blast together for a tighter explosion and a little less damage.",
  "missile.casing.S": "The Sylramic casing is thin and light, so more missiles fit in a launcher, although each carries a smaller warhead.",
  "missile.casing.P": "The Phenolic casing shields a larger and hotter warhead, which makes for a bulkier and slower missile.",
  "missile.seeker.R": "The Radar seeker times the detonation to catch a faster target, and its power draw shortens the flight.",
  "missile.seeker.L": "The Ladar seeker places the missile closely enough for a tighter explosion, and the missile flies more slowly while it works.",
  "missile.seeker.G": "The Gravimetric seeker plots a longer and faster flight, with a wider explosion at the end of it.",
  "missile.seeker.N": "The Magnetometric seeker sets the warhead off against the hull for more damage, but it is slow to react to a moving target.",
});

const article = (word) => (/^(?:[aeio]|EM\b)/i.test(String(word)) ? "an" : "a");
const withArticle = (name) => `${article(name)} ${name}`;
function listText(parts) {
  if (parts.length <= 1) return parts[0] || "";
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

const percent = (fraction) => `${Math.round(Math.abs(fraction) * 100)}%`;
const changed = (value) => Math.abs(Number(value) - 1) > 1e-6;

// CCP's lines under a turret charge's description, from the finished round's numbers.
function turretLines(stats) {
  const lines = [];
  if (changed(stats.range)) lines.push(`${percent(stats.range - 1)} ${stats.range > 1 ? "increased" : "reduced"} optimal range.`);
  if (changed(stats.falloff)) lines.push(`${percent(stats.falloff - 1)} ${stats.falloff > 1 ? "increased" : "reduced"} falloff.`);
  if (changed(stats.tracking)) lines.push(`${percent(stats.tracking - 1)} ${stats.tracking > 1 ? "increased" : "reduced"} tracking speed.`);
  if (stats.capacitor > 0) lines.push(`${Math.round(stats.capacitor)}% increased capacitor usage.`);
  if (stats.capacitor < 0) lines.push(`${Math.round(-stats.capacitor)}% reduced capacitor need.`);
  return lines;
}

const sentenceOf = (family, slot, part) => PART[`${family.key}.${slot.key}.${part.key}`] || "";

// A round's description. `stats` is catalog.compose's result.
function roundDescription(family, size, parts, stats) {
  const names = parts.map((entry) => entry.name);
  if (family.missile) {
    const stock = family.slots.map((slot, index) => (parts[index].material ? null : slot.name.toLowerCase())).filter(Boolean);
    const made = names.filter((name, index) => parts[index].material);
    const sentences = family.slots.map((slot, index) => sentenceOf(family, slot, parts[index])).filter(Boolean);
    if (stock.length) sentences.push(`It keeps the ${listText(stock)} of the missile it was made from.`);
    return [
      `This ${size.noun} was rebuilt in a field workshop from a Tech I ${size.noun}, which was given ${listText(made.map(withArticle))}.`,
      sentences.join(" "),
    ].join(" ");
  }
  const sentences = family.slots.map((slot, index) => sentenceOf(family, slot, parts[index])).filter(Boolean);
  if (stats.shots > 0) sentences.push(`A crystal grown in the field degrades with use, and this one will shatter after about ${Math.round(stats.shots).toLocaleString("en-US")} shots.`);
  const prose = [
    `This ${size.name.toLowerCase()} ${family.noun} was assembled in a field workshop from ${listText(names.map(withArticle))}.`,
    sentences.join(" "),
  ].join(" ");
  const lines = turretLines(stats);
  return lines.length ? `${prose}\r\n\r\n${lines.join("\r\n")}` : prose;
}

// What one part does, as CCP's plain lines, for a schematic's description.
function partLines(part) {
  const effects = part.effects;
  const lines = [];
  const line = (name, label, lessWord = "reduced", moreWord = "increased") => {
    const value = Number(effects[name]);
    if (!Number.isFinite(value) || !changed(value)) return;
    lines.push(`${percent(value - 1)} ${value > 1 ? moreWord : lessWord} ${label}.`);
  };
  if (effects.mix) {
    const shares = [["electromagnetic", effects.mix.em], ["thermal", effects.mix.thermal], ["kinetic", effects.mix.kinetic], ["explosive", effects.mix.explosive]]
      .filter(([, share]) => share > 0).sort((a, b) => b[1] - a[1]);
    lines.push(shares.length === 1
      ? `Deals ${shares[0][0]} damage.`
      : `Deals ${listText(shares.map(([name, share]) => `${Math.round(share * 100)}% ${name}`))} damage.`);
  }
  line("damage", "damage");
  line("range", "optimal range");
  line("falloff", "falloff");
  line("tracking", "tracking speed");
  line("velocity", "missile velocity");
  line("flight", "flight time");
  line("radius", "explosion radius");
  line("explosionVelocity", "explosion velocity");
  line("volume", "volume");
  if (effects.capacitor > 0) lines.push(`${Math.round(effects.capacitor)}% increased capacitor usage.`);
  if (effects.capacitor < 0) lines.push(`${Math.round(-effects.capacitor)}% reduced capacitor need.`);
  if (effects.shots) lines.push(`The crystal lasts for about ${Math.round(effects.shots).toLocaleString("en-US")} shots.`);
  return lines;
}

const PLURAL = Object.freeze({ projectile: "projectile rounds", hybrid: "hybrid charges", crystal: "frequency crystals", missile: "missiles" });

function schematicDescription(family, slot, part) {
  const made = part.name === part.material
    ? `fits ${withArticle(part.name)} to ${PLURAL[family.key]} in place of the stock ${slot.name.toLowerCase()}`
    : `makes the ${part.name} for ${PLURAL[family.key]} out of ${/(?:Generator|Cluster)$/.test(part.material) ? withArticle(part.material) : part.material}`;
  const prose = `This schematic sets out how a field workshop ${made}. ` +
    `A pilot who has learned it can choose the part at the Ammunition Workbench of a Munitions Field Assembler, and the schematic is used up when it is learned.`;
  const lines = partLines(part);
  return lines.length ? `${prose}\r\n\r\n${lines.join("\r\n")}` : prose;
}

const GROUP_NAME = "Ammunition Schematics";

module.exports = { PART, GROUP_NAME, PLURAL, roundDescription, schematicDescription, turretLines, partLines, listText, withArticle };
