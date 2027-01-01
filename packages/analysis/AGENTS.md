# Mapping and auditing a ROM with gaia-analysis

This guide is for an AI agent (or a person) mapping a game in `gaia-games` or in a baserom project of its own. In gaia-games, run `npm start <game>` first and follow the `AGENTS.md` there: it says how to commit, what to do when something is missing, and when to stop. `gaia-analysis help <command>` prints one section of it.

A baserom project describes a ROM in a database folder (`us/`, `jp/`, ...). `@gaialabs/core` extracts the ROM to `.asm` text in `extracted/` and rebuilds the ROM from it. You map the game by improving the database and the notes, never by editing `extracted/`: the next extraction overwrites it.

## Rules

1. Change names, notes and blocks only with `names`, `merge` and `blocks`, and `stringTypes.json`, `structs.json`, `fileTypes.json` and `groups.json` only with `json`. Each takes a JSON spec, checks all of it first and writes nothing when one entry is wrong. Do not write a script or edit the JSON by hand for something these commands do. What may be edited by hand is listed in the `AGENTS.md` of gaia-games.
   Never write a script of your own that changes the database: not `blocks.json`, `files.json`, `types.json`, `overrides.json`, `copdef.json`, names or notes, not in a scratch copy, and not to port one region to another. A script may only read (the ROM, the extraction, an `audit --json` report) and write a spec or a report. If no command can make the change you need, or a command refuses a state you have to get out of, write a request: what it should do, which case needs it, and what you tested. In gaia-games that is `local/<game>/plans/requests.md`. Park that item and go on with work that does not depend on it.
2. Run every spec with `--dry-run` first and read the report.
3. Run `npm run extract:lt` before you write a spec. It puts a `; {39414}` tag (decimal file offset) on each line; specs use these offsets. The tools refuse a tree that is incomplete or has no tags where they need them.
4. Make one kind of change per step, then run the gate. When something changes, you then know why.
5. Do not guess. State in a note what you verified and how (code read, trace, value seen in RAM), and mark what is still open.
6. The exit code is 0 on success and 1 on any error.
7. At the start of each session, find out whether the tools changed. In gaia-games `npm start <game>` says so, and prints what is new from `CHANGES.md` (next to this file) and which of your requests the tools now answer. If they changed, read what is new and run the gate once before your next change; if it passes, go on.
8. A passing test is not a good map. `audit --sanity` says where the map contradicts itself; core guide 04, "Byte-exact is not mapped", says what good looks like and what to ask yourself every ten steps. Type a place for what its bytes are, never to satisfy a tool or because a log is silent.
9. Watch each command as it runs and read its whole output, also when it exits with 0. A warning you cannot explain, a count or a changed file you did not expect, or behavior that differs from this guide is an issue: write a request with the command, the spec, what you expected and what happened. Do not work around it. Go on with work that does not depend on it, and stop only when nothing is left or data was lost.
10. Keep a contiguous file whole. A pointer into its middle gets a `rewrites` entry to the start of the file and prints as `&file+N` (core guide 10, "A pointer into the middle of a file"). Split a file only when the bytes are another asset by their own evidence, never to give a pointer a label: each split adds files, names and constraints that the next reader must undo.

The gate after each step:

```
npm run extract:lt
npm test                        byte-exact test: must pass
npm run rebuild                 must build; compare the SHA-1 with the one from before
npm run merge -- --check
npm run names -- --check
```

There are two builds. `npm test` is the byte-exact test of gaia-core: it rebuilds the extract alone (no `baserom/` patches, no modules) with every file and block pinned at its original place, and compares it with the original ROM. It must always pass. `npm run rebuild` is the normal build: it applies `baserom/`, drops filler and places blocks where it likes, so a block may group parts from anywhere in the ROM, by what they do. Organize `blocks.json` for it and for the people who read it. Never set `pinnedLayout` in `config.json` to make the test pass: the test sets it by itself. A region may have it so that its normal build boots, until its pointer tables are mapped.

Names and notes never change either SHA-1. A regroup may change the normal build's SHA-1, never the test's result: `blocks` checks both.

## Which command

| You want to | Use |
|---|---|
| Print a routine, table or label of the extract with its notes | `show` |
| Find who refers to a label, an offset, a range or RAM, and the pointers not linked yet | `refs` |
| See what is unmapped or undocumented, or who references a block | `audit` |
| Give a label a real name | `names`; which first: `metrics --unnamed` (by part, what Named counts), `audit --unnamed` (every generated name) |
| Explain a block, a routine or a line | `merge` |
| Find notes that no longer point at anything | `merge --check` |
| Group routines into modules, cut or retype data, rename a block | `blocks` |
| Change label types, M/X overrides or COP definitions | `blocks` (`types`, `overrides`, `copdef`) |
| Write a bank number or an address in code as a label | `blocks` (`labels`, `rewrites`) |
| Find names and code that are likely wrong | `audit --suspects` |
| Turn an emulator code/data log into Code parts | `census`, then `blocks` |
| Fix a character of a string map, a struct member, a file type or a group | `json` |
| Measure how much is mapped, supported and explained, and find what is not | `metrics` |
| Record that you read a part and what you checked | `review` |
| Keep what an emulator ran as evidence for the map | `trace` |
| See what players' mapping sessions (GaiaMesen `.gmap`) add up to, and what nothing ran yet | `bundles` |
| Give an emulator or a viewer the names, RAM names and comments of a region as one file | `labels` |
| Carry the map of the base region over to another region | `port` |
| Look at graphics, a palette or a tile map, or try a view | `render` |
| Hear samples and songs, or hand them to another program | `audio` |

`--region=<name>` selects another region of the project (pass it to the `--check` commands too), `--project=<dir>` another project folder.

## Game folders

In a repository with `games/<id>/game.json` (`gaia-games`) there is no `gaia.config.ts`. Pass the game and the region to every command:

```
npm run names -- <spec.json> --game=terranigma --region=eu --dry-run
```

- The database is `games/<id>/regions/<region>/`, the notes `notes/<region>/`, the patches `patches/<region>/`.
- The extraction is `local/<id>/extracted/<region>/`. `npm run extract <id> <region>` writes it, always with tags. The ROM path is in the variable `<ID>_<REGION>_ROM`.
- `npm test <id> <region>` extracts and runs the byte-exact test; `npm run rebuild <id> <region>` is the normal build.
- `names` and `blocks` record each rename in `aliases.json` under `unreleased`, so that mods can follow it. Do not edit it by hand.
- Block and part notes are shared: a region also shows those of the region it extends, except on names made from an address (`code_0080DF`). Change a shared note in the region that holds it; a note written with another `--region` replaces it there only. Comments belong to one region, and usually only the main one needs them.
- Specs, plans and reports go to `local/<id>/`, never into the game folder.

## audit

Read-only. Run it first to choose what to work on, and again to measure progress. It reads the extract: after a `blocks`, `names` or `merge` step, run `npm run extract` first. When a file of the map or the notes changed after the extract was made, `audit` says so before and after its report (`! .../extracted/us/ is older than the map: regions/us/blocks.json changed at ..., the extract was made at ... This audit reads the old extract ... Run npm run extract <game> <region> first.`); `census` says the same, since it names its cuts after the labels of the extract.

```
audit                    summary: coverage per group, most referenced labels, group matrix, findings
audit --blocks           one row per block, with its group
audit --block=<name>     one block: its labels, notes, includes and references
audit --suspects         every place that is likely wrong although the bytes are right
audit --sanity           where the map contradicts itself or leaves out what it knows, with reasons and remedies
audit --overrides        entries of overrides.json at no instruction, and those copied from the region this one extends
audit --overrides --state [--spec=<path>]  per entry: needed, partly, redundant or dead, read by the extractor itself; --spec writes the clean-up
audit --unnamed          labels that still have a numbered name, most referenced first (--kind=code for one kind)
audit --counts           memory operands by kind, comments per instruction, note shapes that 5 or more units share
audit --sample=<seed> [--sheet=<path>]  a seeded draw of units to read, by strata; --sheet writes their text
audit --port=<base>      each named unit against its twin in the region <base>: what differs, what has no twin, which variables moved
audit --json=<path>      the full report as JSON
```

The byte-exact test cannot see a wrong name or note, or data that is typed `Code` and still comes out the same. `--suspects` lists where that is likely: code with a `BRK`, `WDM` or `STP`, and routines named like one of the main region whose instructions differ (extract both regions first). Read each. Rename what is another routine; for one that does the same in another way, write a part note in this region that says what differs, and it leaves the list.

The next three read the extract as a reader meets it, for an audit of what is written (core guide 18, "Audits"). They change nothing; `--json=<path>` writes the full report.

- `--counts` counts before anyone reads. **Memory operands**: with a real name, with a placeholder name (`temp`, `unk`, `var`, a name ending in an address such as `D_temp121C`), or bare: direct page (`$38`), absolute, `$00xx,X` (an actor field), long, each with the most used addresses. **Comments**: instructions with a comment of their own (the `; {address}` tag alone does not count). **Notes**: how many, over 400 characters, under 15 words, and the **note shapes**: a note with its names, numbers and addresses taken out; a shape that 5 or more units share came from a template or a script and says nothing particular to each (`--top=N` shapes, 40 by default). Last the files with the most bare operands and the code files with the fewest comments.
- `--sample=<seed>` draws units to read: 20 code units with a name of their own, 4 with a generated name, 4 and 5 data units the same way, 6 texts, and three whole files for a cold read. The draw is weighted by lines, and the same seed on the same extract draws the same units: write the seed into your report. `--sheet=<path>` writes the text of each drawn unit with its note (up to 100 lines each), to read in one file.
- `--port=<base>` is for a second region (extract both first). It pairs each named unit with the unit of `<base>` of the same name, or of the same name without its address suffix (`cm_npc_master_record_00741C` and `cm_npc_master_record`), compares them line by line with addresses, labels and memory names taken out, and prints: the counts (same, differs, text, more than one candidate, no twin), how many **differing code twins have no part note of this region**, each that differs with the first line where they part (`[note]` when a note is printed above it, perhaps one shared with the base that no longer fits), the units without a twin, and for twins of the same shape every memory operand as `<base address> <name> -> <address> <name>` by category: `OTHER ADDRESS, SAME NAME (right)` is a variable that moved and kept its name, `OTHER ADDRESS, name in <region>: check` one to read. `--suspects` pairs by the full name only and compares mnemonics; this report also catches a port that kept the address suffix of the base name or cut a routine elsewhere.

`--sanity` answers a question the byte-exact test cannot: does the map say what the bytes are? A ROM that is one `Binary` part passes the test. It prints a count for each check, why it matters, what to do, and the first places (`--top=N`, `--json=<path>` for all):

| Check | Level | Finds |
|---|---|---|
| `hidden-code` | wrong | A part typed `Code` with a `Binary` entry in types.json: it prints as hex |
| `hidden-type` | wrong | The same for a part of any other type (a text, a struct): its type is never read |
| `called-hex` | wrong | A label that code calls, jumps or branches to, printed as hex. A lone `#00` is left out: a `BRK` trap that a failed check branches to, which the assembler cannot write as one byte; keep it a 1-byte Binary part with a note |
| `name-type` | wrong | `binary_X` typed `Code`, `code_X` typed `Binary` |
| `runs-on` | wrong | A table or list with code behind it in the same part. Records that can hold code are left out; a table of pointers (`&Code`, `@Code`, `&actor`) is none of them, since it holds addresses, not what they point to (iog-F2) |
| `binary-in-code` | read | A `Binary` entry of types.json inside a `Code` part, where the code before it does not end with RTS, RTL, RTI, JMP, JML, BRA, BRL, STP or WAI; the rest of a run of such hex counts too. Most are code a log did not see run; a BRK trap, inline arguments or a JSR that does not return stay data, with a note |
| `rewrite-at-part` | wrong | rewrites.json entries from the first byte of a part: references to the part print as another label plus a distance (`table+2000, X`). Remove with `{ "op": "rewrites", "set": { "<offset>": null } }`; a `split-part` at such an offset warns with that operation |
| `dead-overrides` | wrong | overrides.json entries where no instruction starts: in a data part (an entry of `B` alone in a table is left out: it sets the bank of the table's pointers), in a file, outside the map, in the middle of an instruction or in code printed as hex. They do nothing now, and act again with a state nobody checked when the place is read as code. Remove with `{ "op": "overrides", "set": { "<offset>": null } }`. Counted only on an extract with address tags (`npm run extract`) |
| `stale-types` | wrong | types.json entries at an offset with no label |
| `orphan-types` | read | `Binary` entries that alone make a label in the middle of a `Binary` part |
| `islands` | read | `Binary` parts between two `Code` parts |
| `binary` | read | `Binary` parts without a part note (a block note counts when the block is that one part) |
| `unk-structs` | read | Structs named `unkN` |
| `note-address` | read | A note that states a RAM address the code below it does not use (blazer-R12): a part note and the notes of its sub-labels against the instructions of the routine, a block note against the whole file; one line per note with the addresses. An address is `$XXXX` or `$7EXXXX` that a define of the extract or `mnemonics.json` of any region of the game names, and `dp$XX` (with the `-$1C` or `/$18` after it); the code uses it when it writes the number (an immediate counts) or a define of that value. Left out: `#$XX`, `$XX:XXXX`, a number after `bit`, `flag` or `mask` or before `bytes`, registers, ROM, and the notes of data units. Notes are shared between regions: write the variable's name, not its address (core guide 14, Notes); a region whose code differs gets a line of its own. A note that names a caller's variable may stay |
| `file-types` | read | File types whose `type` is not built in (`Unknown`), or is `Binary` while their view codec or name says what the data is (`SoundDriver`, `RoomMap`, `DemoInput`), or contradicts their view (`Tileset` with `snes-planar`): with the built-in type to use. Core guide 10, "Types" |
| `asset-parts` | read | `Byte`, `Word` or `Binary` parts of blocks.json whose name says graphics, maps, palettes or sound (`MenuBgPalette`, `SpcDriverBlock`). Left out: parts typed with a struct (data a struct can express stays asm, such as `&sprite-set` and palette bundles: User, 2026-12-27, iog-F7), parts under 16 bytes, and names with a word of an index (ref, pointer, id, table, list, track, script, number, ...). Asset data becomes a file with `to-file`, of the built-in type of the data. A table that code reads (pointers, offsets, struct records, palette numbers, ids) stays in the block so that patches can override it: rename it for what it holds (`icon_palette_numbers`) and it leaves the list. A part note does not take it off the list (core guide 07, User's rules). The dry run of `names` and `blocks` warns by the same rule when a new name, type or struct puts a part on this list: `! <part> goes on the asset-parts list of audit --sanity (...)` |

`wrong` must reach 0. `read` goes down by reading: core guide 06, "Read the gaps". To remove stale entries, take the offsets from the JSON report into one `types` operation (`{ "op": "types", "set": { "1234": null } }`); a script of yours may write that spec. All of them can go at once: no label changes. `orphan-types` can not: go bank by bank with `--dry-run`, and where the byte-exact test fails, read the place instead.

The findings name the 2-byte references from other files to movable blocks (bank-base hazard R-2): the packer chooses the bank of such a block, so code that assumes the bank of its own may break. A reference whose bank the same routine also takes from that label (`LDA #$&x` with `LDA #$^x` or `#$*x`) moves with it and is not listed. A command of a string (`[TypingSoundStop]`) is never a reference, even where a routine has that name, and neither is a `!label` member of a module type for R-2.

`--overrides` lists the dead entries by place, with the offset, the entry and why (`1 byte(s) into the instruction at 02DA0C, in player_move_ramps`), and in a region that extends another the entries with the same offset and value as there: right where both ROMs have the same code at that place, a dump nobody checked elsewhere. Read those against the code of this ROM.

`--overrides --state` needs no extract: it runs the extractor in memory with core's override diagnostic, which records, at every read of each entry's instruction, whether the state arrived there with another value (or none known) before the entry applied. `needed`: some read differs for every key, or a later reference reaches the instruction with another M or X where the size matters there (the entry keeps the `is read with ..., but the reference near ... reaches it with` warning out of the extraction; removed, the gate would warn). `partly`: some keys change nothing, trim to the others. `redundant`: every key arrives with its value on every read, the entry changes nothing. `dead`: never read. `--spec=<path>` writes a `blocks` spec of one `overrides` operation that removes the redundant and dead entries and trims the partly ones, made in rounds, each checked to leave the asm of every block the same (an entry whose removal changes it stays). `--json=<path>` writes every verdict. Then run the spec with `--dry-run`: it must say the rebuild is identical, 0 labels gone or new, every label's text identical. Then, for each `needed` entry at the entry of a routine, look for the reference that should bring the state there instead (core guide 06, "When an override is right").

Prefer `--json` when you want to process the result. That file is the only thing audit ever writes.

## metrics

Read-only. Four numbers for a region, never added up, because each can be high while the others are not. It needs the ROM and a fresh extract; with the extract of the main region it also compares the two.

```
metrics                  the numbers, and the first places of each list (--top=N)
metrics --unnamed        also the labels Named counts as unnamed, grouped by the part that holds them, the most first (--top=N parts)
metrics --json=<path>    the full report: every list (the largest 100 of a longer one), the numbers per group, a picture of the ROM
metrics --test=pass      put the result of the byte-exact test into the report
metrics --traces=<dir>   other traces than metrics/<game>/traces
metrics --sanity=<file>  the JSON of audit --sanity: its counts settle M4 and M5 of the milestone (the gate passes it)
```

**The milestone** (`milestone` in the report, the line `Milestone` under the numbers): the rung of the ladder of core guide 04, "Order of work", that the region stands on, with each rung, its check and the current number (`now`). M0 Set up (the byte-exact test passes), M1 Boots, M2 Researched, M3 Traced (a trace kept, with code bytes that ran, whether or not the map types them yet), M4 Code reached (0 bytes that a trace ran outside `Code`, no vector of config.json that is still a number where the CPU takes it: the reset vector, and each vector whose target a trace entered, core guide 12 "Vectors"; `called-hex` 0), M5 Typed (Mapped, disputed and `wrong` of the port thresholds in gaia-games `metrics/settings.json`), M6 Linked (accuracy), M7 Named, M8 Documented (`milestones` of the same file, 90 % each), M9 Finished. A region that extends another climbs M0, P1 Ported (the base at M6 or later, 0 names that mean something else there, every code twin that differs from the base with a part note of this region or its name in `local/<game>/plans/` or the game's `docs/` (`agreement.unexplained`, `lists.unexplainedTwins`; null and not known when there is no plans folder, as in CI; blazer-R13), 0 disputed; a routine with other instructions that `port`'s `similar` test takes, at least half of the base routine's bytes the same from its start here, counts as the same and is counted in `agreement.similar` and listed in `lists.similarToBase`, iog-F11), P2 Differences, then M7 to M9. A rung counts only when every rung before it does. M1, M2, P2 and M9 are recorded with their evidence (`npm run milestone` in gaia-games), which stays in every later report; M1 and M2 also count when M3 passes and the byte-exact test does, because a trace of that ROM shows that it runs. Facts a report lacks (no `--sanity`) count as passed and are listed under `unknown`. It changes no other number.

| Number | Counts |
|---|---|
| **Mapped** | Bytes whose type says what they are, of all bytes of the ROM. The most specific entry decides: part, then types.json, then file. `Binary` and `Unknown` never count, nor does a table of pointers to `Binary`, which shares its part with what it points at. Filler counts when it is one value throughout, or when it passes the filler check below. Nor do a file whose file type reads as `Binary` in fileTypes.json (a codec unpacks it, nothing says what it holds), and a bare `Byte` or `Word` part or types.json entry of 64 bytes or more, unless it has a name of its own, a part note above the floor and no reference into it after its start (`+1` of a `Word` array that the same routine also reads at `+0` with the same index, `LDA table,Y` then `LDA table+1,Y`, is the high byte of that word and does not count, rs1-F13): they say no more than `Binary` (core guide 04, "What counts as mapped"). A range the extract reads with another type counts by that type, as an entry of types.json would, from its label to the next label: a routine whose label the extract prints inside a data entry of types.json (the entry ends there, as the extract ends it), and the target of a member type inside `Binary` with a generated label (`script_12BF7C`); a target with a name of its own needs its types.json entry. The report keeps them in `lists.extractTypes`, so that `metrics:check` computes the same Mapped without the extract |
| **Accuracy** | Bytes that something independent supports, of the mapped ones and of those in files that read as `Binary` and bare arrays, which count as not supported. Code: reached from a CPU vector or from code a trace saw run, along branches, calls, COP operands and pointer tables. Data, text and files: something reached refers to them, and the range fits the type. Or, byte by byte, a trace read them (`read` ranges): only the bytes it read, only where the range fits the type, and only from a trace that ran no byte the map does not have as code; the `Reads` line names each trace and what it adds, or why it is left out (rs1-R28). Such a read leads nowhere further (a whole number of records; text without unknown bytes and with an end, or with `[>]` right before the next string; a packed file that unpacks, packs and unpacks to the same; a codec that cannot read the file's bytes alone, such as one that reads a directory elsewhere, is given the ROM and the file's offset, as extraction gives it, when the file is in one piece). **By twin**, in a region that extends another: a byte that nothing here supports counts when `port` finds its part or file in the base region (the same bytes, or the same code with other addresses), the type is the same in both, and the byte is verified there. It needs the base region's ROM and extract; without them the report says "By twin: not counted" and why |
| **Lumps** | A warning, no number of the four: stored (not packed) files that are probably several things in one range. A file that reads as `Palette` and is longer than 512 bytes, unless its `bgr555` view gives `colors` (a table of palettes); and a file that references land inside after its start (`@file+$800`, or a name of names/*.json in its range), unless a verified `review` of the file is recorded (code takes slices of one sheet). A packed file is never one: its codec proves its end. They still count in Accuracy; a later version counts them as not verified. The report has `lumps` (count, bytes, palettes, inner) and `lists.lumps` (core guide 10, "Lumps") |
| **Named** | Top-level labels with a name of their own, outside files. A name is generated when it is a type name and an address: core's types (`code_`, `loc_`, `binary_`, `word_`, `tilemap_`, `sound_program_`, ...), the types and structs of the game as core writes them and in snake case (`actor_header_`), `chunk_`, the placeholders `func_`, `sub_`, `unk_` (`unk18_`), `data_`, `label_`, `lbl_`, and any list form (`<word>_list_XXXXXX`); `door_script_01A3F0` is a name of its own (N4; Documented too). A record inside a named data part counts as named through it: a label with a generated name, no code label, that starts inside a part whose type is not `Code` and whose own label has a name of its own, with no note asked (N2); it also counts as documented when the part has a note above the floor of Documented (blazer-F4). A code label with a generated name inside such a part counts as named when the part also has that note (N3; Named only). A label with a generated name (code or data) that starts inside a `Code` part whose own label has a name of its own counts as named through that part, with no note asked and also when code outside the part calls it (terranigma-F9; Named only, Documented does not change). The line says in how many parts the unnamed lie; `--unnamed` lists them by part (brainlord-F18): each part (or asm file, when no part holds them) with its offset, how many, the references to them and the three most referenced, the most first, from the same count, so the groups add up to the unnamed of Named. The report keeps the first 100 in `lists.unnamed` and the number of parts in `documented.named.parts`. **Described** and **Reviewed** are in the report too |
| **Documented** | Mapped bytes (without the header) whose narrowest unit is explained: a routine for code, a labelled part or range for data and text, a file of files.json. A unit counts only with all three: a name of its own (no generated `kind_XXXXXX`); a part note above the floor, which is 15 words or more, at least 5 words that are not words of its label, no placeholder (TODO, TBD, `??`, "purpose unknown"), and not one of more than 10 notes that begin with the same 6 words, which does not compare the notes of files (D4) (a file may have its note as its block note, and so may the one part of a block of one part); for a routine of more than 16 instructions, one commented instruction for each 8, with one caller or many; the only exception is unrolled code: a block that follows itself 4 times or more in a row, 8 instructions or more in all, each copy the one before with every number moved by the same step (same mnemonics, addressing modes and label names), counts as one copy (brainlord-F13; core guide 04, "Unrolled code"). Block notes and notes on sub-labels count nothing. A leaf of an explained data table (see Named) counts through the table (blazer-F4). Name and note internal branch targets where you can; a piece of 6 instructions or fewer that only its parent reaches may rest on the parent's documentation, when that parent is fully documented: a code piece of 6 instructions or fewer that fails the test counts when it lies in the span of a code unit that passes it (that unit, then the pieces and generated-name data right after it in the same part) and every reference to it comes from that span (blazer-F5; core guide 04, Documented). A stub, a code unit of one `JML`, `JMP` or `BRL` or of one `JSR`/`JSL` and then `RTL`/`RTS` (its instructions decide, not its name), with no part note counts with the code pieces when the routine it leads to, through up to 4 stubs in a row, passes the test on its own or counts as a piece (rs1-F6): document the routine, not each long entry to it. A data unit that fails the test counts when every reference to it comes from data in one part that is no `Code` part and is explained like a table above (terranigma-F6: the records of a pointer table; struct types have no notes, so only this table form applies). A text, a data unit whose label line opens a string, counts once a routine that passes the test on its own refers to it; its own words never count (blazer-F10). A text with a name of its own (no generated `kind_XXXXXX`) and no part note also counts once any documented unit refers to it, a piece documented through its parent or a table documented on its own included (blazer-R9); a generated name never counts this way. A data unit with a generated name (`frame_def_X`, `map_entry_X`, `event_list_X`) and no part note, no text, counts when every reference to it, one or more, comes from data units documented by these rules (an animation, a room table, a record of one table): once, after the other rules, never from code (brainlord-F15/F16; `documented.through.parents`). A file of files.json with no note of its own (or one above the floor) counts when its file type has a `note` in fileTypes.json above the floor of a part note (the "same 6 words" rule does not compare them), the type does not read as `Binary`, and a unit documented by these rules refers to the file, or to a file before it in the same `chain` of files.json (D2, iog-F14; `documented.through.fileTypes`). In a region that extends another, a routine counts when the base has a routine of the same name that passes the test on its own and this one has the same length and the same instructions, addresses set aside (operands that are addresses or labels, direct page too, may differ; opcodes, modes and immediate constants not), compared routine by routine (D3; `documented.through.base`; needs the base's ROM and extract, as "by twin"). Otherwise no chains: a unit that counts through a parent is never the parent of another. A leaf, record or text with a part note of its own that fails the test never counts through a table or routine: repair that note, or remove it when the table's note says all.  Named does not change with these two. The line under Documented, and `documented.through` in the report, count the units of each rule. The line `by part:`, and `documented.parts` in the report, show the same bytes as code, data (without files) and the files of files.json, each documented of all (D1); the total stays the share of all of them. When that would still be a large amount of work for little gain, write a `concern` (`npm run feedback`) with the counts and pause that pass until User answers. It says that the explaining was done, never that it is right |

Work from its lists; each one names the places:

- **Raw blocks, the largest first:** each `Binary` entry, file that reads as `Binary` and bare `Byte` or `Word` array of 64 bytes or more, with its type and size. Type each for what it is: code, text, the struct its reader uses, a file type that says what the file holds. The gate refuses a step that adds one without a `- Metrics <region>:` line; a finished region has none.
- **Raw blocks that references land inside:** a label, or `label+N`, after the start of a raw block (not an opaque file), with the count of references and of distinct offsets. Something reads the block as records there, so it is no array of numbers. **Fields** (`+N` on its own label, such as `word_table+2` or `LDA table+3,X`) are members a reader uses: the record is longer than the last, and the code that steps through the table says by how much. **Inner labels every N bytes**: labels after the start, most of them N apart, likely records of N bytes. Cut the block there, or type the struct its reader uses. Start with these, the most referenced first.
- **Disputed:** the bytes speak against the type. A trace ran bytes typed as data, code holds a `WDM` or `STP`, or a `BRK` in a game whose BRK vector leads nowhere, or a file does not unpack. Settle these first.
- **Does not fit:** reached, but the end or the type is wrong. Most are one record too long or too short.
- **Undocumented, the most referenced first, then the largest:** each unit with its references from other units (calls, reads, table entries) and what it misses: a name, a note, a note above the floor, comments. **Thin notes** are those that miss only the floor of their note: the cheapest to raise. **Only the name is missing** lists those with a note above the floor and their comments but a generated name: a rename pass with `names` documents them. `audit` counts the notes below the floor too.
- **Unverified, the largest first** (rs1-R31): every routine, data unit (label to label) and file with mapped bytes that nothing verifies, with those bytes and why. Its bytes add up to the gap between Mapped and the verified bytes, so this is the list to close the accuracy with. The reasons:
  - `nothing refers to it`: no reference at all, code included (code reached by running on from the unit before it counts as referred to);
  - `only unverified units refer to it: <first> and N more`: every unit that refers to it is unverified itself. Then `; <first>: <its reason>`, or `; the chain begins at <unit>: <its reason>` when the first referrer waits for another: settle that start, and what waits behind it follows;
  - `<unit> is reached and refers to it, but by <how>`: a reference that leads nowhere: a bank byte alone, a jump or branch into data, an operand that names code without a jump or push, a line of data inside a routine, or a list or text without its end running on into it (counted as a reference since rs1-R25, never followed);
  - `<unit> refers to it, but is verified only by a trace's reads` (or `a review`, `its twin`, `its bytes`): what such a unit points at is not followed. Find what reaches that unit: a pointer table, a script number;
  - `the range does not fit its type`: as under "does not fit";
  - `reached, but N of its bytes are not, the first at <offset>`: code after a jump or return that no branch reaches, or data among the instructions.

  `--json` has `lists.unverified` (the largest 100, each with `kind`: `unreferenced`, `unverified`, `not-followed`, `unfit`, `partly`, and `by`, `root` where they apply) and `unverified` with the count and bytes of all.
- **Nothing refers to it:** typed data without a reference. Mostly the map lacks a link, not the data a use: a pointer that is still a number (`labels`, `rewrites`, a pointer type in a struct), or a `chain`. A label counts as referred to when the label before it in the same part runs on into it: a list closed with `]!` on a line of its own (no delimiter), or text that ends in `[>]` and a string right after it. A list closed with `]`, one whose last line before `]!` is a number such as `#FF` (the delimiter spelled as a value), and a reference from inside the label's own range (a loop back to its head) do not count. Whole areas behind one missing link stay unverified, so the largest places come first. Every place is listed, however small; a report keeps the largest 100, and "... N more" says when the count holds more. A table right after a call, which the routine reads through its return address, is in this list until the routine is in [`inlineTables.json`](#routines-that-take-an-inline-table).

- **Filler with more than one value, counted as Binary:** each with the reason it does not count yet. It counts as mapped (and is listed as "counted as mapped") only when all of these hold, which `metrics` checks against the trace files, not the words:
  1. its part note, or for a file or a block of one part its block note, contains `Checked filler:` followed by the file names of one or more traces in `metrics/<game>/traces` (or `--traces=<dir>`): `Checked filler: eu-warp-play.json, eu-boot-newgame.json show no run and no read of it; no pointer into it in the code.`;
  2. each named trace is of this region and ROM and has `read` ranges (made by `trace` since 2026-12-27);
  3. no trace of this region and ROM, named or not, ran or read any of its own bytes (a file or entry inside it has bytes of its own).

  A search of the code alone counts nothing; write it into the note as well. Name traces that play what uses that bank, not only a boot: the note is read in reviews. Write the note with `merge`. Reasons: `no note with "Checked filler: <trace>.json ..."`, `names no trace file`, `<trace>: no such trace`, `<trace> was made with another ROM`, `<trace> has no read ranges: make it again from its log with npm run trace`, `<trace> ran code in it at <offset>`, `<trace> read it at <offset>`. Read means read: a filler a trace reads is no filler, so type it or leave it Binary with a note.

### Routines that take an inline table

Some routines read their return address from the stack and use the bytes after the `JSR` or `JSL` that called them, mostly a list of `&Code` to jump through by an index, and never return there (Robotrek `JumpByMenuChoice`, `code_0BD839`). Nothing in the asm refers to such a table, and the call seems to go on into it. List the routine in `notes/<region>/inlineTables.json`, by hand, with how it reads the table:

```json
{
  "JumpByMenuChoice": "reads its return address from the stack, adds the choice * 2 and jumps through the &Code list after the JSR"
}
```

The key is the routine's label as the extract has it (a name, or the generated `code_XXXXXX`); `names` and `blocks` take an entry along when they rename it. Only `metrics` and `census` read the file; core ignores it, so the extract and the build do not change. For each `JSR` (absolute) or `JSL` to a listed routine:

- **metrics:** the typed data unit that starts at the byte right after the call counts as referred to by the call, and as reached when the call is: it leaves "nothing refers to it", and the code its pointers lead to is reached. The call does not go on into the next byte. Only a unit that starts exactly there counts: type the table first (a part or a types.json entry at that byte, `&Code` for a jump table). A listed label that is no routine in the extract gives a warning, and calls to it go on as before.
- **census:** following code stops after the call, the byte after it gets no M/X entry, and the "not reached" pass of `--resolve` counts the code that such a typed table points at as reached from the call.

Each region has its own list, as with `reviews.json`: a region that extends another does not take it over.

Low accuracy is not a wrong map. It says that nothing shows yet that the map is right. Do not raise a number by typing `Binary` as `Byte`: Mapped goes up and accuracy down, and the change is in the history.

## review

Records in `notes/<region>/reviews.json` that somebody read a part of blocks.json or a file of files.json. Only this command writes that file.

```
review <name>... --by=<handle or role> [--checked=type,name,note]     default: all three
review <name>... --by=... --verified='<what shows that the type is right>'
review <name>... --remove
review --list                                                         every record, and which are void
```

A record counts until the start, end or type of the part changes, or an entry of `types.json` inside it. A file in its range is not covered: review it by its own name. `names` and `blocks` take a record along when they rename its part or file. `--verified` makes the bytes count as verified although nothing leads to them (write it in single quotes: in double quotes PowerShell and bash replace `$CF` and the like with nothing; the command prints the reason as stored, read it), so it needs a reason that another reader can check. It never overrules a dispute. Add `--person` only when a person did the reading: the two are counted apart. `--by` takes a handle or a role, never a person's name. Review what you read, not what you typed: a record for every part you touched is worth nothing.

## trace

```
trace <file.cdl> --what="<what was played>" [--name=<name>]     writes metrics/<game>/traces/<region>-<name>.json
trace <file.gmap> [--what=...] [--name=<name>]                   the same from a GaiaMesen mapping bundle
```

Keeps the ranges that ran (`executed`), those read as data (`read`, since 2026-12-27) and the offsets where a call or an interrupt entered code (`entered`, since 2026-12-28) in a Mesen2 code/data log, not the log. `metrics` counts them as evidence: code that ran is verified, with everything it leads to, data that ran is disputed, and data that was read counts for the bytes read (see Accuracy). Each range is `[first, end]` of file offsets, `end` exclusive. Use a log of the original ROM only: a normal rebuild has its code elsewhere. A log of another ROM is refused by its CRC; one that has no CRC (0) needs `--unchecked`, when you know what it ran.

A GaiaMesen playthrough mapping bundle (`.gmap`, from a player's session or the server's `mapping_session`) is taken where a log is: its session log, less what its segments with a taint (`cheats`, `memoryWrite`, `debugger`, `suspect`, and from GaiaMesen 0.10.1 `script` and `cpuState`) were the first to run or read, so that code a cheat or a poke led to is no evidence. A bundle of another ROM is refused by its SHA-1. Without `--what` the trace says which session it was and how long. `census` takes a bundle the same way, and keeps a label at each ROM pointer table that the session's indirect jumps read through (`keepLabels`).

## bundles

```
bundles <file.gmap or folder>... [--help-wanted] [--include-tainted] [--top=N] [--json=<path>]     read-only
```

What GaiaMesen playthrough mapping bundles of the region add up to: per bundle its session, minutes, segments and the taints left out; together the bytes of code they ran, the moments they saw (segment labels such as `scene=12`, the longest first) and the jump tables their indirect jumps read through. A folder gives its `.gmap` files (players' bundles land in `local/<game>/sessions/`). Bundles of another ROM are left out with a warning. `--help-wanted` lists the Code parts of the map that no trace of the region and no bundle ran, the largest first: what a player could help reach next. `--include-tainted` counts tainted segments too. Make the bundles evidence with `trace <file.gmap>`; `bundles` only reports. Bundles of a game without a mapping pack are cut every few minutes instead of by scene, and name the work RAM bytes that changed rarely and mostly around loads (new code, large DMA): `bundles` sums these `variableCandidates` over the bundles, with their names from mnemonics.json, as the segment variables a new pack (`games/<game>/regions/<region>/mapping.json`) can start from.

## show

```
show <target>... [--bare] [--lines=N] [--refs] [--json]     read-only
```

In gaia-games: `npm run show <game> <region> <target>...` (`-- --fresh` extracts the region first). Prints the part of the extract that holds each target: its file, its offset and CPU address, the part of blocks.json it lies in, the block note (for the first unit of a file), the part note, and its lines as the extract has them. A target is a label (`FadeIn`, or `block.FadeIn`), a file offset (`0x01A2B3`, or six hex digits), or a CPU address (`03:8426`). An offset or address inside a unit marks its line with `>`. `--bare` drops the comments, `--lines=N` keeps N lines around the place, `--refs` adds who refers to the unit and what it refers to (the first five of each). A place that the extract does not show says why: the part it lies in and its type (`Binary`: nobody has looked at it yet), or that it lies in no part. It reads the kept extract, as GaiaMesen's `get_gaia_asm` does, and warns when the extract is older than the map; it exits with 1 when a target names nothing.

## refs

```
refs <target>... [--raw] [--top=N] [--json]     read-only
```

In gaia-games: `npm run refs <game> <region> <target>...`. Who refers to a target, with the line of each reference:

- **A label, an offset or a range** (`01A000-01A100`, file offsets, end exclusive): every linked reference of the extract to a label there, with its form (`short`, `long`, `bank`, `rel`, `module`) and the unit it comes from; references from inside the range are left out. These are facts of the map.
- **RAM** (`!name`, `$0312`, `7E:0312`, or a name of mnemonics.json): every instruction that uses it, by name or by number, and whether it reads, writes or both (`INC`, `TSB` and the like). `$name+1` counts for the next byte, not for the name.
- **`--raw`** adds places that may point at the target but are not linked yet: 24-bit values in the ROM outside Code, graphics and sound parts, and `LDA #word` with `LDA #bank` up to six lines later in code. A value counts only when it lands on a place: the target, a label, or a line of the extract (any byte of a range the extract shows no line of). They are candidates: a value can match by chance. Read each place, then link it with `blocks` (`labels`, `rewrites`, a pointer type). This is the step "nothing refers to" of `metrics`: one missing link can support everything behind it ([guide 04](../core/docs/rom-mapping/04-workflow-and-gates.md)).

## labels

```
labels [--notes] [--out=<path>]     writes only that file; else local/<game>/reports/labels/<region>.json
```

The names of a region in one JSON file, for a program that shows the game and does not read the database (an emulator, a debugger, a viewer). `names`: file offset to name, from `names/*.json` and the parts of blocks.json. `ram`: CPU address to name, from mnemonics.json. `comments`: file offset to the comment of that line. `--notes` adds `notes`: name to part note. Keys are decimal, as in the database; `sha1` is the ROM of game.json that the offsets are for; a region that extends another has what it takes over in it. It holds nothing of a ROM. It prints one line: `labels of iog us: 4541 names, 482 RAM and register names, 9032 comments -> ...json`. Do not write a reader of the database files for such a program: read this file.

## port

```
port --region=<region> [--from=<base>] [--out=<blocks spec>] [--names=<names spec>] [--diff=<file>] [--top=N]
```

Compares the base region (`--from`, by default the region that `--region` extends in game.json) with another region of the game, and writes nothing to a map. Each part and file of the base is found in the other ROM by its bytes (unique, or where its neighbours moved), and a Code part by its shape: the same opcodes and constants where its neighbours moved, give or take 512 bytes, with only the address operands changed (what the base's extract prints as a label, and every absolute or long operand). A part or file still not found whose name the other map has (a part, a file, a label of `names/`, or a block of that name) counts as found when its bytes are the same there, and is `differs` when they are not, with the names, types and overrides inside it (iog-F1). Then each part, file, types.json and overrides.json entry and name of the base gets a class against the other map: `exact`, `conflict`, `differs`, `similar`, `missing` or `same` ([guide 04](../core/docs/rom-mapping/04-workflow-and-gates.md#second-region)).

`--out` writes a `blocks` spec of the class `exact`: `split-part` of a part that is not Code where the other extract prints labels at both ends (a label there, generated or a name of `names/` the extract prints), and `type` of the piece when the base types it otherwise (a routine out of an actor-def; a table of pointers or numbers only for a unit of its own type), `type` of a raw part with the same range, `types` and `overrides` entries the other region does not have. `--names` writes a `names` spec: a name of the base where the other region has a generated label, and the name of a part with a name of its own. A name that ends in the base offset takes the other offset (`hdma_indirect_008C49` at $008C31 becomes `hdma_indirect_008C31`). Run both with `--dry-run` first; the dry run of `blocks` is the proof. Needs both ROMs and a tagged extract of the other region.

`--diff` writes JSON for the site: `moved` (`[base start, other start, length]`, runs that moved by the same distance), `changed` and `onlyFrom` (`[start, end]` in the base). Offsets only, no bytes.

## render

Writes PNG files and nothing else. A picture of each file with its view (of the file, else of its file type, [core guide 10](../core/docs/rom-mapping/10-files-graphics-audio.md#views)), unpacked as extraction reads it; or of ROM bytes that no file holds yet.

```
render <file>...                    each file, with its view
render --range=<start>-<end>        ROM file offsets in hex (074000-074800); snes-planar, 4bpp unless given
--codec=<codec> --bpp=N --width=N   another view, or one for a file that has none: try a setting before you write it
--palette=<file> [--row=N]          colors of a file whose view is bgr555, from palette row N (0); else the palette and row
                                    that the view of the file names (snes-planar "palette", "row"); else greys
--scale=N                           each pixel as N x N (2)
--out=<folder or file.png>          else local/<game>/reports/render/<region>/
```

It prints one line per picture: `ending_bg3_tiles: snes-planar, 512 tiles, 2bpp -> ...png`. Open the PNG with your file reader. "bytes left over" means the size is not a whole number of tiles: the end or the codec is wrong. A palette shows 16 colors per row, a tile map a colored square per tile number, a sample the outline of its sound with a line where it repeats from. A format of the game's own codec (metatiles, a room map) is refused: draw it with `Board` of `@gaialabs/view` in a script of `local/<game>/scripts/`, and `encodePng` from the same package writes the PNG.

## audio

Writes sound files and nothing else, from the files whose file type has the `type` `Sound` or `Music`.

```
audio                               everything
audio <file>...                     only these samples and songs
--out=<folder>                      else local/<game>/reports/audio/<region>/
```

| Written | From | For |
|---|---|---|
| `samples/<file>.wav` | Each `Sound` file that is one BRR sample, with or without a size word in front | Every game. A file with the view `snes-brr` as its view says, else each one that looks like a sample. Not resampled, with a loop mark where the loop start is known (`loop` of the view, or Illusion of Gaia). Such a file can be longer than the sample: it has the first passes of the loop written out, because they sound different on the console |
| `midi/<file>.mid` | Each `Music` file with notes: the intro and one pass of the loop, with the markers `loopStart` and `loopEnd` | Illusion of Gaia |
| `iog-instruments.sf2` | All 60 samples, with their pitch, loop and envelope | Illusion of Gaia. The MIDI files need it: other instruments sound wrong |

It prints a line for each kind, and names what it left out. "not single BRR samples" are sound effects or sets of samples; when you know that a file is one sample, its start or end is wrong. The other way round, a short effect can look like a sample by chance (three of brainlord do). Vibrato and pitch slides are pitch bends in the MIDI file.

The files are made from the ROM: keep them in `local/`, never commit them. The folder gets a `.gitignore` that leaves out everything in it.

## names

```
names <spec.json> [--dry-run] [--local-only]
names --check
```

```json
[
  { "address": 49863, "old": "loc_00C2C7", "new": "BossRewardFindScene" },
  { "address": 244008, "old": null, "new": "SomeNewLabel" }
]
```

- `address`: decimal file offset, the `; {n}` tag of the first instruction.
- `old`: the label that the extracted text prints there now; `null` for a new name. Any start label of a part counts, a part of one value too (`addr_01C16C &addr_01C16C`); `merge` takes the same labels as keys of `partNotes`.
- `new`: an identifier that nothing else uses. One exception: the start label of the only part of a block may take the block's name (the part key follows, and the block keeps its name), as a one-part block in the short form has it.
- A file of `files.json` is named by its key there: `old` is that name, `address` its `start` (`{ "address": 4063232, "old": "filler_3E0000", "new": "unused_space_3E0000" }`), also for a file that the extract prints only with an offset (`@packed_33DEB2+100`). The rename rewrites the key, its block note, the values of labels.json and every mention, and adds no names entry; the dry run shows it as `rename files.json <start>  <old> -> <new>`. `blocks` does the same with `{ "op": "file", "name": "<old>", "rename": "<new>" }` and also verifies the rebuild; either is fine.
- `row` and `note` are free text and ignored.
- `names` refuses an entry whose `old` sits at another address, and says which: the tag of its first instruction, its part in blocks.json, its file in files.json, its names entry, or the offset its auto name ends in (`string_04F583` is at 0x04F583 = 324995). It also refuses `"old": null` at an address where the extraction prints a label: give that label as `old`.
- A new name that puts a data part of blocks.json on the `asset-parts` list of `audit --sanity` (a word such as colors, song, sprite in the name of a `Byte`, `Word` or `Binary` part) gets a warning in the dry run: `! opening_fade_colors goes on the asset-parts list of audit --sanity (40 bytes, Palette data by its name, Byte). ...`. Name a table that code reads for what it holds instead (`fade_color_steps` still says color: `fade_step_values`).
- A refused spec writes nothing, and its summary line says so first: `Names: REFUSED, nothing written (N error(s), listed at the end). ...`; the add and rename lines under it are the plan, not what was done. Check the exit code or that line before the next step, not the counts alone.
- `"new": null` drops the names entry at `address` (`old` is its name). While the name is used (notes, database, docs) that is refused, except when another entry of the same spec gives the name to its right address: `[{ "address": 968998, "old": "X", "new": null }, { "address": 969000, "old": "event_script_0EC928", "new": "X" }]` moves a name that was put at a wrong address.

RAM names (`<db>/mnemonics.json`) take `ram` instead of `address`: `{ "ram": "$1207", "old": null, "new": "random_min" }`. `ram` is the address as the code reads it (`$1207`, `$7F9E00`, or decimal); `old` is the name the file has there now, or `null`. In parts with direct page names the extraction prints the name as `D_name` or `F_name`/`FL_name`; a rename rewrites those forms too. A RAM name can be a hex offset of another RAM name, as core reads it (`"new": "storyFlags+2"` needs `storyFlags` two bytes lower); renaming the base carries its offset names along. `names --check` also checks mnemonics.json, including the bases of offset names. A name made only of hex digit pairs (`BEEF`) is refused: a Binary line or an operand would read it as bytes.

The rename also reaches note keys, note text, the database, `baserom/` and `docs/`, and the folders in `relatedDirs` unless you pass `--local-only`. `docs/` describes the region that the others extend. So when you rename a label of another region that the main region has too (a JP routine that is not the US one of the same name), `docs/` stays as it is, and the mentions are listed as `kept`: change by hand those that mean your region. Applying a spec twice is safe. Sentences that called the old name wrong now read oddly: correct them with `merge`.

## merge

```
merge <spec.json> [--dry-run] [--add-only]
merge --check [--bank NN]
merge --prune <orphans.json> [--dry-run]
```

```json
{
  "system/engine/smooth_follow.asm": {
    "blockNote": ["First line.", "Second line."],
    "partNotes": { "SmoothFollowMain": "What the routine does, its inputs and outputs." },
    "comments": {
      "59011": "inline comment",
      "59015": { "text": "comment", "expect": "LDA $0A" },
      "59018": { "text": "new text", "expectOld": "part of the stored comment" },
      "59020": null
    }
  }
}
```

- Labels are those of the extract. After `names`, run `npm run extract <game> <region>` before a merge whose notes use the new names: until then it refuses each of them with `label 'new_name' not found: names/ gives it to 03BD08, but the extract is older than the names`. `names` says so after it writes.
- File keys are relative to `extracted/`. Comment keys are `; {n}` offsets. A file that is not `.asm` (graphics, palettes, data: `system/graphics/bank0c_tiles_c000.bin`) takes a `blockNote` only, stored under its name without extension.
- A text is a string or an array of lines (strings only). `null` removes the entry.
- `expect` is text that the instruction line must contain. Use it on every comment: it catches an offset that is off by one line.
- To change part of a long note: `{ "edit": [ { "find": "old text", "with": "new text" } ] }`. `find` must occur exactly once. Add `"until": "..."` to replace everything from `find` up to that text.
- To add to a note and keep what it says: `{ "add": "One more sentence." }` puts the text behind it, after a space; `{ "add": ["", "A new paragraph."] }` on lines of its own. Without a note, the text becomes the note. Text the note already holds is refused, so a spec run twice adds nothing. `edit` and `add` go together: the edits first.
- `--add-only` makes a spec that can only add: a stored block note, part note or comment may stay as it is or grow at its end (`add`); a spec entry that would replace or remove one is refused, with the entry and the stored text, and nothing is written. Use it for every spec that is meant to add notes or comments, above all in a chain of commands: a dry run that shows `~1` is easy to miss.

`--check` compares the stored notes with the extraction. It reports orphans (a note whose label or line is gone), duplicates and notes in the wrong bank file. `--prune` removes only keys that `--check` reports:

```json
{ "comments": ["47052"], "partNotes": ["loc_03B928"], "blockNotes": ["bank13:CreditPositionLookup"] }
```

If an orphan still holds a fact, move it with a `merge` spec before you prune it.

A part note in the wrong bank file (`stored in bank09 but <file> resolves to bank00`) is no orphan, and `--prune` does not take it. Give it in a `merge` spec for its file, with its text (the same text is enough, or `{ "add": "..." }`): `merge` moves it to the bank of the file and prints `part note 'X' moves from bank09 to bank00, the bank of its file`; the dry run lists both bank files.

## blocks

```
blocks <spec.json> [--dry-run] [--errors=<file.json>]
```

The spec is an array of operations, applied in order. The tool extracts and rebuilds the project twice in a temporary folder, before and after, and runs the byte-exact test on each. It refuses the change when a label is lost, its text changes, the normal rebuild fails, the byte-exact test passed before and fails after, or a 2-byte reference could leave its bank. A 2-byte load whose routine also loads the bank of the same label (`#$&label` and `#$^label`, a long pointer) moves with its bank and is left out of that check; the `banks` line counts them. It needs the ROM. A project whose test needs a `mapping` (gaia-core `testByteExact`) gives it as `byteExact` in the region of `gaia.config.ts`.

| Operation | Effect |
|---|---|
| `{ "op": "merge", "blocks": ["a", "b"], "into": "a" }` | One block from several. `scene`, `order`, `movable` and `group` must agree or be given. `"notes": "join"` joins block notes. |
| `{ "op": "move-part", "parts": ["code_012345"], "to": "b" }` | Moves parts. For a new block add `"create": { "group": "library" }`; a new block of one part may be named like that part. |
| `{ "op": "split-part", "part": "p", "at": 2612, "name": "q" }` | Cuts a part at a file offset. For code, `name` is the label printed at `at` (a cut at a label that code uses must keep it: a new part `binary_398582` at `code_398582` fails the dry run with `'code_398582' disappears: the part 'binary_398582' now starts at 398582 ... name the new part 'code_398582' and type it Code`), and the instruction before must end the routine. For data, a `name` that is already a label at `at` stays that label: references to it keep reading `@name`. Another name renames the label at `at`, so the check reports the old one as gone; give the label the extract has there (`code_0ECD15` at 970005 = 0x0ECD15). A name with six hex digits that are not `at` gets a warning. |
| `{ "op": "join-parts", "part": "p", "with": "q", "type": "Code" }` | Undoes a wrong cut, or makes one part of two (one table): `q` must start where `p` ends. A name of `q` in `names/` is dropped, and a reference to `q` now reads `p+N`; the text check accepts that when the byte-exact test passes. When `q` is a Code part its name stays: a reference to it still gets a label inside the routine, which keeps the name. When `q` is a data part that a typed pointer reaches (`&do_script` in a pointer table), the new extract labels its first byte, so its name stays too: the dry run prints `name q (N) added in names/bankNN.json`, writes that entry and checks again, and the references keep reading `&q`. Join the records of a table this way to keep their names. A part note of `q` gets a warning: fold it into that of `p`. The same holds for a part that `part` with `remove` drops when, after the spec, another part or a file starts at its first byte (a file that a `file` op moved back over it): its references print the name of that part or file. |
| `{ "op": "type", "part": "p", "type": "Word" }` | Changes the type of a part. Add `"labels": "new"` when the type has pointers that create labels. The text of the part changes on purpose, also that of named labels inside it (up to the next part), and the byte-exact test checks the bytes. A part with a generated name that is not that of its type (`binary_X`, `code_X`, `loc_X`, or the name of the type it had: `text_X` that is now an `actor-header`; X its start) takes the generated name of its type (`actor_header_X`; `loc_X` stays for Code), with its part note and the text that mentions it; a `type` of the type it already has does only that, which clears `name-type` of `audit --sanity` for a part nobody has read yet. A name of its own in names/ stays. A later operation of the spec names the part by its new name; the error for the old one says which operation renamed it. |
| `{ "op": "generated-names" }` | The same for every part of the region at once: each `binary_X`, `code_X` or `loc_X` whose type is another takes the generated name of its type (`binary_098056` typed Text becomes `text_098056`). It adds nothing to names/, so Named does not change. |
| `{ "op": "to-file", "part": "p", "type": "Tilemap", "group": "system", "scene": "title" }` | Turns a `Binary` part into a file of `files.json`. `"base": 55808` gives the file a base of its own, in place of that of its type (core guide 10, files.json): data whose inner pointers are addresses in its own bank half needs its start address AND `$FFFF`. Uncompressed sprite sets are not moved: they stay asm parts (iog-F7). A struct goes on the file type, not here: `struct` is refused. References to the new file need no ?INCLUDE, also when its type extracts it as asm. The types.json entries inside it are removed: a file has no labels. The check treats this as a `types` operation that sets them to null: their generated labels may go and code that pointed at them may read differently, also when a `file` rename later in the spec gives the file another name; a label with a name of its own that disappears is refused (`named label(s) disappear`). The part note becomes the block note of the file, and a `file` rename later in the spec takes it along. A block that the operation empties is removed, and its block note becomes the note of the file; when the file has a note already (its part note), the block note is dropped and the dry run prints its text (`!note    the block note of ... is dropped`) to fold in. |
| `{ "op": "file-tail", "file": "f", "at": 828176, "name": "rest", "type": "Byte", "block": "rest_block", "group": "system" }` | Ends a file at `at`; the bytes after it become a part of a new block. |
| `{ "op": "file", "name": "f", "end": 973309 }` | Edits a file of `files.json` in place (`start`, `end`, `type`, `compressed`, `group`, `scene`, `view` (how a program shows it, core guide 10, "Views"; `null` removes it), `sameBank` (a block that is not movable, or a file with `?BANK`, whose bank the file is placed in, for data reached by 2-byte addresses or offsets from it), `base` (the address the 2-byte pointers inside the file count from, in place of that of its type; `struct` is refused, it goes on the file type, and `null` removes either from an entry), and `chain` / `upper` / `split`, `null` removes them: `{ "op": "file", "name": "sfx00", "chain": "sfx", "upper": false }` ties records a loader walks one after another, see core guide 10, "Chains"; the files of a chain must lie back to back in the order of their start, in HiROM also on into the same half of the next bank, with one `upper`, each starting in that half). A new name with `group`, `scene`, `start`, `end` and `type` adds one; `{ "op": "file", "name": "f", "remove": true }` removes one. `{ "op": "file", "name": "graphics_04B000", "rename": "title_logo_tiles" }` renames one, alone in its operation: the entry keeps its place, and its block note, the references to it, the values of labels.json that name it (`&old+2420`, `^old`, `*old`) and the text that mentions it (docs, notes, instruction comments) follow, and the dry run verifies with those values (a comment that only follows the rename is no text change); the old name goes to aliases.json. It may follow other `file` operations on the same file in the spec (a `remove` of the next file and a new `end`): it renames the entry as they left it. When names/ has the old name at the file's first byte, it is refused: rename it with `names` (`{ "address": <start>, "old": "<name>", "new": "<new>" }`), which renames the file too. A region that extends this one keeps its own files.json: run the same spec there. The type must be in `fileTypes.json`. A file may not overlap another file or a part; a split file (`"split": true`, HiROM: a record that goes on in the same half of the next bank, such as one of a chain) covers only the 32 KiB halves whose bit 15 is that of its start, and its `end` lies in the next bank. |
| `{ "op": "add-block", "block": "b", "group": "system", "parts": { "p": { "start": 973312, "end": 974144, "type": "&sprite_set" } } }` | Adds a block over bytes no block or file covers; also `scene`, `movable`, `order`. Parts take `start`, `end`, `type`, `order` and the direct page keys. |
| `{ "op": "part", "part": "p", "end": 326007 }` | Edits a part in place: `start`, `end`, `type`; `to` (and `create`, as in `move-part`) moves it to another block; `{ "op": "part", "part": "p", "remove": true }` drops it (a block left without parts goes too). No new overlap with another part or a file; generated labels may come and go, and the byte-exact test must pass after it. |
| `{ "op": "rename", "block": "lib_0100", "to": "text_renderer" }` | Renames a block and its mentions, and an `origin` that names it (its own or another block's). A block of one part may take the name of that part; the name of any other part is refused. A block named like a part may get more parts later (gaia-core reads it either way). |
| `{ "op": "set", "blocks": ["a", "b"], "scene": "engine", "order": 3, "movable": true }` | Sets properties, also `group`, `base` and `origin` (the file or block a table of 2-byte offsets counts from, core guide 08; not together with `base`). `null` removes one. |
| `{ "op": "set", "blocks": ["field_main"], "direct": 6144 }` or `{ "op": "set", "parts": ["p"], "index": 0, "indexY": 768 }` | gaia-core direct page names: `direct` is D at the start of each routine, `index`/`indexY` the base of the slot in X/Y. On a block or on parts (a part's value wins; parts take only these three). The text changes on purpose, so the rebuild must stay byte-identical. |

Splitting data, `type`, `join-parts`, `to-file` and `file-tail` require the byte-exact test to pass.

When the region does not extract or rebuild yet (a region still being mapped) there is nothing to compare with, so any spec is checked on the state after it alone: it must extract, rebuild and pass the byte-exact test, without duplicate labels or dangling includes. Until it does nothing is written, and `--dry-run` lists the errors of the step that fails: one per file while assembling, one per label while writing, then the places where the bytes differ. Fix all of them in the spec before the next run.

A failed rebuild lists every error, up to 200 (past that: `... and N more: --errors=<file.json> writes them all`). Each gets the place of the reference that produced it, from the scratch extract, and for a label that ends in its offset the first bytes there: `Invalid operand 'code_list_01A1C8' (JMP AbsoluteIndexedIndirect) in code_01A1B0: there is no such label [reference in engine_01.code_01A1B0 at 01A1BF; target 01A1C8: D6 A1 E2 A1 ...]`. `--errors=<file.json>` writes the run's errors as JSON: `errors` (every line of the report) and `rebuild` (each error of the rebuild with `message`, `label`, `from` `{ file, unit, line, offset }` and `target` `{ offset, bytes }`, as far as known; offsets are decimal file offsets). It is written on every run, with empty lists when there was no error. Read it instead of scanning the kept extract with a script of your own.

When a change makes a block grow, the error says where: "No bank has room for chunk_0E8000 (32770 bytes) (it grows at JSR at 0EC11E in code_0EC11A: 3 bytes, 1 before the next line)". In LoROM, and in HiROM for a chunk larger than a bank, the same growth reads "larger than a page and cannot be placed: chunk_008000 (32769 bytes) (it grows at LDA at 00AAB5 in loc_00AAA7: 2 bytes, 1 before the next line)". Without an "it grows at" the growth is not an instruction that runs past its part: look for data that rebuilds longer than the ROM has it. That is code decoded up to the end of a part, whose last instruction needs bytes of the next part (here a never-executed label that the new code made: type it `Binary` with a `types` entry), or a COP whose operands, as copdef reads them, run past the part.

A spec that types code which calls into a part that is still `Binary` gets a warning that lists the new targets (`N call target(s) of Code parts lie inside Binary parts ...: 00B181 in binary_008067 (from 00800E)`): the extractor reads each as code up to the next label or the end of that part, which shows up as many new labels and unknown COP commands. Cut each routine out and type it, or add a `types` entry `Binary` at the target in the same spec (core guide 06, "First code ranges").

To see why a verified state fails, run `blocks` with `GAIA_BLOCKS_KEEP=1`: it keeps the scratch folder (it prints the path), with the extracts, the ROMs and the logs of the tools (`extract.log`, `rebuild.log`, `byte-exact.log`: which files the pinned layout could not keep in place). For a game folder it goes to `local/<game>/kept/blocks-<date>-<time>-<x>/` (under `GAIA_LOCAL` when that is set), which a `.gitignore` of its own keeps out of every commit and no cleanup of the system removes: delete it yourself when you are done. `GAIA_BLOCKS_KEEP=<folder>` keeps it in that folder instead. Only a project with a `gaia.config.ts` keeps it in the system's temporary folder, which the line `scratch kept: ...` then says.

`blocks.json` keeps its form: a block of one part written without `parts` (`"b": { "start": 1, "end": 2, "type": "Code" }`) stays so. `blocks` writes blocks.json in the canonical layout (4-space indent, one line per part and per one-part block), files.json with one line per file (4-space indent, `"name": {"start":1,"end":2,"type":"Bitmap"}`) and copdef.json with one line per command (2-space indent, `"Name": {"id":0,"parts":["Byte"]}`, and the `conditions` of a command one per line under it), as iog us has them; keys keep the order of the file. A file in another layout gets a warning, and a spec of no operations (`[]`) rewrites the three in that layout and changes nothing else (the dry run says "layout only, nothing else changed"); `json --format` does it for every database file. The `types`, `overrides`, `rewrites`, `labels` and `copdef` operations write their file in its layout too (one entry per line, `json`, "The layout of the database files"). `json` adds a key next to one-line objects on one line too. `to-file` leaves the block's other parts in the block, on both sides of the hole.

Five operations change how the extractor reads the ROM instead of the blocks: never write `types.json`, `overrides.json`, `copdef.json`, `rewrites.json` or `labels.json` with a script.

| Operation | Effect |
|---|---|
| `{ "op": "types", "set": { "1234": "Binary", "5678": null } }` | The type of the label at a file offset (`types.json`). `null` removes it. |
| `{ "op": "overrides", "set": { "1234": { "M": 1, "X": 0 }, "5678": null } }` | The processor state at a file offset (`overrides.json`), the whole entry. `M` and `X` change only the flag named. `recordX` / `recordY` (a record of records.json) say what X or Y points at from there on (core guide 06, "Records in RAM"). An entry the spec sets that changes nothing (the state already arrives with those values on every read) or that no instruction reads is a warning of the dry run, not an error: it holds for the map as it is. |
| `{ "op": "copdef", "set": { "Cop09": { "id": 9, "parts": ["Word", "&Code"] } } }` | One COP command (`copdef.json`), the whole entry, list parts included. A region that takes its copdef from the region it extends edits it there. |
| `{ "op": "rewrites", "set": { "575459": 575426 } }` | `rewrites.json`: every reference to the first offset is written as the label at the second plus the distance (`&loc_08C7C2+21`): a pointer or jump into the middle of an instruction, a table or a file. The second offset must have a label. `null` removes an entry. |
| `{ "op": "labels", "set": { "34587": "$3" } }` | `labels.json`: the operand text written for the instruction at an offset (a bank number, `^label`, `""`), in the form the region's labels.json uses. `null` removes an entry. An entry whose target lies 0x380 bytes or more past every label is refused with the form to write instead (core guide 08, "Far targets"), and so is an entry whose form has another size than the operand (`^` on a 16-bit immediate: `*`), or a sigil before a number that is no label name (`"&252DC4"`) (core guide 08, labels.json). |
| `{ "op": "json", "file": "stringTypes", "path": [...], "set": "一" }` | One operation of the `json` command (see there), for a region that does not pass its byte-exact test yet: checked together with the rest of the spec. |

They may change the text anywhere and make generated labels (`code_0A1B2C`) come and go, so the checks are different: the normal build must assemble, the byte-exact test must pass after the change, and no label with a name of its own may disappear. They go in the same spec as the regroup they need, so a new COP layout and the parts its operands now fill are checked together, in one step.

## json

Sets or removes single values in the region's `stringTypes.json`, `structs.json`, `fileTypes.json`, `groups.json` and `records.json` (fields of records in RAM, core guide 06): a character slot of a string map, a struct member, a file type field. Use it instead of a script or a hand edit. In a main region that has no such file yet, the first operation starts it; a region that extends another takes the file from there and is refused.

```
npm run json -- <spec.json> --game=<id> --region=<region> [--dry-run]
```

The spec is an array of operations, applied in order:

```json
[
  { "file": "stringTypes", "path": ["DialogString", "dictionaries", "kanji1", "entries", "$69"], "set": "一",
    "note": "glyph 一 in kanji_font_1; the text reads 一人, 一度" },
  { "file": "structs", "path": ["actor-def", "tail"], "remove": true }
]
```

- `file`: the name without `.json` or folder. It must be the region's own file; a region that takes the file from the region it extends edits it there.
- `path`: object keys, and array indexes as numbers, decimal strings or `$hex` strings (`"$69"` is 105).
- `set`: the new value. A file in the layout of its name (see "The layout of the database files" below) stays in that layout: a new struct, file type or record goes on one line, a new scene of `groups.json` on one line under its group. A file in another layout keeps it: the value replaces the old text where it stands, a new key goes at the end of its object, a new array element only at the end of the array, and the value goes on one line where the layout has it. `stringTypes.json` keeps its own layout. `remove: true` removes an object key; array elements cannot be removed (their index is their meaning), set them to `null`.
- `note`: printed with the change. It is not stored. The note of a file type, which Documented counts for every file of that type (core guide 04, "Files of a documented file type"), is a value of the file and set like any other: `{ "file": "fileTypes", "path": ["PackedTilemap", "note"], "set": "Screen layouts of the menus, LZ-packed; the menu loader unpacks each into WRAM before its DMA to VRAM." }` (15 words or more, 5 of them not words of the type's name).

Only these five files. Every other file of a region has a command that checks what its values mean, and an edit by path would skip those checks, so `json` refuses it and names the command: `blocks` for blocks, files, transforms, types, overrides, copdef, rewrites and labels; `names` for names and aliases; `merge` for notes and comments. `config.json` is edited by hand, except `binaryCallTargets`: `{ "file": "config", "path": ["binaryCallTargets"], "set": "label" }` (or `"decode"`, or `"remove": true`). Its dry run lists the calls the switch leaves as hex (`N label(s) that code calls or jumps to print as hex after the change (audit --sanity: called-hex, wrong): ...`, each with its part and caller): type them in a `blocks` spec that holds the switch as a `json` operation (core guide 06, "Switch binaryCallTargets in a map"). `blocks` warns the same way about any change that leaves a called label as hex.

Checks, before anything is written:

- The root of the file stays an object, and each top-level entry keeps its kind (object, array, value); a new top-level entry is an object.
- In `stringTypes.json`, a character slot (`layers[n].map[i]`, `dictionaries.<name>.entries[i]`) must exist, or be the next one at the end: its index is the byte, so a new slot goes only at an index equal to the length of the map (`map[27]` in a map of 27 slots, then `map[28]`), or the whole map is set to a longer array whose old slots keep their values (`"path": ["StaffString", "layers", 0, "map"], "set": [...the 27 slots, "\"", "2"]`; it is written as those appends). A slot is never inserted, removed or moved, and a whole map that changes an old slot is refused with that slot: set one slot by its index. The new slots go in the map's own layout (a new line when the last line is as full as the fullest). A slot takes a non-empty string without the type's delimiter, or `null` for a byte that is not a character. A dictionary entry may be several characters (`"the "`).
- No string may be mapped to two slots of one string type: the extractor reads both, and the rebuild writes one back as the other, so the byte-exact test fails. A duplicate that was there before is a warning.
- Then the region is extracted and rebuilt in a scratch folder before and after, as in `blocks`: the new state must rebuild and pass the byte-exact test.

### The layout of the database files

Every command writes a database file of a region in one layout per file name, so that a diff shows one line per changed entry:

| Layout | Files | A line |
|---|---|---|
| One entry per line, sorted by number where the keys are offsets | overrides, types, labels, rewrites, structs, fileTypes, records | `"32768": { "M": 1, "X": 1 },` `"dma-channel": { "types": [ "Byte", "Byte" ], "delimiter": 0 },` |
| One part per line | blocks | as `blocks` writes it (above) |
| One file per line, under group and scene | files | `"logo": {"start":1,"end":2,"type":"Bitmap"},` |
| One command per line | copdef | `"Cop09": {"id":9,"parts":["Word","&Code"]},` |
| One scene per line, under its group | groups | `"title_screen": { "id": 252, "description": "Title Screen" },` |
| Sorted names, 4 spaces | mnemonics, names/, notes | `"54": "frameCounter",` |
| Nested: one key per line, a list of plain values or a flat element on one line | config, byteExact, aliases, transforms, others | `[34145, 34181, "&Code"]` |
| Its own, by hand | stringTypes | 16 character slots to a line |

Keys keep the order they have in the file; new keys follow (in order of number in a file keyed by offsets). The file's own indent and line ends stay.

```
npm run json -- --format [<file>] --game=<id> --region=<region> [--dry-run]
```

puts the region's database files (or one, `overrides`) into their layout. It checks that the JSON value of each file stays the same, so there is nothing to rebuild; the dry run prints `format   overrides.json: 50226 -> 12568 lines` per file and the total. `npm start <game>` in gaia-games names the files of the game that are not in their layout. Run it on a clean tree and commit the layout alone (`npm run commit <game> -- "<game> <region>: database files in their layout (json --format)"`), before other changes, so that the diff of a real change stays small.

While the region does not pass its byte-exact test yet, `json` writes nothing: put the operations into the `blocks` spec that fixes the region, as `{ "op": "json", "file": ..., "path": ..., "set": ... }`. There they are checked together with the rest of the spec. A file type that a `json` operation adds or changes counts for the `to-file` and `file` operations after it in the same spec, so a new type and the files that use it can go in one step. `--dry-run` prints the changed lines.

## census

```
census <file.cdl or .gmap> --out=<spec.json> [--gap=N] [--targets=<json>] [--log=<file.md>] [--keep-overrides] [--resolve [--max=N] [--no-unreached] [--unreached-max=<percent>]]
```

Turns a Mesen2 code/data log (CDLv2, one flag byte per ROM byte) into a `blocks` spec: every run of executed code is cut out of its `Binary` part and typed `Code`, with the M/X state the log saw in an `overrides` operation (at the start of each run, at each executed jump target and routine entry, and after each executed `JSR`/`JSL`). Two runs in one 32 KB page are joined across the operands of an executed COP (sizes from copdef, lists included) or a gap of at most `--gap` (8) untouched bytes whose instructions, read on with the state before the gap, end exactly where the next run starts; a gap where they do not (data between two pieces of code), where a path left out starts, or that holds a `JSL`/`JML` to a bank past the end of the ROM stays `Binary`. A cut at a label that the current extract already has keeps that label: a name from the names files, else a generated label of any kind at that offset (`code_0E8225` inside a Binary part stays `code_0E8225`), so references to it keep working. Later operations of the spec use that name too. It needs a fresh tagged extract and the ROM, and writes only the spec.

It also takes the code that executed code leads to: the other side of a branch that always went one way, and the targets of the jumps and calls there, with the M and X they are reached with. So one census per log is enough; you do not have to collect branch targets or fall-through code yourself. A path is left out as a whole when it cannot be code (it decodes `WDM`, `STP` or an unknown COP, runs into bytes the log saw read as data, meets known code in another state where that code reads differently or inside an instruction, calls or jumps into data, into the middle of one of its own instructions, or to a bank past the end of the ROM). A `JSL $088554` in a 512 KiB HiROM (Super Mario Kart, 0x196BA) is such a call: the bus mirrors bank `$08` onto `$00`, but core reads it as offset `0x088554` and makes a label it can never place, so census leaves it as bytes; read it, and keep it `Binary` until core folds mirrored banks. A path that runs into known code in another state where each instruction there has the same size in both, up to where the code sets the flags that differ (`REP`, `SEP`) or ends (an `RTS`), joins it: the join gets an M/X entry with the state the log saw, as a jump target does. A path ends after a call to a routine of [`inlineTables.json`](#routines-that-take-an-inline-table), so the table after the call does not throw it out. The summary counts these and shows the first five: look there first when code is missing. `--log` (with or without `--resolve`) appends all of them under "Paths left out": the start, the M/X it is reached with, why, and the instructions that branch, jump or call there. `BRK` counts as an instruction when the log ran one and the handler behind its vector does something, as in Soul Blazer.

It cuts only `Binary` parts: a run inside a part already typed `Code` is left as it is (only its M/X entries go into the spec). A `Code` entry of types.json at a branch target is removed (`types` operation, `null`) only where a part the census types `Code` now starts; one inside a part already typed `Code` stays, since code elsewhere may call its label. The summary counts those kept. A region whose map types whole ranges `Code` without evidence (a skeleton from an older tool) gets nothing from a census: retype those parts `Binary` first with a `blocks` spec (`type` or `part`), also in a region that does not build yet. The summary prints the coverage of the log: the bytes that ran, and how much of what the map types `Code` ran. A log from a short run (the title and a few rooms) covers a small part of the game.

`--targets=<json>` adds what the log cannot show: `branchTargets` (hex offsets of code that is reached in a way the census does not follow, such as a pointer in a COP operand), `pointerTargets` (routines that are pointed at but never ran: a Code part up to the first `RTS`, `RTL`, `RTI`, `JMP`, `JML`, `BRA` or `BRL`, with 16-bit M and X), `keepLabels` (data labels the code refers to, which must stay `binary_X`) `keepRanges` (`{ "X": "Y" }`: data inside a Code run) and `redecide` (labels whose type in `types.json` goes, so that `--resolve` decides them again: after a census that typed them wrongly). Labels typed `Code` in `types.json` count as branch targets. The code from a branch target ends at the next code, the end of the page, or the end of its part, whichever comes first: a part after it, such as padding, stays as it is.

**Jump tables.** The table of each `JMP (a,X)` and `JSR (a,X)` in the code the census types gets a part of its own, typed `&Code`, up to its last entry: core would otherwise read it on into the code or data after it (each word a new code label), or, for a table before the code that uses it, not place its label at all. An entry belongs to the table when the log ran its target; when the log saw the entry read and nothing ran its target; and, in a table that runs up to code, the next table or the end of its part, every word up to there. The table ends at the first word that is no ROM address of the bank, points into an instruction, at data or into the table, and otherwise at the last entry the log speaks for. A target the log did not see run gets the M/X of the jump as an `overrides` entry. The summary counts them (`N jump tables typed &Code`) and shows the first that end early; `--log` lists all under "Jump tables". A `PEA` that ran and whose word + 1 lies inside an instruction or in data pushes no return address (a data bank, as `PEA $8085` / `PLB`): census gives its operand a `labels` entry `""` (core guide 08, labels.json).

`--resolve` then tries the spec in a scratch folder, again and again. Code discovery follows references out of executed code and may decode data; each pass types as `Binary` the start of every never-executed label that holds an instruction real code cannot have (a COP id without a definition, `WDM`, `STP`, and `BRK` unless the game uses it), then once those that executed code does not reach. That second step is skipped when it would type more than `--unreached-max` percent (25) of the decoded labels, because with a thin log most real code is "not reached"; `--no-unreached` turns it off. When none is left it runs the byte-exact test: a branch into `Binary` types its target `Code`, an error inside never-executed code types that label `Binary`, and so does never-executed code whose reference names a place past the end of the ROM or the middle of an instruction (a branch from code that ran into the middle of a never-executed instruction types the label of that instruction `Binary` instead), or that jumps through a table core cannot place or read past its end; a data operand (`LDA`) that names such a place is left to the code that made it, and a table word or target of code that ran is listed for you, never typed `Code` in the middle of an instruction. A label that an earlier pass typed `Code` may be typed `Binary` again; one the map or the spec types `Code` never is. and so does a block that grows ("No bank has room for <chunk>", or in LoROM "larger than a page and cannot be placed: <chunk>"): the never-executed label whose instruction needs bytes of the next part (a `JSR` decoded from the last two bytes of a part, a COP whose operands run on) is typed `Binary`, and only when there is none, the label that holds the last instruction of the block. One pass settles every error the test lists. It stops when the test passes (or after `--max`, 30, passes, or at an error it cannot settle, such as a duplicate label, whose places it names) and adds a `types` operation to the spec. `Binary` keeps the bytes, so a wrong decision only hides code. What it gives is a list of places to read, not a result: "never executed" and "not reached" say nothing about what the bytes are. Read them and the gaps between the runs before you go on (core guide 06, "Read the gaps"). `--log` appends every decision of `--resolve` with its reason to a Markdown table, and under "Errors left" each error it could not settle, with what is known about it ("read both places", "read where code_list_X ends"). Settle them as core guide 06, "Settle the errors of a census", says, step by step.

Last, `--resolve` leaves out the `Binary` types of its passes that nothing refers to any more: a label inside a `Binary` part, after hex, that only misread code referred to, and that code is `Binary` now (what `audit --sanity` calls `orphan-types`). They go in up to three rounds, each checked by an extraction and the byte-exact test, which must give what it gave with them; the summary says how many (`23917 Binary type(s) of the passes left out: nothing refers to their labels any more`, Donkey Kong Country's first log: 120 of 24,037 entries stay), and `--log` replaces their rows by one line.

**M/X entries that change nothing** do not go into the spec. Last of all (after `--resolve`, with its types), census judges each entry of its `overrides` operation with core's override diagnostic on the map as the spec leaves it, as `audit --overrides --state --spec` does, and leaves out or trims those the state already arrives at with their values, in rounds that each keep the asm of every block the same. An entry of the map that the spec would set to values the state arrives with anyway goes (`null`, or its other keys such as `B`): the log contradicts it. An entry of the map stays as it is where the log did not see the code run, since the state of followed code is a guess. The summary says how many: `M/X entries that change nothing, ...: 3257 of 3510 left out, 19 trimmed` (mariokart us, boot-race log). `--keep-overrides` keeps them all.

Read the spec, then `blocks <spec.json> --dry-run` and `blocks <spec.json>`: its dry run no longer warns `the state already arrives there` for the entries of a census.
