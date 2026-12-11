# Reverie's Salvage and Reclamation

The mod's ID stays `reverie-salvage`, since the launcher, the type layer's claims and other mods all refer to it by that ID.

Salvage turns a wreck into something worth working, the way an asteroid is. A wreck's hull holds a fixed amount of metal as alloys. Cutters take the hull apart into panels and containers, salvagers take the panels apart into the hold, and the pilot's choice of cutter, skills and time decide how much metal comes home. The mod also gives every salvage tool a full EVE-style ladder of variants with blueprints and invention, and decides what salvage gear and alloys NPC wrecks carry.

This is the first mod built for Reverie's Module Manager. This page is written as a design of record, so each section says what the mod does and whether it is built today in the main tree. Version 0.1, with its server side, type layer and client script, is in this folder and runs on a clean EveJS 261115.1 (see [Version 0.1](#version-01) below). The rest waits on the extraction steps at the end.

The full numbers, balance passes and history are kept in the design notes of the Scarlet server the mod was first built on, which are not part of this repository. This document is the mod's boundary: what it owns, what it leaves to other mods, and how it attaches to them.

## Version 0.6

Version 0.6 adds the Hull Cutter Upgrade, a low slot module that makes every hull cutter on your ship cut more hull each cycle and cycle faster. See [Hull cutter upgrades](#hull-cutter-upgrades).

- There are nine upgrades: Tech I, four meta models, Tech II, a Thukker make, a Domination make and an officer's piece.
- Each online upgrade raises the CPU that your cutters use.
- "Hull Cutter Upgrade I Blueprint" builds the Tech I upgrade and invents the Tech II blueprint.
- The Tech I cutters are now sold wherever the market sells "Salvager I", and "Hull Cutter Upgrade I" is sold wherever the market sells "Mining Laser Upgrade I".
- NPCs drop the upgrades from the same loot tables that give the cutters.
- With Field Modifications 0.3.0 or later, the Driven Relay and Quick Relay schematics change an upgrade.
- The `salvage` service is version 1.3.

Close the EVE client before you update, so Client Data can add the new items to it.

## Version 0.5.2

An emptied Reclamation Canister now disappears the moment you take the last item out, as an emptied Cargo Container does. Before this version an empty canister stayed in space for two hours.

## Version 0.5.1

Version 0.5.1 lets Reverie's Field Modifications change hull cutters. See [Works with](#works-with).

- A hull cutter that carries values of its own cuts with those values. This covers "Hull Cut per Cycle", "Plating Metal Kept", "Middle Metal Kept", "Core Metal Kept" and "Salvage Parts Found".
- Show Info on a modified cutter shows the same numbers the cutter cuts with.
- A cutter can't keep more than 99% of a metal.
- You need Field Modifications 0.2.0 or later for the cutter schematics.

## Version 0.5

Version 0.5 adds reclamation missiles, which salvage a wreck from a distance. See [Reclamation missiles](#reclamation-missiles).

- Six new charges carry a capture warhead: Reclamation Rocket, Light Missile, Heavy Assault Missile, Heavy Missile, Cruise Missile and Torpedo. They load into the ordinary launchers of their size.
- Six new blueprints build them, 100 charges a run. They are sold wherever the matching Scourge blueprint is sold.
- Each charge has two Tech II kinds, invented from its blueprint. Fury and Rage warheads take a larger share of the wreck with each hit and waste more of it. Precision and Javelin warheads take a smaller share, work longer and recover more.
- The wreck of a ship killed in combat remembers its hull, so the wreck of a pilot's Tech II ship holds composite scrap.
- Lock a wreck and fire. The warhead works the wreck for 10 to 30 seconds, by missile size, and the wreck's damage climbs while it works. Then the salvage is left in a Reclamation Canister beside the wreck. Fly to the canister and loot it. An emptied canister disappears, as an emptied Cargo Container does.
- New setting group "Reclamation missiles", with "Wreck HP per hit (multiplier)" and "Work time (multiplier)".
- The `salvage` service is version 1.2.

Close the EVE client before you update, so Client Data can add the new items to it.

## Version 0.4.1

The `salvage` service gains `scrapTypeIDs()`, so Reverie's Field Assemblers and Deployables can find the scrap. With Field Assemblers 0.2.1 or later, the Field Reprocessor and the Mobile Field Refinery take composite scrap in space.

## Version 0.4

Version 0.4 adds composite scrap. You need Reverie Core 0.5.0 and Reverie Client Data, and the mod works with or without the other Reverie mods.

- The wreck of a Tech II ship holds a few percent of the moon composites the hull was built from, as six new scrap items. Elite, commander and officer NPC wrecks hold some too. See [Composite scrap](#composite-scrap).
- Reprocess the scrap at any reprocessing facility to get the composites.
- The Salvage Hold takes composite scrap.
- The new setting "Composites left in an advanced wreck (%)" changes how much a wreck holds. 0 turns composite scrap off.
- The scrap items use CCP's icons for now.

Close the EVE client before you update, so Client Data can add the six items to it.

## Version 0.3.1

Version 0.3.1 works with EveJS 261115.1 and 261130.2.

- Since 261130 the game save refuses fields it does not know on a wreck record. A wreck's cutting state (the hull left to cut) and a panel's alloys are now kept in their own table, `salvageWreckState`, keyed by wreck ID. A row goes when its wreck is destroyed, finished or gone.
- At server start the mod moves any cutting state still on a wreck record into that table.
- **Before updating EveJS from 261115.1 to 261130.2,** update this mod and start the server once. This moves the cutting state out of the old save, so the update's save conversion does not stop on it. If EveJS has already been updated and setup stopped at the save conversion, run `node mods/reverie-salvage/tools/prepareSave261130.js --apply` from the EveJS folder, then run setup again. Without `--apply` it only reports what it would change. The tool keeps a copy of the save in `_local/backups` first.

## Version 0.3

Version 0.3 works with Reverie's Holds and Bays (`reverie-holds` 0.1) and needs Reverie Core 0.3.0.

- With Holds installed, every salvager carries a Salvage Hold of its own: 500 m³ on T1 and meta models, 750 m³ from T2 up. Each Field Reclaimer carries a Mineral Hold, 1,000 m³ on the T1 and 1,500 m³ on the T2. The hold is added to any hold of that kind the ship already has, and it shows on the module's attributes tab. The salvage layer hands Holds the list (`contributes` in `defs/layer.js`), and Holds puts the bays on the modules.
- With Holds installed, Holds handles Loot All in space for every bay, the Salvage Hold included. Salvage then leaves `Handle_Add` and `Handle_MultiAdd` alone, so the two mods never both replace them. Salvage loads after Holds (`loadAfter` in the manifest) so it can see that Holds is there.
- Without Holds, salvage works as in 0.2.

## Version 0.1

Version 0.1 carries salvage to a clean EveJS, server and client together. Its type layer adds the tool family, the blueprints, the Hull Cutter group and attributes, names, descriptions and icons, and the Reverie Client Data package (`mods/reverie-client`) writes that layer into the player's EVE client with no Python needed. The in-game script comes to the client at login.

**What it does:**

- Wreck cutting with every cutter in the family, on native NPC wrecks and on inventory wrecks with their stand-in hulls. CCP's three unpublished cutting lasers, 5241, 5243 and 5235, become the T1 Hull Panel Cutter, Precision Hull Cutter and Wreck Breaker.
- The tool family: 46 cutters and the salvager ladder (see [The tool family](#the-tool-family)), with nine new blueprints, CCP's three unused mining laser blueprints taken over for the T1 cutters, and invention.
- The type layer in `defs/layer.js`: the new types, the edits to CCP's types, the blueprints and recipes, 157 names and descriptions, and six icons (see [In the client](#in-the-client)).
- The client script `client/scripts/salvage.py`, sent at login.
- Panels on four CCP debris types under the names Hull Plating and Core Section, sized by the metal they hold.
- Panel salvaging, chunk by chunk, at the salvager shares above.
- The salvaging extras: the chance bonus, the empty factor, and the scrap and extra part rolls by hull size (moved here from the main tree's `npcLootOverhaul.js` into `server/lib/salvageTables.js`).
- Alloys from the hull on every salvage, scaled by the hull left on the wreck, and the alloy rolls on scavenger and hauler cargo.
- Guns destroy NPC wrecks and panels.
- The Salvage Hold rules: it takes Metal Scraps and Reinforced Metal Scraps, salvage fills it before cargo, and Loot All in space sends what it takes there. These rules do nothing yet with this mod alone. The only type in CCP's data with a Salvage Hold (`specialSalvageHoldCapacity`) is the unpublished Cockroach, so no ship a player can fly has one until the holds mod gives the hold to the salvagers and to hulls (checked 2026-11-25). In the main tree the holds come from the Salvage Hold Extensions and the salvagers' own bays. Since version 0.3 they come from Reverie's Holds and Bays (see [Version 0.3](#version-03)).
- The `salvage` service for other mods (under [Provides](#provides)).
- Salvage gear in NPC loot (version 0.2). Cutters and salvagers join the module pools of EveJS's own loot tables and drop like any other module, from plain T1 and meta models off ordinary NPCs up to the Angel officer pieces (see [Loot tables](#loot-tables)).
- A Configure form in the EveJS Launcher (version 0.2) for twelve settings, which apply without a restart (see [Settings](#settings)).
- The six T1 cutter blueprints on sale wherever Salvager I Blueprint is sold, and every one of them researches, copies and invents its T2 blueprint (see [Blueprints and invention](#blueprints-and-invention)).

**What waits for later versions:**

- bot salvagers, which need a bot mod that provides a `bot-jobs` service, and no such mod is published yet;
- the salvagers' own holds and the Field Reclaimer's mineral hold, which belong to the holds mod (done in version 0.3 with Reverie's Holds and Bays).

**The client and the server stay in step.** The server turns the layer on only while the client was patched with exactly that layer: the core compares the layer's sha-256 with the one in the client patch ledger. Until then the server has none of the new types, the three cutters are CCP's unpublished lasers under CCP's names (they still cut, because they keep their mining amount), and panels are the plain small, medium and large wrecks. A server whose players patch their own clients from the same mods can turn the layer on with `REVERIE_TYPE_LAYER=server`.

**Putting it into a client.** The mod needs Reverie Client Data (`reverie-client`), so under the EveJS Launcher enable Reverie Core, then Reverie Client Data, then this mod. The manifest cannot say so in `requires`: when the launcher plans a game server start it counts only server mods, so a requirement on a client package is never met there and the server refuses to start. Without the client package the new items stay off on the server as well, because the type layer only turns on when the client's ledger matches. The client package's helper composes the layer and writes it into the client on install, writes it again when the set of mods changes, and puts the client's own files back on disable or removal. Without the launcher:

```
node mods/reverie-core/cli.js client apply      (or client status, client restore; --client <tq folder>, --dry-run)
```

Both need every EVE client closed. A running game server takes the new and changed types within a few seconds, because the apply writes `_local/reverie/reload.json` and the core's hook point in `itemTypeRegistry.js` rebuilds the type index when the layer changes.

**Files:**

| File | What it is |
|---|---|
| `server/index.js` | every patch, hook handler and the service, declared in one place |
| `server/lib/wreckCutting.js` | cutting, panels, panel salvaging, the GM actions |
| `server/lib/inventoryWreckCutting.js` | stand-in hulls for wrecks that are plain items |
| `server/lib/cuttingLaserCatalog.js` | cutter profiles, alloys, panel types |
| `server/lib/salvageModuleFamily.js` | the tool family: every variant's tier, stats, price, name and description, the blueprints and invention |
| `server/lib/npcAlloyLoot.js` | hull minerals, hull alloys, cargo alloy rolls |
| `server/lib/salvageTables.js` | the salvaging extras |
| `server/lib/salvageHoldRouting.js`, `salvageHoldLootRouting.js` | the Salvage Hold rules and the Loot All routing |
| `server/lib/cutHelpers.js` | what a cutter needs from the mining runtime |
| `server/lib/reclamationMissiles.js` | the six reclamation charges, their blueprints and the Reclamation Canister |
| `server/lib/reclamationCaptures.js` | warheads at work: the work time, the damage shown, and the haul delivered |
| `server/lib/reclamationCanisters.js` | an emptied Reclamation Canister leaves space |
| `server/lib/game.js` | game modules through the core, the tunables and the player's settings |
| `edits/*.js` | the text regions put into four game files (see [Game files it changes](#game-files-it-changes)) |
| `defs/layer.js` | the type layer, built from the family and the catalog |
| `client/scripts/salvage.py` | the in-game script |
| `client/assets/*.png` | the six cutter icons |
| `test/run.js`, `probe.js`, `seedStore.js` | the offline test |

**Tunables:** the mod reads each tunable from the game's live tunables when the game knows the name, then from the environment, then from the player's settings (`preferences.json` in the mod folder, see [Settings](#settings)), then from `_local/reverie-salvage/tunables.json`. Both files are read again when they change. The names are the ones in the table under GM tools and tunables, plus `EVEJS_SALVAGE_CHANCE_BONUS` (15), `EVEJS_SALVAGE_EMPTY_FACTOR` (0.35), `EVEJS_SALVAGE_SCRAP` (1) and `EVEJS_SALVAGE_HOLD_AUTO` (on).

### Settings

The manifest's `settings` block gives the mod a Configure button in the EveJS Launcher. The launcher writes what the player saves into `preferences.json` in the mod folder, and keeps that file through mod updates. `server/lib/game.js` maps each key to its tunable (`PREFERENCES`) and reads the file by mtime, so a saved setting applies at the next roll or cycle with no restart. Every field is marked `restart: none`.

| Group | Setting | Key | Tunable | Default |
|---|---|---|---|---|
| Loot | Cutters and salvagers in NPC loot | `gearInLoot` | `EVEJS_SALVAGE_GEAR_LOOT` | on |
| Loot | Alloys from wrecks | `alloysEnabled` | `EVEJS_NPC_ALLOY_LOOT` | on |
| Salvaging | Salvage success bonus (percentage points) | `salvageChanceBonus` | `EVEJS_SALVAGE_CHANCE_BONUS` | 15 |
| Salvaging | Empty wreck chance (% of base game) | `emptyWreckPct` | `EVEJS_SALVAGE_EMPTY_FACTOR` (÷ 100) | 35 |
| Salvaging | Metal scrap (multiplier) | `scrapAmount` | `EVEJS_SALVAGE_SCRAP` | 1 |
| Salvaging | Salvaged alloys (multiplier) | `salvageAlloyAmount` | `EVEJS_SALVAGE_ALLOYS` | 0 |
| Salvaging | Hull metal recovered by a salvager (%) | `hullRecoveryPct` | `EVEJS_SALVAGE_HULL_RECOVERY` (÷ 100) | 0 |
| Salvaging | Composites left in an advanced wreck (%) | `compositeScrapPct` | `EVEJS_SALVAGE_COMPOSITES` (÷ 100) | 3 |
| Salvaging | Salvage Hold first | `salvageHoldFirst` | `EVEJS_SALVAGE_HOLD_AUTO` | on |
| Cutting | Hull metal a cutter can free (%) | `cutRecoveryPct` | `EVEJS_CUT_RECOVERY` (÷ 100) | 20 |
| Cutting | Cutting speed (multiplier) | `cutSpeed` | `EVEJS_CUT_SPEED` | 1 |
| Cutting, advanced | Salvage containers per cut wreck | `cutContainers` | `EVEJS_CUT_CONTAINERS` | 2 |
| Cutting, advanced | Cut wreck lifetime (minutes) | `cutWreckMinutes` | `EVEJS_CUT_WRECK_HOLD_MINUTES` | 30 |
| Reclamation missiles | Wreck HP per hit (multiplier) | `captureSpeed` | `EVEJS_CAPTURE_SPEED` | 1 |
| Reclamation missiles | Work time (multiplier) | `captureTime` | `EVEJS_CAPTURE_TIME` | 1 |

The probe checks that every field has a tunable and that every default is the code's own.

**In this repository:** the main tree already has all of this in its own files (`services/salvage/`). The mod checks for those files when it loads, and if they are there it logs one line and stays idle, so it never cuts a wreck twice.

**Testing:** `node mods/reverie-salvage/test/run.js "<a clean EveJS root>"` builds a throwaway install in the temp folder. The suite copies that EveJS's `server/src` and a few static tables and links its `node_modules`, without changing the source install. The suite then:

- enables the core and the mod with the core's CLI;
- loads the patched game modules and checks each way in;
- composes the type layer and checks that the server's item types, dogma and blueprints take it, and that panels take the debris types only while the layer is on;
- follows one pilot from the blueprint market through research, invention, building, fitting, cutting, salvaging and refining (`workflow.js`);
- disables the mod and checks that the game files are back byte for byte.

An install where the launcher has already written the core's regions into the game files cannot serve as the clean tree.

## What the mod does

### Wreck cutting

- **Every wreck can be cut.** NPC kills leave native wrecks that know their ship. Plain wreck items with no ship behind them (salvage contract fields, derelict fleets, mission wrecks, ship kills) get a stand-in hull, a T1 ship of the wreck's race and size read from the wreck type and the item's name. The stand-in and the cutting state live on the item (`customInfo.evejsWreckCut`), so they survive reloads and restarts.
- **Cutting HP grows with the hull.** A wreck's cutting HP is its hull's mineral volume against a destroyer's (1,010 m³ is 1,000 HP), raised to `EVEJS_CUT_HP_EXPONENT` (0.73 by default, so a Tempest is about 25,000 HP), and never below the wreck's own structure or the frigate and destroyer floors. The cutting HP is fixed when the first cut lands.
- **Potential.** What a perfect cutter would keep is `EVEJS_CUT_RECOVERY` (0.2 by default) of the hull's minerals, as alloys, less any share already shot away. Each cutter reach gets its own potential on the wreck, rolled at the first cut.
- **Three bands.** Each cutter has a reach for plating minerals (Tritanium, Pyerite), middle minerals (Mexallon, Isogen, Nocxium) and core minerals (Zydrine, Megacyte, Morphite). Alloys form on the key minerals it freed.
- **What comes off.** As the HP falls, the wreck sheds panels (Hull Plating, or Core Section when rare-rich, named after the ship) and `EVEJS_CUT_CONTAINERS` cargo containers holding the wreck's other salvage. At 0 HP the wreck goes, and any cargo still in it goes into a loot container.
- **A wreck being cut stays** at least `EVEJS_CUT_WRECK_HOLD_MINUTES` after each cut.
- **Several cutters on one wreck** add their HP, and the alloys each cycle frees are kept at the rates of the cutter that made that cut.
- **Guns destroy wrecks as before**, and the hull lost to gunfire is metal lost.

### Panels

- Panels are small wrecks that hold alloys. They use four CCP debris wreck types that nothing in CCP's data spawns: 75781 and 80246 for Hull Plating, 80247 and 90038 for Core Section.
- A panel's size follows its volume: small under 400 m³, medium under 4,000 m³, large above that, needing one, two or three salvager successes.
- The server gives each panel a ball radius of 0.9 × ∛volume, clamped to 6–40 m. The in-game script (`evejs_salvage.py` in the main tree, `client/scripts/salvage.py` in the mod) scales the debris model to that radius.
- Access difficulty follows the panel's size, not the reused type.

The panel types' info window still shows the old types' figures (see Open work).

### Salvaging

- A salvager on a panel takes it apart chunk by chunk. The salvager keeps its share (Salvager II 95% common and 85% rare, Salvager I 85% and 70%, any other 75% and 50%, plus 2% for each Salvaging level) and fills the hold in whole units, rarest alloy first. What does not fit stays on the panel.
- A salvager straight on a wreck still gets the old roll, `EVEJS_SALVAGE_HULL_RECOVERY` of the hull, which is 0 by default (the development server plays at 0 too), so bare salvage gives parts, scrap and the size-based alloy roll, and the hull's metal waits for a cutter. At 0.25 a bare salvage would keep more of the middle metals than the Hull Panel Cutter and Salvager I together (0.6 × 0.45 × 0.85 ≈ 0.23). On a part-cut wreck it gets only the hull share and parts still on the wreck.
- The salvaging extras on every salvage success: the chance bonus, the empty factor and the extra scrap and salvage rolls by hull size (`SALVAGE_SCRAPS`, `salvageExtras`).

### Composite scrap

Composite scrap is how a salvager gets the advanced materials of Tech II construction without mining a moon. A Tech II hull is built from moon composites, and its wreck still holds a few percent of them as scrap. Reprocess the scrap at any reprocessing facility to get the composites.

Most wrecks hold none. These do:

| Wreck | What it holds |
|---|---|
| A Tech II ship | 3% of the composites its components were built from |
| An elite NPC, such as an Arch Gistii or a Dire Pithi | A quarter of what the Tech II hull of its size holds |
| A commander NPC, such as a Domination or Dread Guristas ship | Half |
| An officer | All of it |

An ordinary NPC and a Tech I hull hold none. Rogue drones hold none.

Which carbide you get follows who built the hull:

| Hull | Scrap | Reprocesses into |
|---|---|---|
| Minmatar, Angel Cartel | Fernite Carbide Scrap | 100 Fernite Carbide, 22 Sylramic Fibers, 1 Plasmonic Metamaterials |
| Caldari, Guristas | Titanium Carbide Scrap | 100 Titanium Carbide, 22 Sylramic Fibers, 1 Nonlinear Metamaterials |
| Gallente, Serpentis | Crystalline Carbonide Scrap | 100 Crystalline Carbonide, 22 Sylramic Fibers, 1 Photonic Metamaterials |
| Amarr, Blood Raiders, Sansha's Nation | Tungsten Carbide Scrap | 100 Tungsten Carbide, 22 Sylramic Fibers, 1 Terahertz Metamaterials |
| Any of them | Composite Circuitry Scrap | 10 Fullerides, 9 Phenolic Composites, 4 Nanotransistors |
| Any of them | Reactor Core Scrap | 4 Ferrogel, 2 Hypersynaptic Fibers, 1 Fermionic Condensates |

- The amounts are before the reprocessing facility's yield.
- A Tech II frigate's wreck holds about 14 units of its carbide scrap and 3 of circuitry scrap. Reactor Core Scrap is rare on small hulls, and a battleship holds a few dozen units.
- The scrap comes with the wreck's salvaged parts. A salvager brings it in from a plain wreck, and a cut wreck hands it out in its containers. A Wreck Breaker ruins half of it, as it does the parts.
- A damaged wreck holds less, in step with its hull.
- A pilot's or a bot's ship leaves a wreck that only names its race and size. When the ship is killed in combat the mod records the hull on the wreck (`inventoryWreckCutting.rememberHull`), and the scrap is counted from that hull. The wreck's metal still comes from the Tech I stand-in hull.
- The Salvage Hold takes composite scrap.
- The setting "Composites left in an advanced wreck (%)" changes the 3%. 0 turns composite scrap off.

The code is in `server/lib/compositeScrap.js`.

### Reclamation missiles

Reclamation missiles salvage a wreck from as far away as the missile flies.

- **Six charges** load into the ordinary launchers: Reclamation Rocket, Reclamation Light Missile, Reclamation Heavy Assault Missile, Reclamation Heavy Missile, Reclamation Cruise Missile and Reclamation Torpedo. Each is a copy of its Scourge charge with no damage, and the same flight time, speed and skill needs.
- **Wrecks only.** Lock a wreck and fire. The launcher refuses any other target and says "Reclamation missiles can only be fired at a wreck."
- **The warhead works the wreck.** On impact it reserves a share of the wreck's cutting HP, then works for a while. The wreck's damage climbs as it works.
- **The haul is left in a Reclamation Canister** beside the wreck when the work time is up. Nothing goes to your ship. Every warhead you put into one wreck fills the same canister while that canister is in space.
- **An emptied canister disappears** the moment you take the last item out, as an emptied Cargo Container does. A warhead that lands afterwards leaves a new canister.
- **The wreck's cargo stays in the wreck.** Loot it as usual. A wreck worked down to 0 HP goes when its last warhead is done, and its cargo goes into a loot container.
- **The haul** is alloys from the wreck's hull, plus a share of its salvage parts. A warhead is cruder than a cutter, so it frees less metal than a careful cut.
- **Grouped launchers** fire one missile that carries the share of every launcher in the group.

| Charge | Wreck HP per hit | Work time |
|---|---|---|
| Reclamation Rocket | 700 | 10 s |
| Reclamation Light Missile | 1,000 | 12 s |
| Reclamation Heavy Assault Missile | 2,000 | 15 s |
| Reclamation Heavy Missile | 2,500 | 20 s |
| Reclamation Cruise Missile | 6,000 | 25 s |
| Reclamation Torpedo | 8,000 | 30 s |

- Each level of Salvaging adds 5% to the HP per hit. No new skill is needed.
- The warhead keeps 45% of a perfect cutter's plating minerals, 30% of the middle minerals and 10% of the core minerals as alloys. The warhead also brings back 60% of the salvage parts on the share it took.
- "Wreck HP per hit (multiplier)" scales the HP per hit. "Work time (multiplier)" scales the work time. At 0 the haul arrives straight away.

Each charge has two Tech II kinds. The numbers are multiples of the Tech I charge's.

| Tech II kind | Charges | Wreck HP per hit | Work time | Plating, middle and core minerals kept | Salvage parts |
|---|---|---|---|---|---|
| Fury, Rage | light, heavy and cruise are Fury; rocket, heavy assault and torpedo are Rage | 1.6× | 1× | 34%, 22%, 6% | 40% |
| Precision, Javelin | light, heavy and cruise are Precision; rocket, heavy assault and torpedo are Javelin | 0.7× | 1.3× | 60%, 45%, 20% | 85% |

| Item | Built from |
|---|---|
| Reclamation charges | a blueprint copied from its Scourge blueprint, 100 charges a run |
| Tech II reclamation charges | a blueprint invented from the Tech I reclamation blueprint, as the Scourge Tech II blueprints are from theirs |
| Reclamation Canister | Cargo Container, which is never built or sold |

The blueprints cost 1.5 times their Scourge blueprints, and they are stocked wherever those are.

The code is in `server/lib/reclamationMissiles.js`, `server/lib/reclamationCaptures.js` and `wreckCutting.reserveCapture`.

### The tool family

Every cutter and the salvager has a full ladder, with a Minmatar flavour: T1, four meta tiers, T2, a Thukker make, a Domination make, Gistum C to X deadspace models, named Angel officer pieces and a civilian model. Types are `992000 + family × 20 + tier`; CCP's own types (5241, 5243, 5235, 25861, 30836) keep their IDs and only get their place on the ladder.

| Family | Kind | T1 | T2 |
|---|---|---|---|
| Hull Panel Cutter | the careful cutter, most metal from each wreck | 5241 | 992005 |
| Precision Hull Cutter | keeps the core | 5243 | 992025 |
| Wreck Breaker | fast, keeps the plating, ruins half the parts | 5235 | 992045 |
| Plasma Hull Torch | the fastest, with heavy capacitor use | 992060 | 992065 |
| Field Reclaimer | no panels, minerals straight into the hold | 992080 | 992085 |
| Hold Breacher | the cargo whole in one container on the first cycle | 992100 | 992105 |
| Salvager | the panel salvager, with a salvage hold of its own on every tier when holds is installed | 25861 | 30836 |

The cutters sit in their own group, Hull Cutter (990050), with five attributes of their own in place of the mining ones: Hull Cut per Cycle (7900), Plating Metal Kept (7901), Core Metal Kept (7902), Salvage Parts Found (7903) and Middle Metal Kept (7904).

The code is in `server/lib/salvageModuleFamily.js`. The salvagers' holds come from Holds and Bays.

### Hull cutter upgrades

A Hull Cutter Upgrade fits in a low slot and works on every hull cutter on the ship while the upgrade is online. Each upgrade raises the hull that a cutter removes each cycle, shortens the cutter's cycle and raises the CPU the cutter uses. Several upgrades multiply together with no stacking penalty, as Mining Laser Upgrades do. Salvagers, mining lasers and reclamation missiles are not affected.

| Upgrade | Type | Hull cut | Cycle time | Cutter CPU | Needs Salvaging |
|---|---|---|---|---|---|
| Hull Cutter Upgrade I | 992140 | +5% | -3% | +10% | I |
| Restrained Hull Cutter Upgrade | 992141 | +6% | -3.5% | +8% | I |
| Meta models 2 to 4 | 992142–992144 | +7% to +8% | -4% to -5% | +9% to +8.5% | I |
| Hull Cutter Upgrade II | 992145 | +9% | -5.5% | +12.5% | IV |
| Thukker make | 992146 | +9.5% | -6% | +6% | I |
| Domination make | 992147 | +10.5% | -7% | +8% | I |
| Tobias' Modified Hull Cutter Upgrade | 992152 | +12% | -9% | +10% | V |

- The upgrades sit in their own group, Hull Cutter Upgrade (990055), with two attributes of their own: Hull Cut Bonus (7905) and Hull Cutter Cycle Time Bonus (7906). The CPU penalty is CCP's attribute 1082.
- One dogma effect (13920) carries the three bonuses to the cutters' group, so the fitting window and the server work out the same numbers.
- The cutting cycle reads a cutter's hull cut from the fit, so the bonus reaches the wreck. The cycle time and the CPU come from the fit already.
- Every upgrade reprocesses into minerals. The Tech I and faction models give the Tech I recipe, meta models give nine tenths of that recipe, and the Tech II model gives the Tech I recipe and the Tech II parts.
- The icon is CCP's Mining Laser Upgrade icon in the cutters' teal, with a cut hull plate in the middle. `tools/ClientMods/make_cutter_upgrade_icon.py` in the main tree draws the icon.

### Blueprints and invention

- Three unused CCP mining laser blueprints are taken over for the T1 cutters: 28751, 22922 and 28749.
- Nine new blueprints from 992500: T1 for the three new kinds, and T2 for all six cutter families. The T2 recipes use the alloys salvage gives, so salvage feeds better salvage gear.
- Every T1 cutter blueprint, the three taken over and the three new, researches material and time efficiency, copies, and invents its T2 blueprint. Invention follows Miner I's: 34%, 10 runs, two Mechanical Engineering and two Laser Physics datacores, with Laser Physics, Mechanical Engineering and Minmatar Encryption Methods. The new blueprints take their research and copying times from Salvager I Blueprint.
- Hull Cutter Upgrade I Blueprint (992640) builds the Tech I upgrade from minerals, in the amounts Mining Laser Upgrade I takes, and invents Hull Cutter Upgrade II Blueprint (992645). The Tech II recipe takes a Hull Cutter Upgrade I and the same Tech II parts as the Tech II cutters.
- Meta, faction, deadspace and officer variants have no blueprint and come from loot.

The T1 blueprints are seeded at the Scarlet hub.

**On the market (v0.1, 2026-11-25).** The six T1 blueprints are sold wherever the server's market sells Salvager I Blueprint, in the same quantity, at that station's Salvager I Blueprint price times the ratio of base prices. Hull Panel Cutter I and Wreck Breaker I Blueprints cost what Salvager I Blueprint does (332,640 ISK base), Precision Hull Cutter I Blueprint 1.25 times that, and the three new kinds' blueprints 1.5 times. The base prices CCP left on the three taken-over blueprints belong to the mining lasers they were, so the layer replaces them. The layer lists the six as `marketStock`, and Reverie Core writes the stock into the market. The stock appears while this mod runs and the client has the layer, and it goes again when the mod is disabled. T2 blueprints come only from invention.

**Modules on the market (version 0.6).** The six Tech I cutters are sold wherever the market sells Salvager I, at that station's Salvager I price times the ratio of base prices. Hull Cutter Upgrade I is sold wherever the market sells Mining Laser Upgrade I, at the same price, and Hull Cutter Upgrade I Blueprint is sold with the other Tech I blueprints. Salvager I is CCP's own module and is on the market already. Meta, Tech II, faction and officer models are never seeded, and they come from loot, invention and building.

### Loot tables

The mod owns every salvage-related roll on NPC wrecks:

- **Salvage gear** (hook `loot.selectorKind`, `EVEJS_SALVAGE_GEAR_LOOT`, in the mod since 0.2.0). There is no roll of the mod's own. EveJS's loot tables draw modules from pools that its selectors build (weapons, launchers, tank, capacitor and propulsion groups), and the mod's text region in `npcLoot.js` lets every family variant count as a module there, in every size band, since a cutter fits any hull. The tables' own rules then decide which models a table can give:
  - the low-tier pools of belt and mission NPCs take the T1 and meta models (28 types: the six T1 cutters, Salvager I, Hull Cutter Upgrade I and the four meta tiers of the five laddered families);
  - T2 never drops, as nothing T2 does from these tables;
  - Angel deadspace tables take the Domination makes (selector `Domination`) and the Gistum C to X models (selector `Gist`);
  - Angel officer tables take the officer pieces through their officers' names (Gotan, Hakim, Tobias and Mizuro);
  - belt commanders' faction pools and overseers' special pools take every special make, Thukker and Civilian included.

  Each model is one more entry in its pool, so it is exactly as likely as any other module there. With clean EveJS 261130.2's tables (workflow step 8 prints the pools), the gear is 28 of 137 types in the small module pool, 28 of 136 medium and 28 of 119 large, 5 of 69 Domination modules, 16 of 81 Gist modules and 5 of 55 Angel officer modules. Worked through the tables' empty chances, entry counts and selector weights, one given model drops from about 0.2% of belt frigate kills, and some piece of salvage gear from about 5% of belt frigates, 7% of belt cruisers and 12% of belt battleships, 2% of mission frigates, 4% of belt commanders, 8% of Angel deadspace NPCs and 15% of Angel officers (an officer piece). Only types the server knows can be in a pool, so with the type layer off the hook leaves every type to the tables' own rules and CCP's three mining lasers stay out. The setting clears npcLoot's pool cache when it changes, so turning it off or on takes effect at the next roll. In the main tree the loot overhaul's `rollSalvageGear` gives the gear instead, and the mod stays idle there.
- **Alloys in wreck cargo** (`npcAlloyLoot.rollAlloyDrops`, `EVEJS_NPC_ALLOY_LOOT`). Only scavenger-named ships and some haulers carry alloys, salvaged parts and scrap as cargo. A warship's wreck has none until it is cut or salvaged.
- **Hull alloys** (`npcAlloyLoot.hullMinerals`, `hullAlloys`, `salvageHullAlloys`). The metal a hull holds, which cutting and salvaging draw on.
- **Scrap** (`carriesSalvage`, `rollScrap`). Metal Scraps on the wrecks of ships that would carry them.
- **Salvaging extras** (`salvageChanceBonus`, `salvageEmptyFactor`, `salvageExtras`), described under Salvaging.

In the Scarlet build these rolls are written into npc-loot's file, `npcLootOverhaul.js`. On a clean EveJS the gear joins the game's own loot pools (the `npcLoot.js` text region) and the cargo alloy roll is added to the game's own loot table (a postfix on `npcLoot.rollNpcLootEntries`). If an npc-loot mod is published with a way to add rolls, these rolls are meant to move into it.

### Alloy volumes

Each alloy is 1.5 times the volume of the minerals it refines into, from 77.82 m³ for Plush Compound down to 0.03 m³ for Opulent Compound. This is a type edit on CCP's alloys (group 355).

### Bot salvagers (Scarlet only, not in this mod)

On the Scarlet server, a share of non-combat pilots (`EVEJS_BOT_SALVAGER_SHARE`, picked by a personality trait so the same pilots salvage every time) buy a cutter and a salvager that fit their ship, cut the wrecks in their system, salvage the panels and bring the metal home for the sell job.

- A run starts when the pilot's system holds at least `EVEJS_BOT_SALVAGE_MIN_WRECKS` wrecks with no pirate within 100 km, no station mission and no other bot's claim, and the pilot can get gear it can fit and use, spending at most `EVEJS_BOT_SALVAGE_GEAR_SHARE` of its wallet.
- The run's stages are gear, fit, fly, return and restore. The run stops at 45 minutes, a full hold or no wrecks left, and leaves the rest of a big wreck for whoever comes next.
- A salvage pilot keeps one cutter and one salvager in its hangar, and bot mining fits never take a cutter.

On Scarlet the bot code calls the salvage run by name in four places. This mod does not carry the run, which waits for a published bot mod that provides a `bot-jobs` service (see [Bots](#bots-planned)).

### In the client

- **Type layer** (`defs/layer.js`, built 2026-11-25). The layer holds:
  - the Hull Cutter group, cloned from Strip Miner;
  - the five cutter attributes, cloned from mining ones, with names and tooltips;
  - the three CCP cutters under their family names, published in the Salvage Tools market group, with the cutter attributes in place of the mining amount;
  - the ladder fields on Salvager I and II;
  - the 54 new variants and 9 new blueprints, each cloned from its CCP source;
  - the three taken-over blueprints with their new recipes and invention;
  - the alloy volumes;
  - the four panel types with their names and debris models.

  The core composes it with the other enabled mods' layers into `_local/reverie/typeLayer.json`. The core's type layer then applies it on the server, and the reverie-client package writes it into the client. Messages use the mod's block from 9,710,000.
- **Icons.** The six cutter icons, 64 by 64, on icon IDs 1063, 1665, 1036, 1459, 1460 and 1461, written over those icons' own files in the client by re-pointing their index lines.
- **Script** (`client/scripts/salvage.py`, delivered at login through the core). The script does three things:
  - it scales each panel's debris model to the panel's ball radius;
  - it draws a cutter's beam without the mining rock effect;
  - it adds the cutter group to the client's turret groups, so cutters get a turret at all.

  It reads the panel models and the cutter types from `REVERIE_DATA`, which the layer fills, and does nothing to anything else.

### GM tools and tunables

GM actions: the `salvage` service's `gm(body, context)` takes `wrecks`, `cut`, `salvage`, `debris` and `respawn`. The mod adds no GM command of its own. On the Scarlet server the same actions, with `types`, `applyTypes` and the bot actions, are reached through its own GM tools.

Live tunables:

| Tunable | What it sets |
|---|---|
| `EVEJS_CUT_RECOVERY` | the share of a hull's minerals a perfect cutter keeps |
| `EVEJS_CUT_SPEED` | multiplies every cutter's HP per cycle |
| `EVEJS_CUT_HP_EXPONENT` | how cutting HP grows with the hull |
| `EVEJS_CUT_PANEL_EXPONENT` | how the panel count grows with the hull |
| `EVEJS_CUT_CONTAINERS` | how many cargo containers come off a wreck |
| `EVEJS_CUT_WRECK_HOLD_MINUTES` | how long a cut keeps a wreck in space |
| `EVEJS_SALVAGE_HULL_RECOVERY` | the hull share a salvager gets straight off a wreck |
| `EVEJS_SALVAGE_ALLOYS` | whether direct salvage gives alloys |
| `EVEJS_SALVAGE_GEAR_LOOT` | whether salvage gear is in the NPC loot pools |
| `EVEJS_NPC_ALLOY_LOOT` | alloys in wreck cargo |
| `EVEJS_CAPTURE_SPEED` | multiplies the wreck HP each reclamation missile works loose |
| `EVEJS_CAPTURE_TIME` | multiplies how long a reclamation warhead works |

## What it leaves to other mods

| Feature | Where it lives |
|---|---|
| Refining alloys and scrap in space (the Field Reprocessor and the Mobile Field Refinery) | field-modules, which uses this mod's alloys and scrap |
| What stations bid for alloys (`EVEJS_STATION_ALLOY_BID_SHARE`) and station refining | station-economy |
| The Salvage Hold and its routing, the Salvage Hold Extensions, the bays that come with modules | Reverie's Holds and Bays (`reverie-holds`) |
| The loot engine itself: luck, NPC tiers, hull fit filters, the order of rolls | npc-loot |
| Running bots: the director, operations, travel, market and fitting | the bot mod that provides bot-jobs |
| Agents in space selling salvage gear | space-agents |

## Partners

### Requires

| Mod | Why |
|---|---|
| reverie-core | the patch layer, hook points, services, and the type layer composer |

That is the only requirement. With nothing else installed, salvage still works: cutting, panels, salvaging, the tool family, blueprints, the alloy volumes and its own loot rolls, which it then adds to the game's own NPC loot table itself.

### Works with

Salvage needs nothing from a partner mod. The partners below reach salvage, not the other way round: Holds and Bays reads the bays salvage asks for in its type layer (`contributes`), and Wingmen looks up the `salvage` service when one of its pilots is given salvage work. Salvage loads after Holds so it can tell, while declaring its patches, that Holds handles Loot All, and in that case it leaves Loot All to Holds.

| Mod | What it adds |
|---|---|
| Reverie's Holds and Bays (`reverie-holds`) | Each salvager carries a Salvage Hold of its own, and each Field Reclaimer a Mineral Hold that its minerals fill first. Salvage Hold Extensions grow the hold the salvagers fill, and Loot All sends salvage to the Salvage Hold. Without Holds, salvage still fills a Salvage Hold the hull was built with, and goes to the cargo hold on any other ship. |
| Reverie's Wingmen (`reverie-wingmen`) | Pilots on salvage work cut wrecks with hull cutters and salvage the panels that come off them. |
| Reverie's Field Assemblers and Deployables (`reverie-field-assemblers`) | The Field Reprocessor and the Mobile Field Refinery refine salvage's alloys and composite scrap in space. |
| Reverie's Field Modifications (`reverie-modifications`) | Schematics change hull cutters. Broad Beam cuts more hull each cycle, Fine Seam keeps more metal, and Light Touch finds more salvage parts. Long Arm, Efficient Coupling and Lean Housing work on cutters too. Driven Relay and Quick Relay change a Hull Cutter Upgrade (Field Modifications 0.3.0 or later). Salvage reads each module's own values from the game's per-item attributes, so it never calls Field Modifications. |

### Provides

Salvage provides the `salvage` 1.3 service for mods that read its data. Another mod gets it with `api.when("salvage", "1", (salvage) => ...)`, or with `globalThis[Symbol.for("reverie.services")].use("salvage", "1")` at the moment it needs it, as Wingmen does. These are the calls:

| Call | Returns |
|---|---|
| `isCutterType(typeID)`, `cutterTypes()`, `isCutterModule(moduleItem)` | whether a type or a fitted module is a cutter, and the cutter types |
| `cuttableRecordOf(entity)` | the wreck record a cutter can work, for a wreck in space, or null |
| `hullCutHP(record)`, `hullLeftShare(record)` | a wreck's cutting HP, and the share of its hull still on it |
| `isPanelEntity(entity)`, `panelVolume(entity)` | whether a ball is a hull panel, and the m³ of alloys it holds |
| `alloyTypeIDs()` | the alloys salvage gives |
| `scrapTypeIDs()` | the scrap a reprocessor breaks down: Metal Scraps and the composite scrap (1.1) |
| `hullMinerals(typeID)` | the minerals in a ship type's hull, or null for a type that is not a ship |
| `hullAlloys(minerals, share, random, scale)` | the alloys a share of those minerals forms |
| `salvageHoldAccepts(typeID)`, `salvageHoldFree(characterID, shipItem)` | the Salvage Hold's rules and its free room |
| `salvagerTypes()` | the salvager types in the family |
| `upgradeTypes()` | the Hull Cutter Upgrade types (1.3) |
| `reclamationChargeTypes()`, `isReclamationCharge(typeID)` | the reclamation charges, and whether a type is one (1.2) |
| `moduleVariant(typeID)` | a family variant's place on the ladder (family, kind, tier, meta, shares and stats), or null |
| `gm(body, context)` | the GM actions `wrecks`, `cut`, `salvage`, `debris` and `respawn` |

`cutterTypes()` lists all 46 cutters in the family. The new types among them exist on the server only while the type layer is on.

Planned for later versions: `alloyBand(typeID)`, and `cuttableWrecks(systemID)` for the bot job.

## Game files it changes

The patch layer reaches most of what salvage needs by wrapping exports. Where one function calls another inside the same file, the mod puts a hook point into the file as a text region when it is enabled, and takes it out when it is disabled. These are the places in v0.1, with the way in for each:

| File | What salvage does there | Way in |
|---|---|---|
| `services/mining/miningRuntime.js` | hands a cutter's activation and cycles to wreck cutting | patches on `resolveMiningActivation` and `executeMiningCycle` |
| `services/mining/miningRuntime.js` | hands over the internals a cutter needs (snapshot, targets, range, hold, grants) | text region `edits/miningRuntime.exports.js`, a `reverieInternals` export |
| `space/modules/salvagerRuntime.js` | access difficulty by panel size, the chance bonus | text region `edits/salvagerRuntime.chance.js`: hooks `salvage.accessDifficultyBase`, `salvage.chanceBonus` |
| `space/modules/salvagerRuntime.js` | the empty factor, scrap, alloys, the cut share of a direct salvage | text region `edits/salvagerRuntime.rewards.js`: hooks `salvage.emptyFactor`, `salvage.rewardEntries` |
| `space/modules/salvagerRuntime.js` | panel cycles, the Salvage Hold's room and split, the cargo-full message | text regions `edits/salvagerRuntime.cycle.js` and `.grant.js`: hooks `salvage.cycle`, `salvage.extraRoom`, `salvage.rewardSplit`, `salvage.cargoFull` |
| `space/modules/salvagerRuntime.js` | hands over the loot container and scene helpers a finished wreck needs | text region `edits/salvagerRuntime.exports.js`, a `reverieInternals` export |
| `services/mining/miningDogma.js` | lets a cutter with no mining amount through the mining snapshot, since the layer swaps that amount for the cutter attributes | text region `edits/miningDogma.noYield.js`: hook `mining.allowNoYield` |
| `space/runtime/combatDestruction.js` | guns finishing a wreck | patch on `destroyCombatEntity` |
| `space/runtime/weaponSnapshot.js` | a reclamation missile fires only at a wreck | patch on `isValidWeaponSnapshotTarget` |
| `space/runtime/missileEntity.js` | a reclamation missile's hit starts a capture and does no damage | patch on `applyMissileHit` |
| `space/npc/npcLoot.js` | alloys in scavenger and hauler cargo, and the pool cache cleared when the gear setting changes | patch on `rollNpcLootEntries` |
| `space/npc/npcLoot.js` | cutters and salvagers counted as modules in the loot tables' pools | text region `edits/npcLoot.selectorKind.js`: hook `loot.selectorKind` |
| `services/inventory/specialShipHoldRegistry.js` | the Salvage Hold takes scrap | patches on `isSpecialShipHoldItemAllowed` and `getSpecialShipHoldRestrictionMessage` |
| `services/inventory/invBrokerService.js` | Loot All into cargo sends salvage to the Salvage Hold | replaces `Handle_Add` and `Handle_MultiAdd` (one mod only) |

Each text region is pinned by `originalSha256` in `reverie.json` to the lines it replaces, which are the same in EveJS 261115.1 and 261130.2. On another build that changed those lines, enabling refuses with a message rather than edit the wrong text.

The type layer reaches the server through two hook points that belong to the core, not to this mod: `data.staticTable` in `_shared/referenceData.js` and `data.blueprintDefinitions` in `industry/industryStaticData.js`. The core puts them in when it is enabled.

Later versions add these:

| File | What salvage does there | Way in |
|---|---|---|
| `space/npc/nativeNpcWreckService.js` | custom info on loot entries | patch |

## IDs it claims

| Kind | IDs |
|---|---|
| Types | 992000–992159 (eight families of 20) |
| Blueprints | 992500–992659 |
| Reclamation charges | 992800–992805 |
| Reclamation blueprints | 992810–992815 |
| Tech II reclamation charges | 992830–992841 |
| Tech II reclamation blueprints | 992850–992861 |
| Reclamation Canister | 992820 |
| Composite scrap | 992900–992905 |
| Groups | 990050 Hull Cutter, 990055 Hull Cutter Upgrade |
| Attributes | 7900–7906 |
| Effect | 13920 (the Hull Cutter Upgrade's bonuses) |
| Icons | 1063, 1665, 1036, 1459, 1460, 1461, 1445 |
| Messages | 9710000–9710999 (names, descriptions and tooltips) |

`reverie.json` reserves the whole block 992000–992999, groups 990050 and 990055, attributes 7900–7906, effect 13920, the seven icons and the message block, so no other mod can take them. The composer refuses a layer whose new IDs fall outside these claims.

The mod also edits CCP types, each listed under `edits.types` in `reverie.json`. Those are the three cutters 5241, 5243 and 5235, the salvagers 25861 and 30836, the blueprints 28751, 22922 and 28749, the panel wreck types 75781, 80246, 80247 and 90038, and the twelve alloys 11724, 11725 and 11732–11741.

## State and reload

- No module state. A wreck's cutting state and a panel's alloys are in the game store's `salvageWreckState` table, keyed by wreck ID, or on the item's `customInfo.evejsWreckCut`.
- Server code reloads live with `reverie reload reverie-salvage`.
- Reclamation warheads at work are kept on `globalThis`, so a reload keeps them and their timer starts again. A server restart loses them, and the share of the wreck they had taken is gone with them.
- A change to the type layer needs the client patch again, with the client closed. The server reads the layer and the ledger by mtime and drops its cached tables, so edits to existing types' names, groups and blueprints go live at once. New types go live too: each layer change raises a generation counter, and the core's region in `itemTypeRegistry.js` drops the type index when it sees a new one. Dogma edits to a type the server had already looked up are the exception: the fitting code caches each type's attributes and effects and nothing clears that cache, so the three CCP mining lasers that become cutters keep their mining laser dogma in fitting until the server restarts. Install the mod with the server stopped, as the trial does, or restart once after a live install. `test/workflow.js` checks a server started with the layer on.
- A change to the client script needs a server start, because login delivery fixes its scripts at the first login, and then a fresh login.
- The blueprints' market stock follows the mod live: the core syncs it at start, after a layer change and after a reload of this mod, so enabling or disabling the mod adds or removes the stock with no restart of the market server.

## Bots (planned)

No published mod provides a `bot-jobs` service yet, so this code is not in the mod. When a bot mod provides one, salvage is meant to register its job like this:

```js
api.when("bot-jobs", 1, (jobs) => jobs.register({
  id: "salvage",
  findRun: (bot, tools) => runs.findRun(bot, tools),
  describe: (run) => runs.describe(run),
  advance: (run, bot, tools) => runs.advance(run, bot, tools),
  keepTypes: (bot, stationID) => runs.keepTypes(bot, stationID),
  excludeFromFits: (typeID) => catalog.isCutter(typeID),
  gm: { bots: runs.gmBots, botPlan: runs.gmPlan, botRun: runs.gmRun },
}));
```

`register` returns the function that takes the job away, so the job leaves when either mod is disabled.

## Open work

**For the extraction:**

1. Done 2026-11-25: the core composes type layers (`client/compose.js`), writes them into the client (`client/patch.js`), applies them on the server (`lib/typeLayer.js`) and sends client scripts at login (`lib/loginScripts.js`). The mod carries its own copy of the ladder (`salvageModuleFamily.js`); the other mods that use the ladder in the main tree will want it as shared machinery in the core.
2. The bot mod has to provide `bot-jobs`, and the four places that call the salvage run by name have to ask the registry instead.
3. npc-loot has to provide `npc-loot` with a way to add rolls, and the salvage rolls move out of `npcLootOverhaul.js`.
4. Done 2026-11-26: Reverie's Holds and Bays provides `holds` and puts the salvager holds on the modules from salvage's contribution.
5. The files move into `server/`, `defs/` and `client/` here, and `mods/reverie-salvage/evejs-launcher.mod.json` and `reverie.json` are written. All of it, `defs/` and `client/` included, was done for v0.1 on 2026-11-25.

**In the game:**

- Play-test v0.1 on a clean EveJS with a patched client:
  - the market tree and info windows;
  - the icons;
  - a cutter's turret and beam;
  - a panel's model and size;
  - building and inventing the blueprints.

  Then check the bug registry.
- The server's dogma record for a cutter keeps CCP's type name (Dual Diode Mining Laser I) in its `typeName` field, which only logs show.
- The panel types' info window shows the old types' figures until the layer gives them the same attributes.
- Optionally, let the best cutter on a wreck set recovery, instead of the cutter that made each cut.
- Bot salvagers could pick a cutter by its profile, not only its price.
- The Plasma Hull Torch pays about eight times the other cutters at scaled HP, and has not been changed.
