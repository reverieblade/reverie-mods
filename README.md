# Reverie mods for EveJS

These are the Reverie mods for the EveJS server emulator. You install them with the EveJS Launcher, which also offers you their updates. Each mod is its own folder here and its own download on the releases page. The [mod pages](https://reverieblade.github.io/reverie-mods/) show what each mod does, with screenshots from the game.

| Mod | Download | What it does |
| --- | --- | --- |
| [Reverie Core](reverie-core) | [0.6.3](https://github.com/reverieblade/reverie-mods/releases/tag/reverie-core-v0.6.3) | The framework every Reverie mod runs on. Core gives every mod one shared patch layer applied in load order, combines the new item types and client data from all installed mods, catches mods that claim the same IDs or edit the same thing, and reloads code and settings without a restart. Every module, charge and deployable a mod adds reprocesses into the materials of its blueprint. Core also writes the market stock and the NPC buy orders of every installed mod, puts every Tech I blueprint on sale at one station in every region, and makes the client fill the display in Fullscreen at any resolution. |
| [Reverie Client Data](reverie-client) | [0.1.4](https://github.com/reverieblade/reverie-mods/releases/tag/reverie-client-v0.1.4) | Writes the new items, names, icons and blueprints of your installed Reverie mods into your EVE client, and puts the client's own files back when you disable or remove it. |
| [Reverie's Holds and Bays](reverie-holds) | [0.2.5](https://github.com/reverieblade/reverie-mods/releases/tag/reverie-holds-v0.2.5) | Adds new modules which let you add and expand special cargo holds on any ship, and create fits that wouldn't be practical in normal EVE. The mod has 126 bay extensions for seven of EVE's own bays in T1, meta and T2, with blueprints on the market, and a bay a module gives works like one the hull came with. Other mods can build on it to give their modules and ships bays, add bays of their own, and take materials from any bay. See its [README](reverie-holds/README.md), its [showcase page](https://reverieblade.github.io/reverie-mods/holds/) and, for modders, its [GUIDE](reverie-holds/GUIDE.md). |
| [Reverie's Salvage and Reclamation](reverie-salvage) | [0.6.0](https://github.com/reverieblade/reverie-mods/releases/tag/reverie-salvage-v0.6.0) | Lets you cut wrecks apart with hull cutters into panels of alloys, which a salvager takes apart into your hold. The mod adds a full set of T1, meta and T2 cutters and salvagers, and Hull Cutter Upgrades for the low slots which make every cutter cut more and cycle faster. The mod also puts salvage gear in the NPC loot pools, stocks the T1 cutters, upgrade and blueprints on the market, and has its own settings in the launcher's Configure form. The wrecks of Tech II ships and of elite, commander and officer NPCs hold composite scrap, which reprocesses into the moon composites of Tech II construction. Reclamation missiles salvage a wreck from a distance and leave the salvage in a canister beside it. With Holds and Bays installed, every salvager carries a Salvage Hold of its own. See its [README](reverie-salvage/README.md) and its [showcase page](https://reverieblade.github.io/reverie-mods/salvage/). |
| [Reverie's Field Modifications](reverie-modifications) | [0.3.0](https://github.com/reverieblade/reverie-mods/releases/tag/reverie-modifications-v0.3.0) | Adds schematics which let you upgrade your modules out in space, using the salvage and loot from the wrecks around you and a few minerals from your hold. Each schematic makes a fixed change to a module, which its description lists stat by stat, usually improving one stat at the cost of another, and you can apply it again and again until the module reaches the limit of its tier. Schematics replace mutaplasmids. See its [README](reverie-modifications/README.md) and its [showcase page](https://reverieblade.github.io/reverie-mods/modifications/). |
| [Reverie's Wingmen](reverie-wingmen) | [0.1.4](https://github.com/reverieblade/reverie-mods/releases/tag/reverie-wingmen-v0.1.4) | Lets you hire bot pilots to live aboard your ship and fly the fitted ships in its Ship Maintenance Bay. You launch them from a HUD row beside your own ship's HUD, and they follow you, fight your target, mine, loot and salvage, and come home to be stored again. One of them can take the helm of your big ship while you fly a small one. You need the [EveJS Playerbots add-on](https://github.com/kroryan/evejs-playerbots-addon). See its [README](reverie-wingmen/README.md) and its [showcase page](https://reverieblade.github.io/reverie-mods/wingmen/). |
| [Reverie's Ship Fuel](reverie-ship-fuel) | [0.2.1](https://github.com/reverieblade/reverie-mods/releases/tag/reverie-ship-fuel-v0.2.1) | Gives every ship a fuel bay and a reactor that burns fuel from it to recharge the capacitor. Isotopes are the plain fuel, and four better grades, which you manufacture or crack from polymers made from gas, make the capacitor recharge faster while they burn. A ship's thrusters burn in the colour of its fuel. The mod adds Fuel Scoop I, which takes isotopes straight from ice, lets any ship fit an ice mining laser, and puts fuel in NPC wrecks. See its [README](reverie-ship-fuel/README.md) and its [showcase page](https://reverieblade.github.io/reverie-mods/ship-fuel/). |
| [Reverie's Mining](reverie-mining) | [0.3.0](https://github.com/reverieblade/reverie-mods/releases/tag/reverie-mining-v0.3.0) | Adds planetary materials to every asteroid and ice chunk as thirty trace ores, which go into your mining hold beside the rock's own ore and let you gather planetary materials without running a colony. Each belt holds its own mix, a rock that holds more trace ore than ore becomes a rock of that trace ore with its own name and colour in space, and some belts hold a rich vein of one trace ore or a seam of moon ore. You need Reverie's Holds and Bays. See its [README](reverie-mining/README.md) and its [showcase page](https://reverieblade.github.io/reverie-mods/mining/). |
| [Reverie's Field Assemblers and Deployables](reverie-field-assemblers) | [0.3.0](https://github.com/reverieblade/reverie-mods/releases/tag/reverie-field-assemblers-v0.3.0) | Adds mid-slot modules which build ammunition, drones, fuel and other supplies in space from a blueprint and the materials in your holds. The mod also adds the Ice Centrifuge, which extracts isotopes from ice, the Field Reprocessor, which turns salvaged alloys and scrap into minerals, and the Mobile Field Refinery, a deployable that refines ore, ice, alloys and scrap wherever you anchor it. The Mobile Manufacturing Plant builds from blueprints in space, and the Mobile Shipyard builds a ship as far as its materials allow, with the unfinished hull beside it, and launches the finished ship into space. With Reverie's Mining installed, three planetary deployables turn the trace materials you mine into planetary commodities. With Ship Fuel installed, every deployable burns ship fuel as well as isotopes. See its [README](reverie-field-assemblers/README.md) and its [showcase page](https://reverieblade.github.io/reverie-mods/field-assemblers/). |
| [Reverie's Field Ammunition](reverie-field-ammo) | [0.1.4](https://github.com/reverieblade/reverie-mods/releases/tag/reverie-field-ammo-v0.1.4) | Lets you design your own ammunition and build it in space. You choose one part for each slot of a round at the Ammunition Workbench, and the Munitions Field Assembler rebuilds Tech I ammunition into your design. Every part trades one strength for another, and you learn new parts from schematics found in wrecks and salvage. You need Reverie's Field Assemblers and Deployables. See its [README](reverie-field-ammo/README.md) and its [showcase page](https://reverieblade.github.io/reverie-mods/field-ammo/). |
| [Reverie's Missile Rework](reverie-missile-rework) | [0.1.3](https://github.com/reverieblade/reverie-mods/releases/tag/reverie-missile-rework-v0.1.3) | Makes missiles heavy weapons. Launchers fire a quarter as often and each missile deals six times the damage, for players and NPCs alike, and missiles get a new look in flight in the colour of their damage. The rework is optional, and Field Ammunition works with it and without it. See its [README](reverie-missile-rework/README.md) and its [showcase page](https://reverieblade.github.io/reverie-mods/missile-rework/). |
| [Reverie's Spawn Rules](reverie-spawns) | [0.1.0](https://github.com/reverieblade/reverie-mods/releases/tag/reverie-spawns-v0.1.0) | Makes the pirates in asteroid belts follow EVE's rules. Belts in 0.9 and 1.0 systems have no pirates, high-security belts have frigates only, and five regions get the pirates EVE has there. The mod adds no items and changes nothing in the client. See its [README](reverie-spawns/README.md). |
| [Reverie's Data](reverie-data) | [0.1.1](https://github.com/reverieblade/reverie-mods/releases/tag/reverie-data-v0.1.1) | Gives every ship Data Storage, a bay which holds blueprints, navigation logs, Sleeper and Triglavian records and every other kind of data. Data chips and Data Storage Extensions let you carry more of it, a lost ship may leave a Starship Datacore with its data beside the wreck, and NPC stations buy every kind. You need Reverie's Holds and Bays. See its [README](reverie-data/README.md) and its [showcase page](https://reverieblade.github.io/reverie-mods/data/). |
| [Reverie's Exploration](reverie-exploration) | [0.2.0](https://github.com/reverieblade/reverie-mods/releases/tag/reverie-exploration-v0.2.0) | Adds survey probes for planets, asteroid belts, ice fields, gas clouds, stars and whole systems, in known space and wormhole space. Each survey writes survey data into your ship's Data Storage and a report into your Survey Log, and NPC stations buy the data. School stations sell the launcher and four of the probes. You need Reverie's Holds and Bays and Reverie's Data. See its [README](reverie-exploration/README.md) and its [showcase page](https://reverieblade.github.io/reverie-mods/exploration/). |

## Installing

You need EveJS 261115.1 or 261130.2, and EveJS Launcher 1.0.74 or later.

1. Download the current ZIPs:

   | Mod | Download |
   | --- | --- |
   | Reverie Core | [reverie-core-0.6.3.zip](https://github.com/reverieblade/reverie-mods/releases/download/reverie-core-v0.6.3/reverie-core-0.6.3.zip) |
   | Reverie Client Data | [reverie-client-0.1.4.zip](https://github.com/reverieblade/reverie-mods/releases/download/reverie-client-v0.1.4/reverie-client-0.1.4.zip) |
   | Reverie's Holds and Bays | [reverie-holds-0.2.5.zip](https://github.com/reverieblade/reverie-mods/releases/download/reverie-holds-v0.2.5/reverie-holds-0.2.5.zip) |
   | Reverie's Salvage and Reclamation | [reverie-salvage-0.6.0.zip](https://github.com/reverieblade/reverie-mods/releases/download/reverie-salvage-v0.6.0/reverie-salvage-0.6.0.zip) |
   | Reverie's Field Modifications | [reverie-modifications-0.3.0.zip](https://github.com/reverieblade/reverie-mods/releases/download/reverie-modifications-v0.3.0/reverie-modifications-0.3.0.zip) |
   | Reverie's Wingmen | [reverie-wingmen-0.1.4.zip](https://github.com/reverieblade/reverie-mods/releases/download/reverie-wingmen-v0.1.4/reverie-wingmen-0.1.4.zip) |
   | Reverie's Ship Fuel | [reverie-ship-fuel-0.2.1.zip](https://github.com/reverieblade/reverie-mods/releases/download/reverie-ship-fuel-v0.2.1/reverie-ship-fuel-0.2.1.zip) |
   | Reverie's Mining | [reverie-mining-0.3.0.zip](https://github.com/reverieblade/reverie-mods/releases/download/reverie-mining-v0.3.0/reverie-mining-0.3.0.zip) |
   | Reverie's Field Assemblers and Deployables | [reverie-field-assemblers-0.3.0.zip](https://github.com/reverieblade/reverie-mods/releases/download/reverie-field-assemblers-v0.3.0/reverie-field-assemblers-0.3.0.zip) |
   | Reverie's Field Ammunition | [reverie-field-ammo-0.1.4.zip](https://github.com/reverieblade/reverie-mods/releases/download/reverie-field-ammo-v0.1.4/reverie-field-ammo-0.1.4.zip) |
   | Reverie's Missile Rework | [reverie-missile-rework-0.1.3.zip](https://github.com/reverieblade/reverie-mods/releases/download/reverie-missile-rework-v0.1.3/reverie-missile-rework-0.1.3.zip) |
   | Reverie's Spawn Rules | [reverie-spawns-0.1.0.zip](https://github.com/reverieblade/reverie-mods/releases/download/reverie-spawns-v0.1.0/reverie-spawns-0.1.0.zip) |
   | Reverie's Data | [reverie-data-0.1.1.zip](https://github.com/reverieblade/reverie-mods/releases/download/reverie-data-v0.1.1/reverie-data-0.1.1.zip) |
   | Reverie's Exploration | [reverie-exploration-0.2.0.zip](https://github.com/reverieblade/reverie-mods/releases/download/reverie-exploration-v0.2.0/reverie-exploration-0.2.0.zip) |

   Older versions are on the [releases page](../../releases).
2. Close the EVE client. In the launcher, open **Mods**, choose **Add ZIP** and add them in this order: Reverie Core, then Reverie Client Data, then whichever of Reverie's Holds and Bays, Reverie's Salvage and Reclamation, Reverie's Field Modifications, Reverie's Wingmen, Reverie's Ship Fuel, Reverie's Mining, Reverie's Field Assemblers and Deployables, Reverie's Missile Rework, Reverie's Field Ammunition, Reverie's Spawn Rules, Reverie's Data and Reverie's Exploration you want, in that order.
3. Enable them and choose **Apply & Restart**.

Reverie's Wingmen needs the EveJS Playerbots add-on, which the launcher lists as the mod Playerbots. Turn Playerbots on first. The launcher refuses to turn Wingmen on while the add-on is missing, and says so. Wingmen does not ask for a particular version of the add-on.

Reverie's Field Ammunition needs Reverie's Field Assemblers and Deployables, which adds the Munitions Field Assembler it builds with.

Reverie's Data needs Reverie's Holds and Bays, and Reverie's Exploration needs both of them. Reverie's Mining needs Reverie's Holds and Bays too.

The launcher will not warn you if Reverie Client Data is missing, but the new modules and schematics stay switched off without it. Once the mods are installed, **Check mod updates** in the launcher finds newer releases here.

### On the Docker backend

The mods run on the launcher's Native and Docker backends. On Docker the game server makes each mod's changes to the game files in memory as it loads them, so the files in the image are never changed. Reverie Client Data cannot reach the game tables inside the container, so the server works out the mods' items when it starts and leaves them in `mods/reverie-core/_handoff` for Client Data to write into the client.

- Start the game server before you launch the client. After you add, remove or update a Reverie mod, choose **Apply & Restart** before you launch.
- The launcher does not check for the Playerbots add-on on Docker. If the add-on is missing, Reverie's Wingmen stays idle and says so in the server log.
- An update of Reverie Core needs a restart of the game server on either backend.

### Updating EveJS from 261115.1 to 261130.2

EveJS 261130.2 needs Node.js 26.13.1 or later and EVE client build 3724492. Install the new Node.js first, because the update's setup stops on an older one.

1. Update Reverie's Salvage and Reclamation to 0.3.1 or later and start the server once. This moves the wreck cutting state out of the old save, so the update's save conversion does not stop on it.
2. Update Reverie Core to 0.4.5 or later with **Check mod updates**.
3. Stop Game and Market, and close the EVE client.
4. Update EveJS in place with **SetupEveJSGui.bat** and **Update from ZIP**. Choose a complete copy of client build 3724492 when it asks for the client. Leave the Reverie mods enabled.
5. Start the server from the launcher, and launch the client.

The update replaces the game files the mods changed. Reverie Core puts each mod's changes back when the server starts, and keeps the file it replaced in `_local/reverie/repairs`. Reverie Client Data restores the old client folder and writes the items into the new one when the client launches.

### If you downloaded before 26 November 2026

This repository moved from the GitHub account KevinBomer to reverieblade. The launcher only takes updates from the place a mod says it came from, so Reverie Core 0.2.3 or older, Reverie Client Data 0.1.0 and Reverie's Salvage and Reclamation 0.2.0 or older will never be offered an update. Add the current ZIP of each mod once with **Add ZIP**, the same way you installed it, and the launcher finds every later update by itself.

## For mod authors

Each folder is the mod exactly as it ships, except that the release ZIPs leave out Reverie Core's `test` folder. Reverie Core's loader ships as `loader.js.disabled`, because the launcher turns a loader mod on by renaming it.

The tests run offline against a clean EveJS tree:

```
node reverie-core/test/run.js
node reverie-salvage/test/run.js "<a clean EveJS 261115.1 or 261130.2 folder>"
node reverie-holds/test/run.js "<a clean EveJS 261115.1 or 261130.2 folder>"
node reverie-modifications/test/run.js "<a clean EveJS 261115.1 or 261130.2 folder>"
node reverie-field-assemblers/test/run.js "<a clean EveJS 261130.2 folder>"
node reverie-field-ammo/test/run.js "<a clean EveJS 261130.2 folder>"
node reverie-missile-rework/test/run.js "<a clean EveJS 261130.2 folder>"
node reverie-spawns/test/run.js "<a clean EveJS 261130.2 folder>"
node reverie-data/test/run.js "<a clean EveJS 261130.2 folder>"
node reverie-exploration/test/run.js "<a clean EveJS 261130.2 folder>"
node reverie-mining/test/run.js "<a clean EveJS 261130.2 folder>"
```

The Holds test also runs a partner test with Salvage when both folders sit side by side, and a framework test with the test mod in `reverie-holds/test/fixtures/reverie-specimen`, which adds a bay of its own the way a modder would.

Set `REVERIE_LOCAL_DIR` to a scratch folder when you run them, so they don't write into a real install's `_local/reverie`. Run the Field Assemblers, Field Ammunition and Missile Rework tests without it, because they read the game tables from the EveJS folder's own `_local`.

## Reviews

If you've played with the mods, good or bad, please leave a review in [Discussions](../../discussions). Reviews tell me what to fix and what to build next.

## License

The mods are released under the GNU Affero General Public License version 3, the same license as EveJS, whose code they patch. `reverie-core/vendor/login_delivery.cjs` is an unmodified copy from the EveJS Launcher and stays under the launcher's GNU General Public License version 3.

EVE Online and its assets belong to CCP Games. These are fan-made mods and are not made or endorsed by CCP Games.
