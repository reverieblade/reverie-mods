# Reverie's Wingmen

Hire bot pilots to live aboard your ship and fly the fitted ships you keep in its Ship Maintenance Bay. You launch them from a fighter-style HUD, and they follow you, fight your target, and come home to be stored again.

This mod needs the [EveJS Playerbots add-on](https://github.com/kroryan/evejs-playerbots-addon), since the pilots you hire are its bots. In the EveJS Launcher the add-on is the mod called Playerbots.

## What you get

- **A crew.** Dock in a station where bots are docked, open the Wingmen window from the Neocom, and hire a pilot. You pay a signing fee once (500,000 ISK by default) and the pilot serves until you dismiss it. The fee goes into the bot's own wallet, so the mod creates no ISK.
- **Ships from your bay.** Each crew member flies the ship you pick for it from your Ship Maintenance Bay. Any fitted ship the bay takes will do, with its own guns, launchers, mining lasers, salvagers and drones. Every pilot flies with all skills at V while it serves, so a fit flies the same whoever is aboard.
- **Ammunition from your holds.** When a pilot launches, it takes eight reloads for each gun and launcher from your fleet hangar, cargo or ammo hold, and loads any empty gun with the ammo it used last or the biggest stack that fits. In a fight it reloads when a gun runs dry. Mining pilots carry the crystals you hold and put in the one that suits the rock.
- **Pilots who fly like pilots.** In a fight a pilot orbits its target at the range its loaded ammo reaches, and runs its propulsion, hardeners, damage control, ECCM, tackle and electronic warfare. It uses a capacitor booster when its capacitor runs low, overheats its tank when it is in trouble, and runs command bursts while it is out with you. Smartbombs go off only when nothing but the enemy is in the blast. Remote repairers keep you and the rest of the crew alive, and a mining pilot compresses its ore before it unloads when you or it run a compressor. On an Orca that means your industrial core and compressor are running, which holds your Orca still.
- **Someone at the helm.** Launch one of the bay's ships for yourself and board it, and a crew member takes the helm of your big ship. Order it to come to you, hold position, align, warp, cloak, or dock, from its card or from the right-click menu on anything in space. Take the Helm Back brings it to you, puts you back aboard, and stores the ship you were flying, and it works from your pod too. If you dock, the helm card gives Dock Here, and the pilot brings your big ship in to the same station. If you log off, the pilot waits three minutes and then docks your ship, and you are told where it is when you log back in. If your ship is destroyed, the pilot ejects in its pod. The other pilots mine, salvage and loot near the ship you are flying, and their holds still empty into your big ship. A cloak engages only when nothing is within 2,000 m of your ship and nothing has it locked, as in EVE. Until then the card reads "Cloaking", and you are told what is stopping it.
- **Changing ships in a station.** Your crew stay aboard the ship they live on when you board another one. Move Aboard in the Wingmen window brings them over to the ship you are in, when it has a bay.
- **A HUD row.** In space, each crew member has a card beside your ship's HUD with its ship icon, shield, armour and hull arcs, a meter showing how full its hold is, what it is doing and how far away it is. The meter reads the mining hold on a mining ship and the cargo hold on anything else, and hovering it shows the hold's name and how full it is. Right-click a card for orders. A pilot with no ship shows an empty card, and a pilot in its pod shows the pod. Launch All, Recall All and Wingmen buttons sit beside the row.
- **Orders for several pilots at once.** Every card's menu has an All Wingmen submenu that gives the order to everyone it suits. You can also Ctrl-click or Shift-click cards to select several, and the right-click menu on any of them then gives the order to the whole selection.
- **Orders:**
  - **Launch:** the ship leaves your bay and the pilot boards it.
  - **Follow Me:** the pilot stays near you and warps after you.
  - **Engage Target:** the pilot fights your active target with its guns, launchers and up to five drones, at the range its guns reach.
  - **Guard Me:** the pilot stays with you and fights anything that locks you or another crew member.
  - **Mine:** the pilot mines the nearest asteroid, ice or gas its lasers can work near you, flies home to empty its hold into your ship when it is nearly full, and goes back out.
  - **Salvage Wrecks:** the pilot loots and then salvages the wrecks near you, pulling them in with a tractor beam if it has one. With Reverie Salvage it also cuts them with a hull cutter (see below).
  - **Loot Wrecks:** the pilot empties the wrecks and containers near you.
  - **Return to Ship:** the pilot flies back, empties its holds into your ship and the ship goes into your bay.
- **Right-click orders on anything in space.** A Wingmen entry in the right-click menu of a ship, asteroid or wreck sends one pilot or all of them to engage it, mine it, salvage it or loot it.
- **Fleet.** Hired pilots join your fleet, so they show in fleet colours and in the Fleet window.

## With other Reverie mods

Wingmen looks for these mods when the server starts and uses them when they are on. Nothing needs setting up, and each part stays off when its mod is missing.

| Mod | What your pilots do with it |
|---|---|
| Reverie Salvage | A pilot on Salvage Wrecks with a hull cutter fitted cuts the wrecks near you. Its salvagers take apart the panels that come off, and it loots the containers the cut leaves. A pilot with only salvagers leaves a wreck to a crewmate who is cutting it, and salvages its panels instead. |
| Reverie Holds and Bays | Pilots put what they loot and salvage into the bays their ship has, such as a Salvage Hold, and take ammunition into an Ammo Hold at launch. When they come home, they unload into the bays of your ship that take each item before your fleet hangar or cargo. A salvage pilot's card meter shows its Salvage Hold. |
| Reverie's Ship Fuel | Crew ships burn fuel like yours. When a pilot launches, it fills its fuel bay with isotopes from your fleet hangar or cargo hold, its own race's isotope first. It leaves your ship's own fuel bay alone and never takes your graded fuels. With Holds and Bays, the fuel bay is filled to the size the ship's fittings give it. |
| Reverie's Field Assemblers and Deployables | Pilots don't try to load a field assembler, an Ice Centrifuge or a Field Reprocessor with charges, and they don't report them as out of charges. When a pilot unloads, a blueprint loaded in an assembler stays where it is. |

Without Reverie Salvage, a hull cutter fitted to a crew ship is left off.

Ships that can carry wingmen are the ones with a Ship Maintenance Bay: the Orca, Odysseus, Bowhead, Rorqual (industrial ships only), dreadnoughts, force auxiliaries, carriers, supercarriers and titans. An Orca holds about 13 fitted frigates.

### Good to know

- Ships in your bay are yours. While a pilot flies one, the ship is the pilot's, and it comes back to you when the pilot brings it home.
- A ship in a maintenance bay may only carry charges, modules, drones and a few fuels. When a pilot comes home, anything else in the ship's holds goes into your fleet hangar, or your cargo hold if your ship has no fleet hangar, before the ship goes into the bay.
- If the bay still refuses the ship, the pilot keeps flying and you get a message saying why. If a ship is left floating beside you, Launch puts its pilot back aboard where it is.
- Your crew are in your fleet, so Log Off Safely refuses while you have crew. An ordinary logoff works, and your ship stays in space for a while as usual.
- You can hire and dismiss only while docked. Dismissing sends the pilot back to its own life in the bot economy.
- A ship your pilot loses is your loss, as with any ship you lend. The pilot flies home in its pod and comes aboard, and you can give it another ship from the bay.
- Pilots only take from wrecks and containers that are yours, your crew's, your fleet's or an NPC's.
- If you dock while pilots are out, they dock with you in the same station and their ships go back into your bay there. If you leave the system without them, they follow through the gate when they can, or wait a minute and then dock at the nearest station until you come back for them.
- While a crew member holds the helm and you fly to another system in another ship, the other pilots stay with your big ship. Their cards read "Staying behind", and they follow you again when you come back.
- A pilot whose ship has no weapons and no drones refuses Engage Target and Guard Me, and you are told why.
- Miners and salvagers keep working while they are shot at. Put another pilot on Guard Me to deal with whoever is shooting.
- Unloaded items join a stack of the same item already in your ship's hold.
- If your big ship is destroyed, the crew aboard eject in their pods and dock at the nearest station with the pilots who were out. Dock there in another ship with a maintenance bay and they move aboard it.

## Settings

| Setting | Default | What it does |
|---|---|---|
| Signing fee | 500,000 ISK | What each pilot asks once when it signs on. |
| Crew per ship | 0 | How many pilots can live aboard one ship. 0 means no limit, so the ships in your bay decide how many can fly. |
| Pilot skill level | 5 | Every skill a pilot has is raised to this level while it serves, and its own skills come back when you dismiss it. 0 lets pilots fly with their own skills. |
| Follow range | 1,500 m | How close pilots stay when following you. |
| Work range | 30,000 m | How far from you pilots go to mine, salvage or loot. |
| Wait before docking | 60 s | How long a pilot left behind waits before it docks at the nearest station. |
| Reloads taken at launch | 8 | How many full loads of ammo a pilot takes for each gun and launcher. 0 launches with only what the ship carries. |
| Orbit targets in combat | on | Pilots orbit their target at weapon range. Off, they keep at range instead. |
| Compress ore before unloading | on | A mining pilot compresses what it mined before it empties its hold into yours, when a compressor is running. |
| Helm docks after you log off | 180 s | How long a pilot at the helm of your ship waits after you log off before it docks your ship. |

Change them in the launcher's Configure form. They apply at the next order or hire, with no restart.

## Install

You need Reverie Core and the EveJS Playerbots add-on.

With the EveJS Launcher:

1. Stop Game and close the EVE client.
2. In **Mods**, add and turn on Playerbots, if you do not have it yet. Its own page says how to set it up.
3. Add the Reverie's Wingmen ZIP with **Add ZIP** and turn it on. The launcher refuses to turn it on while the Playerbots add-on is missing, and says so.
4. Start the server and launch the client.

The mod does not ask for a particular version of EveJS or of the add-on. It checks only that the add-on is there.

Without the launcher:

```
node mods/reverie-core/cli.js enable reverie-wingmen
node mods/reverie-core/cli.js client apply
```

Run `client apply` with the EVE client closed, then start the server. Players get the HUD and the window at their next login. Without the playerbots add-on the mod stays idle and says so in the server log.

## Changing it while the server runs

- `node mods/reverie-core/cli.js reload reverie-wingmen` reloads the server side. Pilots in space stay where they are, and contracts are kept in `_local/reverie-wingmen/crew.json`.
- A changed setting applies at once.
- The client script changes only at a server start and a new login.
