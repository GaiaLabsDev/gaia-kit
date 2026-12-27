# 03 Emulator and tracing

Runtime evidence settles what static reading cannot: whether the ROM boots, what is code, and which routine reads a table. Get it yourself with Mesen. Do not ask User to play or to send saves.

## The Mesen MCP server

Use **GaiaMesen** 0.7.0 or later. It needs the [.NET 10 Runtime](https://dotnet.microsoft.com/download/dotnet/10.0): `dotnet --list-runtimes` shows a `Microsoft.NETCore.App 10.x` line. Tool reference: `MCP_README.md` of GaiaMesen.

**Old setups to replace.** A path with `mesen2-mcp` or `net8.0` in it, or a server whose results go into a `gaia-*-baserom` folder, is an old setup. The `mesen2-mcp` builds target .NET 8, and one of their folders (`net8.0/win-x64`) holds a stale version. GaiaMesen builds to `net10.0`; there is no `net8.0` GaiaMesen build.

### Get the server

Either one works. The DLL path is the first argument of the configuration below.

| From | Steps | DLL path |
|---|---|---|
| A release | Download `GaiaMesen-MCP-<version>-win-x64.zip` from the [GaiaMesen releases](https://github.com/GaiaLabsDev/GaiaMesen/releases/latest). Unblock it (right click, Properties, Unblock), extract it to `C:/Tools/GaiaMesen-MCP-<version>`, never to Downloads or a temp folder. The zip holds one `gaiamesen-mcp` folder. To update, extract the next version to its own folder and change the path | `C:/Tools/GaiaMesen-MCP-<version>/gaiamesen-mcp/MesenMcpHost.dll` |
| The local build | The checkout `C:/Work/GaiaMesen`, built by User (`MCP_README.md`, "Building from source"). Use it to get a fix before its release | `C:/Work/GaiaMesen/McpHost/bin/Release/net10.0/MesenMcpHost.dll` |

Do not build, pull or switch the branch of `C:/Work/GaiaMesen` yourself: other agents run its DLLs, and a build fails while a server holds them. A change to GaiaMesen is a [request](#report-a-problem-or-ask-for-a-tool).

### Configure it, one server per game

Mapping agents work in `C:/Work/gaia-games`: start the client there, so that the MCP server runs with that working directory. Do not start it in a `gaia-*-baserom` folder.

Each game gets its own server entry, with two folders of that game in `local/<game>/` of gaia-games (ignored by git):

- `--mcp-lib-dir=`: the game's Lua kit modules (`*.lua`) and recipes (`recipes/*.lua`). They are searched after the kit that ships with the server (`mesen_kit`, `iog_kit`), so both work together.
- `--mcp-results-dir=`: where result files, screenshots, traces and every relative output path go. Without it they stay in the server's temporary instance folder under `%TEMP%/GaiaMesen-mcp/`, which is pruned after 3 days.

| Game | `--mcp-lib-dir=` | `--mcp-results-dir=` |
|---|---|---|
| iog | `C:/Work/gaia-games/local/iog/plans/extracted-audit/mesen2-results/kit/lib` | `C:/Work/gaia-games/local/iog/plans/extracted-audit/mesen2-results/raw` |
| any other | `C:/Work/gaia-games/local/<game>/mesen/lib` | `C:/Work/gaia-games/local/<game>/mesen/raw` |

Create the folders if they are missing. The configuration for iog, with the local build (in a release setup only the DLL path differs):

```json
"GaiaMesen MCP (IOG)": {
  "command": "dotnet",
  "args": [
    "C:/Work/GaiaMesen/McpHost/bin/Release/net10.0/MesenMcpHost.dll",
    "--mcp-lib-dir=C:/Work/gaia-games/local/iog/plans/extracted-audit/mesen2-results/kit/lib",
    "--mcp-results-dir=C:/Work/gaia-games/local/iog/plans/extracted-audit/mesen2-results/raw"
  ]
}
```

It goes under `mcpServers` of the client's configuration. Use forward slashes and absolute paths. In Claude Code, add it from `C:/Work/gaia-games` with `claude mcp add-json --scope local "GaiaMesen MCP (IOG)" '<the object above>'`, so that it is not committed. Restart the client, or reload its MCP servers, after every change.

`"env": { "MESEN_MCP_DEBUG": "1" }` is optional. It writes the server's debug log to stderr, which the client shows in its MCP log. Leave it out until you need to see why the server fails or hangs.

Several agents can run servers at the same time: each server has its own instance folder (settings, saves, save states, code/data log, slot states). Agents that share a results folder overwrite each other's files of the same name, so give each run file a name of its own.

### Check it

Call `get_capabilities` before the first use in a session, and after every change of the configuration:

| Field | Expect |
|---|---|
| `serverVersion` | 0.7.0 or later. Older, or no such field: an old setup, see above |
| `baseDirectory` | The folder of the DLL you configured |
| `resultsDir` | The results folder of your game, `resultsDirCloudSynced` false |
| `libDirs` | The lib folder of your game, after the server's own `lua/lib` |

Then `self_test`, and `list_recipes` to see the recipes of your game's kit. A server that does not start: run the `dotnet` command of the configuration by hand in PowerShell, and read the troubleshooting table of `MCP_README.md`.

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

In Brain Lord `emu.setInput` inside a `run_script` did not reach the game, while `play_input` did. RS1 uses `emu.setInput` inside an `inputPolled` event callback in test-runner mode (`play-probe.mjs`). If input seems dead, try the other way before you doubt the game.

**Call `list_recipes` before you write a `run_script`.** It lists the recipes of the server and of your game's kit, with their arguments: `warp` (Illusion of Gaia: go to a scene and return the player state), `census_pc` (the most frequent program counters), `exec_coverage` (executions per address in a range), `tas_title_skip`, `tas_rng_scan`. Run one with `run_recipe {name, args}`; it takes `fromReset` like `run_script`. A script of your own for what a recipe does costs runs and finds less. A recipe your game needs and does not have belongs in its kit (`--mcp-lib-dir`, above), so that the next agent can run it.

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
- `npm run trace` keeps the executed ranges and, since 2026-12-27, the ranges read as data (`read`). Those show that filler with more than one value is unused, and count data a trace read as supported by it ([04](04-workflow-and-gates.md#mapped-accuracy-named)); a trace made before then has no `read`: make it again from its log.
- Each range of `executed` and `read` in a trace file is `[first, end]` with `end` exclusive, file offsets: `[1024, 1030]` is the six bytes 1024-1029, and the byte at 1030 was not run or read.
- Do not join executed runs across a gap. The gap may be data, and the decoder then loses its place. Leave a hole and trace it later.
- The M/X flags of the log give the first `overrides.json`. Check them: in Brain Lord they were wrong in one range of one log.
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

Set a logging read breakpoint on the ROM range and visit a scene that uses it. The program counter gives the routine, and the routine gives field widths, record size, end mark and pointer kind. That is the evidence for a struct, see [07](07-data-structs.md).
