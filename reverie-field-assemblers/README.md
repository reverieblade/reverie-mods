# Reverie's Field Assemblers and Deployables

Reverie's Field Assemblers and Deployables adds modules which build ammunition, drones, fuel and other supplies in space, so a ship can stay out for longer without going back to a station. A new deployable, the Mobile Field Refinery, refines ore, ice and salvaged alloys wherever you anchor it. With Reverie's Mining installed, three planetary deployables turn what you mine into planetary commodities. A Mobile Manufacturing Plant builds modules, charges and other items from blueprints, and a Mobile Shipyard builds ships which it launches straight into space.

## What you get

- **Eight field assemblers.** Each one is a mid-slot module that builds from a blueprint loaded into it, using materials from your ship's holds.
- **Ice Centrifuge I.** This mid-slot module extracts isotopes from ice in your holds and puts them in your Fuel Bay, or in the cargo hold if the ship has none.
- **Field Reprocessor I.** This mid-slot module reprocesses salvaged alloys and scrap into minerals and puts them in your Mineral Hold, or in the cargo hold if the ship has none.
- **Mobile Field Refinery.** You launch this deployable from your cargo hold like a mobile depot, and it refines ore, ice, alloys and scrap over time while burning isotopes from its own bay.
- **Three planetary deployables.** With Reverie's Mining installed, these deployables run the planetary industry schematics on the trace materials you mine.
- **Mobile Manufacturing Plant.** This deployable runs manufacturing jobs from the blueprints in its cargo bay.
- **Mobile Shipyard.** This deployable builds a ship as far as the materials in its bay allow, and launches the finished ship into space.

The modules and their blueprints are sold wherever the market sells Salvager I. The deployables and their blueprints are sold wherever the Mobile Depot Blueprint is.

## Which assembler builds what?

| Assembler | Builds | Skill |
|---|---|---|
| Munitions Field Assembler | ammunition, crystals, rockets and missiles | Industry |
| Drone Field Assembler | combat, logistic and EWAR drones | Industry |
| Supply Field Assembler | capacitor charges and nanite paste | Industry |
| Electronics Field Assembler | probes, scripts and command burst charges | Industry |
| Prospecting Field Assembler | mining crystals, mining drones and survey probes | Industry |
| Fuel Field Assembler | ship fuels (with Ship Fuel) and fuel blocks | Industry |
| Booster Field Assembler | boosters | Drug Manufacturing |
| Field Reactor | reaction materials | Reactions |

With Reverie's Ship Fuel installed, the Fuel Field Assembler builds pressurized fuels and fuel polymers for your ship, and fuel blocks with or without Ship Fuel. The Field Reactor loads reaction formulas instead of blueprints.

## How to use a field assembler

1. Fit the assembler and undock.
2. Drag a blueprint from any of your ship's holds onto the module. You can also right-click the module and choose "Load blueprint", which lists every blueprint that module can use.
3. Activate the module. The module takes the materials for one run from your holds and builds while it cycles. You'll get a message when the job starts and when it's done.
4. Leave the module running to build run after run. The module stops when the materials run out, when the product won't fit, or when you stop it.

You can also load a blueprint while docked. Open the Fitting window and drop the blueprint on the assembler, from the station hangar or from one of the ship's holds.

Only one blueprint fits in an assembler at a time. Loading another one sends the first back to the hold it came from. To take a blueprint out, right-click the module and choose "Unload blueprint". The right-click menu also shows what is loaded and how long the current job has left.

- Jobs take 0.15 times as long as in a station, so a job that takes an hour in a station takes 9 minutes. Your blueprint's material and time efficiency both count.
- A blueprint copy loses a run with each job and is used up at the last one. Originals and reaction formulas are never used up.
- The module keeps running when you warp, and you can start it while in warp.
- If you stop the module part way, the job is cancelled and its materials go back to your holds.
- If you dock, log off or leave the ship mid-job, the job and its materials are lost.
- Finished products go to the right hold for them. If there isn't room, they're ejected in a container beside the ship.
- A ship with a loaded assembler still fits in a Ship Maintenance Bay, and the blueprint stays loaded.

With Reverie's Field Ammunition installed, the Munitions Field Assembler also builds ammunition you design yourself. Right-click it and choose "Design Ammunition".

## Ice Centrifuge and Field Reprocessor

The Ice Centrifuge takes one unit of ice from your holds each cycle and gives you 75% of the isotopes in it, and no other ice products. One centrifuge keeps up with one Ice Harvester II. The centrifuge waits while there's no ice and carries on when you mine more.

The Field Reprocessor takes 20 m³ of alloys or scrap each cycle and gives you 40% of the minerals, with your Scrapmetal Processing skill on top, and stops when there are none left. Scrap means Metal Scraps, and with Reverie's Salvage and Reclamation the composite scrap of advanced wrecks too, which gives composites instead of minerals.

With Reverie's Ship Fuel installed, the Field Reprocessor also cracks the fuel polymers (Serocin Hydrocarbonate, Cytoserocin Polyol Gel and Fullerene Plasma Resin) into fuel at the same yield. The reprocessor takes them in whole portions of 100, as a station does, and puts the fuel in your Fuel Bay.

Both modules keep running when you warp, and you can start them while in warp. The refinery keeps working while you are away from it.

If you stop either module, it finishes the cycle it's on first. If you dock, log off or leave the ship part way through a cycle, the centrifuge loses the unit of ice it was working on. The reprocessor puts its alloys back in the hold they came from.

## Mobile Field Refinery

You launch the refinery the way you launch a mobile depot. The refinery takes a minute to come online, and after that only you can open it, from within 2,500 m. Put ore, ice, salvaged alloys or scrap in its cargo bay along with a few isotopes, and it refines them over time. The minerals go back into the same bay.

| | |
|---|---|
| Takes | ore, ice, salvaged alloys and scrap, compressed or not |
| Speed | 40,000 m³ an hour |
| Fuel | 100 isotopes of any kind for each hour of refining, or ship fuel with Ship Fuel |
| Yield | 50% plus your reprocessing skills, no tax |
| Cargo bay | 30,000 m³ |

To open the refinery's window, right-click the refinery in space and choose "Open Refinery". The window shows your ore on the left, what's being refined in the middle and what's been made on the right. "Stop Refining" pauses it, and "Start Refining" carries on where it left off. You can drop items straight onto the window to load them.

The refinery takes ore in whole portions, as a station does, and burns no fuel while it waits, and a unit of ice gives back far more isotopes than it costs to refine.

With Reverie's Ship Fuel, the refinery also burns every ship fuel. A unit counts for as many isotopes as its energy is worth, so a unit of Volatile Condensate Fuel (225 GJ) does the work of 2.25 isotopes. The lowest grade burns first, so isotopes go before your better fuel. The window gives the burn rate in GJ, 10,000 GJ an hour by default.

In every other way the refinery is a mobile depot. The refinery stops while it's reinforced and decays after thirty days abandoned. You can't launch it within 50 km of a station or stargate, 40 km of a control tower or 6 km of a Mobile Depot. The deployables in this mod can sit as close to one another as you like.

## Planetary deployables

With Reverie's Mining installed, three more deployables turn the trace materials you mine into planetary commodities. They run CCP's planetary industry schematics with the same inputs, outputs and cycle times as a colony's factories, and each one uses the model of an old starbase array.

| Deployable | Runs | Fuel an hour | Cargo bay |
|---|---|---|---|
| Mobile Planetary Refinery | raw planetary resources into basic commodities (15 schematics) | 10 isotopes | 10,000 m³ |
| Mobile Planetary Factory | basic into refined, and refined into specialized commodities (45 schematics) | 15 isotopes | 10,000 m³ |
| Mobile High-Tech Assembly Plant | advanced commodities (8 schematics) | 25 isotopes | 20,000 m³ |

You launch one the way you launch the Mobile Field Refinery. Right-click it in space and choose "Open Planetary Refinery", "Open Planetary Factory" or "Open Assembly Plant". A list down the left side of the window shows the schematics the structure can run, and you click a schematic to choose it, with no blueprint needed. The schematics whose materials are already in the cargo bay are listed at the top, under "Materials in Cargo Bay", and the ones with enough for a whole cycle come first.

Put the schematic's inputs and some isotopes in the structure's cargo bay, or drop them on the window. A cycle starts once the bay holds the inputs for a whole cycle. The inputs and the fuel are taken when the cycle ends, and the product goes into the same bay. The window shows each input in red while the bay holds too few for a cycle.

Clicking another schematic switches to it, and the window asks first when that would end a cycle under way. The new schematic's cycle starts from the beginning, and nothing is taken from the bay. "Stop Production" pauses the cycle, and "Start Production" carries on from the same point. The structure tells you when it stops because it ran out of materials or fuel, or because its bay is full.

With Reverie's Ship Fuel, the planetary deployables burn ship fuel too, in the same way as the refinery.

Without Reverie's Mining, stations don't sell the planetary deployables or their blueprints. A structure that is already in space says it needs Reverie's Mining and stops, and you can still open its cargo bay and scoop it.

## Manufacturing deployables

The Mobile Manufacturing Plant and the Mobile Shipyard build from blueprints in space, and you don't need any other Reverie mod to use them.

| Deployable | Builds | Fuel an hour | Cargo bay |
|---|---|---|---|
| Mobile Manufacturing Plant | anything a blueprint makes, except ships | 10 isotopes | 30,000 m³ |
| Mobile Shipyard | ships, except capital ships and freighters | 20 isotopes | 60,000 m³ |

You launch one the way you launch the Mobile Field Refinery. Right-click it in space and choose "Open Manufacturing Plant" or "Open Shipyard". Put a blueprint in the structure's cargo bay, or drop it on the window. The list down the left side of the window shows the blueprints in the bay, and you click a blueprint to choose it. The blueprints whose materials are in the bay are listed at the top, under "Materials in Cargo Bay". Blueprints the structure can't build are listed under "Cannot Be Built Here", and their tooltip says why.

The Mobile Manufacturing Plant runs whole jobs, as a station's factory does. A run starts once the bay holds its materials and the fuel for its build time. The materials and fuel are taken when the run ends, and the product goes into the same bay. A blueprint copy loses a run each time.

The Mobile Shipyard builds a ship a little at a time. The yard works while it has fuel, and builds as far as the materials in its bay allow. When the materials run out, the yard waits and carries on when you deliver more. Everyone nearby can see the unfinished hull beside the yard, which fills in as the build goes on. When the ship is finished, the yard launches it into space beside itself, ready for you to board.

If you choose another blueprint, the window asks first, and then the yard stops work on the ship and puts the materials it used back in the bay. If you scoop the yard, those materials go back in its bay and come with it. If a yard decays after thirty days abandoned, the unfinished hull and its materials are lost with it.

Build times are 0.15 times a station's, less the blueprint's time efficiency. The blueprint's material efficiency applies as it does in a station. With Reverie's Ship Fuel, both structures burn ship fuel too.

## With other Reverie mods

| Mod | What it adds |
|---|---|
| Reverie's Holds and Bays | The Drone Field Assembler adds a Drone Bay, the Ice Centrifuge a Fuel Bay and the Field Reprocessor a Mineral Hold. The modules also use the bays Holds and Bays adds. |
| Reverie's Ship Fuel | The Fuel Field Assembler builds pressurized fuels and fuel polymers. The Field Reprocessor cracks the polymers into fuel. The refinery and the other deployables burn ship fuel as well as isotopes. |
| Reverie's Salvage and Reclamation | The Field Reprocessor and the refinery take composite scrap and give back its composites. |
| Reverie's Wingmen | Hired pilots don't try to load your assemblers with charges, and they leave a loaded blueprint where it is. |
| Reverie's Data | You can load a blueprint from Data Storage or from a data chip. A blueprint you unload goes to Data Storage. |
| Reverie's Exploration | The Prospecting Field Assembler builds survey probes from their blueprints. |
| Reverie's Mining | Stations sell the three planetary deployables, which run the planetary industry schematics on the trace materials you mine. |

## Which holds the modules use

The modules take materials from your holds in this order:

1. The holds made for that material, such as a Mineral Hold for minerals. With Holds and Bays, its bays are used in its own priority order.
2. The cargo hold.
3. The Fuel Bay, last. Your ship runs on what's in it, so it's only used when nothing else has enough.

A job can take part of a material from one hold and the rest from the next. The modules never take anything from the Drone Bay, a Fighter Bay or Data Storage.

Products go to the hold made for them while it has room, then to the cargo hold. Drones go to the Drone Bay first. Ice products such as isotopes go to the Fuel Bay first.

Without Holds and Bays, the modules use the holds the ship already has.

## Settings

Open the mod's "Configure" form in the EveJS Launcher. Most changes apply without a restart.

| Setting | Default |
|---|---|
| "Field modules and deployables work" | on |
| "Sell the modules, deployables and blueprints on the market" | on |
| "Build time multiplier" | 0.15 |
| "Reaction time multiplier" | 0.15 |
| "Ice Centrifuge yield in percent" | 75 |
| "Field Reprocessor efficiency in percent" | 40 |
| "Field Reprocessor m³ a cycle" | 20 |
| "Refining speed in m³ an hour" | 40,000 |
| "Isotopes burned for each hour of refining" | 100 |
| "Base efficiency in percent" | 50 |
| "Hours of refining caught up after a pause" | 1 |
| "Refine ore", "Refine ice" and "Refine salvaged alloys" | on |
| "Cycle time multiplier" (planetary deployables) | 1 |
| "Fuel multiplier" (planetary deployables) | 1 |
| "Build time multiplier" (manufacturing deployables) | 0.15 |
| "Fuel multiplier" (manufacturing deployables) | 1 |

The market setting applies the next time the EVE client is launched.

## Installing

You need Reverie Core 0.5.0 or later and Reverie Client Data. In the EveJS Launcher, enable Reverie Core, then Reverie Client Data, then this mod. Client Data writes the new items into your EVE client when it launches.

The mod runs on the Native and Docker backends.

## Removing

Stop the game server, then click "Remove" in the EveJS Launcher. The launcher refuses while the server runs.

On removal the mod tidies your saved game:

- Any blueprint still loaded in an assembler goes back to its ship's cargo hold, or to the station hangar if the ship is docked and its cargo is full.
- Anything inside one of the mod's deployables in space goes to your hangar at the nearest station in the same system. If that system has no station, it stays where it is, and the removal message tells you. A ship half built in a Mobile Shipyard is lost, with the materials already worked into it.
- The Drone Field Assembler, the Ice Centrifuge and the Field Reprocessor give their ship a bay. Whatever no longer fits in the ship's own bay goes to its cargo hold, or to the station hangar if the ship is docked and its cargo is full.
- The mod's own items are deleted, with their blueprints. Your EVE client cannot show these items once the mod is gone.
- A copy of the saved game from before is kept in `_local/reverie/purges/`. The launcher's message names the folder.

On the Docker backend the saved game is out of the mod's reach, so it is left as it is.

## For server owners

- The assemblers park a loaded blueprint in the ship under flag 152, which no window shows. Each module's loaded blueprint and running job are kept in `_local/reverie-field-assemblers/assemblers.json`, so a restart keeps loaded blueprints. A job cut off by a restart gives its materials back.
- Centrifuge and reprocessor batches are kept in `processing.json`, and each refinery's progress in `refineries.json`, in the same folder. A refinery record from the old `_local/reverie-deployables` folder is copied over the first time the mod starts.
- The client script adds the "Load blueprint" menu and drag and drop, and asks the server what is loaded through a call the mod adds to `dynamicItemService` (`ReverieFieldAssemblersState`). The refinery window uses two more (`ReverieDeployablesRefinery` and `ReverieDeployablesRefineryRun`), and the planetary window three (`ReverieDeployablesPlanetary`, `ReverieDeployablesPlanetaryRun` and `ReverieDeployablesPlanetarySchematic`).
- Each planetary deployable's schematic and cycle progress are kept in `planetary.json`. The schematics come from CCP's static data through `tools/build-schematics.js`, which writes `defs/schematics.json`.
- Each manufacturing deployable's chosen blueprint and progress are kept in `manufacturing.json`, with the materials a shipyard has worked into its hull. A finished ship is created in space through EveJS's own inventory and space runtime, so every pilot in the system sees it at once.
- In a Scarlet tree the assemblers and processing modules are Scarlet's own, so the mod only adds the refinery.
- To reload the mod's code: `node mods/reverie-core/cli.js reload reverie-field-assemblers`.
- Test: `node mods/reverie-field-assemblers/test/run.js`.
