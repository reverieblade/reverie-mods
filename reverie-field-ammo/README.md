# Reverie's Field Ammunition

Reverie's Field Ammunition lets you design your own ammunition and build it in space. You choose one part for each slot of a round at the Ammunition Workbench, and the Munitions Field Assembler rebuilds Tech I ammunition into your design from materials in your holds. There are no blueprints. There are 5,424 rounds, or 8,484 with Reverie's Ship Fuel, and every part trades one strength for another.

You need Reverie's Field Assemblers and Deployables, which adds the Munitions Field Assembler.

## What you can build

| Ammunition | Slots | Sizes | One batch |
|---|---|---|---|
| Projectile rounds | Cartridge, Filler, Charge | Small, Medium, Large | 100 rounds |
| Hybrid charges | Core, Jacket, Sabot | Small, Medium, Large | 100 charges |
| Frequency crystals | Lattice, Dopant, Mount | Small, Medium, Large | 1 crystal |
| Missiles | Warhead, Thruster, Casing, Seeker | Rocket to Torpedo | 10 to 100 missiles |

- A projectile's filler and a hybrid's core set the damage types. Lasers deal only EM and thermal damage.
- The other slots change range, falloff, tracking, capacitor need, or a missile's speed, flight time and explosion.
- A crystal you build wears out after a few hundred shots. Its mount decides how many.
- A missile has the most slots and takes the most material.

A round is named for its kind and a code for its parts, such as "Light Missile JS-11-K-9L". The parts are named for what they are made of, such as "Nocxium Casing" or "Fulleride Jacket".

## How to build a round

1. Fit a Munitions Field Assembler and undock.
2. Right-click the module and choose "Design Ammunition". The Ammunition Workbench opens.
3. Pick the kind of ammunition and its size on the left.
4. Look at the drawing of the round in the middle. Each section is one slot, and its label shows the part the design has there. Click a section or its label.
5. Pick a part on the "Schematics" tab, which lists the schematics you know for that slot. Each row shows what the part changes and every material it takes for one batch. An amount turns red when your holds are short of it. To read about a schematic, right-click its row and choose "Show Info".
6. Check the round at the top. "Materials" shows what one batch takes in all. "Outcome" shows each number that differs from the standard round, with the change in percent. "Batch Size" and "Build Time" are beside the button.
7. Open the "Attributes" tab to compare every number with the standard round, and the "Materials" tab to compare the batch with your holds.
8. Enter the number of batches you want in "Batches".
9. Click "Load Design", then activate the module.

Each batch takes Tech I ammunition of the same kind and size, plus the materials for your parts. Any Tech I ammunition of that kind and size will do. The assembler builds the number of batches you entered and then stops. The assembler stops sooner if the Tech I ammunition or the materials run out, or if you stop it. Activate it again to build the same number of batches again.

A batch takes 45 seconds, which is about what the assembler takes to build the same standard ammunition from a blueprint.

To change the design, load another one. To take it out, right-click the module and choose "Clear design". Loading a blueprint also replaces the design.

Fabricated ammunition is not sold on the market.

## Icons

Fabricated ammunition has icons of its own, so you can tell it from other ammunition in a hold. Each icon has a glowing section in the colour of the damage the round mostly deals.

| Colour | Damage |
|---|---|
| Blue | EM |
| Red | Thermal |
| Pale steel | Kinetic |
| Amber | Explosive |

## Schematics

You start with the plain parts for every slot. Every other part is learned from a schematic, such as "Fernite Cartridge Schematic". A schematic's icon is a gold sheet with its kind of ammunition on it, like the schematics of Reverie's Field Modifications.

- NPC wrecks sometimes hold a schematic. Elite, faction and officer ships hold one more often, and so do larger ships.
- Salvaging an NPC wreck sometimes turns one up as well.
- A pirate mostly carries schematics for the ammunition it fires. Blood Raiders and Sansha carry crystal parts, Guristas carry missile and hybrid parts, Serpentis carry hybrid parts, and Angels carry projectile and missile parts.

Schematics are normal items, so you can sell or trade the ones you don't need. The market lists them under "Blueprints & Reactions", in "Ammunition Schematics", with a group for each kind of ammunition. The mod puts none on sale, so every schematic on the market was found by a pilot. Bots sell the ones they loot on the market, and on a server with roaming traders the traders buy and sell them too, as they do the schematics of Reverie's Field Modifications.

To learn a schematic, right-click it in your hold or hangar and choose "Learn Schematic". The schematic is used up, and its part appears on the workbench's "Schematics" tab.

## With Reverie's Missile Rework

The Missile Rework is optional. Without it, missiles are EVE's own and your fabricated missiles cost about what other ammunition costs. With it, launchers fire more slowly and missiles hit harder, and each fabricated missile takes more material to match.

With the rework's "Missiles have the new look" setting on, a fabricated missile shows its parts in flight:

- Every fabricated missile has a white core in its ribbon.
- A pulse warhead glows brighter and makes a larger explosion.
- A thruster changes the ribbon. The Plasma Thruster leaves a longer, wider ribbon, the Fusion Thruster a long thin one, the Ion Thruster a violet one, and the Magpulse Thruster a short one with little smoke.
- A Radar Seeker flies straighter, and a Gravimetric Seeker weaves more.

## With Reverie's Ship Fuel

Ship Fuel is optional. With it installed, three more thrusters for missiles and three more charges for projectile rounds appear at the workbench. Each burns one of Ship Fuel's better fuels in place of the standard propellant.

| Part | Fuel | What it does |
| --- | --- | --- |
| Condensate Thruster | Volatile Condensate Fuel | 10% more missile velocity and flight time |
| Distillate Thruster | Refined Distillate Fuel | 20% more velocity, 15% more flight time |
| Fullerene Thruster | Fullerene Plasma Fuel | 30% more velocity, 25% more flight time |
| Condensate Charge | Volatile Condensate Fuel | The Nocxium Charge's range with more damage |
| Distillate Charge | Refined Distillate Fuel | The Rocket Fuel Charge's range with more damage |
| Plasma Fuel Charge | Fullerene Plasma Fuel | The Fullerite Charge's range with more damage |

- Every other part trades one thing for another. A fuel part is simply better than the standard one, and it costs fuel for every batch.
- Each fuel part has a schematic, found like the others.
- Without Ship Fuel the workbench does not offer these parts, and wrecks do not hold their schematics.
- If you remove Ship Fuel later, the rounds you built with these parts keep working. You cannot build more of them until Ship Fuel is installed again.

## Settings

| Setting | Default | What it does |
|---|---|---|
| Ammunition can be designed and built | on | Off stops the workbench and the assemblers. Rounds already built keep working. |
| Build time multiplier | 1 | Multiplies every batch's build time. |
| Chance of a schematic in a wreck | 4% | The chance for an ordinary NPC. |
| Chance of a schematic from salvage | 2% | The chance for an ordinary NPC's wreck. |
| Chance of designed rounds in a wreck | 3% | The chance for an ordinary NPC. Set it to 0 and NPCs carry none. |

Settings take effect without a restart.

## Loot and reprocessing

An NPC wreck sometimes holds a small stack of one designed round. The round is usually the kind of ammunition that pirate fires, in a size its ship would use. Elite, faction and officer ships carry them more often, and so do larger ships. The rest of a wreck's ammunition is the game's own, as it is without the mod.

You can reprocess a designed round, which gives back a share of the Tech I ammunition's minerals and of the materials for its parts, at the same yield as any other ammunition. A round with a fuel part gives back some of its fuel while Reverie's Ship Fuel is installed.

You don't need 100 of a design to reprocess it. A stack from a wreck is enough.

| Ammunition | Reprocessed in lots of |
|---|---|
| Projectile rounds, hybrid charges, rockets | 10 |
| Light missiles, heavy assault missiles | 5 |
| Heavy missiles | 2 |
| Cruise missiles, torpedoes, crystals | 1 |

## Removing the mod

The launcher takes every fabricated round and schematic out of the saved game when you remove the mod, since the game would no longer know them. The Tech I ammunition and materials that went into them are not given back. What your pilots have learned is kept in `_local/reverie-field-ammo/pilots.json` in case you install the mod again.

## Tests

```
node mods/reverie-field-ammo/test/run.js
```
