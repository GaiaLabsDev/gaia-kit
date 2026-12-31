# 20 Scenes

A scene is what a game puts on the screen at one place: the tiles, colors, metatiles and maps it loads, and what it tells the PPU. Tools that show or change scenes (the map viewer, the ROM explorer) know no game. Each game says what its scene scripts mean, in an export `scenes` of its [code module](17-game-folders.md#code). Core runs the scripts.

Read this when a game should appear in the map viewer, or when you rename a scene command or a table that `types/scenes.mjs` names.

## What a game needs for the map viewer

The map viewer (gaialabs-mapper) offers what the map of a game allows. Nothing is switched on for a game: each level follows from the map.

| Level | The viewer offers | The map needs | Where |
|---|---|---|---|
| 0 | A sentence, and a link to the ROM explorer | Nothing | |
| 1 | Each file alone. The visitor chooses the tiles and the colors to draw it with | Files in `files.json` whose type has a `view` that reads a map of cells, a sheet of tiles or colors | [17, file types](17-game-folders.md) |
| 2 | Scenes as the game loads them, and the files alone as well | The export `scenes` of this page | below |

**To reach level 1**, give the file types a view. Check each with the ROM explorer or `decodeView`: a wrong width shows at once. What decides how a file can be used alone:

| The view gives | The viewer treats the file as |
|---|---|
| A map with cells of 16 pixels | A map of metatiles: it needs a sheet of metatiles, tiles and colors, and is edited by metatile |
| A map with cells of 8 pixels (a screen, a sheet of metatiles, a Mode 7 map) | A map of tiles: it needs tiles and colors, and is edited by tile. Palette row and flips where the format has them |
| A sheet of tiles | Shown, and offered as the tiles of a map |
| Colors | Shown, and offered as the palette of a map or of tiles |

A view that only reads (`decode` without `encode`, or one that loses bytes) is shown and cannot be saved. Files of one type should be of one kind: the viewer reads the kind of a type from one of its files.

**To reach level 2**, write the export below. It is worth it when the scene commands and the display records are typed: every command a struct with its operands as values and its file as a pointer, and the scripts found by the analysis as lists of an entry (the scene number as a value, the commands as a list). A script that the analysis does not find as such a list gives no scene: cut and type the table first. Then count: how many scenes load tiles, colors, metatiles and a map? A game whose scenes mostly lack one of them is not ready; say in the plan what is missing instead of writing an export that guesses.

A scene group of `groups.json` that names its scenes with their numbers (`"scenes": { "harbor": { "id": 12 } }`) groups the scene list of the viewer.

## What the game exports

```js
// games/<game>/types/scenes.mjs, exported from types/index.mjs: export { scenes } from './scenes.mjs';
export const scenes = {
    format: 1,
    step(entry) { /* one command of a scene script → what it does, or nothing */ },
    display: { table: 'display_table', read(rom, at, id) { /* → { shifted, registers?, forced? } */ } },
    metatile: { tile: 0x1FF, marks: [{ name: 'solid', mask: 0x200 }] },
};
```

`scenes` is an object, or a function `(region) => object` when names differ between regions. A function may return nothing for a region without scenes.

| Member | Needed | What it is |
|---|---|---|
| `format` | yes | `1`. A tool that reads another format says so and shows nothing |
| `step(entry)` | yes | Gets every entry of every list that the analysis found (`entry.name` is the command, `entry.parts` its values). Returns a step for a command it knows, nothing for anything else |
| `display` | no | `table`: the label of the display records in the map. `read(rom, at, id)`: record `id` of the table at `at`, as a display |
| `setup(entry, lists)` | no | For a game whose scenes are not only scripts: returns a whole scene for an entry, or nothing |
| `lists` | no | Labels of address lists that `setup` needs. It gets them as `lists[label]`, the places that each list names |
| `metatile` | no | How the tile number of a metatile's cell is split: `tile` is the mask of the number, `marks` name the other bits |

A step is one of:

| Step | Means |
|---|---|
| `{ kind: 'tiles' \| 'palette' \| 'blocks' \| 'map' \| 'sprites', file, from, to, dest, layers }` | A load: the part `from` to `to` (not included) of the file at `file` lands at `dest`. **Counted in single tiles, single colors and single metatiles**, whatever the game's command counts in. `layers`: 1, 2 or 3 for both. `aside: true`: tiles for sprites or a text layer. For a map, `from` and `to` are 0 |
| `{ kind: 'label', id }` | A place that a jump names |
| `{ kind: 'jump', id }` | Go on behind that label, also in the script of another scene, and do not come back |
| `{ kind: 'branch', flag, id }` | The same when a flag of the game is set. Each way that loads other files becomes a scene of its own, named "…, with flag $2A" |
| `{ kind: 'display', id, after? }` | The display record of this scene. `after`: a label to go on behind once the script has ended, for a game that writes that jump before the loads of the scene itself |

A display is `{ shifted, registers?, forced?, swapped? }`. `shifted`: the game adds 256 to the tile numbers of layer 2. `registers`: `{ tm, ts, cgwsel, cgadsub }`, the values for $212C, $212D, $2130 and $2131, where the record has them; `@gaialabs/view` mixes the layers from them. `forced`: the priority bit is set on every tile of layer 1, layer 2. `swapped`: the game shows layer 2 on BG1 and layer 1 on BG2, so layer 2 is in front where both have the same priority; `registers` and `forced` stay by layer (bit 0 is layer 1), so a record that the game writes to the registers as it is has its two lowest bits exchanged here. A scene without a record gets `{ shifted: true }`.

The module stays a plain ES module without imports from packages, as for codecs. Put nothing of the scenes into gaia-kit: a command name or a table name in a tool is a bug.

## What core does with it

- `loadGameFolder` checks the export and puts it into `module.scenes`. A wrong one is refused with the member that is wrong.
- `scenesOf(code, region)` gives the export from a code module that was loaded another way, as in a browser.
- `readScenes(chunks, scenes, names, rom)` walks an analysis (`BlockReader.analyzeAndResolve`), asks `step` and `setup`, runs the scripts and returns the scenes: `{ at, name, loads, display }`. `at` is where the script starts in the ROM, and it is the identity of a scene in links. The name is "Scene $01", with the name that `scenes.json` of the map has for that number.
- `runScripts(scripts, displayOf)` does only the running, for a tool that has the steps already.
- `scenesWith(scenes, file)` gives the scenes that load a file.

A tool never reads a scene table itself.

## Check it

In gaia-games, after you wrote or changed `types/scenes.mjs`:

```powershell
npm run test:check
```

Expect: `test/scenes.test.mjs` passes. It calls every command name with made-up entries, and checks that every table the file names is a label of the map. Then `npm test <game> <region>`: the export changes nothing that is extracted or built, so the result is as before.

When you rename a scene command in the database, or a table that the file names, change the name in `types/scenes.mjs` in the same commit.
