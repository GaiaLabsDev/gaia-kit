# @gaialabs/view

Turns what [`@gaialabs/core`](../core) decodes from a ROM into something a person can see, read or hear. For the ROM explorer, editors and other tools. It runs in a browser, a worker and Node, touches no page, and has no dependencies at run time.

| Part | From | To |
|---|---|---|
| `paintTiles`, `putTile`, `tileRows` | An `indexed-image` view and colors | A `Picture` (RGBA, as `ImageData` takes it), or the pixels and bytes of a tile as numbers |
| `paintNumbers` | A `tilemap` view whose tiles are not known | A `Picture` with a color for each number |
| `Board` | A scene of core (`readScenes`) and the views of all files it loads | Metatiles and maps as pictures, with the tiles and colors of the scene; `Board.plane` gives a layer for `compose` |
| `compose` | The layers as planes, the 256 colors, and the values of the registers | One `Picture` as the console shows it: main and sub screen, priorities, windows, color math |
| `mapOf`, `paintMetatiles`, `paintMemory`, `paintColors`, `factsOf` | A scene and its `Board` | What a viewer shows beside the map: the metatiles, the tiles in video memory, the colors, and what a cell says |
| `tokens`, `dictionaryOf` | A string as core extracts it, and its string type | Words, control codes and line breaks, with the dictionaries filled in |
| `toFloats`, `waveform` | The values of a `sample` view | Values for Web Audio, and the outline of a sound as numbers |
| `extended`, `paintSample` | A `sample` view | The sound at any length, with its loop repeated, and its outline as a `Picture` |
| `SoundChip` | A sound program, songs and samples from a ROM | What the console plays, as a stream of two channels at `CHIP_RATE` (32,000 a second) |
| `Board.seasoning`, `seasoned` | A scene, or several, and a sheet | The palette of each tile as the game uses it, for `paintTiles` |
| `Board.paintDrawings` | A `sprites` view and a scene that loads it | All figures side by side as a `Picture` |
| `encodePng`, `scaled` | A `Picture` | The bytes of a PNG file (async: it packs with `CompressionStream`), and a larger copy |

```ts
import { decodeView } from '@gaialabs/core';
import { greys, paintTiles } from '@gaialabs/view';

const view = decodeView(bytes, { codec: 'snes-planar', bpp: 4 });
if (view.format === 'indexed-image') {
    const { data, width, height } = paintTiles(view, greys(4), () => 0);
    context.putImageData(new ImageData(data, width, height), 0, 0);
}
```

### Coloring a sheet as in the game

A sheet does not say which of its tiles belongs to which palette. Something else in the ROM does: metatiles for a background, sprite frames for figures. `paintTiles` therefore takes a rule, a `TilePalette`: for a tile, the number of a palette row, or a row of other colors. Any function will do. `seasoned` makes one from what the scenes of the game do:

```ts
import { Board, paintTiles, seasoned } from '@gaialabs/view';

const boards = scenes.map(scene => new Board(scene, views));        // the scenes that load the sheet
const rule = seasoned(boards.map(b => b.seasoning(sheetFile)), sheet.width / 8, sheet.tile.count);
if (rule) picture = paintTiles(sheet, boards[0], rule.palette);     // rule.known: how many tiles have their real palette
```

A tile of 8 x 8 pixels is the unit, also for sprites of 16 x 16: those are four tiles with one palette. When a scene uses a tile with several palettes, the most used one counts. A tile that no scene uses takes the palette of the nearest one in the sheet; `rule.isKnown(tile)` tells the two apart.

### Playing a sample

A `sample` view of core is the neutral form of a recorded sound: values of 16 bits, a rate, and where it repeats. No player has to know the format of the console.

```ts
import { decodeView } from '@gaialabs/core';
import { toFloats } from '@gaialabs/view';

const view = decodeView(bytes, { codec: 'snes-brr', loop: 2565 });
if (view.format === 'sample') {
    const { pcm, loopStart } = view.played ?? view;                 // `played` is what the console plays, once the loop is known
    const buffer = context.createBuffer(1, pcm.length, view.rate), source = context.createBufferSource();
    buffer.copyToChannel(toFloats(pcm), 0);
    source.buffer = buffer;
    source.loop = view.repeats && loopStart !== undefined;
    source.loopStart = (loopStart ?? 0) / view.rate;                // to the end of the sound
    source.connect(context.destination);
    source.start();
}
```

For a player that cannot repeat a part, `extended(view, length)` gives the sound with its loop played out.

### Playing a song

`SoundChip` runs the game's own sound program in an emulator of the processor (`Spc700`) and the voices (`SoundDsp`), so echo, slides and envelopes come out as the game makes them.

```ts
import { CHIP_RATE, SoundChip } from '@gaialabs/view';

const chip = new SoundChip([{ to: 0x400, data: program }], 0x400);   // the program and its start address
chip.send(songRecords, 0);                                          // the way the game uploads: memory for the running program
chip.send(sampleRecords, 0);
chip.port(0, 1);                                                    // the number that starts the song
const { left, right } = chip.render(CHIP_RATE);                     // the next second, and so on
```

A platform only has to play the stream: Web Audio (an `AudioContext` with `sampleRate: CHIP_RATE` joins the stretches without clicks), a WAV file, or the audio callback of a game engine. Run it in a worker in a browser. `chip.dsp.onNote` tells of each note that starts. Addresses, start numbers and where the program lies are different for each game and come from the caller.

It has played the songs of Illusion of Gaia, Soul Blazer, Robotrek and Terranigma. It works a whole sample at a time, so a program that depends on the timing inside of a sample may sound different.

## What belongs here

| Code that | Belongs in |
|---|---|
| Reads bytes that only one game has, and writes them back | The game's own folder in [gaia-games](https://github.com/GaiaLabsDev/gaia-games) (`codecs`). It gives a view format of core where it can, so that this package draws it |
| Defines a view format, or reads and writes a format of the SNES itself | `@gaialabs/core` |
| Shows a view format to people | Here. It never reads the bytes of a game, and no game imports it |

## Scenes and the mix of the layers

A scene comes from `readScenes` of core, which asks the game's own code what its scene scripts mean. Its loads count in single tiles, colors and metatiles. A `Board` puts them together, and `compose` mixes the layers as the console does:

```ts
import { Board, compose, mapOf } from '@gaialabs/view';

const board = new Board(scene, views, metatile);                     // views: decoded files by their start in the ROM
const planes = [1, 2].map(layer => { const map = mapOf(scene, views, layer); return map && board.plane(map.view, layer, scene.display.forced?.[layer - 1]); });
const { picture, did } = compose(planes, board.words, scene.display.registers);
```

`compose` knows no game and no scene. It takes up to five planes (BG1 to BG4 and sprites), each with the number of a color and a priority for every pixel, the 256 color words, and the registers by their names: `bgmode`, `tm`, `ts`, `tmw`, `tsw`, `cgwsel`, `cgadsub`, `coldata`, the window registers. It returns the picture, the color word of each pixel, the layer that each screen shows there, and what happened (`DID`: math, half, black, fixed color, inside the window). `options.line` changes registers from line to line, as HDMA does. `colorMath`, `mathPixel` and `windowCovers` are its parts, for a page that explains one pixel.

- A register that is left out is 0. `bgmode` is then 1, and `tm` all layers.
- Without `coldata` the fixed color is not known, and math with it is skipped: a scene record of a game seldom has it, because code sets it while the game runs.
- Left out: direct color, modes 5 and 6 and high resolution, mosaic, the rotation of mode 7 and EXTBG, offset per tile, brightness.

### Changing a scene

An editor changes the views, and `encodeView` of core writes them back to bytes. A change belongs to the file that put the thing on the screen: the last load that reaches the place.

```ts
import { blockCell, resized, setCell, sourceOf } from '@gaialabs/view';
const { view: map } = mapOf(scene, views, 1)!;
const before = setCell(map, y * map.width + x, { tile: 0x2A });            // returns the cell as it was, for an undo
board.repaint(planes[0], map, 1, { x, y, width: 1, height: 1 });          // only that cell of the plane
const part = compose(planes, board.words, registers, { left: x * 16, top: y * 16, width: 16, height: 16 });

const sheet = sourceOf(scene, views, 'blocks', 0x2A, { layer: 1 })!;      // { load, view, at }: metatile `at` of that file
setCell(sheet.view, blockCell(sheet.view, sheet.at, 3), { palette: 5 });  // its bottom right cell
board.reloadBlocks();                                                      // then paint the map again
const larger = resized(map, 32, 48, { x: 1, y: 0 }, { snap: 16 });        // a new view; what is there stays top right
```

- `sourceOf` answers for tiles, colors and metatiles; `at` is `from + (place - dest)`. The map of a layer is `mapOf`.
- `setCell` fails for a palette row or a flip in a map whose format has none.
- Whether a file can hold a size, its codec says when it encodes. A codec without `encode` only reads: offer no saving then.
- `compose` with `left` and `top` gives a part of the picture that is the same as that part of the whole.

Agents check a codec of a game with what is here: `npm run render` of @gaialabs/analysis for a view format, `Board` and `encodePng` in a script of the game's `local/` folder for a scene ([core guide 10](../core/docs/rom-mapping/10-files-graphics-audio.md#views)).

`Board` follows [gaia-mapper](https://github.com/Azarem/gaia-mapper).

## License

[GPL-3.0-or-later](LICENSE)
