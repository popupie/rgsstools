# rgsstools (WIP)

rgsstools is a command line tool for RPG Maker XP, VX and VX Ace games. It
checks game files and creates a website you can play in a browser with
[URGE](https://github.com/Admenri/urge).

Use rgsstools only with games you own or have permission to work with.

## Choose a command

- `inspect` identifies the engine and checks whether the Windows game can load
  loose files.
- `web` creates a website from a game folder or updates an existing export
  with `--migrate`.
- `serve` starts a local web server for testing or playing an export.

## Install

rgsstools needs Node.js 22 or newer and pnpm 10. Creating a website also
requires Python 3 for URGE's asset mapper. There are no third-party JavaScript
dependencies to install.

Run this command from the repository folder to make `rgsstools` available on
your computer.

```sh
pnpm link -g
```

Use `--help` (`-h`) to see the commands and `--version` (`-v`) to check the
installed version.

```sh
rgsstools --help
rgsstools --version
```

You can also run the commands from this folder with `pnpm start`, for example
`pnpm start inspect "/path/to/Game"`.

## Inspect

Pass a game folder, `Game.exe`, `Game.ini` or one of the standard archives
listed below. Keep the files together so rgsstools can check the whole game.

```sh
rgsstools inspect "/path/to/Game"
rgsstools inspect "/path/to/Game/Game.exe" --json
```

| Engine           | RGSS version | Default script database | Game archive  |
| ---------------- | ------------ | ----------------------- | ------------- |
| RPG Maker XP     | RGSS1        | `Data/Scripts.rxdata`   | `Game.rgssad` |
| RPG Maker VX     | RGSS2        | `Data/Scripts.rvdata`   | `Game.rgss2a` |
| RPG Maker VX Ace | RGSS3        | `Data/Scripts.rvdata2`  | `Game.rgss3a` |

The JSON report lists the engine, script path, archive and runtime package
(RTP) settings. To check whether the Windows game can run without its archive,
read `desktop.looseSupport` and `desktop.detail`. A value of `expected` means the
launcher and configuration look compatible. A value of `unknown` means
rgsstools could not confirm support.

The check never runs `Game.exe`. Custom scripts can still require an archive.
The browser export runs through URGE and can use loose files on its own.

## Create a website

### Create a separate copy

Run `web` on the game folder or its executable. By default, rgsstools creates
a new folder next to the game and adds ` web` to its name.

```sh
rgsstools web "/path/to/Game"
rgsstools serve "/path/to/Game web"
```

Use `--out` (`-o`) to choose another destination. The parent folder must exist
and the export folder must be new.

```sh
rgsstools web "/path/to/Game/Game.exe" --out "./Web Game"
```

rgsstools copies loose files into `assets/` and extracts the matching game
archive there if present. Archived files take priority over loose files at
the same path. If `Game.ini` is missing, rgsstools can create one for the
website when the standard script or archive names identify a single engine.

### Keep the website inside the game folder

Use `--separate false` or `-s false` to create `Game/web/` instead of the
default sibling folder.

```sh
rgsstools web "/path/to/Game" --separate false
rgsstools serve "/path/to/Game"
```

Both layouts give the browser its own copy of the assets. Editing a file in
`web/assets/` leaves the desktop copy unchanged. The original scripts and
archives stay in place. If you specify `--out` with `--separate false`, it
must point to the game's `web/` folder.

### Use a local runtime or RTP

By default, rgsstools downloads and caches URGE `v261107` and any required
official [RPG Maker RTP](https://rpgmakerofficial.com/support/rtp/). It reuses
RTP assets already bundled with the game. Use `--cache-dir` to choose a cache
folder and `--offline` to prevent downloads.

For an offline export, you can supply an extracted URGE web build with
`--runtime` (`-r`) and an extracted RTP folder with `--rtp-dir`.

```sh
rgsstools web "/path/to/Game" -o "./Offline Game" -r "./URGE" --rtp-dir "./RTP" --offline
```

You can also pass the output and runtime folders as positional arguments.
Use `--no-rtp` if the game has all the assets it needs.

```sh
rgsstools web "/path/to/Game" "./Local Game" "./URGE" --no-rtp
```

Use `--mapper` to supply URGE's `build_mapping.py` or `--python` to choose a
Python executable. Repeat `--preload` to load extra files at startup.

```sh
rgsstools web "/path/to/Game" -o "./Preloaded Game" --preload "Graphics/Titles1/*" --preload "Audio/SE/Decision1.ogg"
```

### Test the website

Run `serve` on the export folder. For a website inside the game folder, you
can pass either the game folder or its `web/` folder.

```sh
rgsstools serve "./Web Game"
rgsstools serve "/path/to/Game" --port 4183
```

Open the link printed by the server. The default is
`http://127.0.0.1:4183/`. Use `--port` (`-p`) or a positional port number to
change it. Press Ctrl+C to stop the server.

### Browser saves

Use the game's Save and Load commands. The browser stores saves in IndexedDB
and restores them before Ruby starts. Standard save slots and files under
`Save/`, `Saves/` and `UserData/` are supported. Games with custom save paths
may need additional support.

To keep using your saves, open the same export in the same browser profile
with the same protocol, hostname and port. Each new standalone export gets
its own save database. Clearing site data removes browser saves.

### Migrate an existing web export

Use `--migrate` (`-m`) to update an existing rgsstools export in place.
For a nested export, pass the game folder or its `web/` folder.

```sh
rgsstools web "./Web Game" --migrate
rgsstools web "/path/to/Game" -m
```

See [Web export version](#web-export-version) for the current format.

### Browser text overlay contract

Open **Transcript** in a standalone export to read or copy recent game
text. A player can set `window.rgsstoolsTextHost = true` before startup to
provide its own interface.

URGE draws the game text. The transparent `#rgsstools-text` element follows
visible RGSS windows as they move, resize or clear. Players can use it to
place selectable text over the game.

- Read `textContent` for the combined visible text.
- Observe `data-rgsstools-entries` for a JSON array of text runs. Each entry
  includes `text`, a viewport-relative `rect` in CSS pixels, and `style`.
  Keep entries with `nativeLine: true` on a single line.
- Listen for `rgsstools:text` events on `window` to receive `detail.text` and
  `detail.source`. Call `window.rgsstoolsText()` for recent transcript entries.

Text drawn into images or custom sprites may have no overlay position.

## Privacy and licenses

rgsstools processes game files locally. It does not upload them. The local
server listens on `127.0.0.1` and serves the export folder.

URGE and the RPG Maker runtime packages have their own licenses. Their
runtime files are downloaded separately or supplied from local folders.

## Notes

- rgsstools is an unofficial project and a work in progress.
- Browser compatibility depends on the game's Ruby scripts. Windows DLLs
  and native plugins are excluded from the export.

## Web export version

- `2026.12.31`: First version.
