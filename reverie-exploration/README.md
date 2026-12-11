# Reverie's Exploration

Reverie's Exploration adds survey probes for planets, asteroid belts, ice fields, gas clouds, stars and whole systems. Each survey writes survey data into your ship's Data Storage, and NPC stations buy it. A pilot is paid for each place once.

The probes work in known space and in wormhole space.

## How it works

1. Fit an "Expedition Survey Probe Launcher I" and load it with survey probes.
2. Face the thing you want to survey and activate the launcher. The probe flies along the ship's heading.
3. When the probe finishes, its survey data is placed in Data Storage and its report is added to your Survey Log.
4. Sell the data at any NPC station.

- **Stay in the system.** You can warp on while a probe is still flying. A probe is lost with its survey if your ship leaves the system before it finishes.
- **One payment per place.** Every pilot keeps a record of what they have surveyed. A second probe at the same place tells you so and records nothing.
- **Green in the overview.** Objects you have already surveyed on this character are shown with a green icon.
- **The Survey Log.** Open it from the Neocom. The window lists every report, and the button blinks when a new one arrives.
- **The Stellar Log.** Open it from the Neocom. The window lists every system you have surveyed in, and "Catalogue" lists the kinds of planet, star, field, planet feature and system feature you have surveyed.
- **The probe window.** While your survey probes are in flight, the game's probe window reads "Survey Analysis" and names what each probe will survey.

## The Stellar Log

The Stellar Log is your record of the systems you have surveyed in.

- **"Systems on Record".** Every system is listed with its region and security status, newest first. Click a system to open its page.
- **A system's page.** The page shows the star, every planet in orbit order and the fields you have surveyed. A planet you have not surveyed is dimmed. Each survey shows its units, its date and the planet features it found.
- **"Catalogue".** The catalogue lists the planet types, star types, fields, planet features and system features you have surveyed, with where you first found each. Click a planet type to list only those planets.
- **"Survey Log".** The left column lists your reports. Click a report to read it, then click "Open" to go to its system.

## Survey probes

| Probe | Surveys | Reach | Flight |
|---|---|---|---|
| Planetary Survey Probe I | The planet ahead of the ship | 100,000 km | 90 s |
| Geological Survey Probe I | The asteroid belt nearest the heading | 5,000 km | 45 s |
| Cryogenic Survey Probe I | The ice field nearest the heading | 5,000 km | 45 s |
| Gas Cloud Survey Probe I | The gas cloud nearest the heading | 5,000 km | 45 s |
| Stellar Survey Probe I | The star ahead of the ship | 2 AU | 120 s |
| Astrometric Survey Probe I | The system itself, from anywhere in it | any | 180 s |

A probe that finds nothing within reach is spent and records nothing.

The probes need Astrometrics I and Survey I. They are listed on the market under "Survey Probes".

## The launcher

The Expedition Survey Probe Launcher I is a high-slot module which needs 25 tf and 1 MW, so a frigate can fit it.

- It launches every survey probe from this mod and the game's own moon survey probes.
- It also launches Core Scanner Probes. Combat scanner probes still need an Expanded Probe Launcher.
- Recover your scanner probes before you load survey probes.
- Only one survey probe launcher can be fitted per ship.

## Survey data

| Data | Comes from | Station bid, each |
|---|---|---|
| Planetary Survey Data | Planets | 6,000 ISK |
| Geological Survey Data | Asteroid belts | 5,000 ISK |
| Cryogenic Survey Data | Ice fields | 6,000 ISK |
| Gas Cloud Survey Data | Gas clouds | 6,000 ISK |
| Stellar Survey Data | Stars | 8,000 ISK |
| Astrometric Survey Data | Systems | 10,000 ISK |
| Xenobiological Survey Data | Planets with native life or a subsurface ocean | 20,000 ISK |
| Sleeper Survey Data | Any survey in wormhole space, by chance | 30,000 ISK |
| Archaeological Survey Data | Planets with ancient ruins or orbital wreckage | 40,000 ISK |
| Conduit Survey Data | Any survey in Pochven, by chance | 45,000 ISK |
| Anomaly Survey Data | Planets with a surface signal or a monolithic structure | 75,000 ISK |

Survey data is listed on the market under "Survey Data". Survey data is carried in Data Storage and on data chips, like other data.

One station in each solar system that has an NPC station bids for every kind. Each buy order covers its region, so survey data sells from any station there.

## How much data does a survey record?

| Surveyed | Units |
|---|---|
| Temperate planet | 10 |
| Oceanic planet | 7 |
| Lava, storm or plasma planet | 5 |
| Ice planet | 3 |
| Gas or barren planet | 2 |
| Shattered planet | 12 |
| Star | 2 to 30 by its kind, as listed under "Stars" |
| Asteroid belt | 4 |
| Gas cloud | 5 |
| Ice field | 15 |
| System | 6, plus its features as listed under "System features" |

- **Planet traits.** A planet can have up to two traits, such as a ring system or a native biosphere. Each is named in the report and adds 2 to 4 units, or units of a rarer kind of data as listed under "Rare survey data".
- **Hull.** A ship with stronger sensors records more, from 75% to 125% of the units above.
- **Dangerous space.** A survey outside high security space records more, as listed under "Dangerous space".
- **First survey on record.** The first pilot on the server to survey a place records twice as much.
- **New to your catalogue.** The first time you survey a kind of planet, star, field, trait or system feature, 5 units are added.
- **System fully surveyed.** Surveying every planet, the star and the system itself adds 25% of everything recorded there.

If Data Storage is full, the units that did not fit are kept for you. Make room and launch another probe at the same place to recover them.

## Dangerous space

A survey records more units the harder its system is to reach. The report shows the added units on a line of their own.

| Space | Units recorded |
|---|---|
| High security | 100% |
| Low security | 150% |
| Null security | 200% |
| Wormhole space | 250% |
| Shattered wormhole systems | 300% |
| Pochven | 300% |

## Rare survey data

Some discoveries are written as a kind of data of their own, beside the probe's usual data. Stations pay far more for these kinds.

**Planets.** A Planetary Survey Probe I writes these traits as rare data. The units are multiplied for dangerous space and for the first survey on record.

| Planet trait | Data | Units |
|---|---|---|
| Subsurface Ocean | Xenobiological Survey Data | 2 |
| Native Biosphere | Xenobiological Survey Data | 3 |
| Orbital Wreckage | Archaeological Survey Data | 2 |
| Ancient Ruins | Archaeological Survey Data | 3 |
| Surface Signal | Anomaly Survey Data | 2 |
| Monolithic Structure | Anomaly Survey Data | 3 |

**Wormhole space and Pochven.** Any survey probe can pass something on its way.

| Space | Chance per survey | Data | Units |
|---|---|---|---|
| Wormhole space | 15% | Sleeper Survey Data | 1 to 3 |
| Shattered wormhole systems | 30% | Sleeper Survey Data | 1 to 3 |
| Pochven | 15% | Conduit Survey Data | 1 to 3 |

Only the survey you are paid for can record rare data.

## Stars

A star records more data the fewer stars of its kind the map holds.

| Star | Stars on the map | Units |
|---|---|---|
| Radiant orange, small yellow | 1,000 to 1,300 each | 2 |
| Orange, yellow, bright orange, red giant | 700 to 900 each | 3 |
| Pink, small pink | about 640 each | 4 |
| White dwarf, blue, small blue | about 240 each | 7 |
| Bright blue, white | about 200 each | 8 |
| Turbulent blue subgiant | 106 | 12 |
| The four stars of Pochven | 27 in all | 20 |
| Disrupted or captured small blue | 1 each | 30 |

## System features

An Astrometric Survey Probe I also records what sets a system apart. Each feature adds its units to the survey and is named in the report.

| Feature | Found in | Units |
|---|---|---|
| Pulsar, Magnetar, Wolf-Rayet Star, Cataclysmic Variable, Red Giant | Wormhole systems | 12 |
| Black Hole | Wormhole systems | 14 |
| Shattered System | Shattered wormhole systems | 18 |
| Pochven System | Pochven | 20 |
| Thera | Thera | 30 |

The system's page in the Stellar Log lists its features under the astrometric survey, and "Catalogue" lists every feature you have recorded.

## Finds

A survey of a field can find a second site in the same system.

- **Ore deposits.** A Geological Survey Probe I has a 5% chance to find an ore deposit. The deposit appears in your scanner as a cosmic anomaly, and you can warp to it.
- **Gas sites.** A Gas Cloud Survey Probe I has a 5% chance to find another gas site of the same kind. The site is a cosmic signature, so you need scanner probes to warp to it.
- **One roll per survey.** Only the survey you are paid for can find a site.
- **Twelve hours.** A found site is removed after 12 hours. Anyone in the system can scan and mine it.

A deposit holds ore one tier above what is usual in the system, or two tiers above on 3 finds in 10. Each deposit also holds six asteroids of moon ore, which an ordinary mining laser can mine.

| Tier | Ore | Moon ore | Usual in |
|---|---|---|---|
| 1 | Veldspar, Scordite, Pyroxeres, Plagioclase | none | High security |
| 2 | Kernite, Omber | Zeolites, Sylvite, Bitumens, Coesite | |
| 3 | Hedbergite, Hemorphite, Jaspet | Cobaltite, Euxenite, Titanite, Scheelite | Low security |
| 4 | Crokite, Dark Ochre, Gneiss | Otavite, Sperrylite, Vanadinite, Chromite | Null security and wormhole space |
| 5 | Arkonor, Bistot | Carnotite, Zircon, Pollucite, Cinnabar | |
| 6 | Mercoxit | Xenotime, Monazite, Loparite, Ytterbite | |

A find is never above tier 6.

## School stations

Every station owned by one of the twelve schools sells the launcher and four of the probes: Planetary, Geological, Stellar and Astrometric. A new character has the skills for all of them, so surveying can be a pilot's first paid work.

1. Buy the launcher and a few probes at a school station.
2. Fit the launcher, load a probe, undock and launch it.
3. Dock at any station, move the survey data to your item hangar and use "Sell This Item".

The Cryogenic and Gas Cloud probes are not sold. Build them from their blueprints.

## Blueprints

Blueprints for the six probes and the launcher are sold on the market wherever the game's own survey probe and probe launcher blueprints are sold.

## NPC loot

NPC wrecks sometimes hold survey probes or the launcher.

| Drop | Chance per wreck | Amount |
|---|---|---|
| Survey probes of one kind | 1.5% | 2 to 6 |
| Expedition Survey Probe Launcher I | 0.5% | 1 |

## With other Reverie mods

| Mod | What it does with Exploration |
|---|---|
| Reverie's Data | Required. Survey data is carried in Data Storage and on data chips. |
| Reverie's Field Assemblers and Deployables | The Prospecting Field Assembler builds survey probes in space from their blueprints. |
| Reverie's Earned Skills | Each place you survey for the first time earns 500 skill points, and the survey that completes a system earns 2,000 more. |

## Settings

Open the mod's "Configure" form in the EveJS Launcher.

| Setting | Default |
|---|---|
| "Survey data per survey, in percent" | 100 |
| "First survey on record (multiplier)" | 2 |
| "Units for a kind new to the pilot" | 5 |
| "Fully surveyed system, in percent" | 25 |
| "Planets have traits" | on |
| "Systems have features" | on |
| "Surveys record more outside high security space" | on |
| "Low security space, in percent" | 150 |
| "Null security space, in percent" | 200 |
| "Wormhole space, in percent" | 250 |
| "Shattered wormhole systems, in percent" | 300 |
| "Pochven, in percent" | 300 |
| "Sleeper or Conduit Survey Data from a survey, in percent" | 15 |
| "Ore deposit from a geological survey, in percent" | 5 |
| "Second gas site from a gas survey, in percent" | 5 |
| "Hours a find stays" | 12 |
| "Found deposits hold moon ore" | on |
| "Surveyed objects are green in the overview" | on |
| "Probe and launcher blueprints on the market" | on |
| "Survey equipment on sale at school stations" | on |
| "Chance of survey probes in NPC loot, in percent" | 1.5 |
| "Chance of the launcher in NPC loot, in percent" | 0.5 |
| "NPC bid for ... Survey Data (ISK a unit)" | as in the table above |

The first seventeen and the two loot chances apply without a restart. The others apply at the next client launch.

## Installing

The mod needs Reverie Core 0.6.2 or later, Reverie Client Data, Reverie's Holds and Bays and Reverie's Data. Enable them in the EveJS Launcher, then enable this mod. Client Data writes the new items into your EVE client when it launches.

The mod runs on the Native and Docker backends.

## Removing

Stop the game server, then click "Remove" in the EveJS Launcher.

On removal the mod tidies your saved game:

- Survey probes, survey data, the launcher and the mod's blueprints are removed from the game.
- Core Scanner Probes loaded in the launcher are moved to the ship's cargo hold.
- The buy orders for survey data are removed from the market.
- Each pilot's survey record is kept, so installing the mod again does not pay twice.
