# Working in gaia-kit

Rules for AI agents. **Run `npm start` first.** It says where your task belongs, whether your setup is complete, and what the mapping agents have asked for.

## What are you here to do?

| Task | Where |
|---|---|
| **Map a game:** names, notes, blocks, types, text, a new ROM | **Not here.** Go to gaia-games, next to this folder, read its `AGENTS.md` and run `npm start <game>`. Do not read the source here to find out how to map, and do not call it from a script of your own: the commands and the [guide](packages/core/docs/rom-mapping/README.md) are the interface |
| **Change or repair a tool,** or its guide | Here: [Change the tools](#change-the-tools) |
| **Find out how something works** | [The mapping guide](packages/core/docs/rom-mapping/README.md), [the commands](packages/analysis/AGENTS.md), [patches](packages/core/docs/patch-development.md). Then the source |

If the guide and the code disagree, the code is right, and the guide is a bug to repair.

## Change the tools

Mapping agents run the build in the main checkout (`packages/*/dist`). Leave that checkout alone: no edits, no build, no other branch. Work in a worktree with a build of its own, and nobody notices until User takes the change over.

1. **Set up**, next to the main checkout:

   ```powershell
   git worktree add ../gaia-kit-<topic> -b tools/<topic> dev
   ```
   ```powershell
   npm install
   ```
   ```powershell
   npm run build
   ```

   Run the last two in the new folder, then `npm start` until it shows no `FIX`.
2. **Find out whether the change is needed.** Read the request, look at its case yourself, and search for an [existing feature](packages/core/docs/rom-mapping/13-core-changes-and-regression.md#before-you-ask-for-a-feature). A wrong premise is the most common result: then answer in the request instead. Look for the smallest change that also serves the next game, before you add an option for one ROM.
3. **Change it**, with a test, and with its guide in the same commit. The people who read the guide are agents: say what to run and what they should see.
4. **Check:** `npm run type-check`, `npm run build`, `npm test`. After a change to core or to what a command writes, also `npm test` in a worktree of gaia-games that is linked to your build:

   ```powershell
   git worktree add ../gaia-games-<topic> -b tools/<topic> dev
   ```
   ```powershell
   npm install --no-save --no-package-lock ../gaia-kit-<topic>/packages/core ../gaia-kit-<topic>/packages/analysis
   ```

   Copy `.env.local` there, and add `GAIA_LOCAL=<a scratch folder>` to it, so that your extracts do not overwrite those of the mapping agents.
5. **Commit** on your branch, one topic per commit. That is always allowed there.
6. **Hand over:** tell User the branch, what changes for mapping agents, and the test results. User merges to `dev`, builds the main checkout, and removes the worktree. Then mark the request as done (`- [x]`) with the commit.

## When you are stuck

| What you have | What you do |
|---|---|
| A command that fails or differs from its guide | Find the cause, and repair the tool or the guide on your branch. It is your task here |
| A change to what `packages/core` extracts or builds | Ask User before you make it: the case, the options, the smallest change, the effect on the other games. One yes covers one change. See [13](packages/core/docs/rom-mapping/13-core-changes-and-regression.md) |
| A check that seems too strict | Assume that it is right. [How to change one](packages/core/docs/rom-mapping/13-core-changes-and-regression.md#verification-tools) |
| A game whose test passed before and fails now | Your change is wrong, or must be opt-in |
| A question that only User can answer | Finish what does not depend on it, then ask that one question |

**Only User** merges, pushes, tags, releases (`npm run release`), and builds or switches the main checkout.

## Always

- **No game content:** no ROMs, extracted files, or copies of guides and web pages. Link to them.
- **Never write a script that writes a game's database**, not even in a scratch copy. If you need such a script, a command is missing: that is your task.
- **Scripts for one game do not belong here.** They stay in `local/<game>/` of gaia-games.
- Keep the versions in `devDependencies` exact: there is no lockfile.
- [packages/analysis/AGENTS.md](packages/analysis/AGENTS.md) is for agents that use the tools, and is part of the npm package. This file is not.
