# Reverie's Missile Rework

Reverie's Missile Rework makes missiles heavy weapons. Launchers fire less often and each missile hits much harder, so a volley is worth waiting for and a launcher is worth fitting on any ship that has the slot. Missiles also get a new look in flight.

The mod is optional. Reverie's Field Ammunition works with it and without it.

## What changes

| | EVE | With the rework |
|---|---|---|
| Time between shots | 1× | 4× |
| Damage of each missile | 1× | 6× |
| Damage over time | 1× | 1.5× |
| Material to build a missile | 1× | 6× |
| Base price of a missile | 1× | 6× |

- Every launcher a ship can fit is changed, from rocket launchers to XL torpedo launchers. Rapid launchers are included.
- Every missile those launchers fire is changed, Tech II and auto-targeting missiles included.
- Defender missiles, bombs, probes and structure missiles are not changed.
- NPC missiles change in the same way. An NPC fires them a quarter as often and each one deals six times the damage.
- A missile blueprint takes six times the material for the same run and the same time.
- Flight, explosion radius and explosion velocity are not changed. Reload time is not changed.

## The new look

- A missile's exhaust burns in the colour of the damage it deals most of. EM is blue, thermal is orange-red, kinetic is white and explosive is amber.
- The exhaust is a long streak behind the missile.
- The warhead carries a flare in the same colour, which you can see from several kilometres away.
- A thin ribbon in the same colour follows the missile's path and fades behind it.
- The smoke is thinner and clears sooner.
- Missiles leave the launcher faster and weave more on the way in.
- The explosion is larger.
- One charge fired is one missile in flight. In EVE some launchers show several missiles for a single charge.
- Each effect is sized for the missile. A rocket has a small flare and a short ribbon, and a torpedo has a large flare and a long one.

The look changes nothing about what a missile does. It has its own setting, so you can keep the look with EVE's numbers, or the numbers with EVE's look.

## With Reverie's Field Ammunition

The missiles you design at the Ammunition Workbench are reworked with EVE's. Each one deals six times its damage and takes six times the material to fabricate. Projectile rounds, hybrid charges and crystals are not changed.

Without the rework, fabricated missiles cost about what other fabricated ammunition costs.

With the new look on, a fabricated missile shows its parts in flight. It has a white core in its ribbon, and its warhead, thruster and seeker change the flare, the ribbon and the weave.

## With Reverie Salvage

Salvage 0.5.0 adds reclamation missiles, which do no damage. With the new look on, they burn teal and leave a long ribbon with a white core. Fury and Rage reclamation missiles flare larger and leave a wider ribbon. Precision and Javelin ones fly straighter and leave a longer, narrower one. This needs Missile Rework 0.1.3 or later.

## With Reverie's Field Modifications

A launcher you modified keeps its modification when you turn the rework on or off. It takes the rework's slower rate of fire and stays as much faster than a plain launcher as it was before. This needs Field Modifications 0.1.2 or later, which checks every modified module when the server starts.

## Settings

| Setting | Default | What it does |
|---|---|---|
| Missiles are reworked | on | Off gives launchers and missiles EVE's numbers again. |
| Missile damage multiplier | 6 | Multiplies every missile's damage, material and base price. From 1 to 50. |
| Launcher cycle time multiplier | 4 | Multiplies every launcher's time between shots. From 1 to 20. |
| Missiles have the new look | on | Off gives missiles EVE's look again. |

Settings change the game's data. They take effect the next time you start the server and the game from the launcher.

## Install

The mod needs Reverie Core and Reverie Client Data. In the EveJS Launcher, enable Reverie Core, then Reverie Client Data, then this mod. Client Data writes the changes into your EVE client when it launches.

## Removing the mod

Disable or remove the mod and start the game from the launcher. Launchers, missiles and blueprints go back to EVE's numbers. The mod adds no items, so nothing is taken out of the saved game.

## Tests

```
node mods/reverie-missile-rework/test/run.js
```
