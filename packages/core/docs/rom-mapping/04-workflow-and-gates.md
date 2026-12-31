# 04 Workflow and gates

## Order of work

Each region climbs one ladder of milestones. Every rung has an exit check that a command measures, so you know where you stand without judging it: `npm start <game>` prints for each region the milestone it stands on, the check of the next one with the current number, the next steps and the Mesen tools for it. `metrics` computes it and keeps it in the report (`milestone`), and `npm run commit` prints `milestone M4 reached: Code reached` when a step crosses a line. It only reports: no step is refused for skipping one.

| # | Milestone | Exit check (measured) | Main tools | Phases (old plans) | Page |
|---|---|---|---|---|---|
| M0 | **Set up** | `npm run new` done, the ROM SHA-1 known, the byte-exact test passes with everything `Binary` | `npm start`, `npm run new` | 0, 1 | 01, 02 |
| M1 | **Boots** | The rebuilt ROM boots in Mesen to the title or first input screen. Recorded: `npm run milestone <game> <region> boots -- --evidence="<what you saw, screenshot path>"` | `load_rom`, `list_firmware` / `install_firmware`, `take_screenshot`, `compare_runs` | 1 | 03 |
| M2 | **Researched** | `local/<game>/walkthrough/research.md` with sources, the scenes the game boots through with ids in `groups.json`. Recorded: `... researched -- --evidence="..."` | web sources, `list_recipes`, `run_recipe warp` | 2 | 05 |
| M3 | **Traced** | A log kept with `npm run trace` that covers boot, the title and one gameplay scene: `traces` ≥ 1 and code bytes that ran > 0, whether or not the map types them yet (an all-`Binary` map passes) | `reset_cdl`, `run_recipe census_pc` / `exec_coverage`, `save_cdl`, or `mapping_session` ([03, Playthrough mapping](03-emulator-and-tracing.md#playthrough-mapping)); `npm run trace` | 3 | 03 |
| M4 | **Code reached** | Every byte a log ran is in a `Code` part (0 executed bytes in data, `Binary` or nothing); the vectors in `config.json` that the CPU takes in this game are labels ([12](12-header-and-checksum.md#vectors): the reset vector, and each vector whose target a trace entered; a filler vector stays an integer); `audit --sanity` `called-hex` 0 | `npm run census`, `load_gaia_db`, `get_gaia_asm`, `trace_code`, `get_run_facts` | 3 | 06 |
| M5 | **Typed** | Mapped ≥ 95 %, 0 bytes disputed, 0 `wrong` in `audit --sanity` | `get_addressing_stats`, `run_recipe dma_census`, `npm run render` | 4–8 | 07–11 |
| M6 | **Linked** (port-ready) | Accuracy ≥ 90 % | `metrics` "nothing refers to", `get_run_facts` | 6–9 | 07, 08 |
| M7 | **Named** | Named ≥ 90 % of the labels, with a name that is not generated | `names`, `get_gaia_asm`, `get_naming_candidates` | 10 | 14 |
| M8 | **Documented** | Documented ≥ 90 % ([Documented](#documented)) | `merge`, `review` | 10 | 14 |
| M9 | **Finished** | The [final checklist](#final-checklist), `audit --sanity` `read` settled or noted, boot, menus, battle, saving and sound spot-checked. Recorded: `... finished -- --evidence="..."` | everything | | 04 |

The numbers are those of `metrics/settings.json` in gaia-games: `port` for M5 and M6 (the same as for porting), `milestones` for M7 and M8; they can change there. A rung counts only when every rung before it does. M1 and M2 also count without a recording once M3 passes and the byte-exact test does: a trace of that ROM shows that it runs. Recorded evidence stays in every later report.

**A second region** (one that `extends` another in `game.json`) has its own short ladder: M0 Set up, **P1 Ported** (the base at M6 or later, the exact matches of `port` applied, 0 names that mean something else in the base, every code twin that differs from the base explained, 0 disputed; a routine with other instructions that the `similar` test of `port` takes is the same routine, see [Second region](#second-region)), **P2 Differences** (a page of the differences, each `missing` and `similar` of `port` read or noted; recorded: `... differences -- --evidence="..."`), then M7 to M9 as above. See [Second region](#second-region).

**The milestones also set the version of a game's release**, which a tools agent computes: below 1.0.0 the minor is the milestone of the base region (M5 Typed → 0.5.0), 1.0.0 at M9; from 1.0.0 a milestone reached in any region is a minor release. You never write a version; the measured milestone does it ("Versions" in the README of gaia-games).

Notes on the order:

- **The log comes before any static typing of code (M3 before M4).** Do not type the vectors and the boot code by reading first: typed boot code calls into large `Binary` parts, extraction then decodes each target to the end of its part, and that gives COP errors, tens of thousands of new labels and failed dry runs (it cost two games a session each). With a log, `census` types what ran, and the boot code comes with it. When no emulator runs the game yet, M2 and the header can go on; static typing waits, or is done one routine at a time with `trace_code`, which shows where a routine ends.
- **M5 and M6 overlap.** Linking a table types what is behind it. The ladder only says which number to watch: typing raises Mapped, linking raises accuracy.
- **M7 and M8 may start earlier** for what you have read. They count as reached only by their numbers.
- **Research comes early on purpose.** Brain Lord added it late and then had to rename and regroup. The game's own text (phase 4) is the best source of names, so type it before naming scenes.

The phase numbers of older plans stay as names of sections inside a milestone: 0 setup or migration, 1 baseline, 2 research and scene list, 3 boot, main loop, code/data log and warp sweep, 4 text, 5 compression and assets, 6 the scene loader and its tables, 7 remaining data and scripts, 8 bank numbers and split pointers, 9 regroup into modules, 10 names, notes and docs, 11 second region.

### The plan

One path for every game: `local/<game>/plans/mapping-plan.md`. `npm run new` writes it from the template: a line `Milestone <region>: M<n>` per region (`npm start` compares it with the numbers and prints both when they differ), then one section per milestone with its exit check, an `Evidence:` line and `Open questions`, and a `Port` section with P1 and P2 for a second region. Put each item under the milestone it serves; a finished milestone gets its date and commit, `M4 (2026-12-28) ... 15619bb`. `revisit.md`, `requests.md`, `feedback.md` and `messages.md` stay beside it.

A plan from before (another name, or no milestone sections): `npm start` says so with a `FIX` line. `npm run new <game> -- --plan` writes the template and puts the old text below it, under `## Earlier plan`, and moves the old files to `plans/archive/`; nothing is lost. Then sort the open items under the milestones.

## Byte-exact is not mapped

A ROM that is one `Binary` part passes every step of the gate. The gate proves that the bytes come back; whether the map says what they are, only reading proves. A review of all seven games (December 2026) found maps that passed every step with thousands of places that contradict each other. Nobody had asked whether the map was good, because the gate was green and `npm start` said "finished".

**What good looks like:** Illusion of Gaia (US). 864 blocks in 30 groups, nearly each with a note; 6 `Binary` parts in the whole ROM; a `types.json` of 67 entries. Few large parts, each typed for what it is. Open it when you are not sure how far to go.

| What the review found | Why it is not acceptable | Correct it |
|---|---|---|
| `Binary` where a log saw nothing run (Terranigma: 17,867 entries, Evermore: 34,790) | "Did not run" is a fact about the playthrough. Written down as a type, it reads as "this is data", and it hides the code from everybody after you | Read the bytes with their neighbors: [read a gap](06-code.md#read-the-gaps) |
| Code, `Binary`, code, `Binary` in one run of routines | The cuts are the edges of a log, not of anything in the ROM. Nobody can read a routine in five pieces | Join what is one routine or one run of routines, type the tables between |
| A routine that is called and printed as hex | The map contradicts itself: a `JSR` lands on code | Remove the `Binary` entry, or find out why the caller is not code |
| `binary_X` typed `Code`, `code_X` typed `Binary` | A decision was changed and not finished. The name now misleads | Decide by reading, then name it. Not read yet: a `blocks` `type` operation of the type it has gives it the generated name of that type |
| A table that runs on to the next known part (Robotrek: 6 words, typed for 8,692 bytes of code) | The end was not looked at | End it at its last entry |
| Thousands of entries at offsets with no label, left behind when their range became a file | They do nothing, and nobody finds the few entries that count among them | Remove them all in one spec |
| `Binary` entries that cut a table short, removed by hand each time one got in the way | The next one waits. The same repair twice means that the cause is somewhere else | `audit --sanity`, `orphan-types`: go through them bank by bank |
| `unk17`, `chunk_008000`, `data_01A3` in a map that is called finished | The knowledge of the reader who typed it is lost | Name it after the code that uses it, [14](14-naming-notes-docs.md) |

### Check yourself

`npm run audit -- --sanity --game=<game> --region=<region>` counts these, with the reason, the remedy and the places. The gate prints the counts of each step, and warns when your step added contradictions.

- `wrong` is a contradiction. It must reach 0, and no step may add to it.
- `read` needs a reader. It goes down when you know what a place is, never by another type that says as little: `Binary` retyped `Byte` is the same gap with a better count.

The command cannot see everything. **Every ten steps, and before you call a phase or a region done**, answer these in the plan, in one line each:

1. Open three files of the extract at random. Could somebody who does not know this ROM say what each part does?
2. Which of my last ten steps came from reading bytes, and which from a rule or a log? For the second kind: which five results did I check by reading?
3. Do I repeat one repair by hand (the same stale entry, the same cut)? Then the cause is somewhere else. Repair that.
4. Did a number go down because I understood something, or because I called it something else?
5. Put a block of mine next to one of Illusion of Gaia of the same kind. What does mine lack?

An answer you do not like is the next item of the plan, before new ground.

### Pitfalls seen so far

From the requests, plans, revisit lists and session logs of all seven games (December 2026), the mistakes that cost the most time, most frequent first:

| Pitfall | Seen | Instead |
|---|---|---|
| A request for a feature that exists, or a wrong premise | 10 of the first 58 requests needed no code | Test the premise and search [13](13-core-changes-and-regression.md#before-you-ask-for-a-feature) before you write the request |
| Two regions mapped at the same time | Blazer: 76 JP commits and 3 US; Robotrek repeats each struct rename for a JP map that does not rebuild | The base region to the end, then `port` ([Second region](#second-region)) |
| A `Binary` entry of types.json left at the start of a typed part: it wins, and the part prints as hex | Brain Lord: 219 entries hid 980 instructions; Terranigma: six texts read as hex | `audit --sanity`: `hidden-code`, `hidden-type`, `stale-types` |
| A cut of code where the twin region has one, not where this ROM has a unit | Blazer parked 9 regroup operations that `blocks` refused | Cut where this ROM's code starts something: an entry, a label that is referenced |
| "The text of N labels changes" read as harmless | Terranigma R3, R5 | A changed or lost label in a part you did not touch is a fault of the step. Read the lost labels first |
| A contiguous file split to reach a pointer into its middle | Terranigma R12 | A rewrite: `&file+N` ([08](08-references-and-banks.md#rewritesjson)) |
| One region tested after a change to what both share | Illusion of Gaia JP: a name broke the JP build for several commits | The gate runs every region: read each region's result, not the last line |
| A spec written through shell quoting | Brain Lord, twice: quotes broke the JSON | Write the spec with a file tool, then run the command on the file |
| Python for a quick image or table | Three sessions tried `PIL` | Node only. Pictures: `npm run render` ([10](10-files-graphics-audio.md#views)); a scene of a game's own format: `Board` of `@gaialabs/view` in a script |
| A name that says only a position (`Step7`, `TextFn5A`) | Brain Lord: 387 `…Step<n>` names | Name from behavior, or keep the generated name and put the doubt in `revisit.md` |

Most items of the revisit lists were settled in the emulator, not by reading again: when a name depends on what the player sees, watch it ([03](03-emulator-and-tracing.md)).

### Mapped, accuracy, named

The gate prints these for each region, with the change since the last report, and `npm run commit` keeps them in `metrics/`. `npm run metrics <game> [<region>]` lists the places behind them. How they are counted: `gaia-analysis help metrics`. Two things follow for the order of work:

- **Named** counts the top-level labels with a name of their own, of all top-level labels outside the files of files.json; sub-labels (`loc_`) are not counted. **A name is generated** (N4, User decision 2026-12-29) when it is a type name and an address, `<kind>_XXXXXX`: a type of core (`code`, `loc` for Branch, `byte`, `word`, `offset`, `address`, `binary`, `location`, and the file types `bitmap`, `tilemap`, `spritemap`, `sound_program`, ...), or a type of the game (blocks.json, types.json, files.json, structs.json with its members, stringTypes.json, fileTypes.json, copdef.json), each as core writes it for a label (`actor-header` -> `actor_header`) and in snake case (`SoundProgram` -> `sound_program`), and, listed by hand, `chunk` (the blocks of `npm run new`) and the placeholder words of tools and older maps: `func`, `sub`, `unk` (also with a number, `unk18`), `data`, `label`, `lbl`, `loc`. Any list form is generated, whatever its word (`addr_list_0A1234`, `code_list_008000`): a list carries unknown information, so it never makes a name. Another word that is no type (`anim_`, `addr_`, `frames_`) counts as a name; if it says nothing, rename it. A name with words of its own that keeps its address (`gv_npc_lisa_text_01D4D0`, `door_script_01A3F0`, as [14](14-naming-notes-docs.md#names) advises for things that are alike) is a name of its own, for Named and for Documented. **Except a base name with this region's address** (blazer-R10, User decision 2026-12-30): in a region that extends another, a name that is a top-level name of the base region, `_` and the label's own file offset (`cm_npc_master_record_00741C` where the base has `cm_npc_master_record`, as an older `port` left them) is generated for Named, as a label and as the name of a part, so labels inside such a part get no credit through it either. Its words are the base's, and a patch or reader that looks for the base name does not find it: give it the base name where the unit is the same, or a name of its own where it differs. The Named line says how many there are (`N count as unnamed because they are a name of us with this region's address added`; report: `documented.named.baseAddress`). Documented still takes such a name as a name of its own. Do not add a word to `code_X` to make it count: a word that does not say what the thing is, is no name, and a reviewer sends it back. **Records inside a named data part** (N2, User decision 2026-12-29) count as named through that part: a label with a generated name (`word_0680C5`, `animframe_05A1B2`) that is no code label and starts inside a part of blocks.json whose type is not `Code` (its offset lies from the part's start up to, not including, its end), when the part's own label has a name of its own. No note is asked for Named: the part's name says what its records are (`sprite_frames` holds sprite frames). Its steps, frames and words have no honest name but an index: do not invent such names, name the part. For Documented such a leaf counts through the table only when the part also has a note above the floor ([Documented](#documented)). **Code inside explained data** (N3, User decision 2026-12-29): a code label with a generated name inside such a data part (script code embedded in script data) counts as named through it when the part's own label has a name of its own and a note above the floor. Named only: for Documented that code needs its own name, note and comments. **Labels inside a named code part** (terranigma-F9, User decision 2026-12-29) count as named through that part: a top-level label with a generated name (`code_0A1234`, also a data label such as `word_0A1240`) that starts inside a part of blocks.json whose type is `Code`, when that part's own label has a name of its own. No note is asked, and a label that code outside the part calls counts as well: most of them are branch targets and pieces of the routine the part is named after. So name the part after what its code does (cut it first when it holds routines that do different things, [06](06-code.md)), and name a label inside it when it is an entry that others call and you know what it does: Named no longer asks for it. This counts for Named only: such a label still needs its own name, note and comments for Documented, or a parent's span below. **No credit through a whole bank** (D10, User decision 2026-12-30): a part of blocks.json that is as large as a bank of the ROM file, 32 KB (`0x8000` bytes) in a LoROM game and 64 KB (`0x10000`) in a HiROM or ExHiROM game, gives no label inside it this credit, as a Code part or as a data part (N2, N3). Such a part is a cut by address, a bank nobody has cut yet, and its name says nothing about the labels in it; cut it into routines and tables first. Measured on 2026-12-30, no region had such a part with credit: the largest named Code part was 8 KB. **To find what Named still counts as unnamed** (brainlord-F18), run `npm run metrics <game> <region> -- --unnamed`: it lists exactly those labels, grouped by the part of blocks.json that holds them (the asm file when no part does), the part with the most first, with its offset, the references to them and the most referenced three; `--top=N` shows more parts, the report keeps the first 100 (`lists.unnamed`, the total in `documented.named.parts`). Most of them lie in parts whose own label is generated: a name for such a part names the labels in it by the rules above. `audit --unnamed` lists every label with a generated name instead, also those that count through their part.
- **Data a trace read** counts as accuracy "by a trace" (rs1-R28), byte by byte: only the bytes a trace of the region read (its `read` ranges), only in a data unit or file whose range fits its type (whole records, text with an end, a file that unpacks), and only from a trace that ran no byte the map does not have as code, since the read may have come from that code. Unread bytes of the same unit stay as they were, and the read leads nowhere: the pointers in that data reach nothing by it. `npm run metrics` prints a `Reads` line with the bytes each trace adds and each trace left out, with why. Data that a pointer can name still wants the pointer: a read shows that the bytes are used, not what uses them.
- **A bank byte** (`#$^font`, `#$*font`) says where, not what: it verifies nothing, and `metrics` lists its target as "refers to it, but by a bank byte". Except (iog-F9) when the target is a file, or a unit of the asm, that starts its bank half (offset 0 of `$8000` bytes, such as `$02:8000` in LoROM), and the routine of the bank byte loads or adds no 16-bit constant that could be an address in the ROM (an `LDA`, `LDX`, `LDY`, `ADC`, `SBC` or `ORA` of `#$8001` to `#$FFFF` in LoROM, above `#$00FF` in HiROM, except a start of a half; a mask such as `AND #$01FF` builds no address): the code then builds the address from 0, and the bank byte leads to the target as a pointer does. A font that a routine reads as glyph x 64 counts this way; a chain behind it (`chain` in files.json) too. Such a target needs its own label at its start: a label inside it does not count.
- **What counts as mapped** (since 2026-12-27). A byte counts only when its type says what it is. These say no more than `Binary` and count the same, as not mapped:
  - `Binary` and `Unknown`, also as the target of a pointer (`&Binary`), and filler with more than one value (below);
  - a file of files.json whose file type reads as `Binary` in fileTypes.json (`PackedResource`, `Packed`, `MapStream`): a known codec unpacks it, but nothing says what it unpacks to. Give the file type the type of its content (`Tilemap`, `Bitmap`, a struct), or cut the file into what it holds;
  - an entry of `types.json` counts up to where the extract ends it: the next entry, the next name, or a routine whose label the extract prints inside it (a `Byte` table after an `RTS` that a `JSR` enters right behind it). From that label on the bytes count as code. The target of a member type inside `Binary` (a script that a `ScriptCallBack16` reaches) counts by the type the extract reads it with when its label is generated (`script_12BF7C`); one with a name of its own needs its `types.json` entry.
  - a part or a `types.json` entry that is a bare `Byte` or `Word` array of 64 bytes or more: hex with a count is not a layout. Write the struct its reader uses (07). Below 64 bytes a bare array still counts, and so does one of any size that is explained: a name of its own, a part note above the floor of Documented, and no reference into it after its start. A real table of numbers (a sine table, a tile attribute map) passes that way; a block that code reads at `+N` is records, and needs its struct. One read at `+1` is no field (rs1-F13): on a `Word` array, `LDA table+1,Y` in a routine that also reads `LDA table,Y` with the same index register is the high byte of the same word, read in 8-bit mode, so the array stays a plain word per entry and still counts when explained.
  The accuracy counts the bytes of the last two as not verified: it is a share of the mapped bytes and of those. Each such entry of 64 bytes or more, and each `Binary` one, is a **raw block**: `npm run metrics` prints their count and lists the largest, the gate refuses a step that adds one (or more bytes to the last two kinds) without a `- Metrics <region>:` line, and a finished region has none. Take first those that references land inside: `metrics` lists them. **Fields** are `+N` on the block's own label (`word_table+2`, `LDA table+3,X`; not `+1` of a `Word` array that the same routine also reads at `+0` with that index, its high byte): the members a reader uses, so a record is longer than the last field; how long, the code says (four `INX`, an `ADC #$0004`), not the offsets. **Inner labels** are labels after the start; when they lie evenly apart, that distance is the likely record size. A block read at offsets is records, not numbers.
- **A missing link hides everything behind it.** Take the largest entries under "nothing refers to it" first: one pointer table that is still numbers can hold back half a ROM. `npm run refs <game> <region> <entry> -- --raw` lists the places that may point at it: 24-bit values and `LDA #word`/`#bank` pairs that are not linked yet, as candidates to read. To close the accuracy, read **Unverified, the largest first** in `npm run metrics` (rs1-R31): every routine, data unit and file with mapped bytes that nothing verifies, with why. "only unverified units refer to it" names the first such unit and where its chain begins: settle the start, and the rest follows. "verified only by a trace's reads" means that the unit pointing at it is not reached, only read: what reaches it is the missing link. `gaia-analysis help metrics` lists every reason.
- **Mapped up and accuracy down** means that the step claimed something it did not show. Read it again, or link it.
- **Filler with more than one value** (00/FF noise with other bytes in it) counts as `Binary`: its bytes alone do not show that it is padding. It counts as mapped only after a check that `metrics` repeats itself. Its part note (for a file, or a block of one part, also its block note) contains `Checked filler:` and the file names of one or more traces of `metrics/<game>/traces`, for example `Checked filler: eu-warp-play.json, eu-boot-newgame.json show no run and no read of it; no pointer or bank-relative read into $0F:9CC9-$FFFF in the code.` Each named trace must be of this region and ROM and have `read` ranges (`npm run trace` writes them since 2026-12-27: make older traces again from their logs), and no trace of the region, named or not, may have run or read one of its bytes. A search of the code belongs in the note as well, but counts nothing alone. Name traces that play the scenes whose code lives in that bank: a trace of the title screen proves little, and a reviewer reads the note. `npm run metrics <game> <region>` lists every such filler that still counts as Binary, with the reason (`no note with ...`, `eu-x.json has no read ranges`, `eu-x.json read it at 0F2000`), and those that count. Write the note with `merge` ([14](14-naming-notes-docs.md)), then run `npm run metrics <game> <region>` and find the filler under those that count before you commit: the note is your reading, the list is the check (terranigma-F10, where a trace read one byte past a table into the filler).
- **A port carries accuracy along.** In a region that extends the base, what `port` matches and types the same counts as verified "by twin" where it is verified in the base. So a verified base pays twice, and a wrong type in the base is copied: settle the base first.
- **A number that goes down** is refused by `npm run commit`, unless a new line `- Metrics <region>: <why>` in the game's CHANGELOG says why (after a change of the tools it only warns). `npm start <game>` shows the trend of the last changes, and `Next:` lines from the numbers.

### Documented

The fourth number of the line, `documented N %`: the share of the mapped bytes whose narrowest unit is explained. `npm run metrics` also shows it in three parts (D1, iog-F10), on the line `by part: code N % (a of b bytes), data N % (...), files N % (...)` under Documented, and the report as `documented.parts` (`code`, `data` without the files, `files` of files.json): a region whose files have no notes yet still shows how far its code is. The total stays the share of all three; the gate line shows only the total. The unit is a routine for code, a labelled part or range for data and text, a file of files.json. A unit counts only when it has all of

- **a name of its own,** not a generated `code_0A1234` or `dialogstring_0A1234` (a kind and an address, Named above); `door_script_01A3F0` is a name of its own;
- **a part note above the floor:** 15 words or more, at least 5 of them not words of the label, no placeholder (TODO, TBD, `??`, "purpose unknown"), and not one of more than 10 notes that begin with the same 6 words. That last rule compares the notes of units and parts only: the notes of files of files.json may begin alike (D4, User decision 2026-12-29), for files of one format that differ in what follows. A file may have its note as its block note, and so may the one part of a block of one part. Other block notes, and notes on sub-labels, count nothing;
- **for a routine of more than 16 instructions, a line comment on one instruction of each 8.**

**Unrolled code** (brainlord-F13). The comment floor holds for every routine, with one or many callers. Its only exception is unrolled code, where the comments would repeat each other: in a routine short of its floor, each unrolled run counts as one copy of its block, and the floor goes by what is left. An unrolled run is a block of instructions that follows itself 4 times or more in a row, 8 instructions or more in all, where each copy is the copy before with every number moved by the same step: the same mnemonics, the same operands written the same way (addressing mode, `#`, `,X`, pointer signs) with the same label names, and only the numbers (`$2118`, `#$0010`, `+400`, the address in a generated label `loc_02D246`) differ, by one step per number that is the same from copy to copy (a step of 0 too). For example four uploads of `dragon_gfx`, `+400` apart, each with `LDA #$0010`, `#$0018`, ...: 4 x 12 instructions count as 12. Copies with other data (other texts, masks `#$8000`, `#$4000`, `#$2000`), or a block that changes from copy to copy (a text writer that does the same work with other shifts), are no unrolled run: write a comment on each copy that says what differs. Comments inside a run still count. `npm run metrics` says it in the reason: `2 of 48 instructions have a comment (24 with each unrolled run as one copy), the floor is 3`.

**Leaves of a table.** A data unit that counts as named through its explained table (Named above: a generated name, no code label, inside a part whose type is not `Code` and whose own label has a name of its own and a note above the floor) counts as documented through that table. A table without such a note leaves its leaves undocumented, with the bytes they hold. A leaf that got a name of its own and has no note counts the same way (terranigma-F12, User decision 2026-12-30): naming a leaf never lowers Documented.

**Records of one table** (terranigma-F6). A data unit that fails the test on its own counts as documented when every reference to it (to its label or its sub-labels) comes from data that starts in one and the same part of blocks.json, that part is no `Code` part, and the part's own label has a name of its own and a note above the floor. So the records a pointer table lists (`text_X`, `sprite_frame_X`, `actor_header_X`) rest on the note of that table. A unit nothing refers to, or one with a single reference from code or from another part, needs its own name and note. Struct types (structs.json) have no notes, so records that members of one struct type point at do not count this way unless those members lie in one explained part: write the note on that part. A unit with a part note of its own that fails the floor (a placeholder, too few words) does not count this way, also when its table is explained: it stays in the list of thin notes, so that the note is repaired or removed. It counts nothing for Named.

**Texts a routine shows** (blazer-F10). A text, a data unit whose label line opens a string (`` ` ``, `|`, `~` or the delimiter of another string type), that fails the test on its own counts as documented when at least one routine that passes all three on its own refers to it (an operand, a `COP` argument). One such routine is enough; other references do not stop it. Its own words never count: a text with a generated name that only a table, another text or a routine that is not documented reaches needs its own name and note, or that routine needs its own.

**Texts with a name of their own** (blazer-R9). A text whose words are readable needs no note, but it must keep a name of its own (no generated `kind_XXXXXX`, such as `text_01D4D0`). Such a text with no part note counts as documented when any unit that counts as documented refers to it: a routine, a code piece that counts through its parent (a two-instruction talk handler), a table explained on its own, a record. A text with a generated name never counts this way: name it (`npm run names`) and it does. A text with a part note of its own that fails the floor stays undocumented: repair the note or remove it.

**Records only documented data reaches** (brainlord-F15, F16). A data unit (`frame_def_X`, `map_entry_X`, `event_list_X`, `spawn_list_X`, `tile_pieces_X`, a path, an upload list) with no part note, that is no text, counts as documented when at least one unit refers to it and every reference to it comes from data units that count as documented by the rules above: on their own (an animation, a room table), or through a parent (a leaf, a record of one table, such as a map entry that only the room table lists). Several such parents are fine: a frame that four documented animations share counts. One reference from code (a routine reads it directly), from a unit that is not documented, or from a unit that counts by this rule itself, and it needs its own name and note. The rule is applied once, after all the others: a frame list that only such a frame reaches stays. A unit with a part note of its own that fails the floor stays undocumented: repair the note. A name of its own does not stop it (terranigma-F12, User decision 2026-12-30): naming such a record never lowers Documented. The rule itself counts nothing for Named.

**Files of a documented file type** (D2, User decision 2026-12-29). A file of files.json counts as documented through its file type when the type in fileTypes.json has a `note` above the floor of a part note (15 words or more, 5 of them not words of the type's name, no placeholder; the "same 6 words" rule does not compare type notes), the type does not read as `Binary` (Mapped above: its files would not count as mapped at all), and at least one unit that counts as documented by the rules above refers to the file (its table, its loader), or to a file before it in the same `chain` of files.json (iog-F14: the loader walks the chain from the file it names, as Accuracy follows it). The file needs no name of its own then. Write the type note once ([10](10-files-graphics-audio.md#filetypesjson): what files of this type hold, who unpacks them, where they go) instead of one note per file of a hundred alike; a file that holds something singular (the title screen, a font) still deserves a note of its own. A file nothing documented reaches, and a file with a block note of its own that fails the floor, stay undocumented: document its table or loader, or repair its note. It counts nothing for Named.

**Routines the same as the base** (D3, User decision 2026-12-29). In a region that extends another (`extends` in game.json), a routine that fails the test on its own counts as documented when the base region has a routine of the same name that passes the whole test on its own (name, note, comments), and the routine of that name here has the same length and the same instructions with the addresses set aside, compared routine by routine, wherever it lies: operands that are addresses or labels (direct page, absolute and long operands, also of RAM, branch targets, `#&table`, `#$&table` and `#$^table`, brainlord-R7) may differ; opcodes, addressing modes and immediate constants (`#`, REP, SEP, PEA) may not. Notes are shared by name already; this covers the comments, which stay in the base: a reader of the second region has them one link away. A routine that differs from its base (another length, another constant or instruction) needs its own comments, which is where the second region is worth reading. A routine with a thin note of its own stays undocumented. It needs the base's ROM and extract, as "by twin" does: without them the rule counts nothing, and `metrics` prints why under `By twin`. It counts nothing for Named, and such a routine is never the parent of a piece.

**No chains.** A parent passes the test on its own. A unit that counts through a parent (a piece, a leaf, a record, a text) is never the parent of another: a record that only such a record refers to needs its own name and note. The one exception is the rule above, one step past a leaf or a record, and never further. Under the Documented line, `npm run metrics` prints how many units count through a parent, by rule (`through a parent: ... code pieces, ... table leaves, ... records of one table, ... texts a documented unit shows, ... records only documented data reaches, ... files of a documented file type, ... routines the same as a documented one of the base`, the rules for texts together); the report has them as `documented.through` (`parents`, `fileTypes` and `base` for the last three).

**Internal branch targets.** Name and note internal branch targets where you can; a piece of 6 instructions or fewer that only its parent reaches may rest on the parent's documentation, when that parent is fully documented. Exactly: such a code piece, which fails the test on its own, counts as documented when it lies in the span of a parent, a code unit that passes all three on its own. The span is the parent and the units right after it in the same part of blocks.json that are such pieces or data with a generated name (an inline table); any other unit, and the end of the part, ends it. Every reference to the piece or its sub-labels (call, jump, branch, table entry) must come from that span: one from elsewhere, and it needs its own name and note. Falling through from the unit before needs none. For Named such a piece counts through its code part when that part has a name of its own (Named above), not through this rule. When naming and noting every internal target would be a large amount of work for little gain, do not pad the notes and do not skip them silently: write a [concern](https://github.com/GaiaLabsDev/gaia-games/blob/main/AGENTS.md#feedback) with the counts (`npm run feedback <game> -- new concern ...`), and pause that pass until User answers.

**Stubs** (rs1-F6). A stub is a code unit of one `JML`, `JMP` or `BRL`, or of one `JSR` or `JSL` and then `RTL` or `RTS`, nothing else: the long entries (`_Far`, `_Entry`, `_Jump`) that let other banks call a routine. Its instructions decide, never its name. A stub with no part note counts as documented, with the code pieces (`through a parent: N code pieces`), when the routine it leads to is documented: that routine passes the test on its own, or counts as a piece through its parent. A stub that leads to another stub follows it to the routine at the end (`X_Far` -> `X_Entry` -> `X`), up to 4 stubs in a row. So document the routine, not each of its entries. A stub that leads to a routine that is not documented, a call that does more than return (three instructions or more), and a stub with a thin note of its own stay undocumented: repair or remove that note. A stub needs no name of its own to count, but Named counts a generated one as unnamed unless it lies in a code part with a name of its own.

The bar is high on purpose: few units of any map pass it yet. It measures that the explaining was done, not that it is right. A wrong note counts as much as a right one, so never write a note to raise the number: what you are not sure of goes into `revisit.md` ([14](14-naming-notes-docs.md#notes)). Accuracy and reviews say what is right.

To raise it, take `npm run metrics <game> <region>`:

- **Thin notes** first: units that miss nothing but the floor of their note. Read the unit again and say what the reader cannot see (14, "Notes").
- **Only the name is missing:** units with a note above the floor and their comments, but a generated name (`code_0A1234`). A rename pass with `names` documents them: the name comes from what the note says (14, "Names"). The `missing:` line says how many of the units without a name miss nothing else.
- **Undocumented, the most referenced first, then the largest:** each with its references (calls, jumps, reads and table entries from other units) and what it misses. A unit that much of the code calls or reads is the one a reader meets most. Among units referenced as often, and among those nothing refers to yet (often the files and tables of a fresh map), the largest comes first: a large file or table with no note is a few minutes of work for many bytes. A routine needs its name, its note and its comments together. The share of Documented is still counted in bytes, not weighted by references.

`metrics:check` warns when Documented goes down, and does not fail.

### Comments and operands

Two numbers of their own (blazer-R11), reported by `npm run metrics <game> <region>` and kept in the report under `documented.comments` and `documented.operands`. No milestone and no gate asks for them, and `metrics:check` does not compare them; they say how the code reads, where Named and Documented can count through a part or a twin.

- **Comments**: of all instructions of the asm, those with a comment of their own on the line (the `; {address}` tag alone is none). In a region that extends another the line adds those without a comment here whose instruction has one in the routine of the same name in the base, when that routine has the same length and the same code (the test of "Routines the same as the base" above, here for every routine of the base, documented or not): a reader finds that comment one link away. Documented counts such a routine through its twin; this number says how much of the region's own text is explained. blazer jp on 2026-12-30: `0 of 33995 instructions have a comment of their own; 1445 more (4.3 %) have none here and one in the same routine of us`.
- **Operands**: memory operands, and those of them with a name. A memory operand is the operand of an instruction that is no jump, call, branch, block move, `REP`, `SEP`, `PEA`, `PER`, `COP` or `BRK`, and no immediate (`#`) or accumulator (`A`): a number (`$16`, `$0374`, `$0016, X`, `$7E2000`), or a name the asm defines for memory (`!player_x 0374`, written `$player_x`; mnemonics.json and records.json, [06, Direct page names](06-code.md#direct-page-names)). A ROM label (``metrics:check` warns when Documented goes down, and does not fail.
table`) is none. A placeholder name counts as no name: a placeholder word with a number (`D_temp1280`, `temp_12`, `unk_3A`; `temp`, `tmp`, `unk`, `unknown`, `var`, `scratch`, `misc`, `work`) or a name that ends in an address of four to six hex digits (`buffer_7E2000`). The line gives the three parts: named, placeholder, number. Raise it with names for the RAM the code uses most; a placeholder name is no better than the number.

## Before each iteration: check the tools

gaia-games runs the tools from the `dist` folders of the local gaia-kit, so a new build there changes them under your hands. `npm start <game>` says whether that happened since the last commit of your game. Run it at the start of each session and after a break.

If the tools changed:

1. See what is new: `git -C ../gaia-kit log --oneline -15 -- packages`. Read the changed parts of the guides: a new command that replaces a script of yours, another spec format, a stricter check, other text in the extract.
2. Run the gate once **before** your next change. Differences then come from the tools and not from your work.
3. The gate passes and the SHA-1s are the same: note it in the plan and go on. Otherwise write a request, park what depends on it, and go on with the rest.

Never build gaia-kit yourself to get a change: it changes the tools for every agent. Only User does that.

## One step

1. Write the change: a spec for `blocks`, `names` or `merge`, or an edit of another database file that no command covers. Never change the database with a script of your own (see rule 1 of `@gaialabs/analysis` AGENTS.md). If no command fits: a hand edit if the file is on the [hand-edit list](https://github.com/GaiaLabsDev/gaia-games/blob/main/AGENTS.md#when-something-is-missing-or-wrong), otherwise a request.
2. Dry run, if the tool has one. Read the report.
3. Apply.
4. Run the standard gate, `npm run gate <game> <region>`, and read what `compare` shows.
5. Record result and SHA-1 in the plan.
6. `npm run commit <game> -- "<message>"`, then take the next step.

Make one kind of change per step. When the SHA-1 changes, you then know why.

## While the tools run

Watch each command and read its whole output, also when it exits with 0. These are issues:

- an error, a crash, or a warning you cannot explain;
- a result that does not fit the spec: another number of entries, a file you did not mean to change, a label that is gone;
- a dry run and the real run that differ, or two runs of the same command that do;
- behavior that differs from the guide or from `help`.

`npm run gate` in gaia-games collects the warnings of every step, also when it passes, and lists them at the end of each region by kind and key, against those of the last commit (see [Warnings](#warnings) below). For the full output of a step, run it alone (`npm test <game> <region>`, `npm run rebuild <game> <region>`). The extraction prints no progress lines; `GAIA_VERBOSE=1` brings them back.

### Warnings

Each warning has a **kind** and a **key** that stays the same from run to run:

| Kind | Printed by | Key |
|---|---|---|
| `untyped-jump-table` | the extraction: `JMP (abs,X) at X reads a table at Y that no type declares` | the table, Y |
| `string-null-slot` | the extraction: `<string type> byte .. at X has a null slot in its map` | `<string type>@X` |
| `note-bank` | `merge --check`: a part note stored in another bank file than its label's file (an error there) | the label |
| `raw-cop`, `read-width`, `direct-page`, `string-codec` | the extraction | the address, or the label |
| `moved` | the byte-exact test: files moved from their place | the files |
| `check` | `npm run check`: a region owns a file it does not have | `<region>:<file>` |
| `other` | anything else | a hash of the text |

The gate keeps them in `metrics/<game>/<region>.warnings.json`, written by `npm run commit`. A warning that is there is **known**; one that is gone is printed as `fixed` and leaves it. **A new one fails the gate**, with the command to accept it. Repair it; only when it must stay (the game does it, or the tools are wrong and a request is open), accept it with the reason:

```powershell
npm run gate <game> <region> -- --accept-warning=<kind>:<key> "<why it stays>"
```

The same option works on `npm run commit`. The reason and the date are kept, and the commit message gets a line `Accepted warning: ...` next to `Warnings: 2 untyped-jump-table, 1 note-bank (-1)`. After a change of the tools a new warning only shows as "new since the tools change", and the next commit records it as not settled, as are those recorded at the switch on 2026-12-28. `npm start <game>` counts the warnings that are not settled: each is an item of the plan. Two kinds are not in this list, because they have rules of their own: `contradictions` (a `wrong` count of `audit --sanity` that grew; `--accept-wrong`) and `metrics` (a number that went down; a `- Metrics` line of the changelog). A release stops on a warning that the list does not have.

The gate, `npm run commit`, `npm test` and `npm run snapshot` also record how long each step took, in `local/<game>/timings/`; they print nothing more. `npm run timings <game>` shows the slowest steps of the last runs. You need not read them: they are for the work on the tools ([13](13-core-changes-and-regression.md#timings)).

Look first whether your expectation was wrong: read the section of the command again, and the raw bytes. If the tool was right, correct the plan. Otherwise write a request in `local/<game>/plans/requests.md` with the command, the spec, what you expected and what happened. **Do not work around it.** Park what depends on it and go on with the rest. Stop only if nothing is left, or if data was lost.

## Standard gate

```powershell
npm run extract:lt
```
```powershell
npm run rebuild
```
```powershell
npm run names -- --check
```
```powershell
npm run merge -- --check
```

Run the first two in this order. The last two only read and can run at the same time. The step passes when all four succeed without new warnings **and** the SHA-1 is as expected. Extract and rebuild take only seconds (about 5 for Brain Lord, 7 for RS1), so run them after every change.

Run `npm test` as well at the end of a phase, and after any change of types, strings, files or layout.

## Byte-exact test

> In gaia-games this is `npm test <game> <region>`, and the exceptions of a ROM are in `regions/<region>/byteExact.json`. The names of files and commands below are those of the older baserom repositories.

**Every ROM has a test mode that rebuilds it byte for byte.** It exists for automated tests: it shows that the database describes the ROM completely and that a core change broke nothing. It is separate from the normal rebuild, which may place things freely and applies patches. Core has it as `testByteExact` (1.0.14 or later); `testPinned` in the `src/index.ts` of each repository calls it, and `npm test` runs that:

```ts
const { passed } = await testByteExact(db, { romPath: process.env.ROM_PATH, extractedPath: './extracted' });
```

It does this:

1. Load the database and set `pinnedLayout = true` in memory. `config.json` keeps the value the normal rebuild needs.
2. Rebuild `extracted/` **alone** (with exact asm where `mapping` is set, see below), without `baserom/` patches and modules, to a file of its own (`rebuilt/pinned-test.smc`).
3. Compare its SHA-1 with that of the original ROM. Print both, and exit with 1 when they differ.

A second region gets its own test, `npm run test-jp`. Extraction writes the packed files (`.packed`) and the filler (`.fill`) next to the unpacked ones, and the test rebuilds from the packed ones: set `keepPacked: true`. The files are ignored by git. If an older extract lacks them, the test says so and names the command to run.

**Do not make `extracted/` worse to pass the test.** What makes the asm readable can make exact bytes impossible: expanded dictionary words, transforms, `postProcess`, bytes shared by two blocks. For such a ROM (Illusion of Gaia, Robotrek) pass `mapping`: `testByteExact` then takes only the other files from `extracted/` and reads the asm from the ROM again, in memory, without those steps (`byteExactModule`). `mapping` holds the exceptions of the ROM, `{}` for none: header values, rewrites to leave out, and the few ranges that are kept as bytes (`rawRanges`, by block name; the block must have one part, in either form). See `BYTE_EXACT_US` in `src/index.ts` of the Illusion of Gaia and Robotrek repositories. Keep that list short and give a reason for each entry: raw ranges come back unchanged whatever the mapping says, so the test proves nothing about them.

If the test fails, these are the usual causes:

| Cause | Remedy |
|---|---|
| Packed files are stored unpacked, or our packer gives other bytes | `uncompress: false` and `keepPacked: true`, see [11](11-compression.md#setting-it). Both must also be set **when the tree is extracted**, otherwise there are no `.packed` files |
| Unused space is not mapped, so moved files fill it | Filler files of a `pinnedOnly` type, see [10](10-files-graphics-audio.md#filetypesjson) |
| A text comes back with another size | `dictionaryOrder`, `dictionaryWordStart`, raw strings, see [09](09-strings.md#dictionaries) |
| Bank mirrors or header fields | [08](08-references-and-banks.md#bank-mirrors), [12](12-header-and-checksum.md) |

A new project passes from its all-`Binary` baseline on, so add the test there and keep it passing.

`npm test` in gaia-games runs all regions. One that passed at its last commit or in a release must pass; one that never did may fail, and nobody marks that by hand.

`pinnedLayout` in `config.json` is for the normal build, never for this test, which sets it by itself. A region may have it until its pointer tables are mapped: a build that moves data which nothing refers to does not boot. Take it out then. Romancing SaGa does not fit without it (`frozen_lake_01_map`).

## Baseline gate

A stable SHA-1 proves only that the same input gives the same output. It says nothing about whether the output is a working ROM. A baseline needs all of these:

1. **Coverage.** Every byte is in a part, a file or the header. The byte-exact test names each range that differs because nothing covers it. Uncovered zeros do not show there, because the rebuilt ROM is zero in empty places too.
2. **Size** equals the size of the original.
3. **Vectors** of the rebuilt ROM are the values the header script printed. None is 0 that was not 0.
4. **Boot test** in Mesen, see [03](03-emulator-and-tracing.md#boot-test).
5. **SHA-1** is the same after a second extract and rebuild, and in plain and tagged mode.

Brain Lord's first baseline (`e81c5e5c…`) passed on SHA alone and had two separate faults: most of the ROM was not in any block and was therefore filled with zeros, and the vector labels in `config.json` did not exist, so all vectors were 0. The second fault survived even after coverage was complete, until someone checked the vectors.

## Which comparison is allowed

| Comparison | Allowed |
|---|---|
| Rebuild with an earlier rebuild, whole file or byte by byte | Yes. This is the main gate |
| The pinned test build with the original | Yes, in `npm test` only |
| Rebuild with the all-`Binary` rebuild | Yes |
| Bytes or locations of the original with the normal rebuild | No |
| Bytes of the original with a decoder under test, for example compress(expand(x)) = x | Yes. This does not involve a rebuilt ROM |

An original and its rebuild may differ for good reasons (checksum, bank mirrors, packing), and chasing those differences wastes time. If the SHA-1 of a rebuild happens to equal that of the original, note it: RS1 (`6ab826e7…`), Brain Lord (US `1398a08d…`, JP `fa656abd…`) and Terranigma reach this. It is not required of the normal rebuild, only of the [byte-exact test](#byte-exact-test).

## SHA-stable, and when that ends

As long as the layout is pinned and nothing changes size, **every** mapping change must keep the SHA-1: types, structs, strings, codecs, names, notes and scenes. A change that alters it does not reproduce the bytes, and is wrong.

Expected exceptions: header fields, a core change (see [13](13-core-changes-and-regression.md)), and placement. Write down the reason and the new SHA-1.

When you make blocks movable or change their sizes, the packer may reorder the ROM. From then on the gate is:

- the text of every label is unchanged (`blocks` checks this),
- 0 undefined references, no new reference without an `?INCLUDE` (one that had none before keeps counting as old when a cut moves it to another file), and 2-byte references still inside one bank,
- the same recorded input on the old and new build gives the same screens (`compare_runs`).

## Second region

Map one region to the end first: the base, the region that the others `extend` in `game.json` (usually us). Do not map two regions at the same time: what you learn in one you would do twice, and the second gets it wrong. Then port from the base; do not map the other region again.

`port` of gaia-analysis does the first pass and writes nothing to a map ([the command](../../../analysis/AGENTS.md#port)):

```powershell
npm run port -- --game=<game> --region=jp --out=local/<game>/specs/port-blocks.json --names=local/<game>/specs/port-names.json
```

It finds each part and file of the base in the other ROM: by its bytes, and code by its shape (the same instructions and constants, only the address operands differ) where its neighbours moved to. A part or file it does not find so, whose name the other map already has (a part, a file, a label of `names/` or a block), it looks up by that name: the same bytes there count as found, other bytes as `differs`. It prints six classes:

| Class | Means | You |
|---|---|---|
| exact | Found for certain, and the other map has raw data or a generated name there | Apply the specs it writes: `npm run blocks -- <spec> --game=<game> --region=jp --dry-run`, then without `--dry-run`; the same for `names` |
| conflict | Found, but the other map says something else (another type, another cut, another name) | One of the two maps is wrong: read both |
| differs | Not found by its bytes, but the other map has its name (placed by hand), with other bytes there; names, types and overrides inside it too | Nothing to port: read it when the difference matters, and record it in the page of differences |
| similar | Most bytes are the same where its neighbours moved | Read it: the same routine with a change, or something else |
| missing | Neither its bytes nor the same code near its neighbours | A difference of the regions, or code that moved far: record it in the page of differences |
| same | Both maps say the same | Nothing |

The spec never cuts a Code part, because a cut changes how the rest of a routine reads: such a unit is a conflict for you to read. It cuts any other part where the extract of the other region prints a label at both ends (a struct label such as `gw82_wall_spear [` counts through its name in `names/`), and the piece takes the type of the base: a Code routine out of an actor-def, a table out of raw data. A table of pointers or numbers (`&Code`, `Word`) is cut only for a unit of its own type, because what stays of it around the cut would be read as entries; the conflict says so: end the table at its last entry first. Every other conflict inside a part says why there is no cut: no label at the start or the end, with the offset. Extract the other region first (`npm run extract <game> jp`, with the line tags), or names are only listed as similar. `--diff=<file>` writes how the two ROMs differ as ranges (moved, changed, only in the base), for the site.

A script of your own may still find where something of the base sits (Brain Lord matches code by instruction patterns with `jp-crosswalk.mjs`), but it only reads, and says how sure each match is. Exact matches may go in together, through a spec. Read every other one yourself: does it do the same, and does the shared note still fit? If the routine behaves differently, it gets its own name or note. A match by position alone, such as the same entry of two tables, proves nothing: a region can have more or fewer entries. Never generate or rewrite the second region's files with a script; Brain Lord's `port-to-jp.mjs` is not the way to do it. Share what is equal (structs, RAM names, file types, groups) by spreading the first region's objects, and give each region its own baseline gate. Record the differences in one page. Afterwards run `audit --suspects`: it lists the routines that have a name of the first region and other instructions. `audit -- --game=<game> --region=jp --port=us` goes further: it also pairs `name_0A1B2C` with `name` of the base, counts the differing code twins that have no part note of this region, lists the named units without a twin, and shows per variable whether its address moved ([the command](../../../analysis/AGENTS.md#audit)). A port that kept the address suffix of the base name, or cut a routine at another place than the base, shows there.

**P1 and names that mean something else.** `npm run metrics <game> jp` counts a name as meaning something else in the base when it is code on one side and data on the other, or a routine whose instructions part from the base routine of that name (the list of `audit --suspects`). Such a routine still counts as the same when `port`'s `similar` test takes it: at least half of the base routine's bytes are the same, byte for byte, from the start of the routine of that name here (iog-F11, User decision 2026-12-29). That is the same routine with a run inserted or removed late in it, or with other addresses; a run inserted near the start shifts everything after it, and stays a conflict. Metrics prints `Shares N names with us; 0 mean something else there (1 the same through Similar)`, the P1 line says the same, and the list "The same routine through port's Similar" names each with where it parts and the share. Read them as you read a `similar` of `port`; record a real difference in the page of differences. A conflict that remains: rename the routine, or write a part note in this region that says what differs (it then leaves both lists).

**P1 and differing twins** (blazer-R13, User decision 2026-12-30). P1 also asks that every code twin that differs from the base is explained. The twins are those of `audit --port=<base>`: a routine here paired with the base routine of the same name, or of the same name without its address suffix (`StepRight_009000` and `StepRight`), whose instructions differ once addresses, labels and memory names are taken out. A twin is explained by a part note of this region that says what differs, or by its name (or that of its twin) as a word in `local/<game>/plans/` (any `.md` below it, except `audit/` and `archive/`) or in `games/<game>/docs/`, such as a line of the page of differences. This holds also for a twin that `similar` takes. Metrics prints `...; N differing code twin(s) without a note of this region or a mention in the plans or docs` and lists them under that title; the P1 line names the first five and `npm run audit -- --port=<base>`, which lists all with where they part. `local/` is not in the repository: a run without the plans folder (CI, another `GAIA_LOCAL`) does not check this, and the P1 line says `differing code twins not checked (no local plans folder)`; such a rung counts as not known, never as failed.

## Final checklist

- [ ] Coverage complete, no `Binary` part left without a reason
- [ ] `audit --sanity`: every `wrong` count is 0, every `read` place is settled or has a note
- [ ] The five questions of [Check yourself](#check-yourself) answered in the plan
- [ ] `npm test` passes: byte-exact
- [ ] 0 undefined references, no unknown opcodes, no stray `BRK`/`COP`/`WDM`/`STP`
- [ ] M/X and data bank correct at entry points reached through tables
- [ ] Bank numbers in code are references
- [ ] Every compressed class identified, round trip proven
- [ ] Every scene in `groups.json` has an id, and blocks and files are assigned to scenes
- [ ] ROM boots; main areas, menus, battle, saving and sound spot-checked
- [ ] Main labels named, every file has a header note
- [ ] Open questions listed
