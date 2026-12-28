# 01 Project setup

New games go into [gaia-games](https://github.com/GaiaLabsDev/gaia-games), one folder each, as data. Its README describes the folder and all commands; [17](17-game-folders.md) says how core loads it. The older `gaia-*-baserom` repositories are no longer the place to start from.

## 1. Folders

Clone both repositories next to each other, then build the kit and link it into gaia-games:

```text
Work/
├── gaia-kit/      core and the mapping tools
└── gaia-games/
    ├── games/<id>/    the map: only data, public
    └── local/<id>/    extracts, builds, plans, scripts, walkthrough: only on your computer
```

```powershell
cd gaia-kit; npm install; npm run build
```
```powershell
cd ../gaia-games; npm install; npm install --no-save --no-package-lock ../gaia-kit/packages/core ../gaia-kit/packages/analysis
```

- Core and the tools run from `dist/`. A change in `packages/*/src` has no effect until `npm run build`, and then it affects every game at once.
- A plain `npm install` in gaia-games replaces the links with the published version. Which one is active: `node -p "fs.realpathSync('node_modules/@gaialabs/core')"`.
- The scripts run TypeScript directly, so use a Node version that strips types without a flag. 24.21 is the version in use.

## 2. ROM path

`.env.local` in gaia-games, one line per ROM, named `<GAME>_<REGION>_ROM`:

```
MYGAME_US_ROM=C:/path/to/game.sfc
```

Git ignores the file. Use a ROM without a 512-byte copier header: every offset would be wrong.

## 3. Create the folder

```powershell
npm run new mygame us
```

The ID is the folder name and part of the npm name. The region is `us`, `jp` or `eu`, by the ROM you have. The command reads the header of the ROM and writes:

| File | Content |
|---|---|
| `game.json`, `package.json`, `README.md`, `NOTICE.md`, `LICENSE` | The frame, with the title from the ROM and its SHA-1. Put in the proper title |
| `regions/us/config.json` | The header fields. All vectors that are not zero, **as numbers**. Add `"binaryCallTargets": "label"`: a call into a part that is still `Binary` then leaves a label, not code up to the end of the part ([06](06-code.md#first-code-ranges)). A map that already has code switches in one planned step: dry-run the switch, read the calls it turns into hex, type them in the same spec ([06](06-code.md#switch-binarycalltargets-in-a-map)) |
| `regions/us/blocks.json` | Every byte as `Binary`, one block per 32 KB page, without the header: core writes that itself |
| `regions/us/fileTypes.json` | The three entries that every game needs |

**Do not copy the map of another game to start from.** Brain Lord began with Illusion of Gaia values in `config.json`: wrong vectors, wrong country, and a sound block that extracted 60 bogus `.sfx` files.

**The 16 bytes before the header** (`0x7FB0` in LoROM, `0xFFB0` in HiROM) belong to it only when `developerId` is 51. In other ROMs they are part of the bank, often the end of its `FF` padding: map them like the bytes before them (the bank's filler ends at `0xFFC0`, or `0x7FC0`). Core then writes nothing of the header there, and the layout keeps only the header itself free. The Japanese ROMs of Soul Blazer, Illusion of Gaia and Robotrek are of this kind.

## 4. First baseline

```powershell
npm test mygame us
```
```powershell
npm run rebuild mygame us
```

The test must pass at once and must keep passing after every step. Then pass the rest of the [baseline gate](04-workflow-and-gates.md#baseline-gate), with the boot test in Mesen, and commit: `npm run commit mygame -- "mygame us: baseline"`.

## 5. Settings to look at while mapping

All fields are described in [12](12-header-and-checksum.md).

- **Vectors.** Once a handler is mapped as code, replace the number in `config.json` with its label. **A vector whose label does not exist is written as 0, and the ROM does not boot.**
- `pinnedLayout` is `true`: data keeps its place, and data that moves from blocks to files does not shift the rest. Take it out when the pointer tables are mapped. The byte-exact test does not need it.
- `compression` stays `null` until you have found an algorithm.
- `bankMirror`: set it after the first extraction with code. If nearly every reference has the same `.bXX` suffix, that is the value. See [08](08-references-and-banks.md#bank-mirrors).
- `defaultBank` (LoROM): set it if the game's usual data bank is not `$81`, which is the default. RS1 uses 0.
- `mnemonics.json` holds only the RAM names of the game. The hardware registers come from core. Direct page variables and the fields of object slots are named there too, at their WRAM addresses ([06](06-code.md#direct-page-names)).

## A second region

`npm run new <game> <region> --extends=us` adds it: the header, the vectors and the facts of the ROM go into `game.json`, `config.json` and one `Binary` part per bank. [17](17-game-folders.md#what-a-region-takes-from-the-one-it-extends) lists what it takes over from the other region. Port the map from the finished region, see [04](04-workflow-and-gates.md).

## Scripts for one game

Analysis scripts and generators of specs go to `local/<id>/scripts/`, plans and specs to `local/<id>/plans/`. They are not published. Models to look at, where you have them: `local/rs1/from-gaia-analysis/` and `local/terranigma/from-gaia-analysis/` (`boot-shot.mjs`, `play-probe.mjs`, `coverage.mjs`).

## Setup checklist

- [ ] The linked core is the one you expect, and it is built
- [ ] `config.json` holds no value of another game, and the title is the proper one in all four files; it has `"binaryCallTargets": "label"`
- [ ] `npm test` passes, and `npm run check` too
- [ ] `rebuild`, `audit` and `names -- --check` run. `merge -- --check` works once some code is mapped, because it needs address tags
- [ ] Baseline gate passed
- [ ] The game is in the table of the README of gaia-games
- [ ] The walkthrough is started in `local/<id>/walkthrough/`, see [05](05-research-and-walkthrough.md)
