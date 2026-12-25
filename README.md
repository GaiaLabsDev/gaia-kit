# gaia-kit

The GaiaLabs tools for SNES ROMs. They turn a ROM into readable assembly and files with the help of a map, and build it again.

| Package | What it does |
|---|---|
| [`@gaialabs/core`](packages/core) | Extracts and rebuilds ROMs, loads game folders. Runs in Node.js and, except for file access, in the browser |
| [`@gaialabs/analysis`](packages/analysis) | Commands with which people and AI agents map a ROM: `audit`, `names`, `merge`, `blocks`, `census`, `json` |

The maps are in [gaia-games](https://github.com/GaiaLabsDev/gaia-games). Neither repository contains a ROM: you need your own copy of each game.

> **AI agents:** read [AGENTS.md](AGENTS.md) and run `npm start` before you do anything else. To map a game you work in gaia-games, not here.

- [How to map a ROM](packages/core/docs/rom-mapping/README.md)
- [Game folders](packages/core/docs/rom-mapping/17-game-folders.md)
- [Writing patches](packages/core/docs/patch-development.md)
- [Instructions and prompts for AI agents](packages/core/docs/rom-mapping/18-agent-prompts.md): `CLAUDE.md` text, mapping and audit prompts to copy

Questions, ideas or bug reports? Join the [GaiaLabs Discord](https://discord.com/invite/TbeN7YA2F7).

## Work on the kit

Needs Node 24 or later.

```powershell
npm install
npm run build
npm test
```

`packages/analysis` uses the `packages/core` next to it, as built: build after each change to core. To try the kit on games, clone [gaia-games](https://github.com/GaiaLabsDev/gaia-games) next to this repository and link the packages there:

```powershell
npm install --no-save --no-package-lock ../gaia-kit/packages/core ../gaia-kit/packages/analysis
```

In gaia-games, `npm run compare <game> <region>` then shows what a change to core does to the asm.

## Release

For maintainers. Each package has its own version.

1. Commit your work on `dev`. If you like, describe it under `## Unreleased` in the `CHANGELOG.md` of the package; otherwise the commits are listed.
2. `npm run release core patch` (or `analysis`; or `minor`, `major`, a version, or nothing to keep the version). It sets the version, builds, and runs the tests. For core it also runs the byte-exact test of every region in `../gaia-games` (`GAIA_GAMES` names another place), which needs your ROMs. Then it writes `releases/<package>.json` and commits. If something fails, nothing changes.
3. Push `dev` and open a pull request to `main`. The "Release check" lists what will be published.
4. Merge. GitHub builds the package and puts it into npm's staging area. A maintainer approves it on npmjs.com. The Git tag follows within a day.

The report holds Git's ID of the package folder, so any later change to the package makes it invalid: run step 2 again, without `patch`. GitHub cannot run the byte-exact tests, because it has no ROMs.

**Once per package:** `npm trust github @gaialabs/core --file publish.yml --repo GaiaLabsDev/gaia-kit --allow-stage-publish`, and the same for `@gaialabs/analysis`. npm drops the connection if nothing is published within two days, so do it right before a release.

## Support

GaiaLabs is free. If you would like to help it along: [GitHub Sponsors](https://github.com/sponsors/GaiaLabsDev), [Patreon](https://www.patreon.com/GaiaLabs) or [Ko-fi](https://ko-fi.com/gaialabs).

## License

GNU General Public License, version 3 or (at your option) any later version; see [LICENSE](LICENSE). Game data, and disassembly derived from the ROMs, belong to their rights holders and are not covered.
