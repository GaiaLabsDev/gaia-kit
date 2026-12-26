# @gaialabs/view

Turns what [`@gaialabs/core`](../core) decodes from a ROM into something a person can see, read or hear. For the ROM explorer, editors and other tools. It runs in a browser, a worker and Node, touches no page, and has no dependencies at run time.

| Part | From | To |
|---|---|---|
| `paintTiles`, `putTile`, `tileRows` | An `indexed-image` view and colors | A `Picture` (RGBA, as `ImageData` takes it), or the pixels and bytes of a tile as numbers |
| `paintNumbers` | A `tilemap` view whose tiles are not known | A `Picture` with a color for each number |
| `Board` | The views of all files that a scene loads | Metatiles and maps as pictures, with the tiles and colors of the scene |
| `tokens`, `dictionaryOf` | A string as core extracts it, and its string type | Words, control codes and line breaks, with the dictionaries filled in |
| `toFloats`, `waveform` | The samples of `decodeBrr` | Samples for Web Audio, and the outline of a sound |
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

## What belongs here

| Code that | Belongs in |
|---|---|
| Reads bytes that only one game has, and writes them back | The game's own folder in [gaia-games](https://github.com/GaiaLabsDev/gaia-games) (`codecs`). It gives a view format of core where it can, so that this package draws it |
| Defines a view format, or reads and writes a format of the SNES itself | `@gaialabs/core` |
| Shows a view format to people | Here. It never reads the bytes of a game, and no game imports it |

Agents check a codec of a game with what is here: `npm run render` of @gaialabs/analysis for a view format, `Board` and `encodePng` in a script of the game's `local/` folder for a scene ([core guide 10](../core/docs/rom-mapping/10-files-graphics-audio.md#views)).

`Board` follows [gaia-mapper](https://github.com/Azarem/gaia-mapper).

## License

[GPL-3.0-or-later](LICENSE)
