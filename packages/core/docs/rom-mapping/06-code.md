# 06 Code

## How extraction finds code

Core starts from the parts in `blocks.json` and the names, types and overrides, then follows branches, calls and typed pointers. It tracks M, X, the data bank and the stack on the way. It gives labels to whatever it reaches inside your blocks, so you declare ranges and types, not every routine.

A place that a branch or jump inside the part reaches is read as a label of the routine around it. When a call, a pointer or a handler address read later shows that it is a routine of its own, core reads the part again and starts a routine there. A name does not change this: a named place is read like an unnamed one.

Every range you want extracted must be inside a block or file. What is in neither is not in the rebuild.

## blocks.json

```json
{
  "system": {
    "boot": { "start": 32768, "end": 33901, "type": "Code", "scene": "engine" },
    "diary_menu": {
      "scene": "diary_menu",
      "movable": true,
      "parts": {
        "DiaryMenu": { "start": 778807, "end": 778956, "type": "actor-def" },
        "DiaryLegend": { "start": 783931, "end": 783975, "order": 784047, "type": "&DialogString" }
      }
    }
  }
}
```

The first key is the group. A block without `parts` is itself one part.

| Block property | Meaning |
|---|---|
| `scene` | Sub-folder of the extracted file |
| `movable` | `true`: may be placed in any bank. Default `false`: the file gets `?BANK nn` and keeps its bank |
| `crossPage` | `true`: the code runs on over the end of a page into the next block (an instruction across `$xx:7FFF`/`$8000`, or a fall-through). With `pinnedLayout` it keeps its original location across the page; without it the block is packed like any other |
| `order` | Sort position |
| `base` | 2-byte pointers in the block are offsets from another origin, see [08](08-references-and-banks.md#tables-of-offsets) |
| `postProcess` | Special conversions: `Lookup`, `Label`, `Extract`. Rarely needed |
| `direct` | Value of D in the block's code, for [direct page names](#direct-page-names). Overrides `directPage` of config.json |
| `index` | WRAM address of the slot that X (and Y) holds in the block's code, for [direct page names](#direct-page-names) |
| `indexY` | The slot that Y holds, when it is another kind than X's (default: `index`) |

| Part property | Meaning |
|---|---|
| `start`, `end` | Decimal file offsets, end exclusive |
| `type` | `Code`, or a data type, see [07](07-data-structs.md) |
| `order` | Position in the extracted file, independent of the address |
| `direct`, `index`, `indexY` | As for the block; the part's value wins |

`compressed` and `upper` are properties of files, not of parts.

Constraints:

- No part and no block may cross a 32 KB page, except code that runs on over the page end (an instruction across `$xx:7FFF`/`$8000`, or a routine that falls through): keep that routine in one part and mark its block `crossPage`. Split everything else at the page border.
- On rebuild the parts of a block are written one after another. A **hole** in a block (a part that moved out) therefore shifts everything after it. Split the block at the hole.
- `movable` and `?BANK` exist in core. Do not ask for a feature that pins or frees a bank.

## Direct page names

A one-byte operand is named after the mnemonic at its WRAM address once core knows that address. It is opt-in: set `"directPage": 0` in config.json (the D most of the game's code runs with), or `direct` on a block or part. Without either, direct page operands stay numbers.

- **Plain operands** (`$nn`, `($nn)`, `[$nn]`, `($nn), Y`, `[$nn], Y`) are named after the mnemonic at D + nn.
- **Indexed operands** (`$nn, X`, `$nn, Y`, `($nn, X)`) are named only in blocks with `index`: X holds a slot, so the name is the mnemonic at D + index + the offset of X in the slot + nn. Name the fields of one slot in mnemonics.json at that slot's own address (Brain Lord: objects at `$0F00`, menus at `$0480`, the player at `$0880`; IoG: actors from `$1000`), and give each block the slot its code works on. In a block where X is a counter or a table index, leave `index` out.
- **D is followed through the code**: every routine starts with the value set for its part. Core keeps the constants in A, X and Y (immediate loads, transfers, `TDC`) and the stack with the width of each push, so `TCD` and `PLD` give D its new value: `LDA #imm`, `TCD`; `LDX #imm`, `PHX`, `PLD`; `PEA`, `PLD`; `PHD` … `PLD`. When the value is not known, D is unknown, and the operands keep their numbers until it is known again.
- **X and Y are followed too**: a load of an unknown value (`LDX $1C`) is the base of a slot, `INX`/`DEX`/`INY`/`DEY` move the offset, and `PLX`/`PLY` give back what was pushed. A register with a constant (`LDX #$0300`) gives the exact address, with or without `index`.
- **Where the state ends**: after a `JSR` or `JSL`, A and the values in X and Y are unknown, but X and Y keep the slot they point at, so indexed operands after the call are still named. A branch back inside the routine (a loop) keeps the registers its turns leave the same; one that its turns change is unknown after it, and indexed operands with it **keep their numbers** until it is loaded or pulled again. Where forward branches meet, only what is equal on all ways stays known. Code after `JMP` or `RTS` that no branch reaches starts like a routine. After `BRA` or `BRL`, a label that no forward branch reaches and that is no routine entry (no hard `Code` there) is a loop head reached by a branch back from below: it keeps the D from before the branch (`LDX #$1F00`, `PHX`, `PLD`, `BRA`), while A, X and Y start unknown. When a branch back to it arrives with another D, extraction warns (`Warning: <offset> keeps D $1F00 from before the BRA above it, but the branch back at <offset> arrives with D $0300`): give the head a `D` override in `overrides.json` (`{ "132319": { "D": 7936 } }`), which wins over any D that reaches it.
- **Output**: `LDA $D_obj_x, X` with a define `!D_obj_x 21` at the top of the file, like the `S_` and `L_` forms. The define keeps the operand one byte, so the rebuild is the same; absolute operands below `$100` keep their two bytes. If one file would need two values for the same name (two values of D), the later operands keep their numbers.
- **Fields read with a full address** (`$0024, Y`, `$7E0060, X`: indexed absolute or long operands below `$100`) are fields of the slot in the index register too, named by the same rule and written `$F_name` (absolute) or `$FL_name` (long), with a define of the operand as encoded. Without `index` they keep their numbers; they are never named after the direct page variable at that address.
- `indexY` gives Y its own slot where X and Y hold different kinds of slot (Brain Lord: in the player's code X is the player, `$0880`, and Y another object, `$0F00`).
- Mnemonic names with an offset (`name+1`) work as for absolute names.

## Records in RAM

Records whose address is not fixed (a heap, a C stack frame) are read through a pointer: `LDX $81E4` (formationGrid), then `LDA $0004, X`. Name their fields in `records.json` (a shared file, like mnemonics.json), and core prints them by name in every part, with or without `directPage`:

```json
{ "formationCell": { "fields": { "state": 0, "posX": 4, "posY": 6, "next": 16 }, "pointers": ["formationGrid"] } }
```

- **Pointers**: a load of a RAM name listed in `pointers` (`LDX`, `LDY`, `LDA` with an absolute, long or direct operand) makes the register point at the record. `TAX`, `TXY` and the other transfers copy it; any other write to the register (another load, `INX`, a pull), a call (`JSR`, `JSL`) and a `COP` forget it. Forward branches carry it to their target, where both ways must agree; after `BRA`, `JMP` or `RTS` only the branches reach the next instruction.
- **Where the code loses it** (X reloaded from the stack frame, `LDX $02`): `{ "recordX": "formationCell" }` (or `recordY`) in overrides.json at the instruction says what the register points at from there on. Set it with `blocks` (`{ "op": "overrides", "set": { "78955": { "recordX": "formationCell" } } }`).
- **Output**: an indexed absolute operand (`$0004, X`) reads the field that starts at that offset, or the one before it up to the next field (`posX+1`): `STA $R_formationCell_posX, X`, with a define `!R_formationCell_posX 0004` at the top of the file. The bytes stay the same. An offset past the start of the last field keeps its number.
- Edit records.json with `json` (`{ "file": "records", "path": ["formationCell"], "set": { "fields": { ... }, "pointers": [ ... ] } }`); a pointer must be a name of mnemonics.json.

### Through a direct page long pointer

Code that reaches a record through `[dp]` or `[dp], Y` names its fields by number: `LDA #$71`, `STA $1C`, `LDA [$1C]` reads field `$71`; `LDY #$0074`, `LDA [$1C], Y` reads field `$74`. Name the pointer and the routines that set it to the start of a record (low byte 0) in `longPointers`. It needs direct page names (`directPage`).

```json
{ "battleUnit": { "fields": { "place": 112, "action": 113 }, "longPointers": { "temp121C": ["BattleUnitPointer"] } } }
```

- After a call of a listed routine (`JSR`, `JSL`), the pointer is at the start of the record. `LDA #imm` stored to its low byte (`STA $1C`) prints as `LDA #$RB_battleUnit_action` (one byte, two-digit define); `LDY #imm` before a `[dp], Y` read prints as `LDY #$R_battleUnit_target` while the low byte is 0. The bytes stay the same.
- A write to the pointer's other two bytes, a call of any other routine, and the end of the flow forget it; a store to the low byte that is not an immediate makes its place unknown (`[dp], Y` is no longer named), `INC` and `DEC` move it by one.
- The pointer name is the RAM name of its low byte; each routine must be a name of the ROM (names.json).

### Parts, names or types?

| You want to | Use |
|---|---|
| Label a routine inside a mapped range | `npm run names` |
| Correct the type of something found inside a range | `types.json` |
| Give a range its own type, block, scene or movability | A part |
| Say that something is data, while you do not know | Nothing. Leave it, and note the question |

Prefer few large parts. One `Code` part for a run of routines plus names is better than one part per routine.

## First code ranges

1. Read the reset vector, map the boot code, and follow it to the main loop.
2. Map the NMI and IRQ handlers, then the frame dispatch: a state variable, a table of handlers, or objects that install each other.
3. Add the executed ranges of the [code/data log](03-emulator-and-tracing.md#codedata-log) as `Code` parts, with M/X overrides at their starts. The gaps stay `Binary` only until step 5. `census` of @gaialabs/analysis writes this as a `blocks` spec from a Mesen2 log; with `--resolve` it also types `Binary` the never-run labels that decode as impossible code, until the byte-exact test passes.
   It also takes the branches that were not taken, and the routines called there, with their M and X. One census per log is enough.
4. Extend by what it cannot follow: installed handlers, pointers in COP operands, and the [jump tables](#jump-tables) that census leaves as they are or ends early. Such code goes into the `pointerTargets` and `branchTargets` of `census --targets`.
   A `JMP (abs,X)` or `JSR (abs,X)` whose table no type declares makes `code_list_X`, a list of code pointers up to the next label, also over the code or data after the table. The extraction log warns once for each (`Warning: JMP (abs,X) at 00ED40 reads a table at 00ED47 that no type declares`). Give the table its end: a part of its own typed `&Code`. Each target is read with the M and X of no caller: give it an override when it runs with 8-bit registers.
5. [Read the gaps](#read-the-gaps), bank by bank. The census is not done before that: do not go on to the next phase, or to a second log, with its gaps unread.

**Do not start with the vectors alone typed as `Code` and everything else `Binary`.** Discovery then runs into `Binary` parts without knowing M and X. RS1 got "Unknown COP command 95" on rebuild: data had been decoded as code.

**A call into a part that is still `Binary`** reads the target as code up to the next label or the end of that part, and every call in it does the same. One typed routine of Demon's Crest made 53,920 labels and 55 rebuild errors this way. `blocks --dry-run` lists such targets that the spec adds (`N call target(s) of Code parts lie inside Binary parts ...`). Cut each routine out and type it, or keep the target `Binary` with a `types` entry, in the same spec.

**A game that is new to mapping sets `"binaryCallTargets": "label"` in config.json from the start** ([01](01-project-setup.md#3-create-the-folder)). A call target inside a `Binary` part then gets its label and stays `Binary` until you type it; nothing is read as code that you did not type. Demon's Crest's routine above passed its dry run with it. A place that types.json or overrides.json types is read as before, and M and X are no better known: a target that runs with 8-bit registers still needs its override. Do not set it in a finished map: there, code that only discovery found becomes `Binary` (Secret of Evermore lost 517 lines of code this way, byte-exact all the same).

### Switch binaryCallTargets in a map

In a map that already has code, the switch turns every call target that discovery read as code inside a `Binary` part into hex: Demon's Crest went from 0 to 11 `called-hex` (wrong) at once. Make it one planned step:

1. Dry-run the switch alone, with a `json` spec `[{ "file": "config", "path": ["binaryCallTargets"], "set": "label" }]`: `npm run json -- <spec.json> --dry-run --game=<game> --region=<region>`. It lists what the switch leaves as hex: `N label(s) that code calls or jumps to print as hex after the change (audit --sanity: called-hex, wrong): code_0011C7 in binary_0011BF (JSR in code_000BED); ...`.
2. Read each listed target with its caller, and find where the routine starts and ends.
3. Put the switch into a `blocks` spec as `{ "op": "json", "file": "config", "path": ["binaryCallTargets"], "set": "label" }`, with a `split-part` at each target (named with its label, `code_0011C7`), one where the routine ends, and a `type` Code of the routine part, in the same spec. Dry-run it until the warning is gone, then apply it.

**Type a called target by cutting at its real start**, not by typing the whole `Binary` part that holds it. Typing `binary_3F8410` of Donkey Kong Country whole, for one target at `3F845F`, decoded 14 `JML` stubs before it to unrelated targets in bank `$B6` and added 13 `called-hex`. Split at `3F845F` and type only `code_3F845F`; what lies before it stays `Binary` until you have read it.

**Nor with whole ranges typed `Code` that nobody checked**, such as a region carried over from an older tool. `census` cuts only `Binary` parts, so it adds nothing there, and the extraction decodes the data in those ranges as code. Soul Blader (JP) had 73 COP ids without a definition this way. The extraction warns at each one (`Warning: COP #$BF at 0108F5 in code_010000 has no copdef entry`); retype such ranges `Binary` and map them again from the log and by hand.

A census of a short run (title, a few rooms) is thin: most real code is "not reached". Its summary prints how much of the code the map has ran; keep `--no-unreached` until the log covers the game.

### Read the gaps

A log says what ran. What did not run is code that was not played, a table, text, or padding, and **only the bytes tell which**. `Binary` is the state "nobody has looked", not a result. Take each gap with the code before and after it:

| You see | It is |
|---|---|
| The code before runs into it (no `RTS`, `RTL`, `RTI`, `JMP`, `BRA` in front), or a branch lands in it | Code: a branch not taken. Join it with its neighbors |
| It ends with `60`, `6B`, `40` or `4C xx xx`, and decodes to instructions with operands that exist (RAM the game uses, labels, registers) | Code, also when nothing calls it: a debug or unused routine |
| It begins like the routines around it (`08 C2 30`, `DA 5A`, `8B 4B AB`), or with an actor header like its neighbors | Code or a script |
| `02 xx` again and again, in a game with `COP` scripts | A script. If the operands do not fit, an entry of `copdef.json` may be wrong: a byte left over after the same command everywhere is an operand nobody declared |
| The code before or after reads it with an index (`LDA $&label,X`) | A table. The reader tells its width and its length |
| Words that all lie in one bank, near each other | Pointers. Type them as such, and their targets follow |
| `00` or `FF` to the end of the bank | Padding |

Read a gap with `disassemble` or `trace_code` of the Mesen server ([03](03-emulator-and-tracing.md#read-code-with-the-server)), not with a script of your own: they decode with the M and X the log saw, and `trace_code` shows where a branch or jump leads. The same place in another region, and the same routine in another game of the same studio, answer most of what is left. Then type it, with one spec for one stretch. What you cannot settle gets a part note: what it looks like, and what would settle it.

**Not a result:** a type chosen since the decoder complained, since the test then passes, or since a log is silent. Each of those says something about the tool or the log. A script that decides code or data by a rule is not reading either: it may list candidates.

## Jump tables

A `JMP (a,X)` or `JSR (a,X)` reads its target from a table of words. A table that nothing types, core reads as `&Code` from the operand up to the next label: past its last entry into the code or data after it, where every word becomes a code label (`code_list_00ED47` with `&code_00A42E` inside an instruction), and not at all when the table lies in a `Binary` part before the code that uses it (`Invalid operand 'code_list_0084D0' ... there is no such label`). So each table gets a part of its own, typed `&Code`, that ends with its last entry. `census` does that for the code it types, and stops where the log stops speaking for the entries; its `--log` lists every table that ends early under "Jump tables". Where a table ends, the code that uses it tells: a `CMP #n` or `AND #n` on the index before the jump, the largest value the code stores in the index variable, or the next thing that is clearly no entry (a word outside the bank, a word into the middle of an instruction).

### Settle the errors of a census

`--resolve` leaves out of its spec the `Binary` types that end up as orphans: an entry for a label that misread code referred to, once that code is `Binary` too, is the only reason for its label and only cuts data into raw pieces. Its summary says how many (`23917 Binary type(s) of the passes left out: nothing refers to their labels any more`, Donkey Kong Country's first log; 120 entries were left of 24,037). Each round is checked by the byte-exact test (it must give what it gave with them); where it does not, they stay and the summary says why.

**A cut at a label keeps the label's name.** A `split-part` at `code_398582` that names the new part `binary_398582` takes the label away from the code that calls it: the dry run fails with `'code_398582' disappears: the part 'binary_398582' now starts at 398582 and N reference(s) use 'code_398582'`. Name the new part `code_398582` and type it `Code`; give it a real name with `names` afterwards.

`census --resolve` settles what it can and lists the rest; `blocks <spec> --dry-run` then fails with them. Work through them in this order, one spec at a time, with `--dry-run` after each:

1. **Read the log of the census**, not only the summary: `--log=<file.md>` has "Errors left" (each error with what is known about it), "Jump tables" (each table that ends early, and why) and "Paths left out". The dry run prints at most 50 errors; the log of the census has every one the last pass saw.
2. **`Invalid operand 'code_list_X' ... there is no such label`** (a `JMP` or `JSR (a,X)`): the table lies in a `Binary` part before the code that uses it, and core places no label there. Cut it out and type it: `split-part` at the table, `type` `&Code` with `"labels": "new"`, and a `split-part` after its last entry if more follows.
3. **`Invalid operand 'code_X' in code_list_Y`** (a word of a table, no instruction): core read the table past its end, here because nothing ends it. Find the end (above), and give the table a part that ends there.
4. **`code_list_X` labels you did not ask for** in the extract or the dry run: `blocks` makes one for every `JMP`/`JSR (a,X)` whose table is untyped, and reads it up to the next label. Each is a table to read and type, or code that is no code (never ran, and jumps through bytes that are no table: type its label `Binary`).
5. **A target of a table that the log did not see run** is read with the state core happens to have. Read it with the M and X of the jump (`trace_code {prgOffset, m, x}`); where the state does not arrive with the table, give the target an `overrides` entry, and check it against the run with `get_run_facts` ([03](03-emulator-and-tracing.md#read-code-with-the-server)). Census already gives such a target the state of the jump.
6. **`Invalid relative operand` / `Invalid operand 'loc_X'` inside an instruction** (`lies inside the instruction at Y`): one of the two places is misread, as data or with the wrong M/X. `disassemble` both with the state the log saw; the one that makes no sense goes back to `Binary`, or gets the override that reads it right ([M and X](#m-and-x)).
7. **A call to a bank past the end of the ROM** (`JSL $088554` in a 512 KiB ROM): the bus mirrors that bank, but core reads the operand as an offset past the ROM and cannot place a label. Keep the instruction in `Binary` with a part note; it needs a change of core.
8. **`PEA` that pushes no return address** (`PEA $8085` then `PLB`: a data bank): give its operand a labels.json entry `""` ([08](08-references-and-banks.md#labelsjson)). Census does it where the log ran the `PEA`.

Read every place with the server's tools, not with a script of your own: `disassemble` and `trace_code` decode with the M and X the log saw, `trace_code` lists the indirect jumps it cannot follow (the tables), `get_run_facts` compares the state with `overrides.json` ([03, Read code with the server](03-emulator-and-tracing.md#read-code-with-the-server)).

**Worked example** (Super Mario Kart us, read on 2026-12-28; the part names are those a census of the boot-race log gives). The code at `0x84D8` ends with `JMP ($84D0,X)` at `0x853A`. Its table lies right before it, in the `Binary` part `binary_00846E` (`0x846E` to `0x84D8`): `6F 85 80 85 80 85 91 85`, four words that point at `$856F`, `$8580`, `$8580` and `$8591`, routines in the same bank. Without a type, the rebuild fails with `Invalid operand 'code_list_0084D0' (JMP AbsoluteIndexedIndirect) in loc_008518: there is no such label`. The table ends where the code at `0x84D8` begins, so the cut there already ends it:

```json
[
  { "op": "split-part", "part": "binary_00846E", "at": 34000, "name": "code_list_0084D0" },
  { "op": "type", "part": "code_list_0084D0", "type": "&Code", "labels": "new" }
]
```

A table that census ends early: `JMP ($ED47,X)` at `0xECC8` ran (with M = 0, X = 0). Its words are `$ECCB` six times (the `RTS` right after the jump: entries that do nothing), then `$ECCC`, which the log did not see run, so census ends the table there, at `0xED53`, and lists it under "Jump tables". Read with that state (`trace_code {prgOffset: 0xECCC, m: 0, x: 0}`), `0xECCC` is `LDX $B6`, `JMP ($ED57,X)`: a second dispatch, with a table of its own at `0xED57`. So the first table has 8 words (`0xED47` to `0xED57`); the second runs up to the word at `0xED65`, `$A6DA`, which points at bytes the log read as data: 7 words, `$ECD6`, `$ECD1` twice, `$ECFA` three times, `$ECCB`. Its targets lie in `binary_00ECCC`, before the table, where core places no label (`Invalid operand 'code_00ECD6' in code_list_00ED57`): read them too. From `0xECCC` to the `RTS` at `0xED18` it is code (two handlers that index tables in bank `$01`), and `0xED19` begins data. With the names census gave:

```json
[
  { "op": "split-part", "part": "binary_00ED53", "at": 60773, "name": "binary_00ED65" },
  { "op": "join-parts", "part": "code_list_00ED47", "with": "binary_00ED53", "type": "&Code" },
  { "op": "split-part", "part": "code_list_00ED47", "at": 60759, "name": "code_list_00ED57" },
  { "op": "split-part", "part": "binary_00ECCC", "at": 60697, "name": "binary_00ED19" },
  { "op": "type", "part": "binary_00ECCC", "type": "Code", "labels": "new" },
  { "op": "overrides", "set": { "60620": { "M": 0, "X": 0 } } }
]
```

The override gives the first handler the state of the jump, since no reference that core follows brings it there. The dry run of the census spec with these operations passes the byte-exact test; the extract reads `code_list_00ED47` with 8 entries, `code_list_00ED57` with 7, and `code_00ECCC` as `LDX $B6`, `JMP ($&code_list_00ED57, X)`.


The size of an immediate operand depends on M and X. Core follows `REP`, `SEP`, `PHP` and `PLP`, and passes the state along branches and calls. It cannot know the state where code is reached through a table, a computed jump or a stored handler address, or where two callers disagree.

`overrides.json`, at the first instruction whose state is wrong:

```json
{ "36173": { "M": 0 }, "164770": { "M": 1, "X": 1 }, "165571": { "B": 129 } }
```

| Key | Value |
|---|---|
| `M`, `X` | `1` = 8-bit, `0` = 16-bit |
| `B` | Data bank, decimal: `129` is `$81` |
| `D` | Direct page register, decimal: `7936` is `$1F00`. Only for [direct page names](#direct-page-names) |

An override changes only the flags it names: `{ "M": 0 }` makes A 16-bit and keeps X as it arrives. It wins over any state that reaches the offset.

The state falls through: inside a part it runs on from instruction to instruction, past an `RTS` into the next routine, and only a new part starts from the reset state. A routine reached by a call or a branch is read with the state of the first reference that reaches it. When another reference reaches it with another M or X, the extraction warns once: `Warning: 0108BB is read with M=1 X=1, but the reference near 003150 reaches it with M=0 X=1`. Most such warnings point at a misread, in the caller or in the routine. An override at the routine settles it and keeps the warning out; `audit --overrides --state` counts such an entry as needed, so its clean-up spec keeps it.

**After a call.** The reader assumes the routine called gives back the state it got. A routine that ends with another size (`SEP #$20` or `REP #$20` before its `RTS`, without a `PLP`) leaves every caller misread after the call: `AND #$FF` followed by `BRK` where the code is 16-bit. Place an `M` override at the instruction after the call, in each caller that is misread.

Signs of a wrong state: an immediate too long or short, then nonsense instructions, a `BRK` or `COP` in ordinary code, a branch into the middle of an instruction. Go **back** to where the state was last certain and place one override there; it carries forward. An override on every bad line hides the cause.

### When an override is right, and when a link is missing

An override is right where the state really cannot be followed: code reached only through a table, a computed jump or a stored handler address that the map does not type, the instruction after a call whose routine returns in another size, a loop head that only a branch back reaches. One entry there, and the state runs on from it.

It is wrong, or a sign of something missing, when:

- **It changes nothing.** The state already arrives with that value on every way in: the entry only hides where the state really comes from, and a later change of the code before it goes unnoticed.
- **It sits at every instruction** (a trace dump: `{ "M": 1, "X": 1 }` on each line). The log knew the state at each step; the map should know it from the few places where it is set. Keep the entries at entries of routines and after calls, and let the state flow.
- **It sits at the entry of a routine that a typed pointer, a jump table or a `JSR` could reach.** The missing piece is the link: type the table (`&Code`) or the pointer, and the state arrives with the reference, from every caller, with the warning when two disagree.
- **It sits where no instruction is read** (data, a file, the middle of an instruction). It does nothing now, and acts with an unchecked state when the place is read as code later.

`audit --overrides` lists the last kind from the extract. `audit --overrides --state` runs the extractor with core's override diagnostic and gives every entry a verdict: `needed` (some read arrives with another value, or none known), `partly` (some keys needed: trim to those), `redundant` (every read already has the values) or `dead` (never read). `--spec=<path>` writes a `blocks` spec of one `overrides` operation that removes and trims them, made in rounds and checked after each that the asm of every block stays the same; its dry run checks the bytes and the labels once more. A `blocks` dry run that adds an entry which changes nothing says so in a warning. After the clean-up, `needed` entries at places a reference could reach are the next work: find the reference, type it, and see whether the entry becomes redundant.

Check in bulk rather than by eye. `get_run_facts` of the Mesen server compares the M/X of every executed instruction in a range with `overrides.json`, and lists the places after a call or a fall-through where the run's state differs from the one before ([03](03-emulator-and-tracing.md#read-code-with-the-server)). `check-immediates.mjs` (Brain Lord) did the same by script; it confirmed 89,844 instructions with 0 errors.

The `type` and `name` keys of an override are deprecated. The code still reads them, so an old entry has an effect: move it to `types.json` or the names files.

## Data bank

Absolute operands (`LDA $8123,X`) are resolved with the data bank. Core follows `PHB`, `PHK`, `PLB` and values pushed with `PHA`. Where nothing is known it uses `defaultBank` of `config.json`, or `$81`. If operands point at nonsense:

1. Find how the routine is called and which bank is set.
2. Add a `B` override at its entry.
3. For one single operand, use `labels.json`, see [08](08-references-and-banks.md#labelsjson).

Under data bank `$7E`, an absolute operand below `$2000` (not a jump) reads the low WRAM that bank `$00` shows at the same address, so it takes the mnemonics.json name of that address as under `$00` (`LDA #$7E`, `PHA`, `PLB`, then `STA $vehicleRidden`). From `$2000` on, and under `$7F`, it stays a number unless named at its full address.

LoROM behaves differently in two ways: `PHK` pushes the 32 KB bank, and `PLB` of `$00` really means bank 0, while in HiROM core reads it as `$81`.

## COP commands

Only for games that use `COP` as a script call (the Quintet games). `copdef.json`:

```json
{
  "GenHdmaSine": { "id": 0, "parts": [] },
  "JumpNextFrame": { "id": 196, "parts": ["@Code"], "halt": true }
}
```

- The key is the name the asm prints: `COP [SetEntryHere]`. A key that is the id in hex (`"91"`, as blazer us and robotrek jp have them) prints only the id, `COP [91]`, and a reader must look its meaning up. Give such a command the name of its handler once its handler is read: `{ "op": "copdef", "set": { "SetEntryHere": { "id": 145, "parts": [] }, "91": null } }` with `blocks` (keep `parts` and the rest of the entry as they are). Every `COP` of that id then prints the name, and the build is the same.
- `parts`: the operands. Basic types and pointers only, no structs. Bank hints work (`&Code$2`).
- `halt`: code does not go on after the command.
- `conditions`: other operands depending on a byte: `{ "offset", "value", "logic", "parts" }`.
- A list whose length the operands give is a part of its own, `{ "repeat": [types], ... }`, with one of:
  - `"count"`: the number of items, a sum of numbers and `@N`, the value of part N (decimal, from 0 after the id; a `Byte` or `Word` before the list). `{ "repeat": ["&Code"], "count": "@1-@0+1" }` after two bytes reads a pointer for every index from the first byte to the second.
  - `"until"`: items up to and with the first one whose first operand matches a condition, `operand & mask === value`. The first type of the item must be `Byte` or `Word`. `{ "repeat": ["Word"], "until": [{ "mask": 32768, "value": 32768 }, { "mask": 61440, "value": 0 }] }` reads words until one has bit 15 set or its top four bits clear.

  The operands of a list print inline with the others, `COP [IfFlags] ( #$2010, #$0012, &code_009234 )`, and the rebuild writes them as the text has them. A list that cannot be read (a count below 0 or above 256, no end item within 256 items: data decoded as code) ends the command and the code there, as `halt` does.

If the COP vector points at a bare `RTI`, as in Brain Lord, the game has no COP script, and a `COP` in the output means decoded data. Such a game often has its own interpreter: map its scripts as structs, see [07](07-data-structs.md#scripts).

## Regrouping into modules

Do this late, when references are known.

1. `npm run audit` shows fan-in per block, the references of one block (`--block=<name>`) and hazards.
2. Decide the modules. Keep together what refers to each other with 2-byte references (`$&`): they must stay in one bank. Put shared routines into a shared group and scene code into its scene.
3. Write one `blocks` spec: `merge`, `move-part`, `split-part`, `rename`, `set`. Dry run, apply, gate.

`split-part` cannot see fall-through. The instruction before the cut must end the routine (`RTS`, `RTL`, `RTI`, `JMP`, `BRA`, `BRL`).

Give every byte to one block only. When several blocks share a small routine (a common `COP [Die]`, for example), do not map a copy of it into each: map it once, let the others refer to it as `&owner.label`, and leave all of them without `movable`, so they stay in the same bank. A patch can give a block its own copy and free it with [`?NOBANK`](../patch-development.md#nobank--free-a-file-from-its-bank) if it has to move.

A block may be `movable` when nothing outside reaches it with a 2-byte reference, it reaches nothing outside that way, and no code holds its bank as a plain number. `audit` lists 2-byte references to movable blocks. `JSR`, `JMP` and `COP` references that end up in another bank make the rebuild fail.

## Checks

- [ ] No unknown opcodes, no unexplained `BRK`, `COP`, `WDM`, `STP`
- [ ] Every routine ends, and none runs into data
- [ ] Immediates match the logged M/X state
- [ ] Branches land on instructions
- [ ] The rebuild reports no reference to another bank, and `allowCrossBank` names unused code only
