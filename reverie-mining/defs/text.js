"use strict";

// The trace ores' names and descriptions, in the voice of CCP's own ore and ice descriptions
// (Scordite, Pyroxeres, Omber, Zeolites, Gelidus): what the ore is, what it refines into, and
// where it is found.

const link = (typeID, name) => `<a href=showinfo:${typeID}>${name}</a>`;

const ROCK = "Found in small amounts through asteroid ore and ice in every part of known space, and now and then as the greater part of an asteroid.";
const ICE = "Found in small amounts through ice formations in every part of known space.";
const DEEP_ICE = "Found in small amounts through Gelidus and Krystallos ice formations, and more rarely through other ice.";

// The compound trace ores name the ores they lie in most (server/weights.json); a little of any
// of them can stray into other ore.
const names = (list) => (list.length > 1 ? `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}` : list[0]);
const inRock = (hosts) => `Found in small amounts through ${names(hosts)}, more rarely through almost any other asteroid ore, and now and then as the greater part of an asteroid.`;
const inIce = (hosts) => `Found in small amounts through ${names(hosts)} formations, and more rarely through other ice.`;
const M = Object.freeze({
  base: link(2267, "Base Metals"), heavy: link(2272, "Heavy Metals"), noble: link(2270, "Noble Metals"),
  magma: link(2307, "Felsic Magma"), crystals: link(2306, "Non-CS Crystals"), aqueous: link(2268, "Aqueous Liquids"),
  ionic: link(2309, "Ionic Solutions"), carbon: link(2288, "Carbon Compounds"), plasma: link(2308, "Suspended Plasma"),
  nobleGas: link(2310, "Noble Gas"), reactive: link(2311, "Reactive Gas"), microbes: link(2073, "Microorganisms"),
  plankton: link(2286, "Planktic Colonies"),
  tritanium: link(34, "Tritanium"), pyerite: link(35, "Pyerite"), mexallon: link(36, "Mexallon"), isogen: link(37, "Isogen"),
  nocxium: link(38, "Nocxium"), zydrine: link(39, "Zydrine"), megacyte: link(40, "Megacyte"),
  heavyWater: link(16272, "Heavy Water"), ozone: link(16273, "Liquid Ozone"),
  hydrocarbons: link(16633, "Hydrocarbons"), gases: link(16634, "Atmospheric Gases"), evaporites: link(16635, "Evaporite Deposits"),
  silicates: link(16636, "Silicates"), tungsten: link(16637, "Tungsten"), titanium: link(16638, "Titanium"),
  scandium: link(16639, "Scandium"), cobalt: link(16640, "Cobalt"), chromium: link(16641, "Chromium"), vanadium: link(16642, "Vanadium"),
});

const DESCRIPTIONS = Object.freeze({
  siderite: (m) => `Siderite is an iron-rich carbonate that forms thin seams through the body of many common asteroids, and miners have learned to keep it apart from the ore around it. A refinery recovers the ${link(m.materialTypeID, m.material)} it holds, which colonies and factories across the cluster use in great quantities.\n\n${ROCK}`,
  galena: (m) => `Galena is a heavy, lustrous sulphide that collects in the denser asteroids, where the slow cooling of the rock drew its metals together. Refining it yields ${link(m.materialTypeID, m.material)} such as lead and chromium, which industry needs for shielding and alloys.\n\n${ROCK}`,
  calaverite: (m) => `Calaverite is a pale telluride that carries gold and silver locked into its crystals, and prospectors prize the rare asteroid that holds more than a trace of it. A refinery separates out its ${link(m.materialTypeID, m.material)}, which electronics manufacturers buy for their resistance to corrosion.\n\n${ROCK}`,
  rhyolite: (m) => `Rhyolite is a fine-grained volcanic rock that formed when silica-rich magma cooled quickly on the surface of a long-dead world, and fragments of it survive in many asteroids. Refining melts it back down into ${link(m.materialTypeID, m.material)}, which manufacturers draw on for silicon and glass.\n\n${ROCK}`,
  tridymite: (m) => `Tridymite is a high-temperature form of silica that grows in small plates inside asteroids which were once heated close to melting. A refinery recovers its ${link(m.materialTypeID, m.material)}, which are valued for their electrical properties in sensors and control systems.\n\n${ROCK}`,
  mirabilite: (m) => `Mirabilite is a soft, glassy salt that holds a great deal of water bound into its crystals, and seams of it are most common in ice and in the cold outer layers of asteroids. Refining drives the water out as ${link(m.materialTypeID, m.material)}.\n\n${ROCK}`,
  halite: (m) => `Halite is rock salt that was laid down when the seas of some shattered world dried away, and small pink crystals of it turn up through stone and ice alike. A refinery dissolves it into ${link(m.materialTypeID, m.material)}, which chemical plants use as electrolytes.\n\n${ROCK}`,
  anthracite: (m) => `Anthracite is a hard, glossy form of carbon that was pressed nearly pure by great heat and pressure, and lumps of it lie scattered through carbon-rich asteroids. Refining breaks it down into ${link(m.materialTypeID, m.material)}, which the cluster's chemical industry consumes in vast amounts.\n\n${ROCK}`,
  fulgurite: (m) => `Fulgurite is a tube of fused glass formed where a powerful discharge once struck an asteroid, and the oldest pieces still hold charged gas trapped inside them. A refinery releases this ${link(m.materialTypeID, m.material)} under controlled conditions so that it can be stored.\n\n${ROCK}`,
  cleveite: (m) => `Cleveite is a dark mineral of uranium that slowly gives off gas as it decays, and the gas builds up inside the crystal for as long as the rock stays sealed. Refining it releases the stored ${link(m.materialTypeID, m.material)}.\n\n${ROCK}`,
  nitratine: (m) => `Nitratine is a soda nitre that forms soft crystals in ice and in the dry interiors of asteroids. Refining it releases ${link(m.materialTypeID, m.material)}, which chemical plants use in large volumes.\n\n${ROCK}`,
  cryoconite: (m) => `Cryoconite is a dark dust that gathers in pockets on the surface of ice, and the microbes living inside it have survived the cold of deep space for longer than anyone can say. A refinery recovers these colonies as ${link(m.materialTypeID, m.material)}.\n\n${ICE}`,
  frazil: (m) => `Frazil Ice is a loose mass of small crystals that formed in moving water, and many formations still carry the drifting life that froze into them as they grew. A refinery thaws the crystals and recovers the ${link(m.materialTypeID, m.material)} inside.\n\n${ICE}`,
  firn: (m) => `Algal Firn is old, compacted snow that was stained green by the algae which once lived on its surface, and some of that algae can still be revived. Refining recovers these organisms as ${link(m.materialTypeID, m.material)}.\n\n${ICE}`,
  permafrost: (m) => `Permafrost is frozen ground that once lay on the surface of a living world, and the rare formations which hold it can carry the preserved remains of complex life. A refinery recovers these remains as ${link(m.materialTypeID, m.material)}.\n\n${DEEP_ICE}`,

  magnetite: () => `Magnetite is a heavy black oxide of iron whose grains are magnetic enough that the crews of older mining barges sorted it from the rest of their ore with a charged plate. A refinery recovers good quantities of ${M.base} and ${M.heavy} from it, along with ${M.tritanium} and ${M.pyerite} from the rock that binds it together.\n\n${inRock(["Veldspar", "Scordite", "Pyroxeres", "Crokite"])}`,
  sphalerite: () => `Sphalerite is a resinous zinc sulphide that grows in honey-coloured crystals, and the darker red stones are the ones that took up the most iron as they formed. Refining yields good quantities of ${M.heavy} with some ${M.base}, and the crystals also give up ${M.mexallon} and a little ${M.isogen}.\n\n${inRock(["Scordite", "Hemorphite", "Hedbergite", "Dark Ochre"])}`,
  kimberlite: () => `Kimberlite is the rock that once carried diamonds up from deep inside a world, and fragments of the old pipes still hold clear crystals that were formed under enormous pressure. A refinery recovers ${M.crystals} and ${M.magma} from the rock, and the crystals inside it yield ${M.nocxium} and ${M.zydrine}.\n\n${inRock(["Jaspet", "Gneiss", "Spodumain", "Pyroxeres"])}`,
  pitchblende: () => `Pitchblende is a dense, glossy uranium ore that stays faintly warm long after it is mined, and careful crews keep its dust out of their ships. Refining releases ${M.plasma} and recovers ${M.noble}, along with small amounts of ${M.zydrine} and ${M.megacyte}.\n\n${inRock(["Arkonor", "Bistot", "Mercoxit", "Scordite"])}`,
  ilmenite: () => `Ilmenite is a black oxide of iron and titanium that weathers to a dull plum colour, and it has long been the main source of titanium on the worlds that have it. A refinery recovers ${M.base} and ${M.magma} from it, as well as a little ${M.titanium} and ${M.silicates}.\n\n${inRock(["Omber", "Pyroxeres", "Veldspar", "Arkonor"])}`,
  wolframite: () => `Wolframite is a dark, heavy ore of tungsten that splits into bladed crystals with a bronze sheen, and shipyards have bought every tonne of it that prospectors could bring in. Refining yields ${M.heavy} and ${M.noble}, along with ${M.tungsten} and a trace of ${M.scandium}.\n\n${inRock(["Crokite", "Dark Ochre", "Hemorphite", "Veldspar"])}`,
  erythrite: () => `Erythrite is a crimson arsenate of cobalt, sometimes called cobalt bloom, which forms where water once seeped through cobalt-bearing rock and left its colour behind. A refinery recovers ${M.aqueous} and ${M.base} from it, along with ${M.cobalt} and a little ${M.evaporites}.\n\n${inRock(["Kernite", "Omber", "Mercoxit"])}`,
  columbite: () => `Columbite is a black mineral of niobium and tantalum that grew in asteroids which were once heated almost to melting, and its crystals catch the light with a deep blue sheen. Refining yields ${M.noble} and ${M.heavy}, and the purest crystals also give up small amounts of ${M.vanadium} and ${M.chromium}.\n\n${inRock(["Bistot", "Crokite", "Spodumain", "Omber"])}`,
  pegmatite: () => `Pegmatite is a coarse granite that cooled so slowly inside its parent world that its crystals grew as long as a hand, and it often holds black needles of tourmaline. A refinery recovers ${M.magma}, ${M.crystals} and ${M.noble} from it, as well as a little ${M.isogen}.\n\n${inRock(["Plagioclase", "Gneiss"])}`,
  carnallite: () => `Carnallite is a soft red salt of potassium and magnesium that was laid down as an ancient sea dried away, and it draws water out of the air so readily that it has to be kept sealed once it is mined. Refining dissolves it into ${M.ionic} and ${M.aqueous}, and it also yields a little ${M.evaporites}.\n\n${inRock(["Kernite", "Spodumain"])}`,
  asphaltite: () => `Asphaltite is a brittle, glossy bitumen that once flowed as oil through the rock of a living world before it hardened in the cold of space. A refinery breaks it down into ${M.carbon} and ${M.reactive}, along with a little ${M.hydrocarbons}.\n\n${inRock(["Dark Ochre", "Omber"])}`,
  salammoniac: () => `Salammoniac is a crust of ammonium chloride that forms around the vents of volcanoes, and pockets of it survive in asteroids that broke away from such worlds long ago. Refining releases ${M.reactive} and ${M.nobleGas}, as well as a little ${M.gases}.\n\n${inRock(["Pyroxeres", "Hedbergite", "Gneiss"])}`,
  chalcedony: () => `Chalcedony is a banded silica that grew layer by layer in water-filled cavities, and polished pieces of it have been traded as ornaments in every empire. A refinery recovers ${M.crystals} and ${M.aqueous} from it, along with a little ${M.silicates}.\n\n${inRock(["Jaspet", "Plagioclase", "Bistot"])}`,
  ikaite: () => `Ikaite is a carbonate that forms only in water close to freezing, and in ice formations it holds tiny drifting organisms that were trapped as its crystals grew. A refinery thaws the crystals and recovers ${M.plankton} and ${M.carbon}, along with some ${M.heavyWater}.\n\n${inIce(["Glacial Mass", "Blue Ice", "Azure Ice"])}`,
  hydrohalite: () => `Hydrohalite is a salt that forms in brine only below the freezing point of water, and pink blooms of the microbes that live in such brines are often frozen into its crystals. Refining recovers these organisms as ${M.microbes}, along with ${M.ionic} and some ${M.ozone}.\n\n${inIce(["Glare Crust", "Gelidus", "Clear Icicle"])}`,
});

const GROUP_NAME = "Trace Ore";
const MARKET_GROUP = Object.freeze({
  name: "Trace Ores",
  description: "Minerals that occur as traces in asteroid ore and ice, and refine into raw planetary materials.",
});

module.exports = { DESCRIPTIONS, GROUP_NAME, MARKET_GROUP };
