# 14 Naming, notes, docs

The tools are the commands of `@gaialabs/analysis`. Formats and options: its `AGENTS.md`, or `npx gaia-analysis help <command>`; background in [notes-and-comments.md](../notes-and-comments.md). This page says what to use when.

| Change | Tool |
|---|---|
| Labels | `npm run names -- <spec.json>` |
| Block notes, part notes, line comments | `npm run merge -- <spec.json>` |
| Blocks: merge, move, split, rename, set | `npm run blocks -- <spec.json>` |
| Coverage and references, read-only | `npm run audit` |

The three that write have `--dry-run`. For another region add `--region=<name>`, also to `--check`. Put the specs in `local/<game>/specs/`, named by phase, and keep them: they show where a name came from, and they can be replayed. A script may write a large spec, never the map.

Copy the `address` and the old label from an `extract:lt` file. Never calculate them.

## Names

**Keep the numbered name until there is evidence.** `code_00BAD6` is honest. A wrong name misleads every later reader and spreads into notes and docs.

**Where to start:** `npm run audit -- --unnamed` lists the labels that still have a numbered name, most referenced first, with the first lines of each. A name there helps every place that refers to it. The leaves of a data table whose part has a name of its own (its steps, frames, words) count as named through the table, and as documented when the part also has a note above the floor ([04](04-workflow-and-gates.md#mapped-accuracy-named)): an index is no name, so leave them numbered and name the part. Script code inside such a part counts as named once the part also has its note. The labels with a generated name inside a code part whose own label has a name of its own count as named through that part (terranigma-F9): its branch targets and pieces, with no note asked. Name the part first; `audit --unnamed` still lists such labels, and a name helps there only for an entry that others call. `npm run metrics <game> <region> -- --unnamed` lists only what Named counts as unnamed, grouped by part, the part with the most first: name those parts first. `--kind=code` (or `trigger_list`, `asciistring`, ...) keeps one kind, so that you name a group of the same kind with one names spec.

Evidence, best first:

1. The game's own text or data: a name table, dialogue, a debug menu.
2. The code, read completely, for technical names: `WaitForVblank`.
3. Runtime: what appears when it runs.
4. A cited guide, for places and people.

Rules:

- **Say what the thing does or holds, not where it stands.** `SaveMenuStep12` says no more than `code_141095`. `SaveMenuLoadSlotAfterFade` tells the reader what to expect. If you know only the position, keep the generated name.
- The number of generated names left is not a goal. Do not name a routine nobody calls only to lower it.
- If you have explained a routine in the plan, name it in the map in the same step, and put the explanation into its note.
- A name from another region needs the same behavior, not the same position, see [04](04-workflow-and-gates.md#second-region).
- Prefer the game's spelling in its own region. Put other names in a note.
- If you know the kind but not the meaning, say only the kind: `enemy_stats_table`, `flag_12`.
- Keep the address when several things are alike: `door_script_01A3F0`. Such a name counts as a name of its own for Named and Documented; only a type name and an address (`code_01A3F0`, `dialogstring_01A3F0`, `actor_header_01A3F0`, `tilemap_01A3F0`) or a list form (`door_list_01A3F0`) counts as generated, so name a list after what it lists, without `_list` ([04](04-workflow-and-gates.md#mapped-accuracy-named)).
- Mark an inference in the part note, with the open question id.
- Renaming changes vectors, `labels` targets and patches by name. The gate shows it.

| Kind | Form | Example |
|---|---|---|
| Routine | PascalCase | `FadeThenStartMusic` |
| COP command | PascalCase, verb first | `SetTilePos` |
| Scene actor or script | scene prefix, snake_case | `sc01_fisherman` |
| Table | snake_case | `sine_table_8bit` |
| Asset | type prefix | `gfx_title`, see [10](10-files-graphics-audio.md#names) |
| RAM | camelCase | `playerPositionX` |

Name what others refer to: entry points, handlers in tables, table starts, RAM. Not every branch target.

## Notes

- **Block note:** required for every block. What it does in the game, when it runs, what it depends on.
- **Part note:** answers when it runs, what the player sees, and why it exists. For data: record layout and reader.
- **Line comment:** only what the instruction does not show: the meaning of a number, a trick, an assumption.

Read the whole routine before you write. Quote counts only when you counted.

**Write the spec of `merge` as a file** (a `.json` spec, or a `.mjs` script that writes one), never as text in double quotes on the command line: there the shell eats every `# 14 Naming, notes, docs

The tools are the commands of `@gaialabs/analysis`. Formats and options: its `AGENTS.md`, or `npx gaia-analysis help <command>`; background in [notes-and-comments.md](../notes-and-comments.md). This page says what to use when.

| Change | Tool |
|---|---|
| Labels | `npm run names -- <spec.json>` |
| Block notes, part notes, line comments | `npm run merge -- <spec.json>` |
| Blocks: merge, move, split, rename, set | `npm run blocks -- <spec.json>` |
| Coverage and references, read-only | `npm run audit` |

The three that write have `--dry-run`. For another region add `--region=<name>`, also to `--check`. Put the specs in `local/<game>/specs/`, named by phase, and keep them: they show where a name came from, and they can be replayed. A script may write a large spec, never the map.

Copy the `address` and the old label from an `extract:lt` file. Never calculate them.

## Names

**Keep the numbered name until there is evidence.** `code_00BAD6` is honest. A wrong name misleads every later reader and spreads into notes and docs.

**Where to start:** `npm run audit -- --unnamed` lists the labels that still have a numbered name, most referenced first, with the first lines of each. A name there helps every place that refers to it. The leaves of a data table whose part has a name and a note above the floor (its steps, frames, words) count as named and documented through the table ([04](04-workflow-and-gates.md#mapped-accuracy-named)): an index is no name, so leave them numbered. `--kind=code` (or `trigger_list`, `asciistring`, ...) keeps one kind, so that you name a group of the same kind with one names spec.

Evidence, best first:

1. The game's own text or data: a name table, dialogue, a debug menu.
2. The code, read completely, for technical names: `WaitForVblank`.
3. Runtime: what appears when it runs.
4. A cited guide, for places and people.

Rules:

- **Say what the thing does or holds, not where it stands.** `SaveMenuStep12` says no more than `code_141095`. `SaveMenuLoadSlotAfterFade` tells the reader what to expect. If you know only the position, keep the generated name.
- The number of generated names left is not a goal. Do not name a routine nobody calls only to lower it.
- If you have explained a routine in the plan, name it in the map in the same step, and put the explanation into its note.
- A name from another region needs the same behavior, not the same position, see [04](04-workflow-and-gates.md#second-region).
- Prefer the game's spelling in its own region. Put other names in a note.
- If you know the kind but not the meaning, say only the kind: `enemy_stats_table`, `flag_12`.
- Keep the address when several things are alike: `door_script_01A3F0`.
- Mark an inference in the part note, with the open question id.
- Renaming changes vectors, `labels` targets and patches by name. The gate shows it.

| Kind | Form | Example |
|---|---|---|
| Routine | PascalCase | `FadeThenStartMusic` |
| COP command | PascalCase, verb first | `SetTilePos` |
| Scene actor or script | scene prefix, snake_case | `sc01_fisherman` |
| Table | snake_case | `sine_table_8bit` |
| Asset | type prefix | `gfx_title`, see [10](10-files-graphics-audio.md#names) |
| RAM | camelCase | `playerPositionX` |

Name what others refer to: entry points, handlers in tables, table starts, RAM. Not every branch target.

## Notes

- **Block note:** required for every block. What it does in the game, when it runs, what it depends on.
- **Part note:** answers when it runs, what the player sees, and why it exists. For data: record layout and reader.
- **Line comment:** only what the instruction does not show: the meaning of a number, a trick, an assumption.

 name, `$0000` becomes `/usr/bin/bash000` and `$7F0018` becomes `F0018` (terranigma-F8, rs1-F7). `merge` and `review --verified` refuse text with such a path, but a lost `$66` leaves a plain `66` that nothing can tell: read the stored note once after the merge.

**Write each note and comment yourself, from the routine you read.** Never generate them with a script, not even from a template you fill in: comments made that way missed what differed between routines and stated one routine wrongly (brainlord-F14). A script may list what to read (the routines that lack comments, the places that reference a table), and may put the text you wrote into a spec; the words come from reading.

**Name the variable, not its address** (User decision 2026-12-30). Notes are shared between the regions of a game, and a region may have its RAM elsewhere: Soul Blazer jp has its direct page two bytes lower and its variables from `$03F9`, so `oam_buffer ($0486)` of a us note stands above `LDX #$0483` there. Write `oam_buffer`, `the script pointer`, not `$0486` or `dp$38`. Where a region's code differs, that region gets a line of its own. `npm run audit -- --sanity --game=<game> --region=<region>` lists, under `note-address`, each note that states an address the code below it does not use; run it in every region that shares the notes, and read each: an address of another region, or of code elsewhere, becomes a name.

**Write only what the reader cannot see.** The extract already shows who calls a routine and which step sets it, so do not repeat that. No fixed template: a line such as "Sees: nothing" helps nobody, leave it out.

**Files alike:** a hundred files of one format need one note, on their file type in fileTypes.json (`note`, [10](10-files-graphics-audio.md#filetypesjson)), not one block note each: with a documented table or loader that refers to them, they count as documented through it ([04](04-workflow-and-gates.md#documented)). Write a block note for a file that holds something of its own.

**Length:** a part note has up to about 400 characters, a block note up to about 1,200. What needs more goes into a page of `docs/code/`, and the note names that page.

**What counts as documented:** the metric Documented counts a routine, part or file only with a name of its own, a part note of 15 words or more that says more than its label, and, in a routine of more than 16 instructions, a comment on one instruction of each 8 ([04, Documented](04-workflow-and-gates.md#documented)). A note that repeats a template of other notes, or holds a TODO or `??`, does not count. Name and note internal branch targets where you can; a piece of 6 instructions or fewer that only its parent reaches may rest on the parent's documentation, when that parent is fully documented ([04, Documented](04-workflow-and-gates.md#documented) says exactly when). In the same way a record that only one explained table refers to rests on that table's note (terranigma-F6), a text on a fully documented routine that shows it (blazer-F10), and a text with a name of its own on any documented unit that refers to it (blazer-R9): write the note on the table or the routine, not a note on each record or text that repeats it. When naming and noting every internal target would be a large amount of work for little gain, do not pad and do not skip silently: write a [concern](https://github.com/GaiaLabsDev/gaia-games/blob/main/AGENTS.md#feedback) with the counts and pause that pass until User answers. `npm run metrics <game> <region>` lists the thin notes, the units that miss only a name, and the undocumented units, the most referenced first; `npm run audit` counts the notes below the floor. Comments: still only what the instruction does not show. A comment that reads the mnemonic aloud ("load A") counts for the number and tells nobody anything; write the meaning of the value, the field, the flag.

**Notes that are thin, wrong or too long:** repair them when you work on that block, not in a pass of their own. What you cannot settle now goes into `local/<game>/plans/revisit.md`: the label, what is doubtful, and what would settle it.

Note text is written into the `.asm`. Notes on blocks with `transforms` can stop a transform from matching; `merge` refuses those.

## Documents

```
docs/
├── code/          one page per subsystem; index.md; compression.md; unknown-data.md
├── ram/           RAM map
└── walkthrough/   facts of the game, scene list, open questions
```

Write a page when a subsystem is understood, while the evidence is fresh: purpose, flow, data formats, RAM, labels. Name labels, not addresses, where possible. How to divide, write and check such pages: [19](19-code-pages.md).

Every claim is confirmed, inferred, or open. Say which. Open questions have an id, the evidence so far, and what would settle them. Close them in the same place.

After a block or label rename, search `docs/` and `plans/` for the old name.
