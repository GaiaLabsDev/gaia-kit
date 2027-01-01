# Changes for mapping agents

What changed in the tools that an agent who maps a game should know, newest first. `npm start <game>` in gaia-games prints the entries that are newer than the tools of the game's last commit, and names the game's own requests that an entry answers.

This is not the release changelog (`CHANGELOG.md`): an entry is written in the commit that makes the change, so it is here as soon as User builds the tools, before any release. Format of an entry: AGENTS.md of gaia-kit, "Requests".

## 2027-01-01 · metrics
**The bytes of a lump count as not verified** (User decision 2027-01-01). A lump is a stored file that is probably several things (the entry below): one pointer to its start proves nothing about where it ends. So Accuracy goes down where a region has lumps: brainlord us from 98.9 to 61.6 %, evermore us from 88.1 to 57.5 %, rs1 jp from 96.1 to 88.9 %, terranigma eu from 93.5 to 86.9 %, the others by less than one point. The reports are measured again with the release, so no step of yours is refused for it. To get the bytes back: cut the file where the references land (`blocks`, `file-tail`), give a table of palettes `"colors": <colours of one palette>` in its `bgr555` view, or record a verified review when code takes slices of one sheet. Settle the largest first; the list `Lumps:` of `metrics` has them in that order with why. Core guide 10, "Lumps".
Run: `npm run metrics <game> <region>`. Expect: the line `Lumps` ends with "They count as not verified", and Accuracy is that much lower than before.

## 2026-12-31 · metrics, render, views
`metrics` lists **Lumps**: stored (not packed) files that are probably several things in one range. Two signs: a file that reads as `Palette` and is longer than 512 bytes, and a file that references land inside (`@file+$800`, or a name of the map in its range). They are a warning and still count as verified; a later version counts them as not verified. Cut such a file (`blocks`, `file-tail`), give a table of palettes `"colors": <colours of one palette>` in its `bgr555` view, or record a review when code takes slices of one sheet. Two view parameters are new, and need the core release after 1.6.0: `colors` of `bgr555`, and `palette` with `row` of `snes-planar`, which say where the colours of a sheet are that no scene loads; `render` uses them when the call has no `--palette`. Core guide 10, "Views" and "Lumps".
Run: `npm run metrics <game> <region>`. Expect: a line `Lumps  <n>  stored files that are probably several things ...` and the list `Lumps:` with each file and why, or neither when the region has none (iog us has 2, rs1 jp 13).

## 2026-12-31 · scenes
The map viewer opens a game at one of three levels, and each follows from the map: nothing, each file with a view alone, or scenes (guide 20, "What a game needs for the map viewer"). For a scenes export, two things are new: a display step may carry `after`, a label to go on behind once the script has ended (a game that writes that jump before the loads of the scene itself), and a display may say `swapped` (the game shows layer 2 on BG1).
Run: nothing, unless you write or change `types/scenes.mjs`; then `npm run test:check` in gaia-games. Expect: `test/scenes.test.mjs` passes.

## 2026-12-30 · terranigma-R22 · names
`names` renames a file of files.json by its name: `old` is its key in files.json and `address` its start, also for a file that the extract prints only with an offset (`@packed_33DEB2+100`) or not at all (fillers). Before, it refused them with "old label '...' is not defined in extracted/". The key, its block note, labels.json values and every mention follow, the old name goes to aliases.json, and no names entry is added. gaia-analysis AGENTS.md, names.
Run: `npm run names -- <spec> --game=terranigma --region=eu --dry-run` with `[{ "address": 4063232, "old": "filler_3E0000", "new": "unused_space_3E0000" }]`. Expect: `rename files.json   4063232  filler_3E0000 -> unused_space_3E0000`, with files.json and blockNotes/bank3E.json among the files that change; the gate stays byte-exact.

## 2026-12-30 · dkc-F12 · labels.json
A labels.json value `"$XX"` or `""` on an absolute operand (`LDA $A0A8,Y`) now gives the label at the operand's own address in bank XX (or in the bank of the code), as core guide 08 says. Before, it printed the start of that bank (`LDA $&chunk_360000.binary_360000,Y`) and the rebuild wrote `00 00`. Any mirror of the bank works (`"$36"`, `"$B6"`, `"$F6"`). On 2026-12-30 no extract of the 14 regions with such values changed and every byte-exact result stayed as it was, so nothing to redo; a literal label (`"&byte_36A0A8"`) still works. Core guide 08, labels.json.
Run: give the operand of an absolute instruction `"$XX"` in labels.json, then `npm run gate <game> <region>`. Expect: `LDA $&<label at XX:address>,Y` in the extract and the byte-exact test passes (dkc us, `"3580007": "$F6"`: `LDA $&byte_36A0A8, Y`).

## 2026-12-30 · brainlord-R7, terranigma-F12 · metrics
Documented: a routine of a second region that is the same as a documented routine of the base now counts also when its immediate operands are labels in the form `#$&label` and `#$^label` (`LDA #$&loc_02D95D`): only one byte of such an operand was set aside before, so such routines counted as different. `port` sets both bytes aside too. And a record that only documented data reaches keeps counting through it when it gets a name of its own (User decision 2026-12-30): naming a record never lowers Documented. Core guide 04, Documented.
Run: `npm run metrics <game> <region>`. Expect: more `routines the same as a documented one of the base` and `records only documented data reaches` under Documented; measured on 2026-12-30, numbers only up: brainlord jp Documented 85.6 to 88.0 % (371 units), brainlord us 94.1 to 94.3 % (63), blazer jp 48.6 to 48.8 % (15), iog jp 30 units, iog us 22, robotrek us 5, terranigma eu 5, rs1 jp 4; the others do not change.

## 2026-12-30 · show, refs
Two read-only commands answer what scripts of your own did so far: `npm run show <game> <region> <target>` prints the part that holds a label, a file offset or a CPU address, with its block and part notes, as the extract has it (the offline twin of GaiaMesen's `get_gaia_asm`); `npm run refs <game> <region> <target>` lists who refers to a label, an offset or a range, and every line that reads or writes a RAM name or address; `--raw` adds pointers that are not linked yet, as candidates to read. `npm start <game>` names the scripts of yours they replace: use the command, and move the script to `scripts/retired/`. gaia-analysis AGENTS.md, show and refs.
Run: `npm run show <game> <region> <a label you work on> -- --refs`, then `npm run refs <game> <region> <the largest entry under "nothing refers to"> -- --raw`. Expect: the part with its notes, and the places that may point at the entry.

## 2026-12-30 · blazer-R11 · metrics
`npm run metrics` prints two numbers of their own, which no milestone and no gate asks for: `Comments`, the instructions with a comment of their own, and in a second region those with one only in the same routine of the base; `Operands`, the memory operands with a name, a placeholder name (`D_temp1280`, a name ending in an address) or a number. The report keeps them in `documented.comments` and `documented.operands` (needs the gaia-games schema of the same date). Documented for code alone was already there: the `by part:` line. Core guide 04, Comments and operands.
Run: `npm run metrics <game> <region>`. Expect: the lines `Comments` and `Operands` below Named; on 2026-12-30 blazer jp `0 of 33995 instructions have a comment of their own; 1445 more (4.3 %) ... in the same routine of us` and Operands 32.7 %, rs1 jp Operands 39.0 % with 3282 placeholder names, terranigma eu 3.3 %.

## 2026-12-30 · blazer-R10, terranigma-F14 · metrics
Named no longer counts a label through a part of blocks.json that is a whole bank (D10, User decision 2026-12-30): 32 KB or more in a LoROM game, 64 KB or more in a HiROM game, for Code parts (terranigma-F9) and data parts (N2, N3) alike. No region had such a part with credit on 2026-12-30, so no number changes now; cut a bank into routines and tables before you name it. In a region that extends another, a name of the base with this region's own address added (`cm_npc_master_record_00741C` for `cm_npc_master_record`) counts as generated for Named (User decision 2026-12-30), as a label and as a part name, so labels inside such a part lose their credit too; Documented keeps it as a name. The Named line says how many (`documented.named.baseAddress`, needs the gaia-games schema of the same date). Core guide 04, Named.
Run: `npm run metrics <game> <region>` in a second region. Expect: on the Named line `N count as unnamed because they are a name of <base> with this region's address added`; blazer jp on 2026-12-30: Named 67.1 % to 39.9 % (770 such names, and 944 labels inside parts with such a name). Give them the base name (`names`) where the unit is the same.

## 2026-12-30 · blazer-R13 · metrics
P1 Ported also asks that every code twin that differs from the base is explained (User decision 2026-12-30): by a part note of this region, or by its name or its twin's as a word in `local/<game>/plans/**/*.md` (not `audit/`, `archive/`) or `games/<game>/docs/`. The twins are those of `audit --port=<base>`, also a twin that port's Similar takes. New report fields `agreement.unexplained` and `lists.unexplainedTwins` (needs the gaia-games schema of the same date). Without a plans folder (CI) the count is null and P1 counts as not known, not failed. On 2026-12-30 blazer jp (24 twins) and iog jp (3) fall from P1 to M0; brainlord jp, terranigma jp and robotrek jp keep their rung. Core guide 04, Second region.
Run: `npm run metrics <game> <region>` for a region that extends another. Expect: `; N differing code twin(s) without a note of this region or a mention in the plans or docs` and the list; settle each with a part note (`merge`) or a line in the page of differences, then the P1 line says `every differing code twin explained`.

## 2026-12-30 · blazer-R13 · audit
Three options of `audit` take over the auditor's scripts (`audit-counts.ts`, `audit-sample.ts`, `audit-port-compare.ts` in local/<game>/scripts), with the same output: `--counts` (memory operands by kind: real name, placeholder, bare direct page, absolute, `$00xx,X`, long; comments; note shapes that 5 or more units share), `--sample=<seed> [--sheet=<path>]` (a seeded draw by strata, weighted by lines), and `--port=<base>` (each named unit against its twin in the base, by name or by the name without its address suffix; what differs, what has no twin, which variables moved), which also says how many differing code twins have no part note of this region. Read-only; nothing in the map, the extract or the metrics changes. The local copies of the scripts can go. analysis AGENTS.md (audit), core guide 04 (Second region), guide 18 (Audits).
Run: `npm run audit -- --game=<game> --region=jp --port=us` in a region that extends another, both extracted. Expect: `# Port compare jp against us`, the line `Twin in us by name or stem: ...` and `Differing code twins without a part note of jp: N of M`; blazer jp on 2026-12-30: 1,121 the same, 116 differ, 164 without a twin, 92 of 97 differing code twins without a note.

## 2026-12-30 · blazer-R12 · audit
`audit --sanity` has a new `read` check, `note-address`: each note that states a RAM address (`$0486`, `$7E0486`, `dp$38`) that the code below it does not use, with the addresses. A `$XXXX` counts only when a define of the extract or `mnemonics.json` of a region of the game names it; immediates, `bit`/`flag` values, counts of bytes, registers, ROM addresses and the notes of data units are left out. Notes are shared: name the variable, not its address (User decision 2026-12-30, core guide 14, Notes). It is a `read` count: the milestones and `npm run commit` do not read it.
Run: `npm run audit -- --sanity --game=blazer --region=jp`. Expect: `note-address` with about 180 notes, such as `DmaOamBuffer: note states $0486` and `Cop3B_JumpIfSwitchSetElseHold: note states dp$38`; blazer us about 75, notes that name a variable of other code.

## 2026-12-30 · bundles
`trace`, `census` and `bundles` leave out what a segment with the taint `script` or `cpuState` ran first, as they do for `memoryWrite`. GaiaMesen 0.10.1 sets these taints while a Lua script is loaded and after `set_cpu_state`; before, the kit took such segments as play.
Run: `npm run bundles <game> <region>` with a bundle that loaded a warp recipe. Expect: `Left out what N of M segment(s) with a taint (script)`.

## 2026-12-29 · scenes
A game's code module may export `scenes`: what its scene scripts load and tell the PPU, for the map viewer and the explorer (guide 20, Scenes). iog, blazer and robotrek have it in `types/scenes.mjs`. It changes nothing that is extracted or built. The file names scene commands and tables of the map: when you rename one of them, change it there in the same commit.
Run: `npm run test:check` in gaia-games after such a rename. Expect: `test/scenes.test.mjs` passes; it fails with the name that the map no longer has.

## 2026-12-29 · iog-F14 · metrics
Documented (D2) follows a `chain` of files.json as Accuracy does: a file counts through the note of its file type when a documented unit refers to it, or to a file before it in the same chain. Before, only the file the loader names counted (iog us: sfx00 of the 60 sfx, the others stayed undocumented). Nothing in the map changes: no new field, no effect on extract or rebuild. Core guide 04 (Documented) and 10 (Chains); guide 10 no longer says that iog's sfx records are plain files.
Run: `npm run metrics <game> <region>` in a region with a chain whose first file a documented routine names. Expect: `files of a documented file type` and the files share of `by part:` go up by the files behind it; iog us: Documented 83.5 % to 91.2 %, files 86.8 % to 96.9 % (59 more files through their file type).

## 2026-12-29 · iog-F11 · metrics
P1 Ported no longer fails on a routine of the base's name whose instructions part from the base routine when `port`'s Similar test takes it: at least half of the base routine's bytes the same, from the start of the routine here (a run inserted or removed late in it, as iog jp's OpenInventoryScreen lacks two STX at its close). Such a routine is no longer counted in "mean something else", but in `agreement.similar` and `lists.similarToBase` (needs the gaia-games schema of the same date), and the P1 line says `(N the same through Similar)`. Code against data, and a routine below half, still count as conflicts. Core guide 04, Second region.
Run: `npm run metrics <game> <region>` for a region that extends another. Expect: `Shares N names with <base>; M mean something else there (K the same through Similar)` and the list "The same routine through port's Similar"; iog jp: 0 mean something else, 1 the same through Similar (OpenInventoryScreen).

## 2026-12-29 · brainlord-F18 · metrics
`npm run metrics <game> <region> -- --unnamed` lists the labels Named counts as unnamed, grouped by the part of blocks.json that holds them (the asm file when no part does), the part with the most first: its offset, how many, the references to them and the three most referenced (`--top=N` for more parts). It uses the count of Named, so the groups add up to its unnamed labels; `audit --unnamed` still lists every generated name, also those that count through their part. The Named line says in how many parts they lie. The report keeps the first 100 in `lists.unnamed` and the number in `documented.named.parts` (needs the gaia-games schema of the same date). Core guide 04, Named.
Run: `npm run metrics <game> <region> -- --unnamed`. Expect: "Unnamed, by part" with the parts to name first; brainlord us on 2026-12-29: 193 labels in 72 parts, instrument_zone_04955E with 71.

## 2026-12-29 · iog-F12 · merge
A part note stored in another bank file than the bank its file resolves to (`merge --check`: `stored in bank09 but <file> resolves to bank00`, gate warning `note-bank`) moves to the bank of its file when a `merge` spec gives it, also with the same text. Before, merge kept the old bank and wrote nothing, and `--prune` refused the key, because it is no orphan. merge prints `<file>: part note 'X' moves from bank09 to bank00, the bank of its file`, counts it as `~1`, and the dry run lists both bank files.
Run: `npm run merge -- <spec.json> --dry-run` with `{ "<file>": { "partNotes": { "X": "<its text>" } } }` for each `note-bank` warning, then without `--dry-run`, then `merge --check`. Expect: the move line and `parts +0 ~1`; after it the error is gone.

## 2026-12-29 · GaiaMesen 0.10.0 · npm start, guide 03
GaiaMesen 0.10.0 adds playthrough mapping: `mapping_session` records a play into a `.gmap` bundle, and `load_mapping_bundle`, `get_segment_facts`, `merge_mapping_bundles` and `get_naming_candidates` read bundles. `npm start <game>` now asks for `serverVersion` 0.10.0 or later, names `mapping_session` under M3 and `get_naming_candidates` under M7. Core guide 03 has the steps ("Playthrough mapping"), where to download the server ([releases](https://github.com/GaiaLabsDev/GaiaMesen/releases/latest), which zip for which system) and how to see whether yours is the newest ("Check it").
Run: `get_capabilities` and compare `serverVersion` with the latest release. Expect: 0.10.0 or later, and `mapping_session` in your tool list; older, tell User the two versions and go on with the tools you have.

## 2026-12-29 · metrics (placeholder names)
The placeholder words of tools and older maps are generated again for Named and Documented (User decision): `func_`, `sub_`, `unk_` (also `unk18_`), `data_`, `label_`, `lbl_` and `loc_`, followed by an address, are no name of their own, and neither is a part named so (the labels inside it count through no named part). Other words that are no type (`anim_`, `frames_`, `choice_table_`) still count. Core guide 04, Named.
Run: `npm run metrics <game> <region>`. Expect: Named a little lower where parts or labels are called `func_`, `sub_` or `unkNN_` (iog us, rs1 jp); rename them after what they do.

## 2026-12-29 · metrics
The "same 6 words" rule of Documented no longer compares the notes of files of files.json (D4, User decision 2026-12-29): files of one format may have notes that begin alike. Their notes still need 15 words, 5 of their own and no placeholder. Notes of units and parts are compared among themselves as before (core guide 04, "Documented").
Run: `npm run metrics <game> <region>`. Expect: files whose block notes were listed as "one of N that begin ..." count as documented; a part note listed so stays.

## 2026-12-29 · metrics
In a region that extends another, a routine counts as documented when it is the same as a routine of the base that is documented on its own (D3, User decision 2026-12-29): the same name, the same length, and the same instructions with the addresses set aside (opcodes, modes and immediate constants the same; address and label operands, direct page and branch targets among them, may differ), compared routine by routine wherever it lies. Notes are shared by name; this covers the comments, which stay in the base. A routine that differs from its base still needs its own comments. Needs the base's ROM and extract, as "by twin" (core guide 04, "Documented").
Run: `npm run metrics <game> <second region>`. Expect: "through a parent: ... routines the same as a documented one of the base"; what is left of the code is what differs from the base.

## 2026-12-29 · metrics, json
A file of files.json counts as documented through its file type (D2, User decision 2026-12-29): when the type in fileTypes.json has a `note` above the floor of a part note (15 words, 5 of their own, no placeholder; not compared by the "same 6 words" rule), reads as no `Binary`, and a documented unit (its table, its loader) refers to the file. The file needs no name or note of its own then; one with a thin note of its own stays undocumented. `json` sets the note: `{ "file": "fileTypes", "path": ["<type>", "note"], "set": "..." }`; core ignores it. `metrics` counts such files under "through a parent: ... files of a documented file type" (core guide 04, "Documented"; guide 10, "fileTypes.json").
Run: `npm run json -- <spec.json> --game=<id> --region=<region>` with a note on your largest file type, then `npm run metrics <game> <region>`. Expect: the files of that type that a documented table or loader reaches leave the undocumented list; `by part:` files goes up.

## 2026-12-29 · metrics
Documented is also shown in three parts (D1, User decision 2026-12-29; iog-F10): `npm run metrics` prints `by part: code N % (a of b bytes), data N % (...), files N % (...)` under the Documented line, and the report has `documented.parts` with `code`, `data` (without files) and `files`. The total and the gate line do not change.
Run: `npm run metrics <game> <region>`. Expect: the `by part:` line; work on the part your plan is on.

## 2026-12-29 · metrics
A name is generated only when it is a type name and an address (N4, User decisions 2026-12-29), for Named and Documented: core's types (`code_`, `loc_`, `binary_`, `word_`, `tilemap_`, `sound_program_`, ...), the types and structs of the game as core writes them for a label and in snake case (`actor_header_`, `sprite_frame_`, `dialogstring_`), `chunk_`, and any list form, whatever its word (`addr_list_`, `code_list_`): a list carries unknown information. A name with words of its own that keeps its address (`gv_npc_lisa_text_01D4D0`, `door_script_01A3F0`) is a name of its own: it counts as named and passes the name test of Documented. `audit --unnamed` still lists such names (core guide 04, "Mapped, accuracy, named"; guide 14, "Names").
Run: `npm run metrics <game> <region>`. Expect: Named up by your names that keep their address; a code part with such a name now names its labels.

## 2026-12-29 · metrics
Named counts code labels inside an explained data part (N3, User decision 2026-12-29): a code label with a generated name that starts inside a part whose type is not `Code` counts as named when the part's own label has a name of its own and a note above the floor, as script code embedded in script data (iog). Named only: Documented still asks that code for its own name, note and comments.
Run: `npm run metrics <game> <region>`. Expect: Named up by the code labels inside your explained script data.

## 2026-12-29 · metrics
Named counts the records inside a named data part by the part's name alone (N2, User decision 2026-12-29): a label with a generated name, no code label, that starts inside a part of blocks.json whose type is not `Code` counts as named when the part's own label has a name of its own. The note above the floor is no longer asked for Named; Documented still asks it for such a leaf (blazer-F4). So for tables the lever for Named is the name of the part (core guide 04, "Mapped, accuracy, named").
Run: `npm run metrics <game> <region>`. Expect: Named up by the records of your named data parts that have no note yet; Documented unchanged.

## 2026-12-29 · terranigma-F8, rs1-F7, terranigma-F10 · merge, review
`merge` refuses a spec whose note or comment holds the path a shell puts in place of `$0` (`/usr/bin/bash000` for `$0000`), and so does `review --verified`: inside double quotes (`node -e "..."`) bash eats every `$` name, and the note loses its addresses without a word. Write notes in a `.json` spec file or a `.mjs` script. Core guide 14, "Notes". Guide 04 also says to read the filler list of `npm run metrics` before a commit with a `Checked filler:` note: a trace may have read a byte of it.
Run: `git grep -n /usr/bin/ -- local/<game>/notes local/<game>/db-*` in gaia-games. Expect: nothing; repair each note it finds with `merge` (its $ signs are gone too).

## 2026-12-29 · terranigma-R21 · json, blocks
A `json` operation that gives a file type the extension of another type is refused, before the byte-exact test: `fileTypes: PackedTilemap and PackedScreenMap have the same extension 'lzs': a rebuild reads every .lzs file as PackedScreenMap, so the files of PackedTilemap lose their place ...`. Before, the dry run only failed the byte-exact test with `Unable to match 1 files: ... rules: pinned layout`, as if the layout had moved. Core guide 10, "fileTypes.json".
Run: the dry run of a `json` op that adds a file type with an extension that another type has (`lzs` in terranigma). Expect: that error; with an extension no type has, the dry run passes.

## 2026-12-29 · terranigma-R19 · view
The view codec `sprite-frames` has a parameter `frames`: the number of words at the end of the sheet's table that lead to frames, not animations (0). Terranigma's PackedActor sheets end their table with such a word; in one of them (packed_0D51B1) the frame stands in front of the frames of the animations, and without the parameter the codec read it as an animation and stopped. Core guide 10, "Views".
Run: the view `{ "codec": "sprite-frames", "head": 16, "frames": 1 }` on the PackedActor type, then `npm test terranigma eu`. Expect: all PackedActor files read, packed_0D51B1 too, with no "the frame at 216 leads to 2064".

## 2026-12-29 · evermore-R17, terranigma-R20 · metrics
Mapped counts what the extract prints. An entry of types.json ends where the extract ends it: at a routine whose label the extract prints inside it, not only at the next entry or name. Code after a `Byte`, `Word` or `Binary` table in a Code part (an RTS, a small table, then a routine that a JSR enters) counts as code again, and a trace that ran it is no longer left out of Reads (mariokart-F10, terranigma-F11). The target of a member type with a `target` (`ScriptCallBack16` and its `Script`) inside `Binary` counts by that type when its label is generated (`script_12BF7C`): a types.json entry that only repeats what the member type infers can go without a drop in Mapped. A target with a name of its own still needs its entry. The report lists these ranges in `lists.extractTypes`. The `left out` line of Reads now says which kind of byte stopped the trace (not printed as instructions, or in an entry that counts as raw) and names its entry. Measured: evermore us 95.5 % to 95.7 %, terranigma eu, mariokart us, iog us and blazer us in the hand-over.
Run: `npm run metrics <game> <region>`. Expect: no `left out` trace whose first byte is an instruction of the extract; Code entries of types.json that you added only to end a data entry change nothing (evermore: the 17 Script entries of specs/r16-retest.json can go, Binary stays the same).

## 2026-12-29 · terranigma-F9 · metrics
Named counts the labels inside a named code part (User decision 2026-12-29): a top-level label with a generated name (`code_0A1234`, or a data label such as `word_0A1240`) that starts inside a part of blocks.json whose type is `Code` counts as named through that part when the part's own label has a name of its own. No note is asked, and a label that code outside the part calls counts as well. Data parts keep the rule of blazer-F4 (a name and a note above the floor). Documented does not change. So in code the lever for Named is the name of the part: a code part named `code_0A1234` gives its labels nothing, one named after what its code does gives all of them (core guide 04, "Mapped, accuracy, named"; guide 14, "Names"). Measured on the maps of dev: demonscrest us 14.5 -> 23.9 %, iog us 72.6 -> 74.6 %, iog jp 68.2 -> 70.5 %, terranigma eu 5.2 -> 5.6 %, blazer us 99.4 -> 99.9 %.
Run: `npm run metrics <game> <region>`. Expect: Named up by the labels inside your named code parts. `audit --unnamed` still lists them: name one only when it is an entry that others call and you know what it does.

## 2026-12-28 · gate, commit, start (gaia-games)
The gate fails on a new warning. It lists the warnings of each region at its end, each with a kind and a key (`untyped-jump-table:008485`, `note-bank:FadeIn`), against `metrics/<game>/<region>.warnings.json` of the last commit: `known`, `fixed` (gone, it leaves the list), `NEW` (fails, with the command to accept it), or "new since the tools change" (does not fail; the next commit records it). Accept one that must stay with `npm run gate <game> <region> -- --accept-warning=<kind>:<key> "<why>"`, or the same option on `npm run commit`. `npm run commit` writes the lists, prints the count of each kind and its change, and adds `Warnings: ... (+/-)` to the message. `npm start <game>` says how many are not settled: those recorded at the switch on 2026-12-28 are, and each is an item of the plan. After a change of the tools, a `wrong` count of `audit --sanity` that grew no longer says "your step added contradictions". Core guide 04, "Warnings".
Run: `npm run gate <game> <region>`. Expect: the list at the end of each region, "not settled" for each warning recorded at the switch; repair them, or accept each with its reason.

## 2026-12-28 · merge --check
A part note stored in another bank file than the file of its label (`! partNotes bank09 'X': stored in bank09 but <file> resolves to bank00`) is an error of `merge --check` now, not a warning: the engine looks a note up in the bank of its file and never finds it there. `merge --check` exits 1 on it, and the gate counts it as a warning of kind `note-bank` (gaia-games AGENTS.md, "The loop"): one that was there at the switch is recorded, a new one fails the gate until it is moved or accepted.
Run: `npm run merge -- --check --game=<game> --region=<region>`. Expect: such a note under `Errors`; give the note in a `merge` spec for its file, with its text: merge moves it to that bank (since 2026-12-29, iog-F12; `--prune` does not take it).

## 2026-12-28 · extract, byte-exact test
The extraction no longer prints its progress lines (`analyzeAndResolve started`, `createChunkFilesFromDatabase`, `Re-read N parts for records ...`, `stale files removed: 0` and the like); `GAIA_VERBOSE=1` brings them back. A count of stale files above 0 still prints. A warning of the extraction, such as `JMP (abs,X) at ... reads a table at ... that no type declares`, prints once per test: the second read of the byte-exact test, of the same ROM with the same map, no longer repeats it. What is left on the console of `npm run extract` and `npm test` is the warnings and the result.
Run: `npm test <game> <region>`. Expect: each warning once, and no progress lines; with `GAIA_VERBOSE=1` in the environment, the progress lines as before.

## 2026-12-28 · demonscrest-F6, dkc-F5 · json, blocks
`binaryCallTargets` of config.json is set with `json` (`{ "file": "config", "path": ["binaryCallTargets"], "set": "label" }`), or as a `json` operation of a `blocks` spec; the rest of config.json stays a hand edit. The dry run of any change, `json` or `blocks`, lists the labels that code calls and that print as hex after it and did not before (what `audit --sanity` counts as `called-hex`): `N label(s) that code calls or jumps to print as hex after the change (audit --sanity: called-hex, wrong): code_0011C7 in binary_0011BF (JSR in code_000BED); ...`. So the switch in a map that has code is one planned step: dry-run it alone, read the list, then put it into a `blocks` spec with a split and a `type` Code for each helper (core guide 06, "Switch binaryCallTargets in a map"; guide 01). The same guide section says to type a called target by cutting at its real start, not by typing the whole `Binary` part (dkc-F5).
Run: `npm run json -- <spec.json> --dry-run` with that one operation, in a region without the setting. Expect: the list of called-hex the switch makes; none once they are typed in the same spec.

## 2026-12-28 · dkc-F6 · blocks
A `split-part` that names a new part otherwise than the generated label at its offset (`binary_398582` at `code_398582`) still fails the dry run with "N label(s) disappear", and now also says why and what to do: `'code_398582' disappears: the part 'binary_398582' now starts at 398582 and N reference(s) use 'code_398582'. A cut at a label must keep the label's name: name the new part 'code_398582' and type it Code ...`. A spec that also changes types, overrides or copdef, where generated labels may come and go, used to lose such a label without a word: it gets the same line as a warning. Core guide 06, "Settle the errors of a census".
Run: a dry run of such a split. Expect: the line for each label, with the part, its references and the name to give it (75 references for `code_398582` in dkc us).

## 2026-12-28 · dkc-F3 · audit, census
`audit` and `census` say when the extract is older than the map: a file of `regions/<region>/` or `notes/<region>/` changed after the extraction began (`.extract-state.json`), as after a `blocks`, `names` or `merge` step. `audit` prints it before and after its report: `! local/<game>/extracted/<region>/ is older than the map: games/<game>/regions/<region>/blocks.json changed at ..., the extract was made at ... (UTC). This audit reads the old extract, not the map as it is now. Run npm run extract <game> <region> first.` The report itself is unchanged.
Run: `npm run blocks -- <spec.json>`, then `npm run audit -- --sanity` before `npm run extract`. Expect: the warning; after `npm run extract`, none.

## 2026-12-28 · dkc-F2 · census
`census --resolve` leaves out the `Binary` types of its passes that nothing refers to any more: an entry for a label that misread code referred to, once that code is `Binary` too, only cut data into raw pieces (`orphan-types` of `audit --sanity`). They go in up to three rounds, each checked by an extraction and the byte-exact test, which must give what it gave with them (also when the test does not pass yet, or the passes run out). Measured on the first log of each game, from its set-up map: dkc us 24,037 types entries (23,997 Binary) -> 120 (80), raw blocks 14,418 -> 328; mariokart us 2,001 (1,975) -> 156 (130), raw blocks 1,386 -> 212; demonscrest us 7,142 (7,083) -> 388 (329), raw blocks 5,020 -> 375, where the passes ran out (30) before the test passed. Core guide 06, "Settle the errors of a census".
Run: `census <log> --out=<spec.json> --resolve` on your next log. Expect: `N Binary type(s) of the passes left out: nothing refers to their labels any more`, and no `orphan-types` from the spec in `audit --sanity`.

## 2026-12-28 · harvestmoon-F10, terranigma-F7 · milestones, trace
M4's vectors are now only those the CPU takes in this game (core guide 12, "Vectors"): the reset vector, and each vector whose target a trace entered. `npm run trace` keeps that as `entered`: the offsets where the log's entry point flag says a call or an interrupt entered code (needs gaia-games schema/v1 with `entered`). For a trace without it, a native vector counts when its target ran and is no `RTI`, an emulation vector never, an ABORT vector never. A filler vector stays an integer, also when it points at the last `RTI` of another handler; a used vector inside a routine gets its label from a `types.json` entry (guide 12). Measured on all regions: terranigma eu M3 -> M4 (`emulationCop` `$A000` no longer listed); mariokart us lists `nativeNmi`, `nativeIrq`, `emulationReset` under M4, no longer `emulationCop` `$8009`, which ran as the middle of other code; no other rung changes (iog not measured: its regions/<r>/mapping.json is unknown to core on dev).
Run: `npm run trace` again from each log you kept (`local/<game>/mesen/raw/*.cdl`), then `npm run metrics <game> <region>`. Expect: the trace file has `entered`; under M4 `vectors still numbers` lists only handlers the game has.

## 2026-12-28 · mariokart-F8 · milestones
M3 Traced counts the code bytes the kept logs ran, whether or not the map types them yet: a region with an all-`Binary` map and a trace passes M3, and M4 shows the executed bytes outside Code. Its line reads `2 trace(s), 26,965 code bytes ran, 0 mapped bytes verified by a trace`. M4 no longer says "no trace yet" when traces exist: `no trace kept yet (npm run trace)`, or `<n> trace(s), 0 code bytes ran`. Measured on all regions: mariokart us M2 -> M3; no other rung changes (iog not measured: its regions/<r>/mapping.json is unknown to core on dev).
Run: `npm run metrics <game> <region>`. Expect: the `Milestone` line counts the code bytes that ran under M3.

## 2026-12-28 · playthrough mapping · trace, census, bundles
`trace` and `census` take a GaiaMesen playthrough mapping bundle (`.gmap`) where they take a CDLv2: its session log, less what segments with a taint (cheats, a memory write, the debugger, a BRK or code over data) were the first to run or read. `trace` checks the bundle's ROM by SHA-1 and needs no `--what` for a bundle. `census` keeps a label at each ROM pointer table an indirect jump of the session read through. New read-only `bundles <file.gmap or folder>...`: sessions, segments, taints, bytes of code and the moments (segment labels) they saw; `--help-wanted` lists the Code parts that no trace and no bundle ran, the largest first. Bundles come from GaiaMesen (players, on by default, and the server's `mapping_session`), per the game's mapping pack in gaia-games (`games/<game>/regions/<region>/mapping.json`); they land in `local/<game>/sessions/`. A game without a pack is recorded too (segments every few minutes); `bundles` then lists its scene variable candidates with their mnemonics names, to start its pack from.
Run: `npm run trace <game> <region> -- local/<game>/sessions/<file>.gmap`, and `bundles local/<game>/sessions --help-wanted`. Expect: a trace with the session in `what`; a list of Code parts nothing ran.

## 2026-12-28 · milestones · metrics, npm start, npm run milestone
Every region has a milestone: one ladder from M0 Set up to M9 Finished (P1 Ported and P2 Differences for a region that extends another), each rung with a check that the tools measure (core guide 04, "Order of work"). `metrics` keeps it in the report as `milestone` and prints it as the line `Milestone`: the rung reached, since when, and the next rung with its current number, such as `next M4 Code reached: 48,210 executed bytes outside Code`. M4 is new: every byte a trace ran must be in a `Code` part, the vectors in config.json must be labels, `called-hex` 0. The order changed: a log (M3) comes before any static typing of code, also of the boot code. M1 Boots, M2 Researched, P2 and M9 are recorded with their evidence: `npm run milestone <game> <region> boots -- --evidence="<what you saw, the screenshot path>"`; the evidence stays in later reports. In gaia-games, `npm start <game>` shows per region the milestone, its exit check with the current number, the next steps and the Mesen tools for it, and the setup checks of the game; `npm run commit` prints "milestone M4 reached" when a step crosses one. The plan has one path, `local/<game>/plans/mapping-plan.md`, with a section per milestone; `npm start` says when yours is not there yet, and `npm run new <game> -- --plan` moves it, keeping its text.
Run: `npm start <game>`. Expect: a `Milestone` block for each region and the `Plan` check; move your plan with the command it prints, then sort its items under the milestones. After your next `npm run commit`, the report holds `milestone`.

## 2026-12-28 · iog-F9 · metrics
A bank byte (`#$^font`, `#$*font`) now verifies its target when that is a file or unit that starts its bank half (offset 0 of $8000 bytes) and the routine of the bank byte loads or adds no 16-bit constant that could be an address in the ROM (an LDA, LDX, LDY, ADC, SBC or ORA immediate: $8001-$FFFF in LoROM, above $00FF in HiROM, not a start of a half). The code then builds the address from 0, as the glyph loaders of Illusion of Gaia (JP) do for their fonts. Before, it said "refers to it, but by a bank byte". Measured: iog jp accuracy 97.4 % -> 99.4 % (the five fonts, 42,048 bytes), robotrek us 95.9 % -> 96.4 % (rawbitmap_080000); rs1 jp stays 96.1 % (49,568 bytes now by reference rather than by a review or trace); all others unchanged. Core guide 04, "Mapped, accuracy, named".
Run: `npm run metrics <game> <region>`. Expect: a font or table that only a bank byte names, at the start of its bank half, no longer listed as unverified "by a bank byte"; a routine with an address constant still lists it.

## 2026-12-28 · mariokart-F1 · extraction
A `JSL`, `JML` or `JMP` long to a bank past the end of the ROM (a mirror: `JSL $088554` in a 512 KiB HiROM ROM) leads to the place in the ROM it mirrors. That place gets its label and can be typed `Code`; the operand is written `JSL $@code_008554.b08`, where the suffix keeps the bits of the bank that the label's bank lacks. Before, the target was a label outside the ROM (`code_088554`), and the rebuild failed with "there is no such label". No finished region changes (0 lines in all 15). Core guide 08, "Bank mirrors".
Run: the dry run of a spec that types code with such a jump (mariokart us boot and census specs). Expect: no "Invalid operand 'code_08…'" or 'code_09…' errors; the target is a label in the ROM.

## 2026-12-28 · iog-F8 · structs
Opt-in: `"delimiterSize": 2` in a struct of structs.json makes a delimiter below 256 a word, so a list of byte pairs ends at 0000 and not at the first 00. It needs gaia-games schema/v1 with `delimiterSize`. Measured on 2026-12-28: no region's asm changes without it; iog us `forced_walk_pan_table` typed `&pan-step` (`Byte, Byte`, delimiter 0, size 2) passes the dry run with 0 new labels, against 16 new empty lists with the one-byte delimiter. Core guide 07, the table of struct properties.
Run: the dry run of a `json` operation that adds `delimiterSize: 2` and the `type` of the table, in one `blocks` spec. Expect: each list ends at its 0000, no `[ ]` lists after them, byte-exact.

## 2026-12-28 · mariokart-F4 · extraction
The extraction log warns once for each table of a `JMP (abs,X)` or `JSR (abs,X)` that no type declares: `Warning: JMP (abs,X) at 005540 reads a table at 005543 that no type declares: a list of code pointers is read up to the next label; give it its type and end (a part "&Code", or types.json)`. Such a `code_list_X` reads words up to the next label, also the code or data after the table, and its targets are read with the M and X of no caller. The asm does not change. Finished regions have 57 such tables (terranigma eu 20, evermore us 12, demonscrest us 8, iog jp 6, harvestmoon us 4, robotrek jp and rs1 jp 2, blazer jp, iog us and robotrek us 1). Core guide 06, "First code ranges", step 4.
Run: `npm run extract <game> <region>` and read the warnings. Expect: each names a table; cut it out as a part typed `&Code` with its real end, and give a target that runs with 8-bit registers its override.

## 2026-12-28 · mariokart-F1, demonscrest-F4 · extraction
Opt-in: `"binaryCallTargets": "label"` in a region's config.json leaves a call or jump target inside a `Binary` part `Binary`, with its label, instead of reading it as code up to the next label or the end of the part. A place that types.json or overrides.json types is read as before. Set it when you start a new game (core guide 01, the table of `npm run new`; guide 06, "First code ranges"), not in a finished map. Measured with the key in every region: evermore us (523 lines), harvestmoon us (232), demonscrest us (434), terranigma eu (50) and robotrek jp (55) lose code that only discovery found, all byte-exact; the Demon's Crest routine of 0x2F38 (55 rebuild errors, 53,920 new labels without it) passes its dry run with it.
Run: in a new game, add the key to config.json before you type the boot code. Expect: the dry run of a spec that types code calling into `Binary` adds labels there, no code.

## 2026-12-28 · mariokart-F1, demonscrest-F4 · blocks
A spec that types code calling into a part that is still `Binary` gets a warning that lists the new call targets there (`N call target(s) of Code parts lie inside Binary parts, and the extractor reads each as code up to the next label: 00305F in binary_003017 (from 002FD5); ...`), also when the rebuild then fails. Each such target is read as code to the next label, and every call in it too: the cause of thousands of new labels and of unknown COP commands. A target with a `types` entry is not listed. Core guide 06, "First code ranges".
Run: the dry run of a spec that types boot code or a routine before the log covers its callees. Expect: the warning names the targets; cut and type each routine, or add `{ "op": "types", "set": { "<offset>": "Binary" } }` for each in the same spec (demonscrest us before P3.2, typing 0x2F38: 55 rebuild errors and 53,920 new labels without them, a passing dry run with two such entries).

## 2026-12-28 · mariokart-F6 · guide 06
Guide 06 has a checklist for the errors a census spec leaves (`### Settle the errors of a census`, under Jump tables): a table in a Binary part before its user, a table read past its end, the `code_list_X` labels `blocks` makes for untyped `JMP`/`JSR (a,X)`, overrides for table targets the log did not see run, places inside an instruction, calls into mirrored banks, `PEA` of data; read each place with `trace_code`, `disassemble` and `get_run_facts`, not with a script. Two worked examples from Super Mario Kart us, checked with a dry run.
Run: read guide 06, "Settle the errors of a census", before you settle the errors of a census spec. Expect: each error message of the dry run has a step there.

## 2026-12-28 · harvestmoon-F6 · census
The spec of `census` no longer carries M/X entries that change nothing: each is judged with core's override diagnostic on the map as the spec leaves it (with the types of `--resolve`), and those the state already arrives at are left out or trimmed, checked to keep the asm of every block the same. An entry of the map that the spec would set to what arrives anyway is removed (the log contradicts it); an entry of the map at code the log did not see run is no longer changed at all (the state of followed code is a guess: demonscrest us 0x7AB3 kept its M=1). `--keep-overrides` keeps every entry. Measured on 2026-12-28: mariokart us boot-race 3,257 of 3,510 entries left out and 19 trimmed; harvestmoon us farm-1 log (the case of F6) 58 of 58 left out, so the spec is empty; day-1 log 54 of 66 left out, 1 trimmed, 11 of the map removed; the dry runs warn `the state already arrives there` 0 times (3,257, 96 before), byte-exact.
Run: `npm run census -- <log.cdl> --out=<spec.json> [--resolve] --game=<game> --region=<region>`, then the `blocks` dry run. Expect: `M/X entries that change nothing, ...: N of M left out` in the summary, and no `overrides N: the state already arrives there` warnings for the census entries.

## 2026-12-28 · mariokart-F5, demonscrest-F4 · census
`census --resolve` no longer types Code that cannot assemble. Paths and gaps that call or jump to a bank past the end of the ROM (a mirrored bank, `JSL $088554` in a 512 KiB HiROM), into data, or into the middle of an instruction stay `Binary`; a gap is joined only where its instructions end at the next run. The table of each `JMP (a,X)`/`JSR (a,X)` in the code it types gets its own `&Code` part up to its last entry (targets the log did not run get the jump's M/X), so core no longer reads tables on into code or data, or misses one that lies before its code. A `PEA` of data gets a `labels` entry `""`. The resolve passes type never-executed code `Binary` where its reference lands past the ROM or inside an instruction, never a `Code` entry in the middle of an instruction, and `--log` gets "Jump tables" and "Errors left" sections. Measured on 2026-12-28 on the maps of dev: mariokart us `us-boot-race` log 62 rebuild errors to 0 (the resolved spec passes byte-exact), demonscrest us boot log 2 to 0. A mirrored call in code that ran still fails: core does not fold mirrored banks yet.
Run: `npm run census -- <log.cdl> --out=<spec.json> --resolve --log=<file.md> --game=<game> --region=<region>`, then `npm run blocks -- <spec.json> --dry-run --game=<game> --region=<region>`. Expect: `N jump tables typed &Code` in the summary, "Resolve: ... byte-exact test passes" more often; what stays open is listed under "Errors left" in the log. Read the tables that end early ("Jump tables" in the log) before you apply the spec: core guide 06, "Jump tables".

## 2026-12-28 · brainlord-F17 · merge, names
A `merge` whose notes use a name that names/ has and the extract does not yet says why: `label 'new_name' not found: names/ gives it to 03BD08, but the extract is older than the names. Run npm run extract <game> <region>, then this merge again`. `names` says after it writes that such a merge refuses the new names until the extract has run. Nothing else changes: merge still takes only the labels of the extract.
Run: `names` with a new name, then at once `merge` of a note on it. Expect: that line, not a bare `not found`; after `npm run extract <game> <region>` the merge passes.

## 2026-12-28 · mariokart-F7 · blocks
`GAIA_BLOCKS_KEEP=1` keeps the scratch folder of `blocks` and `json` in `local/<game>/kept/blocks-<date>-<time>-<x>/` (under `GAIA_LOCAL` when set), no longer in the system's temporary folder, which a cleanup may empty during a session. A `.gitignore` there keeps it out of every commit of `local/<game>/`. `GAIA_BLOCKS_KEEP=<folder>` keeps it in that folder instead. Delete a kept folder yourself when you are done: they are large.
Run: `GAIA_BLOCKS_KEEP=1 npm run blocks -- <spec.json> --game=<id> --region=<region> --dry-run`. Expect: `scratch kept: ...\local\<game>\kept\blocks-... (stays until you remove it)`, and `git status` in `local/<game>` shows nothing of it.

## 2026-12-28 · mariokart-F3 · blocks
A failed rebuild in `blocks` (and `json`) lists every error, up to 200, no longer the first 50 and "... and 12 more". Each error gets the place of the reference that produced it, from the scratch extract, and for a label that ends in its offset the first 8 bytes there: `[reference in engine_01.code_01A1B0 at 01A1BF; target 01A1C8: D6 A1 E2 A1 ...]`. `--errors=<file.json>` writes the errors of the run as JSON: `errors` (the lines of the report) and `rebuild` (per error `message`, `label`, `from` with `file`, `unit`, `line` and decimal `offset`, and `target` with `offset` and `bytes`). Needs the core of this change for the full list; with an older core it lists what the core's text holds. No extract and no build changes.
Run: `npm run blocks -- <spec.json> --game=<id> --region=<region> --dry-run --errors=<file.json>` on a spec whose rebuild fails. Expect: `rebuild with the new blocks failed: N error(s):` with all N lines, each with `[reference in ...]`, and the line `errors   ... written to <file.json>`.

## 2026-12-28 · blazer-R4 · blocks
A `file` rename is no longer refused when an instruction comment (notes/<region>/comments/) names the file: the dry run compared the text before, with the new name, against the extract after, whose comment still had the old name because comments are rewritten only when the spec is written. Both sides now read with the new name; the written comment says the new name, as notes and docs do. Bytes and every other text check stay as they were.
Run: `npm run blocks -- <spec> --game=blazer --region=us --dry-run` with `[{ "op": "file", "name": "graphics_04D000", "rename": "shared_sprite_tiles" }]` (or `palette_07D000` -> `magic_effect_palettes`). Expect: `text: N labels compared, N identical`, comments/bank01.json among the files that would change, and no "the text of N label(s) changes".

## 2026-12-27 · rs1-F13 · metrics
Raw blocks and Mapped: a reference at `+1` into a bare `Word` array, in a unit that also reads the array at `+0` with the same index register (`LDA table,Y` then `LDA table+1,Y`, the 8-bit read of a word), is the high byte of the same word. It is no field `+1` in the list of raw blocks that references land inside, and no reference after the start: such an array with a name of its own and a note above the floor counts as explained and mapped. `+1` on a `Byte` array, with another index or none, with `+0` only in another routine, and `+2` or more still count as fields. Measured on 2026-12-27: rs1 jp Mapped 99.93 to 99.95 % (audio_sample_loop_offsets and sample_setting_table_d240, raw blocks 3 to 1), blazer us 99.07 to 99.10 % (LocationAreaScene, raw blocks 10 to 9); no other region changes, no number goes down. Core guide 04, "What counts as mapped".
Run: `npm run metrics <game> <region>`. Expect: a named, noted Word array read as two bytes leaves `Raw blocks that references land inside` and the raw blocks; leave it a `Word` array, no two-byte struct.

## 2026-12-27 · brainlord-F15, brainlord-F16 · metrics
Documented: a data unit with a generated name (`frame_def_X`, `map_entry_X`, `event_list_X`, `spawn_list_X`, `tile_pieces_X`, paths, upload lists) and no part note, that is no text, counts as documented when every reference to it, one or more, comes from data units that are documented by the other rules: an animation or a room table with its own name and note, or a leaf or record that counts through such a table. A frame that several documented animations share counts now. One reference from code (a routine reads it directly), from an undocumented unit, or from a unit that counts by this rule, and it still needs its own name and note; the rule runs once, after the others, so it reaches one step past a record and no further. A thin note of its own keeps it undocumented. The report has the count as `documented.through.parents` (new; gaia-games schema/v1 on branch tools/metrics-rules), and the line `through a parent: ...` adds `N records only documented data reaches`. Measured on 2026-12-27 after brainlord-F13, numbers only up: brainlord us 91.56 to 91.75 % (157 units), brainlord jp 76.54 to 76.92 % (261), evermore us 33.19 to 40.78 % (6828), terranigma eu 5.43 to 5.87 % (1782), iog jp 10 units, robotrek us 5, iog us 2; blazer, harvestmoon and rs1 do not change. Core guide 04, Documented, "Records only documented data reaches".
Run: `npm run metrics <game> <region>`. Expect: frames, map entries and lists that only documented animations and tables reach leave the undocumented list; what stays is read by code or reached by an undocumented unit (an `anim_def_X` without a name, `platinum_boss_phase1_tiles` without a note): name and note that parent, and its records follow.

## 2026-12-27 · brainlord-F13 · metrics
Documented: the comment floor (one comment per 8 instructions, routines over 16) holds for every routine, with one caller or many. Its only exception is unrolled code: in a routine short of its floor, an unrolled run counts as one copy of its block. A run is a block that follows itself 4 times or more in a row, 8 instructions or more in all, each copy the one before with every number moved by the same step (same mnemonics, addressing modes and label names; `$2118`, `#$0010`, `+400`, `loc_02D246` may move, each by one step that stays the same). Copies with other data (other texts, masks, shifts) are no run: comment what differs. The reason in the list says it: `2 of 48 instructions have a comment (24 with each unrolled run as one copy), the floor is 3`. The report keeps its shape. Measured on 2026-12-27, numbers only up: brainlord us 91.34 to 91.56 % (17 routines pass, 28 have a lower floor, 3091 missing comments become 2956), brainlord jp 76.50 to 76.54 %, blazer jp, evermore us, iog us and jp, robotrek us one routine each; the text character writers, the status window and most of the new-game set-up are no unrolled run and keep their floor. Core guide 04, Documented, "Unrolled code".
Run: `npm run metrics <game> <region>`. Expect: a routine of unrolled copies leaves the undocumented list or shows `(N with each unrolled run as one copy)`; comment the copies that differ.

## 2026-12-27 · brainlord-F12 · extraction
A pointer member or list entry of value 0 (`@Type` that holds 000000, `&Type$NN` that holds 0000 in system memory) is a null pointer: it prints as its number, `$000000` in a struct (`#$000000` as an entry of a plain list, `$0000` for 2 bytes), no longer as the RAM name that mnemonics.json gives address 0, and the file loses that name's define when nothing else uses it. Code that reads address 0 (`LDA $L_name`) and pointers to any other RAM address keep their names. Bytes do not change. Measured on 2026-12-27 on all 13 regions: only brainlord us and jp change, 5 files each (enemy_common, jade_movement, item_records, room_events, room_headers), 122 lines from `$L_body_box_left` to `$000000` or `#$000000` and 8 lines less (5 `!L_body_box_left` defines, 3 blank lines); every other region's asm is the same. Core guide 08, "Notation".
Run: `npm run extract brainlord us` (or `jp`) and compare with your accepted extract. Expect: these lines and no others; `npm test brainlord us` byte-exact. A note that says the 0 prints as a RAM name (enemy_sprite_gfx_table) is out of date: correct it with `merge`.

## 2026-12-27 · brainlord-R6 · fileTypes, metrics
A built-in file type `Input`: recorded controller input, one pad state per frame or per step (attract demos, replays). Core no longer warns about it, and `metrics` counts files of a file type whose `type` is `Input` as mapped; as `Binary` they were opaque, not mapped. Extraction and rebuild do not read `type`: no byte and no extract changes. `audit --sanity` (`file-types`) suggests `Input` for a `Binary` file type whose name says input, joypad or replay, or demo with pad, key or button (`DemoInput`). The ROM explorer shows it as binary until it has a kind of its own. Core guide 10, Types.
Run: `npm run json -- <spec.json> --game=brainlord --region=us --dry-run` with the spec `[{ "file": "fileTypes", "path": ["DemoInput", "type"], "set": "Input", "note": "pad input of the attract demo" }]`, then without `--dry-run`, and `npm run metrics brainlord us` before and after. Expect: byte-exact, and Mapped up by 7,680 bytes (97.2 to 97.7 %, measured on 2026-12-27): demoinput_015000, demoinput_015A00 and demoinput_016400 leave the raw blocks. As mapped files they now count as Documented units (10833 to 10836): give each a name and a note.

## 2026-12-27 · evermore-R16 · member types, extraction
A module member type that declares `target: '<type>'` now labels and types its target also when the target lies before the pointer, inside Binary that the extraction read before it met the value: core reads that part again, cuts the Binary at the target and reads the declared type there, as it already did for a target after the pointer. The `types` entries that gave such targets their type by hand (evermore us `specs/script-callback-0.json`, 17 entries of `Script`) are no longer needed; with them removed the extract is the same and byte-exact. No asm of a committed region changes. A member type without `target`, a `&` pointer and a built-in `@Binary` still need a `types` entry for a target before them; so does a target inside code.
Run: remove a `types` entry that only types a member type's backward target, then `npm run gate <game> <region>`. Expect: the same label and type there (`script_1680A4 [`), `PASS: byte-identical to the original ROM`, no `Unknown label`.

## 2026-12-27 · brainlord-F14 · notes
Rule, core guide 14, Notes: write each note and comment yourself, from the routine you read; never generate them with a script or a filled-in template. A script may list what to read and carry the text you wrote into a spec.
Run: nothing new. Expect: before a batch of comments, a list of routines to read, and each comment written after reading its routine.

## 2026-12-27 · harvestmoon-F7 · blocks
A `to-file` whose range holds types.json entries is checked as if a `types` operation set them to null first: the entries go with the file, and so do their generated labels; code that pointed at them may read differently (`text: N label(s) read differently with the new types`), checked by the byte-exact test. A label with a name of its own that disappears is still refused. The label check also follows a `file` rename later in the same spec: before, it looked for the new files by their old part names and refused their own labels and those inside them as `N label(s) disappear`. The `types` operation in front that you used as a workaround is no longer needed; it does no harm.
Run: `blocks --dry-run` of `to-file` plus `file` `rename` for parts with types.json entries inside, without a `types` operation. Expect: `labels: N unreferenced generated label(s) inside retyped parts or new files gone`, `files: N part(s) became files, N found as assets`, and no error.

## 2026-12-27 · brainlord-F11 · blocks
A `to-file` that takes the last part of a block removes the block and now moves its block note to the new file, so `merge --check` and the commit gate no longer fail on an orphaned block note, and no `merge --prune` is needed. A `file` rename later in the spec takes the note along. When the file has a note already (its part note became one), the block note is dropped and the dry run prints its text to fold in.
Run: `blocks --dry-run` of a `to-file` of the only part of a block with a block note. Expect: `note     the block note of <block>, now empty and removed, becomes the block note of the file <part>`, and the bank file of blockNotes among the files that change.

## 2026-12-27 · iog-F2 · audit --sanity runs-on
`runs-on` left out every part whose type names `Code`, so a pointer table typed `&Code` that ran on over the code after its entries was never listed (iog jp DialogStringCommandTable, 26 entries, one part of 19545 bytes over bank 02). A part whose type is a table of pointers or banks (`&`, `@`, `^`, `*`) now counts: it holds addresses, not the code. Records that hold code (an actor-def) are still left out. The wrong count goes up where such tables are in a map; measured on 2026-12-27: evermore us 0 -> 1, iog us 0 -> 2 (world_map_options, table_09EC74), iog jp 0 -> 1 (world_map_options), robotrek us 0 -> 4, robotrek jp 33 -> 45; the other regions do not change. `npm run commit` only notes the rise, since the tools changed.
Run: `npm run audit -- --sanity --game=iog --region=us`. Expect: `2 wrong runs-on`, with `world_map_options: &Code, 1760 bytes; code from 03B44F, 80 routine(s) in it`. End each table at its last entry (`split-part`) and type the rest Code. On the jp map before the cut at 02B0C8 (gaia-games bd74fb48) it lists `DialogStringCommandTable: &Code, 19545 bytes; code from 02B0C8`.

## 2026-12-27 · iog-F5 · port
`port` read the labels of the other extract wrongly in two ways, and said "the extract has no label where it would be cut" for both. A struct label (`gw82_wall_spear [`, then `actor-def < ... {` with no tag) was never found, or was given the offset of the first instruction inside; now its offset comes from `names/`, and a label is taken from a tagged line only when that line follows it. And a unit of another type inside a part (a Code routine such as `aw_spirit_follower` inside the actor-def `pyDD_queen_invincible_orb`) was never cut; now `--out` cuts it out of any part that is not Code, where labels are at both ends, and types the piece as the base does. A table of pointers or numbers (`&Code`, `Word`) is cut only for a unit of its own type. Each remaining conflict inside a part says why: no label at its start or end (with the offset), or a table of other entries. Core guide 04, Second region.
Run: `npm run port -- --game=iog --region=jp --out=<spec>`, then the `blocks` dry run of the spec. Expect, on the jp map before the 156 hand cuts (gaia-games bd74fb48): 60 parts exact (77 `split-part`, 40 `type`; before 1 part), 22 part conflicts instead of 73, and `byte-exact test: passes`.

## 2026-12-27 · iog-F1 · port
A part or file of the base that `port` finds neither by its bytes nor as the same code where its neighbours moved, but whose name the other map already has (a part, a file, a label of `names/`, or a block of that name), is no longer `missing`. With the same bytes at that place it counts as found (and is `same`, `exact` or `conflict` as before); with other bytes it is in the new class `differs`, and so are the names, types.json and overrides.json entries inside it. `missing` now means what it says: nothing of that name in the other map. `--diff` puts `differs` into `changed`. Core guide 04, Second region.
Run: `npm run port -- --game=iog --region=jp`. Expect (iog jp of 2026-12-27): `Missing: ... 121 part, 34 file, 8 types, 5 overrides, 609 name` instead of `671 part, 102 file, 61 types, 14 overrides, 2838 name`, and a `Differs:` class of 688 parts, 89 files and 2221 names, among them `system_core (Code): the other map has it: block system_core: ResetVector 008000-008007`.

## 2026-12-27 · rs1-R32 · json
`json` adds slots at the end of a string map or dictionary table: a path to the index equal to its length (`["StaffString", "layers", 0, "map", 27]` in a map of 27 slots, `$00`-`$1A`), or the whole map set to a longer array whose old slots keep their values. Each new slot takes a character or `null`, as a slot always did, and the check rebuilds the region before and after. Inserting, removing or changing a slot through a whole map stays refused, naming the slot; an index past the end names the one to use. A new slot follows the map's layout (one per line, or 16 to a line). No extract changes until a map gets the slots.
Run: `npm run json -- <spec> --game=rs1 --region=jp --dry-run` with `{ "file": "stringTypes", "path": ["StaffString", "layers", 0, "map", 27], "set": "\"" }` and the same for 28 with `"2"`. Expect: `map[27]: (none) -> "\""`, `byte-exact test: passes`, and after the real run `npm run metrics rs1 jp` no longer lists staff_roll_text under "does not fit the type".

## 2026-12-27 · iog-F7 · audit --sanity asset-parts, guides 07 and 10
User's rule (2026-12-27): anything that has a structure and can be expressed in structs, or is short and referenced by a table, stays asm in its block (uncompressed sprite sets, colour structs such as `&PaletteAnimStep`, palette bundles); content asm could express but that is compressed goes into a file (compressed sprite maps). The reason: asm gives patches more override targets, the addresses and parts inside a structure. `asset-parts` no longer lists a part typed with a struct, and the dry run of `names` and `blocks` no longer warns for one; guides 07 and 10 and the `asset-parts` row say so. Do not move sprite sets, colour structs or palette bundles to files; the `base` of iog-R5 stays for other data.
Run: `npm run audit -- --sanity --game=iog --region=us`. Expect: no sprite set and no palette_bundles under `asset-parts`.

## 2026-12-27 · evermore-R12, evermore-R13, evermore-R14 · member types
Module member types get `context.locationOf(label)` on read and on write: the ROM location of a label of the map being read or built. A value that is an offset into a table that does not hold it (a text id into `text_pointer_table`, a script index into `map_script_table`, word +8 of `script_area_header`) is read as `{ target: locationOf('<table>') + value }` and written as `target.location - locationOf('<table>')`, so it prints as `!label` and moves with the table. On read it knows the names of names/*.json, the blocks and parts of blocks.json and the files of files.json; an unknown label stops with an error that names it and the member type. `write()` also gets `target.size` when the label names a blocks.json part (its size in bytes as built), as for a file, so a size word before a list part works without making the list a file. A list that is only a types.json entry inside a larger part (the MapTrigger lists) is no part: cut it out with `split-part` first. No extract of any game changes. Core guide 08, "Module member types", has both examples. Do not use them in a game's types yet: the published checks of gaia-games use a core without them, until the next release.
Run: `blocks --dry-run` of a spec with `split-part` of binary_208000 at 2130327 (name maptrigger_208197) and at 2130495 (mappalettelist_20823F), and `types` 2130325 SizedFile. Expect: `byte-exact test: passes`, and `SizedFile < !maptrigger_208197 >` in the extract. For R14 and R12, a member type that counts from `locationOf('map_script_table')` at word +8 of the script area reads `!global_script_table`, byte-exact. A target inside a part that is read before the value (text ids into text_pointer_table) still needs a label of its own.

## 2026-12-27 · rs1-F6 · metrics
Documented: a stub counts when the routine it leads to is documented, with no note of its own. A stub is a code unit of one `JML`, `JMP` or `BRL`, or of one `JSR` or `JSL` and then `RTL` or `RTS`, nothing else: the long entries (`_Far`, `_Entry`, `_Jump`) that other banks call. Its instructions decide, not its name. The routine at the end must pass the test on its own or count as a piece through its parent; a stub that leads to another stub follows it, up to 4 in a row (`X_Far` -> `X_Entry` -> `X`). A stub whose routine is not documented, a call with more than a return after it, and a stub with a thin note of its own stay undocumented. Stubs count with the code pieces (`through a parent: N code pieces`, `documented.through.pieces`); the report keeps its shape. The numbers move up, never down: measured on 2026-12-27, rs1 jp 98.4 to 98.5 % (259 stubs), iog us 7 stubs and iog jp 6, terranigma eu 9; the other regions do not change. Core guide 04, Documented, "Stubs".
Run: `npm run metrics <game> <region>`. Expect: `_Far` and `_Entry` stubs of documented routines leave the undocumented list; `through a parent: N code pieces` goes up. Write the note on the routine, not on each entry to it.

## 2026-12-27 · evermore-R15 · extraction, rewrites
A pointer past the start of a label (a rewrite into a file, or the nearest label before it) prints its distance in hex (`@binary_028000+2FB`) unless a string type covers that label's own file or part. Before, a string type that ended just before the file (a `PackedText` entry in the bank before) turned it into the string marker `+M`, the rebuild wrote the file's start, and the byte-exact test failed. No asm of a committed region changes.
Run: the `blocks` dry run of a `to-file` plus `rewrites` into a file that follows text. Expect: `byte-exact test: passes`.

## 2026-12-27 · brainlord-F8 · commit
In gaia-games (scripts/gate.mjs, in the games repository, not in this package): when the gate cannot make an extract of this map even after it extracted the region afresh, its note and the refusal of `npm run commit` now add the last error line of that extraction (a missing module: the tools were likely being built while the gate ran), or say that it exited without an error, and end with what to run: `npm run extract <game> <region>`, read its error, and when it works `npm run commit` again.
Run: nothing, unless a commit is refused with `its extract ... is older than this gate`. Expect: then `; the extraction afresh failed too: <its error>. Run npm run extract <game> <region> and read its error; when it works, run the gate or npm run commit again`.

## 2026-12-27 · iog-F4 · blocks
An operation of a `blocks` spec that names a part or file an earlier operation of the same spec renamed (a `type` that gives `code_00BF07` the generated name `thinker_def_00BF07`, then a `split-part` of `code_00BF07`) is still refused, and the error now says which operation renamed it and to what. Later operations of a spec use the new name.
Run: the spec with the old name, with `--dry-run`. Expect: `operation #3: part 'code_00BF07' does not exist: operation #2 renamed it 'thinker_def_00BF07'; use 'thinker_def_00BF07' after that operation`.

## 2026-12-27 · iog-R5 · blocks, ?INCLUDE closure
The ?INCLUDE closure check of `blocks` no longer counts a reference to a file of files.json: ?INCLUDE joins blocks, and the rebuild finds a file by its name, also one whose file type extracts it as asm (a sprite set with a struct). A `to-file` of a part that blocks referenced with ?INCLUDE (iog us `spriteset_npc_props`, from 25 actor blocks) was refused with "?INCLUDE closure: ... new: town_door -> spriteset_npc_props"; it passes now, and the byte-exact test still proves the bytes. The warning no longer lists references to files either (iog us: none left, 49 before).
Run: the `to-file` dry run of a sprite set. Expect: no "?INCLUDE closure" error naming the new file; "?INCLUDE lines" goes down by the includes of the old block.

## 2026-12-27 · iog-R5 · blocks
`to-file` and the `file` operation take `base`: the address the 2-byte pointers inside a file count from, in place of the base of its file type (core guide 10, files.json). A sprite set that the game reads from the ROM points with addresses of its own bank half, so each one needs its own base, its start address AND $FFFF (iog us `spriteset_npc_props` at $CE:DA00: 55808; `spriteset_freedan` at $CE:8000: 32768). One file type with the struct (`SpritemapRaw`, `"struct": "&sprite-set"`) serves them all. `struct` on one file is refused with the reason: core extracts with it, but the rebuild reads a file as asm only when its file type has a struct. `null` removes a `base` or `struct` of an entry. The base is a fixed number: it does not follow the file when the normal build moves it.
Run: the dry run of local/iog/specs/m3-spriteset-try.json (`{ "op": "file", "name": "spriteset_npc_props", "base": 55808 }` after the `to-file`), or `"base": 55808` in the `to-file` itself. Expect: `file     spriteset_npc_props 973312..974144 SpritemapRaw -> 973312..974144 SpritemapRaw base $DA00` (or `to-file ... SpritemapRaw base $DA00`), "byte-exact test: passes with the current and the new blocks", and "3 file(s) would change".

## 2026-12-27 · rs1-R31 · metrics
`metrics` lists "Unverified, the largest first": every routine, data unit and file with mapped bytes that nothing verifies, with those bytes and why. Their bytes add up to Mapped less the verified bytes, so nothing is outside a list any more. Why is one of: nothing refers to it; only unverified units refer to it (the first one named, and where that chain begins); a reached unit refers to it by a reference that leads nowhere (a bank byte, a jump into data, a list running on into it); the unit that refers to it is verified only by a trace's reads, a review or its twin, which are not followed; the range does not fit its type; or it is reached, but some of its bytes are not. `--json` has `lists.unverified` (the largest 100, with `kind`, `by`, `root`) and `unverified` (count and bytes); the reports of `npm run commit` keep them. The numbers do not change. Core guide 04, "A missing link"; `gaia-analysis help metrics`.
Run: `npm run metrics rs1 jp -- --top=30`. Expect: a list "Unverified, the largest first, 36375 bytes ...: 473" (with the map of 2026-12-27), whose bytes equal Mapped less the verified bytes; `event_script_jump_table` there with "event_action_effect_run refers to it, but is verified only by a trace's reads, not reached".

## 2026-12-27 · blazer-R9 · metrics
Documented: a text (a data unit whose label line opens a string) with a name of its own (no generated `kind_XXXXXX`) and no part note counts once any documented unit refers to it: a routine, a code piece that counts through its parent (a short talk handler), a table explained on its own, a record. Its words are readable, so it needs no note, but it must keep its name: a text with a generated name never counts this way, and one with a thin note of its own stays undocumented. The rule of blazer-F10 is unchanged. The numbers move up, never down: measured on 2026-12-27, blazer us 98.4 to 99.3 % (undocumented units 169 to 26), brainlord us 76.3 to 76.4 %, brainlord jp 73.8 to 73.9 %, iog jp one text more (14.6 %); the other regions do not change. The line under Documented now reads `texts a documented unit shows` and counts both rules for texts. Core guide 04, Documented, "Texts with a name of their own".
Run: `npm run metrics <game> <region>`. Expect: named texts that a documented piece or table shows (blazer us: `gw_trio_show_end_text`, `EndingPage2Text`) leave the undocumented list; `through a parent: ... N texts a documented unit shows` goes up.

## 2026-12-27 · metrics, mapped
**Notice: your Mapped and accuracy go down with these tools, without a step of yours.** What counts as mapped is stricter. A file whose file type reads as `Binary` in fileTypes.json (`PackedResource`, `Packed`, `MapStream`) and a bare `Byte` or `Word` part or types.json entry of 64 bytes or more now count as not mapped (unless the array has a name of its own, a part note above the floor and no reference into it after its start), like `Binary`, and the accuracy counts their bytes as not verified. Each such entry, and each `Binary` one, of 64 bytes or more is a raw block: `metrics` prints their count and lists the largest, and the gate refuses a step that adds one without a `- Metrics <region>:` line. Measured on 2026-12-27: evermore us 66.9 to 56.9 % mapped; terranigma eu 99.7 to 88.3 % mapped and 94.1 to 82.4 % accuracy; rs1 jp 99.9 to 92.6 % and 96.2 to 89.1 %; the others lose under 2 points. A base region that falls below the port thresholds (95 % mapped, 90 % accuracy) is "Port only" again for its other regions until it climbs back: raise the base first. Your first commit with these tools only warns about the drop. Do not retype `Binary` as `Byte`: it counts the same now. Core guide 04, "What counts as mapped"; guide 07, "Data you cannot explain".
`metrics` also lists the raw blocks that references land inside: the fields a reader uses (`table+2`, `LDA table+3,X`) and labels after the start, with their spacing when it is even. Those are records: cut them or type their struct first.
Run: `npm run metrics <game> <region>`. Expect: a `Mapped` line that names the bytes in files that read as Binary and in bare arrays, a `Raw blocks` line with their count and how many have references inside, and the lists "Raw blocks, the largest first" and "Raw blocks that references land inside".

## 2026-12-27 · timings
The gate, `npm run commit`, `npm test` and `npm run snapshot` now record how long each step took (wall time, CPU time, memory peak), with the steps inside core and analysis, in one file per run in `local/<game>/timings/`. Nothing new is printed and nothing that a command writes or prints changes; the files are never committed. They are timings of the tools, not the metrics of the map. When a gate feels slow, or `npm start <game>` says the last gate took much longer than those before it, run `npm run timings <game>` and write a `friction` entry with the slowest steps (gaia-games AGENTS.md, "Slow tools"). The compare step of the gate now reuses the extract and builds of its byte-exact test and normal build when the map did not change between them, and is much faster. Core guide 13, "Timings".
Run: `npm run gate <game> <region>`, then `npm run timings <game>`. Expect: the gate as before; then a table of the slowest steps with their seconds, share, CPU against wall, and the work that ran twice in one command.

## 2026-12-27 · views, sprites
New view codec `sprite-frames` for files of type Spritemap in the Quintet games: which tiles make up each figure, and with which palette rows. Its parameters are in core guide 10, "Views". `Board` of @gaialabs/view colors a sprite sheet with it as the game does, tile by tile. `render` does not draw it. Do not add it to a game's files yet: the published checks of gaia-games use a core without it, until the next release.
Run: `npm run render -- <a Spritemap file> --codec=sprite-frames --game=robotrek --region=us`. Expect: `sprite-frames gives a sprites, which render cannot draw`; a file that does not fit says `Are "base" and "step" right?` instead.

## 2026-12-27 · plans, lock
`request`, `feedback` and the other commands that change one entry of a plan file no longer fail now and then on Windows with `EPERM: operation not permitted` when two agents write at the same time. They wait, as they do for any lock.
Run: the command that failed. Expect: it works.

## 2026-12-27 · views, samples
New view codec `snes-brr`: a file that is one BRR sample, with `"skip": 2` when the file keeps a size word in front (not with `"header": -2`). `render` draws it, `audio` writes it as WAV, `npm test` checks its bytes. Do not add it to a game's files yet: the published checks of gaia-games use a core without it, until the next release.
Run: `npm run render -- sample_00 --codec=snes-brr --game=brainlord --region=us` (its samples have no size word). Expect: `sample_00: snes-brr, ... values, ... s at 32000 Hz` and a PNG with the outline of the sound.

## 2026-12-27 · audio, pitch
The MIDI files of `audio` have the pitch slides and the vibrato of the songs, as pitch bends. The songs of the Japanese version were too quiet, because its sound program sets the song volume without taking 30 off; repaired. MIDI files of iog jp from before are to be written again.
Run: `npm run audio -- --game=iog --region=jp`. Expect: `28 songs as MIDI`.

## 2026-12-27 · audio
New command `audio`: every `Sound` file that is one BRR sample as WAV, and for Illusion of Gaia the songs as MIDI with a SoundFont. Use it to hear what a sample is before you name it, and to check its start and end: a file it leaves out as "not single BRR samples" has no end mark in its last block, or one before it. It replaces `export-audio.mjs` of the old baserom folder.
Run: `npm run audio -- --game=<game> --region=<region>` (or with file names). Expect: `60 samples as WAV, 32000 Hz` and the folder, `local/<game>/reports/audio/<region>/`.

## 2026-12-27 · rs1-R30 · direct-page
After `BRA` or `BRL`, a label that no forward branch reaches and that is no routine entry (no hard `Code` there) now keeps the D from before the branch: it is a loop head that a branch back from below reaches (`LDX #$1F00`, `PHX`, `PLD`, `BRA` to the test). Before, it started with D of the part, and its direct page operands took the names of the wrong page. After `JMP` and `RTS` nothing changes. A branch back that arrives with another D warns: `Warning: <offset> keeps D $1F00 from before the BRA above it, but the branch back at <offset> arrives with D ...; give it a D override in overrides.json` (no game has one today). The bytes do not change; only rs1 jp changes, 2 lines. Core guide 06, "Direct page names".
Run: `npm run extract rs1 jp`. Expect: in SoundSampleSlotsUpdate the loops at loc_020501 and loc_020523 print `LDY $40, X` and `LDY $C0, X` (were `$D_sampleSlotIds`, `$D_sampleDirList`), and no such warning.

## 2026-12-27 · rs1-R29 · mnemonics
An absolute operand below `$2000` under data bank `$7E` (not a jump) now takes the mnemonics.json name of that address, as under bank `$00`: `$7E:0000-$1FFF` is the same low WRAM. Before, it kept its number (the lookup used `$7E100B`, but mnemonics.json keys low RAM by its offset). Every game: the extract shows names where it showed numbers, the bytes do not change (rs1 jp 36 lines, blazer jp 89, blazer us 6, evermore us 73, iog jp 20, iog us 18, robotrek jp 1). Core guide 06, "Data bank".
Run: `npm run extract rs1 jp`. Expect: `FieldSub_Vehicle` shows `STA $vehicleRidden` (was `STA $10FC`); `npm test rs1` byte-exact as before.

## 2026-12-27 · metrics, Documented
A leaf, record or text that has a part note of its own which fails the test (a placeholder such as "not known", too few words) no longer counts as documented through its table or its routine: it stays in the undocumented and thin-note lists, so that the note gets repaired. Before, the table's note hid it. Units with no note of their own count through their table as before.
Run: `npm run metrics <game> <region>`. Expect: such units under the thin notes (evermore us: `armor_data`, `goat_taunt_lines`); repair or remove their note and they count again.

## 2026-12-27 · blazer-F9 · copdef, guide 06
The key of a copdef.json entry is the name every `COP` of that id prints in the asm (`COP [SetEntryHere]`), so the meaning of a command shows beside it in each routine body; a key that is the hex id (`"91"`, blazer us, robotrek jp) prints `COP [91]`. Core guide 06, "COP commands", now says so and how to rename an entry. No tool changed.
Run: `npm run blocks -- <spec> --game=<game> --region=<region> --dry-run` with `[{ "op": "copdef", "set": { "<HandlerName>": <the entry as it is>, "<hex id>": null } }]`. Expect: "identical to the current build", and the routines that use the command listed as read differently: they print `COP [<HandlerName>]`.

## 2026-12-27 · harvestmoon-F5 · census
A path that executed code leads to and that runs into known code in another M/X state is now taken over where that code reads the same in both states (each instruction the same size up to where it sets M/X or ends, an `RTS` alone too); the join keeps the state the log saw with an M/X entry. Before, it was left out as "meets known code in another M/X state", and called code between runs stayed Binary. `--log=<file.md>` now also lists every path still left out, with the M/X it is reached with, why, and the instructions that lead there; it works without `--resolve` too. harvestmoon us, us-play-warp1.cdl on the map of 2026-12-27: 66 paths left out before (43 different ones, 42 of them joining code that reads the same), 1 now (6 more Code parts; the dry run byte-exact, no new M/X warning).
Run: `npm run census -- <log.cdl> --out=<spec.json> --log=<file.md> --game=<game> --region=<region>`, then `blocks <spec.json> --dry-run`. Expect: fewer "path(s) left out" in the summary, the rest under "Paths left out" in the log file with their callers; the dry run passes.

## 2026-12-27 · rs1-F5 · names, blocks, audit asset-parts
The dry run of `names` and of `blocks` now warns when a new name, type or struct puts a data part on the `asset-parts` list of `audit --sanity`, by the same rule: `! opening_fade_colors goes on the asset-parts list of audit --sanity (40 bytes, Palette data by its name, Byte). ...`. A part that was on the list before is not named again. Nothing else changes; the warning does not refuse the spec.
Run: a `names` dry run that gives a `Byte` part of 16 bytes or more a name with colors, palette, song or sprite in it. Expect: that `!` line; with a name for what the table holds (`..._ids`, `..._numbers`) no line.

## 2026-12-27 · blazer-F8 · merge
`merge --add-only` writes a spec that can only add: a stored block note, part note or comment may stay or grow at its end (`{ "add": ... }`); an entry that would replace or remove one is refused (`comment {59011} would replace the stored text '...' (--add-only: ...)`), and nothing is written. Without the option merge works as before.
Run: `npm run merge -- <comments spec> --add-only --dry-run`. Expect: no `~` or `-` in the counts; an entry that changes a stored comment is listed under Errors and the exit code is 1.

## 2026-12-27 · robotrek-F5 · names
A `names` spec that is refused now says so on its summary line: `Names: REFUSED, nothing written (N error(s), listed at the end). 3 entries planned: +3 add, ...`. Before, the line read `Names: 3 entries: +3 added` and only the end said "Nothing written", so a filter on the Names: line took the plan for done.
Run: a `names` dry run of a spec with a name already used elsewhere. Expect: the first line `Names: REFUSED, nothing written (1 error(s), ...)`, the error at the end, and exit code 1.

## 2026-12-27 · blazer-F10 · metrics
Documented: a text (a data unit whose label line opens a string) that has no name or note of its own counts once a routine that passes the full test on its own (name, note above the floor, comments) refers to it. One such routine is enough. Its own words never count, and a routine that counts only through a parent shows nothing. Named does not change. Core guide 04, Documented, "Texts a routine shows".
Run: `npm run metrics <game> <region>`. Expect: under Documented, `through a parent: ... N texts a routine shows`; the dialogue strings of documented routines leave the undocumented list.

## 2026-12-27 · terranigma-F6 · metrics
Documented: a data unit that fails its own test counts when every reference to it comes from data in one part of blocks.json that is no `Code` part and whose own label has a name of its own and a note above the floor: the records of a pointer table rest on the table's note. Nothing refers to it, or one reference from code or another part: it needs its own name and note. Struct types have no notes, so only the table form applies. No chains: a unit that counts through a parent is never the parent of another. Named does not change. The report gains `documented.through` (units per rule: pieces, leaves, records, texts). Core guide 04, Documented, "Records of one table".
Run: `npm run metrics <game> <region>`. Expect: under Documented, `through a parent: ... N records of one table ...`; a table's records leave the undocumented list once the table has a name and a note above the floor.

## 2026-12-27 · rs1-R28 · metrics
Accuracy counts data that a trace read, byte by byte, "by a trace": only the bytes in its `read` ranges, only in a data unit or file whose range fits its type, and only from a trace that ran no byte the map does not have as code. A read leads nowhere further. A new `Reads` line names the bytes each trace adds and each trace left out, with why. Measured: rs1 jp 85.1 % to 89.4 %, terranigma eu 93.5 % to 94.1 %; blazer us and harvestmoon us stay (blazer moves 1,581 bytes from "by review" to "by a trace"); regions without traces with reads do not change. A unit a trace read whose range does not fit its type is now listed under "Does not fit". Ranges of trace files are end-exclusive (core guide 03).
Run: `npm run metrics <game> <region>`. Expect: a `Reads` line under Accuracy where a trace has `read` ranges, "by a trace" up by its bytes; the bytes read leave the unsupported count, also where no pointer names the data.

## 2026-12-27 · rs1-R27 · audit --overrides --state
An M/X entry at an instruction that a later reference reaches with another M or X (where the size matters) is now `needed` or `partly` for that key, not `redundant`: it keeps the extraction's `is read with ..., but the reference near ... reaches it with ...` warning out, so the clean-up spec (`--spec`) keeps or trims it instead of removing it. Before, a clean-up could leave the gate with such warnings although its dry run was identical (rs1 jp: 12 after 245f36e). Entries a clean-up already removed come back with an `overrides` spec that sets them again.
Run: `npm run audit -- --game=<game> --region=<region> --overrides --state --spec=<path>`, apply the spec, `npm run extract <game> <region>`. Expect: no new `is read with` warning. rs1 jp: set `{ "M": 1 }` again at the 12 offsets of the warnings; audit then lists them as needed.

## 2026-12-27 · terranigma-R18 · blocks
A `file` rename now also gives the values of labels.json that name the file (`&old+2420`, `^old`, `*old`) the new name, in the verification of the dry run and in the labels.json it writes. Before, the dry run checked with the old values and stopped with "Invalid operand '<old>' ... there is no such label". rewrites.json holds file offsets only and does not change.
Run: the dry run of the rename (`npm run blocks -- <spec> --dry-run`). Expect: rebuild OK and byte-exact, and `1 note/text  .../labels.json` among the files that change.

## 2026-12-27 · rebuild, strings
A text that holds `;`, `--` or `//` builds back also when a comment follows it on the line (the index comment `;0A` of a list). Before, the rebuild kept the comment and stopped with "Unknown instruction ';0A'". No game had such a text yet.
Run: `npm test <game>`. Expect: PASS as before.

## 2026-12-27 · evermore-F3 · strings
A text that uses a map character the asm would read as syntax (the type's delimiter, `[`, `{`, `~`, `^`) now holds that byte as a value, `[7B]` (`[07B]` where a command is named `7B`), and builds back to it. Before, the rebuild built other bytes, and an unclosed `{` stopped the extraction with `RangeError: Invalid string length`. The warnings of the entry below about such characters are gone (`stringTypes.json of <region>: <type>: its delimiter ~ is a character of its map`, `... is '{' in its map`): nothing is left that does not build back. A dictionary entry that holds the delimiter is written as its value. Extracts of a game whose texts use none of these characters do not change. Core guide 09, "Characters a text cannot hold".
Run: `npm test <game>`. Expect: no warning about these characters; a text that used one shows `[XX]` in its place in the asm, and the region stays byte-exact.

## 2026-12-27 · blazer-F3, rs1-F3 · names, guide 11
`names` (without `--dry-run`) now says that the extract is stale after it wrote: the extract still has the old labels until `npm run extract`, so a script that reads it sees the state before the step. Core guide 11 says to read the op stream of the original data (alignment of copies, reach, shortest copy) before writing a packer.
Run: a `names` step without `--dry-run`. Expect: "The extract is now stale: extracted/... still has the old labels" above the Next line; run the extract before any script reads it.

## 2026-12-27 · evermore-F3 · strings, codecs
A string type whose delimiter is also a character of its map now warns when the game loads, with the type, the character and the byte: `Warning: stringTypes.json of us: PackedText: its delimiter ~ is a character of its map, byte 7E; ...`. Extraction warns once per type and character when a text really uses a map character that the asm cannot hold as it is (the delimiter, `[ { ~ ^`): `Warning: Text byte 7B in a string at <offset> is '{' in its map; ...`. Such a text does not build back to its bytes. A codec of the game (`compression` export) whose `expand` or `compact` returns no `Uint8Array` now stops with `compact of <codec> returned an Array; a codec returns a Uint8Array`. Nothing that is extracted or built changes. Core guide 09, "Characters a text cannot hold"; guide 11, "A new algorithm".
Run: `npm test <game>`. Expect: no new warning for a type whose delimiter is not in its map and whose texts use none of these characters; otherwise one line per character, and the fix is another delimiter or another character for that byte.

## 2026-12-27 · blazer-F4 · metrics
Documented counts a leaf of an explained data table through the table, by the same rule as Named: a data unit with a generated name, no code label, that starts inside a part whose type is not `Code`, when the part's own label has a name of its own and a note above the floor. Its bytes count as documented, and it no longer shows under "Undocumented". A table without such a note keeps its leaves undocumented. Core guide 04, "Documented".
Run: `npm run metrics blazer us`. Expect: `Documented 89.8 %  4052 of 6107 units`, data 93.2 %, `missing: 110 a name` (86.6 %, 2963 units, data 89.6 %, 1199 before).

## 2026-12-27 · blazer-F5 · metrics
Documented counts a short code piece through its parent, strictly: a code unit of 6 instructions or fewer that fails the test on its own counts when it lies in the span of a parent that passes the whole test on its own (name, note above the floor, comments) and every reference to it comes from that span. The span is the parent and the units right after it in the same part that are such pieces or data with a generated name; any other unit, and the end of the part, ends it. A piece that something else calls, or that follows an undocumented routine, still needs its own name and note. Named does not change for code. Name and note internal branch targets where you can; when that would be a large amount of work for little gain, write a `concern` with the counts and pause that pass until User answers. Core guides 04 (Documented) and 14.
Run: `npm run metrics blazer us`. Expect: `Documented 86.6 %  2963 of 6107 units`, code 54.7 % (85.9 %, 2262 units, code 47.4 % before); `missing: ... 557 a note above the floor` (1252 before).

## 2026-12-27 · blazer-F4 · metrics
Named counts a leaf of an explained data table as named through the table: a top-level label with a generated name (`word_`, `animframe_`, `paletteanimstep_`, ...) that is no code label and starts inside a part of blocks.json whose type is not `Code`, when that part's own label has a name of its own and a note above the floor of Documented. Such leaves have no honest name but an index: leave them numbered. Code pieces still need names of their own. Documented too: see the later blazer-F4 entry. Core guide 04, "Mapped, accuracy, named".
Run: `npm run metrics blazer us`. Expect: `Named 98.3 %  5994 of 6100 labels` (76.4 %, 4662, before); a table without a note above the floor keeps its leaves unnamed.

## 2026-12-27 · terranigma-F3 · metrics
Filler with more than one byte value (00/FF noise with other values) can now count as mapped, after a check that `metrics` repeats: its part note (or the block note of a file) contains `Checked filler:` and the file names of traces in `metrics/<game>/traces`, each named trace is of this region and ROM and has `read` ranges, and no trace of the region ran or read any of its bytes. Without such a note nothing changes: it stays Binary. `trace` now also keeps the ranges read as data (`read`); traces made before have none, so make them again from their logs (`npm run trace -- <log.cdl> --game=<game> --region=<region> --what="..." --name=<same name>`). Rule: core guide 04, "Mapped, accuracy, named"; AGENTS.md of analysis, `metrics`.
Run: `npm run metrics <game> <region>`. Expect: the list "Filler with more than one value, counted as Binary" with a reason per filler (`no note with "Checked filler: <trace>.json ..."`). After a new trace and a note such as `Checked filler: eu-warp-play.json shows no run and no read of it.` written with `merge`: that filler under "... counted as mapped", and Mapped up by its bytes; a trace that read it names the offset instead.

## 2026-12-27 · terranigma-F2 · blocks, labels
The `blocks` dry run refuses a `labels` entry whose form writes an operand of another size than the instruction has, and names the instruction, its operand and the form to write: `^`, `<` and `>` write 1 byte, `*`, `""` and `$XX` 2, and an immediate of A, X or Y has 2 bytes where M or X is 0. Before, `^` on a 16-bit `LDA #$00E5` only showed as a byte-exact failure of thousands of bytes. A `labels` value with `&`, `^`, `*`, `<`, `>` or `$` before a number that is no label name (`"&252DC4"`, which core wrote as `#$&252DC4`) is refused with the forms that work. Core guide 08, labels.json.
Run: a dry run of `{ "op": "labels", "set": { "<operand offset>": "^<six hex digits>" } }` on a 16-bit immediate. Expect: `labels N: "^252DC4" writes a 1-byte operand, but LDA at 252DC3 (in <label>) has 2 (#$00E5, an immediate of 16 bits: M is 0 there); ... Write "*252DC4" ...`. With `"&252DC4"`: `"&252DC4" names no label: "&" takes a label name ...`.

## 2026-12-27 · brainlord-F4 · metrics
The undocumented units are ranked by how often other units refer to them (calls, jumps, reads, table entries; each reference counted once), the most referenced first; among units referenced as often, and among those nothing refers to (often the files and tables of a fresh map), the largest first as before. Each line shows its references (`3 refs`), and the JSON report has `refs` per place. The units that miss only a name follow the same order; thin notes stay the largest first. The Documented share is computed as before, in bytes.
Run: `npm run metrics <game> <region>`. Expect: "Undocumented, the most referenced first, then the largest: N", and lines like `code_02A1F3 (02A1F3, 140 bytes, 37 refs): no name of its own; no part note`.

## 2026-12-27 · brainlord-F3 · metrics
Documented lists the units that miss only a name: a note above the floor and their comments are there, but the name is generated (`code_0A1234`). A rename pass with `names` documents them. The `missing:` line says how many of the units without a name miss nothing else; the JSON report has `documented.onlyName` and `lists.onlyName`. How Documented is computed is unchanged.
Run: `npm run metrics <game> <region>`. Expect: `missing: N a name (M of them nothing else), ...` and a list "Only the name is missing: ...: M" with the units and their offsets.

## 2026-12-27 · brainlord-F2 · audit --sanity
User's rule: pointer tables and structs are asm. Only asset data (graphics, tile maps, palettes, sound) becomes a file; a table that code reads (pointers, offsets, struct records, numbers such as palette numbers or ids) stays a typed part of a block, so that patches can override it entry by entry. A part note still does not take a part off the `asset-parts` list: a table listed only by its name leaves it when it is named for what it holds (`number`, `numbers`, `num` now mark a table, like `ids`, `index`, `table`). Core guides 07 and 10 say why.
Run: `npm run audit -- --game=<game> --sanity --region=<region>`. Expect: the `asset-parts` fix "A table that code reads ... stays in the block"; after `names` renames brainlord us `icon_palettes_08xxxx` to `icon_palette_numbers_08xxxx`, the count falls by one.

## 2026-12-27 · robotrek-R8 · metrics, census
A routine that reads its return address and uses the table after its `JSR`/`JSL` (a list of `&Code` it jumps through) goes, by hand, into `notes/<region>/inlineTables.json`: `{ "<routine label>": "<how it reads the table>" }`. `metrics` then counts the typed data unit that starts at the byte right after each call to it as referred to and reached by that call, with the code it points at, and the call no longer goes on into the table; `census` stops following code after such a call and gives the byte after it no M/X entry. Core ignores the file: the extract and the build do not change. `names` and `blocks` take an entry along when they rename the routine. analysis `AGENTS.md`, "Routines that take an inline table".
Run: add `{ "JumpByMenuChoice": "reads its return address from the stack, adds the menu choice * 2 and jumps through the &Code list after the JSR" }` as `games/robotrek/notes/us/inlineTables.json`, then `npm run metrics robotrek us -- --top=200`. Expect: none of the 24 `code_list_0B...` tables under "nothing refers to" (115 places, 2483 bytes before; 91 and 2337 after), and accuracy 96.0 % to 96.3 %.

## 2026-12-27 · terranigma-R17 · build
A COP command that carries the bank of the same label in another operand (`^label` or `*label`) is the bank guarantee of its 2-byte `&label` operand, also with a hex offset (`( ^graphics_31E571, &graphics_31E571+430, ... )`), as long as both places are in one bank. Before, only the exact text (`^label`, `&label`) counted, so the rebuild refused such a pair with "COP &label is in bank $31, not in bank $09". Nothing else is loosened: the bank of another label, a bank number, or a struct member next to it is no guarantee, and `allowCrossBank` is unchanged (core guide 08, "COP operands with their own bank"). No region that passed before changes.
Run: the parked dry run of your Case (terranigma eu `c14-copy-colors-labels.json`). Expect: no "reference(s) to another bank", "rebuild: OK", and the byte-exact test passes with the current and the new blocks.

## 2026-12-27 · rs1-R24 · rebuild, structs
A last struct member without a delimiter (`map_args` of a map record) that starts where its part ends is now empty: the extraction no longer reads one record from the byte behind the part, so the rebuild no longer writes that byte. It prints as an empty list, `[ ]` on two lines, and writes nothing. A join that makes a record end with its part therefore keeps its size. No region that passed before changes.
Run: the parked join dry run of your Case (rs1 jp, `map_record_FB91` or `map_record_A755` joined into one `map-record` part, `blocks --dry-run`). Expect: `rebuild: OK ... (identical to the current build)` and `byte-exact test: passes`, no "104 bytes; was 103".

## 2026-12-27 · rs1-R25 · metrics
"Typed data that nothing refers to" no longer lists a label that the label before it, in the same part, runs on into: a list closed with `]!` on a line of its own (no delimiter, such as a script that ends without its end command), or text that ends in `[>]` with a string right after it. A loop head that only its own loop and the script before it reach is no longer a missing link. A list closed with `]`, a list whose last line before `]!` is a number such as `#FF` (the delimiter spelled as a value), the first label of a part, and a reference from inside the label's own range still count as nothing. Only the list changes; Accuracy does not.
Run: `npm run metrics rs1 jp -- --top=300`. Expect: none of the loop heads of event_scripts.asm under "Typed data that nothing refers to" (the 48, such as event_script_0E8183, event_shop_list_build at 0EBAE5 and event_script_0ED7AB, and 7 more of the same kind: 130 entries become 75); no game's count there grows.

## 2026-12-27 · harvestmoon-R1 · census, blocks
A block that grows in a LoROM region (or a HiROM chunk larger than a bank) now gets its place too. Core reports that growth as "larger than a page and cannot be placed: <chunk> (<n> bytes)", not as "No bank has room for <chunk>", and only the second was read: the `blocks` dry run named no "it grows at", and `census --resolve` stopped at it. Both now read either error: the dry run adds "(it grows at <op> at <offset> in <label>: ...)", and `--resolve` types that never-executed label `Binary` with a "grew to" line in `--log`, as for other growth.
Run: harvestmoon us, `blocks local/harvestmoon/specs/p3-census-intro.json --dry-run --game=harvestmoon --region=us`. Expect: "larger than a page and cannot be placed: chunk_008000 (32769 bytes) (it grows at LDA at 00AAB5 in loc_00AAA7: 2 bytes, 1 before the next line)". `census ... --resolve` with us-intro-newgame.cdl goes on past that error and logs "| 00AAA7 | Binary | test: chunk_008000 grew to 32769 bytes; ... |".

## 2026-12-27 · evermore-R9 · metrics
`metrics` gives a codec that cannot read a packed file's bytes alone (it throws on them, such as a codec that reads a directory elsewhere in the ROM) the ROM and the file's offset, `expand(rom, start, length)`, as extraction does; a split file still gets its bytes alone. Its checks (packs and unpacks to the same, ends where the file ends) run there. Codecs that read the file's bytes alone count as before; what core extracts and builds does not change.
Run: `npm run metrics evermore us`. Expect: the 26 SpriteBundle16/8 files are no longer disputed with "expand needs the whole ROM", and Accuracy is back near what it was before the bundles.

## 2026-12-27 · rebuild, structs
A list of plain values inside a record (`Byte[@0]`, `Byte[2]`) no longer takes away the delimiter of the untyped list the record stands in: when such a record was the last of a delimited list, the rebuild dropped the list's end byte (`02 07 08 09 FF` became `02 07 08 09`). No region that passed before changes.
Run: `npm test <game>`. Expect: the same PASS as before; a struct with a counted member as the last record of a list now rebuilds byte-exact.

## 2026-12-27 · rs1-R20 · structs
A struct member can exist by flag bits of an earlier member: `Type?[@N & mask]` in `types` of structs.json is present when the value of member N (a `Byte` or `Word` of the same record) AND the mask (`0x80` or `128`) is non-zero; an absent member takes no bytes and is not written. Extraction and rebuild both follow the flags, the rebuild those written in the `.asm`. Write a single nested record as `Type[1]?[...]`; a last struct member without a delimiter already runs to the next label or the end of the part. Opt-in: no struct changes by itself (core guide 07, "Members by flag bits").
Run: add a struct such as `"map_record": { "types": ["Byte", "Byte", "map_colour[1]?[@1 & 0x80]", "map_args"] }` with `json`, then set the part's type with `blocks` and its dry run. Expect: records without the bit read `map_record < #00, #00, [ ... ] >` with no colour, the scratch rebuild is identical, and byte-exact passes.

## 2026-12-27 · evermore-R8, terranigma-R15 · rebuild, module member types
A module member reference into a file, `!file+N` (hex, also `-N`), now builds: the rebuild splits the offset off the label and calls the member type's `write()` with `target.location` = the file's location plus N, and no `target.size`, as `&file+N` already worked. The extraction printed this form before; only the rebuild stopped on it with `Unknown label '!file+N'`. A plain `!label` builds as before (core guide 08, "Module member types").
Run: the parked dry run of your Case (evermore us `sprite-bundles-1.json`, terranigma eu `c13-map-meta-pointers.json`). Expect: no `Unknown label '!...+N'`; the byte-exact test of the region passes.

## 2026-12-27 · brainlord-F1 · review
`review --verified` prints the reason as it was stored, so an address a shell took for a variable (`$CF:8000` in double quotes) shows as missing right away. AGENTS.md writes the option in single quotes.
Run: `npm run review -- <part> --by=<you> --checked=type --verified='Read at $CF:8000 in the trace: ...' --dry-run`. Expect: a line `verified: "Read at $CF:8000 ..."` with the dollar sign.

## 2026-12-27 · rs1-R22, rs1-R23 · blocks, labels
Core names the target of a labels.json entry only when it lies less than 0x380 bytes past a label; farther it stays a number (a silent `#$D420`, a bare `AF00` in a struct member that the rebuild cannot read, or changed bytes for `^`). The `blocks` dry run now refuses a `labels` entry (`$XX`, `""`, `^`, `*`, `<`, `>`) whose target is that far, and names what to write: the text itself (`&part+N`), a rewrites entry from the exact target to the label, or for the bank the offset of the label (`^0E4A20`). Core guides 08 ("Far targets") and 10 say the same.
Run: a dry run of `{ "op": "labels", "set": { "22616": "$1C" } }` on rs1 jp. Expect: the error `labels 22616: $1C:D420 is item_technique_names+A00, 0xA00 bytes past the nearest label; core prints it as a number. Write "&item_technique_names+A00", or a rewrites entry 939040 -> 936480`.

## 2026-12-27 · rs1-R21 · blocks
`join-parts` of a data part that a typed pointer reaches keeps its name: `blocks` writes it into names/ at its first byte (or keeps the entry there), so a pointer table that named the records goes on naming them, and the join is no longer refused for "the text of 1 label(s) changes". A joined part that nothing reaches loses its name as before.
Run: the dry run of a join of records a pointer table reaches (rs1: local/rs1/specs/r201-display-object-join.json). Expect: "name <record> (<offset>) added in names/bankNN.json" per reached record, "text: ... identical", and names/ among the files that would change.

## 2026-12-27 · rs1-R19 · blocks
A `file` rename after other `file` operations in the same spec (a `remove`, a new `end`) keeps them: files.json is written with all of them, not with the rename alone. A rename of a file whose first byte has its old name in names/ is refused, and the error gives the `names` entry that renames both.
Run: a spec [file X remove, file Y end, file Y rename Z] with --dry-run, then without. Expect: files.json without X, Z with the new end; a file named in names/ gets "names its first byte ... rename it with names instead".

## 2026-12-27 · names
`names` refuses an entry whose `old` label sits at another address than the spec gives, and names that address (before: a warning, and the name was written at the wrong address). Where a label sits: the tag of its first instruction, its part in blocks.json, its names entry, or the offset its auto name ends in. It also refuses `"old": null` at an address where the extraction already prints a label. New: `"new": null` drops the names entry at `address` (`old` is its name); refused while the name is still used, unless another entry of the same spec gives the name to another address, which moves a misplaced name.
Run: a dry run with `{ "address": <offset of string_04EAC1 + 8>, "old": "string_04EAC1", "new": "x" }` (robotrek us). Expect: `X entry #1: 'string_04EAC1' is at 322241 (the file offset its name ends in), not at 322249`, nothing written. Move a misplaced name: `[{ "address": <wrong>, "old": "<name>", "new": null }, { "address": <right>, "old": "<label there>", "new": "<name>" }]`.

## 2026-12-27 · robotrek-R7 · names, merge
A part of one value whose line starts `<label> &`, `<label> ^` or `<label> *` (an `Offset` part: `addr_01C16C &addr_01C16C`) is now a label for `names`, `merge`, `audit`, `census`, `metrics` and `port`, as one that starts `<label> #` or `<label> [` was. Before, `names` said "old label ... is not defined" and `merge` "label ... not found". Parts of one value printed with `#` (`byte_01C7BF #01`) were read before and are unchanged.
Run: `npm run names -- <spec> --game=robotrek --region=us --dry-run` with `{ "address": 115052, "old": "addr_01C16C", "new": "<name>" }`, and `npm run merge -- local/robotrek/specs/n8-notes-us.json --game=robotrek --region=us --dry-run`. Expect: `add bank01.json 115052 addr_01C16C -> <name>` and `parts +1`, no error.

## 2026-12-27 · rs1-R18, terranigma-R16 · string delimiters
rs1-R16 gave the delimiters of `stringTypes.json` to the readers of the extract only for `gaia.config.ts` projects and for `blocks`. With `--game` (every game in gaia-games) `audit`, `audit --sanity`, `names`, `merge` and `port` still knew only `` ` ``, `~` and `|`: a label followed by another delimiter (`¦`, `§`) was a stray column-0 line, and its offset had no label. Now they read the delimiters of the region's string types with `--game` too.
Run: `npm run audit -- --game=rs1 --region=jp`. Expect: no "unexpected column-0 lines ... staff_roll_text ¦". With a string type whose delimiter is `§`, `audit --sanity` reports no `stale-types` "no label there" at its labels.

## 2026-12-27 · brainlord-R5 · metrics, audit, blocks
A reference with a bank mirror suffix (`$@sound_ids.b80`, `.b00`, `.b40`, `.bC0`, guide 08) refers to its label. Before, the reader of the extract took `sound_ids.b80` for a label `b80` of a block `sound_ids` and dropped it: `metrics` listed such data under "nothing refers to" and did not verify it, and `audit` and `blocks` did not count the reference either. `block.label.b80` was read right already.
Run: `npm run metrics brainlord us -- --top=400`. Expect: `sound_ids` (08B9E9, 130 bytes) no longer under "Typed data that nothing refers to", and that count one lower.

## 2026-12-27 · blazer-R7 · metrics
"Typed data that nothing refers to" lists every place its count holds, however small; before, places under 64 bytes were counted but not listed, so a count of 13 could stand above no entry. A report keeps the largest 100 places: when the count holds more, the "... N more" line says so instead of pointing at `--top`.
Run: `npm run metrics blazer us -- --top=50`. Expect: under "Typed data that nothing refers to, N bytes ...: 13" all 13 places, the largest first; `lists.unreferencedData` of `--json` has the same 13.

## 2026-12-27 · metrics
A fourth number, **Documented**: the share of mapped bytes whose routine, part or file has a name of its own, a part note above the floor (15 words or more, 5 words beyond its label, no TODO or `??`, not one of more than 10 notes that begin alike) and, in a routine of more than 16 instructions, a comment on one instruction of each 8. Block notes count nothing. It starts low in every game and says nothing about whether the notes are right (guide 04, "Documented"). The report is format 2 and lists the undocumented units, the largest first, and the thin notes; `audit` counts the notes below the floor. A drop only warns.
Run: `npm run metrics <game> <region>`. Expect: `documented N %` in the first line, a `Documented` line with what the units miss, and the lists "Undocumented, the largest first" and "Thin notes".

## 2026-12-27 · audit --sanity
Two new `read` checks for the rule that blocks describe code and text only (core guides 07 and 10). `file-types`: file types whose `type` is not built in, or is `Binary` while their view or name says what they hold, or contradicts their view, each with the built-in type to use. `asset-parts`: data parts of blocks.json whose struct or name says graphics, map, palette, sprite layout or sound (`&PaletteAnimStep`, `sprite-set`, `MenuBgPalette`, `SpcDriverBlock`); parts under 16 bytes and names of indexes (pointer, id, table, list, entry, track, script, ...) are left out. Both guess from words: read each place before you act.
Run: `npm run audit -- --game=<game> --sanity --region=<region>`. Expect: the two lines `file-types` and `asset-parts` with their places (blazer us: 2 and 7, `PaletteAnimLists` among them). Set a type with `json`; make an asset part a file with `to-file` and a file type of that type.

## 2026-12-27 · file-types
The `type` of a file type in `fileTypes.json` now has a fixed set of values, each with a meaning (core guide 10, "Types"): `Bitmap`, `Tileset`, `Tilemap`, `Spritemap`, `Palette`, `Music`, `Sound`, the new `SoundProgram` (SPC driver uploads) and `Filler`, and `Binary` for what is not known yet. The ROM explorer sorts and shows files by it. Loading a region with another value (`Unknown` included) prints one warning line; extraction and rebuild ignore the type, so setting it changes no byte. The rebuild now takes an extracted file to its entry by its file type, not by that type's `type`. New in guides 07 and 10, User's rule: blocks describe code and text only; graphics, maps, palettes, sprite layouts and sound are files with a file type, and a codec covers a format's edge cases.
Run: `npm test <game>`. Expect: still PASS, and `Warning: fileTypes.json of <region>: type "Unknown" of ... is not a built-in file type` in blazer, iog, robotrek and rs1 until their `Unknown` types are `Binary` or `Filler` (`json`: `{ "file": "fileTypes", "path": ["Filler", "type"], "set": "Filler" }`).

## 2026-12-27 · audit --overrides --state, blocks
`audit --overrides --state` gives every entry of overrides.json a verdict from the extractor itself: `needed`, `partly` (some keys change nothing), `redundant` (the state already arrives with those values on every read) or `dead` (never read). `--spec=<path>` writes a `blocks` spec that removes and trims them, checked in rounds to leave the asm of every block the same. A `blocks` `overrides` operation that sets an entry which changes nothing now says so in a warning.
Run: `npm run audit -- --overrides --state --spec=local/<game>/specs/overrides-clean.json --game=<id> --region=<r>`, then `npm run blocks -- local/<game>/specs/overrides-clean.json --dry-run --game=<id> --region=<r>`. Expect: terranigma eu 9,760 of 12,566 entries removed or trimmed, blazer jp 2,426 of 2,792; the dry run says "identical to the current build", 0 labels gone or new, every label's text identical. Read guide 06, "When an override is right", before you add one again.

## 2026-12-27 · audit --overrides, audit --sanity
`audit --overrides` lists the entries of overrides.json that cannot act: at no instruction the extractor reads (in a data part, a file, the middle of an instruction, code printed as hex), and in a region that extends another the entries with the same offset and value as there. `audit --sanity` counts the first as `dead-overrides` (level wrong), so the gate and `npm start <game>` show it.
Run: `npm run extract <game> <region>`, then `npm run audit -- --overrides --game=<id> --region=<r>`. Expect: terranigma eu 11 dead of 12,566 (e.g. 1105559 {"M":0,"X":0}: 1 byte(s) into the instruction at 10DE96), brainlord jp 373 the same as in us; remove the dead ones with a `blocks` spec of `{ "op": "overrides", "set": { "<offset>": null } }`.

## 2026-12-27 · feedback
Feedback has a fifth kind, `concern`: something you think is wrong or risky and cannot settle yourself; the entry says what you saw and what you would do. Write concerns there, not only in chat, and write feedback before you stop and after a take-back, one entry per topic (`note F<n>` adds to one). `npm start <game>` shows a Feedback block: your open entries and the answers of the tools since your last commit. The tools agent may answer `user`: passed on to User, the entry stays open.
Run: `npm run feedback <game> -- new concern "<title>" "<what you saw, what you would do>"`, then `npm start <game>`. Expect: the entry under "Feedback", and in gaia-kit `npm start` under "For User".

## 2026-12-27 · json --format, blocks, json
Every database file of a region is written in one layout per file name (analysis AGENTS.md, json, "The layout of the database files"): overrides, types, labels, rewrites, structs, fileTypes and records one entry per line (`"32768": { "M": 1, "X": 1 },`), groups one scene per line. `blocks` (types, overrides, rewrites, labels) and `json` write that layout; before, `blocks` wrote 4 lines per override and `json` a new struct over several lines. The first `blocks` operation on overrides.json of a file in the old layout rewrites the whole file, so put the file into its layout first: `json --format` does that and checks that the JSON values stay the same, no rebuild needed. `npm start <game>` names the files that are not in their layout.
Run: `npm run json -- --format --game=<id> --region=<r> --dry-run`, then without `--dry-run`, then `npm run commit <game>` with the layout alone. Expect: `format   overrides.json: 50226 -> 12568 lines` (terranigma eu), and `0 file(s) would change` when run again.

## 2026-12-26 · rs1-R17 · audit --sanity, blocks
A reference to the first byte of a part that prints as the part before it plus a distance (`field_tile_atlas_descriptors+2000, X`) comes from a rewrites.json entry at that offset, mostly one from before a `split-part` cut there. `audit --sanity` lists them as `rewrite-at-part`, and `split-part` at such an offset warns with the operation that removes it.
Run: `npm run audit rs1 -- --sanity`. Expect: `rewrite-at-part` 3 (field_tile_attributes, scene_object_templates, ...). A `blocks` spec `[{ "op": "rewrites", "set": { "837632": null, "111037": null } }]` as a dry run: byte-exact, 10 labels read with the part's own name.

## 2026-12-26 · rs1-R16 · string delimiters
The rebuild takes what may follow a label, and what ends a symbol, from the delimiters of the region's string types instead of a fixed list of `` ` ``, `~` and `|`: a fourth string type with a delimiter such as `¦` assembles. A delimiter that means something else in the asm (`@`, `$`, `#`, `[`, a letter ...), or two types with the same one, stops the load with an error that names it (core guide 09, "delimiter"). The analysis commands read the delimiters from the region's `stringTypes.json` too (and `blocks` from a string type its spec adds), so notes, names, port and the label check of `blocks` see such a label.
Run: the Case of rs1-R16 (`local/rs1/specs/r161-staff-roll.json` with `"delimiter": "¦"`). Expect: the dry run passes, with the byte-exact test, and no "named label(s) disappear: staff_roll_text".

## 2026-12-26 · robotrek-R6 · rebuild of strings
The rebuild writes a character that a `modifiers` byte makes (dakuten: `が`) as its base character and that byte, as the ROM has it; before, it dropped the character and everything after it moved. A character the string type cannot write now stops the rebuild with "'<c>' is in no layer of the type, and no modifier makes it" instead of vanishing.
Run: the Case of robotrek-R6 (`local/robotrek/specs/jp-unk36-end.json` as a dry run). Expect: the kana grid at 01E71A rebuilt byte for byte; the byte-exact test no longer lists chunk_018000 from 01E787 (68 bytes differ instead of 5997, none of them in a string).

## 2026-12-26 · terranigma-R14 · blocks
A part named `binary_X`, `code_X` or `loc_X` takes the generated name of its own type when a `type` operation sets it, for every type now (`text_X`, `actor_header_X`), not only Code and Binary. `{ "op": "generated-names" }` does it for every such part of the region at once, without names entries.
Run: `npm run blocks -- <spec with [{ "op": "generated-names" }]> --dry-run`. Expect: "N part(s) took the generated name of their type", the byte-exact test passing, and all labels identical apart from the renamed ones (terranigma eu: 3117).

## 2026-12-26 · terranigma-R13 · blocks
`to-file` makes the part note of the part the block note of the new file, in the bank of the file's first byte, and a `file` rename takes it along: no orphan part note for `merge --check` any more. Where the part also had a block note, the part note stays and the log says so.
Run: a `to-file` dry run of a part with a part note. Expect: "note     the part note of <part> becomes the block note of the file" in the log, and afterwards `merge --check` without an orphan.

## 2026-12-26 · blazer-R6 · metrics
A string that ends in `[>]` and runs on into the next string, as core guide 09 describes, fits its range: it is no longer listed as "the text has no end of its own". One whose `[>]` runs into anything else still is.
Run: `npm run metrics blazer jp`. Expect: "does not fit the type: 3", the [1A] and [FF] strings only.

## 2026-12-26 · guide 10 · codecs of a game and how to check them
A codec of a game stays in the game's code module and gives a view format (indexed-image, palette, tilemap) where it can, so that render draws it. Check every codec with your eyes, not only with the byte test: render for a view format, Board and encodePng of @gaialabs/view in a local script for a scene. No PNG encoders or renderers of your own.
Run: `npm run render -- --game=<game> --region=<region> <a file whose view is a codec of the game>`. Expect: a PNG, or "render cannot draw" for a format of the game's own, which a script with Board draws.

## 2026-12-26 · audit · --unnamed
`audit --unnamed` lists the labels that still have a numbered name (`code_00BA4B`, `trigger_list_0537FC`) and that something refers to, most references first, with the first lines of each; `--kind=<kind>` keeps one kind, `--json=<path>` writes all. It replaces game scripts that list unnamed labels.
Run: `npm run audit -- --unnamed --top=10`. Expect: "N referenced label(s) with an automatic name", then ten labels with their references and first lines.

## 2026-12-26 · merge · add to a note
A note value `{ "add": "text" }` adds to the note instead of replacing it (an array of lines starts new lines); it makes the note where there is none, and refuses text the note already holds. Scripts that read a note to write it back with a sentence more are no longer needed.
Run: `npm run merge -- <spec> --dry-run` with `"partNotes": { "<routine>": { "add": "One more sentence." } }`. Expect: the note of that routine changes, and what it said stays.

## 2026-12-26 · audit · --matrix and --group retired
`audit --matrix` and `audit --group` print a warning and go in the next release: no session used them. The references of one block are in `audit --block=<name>`, every list in `audit --json=<path>`.
Run: `npm run audit -- --matrix`. Expect: a line "audit --matrix goes in the next release" that names what to use instead.

## 2026-12-26 · render · pictures of files and ROM ranges
New command `render`: a PNG of each named file with its view (`--palette=<file>` for colors), or of ROM bytes with `--range=<start>-<end> --bpp=N`. No more PNG encoders in game scripts: a script that draws a scene uses `Board` and `encodePng` of @gaialabs/view.
Run: `npm run render -- --game=<game> --region=<region> <a file with a view>`. Expect: one line per file ending in the path of a PNG under local/<game>/reports/render/<region>/, and the tiles in it.

## 2026-12-26 · metrics, npm start, npm run commit · by twin, trend, setbacks
`metrics` of a region that extends another counts "by twin": a byte that nothing in this region supports is verified where `port` finds the same bytes or code in the base region, with the same type there, verified there. Robotrek JP goes from 2.7 % to about 60 % accuracy this way. With the next gaia-games update, `npm start <game>` shows the trend and `Next:` lines for each region, and "Port only" until the base region is ready (thresholds in metrics/settings.json); `npm run commit` refuses a metrics setback without a `- Metrics <region>: <why>` changelog line.
Run: `npm run metrics <game> <region>` in a region that extends another. Expect: "... by the twin in <base>" in the Accuracy line, or "By twin: not counted" and why.

## 2026-12-26 · audit --sanity, guide 04 · hidden-type, pitfalls
`audit --sanity` has a new `wrong` check, `hidden-type`: a typed part (a text, a struct) with a `Binary` entry of types.json at its start, which wins, so the part prints as hex. Terranigma EU has one today. Guide 04 has a table of the pitfalls that cost the most time so far, from all seven games.
Run: `npm run audit -- --sanity --game=<game> --region=<region>`. Expect: a `hidden-type` line; at 0, or with the parts to correct. Then read guide 04, "Pitfalls seen so far".

## 2026-12-26 · port · second region from the base
Map the base region (the one the others extend, usually us) to the end first. Then `port` finds each of its parts and files in the other region, by bytes or as the same code with other addresses, and writes a `blocks` spec and a `names` spec of what matches for certain. Everything else is listed by class for you to read: conflict, similar, missing.
Run: `npm run port -- --game=<game> --region=jp --out=<spec> --names=<spec>`, then both specs with `--dry-run`. Expect: "Exact: the spec takes these", and a dry run that stays byte-exact.

## 2026-12-26 · feedback · tell the tools agent how it works
`npm run feedback` writes `plans/feedback.md`, which the tools agent reads at its start and answers: what saved you time (`works`), what slows you down (`friction`), a mistake of yours and how you found it (`pitfall`), an `idea`. At most one entry per session; say what it cost and what would have helped.
Run: `npm run feedback <game> -- new works "<title>" "<what happened>"`. Expect: "F1: written in ..., and committed there".

## 2026-12-26 · requests, messages · one entry at a time
`plans/requests.md` and `plans/messages.md` are changed with `npm run request` and `npm run message` of gaia-games (with its next tool update), never with an editor: an editor writes back the copy it read, and that reset statuses and lost `Kit` lines. Each call locks the file, changes one entry and commits that file in `local/<game>/` at once. `npm run commit` refuses a change to them that goes backwards: a status, a tick, or a `Kit`, `Retest`, `Note`, `Done` or `Withdrawn` line that is gone. Your own Case text may still change.
Run: `npm run request <game>`. Expect: your open requests. Then, for a retest, `npm run request <game> -- done R<n>` or `-- reopen R<n> "<what you saw>"`; it says "changed ..., and committed there".

## 2026-12-26 · metrics · fewer false disputes
`BRK` no longer makes code disputed in a game whose BRK vector leads to a handler (Robotrek, Terranigma, Evermore, Soul Blazer): it can run there. `audit --suspects` still lists it. The row "Verified" is called "Accuracy", as in the gate. A trace made with another ROM is left out with a warning, and no longer stops the gate.
Run: `npm run metrics terranigma eu`. Expect: no "has a BRK" under Disputed, and a row "Accuracy".

## 2026-12-26 · metrics, review, trace
Three new commands. `metrics` measures a region: how much is mapped, how much of that something supports, how much is named, with the places that hold each number back. `review` records what you read and checked, `trace` keeps what an emulator ran as evidence. gaia-games gets `npm run metrics`, the numbers in the gate and the reports in `metrics/` with its next tool update, which also ends the `unfinished` mark; until then nothing changes in your loop.
Run: `npm run metrics <game> <region>`. Expect: Mapped, Accuracy and Named in percent, then the lists "Disputed", "does not fit" and "nothing refers to", largest first.

## 2026-12-26 · terranigma-R11 · blocks file split
The `file` operation takes `split` (`true` or `null`), for a HiROM record that goes on in the same half of the next bank; its overlap check counts only the halves it covers. The warning for a block removed with its last part now says how to move its note (`merge`, then `merge --check` and `--prune`).
Run: the samples spec with `{ "op": "file", ..., "split": true }` for the three records that cross a bank, in place of the `json` operations, as a dry run. Expect: the byte-exact test passes; no "unknown key 'split'".

## 2026-12-26 · evermore-R7 · audit --sanity
A new check `binary-in-code` (level `read`): `Binary` entries of types.json inside a Code part that the code before runs into, because its last instruction does not end the flow, and the rest of the run of hex after one. Each hit names the part and that instruction.
Run: `npm run audit -- --game=<game> --region=<region> --sanity`. Expect: a `binary-in-code` line; on evermore us before its bank 0C cleanup, 21 places such as binary_0CBCDC after 'STA $04B9' of code_0CBC42.

## 2026-12-26 · terranigma-R12 · blocks file sameBank
The `file` operation takes `sameBank` (a name, or `null`), so files reached by 2-byte offsets from an origin block stay in its bank in the normal build; with `upper: true` they stay in the half the origin is in. A pointer into the middle of a file gets a `rewrites` entry to the start of the file and prints as `&file+N`: keep the file whole, do not split it for a label (core guides 08 and 10). The "pointer target(s) lie inside a file" error now says so.
Run: the tile animation spec plus one `rewrites` operation (each step's source -> the start of its tiles file) and `{ "op": "file", "name": "<tiles file>", "sameBank": "tile_anims_1D", "upper": true }` for each tiles file, as a dry run. Expect: the rebuild is OK with no "Offset out of range", and the byte-exact test passes.

## 2026-12-26 · terranigma-R10 · blocks rename
`rename` also rewrites an `origin` that names the renamed block, its own or that of another block, so a block that is its own origin can be renamed without a `set` after it.
Run: `[{"op":"rename","block":"<a block that is its own origin>","to":"<new name>"}]` with `--dry-run`. Expect: no "origin ... is not the name of a file or block", and the byte-exact test passing.

## 2026-12-26 · robotrek-R4 · blocks pointer targets
The hint for a pointer target without a label names the pointer (`<label> in <file>`) of each target. A target inside a file of files.json gets its own line, with the file, and no `types` spec: no label can be there, so the bytes at the pointer are most often not a pointer. Every rebuild error of the new state was already listed.
Run: the dry run of `local/robotrek/specs/jp-unk36-end.json`. Expect: "2 pointer target(s) lie inside a file of files.json ...: 0E7FD0 in file bitmap_0E6B45 (pointer: map_meta_030000 ...)", after the 9 rebuild errors.

## 2026-12-26 · blazer-R4 · blocks file rename
`{ "op": "file", "name": "<old>", "rename": "<new>" }` renames a file of files.json. The entry keeps its place; its block note, the references to it and the text that mentions it (docs, notes) follow, and the old name goes to aliases.json. A region that extends this one keeps its own files.json: run the same spec there.
Run: `[{"op":"file","name":"graphics_04B000","rename":"title_logo_tiles"}]` (blazer us) with `--dry-run`. Expect: "file graphics_04B000 -> title_logo_tiles", every label text identical, the byte-exact test passing, the docs and notes that mention it listed.

## 2026-12-26 · terranigma-R8 · blocks type
A `type` operation that makes a `binary_X` part Code (or a `code_X` / `loc_X` part Binary), X its start, also gives it the generated name of its new type: `code_X` (or `binary_X`). Its part note and the text that mentions it follow; a name of its own in names/ stays. A `type` of the type a part already has does only the rename, so a part that an earlier retype left misnamed clears `name-type` without a name of its own.
Run: `[{"op":"type","part":"binary_0081DA","type":"Code"}]` (terranigma eu) with `--dry-run`. Expect: "name binary_0081DA -> code_0081DA", every label text identical, the byte-exact test passing.

## 2026-12-26 · blazer-R5 · guide 08, return addresses
A return address pushed with `LDA`/`PHA` for an `RTL` or `RTS` takes one `rewrites` entry per target, from the word (target - 1) to the target: every push of it then prints `&target-1`, which follows the target. The tools did not change. Guide 08, labels.json.
Run: `[{"op":"rewrites","set":{"11541":11542}}]` (blazer jp) with `--dry-run`. Expect: the byte-exact test passing, 8 labels read differently (code_0FBB60, ...).

## 2026-12-26 · rs1-R14 · guide 10, reads past the end of a file
Guide 10 has a section on reads past the end of a file: how to prove the extra bytes are unused (VRAM, RAM, overwritten, a zero-fill test), and the rule that a harmless over-read is written in the notes of the reader and of the file, not fixed with a chain, a patch or a tool feature. The tools did not change.
Run: read guide 10, "Reads past the end of a file". Expect: the steps and an example note.

## 2026-12-26 · files.json, copdef.json · layout
`blocks` writes files.json with one line per file and copdef.json with one line per command (its `conditions` one per line under it), as iog us has them, whatever layout the file had; keys keep their order. A file in another layout gets a warning, and `[]` rewrites blocks.json, files.json and copdef.json in that layout and changes nothing else. `json` adds a key next to one-line objects on one line.
Run: `npm run blocks -- <a spec of []> --game=<game> --region=<region> --dry-run`. Expect: "format ... files.json: layout only, nothing else changed" (and copdef.json) where the layout differs; then without the dry run, the same JSON in one line per entry.

## 2026-12-26 · rs1-R13 · labels on PEA
A `labels.json` entry on the operand of a `PEA` no longer crashes the extract ("Cannot use 'in' operator ... &code_...-1"): the entry reads the word as the address itself, as on a 16-bit immediate, and no code is noted at the address after it. A `PEA` without an entry is read as before, as a return address (`$&label-1`). Guide 08, labels.json.
Run: `{ "op": "labels", "set": { "<offset of the PEA operand>": "" } }` as a dry run. Expect: `PEA $&<label>` in the text, the byte-exact test passing.

## 2026-12-26 · robotrek-R1 · blocks copdef
`copdef` changes and removes (`null`) an entry whose name is not an identifier, such as `"59"` of a copdef named by hex ids. A new entry still needs an identifier as its name, so to rename one, remove it and set the new name with the same id in one operation.
Run: `{ "op": "copdef", "set": { "59": { "id": 89, "parts": ["Byte", "&Code"] } } }` as a dry run (robotrek jp). Expect: no "the name must be an identifier".

## 2026-12-26 · robotrek-R2 · merge, audit, blocks
The block name of an extracted file is its name up to the first dot, whatever the file type's extension: `spritemap_0E8000.raw.sprite.asm` is `spritemap_0E8000`, not `spritemap_0E8000.raw`. `merge --check` finds the bank of such files in files.json, and `audit` and the `blocks` checks name them by their block.
Run: `npm run merge -- --check --game=robotrek --region=us`. Expect: no "no strategy finds a bank" for a `.raw.sprite.asm` file.

## 2026-12-26 · robotrek-R3 · blocks
The ?INCLUDE closure check no longer calls a reference new when only the label it stands under is renamed, as the generated labels of a part retyped to a new struct are: a reference from the same file to the same label that had no ?INCLUDE before is known.
Run: the dry run of a spec that retypes a part to a struct of another name. Expect: "none from a new reference" for pairs that were open before.

## 2026-12-26 · blazer-R3 · blocks join-parts
A joined Code part keeps its name in `names/`: a reference to its start (a pointer table, a JSR) still gets a label inside the routine, and that label keeps the name, as US prints `StartWalkUp` inside `StartIdleUp`. A joined data part loses its name as before, and references to it read `p+N`.
Run: a dry run of `join-parts` of Code parts whose starts a pointer table names (blazer jp `jp-join-06.json`, without the joins already made). Expect: no "the text of N label(s) changes", the same number of labels before and after.

## 2026-12-26 · evermore-R6 · audit --sanity
`called-hex` leaves out a lone `#00` that code branches to: a `BRK` trap that the game stops at when a check fails. The assembler writes `BRK` with its signature byte, so the trap cannot be a 1-byte Code part; keep it a 1-byte Binary part with a note.
Run: `npm run audit -- --sanity --game=evermore --region=us`. Expect: `binary_0F9E76`, `binary_0FB2AB` and `binary_0FB2DD` no longer under called-hex.

## 2026-12-26 · audit --sanity
New: counts where a map contradicts itself or says less than it knows (code hidden by types.json, called routines printed as hex, tables that run on into code, entries that do nothing, unread gaps), each with its reason and remedy. The byte-exact test sees none of these. Core guide 04, "Byte-exact is not mapped", and 06, "Read the gaps", say what a good map looks like and how to read a gap.
Run: `npm run audit -- --sanity --game=<game> --region=<region>`. Expect: a `wrong` list that must reach 0, before you map new ground.

## 2026-12-26 · blocks to-file
`to-file` removes the types.json entries inside the range that becomes a file. They used to stay: 12,095 of the 12,127 dead entries of Terranigma came from there. Entries of earlier steps stay until you remove them.
Run: one `types` operation that sets every `stale-types` offset of `audit --sanity --json=<path>` to null, with `--dry-run`. Expect: "0 generated label(s) gone" and the byte-exact test passing.

## 2026-12-26 · rs1-R11 · blocks
A part removed with `{ "op": "part", "remove": true }` whose first byte another part or a file starts at after the spec (a file moved back over it with `file` and a new `start`) no longer counts as a named label that disappears: its references print the new name at the same offset, and the text check reads them so. Its `names/` entry is dropped. The byte-exact test must pass.
Run: the spec that removes `command_pool_index_end` and starts `command_pool_graphics_1c` at 929312, as a dry run (rs1 jp). Expect: "label command_pool_index_end goes to the part or file that starts at 929312 now", no "named label(s) disappear".

## 2026-12-26 · rs1-R12 · layout
Guide only. A chain starting at the start of a bank is not luck: the packer places chains before any other file, each at the start of its own page unless another chain took it. Core guide 10, "Layout on rebuild".
Run: a normal build of rs1 jp. Expect: the log lines `Chain field_sprite_sheets_13: ... from 098000` and `Chain field_sprite_sheets_14: ... from 0A0000`.

## 2026-12-26 · evermore-R5 · register names
The eight SNES register names made only of hex digits are now `A1B0_` to `A1B7_` (the DMA source banks, `$4304`-`$4374`): a Binary line `#A1B1` builds as the bytes $A1 $B1 again, not as $4314. Extracts that refer to those registers print the new names; a patch that writes `STA $A1B0` without a local `!A1B0` tag must write `$A1B0_`. `names` refuses a RAM name made only of hex digit pairs (`BEEF`).
Run: the `sound-1` blocks dry run again (evermore us). Expect: no difference at 01AF8E, the byte-exact test passing.

## 2026-12-26 · iog-R4 · blocks
`blocks` always writes blocks.json in the canonical layout; a file in plain `JSON.stringify` layout no longer keeps it, and gets the "not in the canonical format" warning. A spec of no operations (`[]`) rewrites such a file in that layout and nothing else.
Run: `npm run blocks -- <a file holding []> --game=iog --region=us --dry-run`. Expect: "layout only, 0 blocks changed" and 1 file that would change; without `--dry-run` it writes, and a second run says nothing to change.

## 2026-12-26 · brainlord-R4 · blocks
`join-parts` drops the name of the joined-away part from `names/` (its start is no longer a label), and the text check reads an old reference to it (`with`, `with+2`) as the part it joined plus the distance (`part+2`), when the byte-exact test passes. A part note of the joined-away part gets a warning. A cut from a file (`file-tail`, then `to-file`) no longer compares a reference such as `fields_gfx_6000+980` as `fields_gfx+980`: the check now knows where files start.
Run: the `n5-statue-blocks-us` and `n8-split-test-us` dry runs again (brainlord us). Expect: both pass; n5 prints "name speeds_2px_by_direction_y (1326268) dropped" and would change 2 files.

## 2026-12-26 · rs1-R10 · layout
Guide only. A free layout that fails or does not boot needs no packer feature: boot it, find the reader that takes a wrong address, and make that number a reference (`labels` on an immediate that builds a table address, a cut made too early joined, a chain for tables found from a bank start), or lift a loader's own bank limit with a patch. Core guide 10, "Layout on rebuild", and 13.
Run: nothing new; read 10, "Layout on rebuild", before asking for a layout feature.

## 2026-12-25 · blocks, json · short form, patch graphics
`blocks` and `json` could not check two kinds of region. One has patch graphics kept as deltas (`*.delta.json`): the scratch build did not unpack them. In the other a names file labels the first byte of a block written without `parts` (`{ "start", "end", "type" }`): the scratch extract gave that byte the name of the block, and the rebuild stopped with "Duplicate label" or "there is no such label". IoG US and Robotrek US had both.
Run: your spec again with `--dry-run`. Expect: "byte-exact test: passes with the current and the new blocks" in place of "the current blocks do not rebuild".

## 2026-12-25 · views
A file type (fileTypes.json) or a single file (files.json) may say how a program can show it: `"view": { "codec": "snes-planar", "bpp": 2 }`. Codecs: `snes-planar`, `mode7-tiles`, `mode7-map`, `bgr555`, `snes-tilemap`, and those that the game's own code exports as `codecs`. The ROM explorer reads it. Extraction and rebuild do not, so a view never changes a byte of a build. Set it with `json` on a type, and with the `file` operation of `blocks` on one file. Core guide 10, "Views".
Run: `npm test <game>`. Expect: a line "Views: <n> files" for each region; a view that cannot give back the bytes of its file fails the test.

## 2026-12-25 · evermore-R2 · stringTypes.json
A string type may name a codec, `"compression": "<name>"` (the `compression` export of the game's code, or a built-in one): each string is expanded on extraction and written as text, and packed again on rebuild. A string the codec does not pack back to its original bytes stays raw bytes, with a warning. Core guide 09, "Packed strings".
Run: a `json` op that sets `compression` on the packed text type, then a `blocks` dry run that types the text table with it (evermore us). Expect: the texts as strings in the extract and the byte-exact test passing; a warning names the first string the codec does not give back.

## 2026-12-25 · evermore-R4 · structs
A list that ends after a record of certain variants (a token with bit 7 set) needs no new feature: chain the records, a record that goes on has the next one as its last member (`"types": ["Byte", "expr[1]"]`), a last record has not. Core guide 07, "A list that ends after a record, not at a delimiter".
Run: a `blocks` dry run that types one expression this way (evermore us). Expect: the byte-exact test passing.

## 2026-12-25 · evermore-R3 · blocks
Where a retyped table's pointers lead into Binary data before it, the dry run no longer stops at "Unknown label '!...binary_00BBFD'" alone: it adds the `types` op that gives every such target a label, `{ "op": "types", "set": { "48125": "Binary", ... } }`. Put that op in the same spec, before the `type` op. Core guide 08, "Module member types".
Run: the dry run of `map_tile_table` as `MapTileRefHigh` (evermore us). Expect: "97 pointer target(s) inside Binary data have no label" with the op; with it in the spec, the byte-exact test passes.

## 2026-12-25 · rs1-R9 · rebuild, files.json
A build fails where a file sets the data bank to that of a label (`LDA #$^X`, `PHA`, `PLB`) and reads with a 2-byte address a target that shared X's bank in the original ROM but not in this build: "LDA &audio_sequence_pointers is in bank $04, but audio_service sets the data bank to that of spc_driver ...". A pinned layout never fails it. Keep such a file in place with the new files.json key `"sameBank": "<block or file with a fixed bank>"`. Core guide 08, "Reads through the data bank".
Run: `npm run rebuild rs1 jp` with `pinnedLayout` off. Expect: the three audio_service reads reported, and with `"sameBank": "audio_tables"` on spc_driver the build passes, spc_driver in bank $04.

## 2026-12-25 · rs1-R8 · records.json
A record of records.json may name a direct page long pointer and the routines that set it, `"longPointers": { "temp121C": ["BattleUnitPointer"] }`. After such a call, `LDA #$71` stored to the pointer's low byte prints as `LDA #$RB_battleUnit_action`, and `LDY #$0074` before `[dp], Y` as `LDY #$R_battleUnit_target`, with the same bytes. Core guide 06, "Through a direct page long pointer".
Run: `{ "op": "json", "file": "records", "path": ["battleUnit"], "set": { "fields": { "place": 112, "action": 113, "target": 116 }, "longPointers": { "temp121C": ["BattleUnitPointer"] } } }` in a `blocks` spec with `--dry-run` (rs1 jp). Expect: the byte-exact test passing and BattleMenuDispatch, loc_005180 and BattleUnitPlace reading differently.

## 2026-12-25 · mesen
How to set up the Mesen MCP server is now in core guide 03, "The Mesen MCP server": GaiaMesen 0.7.0 or later from a release or the local build (`net10.0`), one server per game started in gaia-games, with that game's `--mcp-lib-dir` and `--mcp-results-dir` in `local/<game>/`. A path with `mesen2-mcp` or `net8.0`, or results in a `gaia-*-baserom` folder, is an old setup. A server problem or a missing tool is a request with the topic `mesen`.
Run: `get_capabilities`. Expect: `serverVersion` 0.7.0 or later, `resultsDir` and `libDirs` in `local/<game>/` of gaia-games. Otherwise change the configuration as 03 says, and restart the client.

## 2026-12-25 · rs1-R7 · merge
`merge` takes the block note of a file that is not `.asm`: key it by its path in the extract (`system/graphics/bank0c_tiles_c000.bin`), with `blockNote` only. A note given as an array that holds something other than lines of text (an edit list without `{ "edit": ... }`) is now refused; before, it was written as `[object Object]`.
Run: `{ "system/graphics/bank0c_tiles_c000.bin": { "blockNote": { "edit": [ { "find": "<the old line>", "with": "" } ] } } }` with `--dry-run` (rs1 jp). Expect: "block +0 ~1" for that file and the bank file of its note to change.

## 2026-12-25 · evermore-R1 · json
`json` writes a new key one key per line, in the file's indentation, where its object is laid out that way, and a new file with 4 spaces. Before, a new key's value was one line, so a groups.json started by `json` was a single line.
Run: a spec that sets a whole group in a region without groups.json, with `--dry-run`. Expect: the diff shows the group over several lines. To reformat a file that is already one line, remove the groups and set them again.

## 2026-12-25 · blazer-R2 · census
census no longer removes a `Code` entry of types.json that lies inside a part the map already types `Code`: only where a part it types `Code` now starts. The labels that code outside the log calls (`code_0118F3`) stay; the summary ends with "N Code type(s) kept, where no part starts".
Run: the census of `jp-play2.cdl` for blazer jp again. Expect: its `types` operation no longer sets 71923, 74333 and the other skeleton entries to null, and the summary names 12 kept.

## 2026-12-25 · brainlord-R3 · blocks
The bank check of `blocks` leaves out a `#$&label` load whose routine also loads `#$^label` (or `*`) of the same label: a long pointer built from one label moves with its bank, as `audit` R-2 counts it since brainlord-R1.
Run: `[{"op":"set","blocks":["text_engine"],"movable":true}]` with `--dry-run` (brainlord us). Expect: no "lose their bank pin" error, and a `banks:` line ending in "N left out, their routine also loads the bank of the same label".

## 2026-12-25 · iog-R3 · rebuild --move-test
The move test is now the build of the byte-exact test with the named blocks moved: every other block keeps its original size and place, run by run, so a one-block move test no longer fails on blocks that the normal build packs elsewhere (chunk_028000, system_strings). Patches are left out, as in the byte-exact test.
Run: `npm run rebuild iog us -- --move-test=wa78_crazy_man --fill=FF`. Expect: "Pinned layout: 1790 files at their original location, 1 to place" and "Move test: 1 block(s) moved". A block that has `?BANK` in its region (wa78_crazy_man in jp) still moves only inside its bank: the error's hint says so.

## 2026-12-25 · brainlord-R2 · rebuild --move-test
`npm run rebuild <game> <region> -- --move-test` (gaia-games) builds a test ROM where every movable block (or those of `--move-test=a,b`) sits away from its original place and the old ranges hold one byte (`--fill=FF`, default 00). It writes `rebuilt/<region>/move-test.sfc` and `move-test.json` with the old ranges as SNES addresses, for a Mesen2 read watch. Core guide 08, "Move test".
Run: `npm run rebuild brainlord us -- --move-test=blue_bat --fill=FF`. Expect: "Move test: 1 block(s) moved, 1 old range(s) filled with $FF", and move-test.json with blue_bat's old range.

## 2026-12-25 · rs1-R5 · records.json, overrides.json
Fields of records in RAM that code reads through a pointer can have names: `records.json` holds each record's field offsets and the RAM names that point at one (`pointers`); `recordX` / `recordY` in overrides.json say what X or Y points at where the code loses track. `LDA $0004, X` after `LDX formationGrid` prints as `LDA $R_formationCell_posX, X`, with the same bytes. Core guide 06, "Records in RAM".
Run: `{ "op": "json", "file": "records", "path": ["formationCell"], "set": { "fields": { "state": 0, "posX": 4 }, "pointers": ["formationGrid"] } }` in a `blocks` spec with `--dry-run` (rs1 jp). Expect: the byte-exact test passing and the routines that read the cells reading differently.

## 2026-12-25 · rs1-R6 · labels.json
A labels.json value `"$7E"` or `"$7F"` on an immediate makes its 16-bit value a work RAM address, printed by the RAM name of mnemonics.json: `LDX #$8188` becomes `LDX #$S_bg1Scroll`. The bytes stay the same.
Run: `{ "op": "labels", "set": { "313354": "$7F" } }` with `blocks --dry-run` (rs1 jp). Expect: the byte-exact test passing and the labels that use it read differently; after the change, `LDX #$S_bg1Scroll` in the extract.

## 2026-12-25 · rs1-R4 · rebuild (free layout)
A free layout (no `pinnedLayout`) that would make the ROM larger than the original is packed again, each page filled as fully as its files allow, and the layout with fewer pages is kept. This applies in a region with a `crossPage` file or a `split` file larger than a page. Pinned builds and the byte-exact test are unchanged.
Run: `npm run rebuild <game> <region>` without `pinnedLayout`. Expect: "Packed by subset sum" when it helped, and the original size (rs1 jp: 1048576 bytes).

## 2026-12-25 · terranigma-R5 · blocks
`split-part` warns when its `name` ends in six hex digits that are not `at`, such as `code_0ECCD5` for 970005 (0x0ECD15). Such a name was another label of the part, so the dry run failed with a duplicate label and a label that disappears. A cut at a code label inside a Binary part works when `name` is that label.
Run: `{"op":"split-part","part":"binary_0ECCA5","at":970005,"name":"code_0ECD15"}` with `--dry-run`. Expect: text identical and the byte-exact test passing.

## 2026-12-25 · iog-R2 · blocks
The ?INCLUDE closure check of `blocks` compares references, not file pairs: a reference without an ?INCLUDE before, that a cut moves into a new file, is not new. Only a reference that had an ?INCLUDE, or did not exist, fails the spec.
Run: the dry run of the Case again. Expect: a warning "49 file pair(s) ... (48 before, none from a new reference)" and no refusal.

## 2026-12-25 · brainlord-R1 · audit
The bank-base hazard R-2 leaves out a 2-byte reference whose bank the same routine also takes from that label (`LDA #$&x` with `LDA #$^x` or `#$*x`). A command in a string (`[TypingSoundStop]`) is no longer a reference to the routine of that name, so it gives no R-2 entry and no "file pair without an ?INCLUDE". `*label` counts as a bank reference, `!label` as a module member.
Run: `npm run audit -- --game=<game> --region=<region>`. Expect: R-2 lists only references with no bank of their own (none in brainlord us), and no ?INCLUDE gaps from string commands.

## 2026-12-25 · blazer-R1 · census
The code from a branch target, or from a label typed `Code` in types.json, now ends at the end of its part at most. Before, it ran on to the end of the page and typed the next Binary part `Code`, such as FF padding nothing refers to.
Run: the census of the Case again. Expect: no `type` op for `binary_01FF4E`; every other operation as before.

## 2026-12-25 · rs1-R3 · blocks.json origin, chains
A block of 2-byte offsets can name the file or block they count from: `"origin": "map_stream_16_8000"`, set with `{ "op": "set", "blocks": [...], "base": null, "origin": "<name>" }`. Unlike `base`, it stays right when the build moves the block or its targets. An offset that does not fit in 2 bytes now fails the build instead of being written wrong. The files of a chain are placed in the order of their original place, so files.json may group them by scene.
Run: the `set` above with `--dry-run`. Expect: "text: N labels compared, N identical" and the byte-exact test passing. In a free layout, a target too far from its origin fails with "Offset out of range"; a chain keeps such files together.

## 2026-12-25 · rs1-R1 · overrides.json
A `D` key in `overrides.json` sets the direct page register at that offset, over any D that reaches it, like `M`, `X` and `B`: `{ "132319": { "D": 7936 } }`. Use it at a loop head after a `BRA` or `JMP` that only a branch back reaches, where D was set before the jump (guide 06, direct page names).
Run: `blocks` with `{ "op": "overrides", "set": { "<offset>": { "D": <value> } } }`, then `npm run extract <game> <region>`. Expect: the operands after the offset are named after D + nn, or keep their numbers where no name is there.

## 2026-12-25 · iog-R1 · blocks
A `split-part` of a data part at a label that already had a name keeps that name: the dry run no longer reports the references to it as changed (`'@sFA_diary_menu' became '@actor_def_0B8000+5A3F'`).
Run: the parked `split-part` dry run again. Expect: "text: N labels compared, N identical", no "text of 1 label(s) changes".

## 2026-12-25 · requests
A request in `local/<game>/plans/requests.md` has a status tag after its id: `- [ ] R3 {open} ...`. A tool agent sets the tag and writes `Kit (<date>, <status>):` lines under the entry, and nothing else of the file. When the tools you run answer one of your requests, `npm start <game>` says so.
Run: `npm start <game>`. Expect: "Built in the tools you run now" for a request that is fixed; retest it with its Case, tick `[x]`, and unpark the plan item.

## 2026-12-25 · terranigma-R2 · census, blocks
"No bank has room for <chunk>" names the instruction that makes the chunk grow: one that needs bytes of the next line or part, such as a JSR decoded from the last two bytes of a part. `census --resolve` types that instruction's never-executed label Binary instead of the last label of the bank.
Run: the `blocks` or `census --resolve` command that failed with "No bank has room". Expect: the error names a label and its instruction; `--resolve` settles it within a few passes.

## 2026-12-25 · terranigma-R1 · census
A cut keeps the label the extract has at its offset: a name from the names files, else a generated label of any kind (a code label inside a Binary part, too). Before, the cut was named `binary_<offset>` and references to the old label became offsets from the part before.
Run: `blocks <census spec> --dry-run`. Expect: no "label(s) disappear" for labels at the cuts.
