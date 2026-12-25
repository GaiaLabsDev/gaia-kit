# Working in gaia-kit

Rules for AI agents. Read [README.md](README.md) for the layout and commands.

- **Only User commits.** No `commit`, `push`, `tag`, `merge`, `rebase`, `reset` or `revert`, and no `npm run release`: it commits. Suggest a commit message instead.
- **Do not change `packages/core` without User's explicit yes**, and look for an existing feature first. See [13](packages/core/docs/rom-mapping/13-core-changes-and-regression.md).
- **Mapping agents may be running your build.** gaia-games links to `packages/*/dist`, so `npm run build` changes the tools for every agent there at once. Ask User before you build while others are mapping, and describe a changed command in its guide in the same change: they compare this repository with their last state [before each iteration](packages/core/docs/rom-mapping/04-workflow-and-gates.md#before-each-iteration-check-the-tools).
- **Watch the tools while they run.** An error or a result that differs from the documented behavior is a finding: report it to User and resolve it before you continue.
- **Before you say you are done:** `npm run type-check`, `npm run build`, `npm test`. After a change to core, also `npm test` in gaia-games, with core linked there.
- **No game content:** no ROMs, extracted files, or copies of guides and web pages. Link to them.
- **Mapping data changes only through the gaia-analysis commands** (`names`, `merge`, `blocks`, `census`, and `json` for `stringTypes.json`, `structs.json`, `fileTypes.json`, `groups.json`). Never write a script of your own that writes a game's database (`blocks.json`, `files.json`, `types.json`, `overrides.json`, `copdef.json`, `stringTypes.json`, `structs.json`, names, notes), not even in a scratch copy, and do not generate a region from another with a script. If no command does what you need, stop and request the feature from User: what it should do and the case that needs it. See rule 1 of [packages/analysis/AGENTS.md](packages/analysis/AGENTS.md).
- **Scripts for one game do not belong here.** They stay in `local/<game>/` of gaia-games.
- Keep the versions in `devDependencies` exact: there is no lockfile.
- [packages/analysis/AGENTS.md](packages/analysis/AGENTS.md) is for agents that use the tools, and is part of the npm package.
