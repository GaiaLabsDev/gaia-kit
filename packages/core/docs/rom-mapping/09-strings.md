# 09 Strings

All text types are defined in `stringTypes.json`. None is built in. Each key becomes a type for parts, types and structs, also as `&Name`, `@Name`, `Name(A)` and `Name!`.

```json
{
  "DialogString": {
    "delimiter": "`",
    "terminator": 202,
    "layers": [{ "map": ["A", "B", null, "C"] }],
    "commands": {
      "END": { "id": 192, "types": [], "halt": true },
      "PAL": { "id": 195, "types": ["Byte"] },
      "N":   { "id": 203, "types": [], "newline": true }
    },
    "dictionaries": {
      "words": { "command": 214, "commandName": "LU1", "entries": ["Attack ", "Angel "] }
    }
  }
}
```

| Property | Meaning |
|---|---|
| `delimiter` | Character around the text in the `.asm`. Give each type its own, best one that is not in its character map: a text that uses that character holds its byte as a value, `[7E]`, see [Characters a text cannot hold](#characters-a-text-cannot-hold). Any single character will do (`` ` ``, `~`, `\|`, `¦`, `§`) except a letter, a digit, a space and `@ $ # & ^ * % ! [ ] { } < > ( ) : , ; + - . = ? ' " \ /`, which mean something else in the asm: the rebuild refuses those. The rebuild takes the list of what may follow a label from the string types, and so do the analysis commands (`audit`, `audit --sanity`, `names`, `merge`, `port`, `blocks`), with `--game` as with `gaia.config.ts`: a fourth type works like the first three. If `audit` reports "unexpected column-0 lines" at a label with such a delimiter, or `--sanity` "no label there" at its offset, the tools are older than rs1-R18 |
| `terminator` | End byte. **Optional**: without one, a string ends at a `halt` command, at the next referenced string or at the end of the part, and the rebuild adds no byte |
| `greedyTerminator` | The extraction also takes directly following **repeats** of the end byte. The rebuild writes only one, so repeated end bytes change the size |
| `layers` | Byte → character maps, at least one |
| `commands` | Control codes |
| `dictionaries`, `dictionaryOrder`, `dictionaryWordStart` | Word compression |
| `modifiers` | Bytes that change the character before them (accents, dakuten): `{ "130": { "か": "が" } }` reads `か` then byte 130 as `が`, and the rebuild writes `が` as `か` and 130 again. A character that is in no layer and that no modifier makes stops the rebuild with `'<c>' is in no layer of the type, and no modifier makes it`: add it to a map or a modifier |
| `compression` | A codec that packs each string on its own, see [Packed strings](#packed-strings) |

## Layers

| Property | Meaning |
|---|---|
| `map` | Characters by index. `null` is an unknown glyph |
| `base` | Byte value of the first entry |
| `on` | A byte that switches to this layer |
| `shiftBit` | One bit of the byte is not part of the index: the bits above it move down by one. With `4`, `$20` is index 16 |

**Layer switches** (`on`): the text has no switch bytes where they follow from the characters. The writer stays on the current layer while its map has the next character, and otherwise switches to the first layer that has it, writing that layer's `on` byte. A switch the ROM has anywhere else (before a command or the end of the string, to the layer already on, or before a character that the current layer also has) is written as `[--:n]`, n the layer's index, and rebuilds to its `on` byte. IoG JP: `サウ[--:0][END]` is `D4 45 3D D5 C0`: the `D4` before サ follows from the characters, the `D5` before END does not. So a character should be in one layer only, unless the ROM uses both bytes.

An unmapped byte is kept as a two-digit value, `[F9]` or `[1F]`, and rebuilds to the same byte. So a type is usable before its map is complete. Never guess a glyph: look at the font graphics.

Fill a slot or add one with `npm run json` ([the commands](../../../analysis/AGENTS.md#json), never a hand edit): it checks the slot and rebuilds the region before and after. A slot's index is its byte (plus `base`), so a new slot only goes at the end of the map, the index equal to its length: a map of 27 slots (`$00`-`$1A`) whose text uses `$1B` and `$1C` takes `"path": ["StaffString", "layers", 0, "map", 27], "set": "\""` and then index 28. Setting the whole map to a longer array whose old slots keep their values does the same. A slot is never inserted, removed or moved: that would change the byte of every slot after it.

A `null` slot is a gap in the map, not a character. When a text uses it, the byte is written as a value too, and the extraction warns once per string type and byte: give the slot its character, or start the layer later with `base` (or add a second layer) so that rows of unused bytes are not in the map at all.

The reverse is dangerous: **a character that is in no map disappears on rebuild without a message.** Check the size of edited text.

If two bytes show the same character, the rebuild can produce only one of them. Give the second byte another character, or leave it `null`.

### Characters a text cannot hold

Some characters mean something in the text of a string. When a map gives one of them to a byte and a text uses that byte, the extraction writes the byte as a value instead, two hex digits in brackets, which the rebuild writes as it is:

| Character in the map | Why it cannot stay | In the text |
|---|---|---|
| The type's own `delimiter` | The rebuild would end the string there | `~a` + `[7E]` + `b~` for `a~b` in a type with the delimiter `~` |
| `[` | The rebuild would read `[...]` as a command or a value (`a[b]c` as `61 0B 63`) | `a[5B]b]c` |
| `{` | The writer would read `{...}` as a dictionary entry | `x[7B]y}` |
| `~` `^` | The writer would read it and the six characters after it as a reference and write a label name | `[7E]` and `[5E]` |

The text builds back to the same bytes, with no warning. A `]`, `}` or `\` alone stays as it is: the rebuild reads it as the character. When a command of the type has the two-digit name (`7B`), the value gets a leading zero, `[07B]`, so the rebuild does not take it for the command.

A text with many such values is hard to read and to translate. If a byte is a glyph of its own and not this character, give it a character that is none of these (`‹` for `{`, say) and note the glyph in the type's notes. A dictionary entry that holds the type's delimiter is written as its value (`[80]`), not as its text.

## Packed strings

Some games pack each text on its own, with codes the character map cannot express: a byte for two characters, a word through a table of offsets, a run of literal bytes. Give the string type a codec, `"compression": "<name>"`, from the `compression` export of the game's code (as for files, [11](11-compression.md)) or a built-in one. The codec works on one string:

- `expand(rom, position)`: the plain bytes of the string that starts there, its end byte included, as the type's map, commands and `terminator` read them.
- `compact(plain)`: the packed bytes of those plain bytes.

Both return a `Uint8Array` (`Uint8Array.from(list)` makes one of a list). A codec of the game that returns anything else stops extraction or rebuild with `expand of <codec> returned an Array; a codec returns a Uint8Array` ([11](11-compression.md#a-new-algorithm)).

Extraction expands each string and writes it as text, if `compact` gives back exactly the bytes the ROM has; the size of the packed string is the length of what `compact` returns. A string it does not give back (the game's packer chose other codes), or one whose commands point somewhere, stays raw bytes up to the next label, with one warning per type: then make `compact` choose as the game's packer did. The rebuild packs every string of the type again, so an edited text gets a valid packed form, and a string of a packed type can hold no pointer or marker.

Where a pointer's flag says whether its text is packed, use two string types that share the map, one with the codec, and two module member types with those targets: the variants of a struct pick one by the flag ([07](07-data-structs.md#variants), `discriminatorLogic: "&"`).

## Commands

| Property | Meaning |
|---|---|
| `id` | Command byte |
| `types` | Operands: basic types and pointers, or counted ones, `Type[@N]` |
| `halt` | The string ends here |
| `delimiter` | End byte of a `Binary` operand |
| `newline` | Starts a new line in the `.asm`; changes nothing in the ROM |
| `subTypes` | More operands, chosen by the first operand (decimal keys) |
| `subNames` | Names for values of the first operand (decimal keys). The first operand must be a `Byte` |

```json
"S": { "id": 64, "types": ["Byte"], "subTypes": { "7": ["Byte", "Byte"], "17": ["Byte"] } }
```

With `subNames`, a two-byte command shows as one word. Values without a name stay numbers, and operands from `subTypes` follow the name:

```json
"FN": { "id": 246, "types": ["Byte"], "subTypes": { "106": ["Byte", "Address"] }, "subNames": { "90": "WalkUp", "106": "GoTo" } }
```

| Bytes | Text |
|---|---|
| `F6 5A` | `[WalkUp]` |
| `F6 5B` | `[FN:5B]` |
| `F6 6A FF …` | `[GoTo:FF,@label]` |

A name consists of letters, digits and `_`, does not start with a digit, and is used only once in the string type, command names included. The numbered form `[FN:5A]` still assembles.

An operand that repeats is written `Type[@N]`, as in a struct ([07](07-data-structs.md#counted-members)): operand N, counted from 0, says how often. N must be an earlier `Byte`, and the repeated type must have a fixed size:

```json
"WALK": { "id": 74, "types": ["Byte", "Byte", "Byte[@1]"] }
```

| Bytes | Text |
|---|---|
| `4A 20 03 01 02 03` | `[WALK:20,3,1,2,3]` |
| `4A 20 00` | `[WALK:20,0]` |

It also works in `subTypes`, where N counts over all operands, the first one included. When you add an item, change the count too: a count that does not fit its list stops the rebuild.

**A wrong operand size does not change the SHA-1.** The bytes after it are read as text or as other commands, and those rebuild to the same bytes. So take sizes from the handler code, and look at what follows each command: a "command" that only occurs right after another one is often an operand.

A command whose operands would run into the next string or past the part is written as its byte alone, for example `[40]`.

## Dictionaries

| Property | Meaning |
|---|---|
| `command` | Command byte in front of the index |
| `base` | Instead of `command`: each entry is one byte, starting at this value |
| `commandName` | Name in the text |
| `entries` | The texts |

On rebuild every entry found in a text is replaced by its code. Two things must match the original for the bytes to be equal:

1. **Order.** `dictionaryOrder: "longest"` (default) takes the longest entry anywhere in the string first. `"leftToRight"` goes through the text and takes the longest entry that fits at each place. With `ab` and `bcd`, `abcd` becomes `a`+`bcd` or `ab`+`cd`. If strings come back with another size, try the other. `dictionaryWordStart: true` uses an entry only at the start of a word (start of string, or after anything that is not a letter), as Quintet's packer does in Soul Blazer.
2. **Raw strings.** The dictionary's own words in the ROM must not be compressed with themselves. Type them raw with `!`: the pointer table is `&DialogString!`, its strings print as `` `Attack `! ``.

**Kanji** that take a prefix byte and an index are a dictionary with `command`, not a new feature (RS1: command 63, name `K`; Robotrek JP: three, commands 128–130). If a string stores a kanji in a form the dictionary would not choose, make it raw. There is no prefix-byte option in layers.

## Open end

A string that the game reads on into the next one, with no end byte and no `halt` command between them, ends in `[>]` in the `.asm`. The extractor writes it when a string stops at the next referenced string or at the end of the part without its end byte, and the rebuild then writes no end byte. Both strings keep their labels and references. Example (Soul Blader JP, a line the game runs on into the next one because its jump is missing):

```
asciistring_024F30 |[10] あらっ˳ あなた[N] やくそうを もっているじゃないの˳[FIN][>]|
asciistring_024F4E |[10] あーあ˳[N] また はずれちゃったな···˳[JMP:&asciistring_0271AF]|
```

`[>]` is only the last token of a string, and only in a type with a `terminator`. If the second string is not referenced on its own, it is one string with a `[::]` marker instead.

## Fixed size

`NameString(A)` is a field of `$A` bytes, padded with the end byte, or 0 without one. The number is **hex in a type name** and **decimal in the `.asm`** (`` `Albert`(10) ``). A table of names is one part of this type.

## Read text that is already typed

**The extract is the first place to read decoded text,** before you decode bytes with a map or a decoder of your own. A typed text part prints each string with its type: layers, dictionaries and commands, with the kanji and words that a decoder of only the character map leaves out. Search the extract for a fragment of the name you look for:

```powershell
npm run extract rs1 jp
```
```powershell
Get-ChildItem local/rs1/extracted/jp -Recurse -File | Select-String 'ソード' -List
```

(In Git Bash: `grep -rl 'ソード' local/rs1/extracted/jp`.) The extract is in `local/<game>/extracted/<region>/` (under `GAIA_LOCAL` when that is set). This finds `system/text/item_technique_name_table.asm`, with every item and technique name as the game prints it: `アイアンソード`, and also `弓`, a kanji that the `map` of `NameString` alone does not give: it comes from the dictionary of the type. In RS1 an agent decoded these names by hand without the kanji, and named the bow attack after a club. Decode by hand only bytes that no text type covers yet, and then make that type (below), so that the extract prints them.

## Procedure

1. Find the text routine: break on writes to the tilemap or font upload, and read how it handles a byte.
2. Dump the font and build the map from the pictures.
3. Take commands and operand sizes from the routine's jump table.
4. Find the dictionary and its order.
5. Type one text bank, gate, then the rest.
6. Type the pointer tables (`&Name`, `@Name`); they give the strings their labels.

If the SHA-1 changes, compare sizes per string first. The usual causes are dictionary order, two bytes with one glyph, a missing raw mark, and an end byte that belongs to a command.

A game often has several systems (dialogue, menus, names). Give each its own type.

## Checks

- [ ] SHA-1 unchanged
- [ ] No `[XX]` value left that is a visible glyph
- [ ] Commands with addresses print labels
- [ ] Texts read correctly on screen for a sample of each type
