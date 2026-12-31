# 08 References and banks

A baserom can be edited only if references are labels. A plain number rebuilds to the same ROM today, and breaks when its target moves.

## Notation

| Prefix | Bytes | Meaning |
|---|---|---|
| `&label` | 2 | Address inside a bank |
| `@label` | 3 | Address with bank |
| `^label` | 1 | Bank only |
| `*label` | 2 | Bank only, as a word |
| `%label` | 3 | File offset |
| `!label` | any | Computed by the module member type of its struct member, see [below](#module-member-types) |

Instructions add `$` or `#$`: `LDA $&table,X`, `JSL $@routine`, `LDA #$&table`, `LDA #$^table`. An address loaded one byte at a time uses `LDA #$<table` (low byte) and `LDA #$>table` (high byte, bits 8-15). `<` and `>` work only in instruction operands: in data they open and close a struct. `label+N` and `label-N` are hex byte offsets. `label+M` points at the marker `[::]` in a string; the extraction writes it only when a string type covers the file or part that holds `label`, else `label+N`. `block.label` is only for reading; the rebuild ignores the block name.

`$&` never leaves its bank. It is correct only while both ends share one.

A pointer member of value 0 (`@Type` that holds 000000, `&Type$03` that holds 0000 in LoROM) is a null pointer: the extraction prints the number (`$000000` or `$0000` in a struct, `#$000000` as an entry of a plain list), never the RAM name that mnemonics.json gives that address, and writes no define for it. A pointer to any other RAM address, and code that reads address 0 (`LDA $L_name`), keep their names. A 2-byte `&Type` without a bank already prints a 0 as `#$0000`.

### Reads through the data bank

A routine that sets the data bank to that of a label (`LDA #$^spc_driver`, `PHA`, `PLB`) and then reads `$&audio_tables.audio_sequence_pointers, X` needs both in one bank. Core does not follow the code from routine to routine, so the build checks it per file: where a file sets the data bank that way, every 2-byte data read in that file (`LDA`, `STA` and the like, absolute and indexed) whose target shared a bank with that label in the original ROM must share one in the build too. A free layout that separates them fails:

```
audio_service.loc_0201DE: LDA &audio_sequence_pointers is in bank $04, but audio_service sets the data bank to that of spc_driver (#$^spc_driver, PHA, PLB), now $0F; both were in bank $04
```

Keep them together: give the data file `"sameBank": "audio_tables"` in files.json ([10](10-files-graphics-audio.md)), or pin both blocks with `?BANK`. A file the code reads with another data bank (its own, after `PHK`, `PLB`) may also be reported: keeping them together is safe there too, and `allowCrossBank` in `config.json` takes the routine out of the check. A bank loaded as a number (`LDA #$15`) is not checked: name it first ([Bank numbers in code](#bank-numbers-in-code)). A pinned layout never fails this check, since nothing changes bank.

### COP operands with their own bank

A COP operand `&label` must be in the bank of the script, unless its copdef type names a bank (`&Type$8`, `&Type$*8`, [07](07-data-structs.md)). The same command may also carry the bank of the same label, as Terranigma's CopyColors does: `COP [CopyColors] ( ^graphics_31E571, &graphics_31E571+430, ... )`. Then the handler gets both halves of one address, and the 2-byte operand may be in any bank. A hex offset on either operand counts when both places are in one bank. The guarantee holds only within one COP command and for the same label: the bank of another label, a bank number (`#$31`), or a `^label` in an earlier instruction is not one, and a struct member next to a `^label` member is not counted either. So do not use `allowCrossBank` for such a command: give the bank operand its label (`"^31E571"` in labels.json), and the rebuild accepts the pair.

## labels.json

Tells core how to read **one** operand. The key is the decimal file offset of the **operand**: for `LDA #$8123` at 33882, the key is `33883`.

| Value | Operand | Meaning |
|---|---|---|
| `""` | 2 bytes | Address in the bank of this code |
| `"$C3"` | 2 bytes | Address in bank `$C3` (hex): the operand's own 16 bits in that bank. Any mirror of the bank names the same place (`"$36"`, `"$B6"`, `"$F6"` in HiROM) |
| `"$7E"`, `"$7F"` | 2 bytes | Address in work RAM: printed by its name in mnemonics.json (`LDX #$S_bg1Scroll`, with `!S_bg1Scroll 8188` in the file), or as the number when it has none |
| `"^0A8000"` | 1 byte | Bank of file offset `0x0A8000` |
| `"*0A8000"` | 2 bytes | The same, as a word |
| `"<0A8000"` | 1 byte | Low byte of the address of file offset `0x0A8000` |
| `">0A8000"` | 1 byte | High byte (bits 8-15) of that address |
| Any other text, such as `"#$0000"` | | Written as it is |

`^`, `*`, `<` and `>` need exactly six hex digits, and these are a **file offset**, not a SNES address. The form also sets the size of the operand: `^`, `<` and `>` write 1 byte, `*`, `""` and `$XX` 2. An immediate of A, X or Y has 2 bytes where M or X is 0, so the bank of a label in a 16-bit `LDA #$00E5` is `"*252DC4"`, not `"^252DC4"` (that one shifts every byte after it). The `blocks` dry run refuses an entry of the wrong size and names the instruction, its operand and the form to write. It also refuses a sigil before a number that is no label name (`"&252DC4"`, which core would write as `#$252DC4`): `&` takes a label name (`"&part+N"`); for a file offset write `""` or `"$XX"` for the address, `^` or `*` for its bank.

`""` and `"$XX"` work the same on an immediate (`LDA #$A0A8`) and on an absolute operand (`LDA $A0A8,Y`): the operand keeps its 16 bits and the entry gives the bank, in place of the data bank that core assumed. `LDA $A0A8,Y` with `"$F6"` prints `LDA A `PEA` with an entry reads its word as the address itselfbyte_36A0A8,Y` (HiROM, file offset 0x36A0A8). Before 2026-12-30 an absolute operand with such an entry printed the start of the bank (`A `PEA` with an entry reads its word as the address itselfchunk_360000...`) and the rebuild wrote `00 00` (dkc-F12); the label written as it is (`"&byte_36A0A8"`) worked then and still does.

A `PEA` with an entry reads its word as the address itself, as a 16-bit immediate: `""` gives `PEA $&map_layer_palette_init`. Without an entry core reads a `PEA` of a ROM address as a return address that an `RTS` or `RTL` goes on at (`PEA $&label-1`), and notes code there. So give an entry to every `PEA` that pushes the address of data, such as the source of a copy.

A return address pushed another way (`LDA #$^target`, `PHA`, `LDA #$xxxx`, `PHA`, `RTL`) is the address of the target minus 1, and core reads the word as any other number: `"$0"` or `""` prints it as the label before it plus a distance (`&loc_002D13+2`), which the free build sends into the wrong place once the parts move apart. One `rewrites` entry per target fixes every push of it: `{ "op": "rewrites", "set": { "11541": 11542 } }` (the word, `code_002D16` - 1, to `code_002D16`) prints `&code_002D16-1`, which follows the target. For a single place, a labels.json value written as it is does the same: `"&code_002D16-1"`, with no block name. The byte-exact test checks both.

A routine that reads its return address to use the bytes after its `JSR` or `JSL`, such as a list of `&Code` it jumps through, needs no entry here: type the table at the byte after the call, and list the routine in `notes/<region>/inlineTables.json` (gaia-analysis `AGENTS.md`, "Routines that take an inline table"). Core does not read that file; `metrics` and `census` count the table as referred to by the call, and the call as not going on into it.

A pointer that code builds from two numbers needs two entries:

```asm
    LDA #$&enemy_table     ; "$C3"
    STA $10
    LDA #$^enemy_table     ; "^03A000"
    STA $12
```

Written byte by byte (a DMA source, for example), it needs three:

```asm
    LDA #$<enemy_table     ; "<03A000"
    STA $A1T4L
    LDA #$>enemy_table     ; ">03A000"
    STA $A1T4H
    LDA #$^enemy_table     ; "^03A000"
    STA $A1B4_
```

### Bank numbers in code

Every bank loaded as a number (`LDA #$C5`, `PEA`, a compare, an `MVN` operand) breaks when its target moves. Convert them all.

A script may find them: it reads the extract for pairs of loads that are stored to `p` and `p+2` in one straight run of instructions, accepts a pair only if its target is known, and writes a `blocks` spec with a [`labels`](../../../analysis/AGENTS.md#blocks) operation. Brain Lord got 4,542 entries this way. It never writes `labels.json` itself. Add what no rule finds with a spec of its own; `blocks` keeps the entries that are there.

- Code that picks a target from a table: name any one of the targets. They must share a bank anyway, because the table holds 2-byte pointers.
- Numbers `$7E` and `$7F` are RAM, and many others are masks or counts. Do not convert those.

Use `labels.json` for single operands, and a bank hint on the type (`&Code$2`) for a whole table.

### Far targets

Core names the target of an entry by the closest label at or before it, and looks back at most 0x380 bytes (`REF_SEARCH_MAX_RANGE`). A target farther from every label stays a number: `"$1C"` on `ADC #$D420` prints the silent `#$D420`, the same on a struct member a bare `AF00` that the rebuild cannot read, and `"^0E5420"` breaks the bytes. Write instead:

- the text itself: `"&item_technique_names+A00"`;
- or a [rewrites.json](#rewritesjson) entry from the exact target to the start of the part (`939040` -> `936480`), which serves every reference to it;
- for the bank byte (`^`, `*`), the start of the part: `"^0E4A20"`.

The `blocks` dry run reports such an entry: `labels 22616: $1C:D420 is item_technique_names+A00, 0xA00 bytes past the nearest label; core prints it as a number. Write "&item_technique_names+A00", or a rewrites entry 939040 -> 936480`.

## rewrites.json

```json
{ "845806": 845802 }
```

A reference to the first offset is written as the label at the second plus the distance: `&thinker_spawn_0CE7EA+4`. Both are decimal file offsets.

- The second offset must have a label, otherwise the extraction stops with "Rewrite reference not found".
- It applies to **every** reference to that address, not to one pointer.
- Uses: shared tails of data lists ([07](07-data-structs.md#pointers-into-a-list)), pointers into the middle of a table or a graphics file, tables addressed before their first entry.
- `+N` is a fixed number of bytes. When the size in front of the target changes, correct it.

### MVN and MVP take no offset

The operand of a block move accepts a bank number or `^label`, also with a `.bC0` suffix, but no `+N`. The rebuild then finds no matching form. For a target inside a part, let the bank byte name the part itself: the bank is the same.

## Bank mirrors

The same ROM byte is visible in several banks. The rebuild computes the bank from the label's place:

| Mapping | Bank written |
|---|---|
| LoROM | `$80+` with FastROM, `$00+` with SlowROM |
| HiROM, lower 32 KB of a bank | Always `$C0+` |
| HiROM, upper 32 KB | `$80+` with FastROM, `$00+` with SlowROM |

Where the ROM used another mirror, the extraction adds a suffix with the high two bits: `$@routine.bC0`, `.b80`, `.b40`, `.b00`. The suffix keeps the rebuild exact while the reference still follows its label. The analysis commands (`metrics`, `audit`, `blocks`) read `label.b80` as a reference to `label`, like one without the suffix.

**A bank past the end of the ROM** is a mirror too: in a 512 KiB HiROM ROM, bank `$08` shows bank `$00` again. A `JSL`, `JML` or `JMP` long to such a bank leads to the place it mirrors (the SNES repeats a ROM of a power-of-two size; of another size, the part above the largest power of two). That place gets its label and can be typed `Code`. The operand keeps the bank it encodes with the bits the label's bank lacks in its suffix: `JSL $088554` in Super Mario Kart is written `JSL $@code_008554.b08`, and `.b48` adds both `$40` and `$08`. Other long operands past the ROM (`LDA $088000`) are read as before, without the fold.

If most references carry the same suffix, set it as the default: `"bankMirror": "C0"`. Only the exceptions keep one. In Brain Lord 8,168 suffixes went and 53 stayed.

**HiROM games that use `$C0`–`$FF` for everything need `bankMirror` for `^` references.** Only with it do `^label` and `*label` carry suffixes. Without it, a bank byte for the upper half of a bank is written as `$80+`.

## Tables of offsets

Some tables hold offsets from an origin instead of addresses. Name the origin on the **block**: `"origin": "map_stream_16_8000"`, a file or block, makes every 2-byte pointer in it `target − origin`, wherever the build places that file. Set it with `blocks`: `{ "op": "set", "blocks": ["crystal_city_01_map"], "base": null, "origin": "map_stream_16_8000" }`.

The older `base` counts from the block's own start: every 2-byte pointer is `target − (block start − base)`, so `base` = block start − origin, and the block must keep its place (`pinnedLayout`). A block has `base` or `origin`, not both.

An offset that does not fit in 2 bytes fails the build: `Offset out of range in map_record_8BCD: 'map_stream_16_A4E9' is 247801 bytes from the origin of the block, which does not fit in 2 bytes`. In a free layout that means the targets moved away from the origin: keep them together, for example as a [chain](10-files-graphics-audio.md#chains-records-a-loader-walks). When the origin is a block that is not movable, give each target file `sameBank` with that block and `upper` with its half (`{ "op": "file", "name": "tiles_1D86E0", "sameBank": "tile_anims_1D", "upper": true }` in `blocks`): the build may place them anywhere in that half, and the offsets follow. A step that points into the middle of a file (frame N of a set of tiles) gets a [rewrite](#rewritesjson) to the start of that file and prints as `&tiles_1D86E0+128`; do not split the file for it (Terranigma's tile animations, terranigma-R12).

RS1 counts from three origins: the map streams ($16:8000, 227 map record blocks) and the two command pools ($1A:8000 and $1C:8000, one index block each).

## transforms.json

Regular expressions applied to the text of a block after extraction. Last resort: they are not checked, they can stop matching when a note is added, and they turn the automatic empty-list notation off for the file. Use a label, rewrite, type or struct first.

Never use them to change the game. The extracted text must show what the ROM contains; put changes in a patch (`Label#offset` replaces single values, see [patch development](../patch-development.md#transforms-vs-overrides)). `merge` refuses notes that would break a transform.

## Checks

- [ ] No bank number left in code whose target is ROM
- [ ] No `$@` followed by six hex digits, unless the target really has no label
- [ ] SHA-1 unchanged after each batch
- [ ] Only a few `.bXX` suffixes, and you know why each is there
- [ ] A test that moves one movable block still boots ([move test](#move-test))

## Move test

A normal rebuild puts unchanged blocks back where they were, so a fixed address that the map does not know of (a hard-coded pointer, a DMA source as a number) still works. The move test shows it. In gaia-games:

```powershell
npm run rebuild brainlord us -- --move-test
```

- It is the build of the byte-exact test (the extract without `patches/`, read with `byteExact.json`), so every file keeps its original size and place, block by block and run by run, except the blocks it moves. If the byte-exact test fails, so does the move test.
- Every movable block (`movable: true`, no `?BANK`) goes somewhere else. The old ranges stay empty and hold one byte: `$00`, or the one of `--fill=FF`.
- `--move-test=<block>,<block>` moves only those, for a block under test. A block with `?BANK` moves only inside its bank, where there is rarely room: make it movable first.
- It writes `local/<game>/rebuilt/<region>/move-test.sfc` and `move-test.json`, and leaves the normal build alone. `move-test.json` lists each block's old ranges, as file offsets and SNES addresses (`C3:4712-C3:4AE0`), and where it went. The ROM may grow: the moved blocks need room of their own.
- Play the move-test ROM in Mesen2 with a read breakpoint on each old range, and run the code of the blocks you moved. A read there is a fixed address the map does not know of; a hidden address only fails when its code runs.

## Module member types

A value whose calculation belongs to one game lives in its baserom, not in core: a pointer counted in half banks, an offset from the start of a table, a size, a number stored high byte first. The module supplies such types by name, and `structs.json` uses the names like built-in types:

```ts
export const db: DbGameRomModule = { /* ... */ memberTypes: { MapPointer: { size: 3, target: 'Binary', read(rom, position, context) { /* ... */ }, write(target, position, context) { /* ... */ } } } };
```

| Field | Meaning |
|---|---|
| `size` | Bytes in the ROM |
| `target` | Type of what a reference leads to, for extraction (a struct or `Binary`); leave it out when the targets are parts or files already |
| `read(rom, position, context)` | Extraction: `{ target }`, a ROM location written as `!label`, or a plain number |
| `write(target, position, context)` | Rebuild of `!label`: the bytes, as they go in the ROM. `target.location` is where the label is in the ROM, `target.size` the size in bytes, as built, of the file or the blocks.json part (or block) the label names; none for another label or `!label+N`. Throw for a target the game cannot reach |
| `encode(value)` | Optional: the bytes of a plain number (`#$0047`); without it a number is written little-endian |

`context` holds `part.location` (the start of the blocks.json part that holds the value, so a table's start), `members` (extraction: the members of the struct read before it, numbers or `{ target }`), `pinned` (`pinnedLayout`), `memoryMode`, `address(location)`, the CPU address the rebuild writes for a 3-byte pointer, and `locationOf(label)`, the ROM location of a label of the map being read or built.

**An offset into a table that does not hold it** (a text id that is a byte offset into a pointer table, evermore-R14, R12): count from `context.locationOf('<table>')`, on both sides. On read it knows the names of `names/*.json`, the blocks and parts of `blocks.json` and the files of `files.json`; on write every label of the build. A label it does not know stops the extraction or the build with `Member type <type> ...: locationOf('<label>'): no ...`, naming both.

```js
TextId: {
  size: 2,
  read: (rom, p, { locationOf }) => ({ target: locationOf('text_pointer_table') + (rom[p] | rom[p + 1] << 8) }),
  write: (target, p, { locationOf }) => { const id = target.location - locationOf('text_pointer_table'); return [id & 0xFF, id >> 8]; },
},
```

The value then reads `!<label of that entry>`, and moves with the table. A target needs a label: a target inside a part that the extraction has already read when it meets the value (the entries of a text table in an earlier bank) has none, and the rebuild fails with `Unknown label '!chunk_118000.11DE46'`; give such targets their labels first. Tested on evermore us (R12): a struct of one `FromMapScriptTable` member at word +8 of the script area (`types` entry, then `"Binary"` at the byte after it, so the rest of the part stays as it was) reads `!global_script_table`, and the region stays byte-exact.

**A size word before a list part** (evermore-R13): read returns `{ target: position + 2 }`, the part that follows; write returns `target.size`, which is the size of that part as built, so an item added to the list changes the word. Throw when `target.size` is undefined: the label is then not that of a file, block or part. A list that only has a `types.json` entry inside a larger part is not a part: cut it out with two `split-part` operations of `blocks`, in the same spec as the `types` entry of the size word (evermore us, `word_208195` before `maptrigger_208197`: byte-exact after the cut, refused without it).

```js
SizeOfNext: {
  size: 2, target: 'Binary',
  read: (rom, p) => ({ target: p + 2 }),
  write: (target, p) => {
    if (target.location !== p + 2 || target.size === undefined || target.size > 0xFFFF) throw new Error(`size word at ${p.toString(16)}: not a part or file of at most 65,535 bytes that follows it`);
    return [target.size & 0xFF, target.size >> 8];
  },
},
```

A member type that declares `target: '<type>'` (other than `'Binary'`) labels and types its target in either direction. A target before its pointer that lies inside Binary read before the value gets its label too: core reads that part again, cuts the Binary there and reads the declared type (evermore-R16: the backward calls of `ScriptCallBack16`/`ScriptCallBack8` give `script_1680A4 [` with no `types` entry). Only Binary is cut so: a backward target inside code still needs a `types` entry.

Otherwise, core cuts Binary data at a pointer's target only when it knows the target before it reads that data. A target with `target: 'Binary'` (or a built-in `@Binary`) that lies before its pointer gets no label, and the rebuild fails with `Unknown label '!chunk_008000.binary_00BBFD'`. Give such targets a `types` entry of `"Binary"`, in the same `blocks` spec as the op that types the pointers; the dry run lists the entries it needs, ready to copy.

A target inside a file (a tile of a set, a palette of a group) gets a [rewrite](#rewritesjson) to the start of the file, as for `&` pointers. The extraction then prints `!file+N` (hex), and the rebuild calls `write()` with `target.location` = the file's location plus N, and no `target.size` (evermore-R8, terranigma-R15). `!file-N` works the same way. Do not split the file to give such a pointer a label.

`!` is an error outside a struct member of a module type. Models: `games/robotrek/types/` in gaia-games (map-list pointers; a pinned build writes the game's count, others the plain address for a patched loader) and `games/brainlord/types/` (big-endian offsets counted over upper halves, sizes of files, counts).
