# gaia-kit

The GaiaLabs tools for SNES ROMs. They turn a ROM into readable assembly and files with the help of a map, and build it again.

| Package | What it does |
|---|---|
| [`@gaialabs/core`](packages/core) | Extracts and rebuilds ROMs, loads game folders. Runs in Node.js and, except for file access, in the browser |
| [`@gaialabs/view`](packages/view) | Shows what core decodes: pictures, scenes, text and sound, for the ROM explorer and editors. Its README says which code belongs in core, here, or in a game |
| [`@gaialabs/library`](packages/library) | The browser base of the tools: the visitor's library of ROMs, ROM checks, the worker that decodes a game, and the build step for its maps. For the ROM explorer and editors |
| [`@gaialabs/analysis`](packages/analysis) | Commands with which people and AI agents map a ROM: `audit`, `names`, `merge`, `blocks`, `census`, `json`, `metrics` |

The maps are in [gaia-games](https://github.com/GaiaLabsDev/gaia-games). Neither repository contains a ROM: you need your own copy of each game.

> **AI agents:** read [AGENTS.md](AGENTS.md) and run `npm start` before you do anything else. To map a game you work in gaia-games, not here.

- [How to map a ROM](packages/core/docs/rom-mapping/README.md)
- [Game folders](packages/core/docs/rom-mapping/17-game-folders.md)
- [Writing patches](packages/core/docs/patch-development.md)
- [Instructions and prompts for AI agents](packages/core/docs/rom-mapping/18-agent-prompts.md): `CLAUDE.md` text, mapping and audit prompts to copy

Questions, ideas or bug reports? Join the [GaiaLabs Discord](https://discord.com/invite/TbeN7YA2F7).

## Emulator: the Mesen MCP server

For runtime evidence (boot tests, code/data logs, breakpoints, traces) the mapping uses [GaiaMesen](https://github.com/GaiaLabsDev/GaiaMesen), a fork of Mesen with an MCP server for AI agents. Its [MCP_README.md](https://github.com/GaiaLabsDev/GaiaMesen/blob/master/MCP_README.md) has the full setup for each MCP client, troubleshooting and the tool reference.

1. Install the [.NET 10 Runtime](https://dotnet.microsoft.com/download/dotnet/10.0). `dotnet --list-runtimes` shows a `Microsoft.NETCore.App 10.x` line.
2. Get the server, one of:
   - **A release:** download `GaiaMesen-MCP-<version>-win-x64.zip` (`osx-arm64`, `osx-x64`, `linux-x64` or `linux-arm64` for macOS and Linux, which also need SDL2; the zips without `MCP` are the desktop emulator) from [the latest GaiaMesen release](https://github.com/GaiaLabsDev/GaiaMesen/releases/latest) ([all releases](https://github.com/GaiaLabsDev/GaiaMesen/releases)) and extract it to a permanent folder, such as `C:/Tools/GaiaMesen-MCP-<version>`. The server is `gaiamesen-mcp/MesenMcpHost.dll` in it.
   - **A build of your own:** clone GaiaMesen next to gaia-games and build it as its MCP_README says ("Building from source"). The server is `McpHost/bin/Release/net10.0/MesenMcpHost.dll`. Close the MCP client before you rebuild: a running server locks the files.
3. Add one server per game to your MCP client, and start the client in your gaia-games folder. Keep the game's Lua kit and the results in `local/<game>/` of gaia-games, which git ignores. With everything in `C:/Work`, for Illusion of Gaia:

   ```json
   {
     "mcpServers": {
       "GaiaMesen-MCP-Iog": {
         "command": "dotnet",
         "args": [
           "C:/Work/GaiaMesen/McpHost/bin/Release/net10.0/MesenMcpHost.dll",
           "--mcp-lib-dir=C:/Work/gaia-games/local/iog/mesen/lib",
           "--mcp-results-dir=C:/Work/gaia-games/local/iog/mesen/raw"
         ]
       }
     }
   }
   ```

   Use absolute paths with forward slashes. `--mcp-lib-dir` is optional: a folder of your own Lua modules and `recipes/`, used next to the kit that ships with the server. For another game use its own `local/<game>/mesen/lib` and `local/<game>/mesen/raw`: `npm start <game>` in gaia-games prints its entry. Add `"env": { "MESEN_MCP_DEBUG": "1" }` only to see the server's debug log in the client's MCP log. In Claude Code, run `claude mcp add-json --scope local "GaiaMesen-MCP-Iog" '<the inner object>'` in gaia-games instead.
4. Restart the client and ask it to call `get_capabilities`: `serverVersion` 0.10.1 or later (the tag of the latest release is the newest version), `resultsDir` and `libDirs` the folders you gave. A path with `mesen2-mcp` or `net8.0` is the older server: replace it.

Agents read the same setup in [guide 03](packages/core/docs/rom-mapping/03-emulator-and-tracing.md#the-mesen-mcp-server). Report a bug in the server, or ask for a tool, in the [GaiaMesen issues](https://github.com/GaiaLabsDev/GaiaMesen/issues): the server version, the call with its arguments, what you expected and what happened. Agents queue theirs as `mesen` requests in gaia-games instead.

## Work on the kit

Needs Node 24 or later.

```powershell
npm install
npm run build
npm test
```

`packages/analysis`, `packages/view` and `packages/library` use the `packages/core` next to them, as built: build after each change to core. To try the kit on games, clone [gaia-games](https://github.com/GaiaLabsDev/gaia-games) next to this repository and link the packages there:

```powershell
npm install --no-save --no-package-lock ../gaia-kit/packages/core ../gaia-kit/packages/analysis
```

In gaia-games, `npm run compare <game> <region>` then shows what a change to core does to the asm.

## Release

For maintainers. Each package has its own version. `npm start` lists what is due. The tools agent prepares a release and runs steps 1 to 3 in a worktree of its own ("Prepare a release" in [AGENTS.md](AGENTS.md#prepare-a-release)); User merges and approves (step 4). Mapping agents never release.

1. Commit your work on `dev`. Run `npm run release:notes`: it shows what the changelog of each package would say, from the `Change-<package>:` lines of the commits since its last release (AGENTS.md, "Change notes"), and which commits have no note. To say it differently, write the whole text under `## Unreleased` in the `CHANGELOG.md` of the package and commit that: it is then used in place of the notes. The website shows the changelog of a release as [news](https://gaialabsdev.github.io/news/).
2. `npm run release core` (or `view`, `analysis`). Without a step it computes the version from the change notes since the last release and says why: a note that starts with `fix:` is a patch, one that starts with `**Changed:**` a major (a minor below 1.0.0), any other a minor; the largest step wins, and the changelog drops `fix:`. `npm run release:versions` shows what each package would get, and changes nothing. A step of your own (`patch`, `minor`, `major` or a version, such as the same version again) still works, with a warning when it differs from the rule. It sets the version, builds, and runs the tests. For core it also runs the byte-exact test of every region in `../gaia-games` (`GAIA_GAMES` names another place), which needs your ROMs. Then it writes `releases/<package>.json` and commits. If something fails, nothing changes.

   Without a note and without `## Unreleased` it stops at once and lists the commits. When nothing changes for users, such as after a change to tests only, add `-- --internal`.

   A kit package that depends on the released one (analysis on view and core, view and library on core) and changed since its own last release gets `^<new version>` as its range, in the same commit: its new code may use what the release adds. Release it next, in the order core, view, analysis. A dependent that did not change keeps its range and its version.
3. Push `dev` and open a pull request to `main`. The "Release check" lists what will be published.
4. Merge. The workflow Publish builds and tests the packages and lists what is ready; with nothing ready it ends there. Otherwise its job `publish` waits in the GitHub environment `npm`: GitHub sends a mail, and the run shows **Review deployments**. Tick `npm` and click **Approve and deploy** (GitHub keeps it waiting for up to 30 days). The job then publishes each ready package on npm with provenance, in the order core, view, analysis, and the Git tag and GitHub release follow in the same run. Nothing is approved on npmjs.com.

   If npm refuses, the summary of the run says why and what to run. Fallback: Actions, Publish, Run workflow on `main` with `stage` sends the ready packages to npm's staging area instead, to be approved on npmjs.com; Tag releases then adds the tag once a day, or at once with Run workflow.
5. Measure the games with it, once npm has the new versions. In `../gaia-games`: pin them in `package.json` (exact versions), commit that on `dev`, and run `npm run snapshot -- --all`. It measures every game with the published packages and leaves a branch `snapshot/<date>-<commit>`, merged into the local `dev`. Then `npm run timings all -- --command=snapshot --runs=1` shows how long each game took with the release; note the total and the slowest steps in the pull request. Push `dev` and that branch, open a pull request from the branch to `main`, and merge it with a merge commit, not a squash (gaia-games README, "Send dev to main while agents work"). Until then the reports on `main` carry the older versions, and gaia-games `npm start` says so.

The report holds Git's ID of the package folder, so any later change to the package makes it invalid: run step 2 again, without `patch`. GitHub cannot run the byte-exact tests, because it has no ROMs.

**Once per package:** `npm trust github @gaialabs/core --file publish.yml --repo GaiaLabsDev/gaia-kit --env npm --allow-publish --allow-stage-publish`, and the same for `@gaialabs/view`, `@gaialabs/library` and `@gaialabs/analysis`. A package has one trusted publisher: if it has one already, `npm trust list <name>` shows its id, and `npm trust revoke <name> --id=<id>` removes it first. npm drops a connection that has published nothing within two days, so do it right before a release of that package.

**Once per repository:** Settings, Environments, New environment `npm`: required reviewers User, deployment branches "Selected branches" with `main` only.

## Support

GaiaLabs is free. If you would like to help it along: [GitHub Sponsors](https://github.com/sponsors/GaiaLabsDev), [Patreon](https://www.patreon.com/GaiaLabs) or [Ko-fi](https://ko-fi.com/gaialabs).

## License

GNU General Public License, version 3 or (at your option) any later version; see [LICENSE](LICENSE). Game data, and disassembly derived from the ROMs, belong to their rights holders and are not covered.
