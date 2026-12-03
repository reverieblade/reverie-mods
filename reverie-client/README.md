# Reverie Client Data

Reverie Client Data writes the new items of the installed Reverie mods into the EVE client, so the client knows every type, name, icon and blueprint the server adds. It is an EveJS Launcher client package (`kind: client-package`) and needs Reverie Core beside it in `mods/`. A player enables it once, after the mods, and from then on the launcher keeps the client in step with whatever Reverie mods are enabled.

## What it does

The helper (`helper.js`) does no patching of its own. It calls the core's `client/run.js`, which is the same code as `node mods/reverie-core/cli.js client apply`. That code composes the type layer of every installed Reverie mod into `_local/reverie/typeLayer.json` and writes the composition into the client. A disabled mod keeps its items in the layer, so items of its types already in the game stay known to the client. Only removing a mod takes its items out.

The client patch changes these resources:

- `res:/staticdata/` types, groups, dogma attributes and effects, type dogma, market groups and required skills (`.fsdbinary`);
- the localization pickle for each language patched (`en-us` unless told otherwise);
- `blueprints.static` and `blueprintsbymaterialtypeids.pickle`;
- the icons the mods draw.

Every changed resource is a new file in `ResFiles` beside CCP's, and only its line in the `resfileindex` files is pointed at the new file. CCP's files are never touched. The ledger, `_local/reverie/clientPatch.json`, keeps every line Reverie changed and the line it replaced, so a restore is exact for any set of mods. The patch is written in JavaScript, so a player needs no Python.

The ledger also holds the layer's sha-256. The game server turns the layer on only when that hash matches the layer on disk, so the server never has a type the client cannot show.

## Launcher actions

The launcher runs these while every client is closed:

| Action | What happens |
|---|---|
| `install`, `recover` | compose and write the layer, and ask a running game server to take it (`_local/reverie/reload.json`); no restart is asked for |
| `verify` (before each launch) | nothing when the client already has the layer the installed mods compose to; when a Reverie mod was added, removed or updated since, write the new layer now |
| `prepare_disable`, `prepare_remove` | put every client file Reverie changed back to the client's own, remove the ledger and ask a running server to turn the layer off |

Each reply carries a receipt at `<client tq>/_local/mod-receipts/reverie-client.json`, with the state `active` or `restored`. When a client update or another tool changed one of the same index lines after Reverie did, the restore leaves that line alone and says so. The restore still finishes, and the receipt is `restored`.

## Moving to another client or EveJS folder

Reverie keeps one client patched, and it follows the folders the launcher is set to. Nothing has to be restored by hand.

- When the launcher is pointed at another client folder, the old client gets its own files back and the new one is patched, at the next launch. If the old folder was deleted, the record of its patch is set aside as `_local/reverie/clientPatch.previous.json`.
- When the launcher is pointed at another EveJS folder with the same client, that folder takes the patch over. It reads the ledger copy the client carries in `<client tq>/_local/reverie/clientPatch.json`, or the ledger of the EveJS folder that made the patch.
- When the launcher is pointed at a copy of the patched client, the copy keeps the patch and the folder it was copied from gets its own files back.
- When a client update replaced a file Reverie had changed, the new file is patched at the next launch.
- Disabling Reverie Client Data restores whichever client holds the patch.

The launcher shows a reply's message only when it is one line of plain text, and shows "Helper message must be bounded plain text." in its place otherwise. The helper therefore puts every message on one line and keeps the full error, with its stack, in `stderr.log` in the launcher's diagnostics folder, `<client tq>\_local\launcher-mods\helpers\<request>`.

The item layer is checked against the static game tables EveJS builds during its setup, in `_local/gameStore/data`. When they are not there yet, the reply says so and names the missing file. Finish the EveJS setup, then enable Reverie Client Data again.

A client folder that holds an `EVEJS_TEST_CLIENT` file is treated as a test copy, and the check for a running client is skipped.

## On the Docker backend

On Docker the helper runs on your computer and the game server runs in a container, so the helper cannot read the game tables. The two sides pass what they need through `mods/reverie-core/_handoff`, the one folder both can reach.

| File | Written by | What it holds |
|---|---|---|
| `typeLayer.json` | the game server, as it starts | the layer the installed mods compose to |
| `composeErrors.json` | the game server, in place of the layer | why the layer could not be composed |
| `clientPatch.json` | the helper | a copy of the ledger, so the server can turn the layer on |
| `reload.json` | the helper | a request to a running server to take the new ledger |

When the server has not started since the mods were installed, `install` says so and the client has none of the mods' items yet. The client gets them at the first launch after the server has started. When the layer could not be composed, the helper's message gives the reasons from `composeErrors.json`.

## Without the launcher

```
node mods/reverie-core/cli.js client status
node mods/reverie-core/cli.js client apply     [--client <tq folder>] [--languages en-us,de] [--dry-run]
node mods/reverie-core/cli.js client restore   [--client <tq folder>] [--dry-run]
```

## Tested

On 2026-11-25 the helper was driven the way the launcher drives it, against a copy of the demo client's index and patched files, with the Reverie Salvage layer. It ran install, verify, verify, prepare_disable, install, install and verify. All three index files came back byte for byte on restore, and a re-install gave the same bytes as the first.

On 2026-12-01 version 0.1.3 was run in EveJS Launcher 1.0.105 with EveJS 261130.2 and EVE client build 3724492. These steps were done in the launcher's own windows:

- The client path in Settings was changed to a copy of the patched client, and then back. Each time the client that was left got its own files back, the other one was patched, and a logged-in client showed the mods' items with their names.
- Reverie Client Data was disabled and enabled on the Mods page. The client's index files went back to CCP's and then to the patched ones.
- EveJS was updated in place with every Reverie mod enabled. The server started and the client launched with no other step.

`reverie-core/test/clientFolders.js` repeats the folder changes on stand-in clients in the core's test suite.
