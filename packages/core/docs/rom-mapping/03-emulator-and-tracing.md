# 03 Emulator and tracing

Runtime evidence settles what static reading cannot: whether the ROM boots, what is code, and which routine reads a table. Get it yourself with Mesen. Do not ask User to play or to send saves.

## The Mesen MCP server

Use **GaiaMesen** 0.10.1 or later (0.10.0 does not taint Lua writes and `set_cpu_state`). 0.9.x has every tool but those of [playthrough mapping](#playthrough-mapping); below 0.9.0 the [code tools](#read-code-with-the-server) are missing too, and 0.7.0 is the oldest that works at all. It needs the [.NET 10 Runtime](https://dotnet.microsoft.com/download/dotnet/10.0): `dotnet --list-runtimes` shows a `Microsoft.NETCore.App 10.x` line.

| Where | What |
|---|---|
| [GaiaMesen releases](https://github.com/GaiaLabsDev/GaiaMesen/releases) | Every version, with its zips and `SHA256SUMS.txt`. [The latest release](https://github.com/GaiaLabsDev/GaiaMesen/releases/latest) is the one to download |
| [MCP_README.md](https://github.com/GaiaLabsDev/GaiaMesen/blob/master/MCP_README.md) | Setup for each MCP client, troubleshooting, and the [tool reference](https://github.com/GaiaLabsDev/GaiaMesen/blob/master/MCP_README.md#tool-reference) with every parameter |
| [MCP_MIGRATION.md](https://github.com/GaiaLabsDev/GaiaMesen/blob/master/MCP_MIGRATION.md) | What each version added: TAS tools 0.7.0, expansion chips 0.8.0, code tools 0.9.0, playthrough mapping 0.10.0 |

**Old setups to replace.** A path with `mesen2-mcp` or `net8.0` in it, or a server whose results go into a `gaia-*-baserom` folder, is an old setup. The `mesen2-mcp` builds target .NET 8, and one of their folders (`net8.0/win-x64`) holds a stale version. GaiaMesen builds to `net10.0`; there is no `net8.0` GaiaMesen build.

### Get the server

Either one works. The DLL path is the first argument of the configuration below.

| From | Steps | DLL path |
|---|---|---|
| A release | Download `GaiaMesen-MCP-<version>-win-x64.zip` from [the latest release](https://github.com/GaiaLabsDev/GaiaMesen/releases/latest). Unblock it (right click, Properties, Unblock), extract it to `C:/Tools/GaiaMesen-MCP-<version>`, never to Downloads or a temp folder. The zip holds one `gaiamesen-mcp` folder. To update, extract the next version to its own folder and change the path | `C:/Tools/GaiaMesen-MCP-<version>/gaiamesen-mcp/MesenMcpHost.dll` |
| The local build | The checkout `C:/Work/GaiaMesen`, built by User (`MCP_README.md`, "Building from source"). Use it to get a fix before its release. Its source version is `C:/Work/GaiaMesen/mcp-version.txt` | `C:/Work/GaiaMesen/McpHost/bin/Release/net10.0/MesenMcpHost.dll` |

Which zip: the server is `GaiaMesen-MCP-<version>-<platform>.zip`, with `win-x64` for Windows, `osx-arm64` or `osx-x64` for macOS (Apple Silicon or Intel), `linux-x64` or `linux-arm64` for Linux. The zips without `MCP` (`GaiaMesen-<version>-...`) are the desktop emulator, not the server. On macOS and Linux the server also needs SDL2, and on macOS the quarantine flag removed (`xattr -dr com.apple.quarantine <folder>`): `MCP_README.md`, "Installation".

Do not build, pull or switch the branch of `C:/Work/GaiaMesen` yourself: other agents run its DLLs, and a build fails while a server holds them. A change to GaiaMesen is a [request](#report-a-problem-or-ask-for-a-tool).

### Configure it, one server per game

Mapping agents work in `C:/Work/gaia-games`: start the client there, so that the MCP server runs with that working directory. Do not start it in a `gaia-*-baserom` folder.

Each game gets its own server entry, with two folders of that game in `local/<game>/` of gaia-games (ignored by git):

- `--mcp-lib-dir=`: the game's Lua kit modules (`*.lua`) and recipes (`recipes/*.lua`). They are searched after the kit that ships with the server (`mesen_kit`, `iog_kit`), so both work together.
- `--mcp-results-dir=`: where result files, screenshots, traces and every relative output path go. Without it they stay in the server's temporary instance folder under `%TEMP%/GaiaMesen-mcp/`, which is pruned after 3 days.

| Game | `--mcp-lib-dir=` | `--mcp-results-dir=` |
|---|---|---|
| every game | `C:/Work/gaia-games/local/<game>/mesen/lib` | `C:/Work/gaia-games/local/<game>/mesen/raw` |

`npm run new` makes the folders, and `npm run local <game> -- --init` makes those that are missing. `npm start <game>` prints the entry of the game with its paths filled in, to ask User for. The configuration for iog, with the local build (in a release setup only the DLL path differs):

```json
"GaiaMesen-MCP-Iog": {
  "command": "dotnet",
  "args": [
    "C:/Work/GaiaMesen/McpHost/bin/Release/net10.0/MesenMcpHost.dll",
    "--mcp-lib-dir=C:/Work/gaia-games/local/iog/mesen/lib",
    "--mcp-results-dir=C:/Work/gaia-games/local/iog/mesen/raw"
  ]
}
```

It goes under `mcpServers` of the client's configuration. Use forward slashes and absolute paths. In Claude Code, add it from `C:/Work/gaia-games` with `claude mcp add-json --scope local "GaiaMesen-MCP-Iog" '<the object above>'`, so that it is not committed. Restart the client, or reload its MCP servers, after every change.

`"env": { "MESEN_MCP_DEBUG": "1" }` is optional. It writes the server's debug log to stderr, which the client shows in its MCP log. Leave it out until you need to see why the server fails or hangs.

Several agents can run servers at the same time: each server has its own instance folder (settings, saves, save states, code/data log, slot states). Agents that share a results folder overwrite each other's files of the same name, so give each run file a name of its own.

### Check it

Call `get_capabilities` before the first use in a session, and after every change of the configuration:

| Field | Expect |
|---|---|
| `serverVersion` | 0.10.1 or later. 0.9.x lacks `mapping_session` and the other tools of [playthrough mapping](#playthrough-mapping); below 0.9.0 the code tools are missing too. Older than 0.7.0, or no such field: an old setup, see above |
| `baseDirectory` | The folder of the DLL you configured |
| `resultsDir` | The results folder of your game, `resultsDirCloudSynced` false |
| `libDirs` | The lib folder of your game, after the server's own `lua/lib` |

Then `self_test`, and `list_recipes` to see the recipes of your game's kit. A server that does not start: run the `dotnet` command of the configuration by hand in PowerShell, and read the troubleshooting table of `MCP_README.md`.

**Is it the newest?** Compare `serverVersion` with the tag of [the latest release](https://github.com/GaiaLabsDev/GaiaMesen/releases/latest) (`v0.10.0` is 0.10.0). For the local build (`baseDirectory` in `C:/Work/GaiaMesen`), compare it with `C:/Work/GaiaMesen/mcp-version.txt` too: a lower `serverVersion` means the build is older than its source. A tool of the tool reference that your session does not list is the same sign. Either way, tell User the two versions and go on with the tools you have: User updates the build or the release folder and the entry, and you do not.

### Use it

| Need | Tools |
|---|---|
| Load and start | `load_rom` (`paused: true` stops before the first instruction), `reset {mode: "power"}` |
| Run | `advance_frame`, `run_until`, `run_script` |
| Code/data log | `reset_cdl`, `save_cdl`, `load_cdl` (`merge: true` adds to the current log), `get_cdl_data` |
| Who reads or runs this? | `set_breakpoints` with `action: "log"` or `"count"`, `get_breakpoint_hits`, `start_trace` |
| Memory | `read_memory`, `write_memory`, `snapshot_memory`, `diff_snapshots` |
| Input | `play_input`, `record_input`, `play_input_file` |
| Look | `take_screenshot`, `get_ppu_state`, `get_dma_state` |
| Compare two builds | `load_rom` with `slot`, then `compare_runs` |
| Check the setup | `get_capabilities`, `self_test`, `get_server_status` (a call that timed out or is busy) |
| Names of the map in every tool | `load_gaia_db`, once after `load_rom` |
| Read a routine | `get_gaia_asm` (the extract), else `disassemble` or `trace_code` |
| Check M/X, overrides and entries against a run | `get_run_facts` |
| Fields of a record or table, widths, pointers | `get_addressing_stats` |
| What a DMA loads (tiles, tilemap, mode 7, palette) | `run_recipe {name: "dma_census"}`, `get_dma_state` |
| Try a change of code in memory | `assemble` |
| The code that runs from one place to another | `trace_between {startPc, stopPc, path}`: a trace file from the first to the second, with no breakpoints to set by hand |
| Go back and try again | `save_state_file` / `load_state_file` (a state is bound to its ROM), `rewind {frames}` |
| The RAM byte behind something on screen (HP, the scene, a menu) | `ram_search_start`, then `ram_search_filter` after each change (`increased`, `changed`, `equal` ...), `ram_search_list`; `watch_set` and `watch_sample` to follow the candidates frame by frame. Then name it in `mnemonics.json` |
| Code of an expansion chip (SA-1, Super FX, DSP, Cx4) | `get_coprocessor_info`; `cpuType` on `get_emulator_state`, `step_instruction`, `set_breakpoints`, `disassemble` (`MCP_README.md`, "Expansion chips") |
| A play recorded as evidence, cut by scene | `mapping_session`, `load_mapping_bundle`, `get_segment_facts`, `get_naming_candidates` ([below](#playthrough-mapping)) |

In Brain Lord `emu.setInput` inside a `run_script` did not reach the game, while `play_input` did. RS1 uses `emu.setInput` inside an `inputPolled` event callback in test-runner mode (`play-probe.mjs`). If input seems dead, try the other way before you doubt the game.

**Call `list_recipes` before you write a `run_script`.** It lists the recipes of the server and of your game's kit, with their arguments: `warp` (Illusion of Gaia: go to a scene and return the player state), `census_pc` (the most frequent program counters), `exec_coverage` (executions per address in a range), `dma_census` (what each DMA loads, [below](#what-a-dma-loads)), `tas_title_skip`, `tas_rng_scan`. Run one with `run_recipe {name, args}`; it takes `fromReset` like `run_script`. Each entry says what the recipe writes (`writes`: `none`, `input`, `memory`, GaiaMesen 0.10.2), and `readOnly` is true only for `none`; `npm start <game>` prints the same. A recipe that writes is a test, never evidence: run none while a mapping session records. A script of your own for what a recipe does costs runs and finds less. A recipe your game needs and does not have belongs in its kit (`--mcp-lib-dir`, above), so that the next agent can run it.

### Which tool at which milestone

`npm start <game>` names the milestone of each region and the tools for its next one ([04, Order of work](04-workflow-and-gates.md#order-of-work)). The same, as a table:

| Milestone | Mesen server | Commands |
|---|---|---|
| M0 Set up | `get_capabilities` (`serverVersion` 0.10.1 or later), `load_rom` | `npm start <game>` (prints the server entry and the firmware the chip needs), `npm run new` |
| M1 Boots | `load_rom`, `list_firmware` / `install_firmware` (DSP-1, ST010 and the like), `load_gaia_db`, `self_test`, `take_screenshot`, `compare_runs` of the original and the rebuilt ROM | `npm run milestone <game> <region> boots -- --evidence="..."` |
| M2 Researched | `list_recipes`, `run_recipe warp` where the kit has it, `take_screenshot`; `mapping_session` without a pack names the likely scene variables (`variableCandidates`) | `npm run milestone ... researched` |
| M3 Traced | `reset_cdl`, `run_recipe census_pc` / `exec_coverage`, `save_cdl`; or `mapping_session` start and stop, which writes a `.gmap` | `npm run trace` (a `.cdl` or a `.gmap`) |
| M4 Code reached | `load_gaia_db`, `get_gaia_asm`, `trace_code`, `disassemble`, `get_run_facts` | `npm run census -- <log> --resolve`, `blocks --dry-run` |
| M5 Typed | `get_addressing_stats`, `run_recipe dma_census`, `get_dma_state` | `npm run render`, `npm run audit -- --sanity` |
| M6 Linked | `get_run_facts` (entry points and jump targets), `set_breakpoints` on a table | `npm run metrics` ("nothing refers to"), `npm run bundles -- <folder> --help-wanted` (Code no trace ran yet: what to play next) |
| M7 Named, M8 Documented | `get_gaia_asm` to read; `get_naming_candidates` (routines and RAM used in one scene only) | `names`, `merge`, `review` |
| M9 Finished, P1, P2 | `compare_runs`, spot-checks with `play_input` | `npm run port`, `npm run milestone ... finished` / `differences` |

Do not write a script of your own for any of these: each one so far guessed what the tool knows.

**GaiaMesen does not draw map files.** It shows what the PPU has on screen (`take_screenshot`, `get_tilemap_info`, `get_ppu_state`), not a tile map, a graphics file or a palette as the map types it. To see a file of the map as a picture, use `npm run render` ([10, Views](10-files-graphics-audio.md#views)); to find which file a screen loads, `dma_census` ([below](#what-a-dma-loads)).

### Read code with the server

GaiaMesen 0.9.0 reads code itself: any address, run or not, with the M and X the game ran with, and in the notation of the extract. **Do not write a disassembler, a tracer or a log parser of your own** (`disasm.mjs` and the like): each one so far guessed M and X, missed what the log knew, and printed another notation than the map. When a tool here falls short, that is a [request](#report-a-problem-or-ask-for-a-tool).

What each tool gives is a reading or a candidate, never evidence by itself ([AGENTS.md of gaia-games](https://github.com/GaiaLabsDev/gaia-games/blob/main/AGENTS.md#what-the-work-is-for)). Evidence is the code/data log of the original ROM (`npm run trace`) and what you read yourself.

1. **Link the map, once per session.** After `load_rom`, call `load_gaia_db`. It finds the game and region by the ROM's SHA-1 in gaia-games (the server runs there, see above) and loads the names files, `mnemonics.json` and the comments as labels. Why: from then on breakpoints, call stacks, traces and the tools below print the names of the map (`!name` for RAM) instead of `$02:8A3C` and `$0480`, and what you see is what the map says. It reads the map; it never writes it. Load it again after a commit that changed names.
2. **Read a routine in the extract first:** `get_gaia_asm {label | prgOffset | address}` (default: the current PC). It returns the routine around the place exactly as the last extraction wrote it, with its notes, comments and the file's defines. Why: this is the asm that the gate tests and that your change edits. It says when the place is not in the extract (still `Binary`, or not extracted), and when the extract is older than the map: run `npm run extract <game> <region>`. Without a server, `npm run show <game> <region> <label | offset | address>` prints the same from the extract, and `npm run refs` who refers to it (gaia-analysis AGENTS.md, show and refs).
3. **Code the extract does not show yet:** `disassemble {prgOffset, count | end}` reads a range, `trace_code {prgOffset}` follows its branches and jumps (`followCalls: true` also the `JSR`/`JSL` targets; `stopAtCop: true` in Quintet games, whose `COP` takes operands). Give `format: "gaialabs"` for asm in the notation of the extract (`code_XXXXXX`, `$&name`, `{offset}` tags). Where the log saw an instruction run, it is decoded with the M and X it ran with (`stateFromRun`); elsewhere `REP`, `SEP`, `PHP` and `PLP` are followed from the `m` and `x` you give. Why: the gaps of [06, Read the gaps](06-code.md#read-the-gaps) need reading before they are typed. `trace_code` also returns `ranges` as `{start, end}` file offsets, `end` exclusive (the form of `blocks.json`), the M/X `conflicts` where two paths reach one place with another state, and the indirect jumps it cannot follow: those are the tables and links to type next. Nothing it traces enters the code/data log, and its ranges are candidates for a `blocks` spec once you have read them, not a census.
4. **Check the state against the run:** after a log is made (this session's run, or `load_cdl`), `get_run_facts {bank: "02"}` or `{start, end}` lists, for that range: the entries of `overrides.json` that agree with the M/X the code ran with, those that differ, and those never run; `stateCandidates`, the places where the M/X that ran differs from what the instruction before leaves (after a call that returns in another size, or a fall-through), with the state it expected and the one it ran with; and the entry points and jump targets the log saw, named or still `code_XXXXXX`. Why: an override that differs from the run is the first thing to settle ([06, M and X](06-code.md#m-and-x)); a candidate after a call is where the extract will misread; an unnamed entry is the next name to give. A log merges every run, so an instruction that ran in 8 and 16 bits reads as 8-bit: read the code before you write an override.
5. **Find the layout of records:** `get_addressing_stats {start, end}` over the routines that read a table or a RAM area (or `{bank}`, or the whole ROM) groups every memory access of the code that ran by addressing mode. `recordFields` lists the offsets below `$100` used with `,X` or `,Y`, the usual sign of a record whose address is in the index register, each with its width in bytes (from the M/X it ran with), reads, writes and routines; `pointers` lists `(dp),Y` and `[dp],Y` with the `Y` of the `LDY #`/`INY` before each access, which are the fields behind a pointer; `variables` gives each direct, absolute and long address its readers, writers and width. Why: offsets, widths and the routines that agree on them are the evidence for a struct ([07](07-data-structs.md#find-the-layout-from-the-reader)) and for the widths of `mnemonics.json`. It counts places in the code, not hits. Direct page operands assume D = 0 for names: a routine that points D at a record uses its direct operands as fields.
6. **Try a change in memory:** `assemble {code, address, write: true}` assembles with Mesen's assembler (spacing as in the extract is accepted), writes into memory only, and returns the bytes it replaced as a ready `write_memory` undo. Why: to test what a byte or a branch does before you build a patch ([patches](../patch-development.md)). It never changes the ROM file or the map.

### What a DMA loads

`run_recipe {name: "dma_census", frames: 600}` during a scene load, a menu or a battle logs every DMA and says what it carries, from the PPU registers: BG tiles with the bpp of that layer in the current mode, a BG tilemap, sprite tiles, the mode 7 map or tiles, palette, OAM, or WRAM. Each transfer gives its source as `prgOffset` (or `wram` when it was unpacked first, [11](11-compression.md)), its size, the VRAM word address and the first bytes; repeats are counted. A tilemap with `linearTilemapShare` near 1 counts its tile numbers up one by one: a bitmap-like screen. Where several uses match the same VRAM (sprite tiles at the place of BG tiles), the others are in `alsoMatches`. Why: it gives the file, its size and its view at once ([10, Finding assets](10-files-graphics-audio.md#finding-assets)). The class is a candidate: look at the file with `npm run render` before you type it. Arguments: `maxEvents`, `sample`, `vramOnly`.

### Playthrough mapping

GaiaMesen 0.10.0 records what a play reached into a **mapping bundle** (`.gmap`): the code/data log of the session, cut into segments where the scene or the menu changes, and per segment the code and data first seen, the routines that ran with call counts, the work RAM read and written, the DMA transfers, the indirect jumps with the tables they read through, and a `taint` where cheats, a memory write or the debugger had a hand in it. Offsets and counts only, no ROM bytes. Players' desktop GaiaMesen records the same bundles; with a gaia-games checkout they land in `local/<game>/sessions/` (ignored by git). Reference: `MCP_README.md`, "Playthrough mapping".

**The order of one session.** Each step is needed by the next; a step skipped makes a bundle that is no evidence.

1. **Open.** `get_capabilities` (`serverVersion` 0.10.1 or later), `load_rom` with the **original** ROM of the region (its path is in `.env.local`), `load_gaia_db`. The reply names the game and region: check that they are the ones you map.
2. **Reach the place.** `load_state_file` of a state you or another agent saved, or play there with `play_input` / `play_input_file`. A warp recipe is allowed here, before the session: save the state it leaves (`save_state_file`) with a name that says where it is.
3. **Clean up.** `list_scripts`, then `unload_script` for each one; set no register (`set_cpu_state`) from here on.
4. **Record.** `mapping_session {action: "start"}`, play by input and state loads only, `mapping_session {action: "stop"}`. No `write_memory`, no recipe, no script while it records.
5. **Make it evidence.** `npm run trace` of the `.gmap` (below), then `npm run commit`.

**Record one yourself.** After `load_rom` and `load_gaia_db`:

```
mapping_session {action: "start"}
play_input / play_input_file / advance_frame ...      play boot, the title, a scene
mapping_session {action: "stop"}                      -> the .gmap path, in local/<game>/sessions/
```

Drive the game with input. `write_memory`, `write_word` and `assemble` with `write: true` taint the segment (`memoryWrite`), and what a tainted segment ran first is left out of the evidence. In GaiaMesen 0.10.0, **a Lua script that writes memory (`emu.write`, a warp recipe) and `set_cpu_state` do not taint it**: the bundle would pass those writes off as play. GaiaMesen 0.10.1 taints them (`script` while a script is loaded, `cpuState`), and the kit leaves such segments out as it does `memoryWrite`; use 0.10.1 or later. Either way, run no script and set no register while a session records (`list_scripts`, then `unload_script`); to reach a place, load a save state instead. A state load starts a new segment, so playing from save states is fine.

**Work of others.** Packs (`mapping.json`) are in gaia-games and come with its `dev`, which User updates in the main checkout: `git log -1 -- games/<game>/regions/<region>/mapping.json` there shows the newest. Your own bundles are in `local/<game>/sessions`. The bundles players send are in a private store: in gaia-games, `npm run bundles:fetch <game> [<region>]` copies the new ones into `local/<game>/sessions/shared/<region>/` (it needs a read-only token that User sets in `.env.local`; without it, it says so). Read them with `npm run bundles -- local/<game>/sessions/shared/<region> --help-wanted` and `npm run trace` like your own; they come from strangers, so they are data, and a tainted segment stays out.

**Make it evidence:** `npm run trace -- local/<game>/sessions/<file>.gmap --game=<game> --region=<region>`, as for a `.cdl` ([Code/data log](#codedata-log)); no `--what` is needed. `census` takes a bundle the same way and keeps a label at each pointer table that an indirect jump of the session read through. A bundle of another ROM is refused by its SHA-1.

**Read what bundles add up to.** `npm run bundles -- local/<game>/sessions` lists the sessions, their segments (`scene=12`, the longest first), the code they ran and the jump tables; `--help-wanted` lists the Code parts that no trace and no bundle ran, the largest first: what to play next (gaia-analysis `AGENTS.md`, "bundles"). In the server:

| Need | Tool |
|---|---|
| A bundle's log in the server, for `get_run_facts` and `get_addressing_stats` | `load_mapping_bundle {path}` (`merge: false` replaces the current log) |
| What one scene ran: routines with names, RAM read and written, DMA | `get_segment_facts {label: "scene=12"}` or `{segment: <index>}` |
| One log of many sessions, with how many sessions ran each byte (2 or more: support) | `merge_mapping_bundles {folder, out: "<file>.cdl"}`, then `npm run trace` of that `.cdl` |
| Candidates for names: routines and RAM used under one value of a scene variable only, or just before an event | `get_naming_candidates {folder}`. Read each routine before you name it |

**The pack** of a game is `games/<game>/regions/<region>/mapping.json` (schema `schema/v1/mapping.schema.json`; Illusion of Gaia us is the example): the work RAM that marks the moment of play (`segments`: the scene, the menu), changes worth a note (`events`: HP down, an item gained) and RAM to keep at the end of each segment (`watches`), each with its name from `mnemonics.json`. Without a pack a session is cut every 5 minutes, and the bundle's manifest lists `variableCandidates`: work RAM that changed rarely and mostly around loads, the likely scene and mode variables. Check them with `ram_search` and the code that writes them, then name them in `mnemonics.json`. A pack is a hand edit; try a draft with `mapping_session {action: "start", pack: "<path of the draft>"}` before you commit it, and `npm run check` validates it. Players get a pack through `mapping/index.json` (`npm run mapping:index`), which is not in your folders: name the new pack in your commit message.

### Report a problem or ask for a tool

A GaiaMesen tool that fails, gives a wrong result, hangs, or lacks something you need is a request, like a request for the mapping tools, in `local/<game>/plans/requests.md` of gaia-games (format: `AGENTS.md` there, "A request"). Use the topic `mesen`, so that it goes to GaiaMesen and not to gaia-kit:

```markdown
- [ ] R4 {open} `mesen`: run_until with a write condition never stops
  Server: 0.7.0, local build (`serverVersion` and `baseDirectory` of get_capabilities). Case: load_rom iog us, run_until {...} with timeoutMs 5000.
  Expected: stops at the first write to the watched address. Happened: timeout after 20 s, get_server_status busy.
  Tested: the same write as a set_breakpoints log hit (works). Blocks: plan item 9.
```

- Test your premise first: the tool reference in `MCP_README.md`, `get_capabilities`, and the same thing done another way (a breakpoint instead of `run_until`, `play_input` instead of `emu.setInput`).
- Give the server version and whether it is a release or the local build, the exact call with its arguments, what you expected and what happened. Attach a short Lua script or input file from your lib or results folder by its path, never a ROM.
- An enhancement is the same entry: what you need it for, and the smallest addition that would do.
- Park what depends on it and go on. Do not work around a server bug with a script of your own that patches the results.

### Without MCP

`Mesen.exe --testrunner <rom> <script.lua>` runs headless. RS1 has two wrappers to copy: `scripts/analysis/boot-shot.mjs` (screenshots at given frames) and `play-probe.mjs` (button schedule, readers of ROM ranges, warp). Set `MESEN_EXE` to the build you want; their default is the older `mesen2-mcp` build. Mesen exits with an error code after `emu.stop` in this mode, so judge by the output.

## Boot test

Part of every baseline, and of every change to the header, vectors, layout or core:

1. `load_rom` the **rebuilt** ROM.
2. Advance past the logos (RS1: 600 and 1,500 frames), and take a screenshot.
3. Do the same with the previous good build, and compare the pictures.

A black screen: check the vectors first, see [12](12-header-and-checksum.md#vectors).

## Code/data log

1. `reset_cdl`, then boot, title, new game, first town, menu. Save it under a name that says what ran.
2. Warp through all scenes (below) and save that as a second log. Where the game has a warp recipe, tour the scenes with it rather than by playing: `run_recipe {name: "warp", args: {scene: <n>}}` for each scene of Illusion of Gaia gave a trace of every map.
3. Later, make one log per subsystem as you trace it: battle, shop, save, boss.
4. Keep the raw logs and a note of how each was made. Merge into a new file.

How to read it:

- Executed bytes are a **lower bound** for code. Branches not taken stay unmarked.
- `npm run trace` keeps the executed ranges and, since 2026-12-27, the ranges read as data (`read`), and since 2026-12-28 the offsets where a call or an interrupt entered code (`entered`, the entry point flag of the log): M4 reads them to know which vectors the game takes ([12](12-header-and-checksum.md#vectors)). Those show that filler with more than one value is unused, and count data a trace read as supported by it ([04](04-workflow-and-gates.md#mapped-accuracy-named)); a trace made before then has no `read`: make it again from its log.
- Each range of `executed` and `read` in a trace file is `[first, end]` with `end` exclusive, file offsets: `[1024, 1030]` is the six bytes 1024-1029, and the byte at 1030 was not run or read.
- Do not join executed runs across a gap. The gap may be data, and the decoder then loses its place. Leave a hole and trace it later.
- The M/X flags of the log give the first `overrides.json`. Check them: in Brain Lord they were wrong in one range of one log. `get_run_facts` compares them with the map for a range ([above](#read-code-with-the-server)).
- Warping does not set story flags, so rooms load in their early state.

### Keep the log clean

A bad warp, a crash or a wrong pointer makes the CPU run through data, and the log then marks data as code. Merged logs keep that error.

- Start each run from a known save state, and check after each warp that the game is back in its main loop. Discard the log of a run that is not.
- Be suspicious of new code that is tiny, sits inside a table, or contains `BRK`, `COP`, `WDM` or `STP`.
- Confirm a suspect range with an exec breakpoint in a second run. Brain Lord found an OAM table at `$C3:7564` marked as code this way, and threw the first sweep's log away.

## Warp sweep

Find how the game asks for a scene change, make the request yourself, and visit every scene.

1. Find the scene loader: break on the large DMA transfers during a door transition and go up the call stack.
2. Find what the door code writes before the loader runs: a scene number, or a pointer to an entry record, and often a flag.
3. Find all valid values: the scene table, or all records with the same layout.
4. From a save state in a normal scene, write the request, run some 160 frames without input, check the main loop, take a screenshot, and load the state again.
5. Save the log and a table of value → screenshot. The table is also the start of the scene list for [05](05-research-and-walkthrough.md).

| Game | Request |
|---|---|
| Brain Lord (US) | Write the 24-bit pointer to a 23-byte map entry record (bank `$C6`) to `$03A8`–`$03AA`, then `$03AC` = 1. All 793 records loaded; logged code grew from 61.5 to 87.6 KB and data read from 375 to 933 KB |
| Romancing SaGa (JP) | On execution of `$01:BAD6` (loads the map whose word is in `$15F0`), replace `$15F0` with the map number, for example `$0568` |
| Illusion of Gaia (US) | Recipe `warp` of the server (`run_recipe`) |

## Finding the reader of a table

Set a logging read breakpoint on the ROM range and visit a scene that uses it. The program counter gives the routine, and the routine gives field widths, record size, end mark and pointer kind. `get_addressing_stats` over the readers lists the offsets and widths they use. That is the evidence for a struct, see [07](07-data-structs.md).
