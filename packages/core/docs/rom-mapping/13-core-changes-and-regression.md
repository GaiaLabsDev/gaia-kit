# 13 Core changes and regression

gaia-core serves every baserom. A change for one game can alter the output of all.

## Before you ask for a feature

Test your premise first. Several requests came from a wrong diagnosis, and no feature was needed:

- Look at the **raw bytes** at the place. Is it padding, or data that nothing reads?
- Look at the **same place in the other region**, and at a **similar case** in this ROM that already works. What is different?
- Could it be a **mistake in the game itself**? Then it stays as it is, with a note.
- Does an **existing setting** cover it, or a hand edit that is needed once?
- For a one-time change: how often will the feature be used after today?
- A free layout that fails or does not boot: boot it and find the reader that takes a wrong address. The fix has so far always been a reference in the map, not a packer feature ([10](10-files-graphics-audio.md#layout-on-rebuild)).

Then search this guide. These exist already and were nearly built again:

| Wish | Existing feature |
|---|---|
| Keep a block in its bank, or free it | `?BANK`, `movable` ([06](06-code.md#blocksjson)) |
| Keep everything in place | `pinnedLayout`, also for packed sound and for blocks with parts from several places |
| Keep files in a range of banks, or one file at its place, in a free layout | Not a feature: references that follow the data, or a patch of a loader that reaches only some banks ([10](10-files-graphics-audio.md#layout-on-rebuild)) |
| Original bytes of packed files | `keepPacked` ([11](11-compression.md#setting-it)) |
| Filler only in the byte-exact test | `pinnedOnly` ([10](10-files-graphics-audio.md#filetypesjson)) |
| Dictionary words only at the start of a word | `dictionaryWordStart` ([09](09-strings.md#dictionaries)) |
| A test ROM with movable blocks moved and their old ranges filled | `npm run rebuild <game> <region> -- --move-test` ([08](08-references-and-banks.md#move-test)) |
| Names for the fields of records in RAM reached through a pointer | `records.json` and `recordX` / `recordY` in overrides.json ([06](06-code.md#records-in-ram)) |
| Names for direct page variables and slot fields | `directPage`, `direct`, `index`, `indexY` ([06](06-code.md#direct-page-names)) |
| Extraction marker and removal of stale files | `extractWithSweep`, `assertExtractComplete`, `readExtractState` |
| Kanji with a prefix byte | A dictionary with `command`, and raw strings `!` ([09](09-strings.md#dictionaries)) |
| A list inside a record with its own count | `Type[@N]` ([07](07-data-structs.md#counted-members)) |
| A member of a record that exists by a flag bit of an earlier member | `Type?[@N & mask]` ([07](07-data-structs.md#members-by-flag-bits)) |
| A COP command with a list of operands | `repeat` with `count` or `until` in `copdef.json` ([06](06-code.md#cop-commands)) |
| A name for a two-byte text command | `subNames` ([09](09-strings.md#commands)) |
| A text command with a list and its count | `Type[@N]` in `types` ([09](09-strings.md#commands)) |
| A pointer into the middle of something | `rewrites.json` |
| Another bank mirror | `.bXX`, `bankMirror` |
| Data with an offset table | A block `origin` ([08](08-references-and-banks.md#tables-of-offsets)), or a struct with [module member types](08-references-and-banks.md#module-member-types) |
| A pointer in one operand | `labels.json` |
| A jump table whose `code_list_X` reads past its end | A part typed `&Code` with the table's end; the extraction warns for each untyped table ([06](06-code.md#first-code-ranges)) |
| A call target inside a `Binary` part that should not be read to the end of the part | A `types` entry `Binary` at the target; `binaryCallTargets` in config.json ([06](06-code.md#first-code-ranges)) |

Then ask whether `@gaialabs/analysis` or a script in `local/<game>/` can do it. Only what extraction or rebuild itself must do belongs in core.

## Ask

**You are mapping:** write a request in `local/<game>/plans/requests.md`, park the item and go on, see [gaia-games](https://github.com/GaiaLabsDev/gaia-games/blob/main/AGENTS.md#when-something-is-missing-or-wrong). A tool agent answers under your entry with a status tag and `Kit` lines. When the tools you run contain the fix, `npm start <game>` says so: retest with your Case, tick `[x]`, and unpark the item.

**You are working on the tools:** take a request through the triage in `AGENTS.md` of gaia-kit ("Requests") before you write code. A change to what core extracts or builds needs User's yes before you make it. Describe the problem with one example, the options, the smallest change, and the effect on the other games. A yes covers that change and nothing more. Everything else you do on your own branch, see `AGENTS.md` of gaia-kit.

## Make it

- A new behaviour is opt-in, through a property that is absent in the other games.
- Add a unit test. Run `npm run build` first, because the tests load `dist/`:

```powershell
npm run build
```
```powershell
npm test
```

- Document it here and in the page of the topic, and add an entry to `packages/analysis/CHANGES.md` that says what a mapping agent runs and sees.
- **Do not mix core and game changes.** They are in two repositories. Finish the core change on its branch, pass the regression, let User merge and build it, then use it in the game. Brain Lord and RS1 piled up uncommitted core work next to game work, and it became hard to say which change altered a SHA-1.

## Regression

Compare old and new core on **every** region of gaia-games, with core linked there ([01](01-project-setup.md#1-folders)).

1. Before the change: `npm run compare <game> <region>` must say "no difference". If a region has no accepted extract, or an old one, ask User to run `accept` first.
2. Make the change and build it.
3. `npm test` in gaia-games: the byte-exact test of all regions.
4. `npm run compare <game> <region>` for each: it shows what changed in the asm, the labels, the layout and the ROM of the normal build.

The games are independent, so run a few at a time, but never two commands on the same region.

| Result | Action |
|---|---|
| Asm and ROM equal everywhere | Pass |
| The ROM differs | List the differing bytes between the two **rebuilds** and explain every one. "Probably the checksum" is not an explanation |
| The asm differs, the ROM is equal | Read the differences. Patches may depend on the old text |
| The byte-exact test fails where it passed | The change is wrong, or not opt-in |
| A game stops working | The change is not opt-in. Fix it |

Record a table in the plan: region, old SHA-1, new SHA-1, explanation. Boot-test every ROM whose SHA-1 changed. User accepts the new extracts.

A change reaches users through the published version. User decides on version and release: `npm run release core` in gaia-kit, see its README. A game that needs the new feature then raises `minCore` in its `game.json`.

## Timings

To find out where a command spends its time, core and analysis record **spans**: wall time, CPU time and the memory peak of each step, nested. They are off unless the variable `GAIA_TIMINGS` is set, print nothing, and change no output. gaia-games sets it for `npm run gate`, `npm run commit`, `npm test` and `npm run snapshot`, and writes one file per run to `local/<game>/timings/` (never committed). `npm run timings <game>` there shows the slowest steps, CPU against wall time, and work that ran twice in one command.

| Where | Spans |
|---|---|
| core | `load game folder`; `extract` (`read ROM`, `analyze`, `generate asm` and `write files`, each a tally of all files, then `sweep stale files`); `pinned rebuild` and `rebuild` (`read sources`, `repack` with `assemble`, `compress`, `link and lay out` and `place files` (into the ROM image), then `write ROM`; the pinned one also `SHA-1 compare`) |
| analysis | `analysis <command>`: `parse arguments`, `load project`, `run <command>`; inside, `read extract` (`list files`, `read files`, `parse files`, `index labels and references`), `sanity checks`, and for `metrics` `evidence` and `twin evidence` |

To add one, wrap the step: `span('name', () => step())` returns what the step returns, also a promise, and lets an error through; `tally('name')` adds up many small passes (one per file) into one span with a `count`. Both come from `@gaialabs/core` (`utils/timing.ts`); analysis takes them through `src/lib/timing.ts`, which loads core only when `GAIA_TIMINGS` is set. A span name says what the step does, so the same name in two places means the same work: `npm run timings` counts a name that runs twice in one command and region as repeated work.

A child process adds its spans to the run of its parent: the parent passes `GAIA_TIMINGS_FILE` and the id of its current span (`timingEnv()`), and the child appends its tree to `<file>.parts` when it exits. Test a change with `GAIA_TIMINGS=1` against the same run without it: the output must be the same.

## Verification tools

The checks in `packages/analysis` (`src/blocks/blocks-verify.ts`, `src/notes/`) protect the work. They serve every game, so change them only with User's yes, and with a test. **When one fails, first assume that it is right.**

If a check is really too strict for a new operation:

1. Give the exact case and why the result is still correct.
2. Replace the check with one at least as strong for that case. Do not skip it.
3. Test that the changed tool still catches a deliberate error.
4. Document it and tell User. Do it as a step of its own, not inside the step that failed.

The example is RS1, whose verifier is now part of the package. It was changed several times so that `split-part`, `type`, `to-file` and `join-parts` pass. The text comparison is skipped for the parts concerned, and a byte-identical ROM is demanded instead. That is a real replacement as long as the layout is pinned. It does not catch a wrong type or a lost label that gives the same bytes. Comparing references by address instead of by text is a setting, `blocks.tolerantReferences`, and off by default. When you use these operations, look at the extracted text of the changed parts yourself.
