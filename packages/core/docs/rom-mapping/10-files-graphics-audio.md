# 10 Files, graphics, audio

An asset that is edited with its own tool belongs in `files.json`, not in a block: graphics, tile sets, tile maps, palettes, sound. Keep as blocks what refers to labels, unless the file type has a `struct`.

**User's rule: blocks are for code and text.** Graphics, tile maps, tile sets, compressed sprite maps, palettes, sound, music, sound driver uploads and filler are files with a file type whose `type` is the built-in one that fits ([Types](#types)), never data parts of `blocks.json`. A table that code reads is not an asset: a table of pointers or offsets, of struct records, or of numbers (palette numbers, ids) stays a typed part of a block, so that patches can override it entry by entry ([07, User's rule: pointer tables and structs are asm](07-data-structs.md)). **User's rule for files and blocks (2026-12-27):** anything that has a structure and can be expressed in structs, or is short and referenced by a table, stays asm in the block, typed with its struct or type: uncompressed sprite sets (`&sprite-set`), colour structs (`&PaletteAnimStep`), palette bundles. Content that asm could express but that is compressed goes into a file (compressed sprite maps: `Spritemap`). What wins for asm: it gives patches more override targets, the addresses and parts inside a structure, where a file can only be replaced whole. A file is for graphics, tile maps, sound and other data of its own encoding, and for compressed data. `audit --sanity` lists plain data parts (`Byte`, `Word`, `Binary`) that look like asset data by their name (`asset-parts`); a part typed with a struct is not listed and file types that should get a built-in type (`file-types`). Move such a part with `to-file`: a part note does not take it off the list. A table listed there only by its name: rename it for what it holds (`icon_palette_numbers`).

Move each asset out of the `Binary` blocks as soon as its format is known. The `to-file` operation of `blocks` does this and keeps the rebuild identical.

## files.json

```json
{
  "south_cape": {
    "": { "gfx_southcape_interior": { "start": 79258, "end": 86030, "type": "Bitmap" } },
    "south_cape": { "map_sc01": { "start": 1643128, "end": 1644699, "type": "Tilemap" } }
  }
}
```

Levels: group, scene (`""` for the whole group), name. The result is `extracted/<group>/<scene>/<name>.<extension>`.

| Property | Meaning |
|---|---|
| `start`, `end`, `type` | Required. The type is a key of `fileTypes.json` |
| `compressed`, `compression` | Override the type, see [11](11-compression.md) |
| `base` | Overrides the type: the address the 2-byte pointers inside the file count from. A sprite set that the game reads from the ROM (not from a packed copy in RAM) points with addresses of its own bank half, so each such file needs its own: its start address AND `$FFFF` (`spriteset_npc_props` at `$CE:DA00`: `55808`). Set it with `to-file` or the `file` operation of `blocks` (`{ "op": "to-file", "part": "spriteset_npc_props", "type": "SpritemapRaw", "group": "tables", "base": 55808 }`); the dry run prints `base $DA00` and its byte-exact test proves it. The base stays that number when the normal build moves the file |
| `struct` | Extraction reads it from the entry, but the rebuild reads a file as asm only when its **file type** has a struct, so an entry with a struct of its own does not rebuild. Put the struct on a file type (one type for all files of the format) and give each file its `base`; `blocks` refuses `struct` on one file |
| `upper` | HiROM: `true` places the file only in upper halves of banks (`$8000`-`$FFFF`), `false` only in lower halves. Unset: either |
| `crossPage` | May cross a 32 KB page **at its original place**. Only with `pinnedLayout`, and only while its size is unchanged. Without `pinnedLayout` it is packed like any other file (see below) |
| `split` | HiROM: the data uses one half of a bank and goes on in the same half of the next (`$C4:FFFF` → `$C5:8000`). The extracted file is joined |
| `chain` | Files with the same chain name are placed back to back in the order of their original place, as a loader that walks records one after another reads them, see below |
| `view` | How a program can show this file, in place of the view of its type; `false`: not at all. See [Views](#views) |
| `sameBank` | The name of a block or file with a fixed bank (`?BANK`, or a block that is not movable): the file is placed in that bank. For data that code reads with 2-byte addresses through a data bank set to another label of that bank, see [08](08-references-and-banks.md#reads-through-the-data-bank) |

## fileTypes.json

| Property | Meaning |
|---|---|
| `extension` | Must be unique: the rebuild finds the type by it. Two types with one extension: every such file is read as the last of them, the files of the other lose their place, and the byte-exact test fails (`Unable to match ... rules: pinned layout`). `json` and `blocks` refuse it with `have the same extension` |
| `type` | What the data is: one of the built-in [types](#types). Programs such as the ROM explorer sort and show files by it |
| `compressed`, `compression` | Default for the type |
| `header` | Bytes in front of the packed data that are kept as they are (`2` for the size of a Quintet tile map). `-2`: a 2-byte size word stands in front of the data, as in the Quintet sound list |
| `struct` | Extracts as assembly with this struct, for example sprite sets |
| `base` | Tile base of sprite sets, in bytes |
| `pinnedOnly` | Files of this type are rebuilt only with `pinnedLayout` and left out otherwise. For filler that keeps unused space at its original place, so that the files after it stay where they are |
| `view` | How a program can show files of this type, see [Views](#views) |
| `isBlock`, `isPatch` | The types for blocks and patches |
| `note` | What files of this type hold, who unpacks them and where they go, written once for all of them. Extraction and rebuild do not read it; Documented counts a file through it ([04](04-workflow-and-gates.md#documented), "Files of a documented file type"). Set it with `npm run json -- <spec.json> --game=<id> --region=<region>`: `{ "file": "fileTypes", "path": ["<type>", "note"], "set": "..." }` |

Make a type per format, not per game area. A name such as `RoomMap` (`.rmap`) or `Metatiles` (`.mtl`) says more than `Binary`. The rebuild matches files by name and extension, so changing an extension needs a new extraction.

### Types

The `type` of a file type says what its data is. Extraction and rebuild do not read it, so changing it changes no byte and needs no new extraction; the ROM explorer and the analysis commands sort, show and count files by it. Use the built-in one that fits, also for a file type whose name says more (`RoomMap` has `"type": "Tilemap"`):

| `type` | Holds | Explorer kind |
|---|---|---|
| `Bitmap` | Tile pixels at any depth: background and sprite tiles, fonts, mode 7 tiles | gfx |
| `Tileset` | Metatile or block definitions: the groups of tiles that a map places as one | map |
| `Tilemap` | The cells of a screen, room or world: tile maps, mode 7 maps, map streams, world maps | map |
| `Meta17` | A Quintet full-screen tile map dump that keeps a 4-byte header (IoG's inventory background) | map |
| `Spritemap` | Sprite frame layouts: which tiles a frame places where, with flips and offsets | gfx |
| `Palette` | Colours (BGR555) | palette |
| `Music` | Sequences and songs | sound |
| `Sound` | Samples (BRR), sample directories, sound effects | sound |
| `SoundProgram` | Uploads to the sound CPU: the SPC700 driver, its tables and other code or data sent to it | sound |
| `Input` | Recorded controller input, one pad state per frame or per step: attract demos, replays. Counts as mapped, like the other types; the player that reads it goes in its `partNotes` | binary |
| `Filler` | Free space and padding that nothing reads, often with `pinnedOnly`. Counts as mapped when it is one byte value throughout; with more values only after a trace check ([04](04-workflow-and-gates.md#mapped-accuracy-named)) | filler |
| `Binary` | Data whose kind is not known yet. Its `partNotes` say what it is believed to be, and why ("read by the title code, probably a table of offsets") | binary |
| `Assembly` | The file type with `isBlock`: the extracted blocks. Not for files | – |
| `Patch` | The file type with `isPatch`: patches | – |
| `Transform` | Reserved for transform files | – |

Core warns when a region is loaded with a `type` that is not in this table, `Unknown` included: `Warning: fileTypes.json of us: type "Unknown" of Unknown, Filler is not a built-in file type ...`. The file is still extracted and built the same; programs show it as `binary`. Set it with `json` (`[{ "file": "fileTypes", "path": ["SpcUpload", "type"], "set": "SoundProgram", "note": "the driver upload" }]`); its check rebuilds the region before and after, and the bytes stay the same. `audit --sanity` lists `Binary` types whose name or view says what they are (`file-types`).

## Views

A view says how to read the bytes of a file as pixels, colours, map cells, sprite figures or a sampled sound, so that the ROM explorer or an editor can show it. It names a codec and its parameters. Extraction and rebuild ignore it: it never changes a byte of a build.

```json
"Bitmap": { "extension": "bin", "type": "Bitmap", "compressed": true, "view": { "codec": "snes-planar", "bpp": 4 } }
```

| Codec | Reads | Parameters (default) |
|---|---|---|
| `snes-planar` | 8 x 8 tiles in bit planes | `bpp` 1 to 8 (4), `width` of the sheet in tiles (16), `block`; `palette` and `row`: where its colours are, when no scene says it |
| `mode7-tiles` | 8 x 8 tiles of Mode 7, a byte per pixel | `width` (16), `block` |
| `mode7-map` | Map of Mode 7, a byte per cell | `width` in cells (128), `block` |
| `bgr555` | Colours of 2 bytes | `colors`: colours of one palette, when the file is a table of palettes |
| `snes-tilemap` | Tile map entries of the PPU, 2 bytes: tile, palette, flips, priority | `width` in cells (32), `block` |
| `snes-brr` | One sample of the sound chip | `loop`: bytes from the start of the sample to the block where it repeats; `rate`: values a second (32000) |
| `sprite-frames` | Which tiles make up the figures of a sprite sheet, as the Quintet games store it. It only reads | `base`: added to all offsets (0); `step`: bytes in a step of an animation (4); `head`: bytes of a frame in front of the count (12); `count`: bytes of the count (1); `piece`: 7 or 5 bytes (7); `frames`: words at the end of the table that lead to frames, not animations (0) |

- `block`, such as `[2, 2]`: that many tiles or cells in a row of the file make a block, filled row by row, and the blocks fill the sheet. `{ "codec": "snes-tilemap", "width": 32, "block": [2, 2] }` is a table of 16 x 16 metatiles; `"block": [32, 32], "width": 64` are screens that follow each other.
- `skip`, for every codec: bytes in front of the data, such as a size the file keeps (`header` of its type).
- The codec gets the file as it is extracted: unpacked.
- `snes-brr` needs `"skip": 2` when the file keeps a size word in front. A type with `"header": -2` does not keep it, and needs none. The codec refuses a file whose end mark is not in its last block: the `skip` is wrong, or the file is not one sample. `loop` is for a single file: the second word minus the first word of its entry in the sample directory, always a multiple of 9. Without it a program knows that the sample repeats, but not from where. The view then also holds the sound as the console plays it: on the chip the repeated part sounds different on its first passes, in 31 of 38 samples of Illusion of Gaia.
- `sprite-frames`: the file starts with a table of words, one for each animation. The first word minus the size of the table is `base`. An animation is a list of steps up to `$FFFF`; the last word of a step leads to a frame. Illusion of Gaia: `"base": 16384`; Soul Blazer: `"base": 14336, "step": 8, "count": 2`; Robotrek: no parameters; Terranigma (PackedActor): `"head": 16, "frames": 1`. With a wrong one it says at which offset it got lost. A table may end with a word that leads to a frame: when that frame is the first one the steps show, it needs nothing; when it stands in front of them, the codec reads it as an animation and stops with `the frame at <n> leads to <m>`, and `"frames": 1` reads it as a frame. Such frames come after those of the animations in the view.
- `palette` and `row` of `snes-planar` are a hint, and change no pixel: `{ "codec": "snes-planar", "palette": "pal_player", "row": 2 }` says that the sheet is drawn with row 2 (colours 32 to 47 at 4 bpp) of the file `pal_player`. Give it to a sheet that code sends to VRAM by itself (player and effect sprites, menus, fonts), so that no scene loads it together with its colours; in Illusion of Gaia that is 5 of 49 sprite sheets. A sheet that a scene loads needs none: the scene knows its palettes, also when the tiles of one sheet use several rows ([20](20-scenes.md)). Whether tiles are sprites or background is not a property of the file either: the command that loads them decides it, so there is no file type for sprite tiles. `render` uses the hint when the call names no `--palette`.
- `colors` of `bgr555`: `{ "codec": "bgr555", "colors": 16 }` says that the file is a table of palettes of 16 colours each, which the game picks from by number. Without it a file is one palette, and one longer than 512 bytes (all 256 colours of the console) is a [lump](#lumps).
- 3 `bpp` is 16 bytes of planes 0 and 1, then 8 bytes of plane 2, as games store tiles that they widen to 4.
- Find the number of bits with your eyes: with the wrong one, letters come out doubled or in stripes. Vertical stripes in every setting mean Mode 7 pixels.

**Look at it** with `npm run render -- --game=<game> --region=<region> <file>` ([analysis AGENTS.md](../../../analysis/AGENTS.md#render)): a PNG of the file with its view (a sample as the outline of its sound), in `local/<game>/reports/render/<region>/`. Open the PNG with your file reader. Try a setting before you write it: `--bpp=2`, `--codec=mode7-tiles`, `--width=32`. Bytes that no file holds yet: `--range=074000-074800 --bpp=2`. Colors: `--palette=<palette file> --row=N`, else greys. A format of the game's own codec (metatiles, a room map) needs `Board` of `@gaialabs/view` in a script of `local/<game>/scripts/`.

A format that only this game has is a codec in its code module, exported as `codecs` ([17](17-game-folders.md#code)), never in gaia-kit. `npm test` reads every file that has a view and writes it back: the bytes must be the same. A codec only turns bytes into a view and back: let it give one of the view formats above (`indexed-image`, `palette`, `tilemap`, `sprites`, `sample`) wherever the data allows, and `@gaialabs/view` draws it with no code of yours. Drawing, playing and other display belongs in `@gaialabs/view`, which the code module never imports. Which files a scene loads together, and where they land, is the export `scenes` of the same module: [20](20-scenes.md).

**Check a codec of your own with your eyes**, not only with the byte test: a codec that gives the bytes back can still read them wrong.

- A codec that gives a view format: `npm run render -- --game=<game> --region=<region> <file>`. `render` uses the codecs of the game.
- A scene of several files, or a format of the game's own (metatiles, a room map): a script in `local/<game>/scripts/` that draws it with `Board`, `paintTiles` or `putTile` of `@gaialabs/view` and writes it with `encodePng`. These are enough to show anything the game draws. If something is missing there, write a request; do not write a PNG encoder or a renderer of your own.

Set the view of a type with `json`, and that of a single file with `blocks`:

```json
{ "op": "file", "name": "gfx_fonts", "view": { "codec": "snes-planar", "bpp": 2 } }
```

## Finding assets

- **DMA.** Look for writes to `$43x2`–`$43x4` (source) and `$43x5` (size). `$43x1` tells the target: `$18` VRAM, `$22` palette, `$04` sprites. In Mesen, `get_dma_state` during a load shows it directly, and the recipe `dma_census` logs every DMA of a load with its source offset, size and what the PPU uses it for: tiles with their bpp, tilemap, mode 7, palette, sprites ([03](03-emulator-and-tracing.md#what-a-dma-loads)).
- **Source in RAM** means the data was unpacked or assembled first. Follow the writer: it may be a decompressor, see [11](11-compression.md).
- **The scene loader** names most assets, with their sizes. Type its tables first and take the file list from them.
- **Raw data** shows as repeating 16- or 32-byte patterns (tiles), or words below `$8000` (palette). High entropy suggests packed data or samples. `render --range` shows tiles at once: try 2, 4 and 8 bpp.
- **Gaps** between known files are the next candidates.

Take the end from the loader's size or from the format, not from the start of the next asset. Bytes between are separate data: RS1 had extra bytes behind a world map, split off with `file-tail`.

### Lumps

A packed file proves its own end: its codec stops there. A file that is stored as it is proves nothing, and one pointer to its start verifies every byte up to the end the map gives it. `npm run metrics <game> <region>` therefore lists **Lumps**: stored files that are probably several things in one range.

| Sign | What it means | What to do |
|---|---|---|
| A file that reads as `Palette` and is longer than 512 bytes | The console has 256 colours. The file is a table of palettes | Find the loader: it copies a fixed number of colours from `file + n x size`. Either cut the file at each palette (`blocks`, `file-tail`), or keep the table and give its view `"colors": <colours of one palette>` |
| References land inside the file (`@file+$800`, or a name of the map inside its range) | What they point at is loaded on its own: a file of its own | Cut the file there and name the pieces. When the code reads slices of one sheet (a DMA of a few tiles from a sprite page), it is one file: say so in a review (`npm run review`) |

Lumps are a warning today and still count as verified. A later version of the tools counts them as not verified, like bare arrays, so settle them before M6. The size alone says little: a sheet of `` bytes or a sample of 40 KB is usual, a palette of 4 KB is not.

| Format | Size check |
|---|---|
| 2bpp, 4bpp, 8bpp tiles | Multiple of 16, 32, 64 |
| Palette | 2 bytes per colour, 32 per row of 16 |
| Tile map | 2 bytes per entry, 2,048 for 32 × 32 |

Palette files keep their ROM size. Older cores padded them to 512 bytes.

## Layout on rebuild

| `pinnedLayout` | Effect |
|---|---|
| Absent | The packer fills 32 KB pages as it likes, assembly first, then by size. In a region with a `crossPage` file or a `split` file larger than a page, a layout that would grow the ROM past its original size is packed again so that each page is filled as fully as its files allow ("Packed by subset sum" in the log); the layout with fewer pages is kept |
| `true` | Everything that keeps its size keeps its place. What changed is packed into the free space |

Use `true` while the pointer tables of a region are not mapped yet. The [byte-exact test](04-workflow-and-gates.md#byte-exact-test) sets it in memory, whatever `config.json` says. Without it nothing keeps its original location. A `split` file may fill the room left at the end of a page and run on into the same half of the next bank. A `crossPage` file or block is packed like any other: one that fits in a page goes into a page, and one larger than a page (HiROM) is placed whole inside one bank, at the first free place there, since a DMA source or a bank-relative read does not leave its bank. A block may group parts from different places in the ROM: with `pinnedLayout` it is placed as one piece per run of adjacent parts, each at its original place (the pieces after the first are named `<block>@<location>` in the layout). A run is found again by the label of its first part, so a block whose first-part label was renamed in the assembly but not in `blocks.json` stays whole and moves. Without `pinnedLayout` the block is one file, as it is written. A chain is placed first: with `pinnedLayout` at its original location, otherwise from the start of the page it was in (upward, then downward) in the half of a bank it keeps to. Chains are placed before any other file, so a chain starts at the start of its own page unless another chain already took that page: a table the code finds by arithmetic from a bank start (`bank + n * $800`) can rely on this. Check the log line `Chain <name>: N files from <start> to <end>`; a chain that had to move to another page starts elsewhere, and that is the case to look at (rs1-R12). With `pinnedLayout`, no file larger than what fits in a page can move. "Unable to match N files" means that no page has room for the listed files.

There is no flag that keeps a file at its place in a free layout, and a file that seems to need one is a sign that something is not mapped yet. The game reaches every piece of data through a number in its code or in its tables, and each of those can be written as a reference that follows the data when it moves:

- An address loaded a byte at a time (a DMA source set with two `LDA #` / `STA`): `#$<label` and `#$>label` (low and high byte) with `#$^label` (bank) ([08](08-references-and-banks.md)).
- A pointer into the middle of a file (frame N of a set of tiles, an entry of a table): keep the file whole and add a [`rewrites.json`](08-references-and-banks.md#rewritesjson) entry from the target to the start of the file, with the `rewrites` operation of `blocks`. The pointer then prints as `&file+N` (or `!file+N` in a struct member of a [module member type](08-references-and-banks.md#module-member-types)), follows the file wherever the build places it, and the file stays one asset with one view. Split a file only when the bytes at that offset are another asset by their own evidence (a loader of their own, a size or header of their own), never just to give a pointer a label.
- A read that runs on past the end of a file into the next one: check what the reader actually uses ([Reads past the end of a file](#reads-past-the-end-of-a-file)). Usually it copies a fixed size and the rest is never shown or read (a room loader that always sends 8 KB of tiles when the set has 4 KB). If the whole read is used, the two pieces are one file.
- A read that wraps around in its bank (a DMA source does not leave its bank): the same check. A real wrap is a file that must sit at the end of a bank, which no label can express; so far none has turned out to be used.
- A table address that code builds from an immediate (`ADC #$F100`, `LDX #$D200`, then a long read or a pushed bank): a [`labels`](08-references-and-banks.md#labelsjson) entry on the operand offset (the instruction plus 1): `"$1E"` for an address in bank $1E, `""` for one in the bank of the code, `"^0AA000"` for the bank byte of a file offset. A target less than 0x380 bytes past a label (the start of its part, or a label inside it) prints as `label+offset`. Farther, core finds no label and the target stays a number: in an instruction the silent `#$D420`, in a struct member a bare `AF00` that the rebuild cannot read, and a `^` entry breaks the bytes ([08, Far targets](08-references-and-banks.md#far-targets)). Then write the text itself (`"&item_technique_names+A00"`), or add a [`rewrites.json`](08-references-and-banks.md#rewritesjson) entry from the exact target to the start of the part; for the bank byte name the part start (`"^0E4A20"`, not the offset inside it). The `blocks` dry run refuses such an entry and names the form to write. On an absolute operand (`LDA $D200,Y` with the data bank set elsewhere) a bank value resolves wrong: write the text itself (`"&audio_tables.audio_sample_d200"`).
- A loader that reaches only some banks (Romancing SaGa jp: the sound pointer reader changes the middle byte with a fixed run of compares, so it reaches banks $00-$09 only): the limit is in the game's code, not in the layout. A patch in `patches/` that gives the same result for every original value and works for any bank lifts it in the normal build (patches do not apply to the byte-exact test), and the module type that writes those pointers writes the general form.
- A table the code finds by arithmetic from a bank start (`bank + n * $800`): tie its files with a [chain](#chains-records-a-loader-walks), which keeps them back to back from a page start.
- Data cut too early: a reader that runs past the end of a part or file into the next one reads one piece. Join them, or chain them when they must stay files of their own.

To find which of these a failing free layout has, boot it in the emulator ([03](03-emulator-and-tracing.md)) and compare its code and data logs and its screens with those of the original ROM: the first reader that takes a wrong address names the number to convert. Romancing SaGa jp needed about 35 operands, two cuts made too early, chains and the loader patch, and no packer feature (rs1-R10).

Keeping such a file in place only hides the missing reference: the free layout then works by accident, until the neighbouring file changes size.

Declare the filler at the end of banks as what it is, as files of a `pinnedOnly` type if the normal rebuild is not pinned (Soul Blazer: `filler_*`, type `Filler`). For space you want to use, leave it out of the blocks, and note that it then counts as unmapped. Filler with more than one value (erased-EPROM noise, leftovers of an older build) counts as `Binary` until its note says `Checked filler: <trace>.json ...` and those traces show no run and no read of it ([04](04-workflow-and-gates.md#mapped-accuracy-named)). Bytes that look like code or data of an older build are no filler: type them, or keep them `Binary` with a note.

## Reads past the end of a file

Games often read a few bytes, or a whole block, past the end of a file: a copy loop with a round length, a table reader one entry too far, a path copied with a fixed size when a 00 ends it. It is a defect that shipped and does no harm, since nothing uses the extra bytes. In a free build they come from whatever lies next, and nothing changes. Prove that, write it down, and leave the layout alone: no chain, no patch, no new tool feature for it. A chain or a join is right only when the extra bytes are used.

1. Compare the reader's length with the file's: the count of the copy loop or the DMA, against `end - start`.
2. Follow where the bytes go, and look for anything that reads or shows them:
   - **VRAM:** do the tilemaps and the sprite tables (OAM) of every shown layer reach those tiles? Check every frame of the scenes that load them, in the emulator ([03](03-emulator-and-tracing.md)).
   - **RAM:** does a later read reach that range before something writes it?
   - **Overwritten:** is the range written over before it is shown or read, for example while the screen is black?
3. Zero the extra bytes in memory after the load: nothing drawn or played may change.
4. Write it in the note of the reader and in the note of the file: what it reads, how far past the end, why it does no harm, and how that was proven. For example: "copies $2000 bytes from a $1C00-byte file; the last $400 land in VRAM $2E00-$2FFF, which no tilemap or sprite of the opening, title or menu reaches (checked every frame to f7200), and New Game overwrites them while the screen is black."

## Chains: records a loader walks

Some loaders find a record by walking the ones before it: the Quintet sound effect lists of Soul Blazer and Robotrek are a 2-byte size and the data, one after another. Give each record a files.json entry with the same `chain`:

```json
"sfx00": { "start": 589824, "end": 589871, "type": "Sound", "chain": "sfx", "upper": false },
"sfx01": { "start": 589871, "end": 589909, "type": "Sound", "chain": "sfx", "upper": false }
```

The rebuild places the files back to back in the order of their original place, so files.json may group them by scene or anything else. A file of a project that files.json does not list joins the chain whose entries share its folder (`<group>/<scene>`, such as `sfx/`), after the listed ones and by name, so `sfx/sfx34.sfx` becomes the next record the loader reaches. In HiROM the chain keeps to the half of a bank set by `upper` (unset: the half it was in) and goes on in the same half of the next bank; a record across that end is written `split`. In LoROM it runs straight on. The loader takes the chain's start from the label of its first file: make its immediates labels in labels.json (`LDX #$&sfx00` / `LDA #$^sfx00`). Set `chain` and `upper` with the `file` operation of `blocks` (`{ "op": "file", "name": "sfx00", "chain": "sfx", "upper": false }`, one per record); it refuses a chain whose files, in the order of their start, do not lie back to back.

`metrics` follows a chain as the loader does: a file behind one that is reached counts as reached (Accuracy), and a file behind one that a documented unit refers to counts as documented through its file type note (Documented D2, [04](04-workflow-and-gates.md#documented), iog-F14). So the loader and the first file need the label, the note and the comments; the files after it need only the note of their file type. Neither needs a marker of its own: `chain` is the one way to say that a loader walks on from a file.

A chain also keeps data together that is reached from one origin, even when no loader walks it: RS1's 356 map streams fill $16:8000-$17:FFFF and are found by 16-bit offsets from $16:8000. As a chain they stay in two banks in a free layout, and the blocks of offsets name their [origin](08-references-and-banks.md#tables-of-offsets).

## Tables of offsets and sizes

Data that the game finds through a table of offsets is asm: the table is a blocks.json part with a struct, so that a patch can override its entries, and the offsets and sizes are [module member types](08-references-and-banks.md#module-member-types) that the baserom supplies, written `!label`. The rebuild writes them for wherever the files and the table go. Brain Lord's sound tables are the model (`sound_tables.asm`):

```
sound_sample_table [
  sample_entry < !sample_00, !sample_00, #$0000 >   ;00
```

Its `SoundOffset32` is a big-endian offset from the start of the table, counted over upper halves; `SoundSize` the size of the file the offset before it names. The sound files have `upper: true` and `split`.

## Sound

- **Quintet list:** sizes and data one after another: one files.json entry per record, type with `header: -2`, and a `chain` (see above). Illusion of Gaia's map has them as a chain too (`sfx`, `upper: false`); the old baserom read them through a table of pointers (`SFXTable.patch.asm`) instead, which is no reason to leave the chain out.
- **Other engines:** read the upload code. Separate driver, sample directory, samples (BRR: 9 bytes per block), sequences and instrument data. Give each a file type.
- Pointers may be linear, not SNES addresses. RS1 subtracts `$28000` to get the file offset.

## Names

`gfx_`, `set_`, `map_`, `pal_`, `spm_`, `bgm_`, `sfx_` plus the place or object. Until it is known, use the offset: `gfx_092400`. Suffixes in use: `_sprites`, `_effect` (second layer), `_alt`, `_interior`.

## Checks

- [ ] SHA-1 unchanged after the move
- [ ] Sizes fit the format, and a picture of the tiles looks right with the right palette
- [ ] The blocks that lost a part have no hole
- [ ] Every file is used by a scene or listed as unused
