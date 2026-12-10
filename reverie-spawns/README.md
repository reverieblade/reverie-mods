# Reverie's Spawn Rules

Reverie's Spawn Rules makes the pirates in asteroid belts follow EVE's rules. Without it, a pirate can attack you in a belt in a 0.9 or 1.0 system, a faction commander can appear in high security, and five regions have the wrong pirates.

You need Reverie Core. Spawn Rules adds no items and changes nothing in the client.

## What changes

| Security | Pirates in a belt |
|---|---|
| 1.0 and 0.9 | None |
| 0.8 and 0.7 | 1 or 2 frigates |
| 0.6 and 0.5 | 1 to 3 frigates |
| 0.4 and 0.3 | 2 or 3 ships, from frigates to cruisers, rarely a battlecruiser |
| 0.2 and 0.1 | 2 to 4 ships, mostly cruisers and battlecruisers, rarely a battleship |
| 0.0 to -0.4 | 3 or 4 ships, cruisers to battleships, with frigate escorts |
| -0.5 and below | 3 to 5 ships, mostly battleships and battlecruisers, with frigate escorts |

- The security is the one you see in the game, which is the system's true security rounded to one decimal.
- Faction commanders and pirate haulers no longer appear in high-security belts. They still appear in low and null security.
- A faction commander flies a hull that the system's ordinary pirates fly. A commander battleship no longer appears in a 0.4 belt.
- Belt pirates already in a 0.9 or 1.0 system when the mod is installed are removed, without a wreck.
- Officers and capital ships are unchanged. They appear only in null security.
- Wormhole systems are unchanged. They have no belt pirates.

## Pirates by region

Five regions get the pirates EVE has there.

| Region | Without the mod | With the mod |
|---|---|---|
| Genesis | Sansha's Nation | Blood Raiders |
| Kador | Sansha's Nation | Blood Raiders |
| Fade | Guristas | Serpentis |
| Impass | Sansha's Nation | Angel Cartel |
| Feythabolis | Sansha's Nation | Angel Cartel |

A system that a pirate faction holds keeps that faction's ships.

## Settings

| Setting | Default | What it does |
|---|---|---|
| Belt pirates follow EVE's rules | on | Off gives belt pirates the game's own rules again. |
| Commanders and haulers in high security | off | On lets faction commanders and pirate haulers appear in high-security belts. |

Settings take effect without a restart.

## Removing the mod

Disable or remove the mod in the launcher. Belt pirates spawn by the game's own rules again, and nothing is left in the saved game.

## Tests

```
node reverie-spawns/test/run.js "<a clean EveJS 261130.2 folder>"
```
