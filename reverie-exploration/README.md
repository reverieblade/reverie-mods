# Reverie's Exploration

Reverie's Exploration adds survey probes for planets, asteroid belts, ice fields, gas clouds, stars and whole systems. Each survey writes survey data into your ship's Data Storage, and NPC stations buy it. A pilot is paid for each place once.

The probes work in known space and in wormhole space.

## How it works

1. Fit an "Expedition Survey Probe Launcher I" and load it with survey probes.
2. Face the thing you want to survey and activate the launcher. The probe flies along the ship's heading.
3. When the probe finishes, its survey data is placed in Data Storage and its report is added to your Survey Log.
4. Sell the data at any NPC station.

- **One payment per place.** Every pilot keeps a record of what they have surveyed. A second probe at the same place tells you so and records nothing.
- **Green in the overview.** Objects you have already surveyed on this character are shown with a green icon.
- **The Survey Log.** Open it from the Neocom. It lists every report, and the button blinks when a new one arrives.
- **The Stellar Log.** Open it from the Neocom. It lists every system you have surveyed in, and "Catalogue" lists the kinds of planet, star, field and planet feature you have surveyed.
- **The probe window.** While your survey probes are in flight, the game's probe window reads "Survey Analysis" and names what each probe will survey.

## The Stellar Log

The Stellar Log is your record of the systems you have surveyed in.

- **"Systems on Record".** Every system is listed with its region and security status, newest first. Click a system to open its page.
- **A system's page.** The page shows the star, every planet in orbit order and the fields you have surveyed. A planet you have not surveyed is dimmed. Each survey shows its units, its date and the planet features it found.
- **"Catalogue".** The catalogue lists the planet types, star types, fields and planet features you have surveyed, with where you first found each. Click a planet type to list only those planets.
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

Survey data is listed on the market under "Survey Data". It is data, so it is carried in Data Storage and on data chips.

One station in each solar system that has an NPC station bids for all six kinds. Each buy order covers its region, so survey data sells from any station there.

## How much data does a survey record?

| Surveyed | Units |
|---|---|
| Temperate planet | 10 |
| Oceanic planet | 7 |
| Lava, storm or plasma planet | 5 |
| Ice planet | 3 |
| Gas or barren planet | 2 |
| Shattered planet | 12 |
| Star | 2 to 5 by its kind, 8 for an unusual star |
| Asteroid belt | 4 |
| Ice field or gas cloud | 5 |
| System | 6 |

- **Planet traits.** A planet can have up to two traits, such as a ring system or a native biosphere. Each adds 2 to 12 units and is named in the report.
- **Hull.** A ship with stronger sensors records more, from 75% to 125% of the units above.
- **First survey on record.** The first pilot on the server to survey a place records twice as much.
- **New to your catalogue.** The first time you survey a kind of planet, star, field or trait, 5 units are added.
- **System fully surveyed.** Surveying every planet, the star and the system itself adds 25% of everything recorded there.

If Data Storage is full, the units that did not fit are kept for you. Make room and launch another probe at the same place to recover them.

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
| "Surveyed objects are green in the overview" | on |
| "Probe and launcher blueprints on the market" | on |
| "Survey equipment on sale at school stations" | on |
| "Chance of survey probes in NPC loot, in percent" | 1.5 |
| "Chance of the launcher in NPC loot, in percent" | 0.5 |
| "NPC bid for ... Survey Data (ISK a unit)" | as in the table above |

The first five and the two loot chances apply without a restart. The others apply at the next client launch.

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
