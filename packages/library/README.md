# @gaialabs/library

The browser base of the GaiaLabs tools: what the [ROM explorer](https://github.com/GaiaLabsDev/explore), the map editor and the sprite viewer all need before they can show anything. A visitor opens their own ROM once, and every tool on the same address finds it again. The ROM is read in the browser and never leaves the device.

| Part | Import | What it does |
|---|---|---|
| `inspect`, `readHeader`, `checksumOf`, `sha1`, `crc32` | `@gaialabs/library` | Reads a ROM file: leaves out a copier header, finds the header of the cartridge, and gives its hashes. Refuses archives and files of a wrong size, with a `Problem` the page puts into words |
| `openLibrary`, `Library` | `@gaialabs/library` | "Your library": the ROMs a visitor has opened, with a file handle (Chrome and Edge) or a copy in the browser (elsewhere), so that they open again with one click |
| `verifiedRoms`, `rememberRom`, `forgetRoms` | `@gaialabs/library` | The SHA-1s of the ROMs that matched a map, the list the ROM check page of the main site reads too |
| `Look` | `@gaialabs/library` | Asks the game worker from the page: starts it when it is first needed, keeps its answers, and keeps a scan of the whole ROM on the device |
| `serve`, `desk` | `@gaialabs/library/worker` | The game worker: loads the map of a region and the code of its game, unpacks files with `@gaialabs/core` and decodes them to view formats. A tool adds its own scan and jobs |
| `buildMaps`, `gameFolders`, `gameFiles`, `moduleFiles`, `bundle` | `@gaialabs/library/build` | The build step, in Node: turns the game folders of [gaia-games](https://github.com/GaiaLabsDev/gaia-games) into the `maps/` folder the worker fetches |
| Two small workers | `@gaialabs/library/copy-worker`, `/rom-worker` | Whole scripts: one writes the copy of a ROM, one runs `inspect` away from the page |

It needs `@gaialabs/core` (only the worker runs it; the page takes its types). The build step also needs [rolldown](https://rolldown.rs).

## A tool in four files

**The build** (`scripts/build.ts`) writes `maps/<game>/<region>/module.json` for every region and `maps/<game>/code.js` for every game with code of its own, then bundles the page and its workers. Neither file holds anything of a ROM.

```ts
import { buildMaps, bundle } from '@gaialabs/library/build';

await buildMaps('.sources/games/games', 'dist', { cwd: root });
await bundle({ main: 'src/main.ts', 'look-worker': 'src/worker.ts', 'copy-worker': '@gaialabs/library/copy-worker', 'rom-worker': '@gaialabs/library/rom-worker' }, 'dist', { cwd: root });
```

The workers are started by name, next to the script of the page: `look-worker.js`, `copy-worker.js`, `rom-worker.js`. A tool that serves them elsewhere says so (`worker` of `Look`, `copyWorker` of `openLibrary`).

**The worker** (`src/worker.ts`) is one call. `start` and `decode` are built in. The scan is the tool's: it gets what `BlockReader.analyzeAndResolve` of core found, and gives back whatever the tool wants to keep.

```ts
import { serve } from '@gaialabs/library/worker';

serve({
    // undefined: a ROM without a map. game.scenes: what the game's code says about its scenes, for readScenes of core
    scan: found => found?.game.scenes ? { scenes: readScenes(found.chunks, found.game.scenes, nameOf(found.game), found.rom) } : { scenes: [] },
    jobs: {
        first: ({ file }, desk) => desk.game.then(game => desk.bytesOf(game, { file }).bytes[0]),
        both: ({ files }, desk) => Promise.all(files.map(file => desk.decode({ file }))),   // as the built-in decode, several at once
    },
});
```

**The page** opens the library, checks a file, and asks the worker.

```ts
import { inspect, Look, openLibrary, rememberRom } from '@gaialabs/library';

const library = await openLibrary();
const result = await inspect(new Uint8Array(await file.arrayBuffer()), file.name);   // or in rom-worker.js
if ('problem' in result) throw new Error(result.problem);
// ... find result.info.sha1 in the maps of the tool, then:
rememberRom(result.info.sha1);
await library.add({ sha1, game, region, title, file: file.name, size: result.info.romSize, handle });

const look = new Look(() => ({ game, region, stamp, code: true, mapped: true, rom: result.rom }), `mytool 1 ${sha1} ${stamp}`);
const { view } = await look.decode({ file: 'some_tiles' });   // a view of core, for @gaialabs/view to paint
const scan = await look.scan();                                // seconds the first time, then from the device
```

A tool with jobs of its own extends `Look`: `this.ask('first', { file })` sends one, and `this.keep(key, make)` remembers its answer.

**Later**, `library.list()` has the ROM, and `library.file(entry)` gives the file again. Call it on a click: the browser may have to ask the visitor. Check the SHA-1 of what comes back, as a file can change.

## What all tools share

Tools on one address (`gaialabsdev.github.io/explore/`, `/mapper/`, `/spriter/`) share the storage of the browser. These names are fixed; a change would take the ROMs of every visitor away.

| Where | Name | Holds |
|---|---|---|
| IndexedDB | `gaialabs-library` | The list of opened ROMs, with their file handles |
| The private file system of the page (OPFS) | folder `roms` | The copies, `<sha1>.sfc` |
| `localStorage` | `gaialabs-verified-roms` | The SHA-1s of the ROMs that matched a map |
| IndexedDB | `gaialabs-scans-v1` (`SCANS`) | The last four scans. The version in the name is raised when the way of keeping changes; scans are then made again |

A scan is kept under the key the tool gives to `Look`. The key names what kind of scan it is and its format, the SHA-1 of the ROM, and the version of the map: `explore 3 <sha1> <stamp>`. Two tools whose scans hold something else must not use the same key. `forgetScans(sha1)` removes those of a ROM, of every tool.

"Forget" in one tool removes a ROM for all of them. Data of a tool's own (edits, settings) goes into stores with the tool's own name.

## What belongs here

| Code that | Belongs in |
|---|---|
| Finds, checks and remembers the ROM of a visitor | Here |
| Gets the bytes of a game to a tool: loads a map, unpacks a file, decodes it to a view format, in a worker | Here. It calls `@gaialabs/core` and the game's own code, and knows no game by name |
| Turns a game folder into what that worker fetches | Here (`/build`) |
| Defines a view format, unpacks, reads the formats of the SNES | `@gaialabs/core` |
| Shows a view format to people: pictures, scenes, text, sound | [`@gaialabs/view`](../view) |
| Says what only one game does: its codecs, and what its scene commands load | The game's folder in gaia-games |
| Is the page of one tool: its layout, its index of regions, its notes, its bookshelf, its songs | That tool |

Nothing here draws, and nothing here needs a page: the tests run in Node, on made-up bytes, with a list, copies, scans and a worker in memory.

## Rules

- No ROM, and nothing made from one, in this repository or in what a tool deploys. Tests use made-up bytes.
- Nothing of a ROM is sent anywhere. The worker fetches the public map and the game's code, and nothing else.
- A copy is never removed to make room for another. The visitor decides.

## License

[GPL-3.0-or-later](LICENSE), like `@gaialabs/core`. Games belong to their rights holders; no ROMs are provided, and GaiaLabs is not affiliated with them.
