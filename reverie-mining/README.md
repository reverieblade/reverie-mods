# Reverie's Mining

Reverie's Mining adds planetary materials to every asteroid and ice chunk, which you gather as you mine without ever setting up a colony. Each belt carries its own mix, so two belts of the same ore can hold quite different materials. Some rocks hold so much of one material that they become rocks of a new ore, with their own name and colour. Now and then a belt holds a rich vein of one trace ore, or a seam of moon ore, so a miner who looks around finds more than the next miner.

You need Reverie Core, Reverie Client Data and Reverie's Holds and Bays. Enable them in the EveJS Launcher, then enable this mod. The mod adds thirty trace ores to the game, and Client Data writes them into your EVE client when it launches.

## How it works

- Each time your mining laser takes ore from a rock, you also get the rock's share of trace ore.
- The trace ore goes into your mining hold beside the rock's own ore, and into cargo if your ship has no mining hold. Whatever doesn't fit is lost.
- Trace ore refines mostly into one planetary material, with a second planetary material, a mineral and a moon material beside it.
- You get about 13 units of planetary materials for each cubic metre of ore, on average across a belt. An unskilled Miner I gathers about as much as one fully built planet extracts at the start of a program.
- Mining skills, ship bonuses and strip miners raise the trace ore by the same amount they raise the ore.
- The same belt always holds the same mix, even after a server restart.

## Belts

Each belt holds one to three trace ores, drawn mostly from what its own ores lean towards. Any trace ore can turn up in any belt, and about one belt in three holds a trace ore that none of its rocks usually carries. Each trace ore takes 2% to 15% of the belt. A system's security makes no difference to which trace ores you find.

A trace ore lies in the belt in one of three ways:

| How it lies | Chance | What you find |
|---|---|---|
| Spread | 50% | Most of the belt's rocks hold a little of it, up to 40% of a rock. |
| Gathered | 33% | One to four rocks hold 50% to 90% of it each, and the rest of the belt holds a few units. |
| Both | 17% | Half is spread and half is gathered. |

A rock that holds more of a trace ore than of its own ore becomes a rock of that trace ore. A Veldspar rock that is 76% Galena shows as Galena in the overview, in Show Info and in the survey scanner, and mining it gives Galena with some Veldspar. The rock takes the trace ore's colour in space.

Rocks outside belts, such as ore anomalies and moon chunks, carry a little trace ore by themselves and are never taken over. An ice chunk carries its trace ore on top of its ice.

### Rich veins

Each trace ore in a belt has a chance of being far richer than usual. The other traces hold a little less, so belts still average about 13 units for each cubic metre.

| Vein | Chance per trace ore | Size |
|---|---|---|
| Rich vein | 1 in 10 | Three to five times its usual share |
| Motherlode | 1 in 100 | Ten times its usual share |

A vein always lies in rocks of its own, as many as it needs. In a belt with a motherlode, a large part of the rocks can be that trace ore.

### Moon ore seams

Some belts hold a seam of one of CCP's moon ores. The seam takes over two to six rocks at 50% to 90% each, and the rest of the belt holds a little of it. A seam rock shows as its moon ore in the overview and draws as a moon ore rock in space.

| Space | Chance per belt |
|---|---|
| High-sec | 1 in 25 |
| Low-sec | 1 in 12 |
| Null-sec | 1 in 8 |
| Wormhole | 1 in 5 |

Any seam can be any moon ore, wherever the belt is.

| Moon ore | Share of seams |
|---|---|
| Ubiquitous (R4) | 40% |
| Common (R8) | 30% |
| Uncommon (R16) | 15% |
| Rare (R32) | 10% |
| Exceptional (R64) | 5% |

Where your overview preset shows asteroids, the mod adds the moon ore groups to it.

## Rare finds

Now and then a rock also holds 1% to 4% of one of CCP's higher moon ores. No message tells you about a find, so you'll only see it in your hold.

| Space | Chance per rock |
|---|---|
| High-sec | 1 in 500 |
| Low-sec | 1 in 200 |
| Null-sec | 1 in 100 |
| Wormhole | 1 in 50 |

Three finds in four are uncommon moon ores such as Otavite and Chromite. One in five is a rare moon ore such as Carnotite or Cinnabar, and one in twenty is an exceptional moon ore such as Xenotime or Ytterbite.

## The trace ores

The trace ores are listed on the market under "Raw Materials", in "Trace Ores". They refine with Simple Ore Processing, and the four that hold living materials refine with Ice Processing.

A batch of 100 trace ore takes 10 m³. At full yield the batch refines into 1,400 units of its main material and 300 units of a second planetary material, with a small amount of one mineral and one moon material.

| Trace ore | Main material | Also refines into | Found in |
|---|---|---|---|
| Siderite | Base Metals | Heavy Metals, 300 Tritanium, 4 Titanium | Ore and ice |
| Galena | Heavy Metals | Base Metals, 150 Pyerite, 4 Tungsten | Ore and ice |
| Calaverite | Noble Metals | Heavy Metals, 12 Nocxium, 4 Cobalt | Ore and ice |
| Rhyolite | Felsic Magma | Non-CS Crystals, 60 Mexallon, 6 Silicates | Ore and ice |
| Tridymite | Non-CS Crystals | Felsic Magma, 30 Isogen, 6 Silicates | Ore and ice |
| Mirabilite | Aqueous Liquids | Ionic Solutions, 150 Pyerite, 6 Evaporite Deposits | Ore and ice |
| Halite | Ionic Solutions | Aqueous Liquids, 60 Mexallon, 6 Evaporite Deposits | Ore and ice |
| Anthracite | Carbon Compounds | Reactive Gas, 300 Tritanium, 6 Hydrocarbons | Ore and ice |
| Fulgurite | Suspended Plasma | Noble Gas, 6 Zydrine, 4 Scandium | Ore and ice |
| Cleveite | Noble Gas | Reactive Gas, 3 Megacyte, 6 Atmospheric Gases | Ore and ice |
| Nitratine | Reactive Gas | Noble Gas, 30 Isogen, 6 Atmospheric Gases | Ore and ice |
| Cryoconite | Microorganisms | Planktic Colonies, 20 Heavy Water, 6 Atmospheric Gases | Ice |
| Frazil Ice | Planktic Colonies | Microorganisms, 20 Liquid Ozone, 6 Evaporite Deposits | Ice |
| Algal Firn | Autotrophs | Planktic Colonies, 20 Heavy Water, 6 Hydrocarbons | Ice |
| Permafrost | Complex Organisms | Microorganisms, 5 Strontium Clathrates, 6 Hydrocarbons | Mostly Gelidus and Krystallos |

The eleven trace ores found in ore can take over a rock. A rock of trace ore is drawn as one of CCP's asteroids in the colours of the trace ore's icon, so a Galena rock is lead grey and a Rhyolite rock is rose-brown.

### Compound trace ores

Fifteen more trace ores hold a mix. Each one refines into two planetary materials and a larger amount of minerals, ice products or moon materials than the single trace ores give. A compound lies mostly in the ores listed below, so you find Magnetite in Veldspar belts and Pitchblende in Arkonor belts more often than anywhere else, and a little of any compound can turn up in any belt. A compound's rocks are drawn in two colours, with the veins and crystals in the second.

| Trace ore | Refines into, per 100 at full yield | Found in |
|---|---|---|
| Magnetite | 900 Base Metals, 300 Heavy Metals, 1,200 Tritanium, 300 Pyerite | Veldspar, Scordite, Pyroxeres, Crokite, Talassonite |
| Sphalerite | 900 Heavy Metals, 300 Base Metals, 300 Mexallon, 60 Isogen | Scordite, Hemorphite, Hedbergite, Dark Ochre |
| Kimberlite | 700 Non-CS Crystals, 300 Felsic Magma, 60 Nocxium, 20 Zydrine | Jaspet, Gneiss, Spodumain, Pyroxeres |
| Pitchblende | 700 Suspended Plasma, 300 Noble Metals, 30 Zydrine, 20 Megacyte | Arkonor, Bistot, Mercoxit, Scordite, Rakovene |
| Ilmenite | 900 Base Metals, 300 Felsic Magma, 40 Titanium, 20 Silicates | Omber, Pyroxeres, Veldspar, Arkonor |
| Wolframite | 900 Heavy Metals, 300 Noble Metals, 40 Tungsten, 20 Scandium | Crokite, Dark Ochre, Hemorphite, Veldspar |
| Erythrite | 700 Aqueous Liquids, 300 Base Metals, 40 Cobalt, 20 Evaporite Deposits | Kernite, Omber, Mercoxit |
| Columbite | 700 Noble Metals, 300 Heavy Metals, 10 Vanadium, 10 Chromium | Bistot, Crokite, Spodumain, Omber, Bezdnacine |
| Pegmatite | 600 Felsic Magma, 400 Non-CS Crystals, 300 Noble Metals, 30 Isogen | Plagioclase, Gneiss |
| Carnallite | 900 Ionic Solutions, 400 Aqueous Liquids, 40 Evaporite Deposits | Kernite, Spodumain |
| Asphaltite | 900 Carbon Compounds, 300 Reactive Gas, 40 Hydrocarbons | Dark Ochre, Omber |
| Salammoniac | 800 Reactive Gas, 400 Noble Gas, 40 Atmospheric Gases | Pyroxeres, Hedbergite, Gneiss |
| Chalcedony | 900 Non-CS Crystals, 300 Aqueous Liquids, 40 Silicates | Jaspet, Plagioclase, Bistot |
| Ikaite | 900 Planktic Colonies, 300 Carbon Compounds, 20 Heavy Water | Glacial Mass, Blue Ice, Azure Ice |
| Hydrohalite | 900 Microorganisms, 300 Ionic Solutions, 20 Liquid Ozone | Glare Crust, Gelidus, Clear Icicle |

Every compound found in ore lies in at least one ore that high-sec belts hold and one that null-sec belts hold.

## What's in a rock?

Each ore leans towards a few materials, and has a small chance of any other.

| Ore | Main materials |
|---|---|
| Veldspar | Felsic Magma, Base Metals |
| Scordite | Heavy Metals, Base Metals |
| Pyroxeres | Felsic Magma, Base Metals |
| Plagioclase | Felsic Magma, Non-CS Crystals |
| Omber | Base Metals, Carbon Compounds |
| Kernite | Ionic Solutions, Aqueous Liquids |
| Jaspet | Non-CS Crystals, Noble Metals |
| Hemorphite | Base Metals, Heavy Metals |
| Hedbergite | Felsic Magma, Heavy Metals |
| Gneiss | Non-CS Crystals, Felsic Magma |
| Dark Ochre | Carbon Compounds, Heavy Metals |
| Spodumain | Ionic Solutions, Non-CS Crystals |
| Crokite | Heavy Metals, Noble Metals |
| Bistot | Noble Metals, Heavy Metals |
| Arkonor | Noble Metals, Suspended Plasma |
| Mercoxit | Suspended Plasma, Noble Metals |
| Kylixium | Aqueous Liquids, Carbon Compounds |
| Griemeer | Non-CS Crystals, Felsic Magma |
| Nocxite | Reactive Gas, Heavy Metals |
| Hezorime | Non-CS Crystals, Noble Metals |
| Ueganite | Suspended Plasma, Ionic Solutions |
| Mordunium | Base Metals |
| Ytirium | Heavy Metals |
| Eifyrium | Noble Metals |
| Ducinium | Suspended Plasma |
| Talassonite | Heavy Metals, Suspended Plasma |
| Rakovene | Suspended Plasma, Heavy Metals |
| Bezdnacine | Suspended Plasma, Noble Metals |
| Tyranite | Suspended Plasma, Felsic Magma |

Moon ores carry the materials that match what they refine into.

| Moon ore refines into | Main materials |
|---|---|
| Atmospheric Gases | Noble Gas, Reactive Gas |
| Evaporite Deposits | Ionic Solutions, Aqueous Liquids |
| Hydrocarbons | Carbon Compounds, Reactive Gas |
| Silicates | Non-CS Crystals, Felsic Magma |
| Metals only | Heavy Metals, Base Metals |

Ice is the only source of living materials. Water-rich ice carries Planktic Colonies and Microorganisms, White Glaze carries Autotrophs, and Gelidus and Krystallos carry most of the Complex Organisms. A little of any living material can turn up in any ice.

| Ice | Main materials |
|---|---|
| Clear Icicle | Noble Gas, Aqueous Liquids |
| Glacial Mass | Aqueous Liquids, Reactive Gas |
| Blue Ice | Noble Gas, Aqueous Liquids |
| White Glaze | Reactive Gas, Suspended Plasma |
| Glare Crust | Ionic Solutions, Suspended Plasma |
| Dark Glitter | Suspended Plasma, Ionic Solutions |
| Gelidus | Ionic Solutions, Microorganisms |
| Krystallos | Complex Organisms, Microorganisms |
| Azure Ice | Aqueous Liquids, Planktic Colonies |
| Crystalline Icicle | Aqueous Liquids, Microorganisms |

## Which rocks are worth mining?

- Most belts are close to average. About one belt in ten is twice as rich, and about one in a hundred is four times as rich.
- A rock that has taken a trace ore's colour holds the most. Look for those first, then use the survey scanner on the rocks around them.
- A belt with many rocks of one trace ore has a rich vein or a motherlode. A belt with a few moon ore rocks among its ordinary ore has a seam.
- Any belt can hold any trace ore and any seam can be any moon ore, so a high-sec belt can still hold Pitchblende or an exceptional moon ore. Seams are found more often away from high-sec.
- Outside belts, larger rocks hold more kinds of materials. A small rock holds up to three kinds and is pure ore about a third of the time. A huge rock can hold five kinds and is seldom pure.
- Better grades of ore hold more. II-Grade, III-Grade and IV-Grade ores hold 5%, 10% and 15% more, and 0-Grade ores hold half as much.
- The better grades of moon ore hold 15% more, and the best grade holds twice as much.
- Banidine, Augumene, Mercium, Lyavite, Pithix, Green Arisite, Oeryl, Geodite, Polygypsum and Zuthrine are poor in minerals but rich in planetary materials. These ores hold three times as much and one more kind, and are never pure.

Gas clouds, Mutanite, Nephrite, the event resources, mission rocks and the tutorial's rocks carry no planetary materials.

## With other Reverie mods

With Reverie's Field Assemblers and Deployables installed, stations sell three planetary deployables which turn the materials you mine into planetary commodities, from basic commodities up to advanced ones, without a colony.

## Settings

| Setting | Default | What it does |
|---|---|---|
| Rocks carry planetary materials | on | Turn this off and mining gives ore and ice only. |
| Planetary materials per cubic metre mined | 1 | Changes how much every rock holds. 0 turns the materials off. |

Settings take effect without a restart. Server owners can change the weights in `server/weights.json`. The rock sizes, kinds per size, richness, belt makeup, veins, seams and rare finds are in `server/defaults.json`. Rocks that are already in space keep their names and colours, and changes reach new belts and the next mining cycle.

## Removing the mod

Stop the game server, then click "Remove" in the EveJS Launcher. The launcher refuses while the server runs.

On removal the mod turns every stack of trace ore in your saved game into the planetary material it refines into, at the full rate of 20 units for each unit of ore. A compound becomes its main material at the same rate. Stacks in a mining hold move to the same ship's cargo hold, since a mining hold takes no planetary materials.

Disabling the mod keeps the trace ores in the game. Mining gives ore and ice only until you enable it again.

## Tests

```
node mods/reverie-mining/test/run.js
```
