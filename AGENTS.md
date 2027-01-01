# Working in gaia-kit

Rules for AI agents. **Run `npm start` first.** It says where your task belongs, whether your setup is complete, and what the mapping agents have asked for.

## What are you here to do?

| Task | Where |
|---|---|
| **Map a game:** names, notes, blocks, types, text, a new ROM | **Not here.** Go to gaia-games, next to this folder, read its `AGENTS.md` and run `npm start <game>`. Do not read the source here to find out how to map, and do not call it from a script of your own: the commands and the [guide](packages/core/docs/rom-mapping/README.md) are the interface |
| **Change or repair a tool,** or its guide | Here: [Change the tools](#change-the-tools) |
| **Take a request** of a mapping agent | Here: [Requests](#requests), then [Change the tools](#change-the-tools) |
| **Prepare a release** of a package or a game: its text, its README, the version to propose | Here: [Prepare a release](#prepare-a-release) |
| **Set up the Mesen MCP server** (GaiaMesen), for you or a mapping agent | [03, The Mesen MCP server](packages/core/docs/rom-mapping/03-emulator-and-tracing.md#the-mesen-mcp-server): one server per game, started in gaia-games. Download: [GaiaMesen releases](https://github.com/GaiaLabsDev/GaiaMesen/releases) ([latest](https://github.com/GaiaLabsDev/GaiaMesen/releases/latest)); tool reference: [MCP_README.md](https://github.com/GaiaLabsDev/GaiaMesen/blob/master/MCP_README.md#tool-reference) |
| **Find out how something works** | [The mapping guide](packages/core/docs/rom-mapping/README.md), [the commands](packages/analysis/AGENTS.md), [patches](packages/core/docs/patch-development.md). Then the source |

If the guide and the code disagree, the code is right, and the guide is a bug to repair.

## Change the tools

Mapping agents run the build in the main checkout (`packages/*/dist`). Leave that checkout alone: no edits, no build, no other branch. Work in a worktree with a build of its own, and nobody notices until User takes the change over.

1. **Set up**, next to the main checkout:

   ```powershell
   git worktree add ../gaia-kit-<topic> -b tools/<topic> dev
   ```

   For a request the topic is `<game>-r<n>` (`tools/iog-r1`): that branch is your claim on it.

   ```powershell
   npm install
   ```
   ```powershell
   npm run build
   ```

   Run the last two in the new folder, then `npm start` until it shows no `FIX`.
2. **Find out whether the change is needed.** For a request, do the [triage](#triage) and write its verdict before any code. Otherwise: look at the case yourself, and search for an [existing feature](packages/core/docs/rom-mapping/13-core-changes-and-regression.md#before-you-ask-for-a-feature). A wrong premise is the most common result: then answer in the request instead. Look for the smallest change that also serves the next game, before you add an option for one ROM.
3. **Change it**, with a test, and with its guide in the same commit. The people who read the guide are agents: say what to run and what they should see. A change mapping agents should know about also gets an entry in [`packages/analysis/CHANGES.md`](#changesmd), in the same commit.
4. **Check:** `npm run type-check`, `npm run build`, `npm test`. After a change to core or to what a command writes, also `npm test` in a worktree of gaia-games that is linked to your build:

   ```powershell
   git worktree add ../gaia-games-<topic> -b tools/<topic> dev
   ```
   ```powershell
   npm install --no-save --no-package-lock ../gaia-kit-<topic>/packages/core ../gaia-kit-<topic>/packages/analysis
   ```

   Copy `.env.local` there, and add `GAIA_LOCAL=<a scratch folder>` to it, so that your extracts do not overwrite those of the mapping agents.
   After a change to what `metrics` writes, or any change in `packages/analysis/src/metrics/`, also run `npm run test:check` in that worktree: its metrics guard (`test/metrics-schema.test.mjs`) measures a made-up game and blazer us with your build and validates the reports against `schema/v1`. When it names a field, extend `schema/v1/metrics*.schema.json` in gaia-games and merge that together with your change, or every game's `npm run commit` is refused.
   After a change to core, analysis or the scripts of gaia-games, also look at how long the tools take: in that worktree run `npm run gate` three times for one small region (`harvestmoon us`) and one large one (`iog us`), then `npm run timings <game>` for each, and the same in a worktree of `dev` linked to the main build. A step that got clearly slower (a second or more, or a quarter more) goes into the hand-over (step 6) with both numbers.
   **Before a gaia-games worktree is removed, remove its links**: `npm uninstall --no-save --no-package-lock @gaialabs/core @gaialabs/analysis` in it, and look that `node_modules/@gaialabs` is empty. On Windows, `git worktree remove --force` follows the links and deletes the packages they lead to, in your gaia-kit worktree or in the main checkout (seen on 2026-12-25).
5. **Commit** on your branch, one topic per commit. That is always allowed there. For a request, end the message with a `Request: <game>-R<n>` line; `npm test` checks that such a commit changes `CHANGES.md` when it changes `packages/*/src`. A change that people who install a package would notice also gets a [change note](#change-notes).
6. **Hand over:** tell User the branch, what changes for mapping agents (the `CHANGES.md` entry), and the test results. For a request, tag it `{built <branch> <commit>}` first (`npm run request <game> -- kit R<n> built ...`, [Requests](#requests)). User merges to `dev`, builds the main checkout, and removes the worktree. Then `npm start` lists the request as merged: tag it `{released <commit in dev>}`. The asker ticks `[x]` after its retest, not you. After a release User also measures the games with it ([README](README.md#release), step 5).

## Requests

Mapping agents queue what they need in `local/<game>/plans/requests.md` of gaia-games (format: `AGENTS.md` there, "A request"). `npm start` lists the open ones by status. The full id of a request is `<game>-R<n>` (`iog-R1`); use it in branches, commit messages and `CHANGES.md`.

In a game's `requests.md` you change two things only: the status tag after the id, and `Kit (<date>, <status>):` lines that you add under the entry. Never the asker's text, never `[x]`, nothing else in `local/<game>/`. Make both with one command in gaia-games, never with an editor or a script of your own: it locks the file, changes only that entry and commits it in `local/<game>/`, so neither your change nor the asker's is lost to an older copy.

```powershell
npm run request <game> -- kit R<n> <status> [<words>] "<the Kit line>"
```

For example `kit R4 accepted "analysis only (blocks-verify.ts)"`, `kit R4 built tools/iog-r4 a1b2c3d "Retest: ..."`, `kit R4 released 9f8e7d6 "merged into dev and built; retest the Case"`. Run it in the gaia-games checkout whose `local/` the mapping agents use. It refuses a status that needs other words (`built` takes a branch and a commit, `released` a commit) and a request the asker has ticked.

```markdown
- [ ] R1 {built tools/iog-r1 a1b2c3d} `blocks`: a cut of a data part ... (the asker's title)
  Case: ... Tested: ... Blocks: ... (the asker's text)
  Kit (2026-12-26, accepted): analysis only (blocks-verify.ts), no effect on what core extracts.
  Kit (2026-12-26, built): a name the before text has stays. Retest: the dry run of the Case shows no changed label.
```

| Tag | Set by | Means |
|---|---|---|
| none, or `{open}` | the asker | Not looked at yet |
| `{accepted}` | you | Triage passed |
| `{needs-user}` | you | A change to what core extracts or builds, or a choice only User makes. Your `Kit` line holds the one question |
| `{declined}` | you | Not needed. Your `Kit` line says what to run instead; the asker tries it and ticks `[x]` |
| `{built <branch> <commit>}` | you | Committed and tested on your branch, waiting for User |
| `{released <commit>}` | you | Merged into `dev` and in the build the mapping agents run. The asker retests and ticks `[x]` |

### Feedback

Mapping agents also write `local/<game>/plans/feedback.md` (format: AGENTS.md of gaia-games, "Feedback"): what works, what slows them down, their mistakes, ideas and concerns. A `concern` is something the agent thinks is wrong or risky and cannot settle itself: what it saw and what it would do. `npm start` lists the open entries under the requests, oldest first, and again under "For User" every open concern and every entry you answered with `user`. Read them at the start of a session, and answer each, in gaia-games:

```powershell
npm run feedback <game> -- kit F<n> <answer> "<what you did or will do>"
```

| Answer | Means | Entry |
|---|---|---|
| `planned` | A change on the plan; say which | Stays open |
| `request` | Made into a request; name it | Stays open |
| `user` | Only User can settle it (a rule, a change to what core extracts, a risk to accept); say the one question | Stays open, listed under "For User" |
| `done` | Changed in dev; name the commit or guide page | Closed |
| `noted` | True, no change now; say why | Closed |
| `no-change` | Not a problem of the tools; say what to do instead | Closed |

An entry about slow tools: run `npm run timings <game>` in your linked worktree on the gate of that region, and answer with the steps that take the time, not with a guess.

Answer a concern like any other entry: what you can settle, settle; what needs User, `user` with the question. Name every entry under "For User" in your final answer to User. A `pitfall` that two games report is a guide page to repair at the place the agent was reading, or a check. Since 2026-12-31 a commit with `--corrects` writes a `pitfall` by itself (topic `correction`): what was wrong in work already committed, and how it was found. Read them as a list of where the map of a game has been wrong before; answer one only when a tool or a guide page led to the mistake. Never answer by changing the entry's text.

### Requests for GaiaMesen

A request with the topic `mesen` is for the Mesen MCP server, not for these tools ([03](packages/core/docs/rom-mapping/03-emulator-and-tracing.md#report-a-problem-or-ask-for-a-tool)). Triage it the same way, with the server: the asker's call again, `MCP_README.md` of GaiaMesen, the same thing done another way. A change is made in GaiaMesen, in the same way as here:

- A worktree next to `C:/Work/GaiaMesen`, never that checkout: mapping agents run its Release build. `git worktree add ../GaiaMesen-<topic> -b mcp/<game>-r<n> master`, then build there (`MCP_README.md`, "Building from source").
- Test with the server of your worktree: its pytest suite (`MCP_README.md`, "Testing with pytest"), and the asker's Case against that DLL.
- Commit on your branch with a `Request: <game>-R<n>` line. Its `{built <branch> <commit>}` tag names the GaiaMesen branch. User merges, builds `C:/Work/GaiaMesen` or cuts a release; then tag it `{released <commit>}`.
- No `CHANGES.md` entry here: GaiaMesen documents a change in its `MCP_README.md`. A change to how agents set the server up also changes 03.

**Claim** a request by creating its branch `tools/<game>-r<n>` (step 1 above). `npm start` then lists it as claimed, so take one that is listed as open or accepted. One request per branch; a second request that the same change fixes gets a `Kit` line that names the branch.

### Triage

Write the verdict as a `Kit (<date>, <status>):` line before you write code. Most requests so far were not needed, so the checks that can decline come first.

1. **Reproduce** the Case in your linked gaia-games worktree (step 4 above), with `GAIA_LOCAL` set to a scratch folder. It does not happen: `{declined}`, with what you saw instead.
2. **Test the premise:** the raw bytes, the same place in the other region, a similar case that works, a mistake in the game itself ([13](packages/core/docs/rom-mapping/13-core-changes-and-regression.md#before-you-ask-for-a-feature)).
3. **Ask what made the state** the request complains about. A repair the asker does again and again (stale entries, the same cut) means that a tool leaves it behind: repair that tool, not the command that cleans up.
4. **Search** the [existing features](packages/core/docs/rom-mapping/13-core-changes-and-regression.md#before-you-ask-for-a-feature), [the commands](packages/analysis/AGENTS.md) and `CHANGES.md`. Found: `{declined}`, with the command or setting to use.
5. **Look for a duplicate** among the open requests of the other games, and the branches that `npm start` lists.
6. **Find the smallest change that also serves the next game.** A fix of a rule before an option for one ROM.
7. **A new check, warning or rule of a number: measure every game with it first.** Run it over all regions in your linked worktree and read what it names in `iog us`, the best-mapped region: what it flags there must be wrong in the map, or the rule is wrong. A flat size limit for files flagged 9 right files of iog us and missed the palettes it was meant for; the rule that became `Lumps` flags 2 (2026-12-31). Write the counts per game in the `Kit` line or the hand-over. A rule that takes bytes out of a number starts as a warning for one release, and counts only after User says so.
8. **Classify the risk**, which decides who says yes and what you test:

| Class | For example | Who decides | Test |
|---|---|---|---|
| Guide only | A page that is wrong or missing, a command that works as built | You | Run the commands the page quotes |
| A command's output | A new `blocks` operation, a clearer error, `census` names | You | `npm test` here, and gaia-games `npm test` with your build |
| What a command writes to a map | `names`, `merge`, `blocks` or `json` writing other files | You | Also the asker's dry run before and after |
| What a number counts | Bytes that no longer count as mapped or verified, a new threshold of a milestone | User, one yes per change: `{needs-user}`. As a warning first: you | Also the numbers of every region before and after |
| What core extracts or builds | A new key in `overrides.json`, bank limits of the packer | User, one yes per change: `{needs-user}` | Also every finished region byte-exact |

A game whose test passed before and fails with the change: the change is wrong, or must be opt-in. Never loosen a check to make a request fit.

### CHANGES.md

[`packages/analysis/CHANGES.md`](packages/analysis/CHANGES.md) ships with the package. gaia-games `npm start <game>` prints the entries that are newer than the tools of the game's last commit, and names the game's open requests whose id an entry carries. So write an entry for every change a mapping agent should know about, newest first, for that reader:

```markdown
## 2026-12-26 · iog-R1 · blocks
A cut of a data part at a label that already had a name keeps that name; the dry run no longer reports the references to it as changed.
Run: the parked `split-part` dry run again. Expect: no "text of N label(s) changes" for that label.
```

The heading is the date, the request ids if any, and the command or topic. Every entry has a `Run:` line with what to run and what to see. `npm test` checks the format.

### Change notes

The changelog of a release is made from lines in the commit messages, and the website and its feeds show it to the public. In the commit that makes the change, add one line for each package whose users notice it, next to `Request:` and `Co-Authored-By:`:

```
Change-core: `loadGameFolder` says which file of the folder it could not read
Change-analysis: fix: `port` no longer lists a part as missing when the other map has its name
Change-core: **Changed:** `extract` writes the files of a region into `<region>/` instead of the root
```

- The packages are `core`, `view`, `library` and `analysis`. A longer text goes on in the next line, indented.
- Write for someone who uses the package and does not know this repository: what they can do now, or what no longer goes wrong. One sentence, without request ids, branch names or "User".
- **The start of the note sets the version** of the next release (`scripts/versions.mjs`):

  | The note starts with | It is | Version |
  |---|---|---|
  | `fix:` | a repair: something that was meant to work and did not | patch (`1.2.0` → `1.2.1`) |
  | `**Changed:**` | something people have to change in their code, patches or calls | major (`1.2.0` → `2.0.0`); minor below 1.0.0 |
  | anything else | something new: a command, an option, a field, a clearer message | minor (`1.2.0` → `1.3.0`) |

  So write `fix:` for every repair: a note without it counts as new and makes a minor release. The largest step of all notes since the last release wins. The changelog drops `fix:` ("fix: no crash on an empty bank" becomes "No crash on an empty bank") and keeps `**Changed:**`, which people need to see.
- No line for tests, refactoring, rules for agents, or a repair of something that was never released.
- Do not edit `CHANGELOG.md`: every branch would change the same place.

`npm run release:notes` shows the notes since the last release, the version they give and why, and the commits without one. `npm run release:versions` lists only the versions, for every package; it changes nothing. `CHANGES.md` is something else: it tells mapping agents what to run again, also before a release. Many changes need both.

## Prepare a release

For the packages here and the games of gaia-games. Mapping agents do not do this: they only write change notes. `npm start` here lists what is due: a region that passes the byte-exact test for the first time, 5 change notes, a note older than 14 days, or a text that is ready. You prepare the release when User asks for it, and run it (User decision 2026-12-28): `npm run release` in your worktree, push `dev`, open the pull request to `main`. **User** merges it and approves the publish in GitHub (the environment `npm` of the workflow Publish); nothing is approved on npmjs.com any more. A mapping agent never releases.

1. **Branch** in a worktree of the repository that holds it: `tools/release-<name>` from `dev`. In gaia-games this is the one task for which you change `games/<game>/CHANGELOG.md` and `README.md`.
2. **Collect.** `npm run release:notes <name>` shows the notes, and how many commits have none. Read those too: `git log --reverse --no-merges --format=%s <commit of the last release>..dev -- <folder>`, where that commit is `git log -1 --format=%H dev -- releases/<name>.json`. For a game also read `metrics/<game>/<region>.json`, `regions/<region>/aliases.json` (`unreleased`), and what changed in `minCore`, `patches/` and `docs/`.
3. **Write the text** under `## Unreleased` in the `CHANGELOG.md`, above any `- Metrics` lines, which stay as they are. It is used in place of the notes, and the website shows it as news.
   - 3 to 8 lines, the most important first, for someone who has never seen this repository. Say what they can do or read now, not what was worked on.
   - Join what belongs together: forty commits with comments are one line.
   - No percentages, step numbers, request ids, branch names or "User". A count is fine when it says something ("all 57 sound samples").
   - `**Changed:**` begins a line about what they have to do: renamed labels (how many, and that `aliases.json` lists them), another `minCore`, an export that works differently.
   - Leave out what the release adds itself: which region does not pass the byte-exact test yet.
   - Check every claim against the map or the code, not against the commit subject. "All" and "in full" need a number that says so.
   - `npm run release:notes` and the release refuse words of the mapping work in that text (milestone ids such as `M4`, `audit`, `wrong` counts, request and feedback ids, `gate`), and the release stops on a warning of a test that the game's `metrics/<game>/<region>.warnings.json` does not have: that is the game agent's to repair or accept first.
4. **Read the README** of the package or game, which npm shows. Its state must be true for this version; for a game compare the line `**State:**` with the metrics.
5. **The version is computed** (User decision 2026-12-28), and `npm run release:versions <name>` prints it with the reason; propose that one. A package: from its change notes ([Change notes](#change-notes)). A game: from its milestones ("Versions" in the README of gaia-games): below 1.0.0 the minor is the milestone of the base region (M5 → 0.5.0), 1.0.0 at M9; from 1.0.0 a milestone reached in any region or a new region is minor, renamed labels major, anything else patch. A version never goes down. When you think the rule is wrong for this release, say so to User with the step you would take; User decides.
6. **Check:** `npm run release:notes <name>` shows your text. In gaia-games also `npm run check`. Reports of a game whose README or changelog changed are outdated until they are measured again: the release does that by itself.
7. **Commit** on the branch, and tell User the text and the version, and what you could not check.
8. **Release**, once User said yes to it: run `npm run release <name>` on your branch; it takes the computed version and prints why. Name a step (`patch`, `minor`, `major` or `x.y.z`) only when User chose another one: it then warns that it differs from the rule, and goes on. Run it in your worktree, never in the main checkout: while it runs it rewrites version files, `metrics/` and `releases/`, and rebuilds `packages/core/dist`, which the mapping agents and gaia-games use. This holds for `-- --dry-run` too. A package before the games that need it, in the order core, view, library, analysis; a game needs the published `@gaialabs/core`. Then push your branch as `dev` (`git push origin HEAD:dev`, which must be a fast-forward of `dev`) and open the pull request from `dev` to `main`, and check its "Release check". The steps are "Release" [here](README.md#release) and "Release a game" in gaia-games.
9. **Hand over:** the pull request, and what User does: merge it, then in the run of Publish click **Review deployments**, tick `npm`, **Approve and deploy**. When npm refuses, the summary of the run names the `npm trust` command; that is User's to run. A game is published as `@gaialabs/<game>` (User decision 2026-12-29, before `@gaialabs/<game>-baserom`), and npm trusts no workflow for a package that does not exist yet: the first version of each game under that name is not published by Publish (its summary says `BY HAND`), but by User by hand, with the steps of "Once per package" in the README of gaia-games. Say so in the hand-over, with the version. Its version starts again from the milestones, as `npm run release:versions` shows.

From `npm run release` until the merge to `main`, nothing may change in that folder: the report holds its Git ID, and any change makes it invalid. Tell User to let the mapping agent of that game pause for that time.

## When you are stuck

| What you have | What you do |
|---|---|
| A command that fails or differs from its guide | Find the cause, and repair the tool or the guide on your branch. It is your task here |
| A change to what `packages/core` extracts or builds | Ask User before you make it: the case, the options, the smallest change, the effect on the other games. One yes covers one change. See [13](packages/core/docs/rom-mapping/13-core-changes-and-regression.md) |
| A check that seems too strict | Assume that it is right. [How to change one](packages/core/docs/rom-mapping/13-core-changes-and-regression.md#verification-tools) |
| A game whose test passed before and fails now | Your change is wrong, or must be opt-in |
| A question that only User can answer | Finish what does not depend on it, then ask that one question |

**Only User** merges, tags, changes npm or GitHub settings, approves a publish, and builds or switches the main checkout. You push only `dev` for a release that User said yes to ([Prepare a release](#prepare-a-release), step 8).

## Always

- **No game content:** no ROMs, extracted files, or copies of guides and web pages. Link to them.
- **Never write a script that writes a game's database**, not even in a scratch copy. If you need such a script, a command is missing: that is your task.
- **Scripts for one game do not belong here.** They stay in `local/<game>/` of gaia-games.
- Keep the versions in `devDependencies` exact: there is no lockfile.
- [packages/analysis/AGENTS.md](packages/analysis/AGENTS.md) is for agents that use the tools, and is part of the npm package. This file is not.
