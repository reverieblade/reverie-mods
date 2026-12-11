# Reverie's Data

Reverie's Data adds Data Storage to every ship, a bay which holds blueprints, navigation logs, Sleeper and Triglavian records and every other kind of data. Data chips and Data Storage Extensions let you carry more of it, and NPC stations buy every kind.

## How it works

- **Data Storage on every ship.** Open it from the Inventory window or the ship's right-click menu with "Open Data Storage". Exploration hulls are built with more of it.
- **Data goes to Data Storage.** Drag data onto your ship or its cargo hold and it will be placed in Data Storage. Data cannot be carried in the cargo hold or any other hold.
- **Data chips.** A chip is a small container for data which is carried in the cargo hold. Assemble it, then drag data onto it. Chips take data and nothing else.
- **Data Storage Extensions.** A low-slot module which makes Data Storage larger while it is online.
- **Ship loss.** When a ship is destroyed, one roll decides everything in its Data Storage. Half of the time it is left in a Starship Datacore beside the wreck. Otherwise it is destroyed.
- **Starship Datacores.** Open one like any container in space and take the data. A datacore cannot be scooped or moved, and nothing can be put into it. The datacore leaves space once it is empty.
- **Buy orders.** Every kind of data which no NPC station bids for gets a buy order at one station in each solar system. The orders cover their whole region.
- **Selling data.** Move the data to your item hangar, then use "Sell This Item". Communications Logs, Encrypted Data Crystals and Recovered Data Cores are listed on the market under "Industrial Goods".

## What counts as data?

- Blueprints, originals and copies
- Interstellar Navigation Logs
- Encrypted Data Crystals, Communications Logs and Recovered Data Cores
- Sleeper Data Libraries, Neural Network Analyzers, Ancient Coordinates Databases and Sleeper Drone AI Nexuses
- Triglavian Survey Databases and the other Triglavian data items
- Data added by other Reverie mods

## How large is Data Storage?

| Hull | Data Storage |
|---|---|
| Frigates and destroyers | 6 m³ |
| Cruisers and battlecruisers | 10 m³ |
| Battleships, industrials and barges | 15 m³ |
| Capitals and freighters | 30 m³ |
| Heron, Probe, Imicus, Magnate, Zephyr | 50 m³ |
| Covert Ops frigates | 80 m³ |
| Astero | 100 m³ |
| Nestor | 150 m³ |
| Stratios | 200 m³ |

A capsule has none.

## Data chips

Every chip takes 0.5 m³ in the cargo hold.

| Chip | Holds |
|---|---|
| Small Data Chip | 2 m³ |
| Medium Data Chip | 4 m³ |
| Large Data Chip | 8 m³ |
| Huge Data Chip | 16 m³ |
| Giant Data Chip | 32 m³ |

Chips are sold on the market under "Data Chips", and their blueprints are sold with the container blueprints. Chips are built from Isogen and other minerals. The larger chips also need salvaged components, and the Giant Data Chip needs Sleeper components.

## Data Storage Extensions

| Size | T1 | Best meta | T2 |
|---|---|---|---|
| Small | 12 m³ | 14.4 m³ | 18 m³ |
| Medium | 24 m³ | 28.8 m³ | 36 m³ |
| Large | 48 m³ | 57.6 m³ | 72 m³ |

- T1 extensions are built from blueprints sold on the market.
- Meta extensions are found in NPC wrecks. Sleepers, Drifters and Triglavians drop them more often.
- T2 blueprints are invented from the T1 blueprints.
- Extensions are listed on the market under "Bay Extensions".
- An extension cannot be unfitted or taken offline while its room is in use.

## Selling data

Data is sold like any other item. Move it to your item hangar, right-click it and choose "Sell This Item".

| Data | Station bid, each |
|---|---|
| Communications Logs | 15,000 ISK |
| Encrypted Data Crystals | 25,000 ISK |
| Recovered Data Core | 60,000 ISK |

One station in each solar system that has an NPC station holds the buy orders. Each order covers its region, so the data sells from any station there.

All other data already has a bid from the EveJS market seed, and those bids are left as they are. The prices can be changed in `server/defaults.json` under `bids`.

Reverie Core writes the buy orders. The mod needs Reverie Core 0.6.2 or later for them.

## With other Reverie mods

| Mod | What it does with Data |
|---|---|
| Reverie's Holds and Bays | Required. Data Storage is one of its bays, so it shows on the bay meters and Loot All sends data there. |
| Reverie's Field Assemblers and Deployables | An assembler takes its blueprint from Data Storage or a data chip. A blueprint you unload goes to Data Storage. |
| Reverie's Exploration | Survey data is data, so it is carried in Data Storage and on data chips. |
| Reverie's Wingmen | Hired pilots keep the data they loot in Data Storage, and unload it into yours. |

## Settings

Open the mod's "Configure" form in the EveJS Launcher.

| Setting | Default |
|---|---|
| "Chance a Starship Datacore survives, in percent" | 50 |
| "Data Storage Extensions in NPC loot (multiplier)" | 1 |
| "NPC stations bid for data" | on |
| "Chip and T1 extension blueprints on the market" | on |

The first three apply without a restart. The blueprint setting applies at the next client launch.

## Installing

The mod needs Reverie Core, Reverie Client Data and Reverie's Holds and Bays 0.2.4 or later. Enable them in the EveJS Launcher, then enable this mod. Client Data writes the new items into your EVE client when it launches.

Data which is already in a cargo hold when the mod is installed stays there. You can move that data to Data Storage or sell it, but you cannot move it to another hold.

The mod runs on the Native and Docker backends.

## Removing

Stop the game server, then click "Remove" in the EveJS Launcher.

On removal the mod tidies your saved game:

- Data in Data Storage is moved to the ship's cargo hold, even past the hold's size. EveJS will not let a ship undock with an overfull cargo hold, so move the extra to a hangar first.
- Data on a chip is left where the chip was.
- Chips, extensions, datacores and the mod's blueprints are removed from the game. Data in a Starship Datacore in space is lost with it.
- The mod's buy orders are removed from the market.

## For mod authors

Another mod can name its own items as data and set the price that stations bid for them. In its type layer:

```js
contributes: { "reverie-data": { types: [997100], groups: [], bids: { 997100: 6000 } } }
```

Or while the server runs, through the `data` service:

```js
api.when("data", "1.0.0", (data) => {
  data.register("my-mod", { types: [997100], bids: { 997100: 6000 } });
  const placed = data.grant(ship, 997100, 5, { characterID }); // { stored, onChips, left }
});
```

`data.grant` fills Data Storage first and then the chips in the cargo hold.
