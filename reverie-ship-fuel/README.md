# Reverie's Ship Fuel

Every ship's reactor burns fuel from its fuel bay to recharge the capacitor. Isotopes are the plain fuel. Better fuels make the capacitor recharge faster while they burn.

## What you get

- **A fuel bay on every ship.** Its size depends on the hull's capacitor. The bay holds about two and a half hours of fuel at full recharge, and never less than 5 m³. Ships that already had a bigger fuel bay keep it.
- **A reactor that burns fuel.** In space the reactor burns fuel for the energy it puts into the capacitor, plus a little while idle and while moving. Docked ships burn nothing.
- **A full bay to start.** The first time a ship undocks with an empty fuel bay, it is filled with its race's isotope.
- **Five grades of fuel.** The grade with the biggest bonus in the bay burns first. Put a better fuel in the bay and it takes over at once. When it runs out, the reactor goes back to the next grade.
- **Thrusters in the fuel's colour.** A ship's thrusters burn in the colour of the fuel its reactor is burning. You see the colour on your own ship and on every other pilot's ship, so you can tell what a ship burns by looking at it. The isotopes burn in one colour, and every better fuel burns with a flame that changes colour from the nozzle to the tip.
- **Running dry.** A ship with no fuel recharges its capacitor at a tenth of its normal rate. Put fuel back in the bay and it recovers.
- **Fuel Scoop I.** A high-slot module for any ship. The scoop cuts ice like an ice mining laser and puts 10% of the ice's isotopes straight into your fuel bay, so you need no hold room for the ice. The scoop cannot cut ice that holds no isotopes, such as Gelidus.
- **Ice mining lasers on any ship.** Ice Mining Laser I and II, the ORE Ice Mining Laser and the Abyssal Ice Mining Laser are no longer limited to Expedition Frigates. A unit of ice is 1,000 m³, so you still need the hold room.
- **Fuel in NPC wrecks.** Most cruisers and bigger ships leave the isotopes left in their fuel bay, and smaller ships sometimes do. The isotope matches the NPC's faction. Fuel blocks turn up now and then, mostly on haulers.
- **Fuelled ships in a maintenance bay.** A Ship Maintenance Bay takes a ship with fuel in its fuel bay.

## Fuel grades

| Grade | Fuel | Energy a unit | Recharge bonus | How you get it |
|---|---|---|---|---|
| T1 | Helium, Nitrogen, Oxygen and Hydrogen Isotopes | 100 GJ | none | refining ice, Fuel Scoop I, wrecks |
| T2 | Pressurized Helium, Nitrogen, Oxygen and Hydrogen Fuel | 150 GJ | 5% | manufacturing |
| T3 | Volatile Condensate Fuel | 225 GJ | 12% | reprocessing Serocin Hydrocarbonate |
| T4 | Refined Distillate Fuel | 338 GJ | 10% | reprocessing Cytoserocin Polyol Gel |
| T5 | Fullerene Plasma Fuel | 506 GJ | 26% | reprocessing Fullerene Plasma Resin |

- T3 and T5 units are bulkier, so they empty a bay faster. T4 lasts longest.
- Cruise on T4, and move T5 into the fuel bay just before a fight.
- Each fuel's description in Show Info states its energy.

## Thruster colours

| Fuel | Thruster colour |
|---|---|
| Helium Isotopes | gold |
| Nitrogen Isotopes | blue |
| Oxygen Isotopes | green |
| Hydrogen Isotopes | red |
| Pressurized Helium Fuel | gold at the nozzle, then orange and red |
| Pressurized Nitrogen Fuel | pale blue at the nozzle, then blue and violet |
| Pressurized Oxygen Fuel | pale green at the nozzle, then green and blue |
| Pressurized Hydrogen Fuel | pink at the nozzle, then red and magenta |
| Volatile Condensate Fuel | pale yellow at the nozzle, then orange and deep red |
| Refined Distillate Fuel | white at the nozzle, then cyan, blue and violet |
| Fullerene Plasma Fuel | pink-white at the nozzle, then violet, blue and cyan |

- The isotopes burn in one colour.
- Every better fuel burns with a flame that changes colour from the nozzle to the tip.
- The engine glow, the trail and the engine's light take the fuel's colour.
- A better grade burns brighter and with a longer flame. Fullerene Plasma Fuel is the brightest.
- The colour changes a few seconds after another fuel starts to burn.
- A dry ship and an NPC's ship keep their own thruster colour.
- The warp flare keeps its own colour.

## Making fuel

| You make | From | Blueprint |
|---|---|---|
| Pressurized fuel, 100 a run | 150 isotopes, 40 Heavy Water, 20 Liquid Ozone | one per isotope |
| Serocin Hydrocarbonate | 1 Mykoserocin, 10 Strontium Clathrates, 150 Hydrocarbons, 150 Heavy Water | one per Mykoserocin colour |
| Cytoserocin Polyol Gel | 150 Serocin Hydrocarbonate, 4 Cytoserocin, 400 Atmospheric Gases, 400 Liquid Ozone, 5 fuel blocks | a reaction formula per Cytoserocin colour |
| Fullerene Plasma Resin | 100 Cytoserocin Polyol Gel, 100 Powdered C-540 Graphite, 300 m³ of one Fullerite | one per Fullerite |

These three polymers crack into fuel. Right-click one and choose "Reprocess".

| Polymer, 100 units | Gives at full yield |
|---|---|
| Serocin Hydrocarbonate | 100 Volatile Condensate Fuel, 10 of each isotope |
| Cytoserocin Polyol Gel | 100 Refined Distillate Fuel, 40 Volatile Condensate Fuel |
| Fullerene Plasma Resin | 100 Fullerene Plasma Fuel, 30 Refined Distillate Fuel, 30 Volatile Condensate Fuel |

Any colour of gas works. Each colour has its own blueprint, and only the number made changes.

## With other Reverie mods

| Mod | What it does with Ship Fuel |
|---|---|
| Reverie's Wingmen | Your pilots' ships burn fuel. At launch a pilot tops up its fuel bay with isotopes from your ship's holds, and never takes your better fuels. |
| Reverie's Holds and Bays | The fuel bay shows on the HUD's bay meters, which serve as a fuel gauge. |
| Reverie's Field Assemblers and Deployables | The Fuel Field Assembler builds pressurized fuels and fuel polymers, and the Field Reprocessor cracks the polymers into fuel. The Mobile Field Refinery burns ship fuel as well as isotopes. A unit counts for its energy, so one Volatile Condensate Fuel does the work of 2.25 isotopes. This needs Field Assemblers 0.2.1 or later. |

## Settings

Open the mod's "Configure" form in the EveJS Launcher. Changes apply without a restart.

| Setting | Default |
|---|---|
| "Ships burn fuel" | on |
| "A dry ship recharges slowly" | on |
| "Dry recharge in percent" | 10 |
| "Idle burn in percent of peak recharge" | 3 |
| "Thrust burn in percent of peak recharge" | 9 |
| "Ships start with a full fuel bay" | on |
| "Add-on bots burn fuel" | off |
| A recharge bonus for each of T2 to T5 | 5, 12, 10, 26 |
| "Thruster colour follows the fuel" | on |
| "Colour strength in percent" | 85 |
| "Better fuels burn with a gradient flame" | on |
| "Isotopes kept in percent" (Fuel Scoop I) | 10 |
| "NPC wrecks hold fuel" | on |

## Installing

The mod needs Reverie Core 0.5.0 or later and Reverie Client Data. In the EveJS Launcher, enable Reverie Core, then Reverie Client Data, then this mod. Client Data writes the new items into your EVE client when it launches.

The mod runs on the Native and Docker backends.

To update from 0.1.0, close the EVE client and use the launcher's "Update" button. The items you already own stay as they are. The three polymers called "Feedstock" in 0.1.0 take their new names, and all ten items take their new icons.

## Removing

Stop the game server, then click "Remove" in the EveJS Launcher. The launcher refuses while the server runs.

On removal the mod tidies your saved game:

- Most hulls have no fuel bay of their own. Isotopes in a fuel bay that is gone move to the ship's cargo hold.
- What does not fit in the cargo hold goes to the hangar of the station or structure the ship is docked in. A ship in space keeps it all in cargo, even past the hold's size. EveJS will not let a ship undock with an overfull cargo hold, so when that ship next docks, move the extra fuel to the hangar before you undock again.
- The mod's own items are deleted: the new fuels, the three polymers, their blueprints and formulas, and Fuel Scoop I. Industry jobs that use them are deleted too. Your EVE client cannot show these items once the mod is gone.
- A copy of the saved game from before is kept in `_local/reverie/purges/`. The launcher's message names the folder.

On the Docker backend the saved game is out of the mod's reach, so it is left as it is.

## Good to know

- The fitting window shows the hull's own capacitor recharge. The fuel bonus applies in space, and the capacitor on your HUD shows it.
- Bots run by the Playerbots add-on burn nothing in their own ships, unless you turn on "Add-on bots burn fuel".
- Capacitor boosters need no fuel.
- Jump fuel and reactor fuel share the fuel bay.
- Fuel Scoop I has a six-minute cycle, the same as Ice Mining Laser I.
