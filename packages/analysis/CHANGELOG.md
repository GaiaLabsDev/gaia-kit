# Changelog

## 0.12.0 (2027-01-01)

- **Changed:** the bytes of a lump, a stored file that is probably several things, count as not verified in Accuracy

## 0.11.0 (2027-01-01)

- `metrics` lists stored files that are probably several things in one range: palette files longer than all colours of the console, and files that references land inside
- `labels` writes the names, RAM names and comments of a region as one JSON file for an emulator or a viewer
- `render` colours a sheet with the palette its view names when the call gives no `--palette`

## 0.10.0 (2026-12-31)

- `names` renames a file of files.json by its name, also one that the extract never prints as a label
- `metrics` and `port` treat an immediate operand written `#$&label` as an address of two bytes, so a routine of a second region that differs from its base only there counts as the same
- Documented keeps counting a record or table entry through its documented parent when it gets a name of its own

## 0.9.0 (2026-12-30)

- `show` prints the routine, table or label at a name, file offset or CPU address, with its block and part notes, from the extract; it says why when a place is not in the extract yet
- `refs` lists who refers to a label or an address range, and every instruction that reads or writes a RAM variable; `--raw` adds pointers in the ROM and in code that are not linked yet, as candidates to read

## 0.8.0 (2026-12-30)

- `metrics` adds two readability lines: instructions with a comment of their own (in a second region also those commented only in the base) and memory operands with a real name rather than a number or a placeholder
- Named is stricter. In a second region a name of the base region with the label's own address added counts as unnamed, and no label counts as named through a part as large as a ROM bank
- A second region counts as ported only when every routine that differs from its twin in the base has a part note of its own or is named in the plans or docs; `metrics` lists the others
- `audit --counts`, `--sample=<seed>` and `--port=<base>` count operands, comments and repeated note shapes, draw a seeded sample to read, and compare a second region with its base routine by routine
- `audit --sanity` lists notes that state a RAM address the code below them does not use, such as an address of another region in a shared note
- fix: trace, census and bundles leave out play recorded while a Lua script ran or after `set_cpu_state`, as GaiaMesen 0.10.1 marks it

## 0.7.0 (2026-12-29)

- `metrics --unnamed` lists the labels that Named counts as unnamed, grouped by the part that holds them, the largest first
- A routine of a second region that `port` finds similar to the base routine of its name, with at least half of its bytes the same, counts as the same routine; the report lists them in `lists.similarToBase`
- fix: Documented follows a chain of files.json, as Accuracy does: a file behind one that a documented routine refers to counts through the note of its file type
- fix: `merge` moves a part note stored in another bank file into the bank of its label's file, also when the text stays the same

## 0.6.0 (2026-12-29)

- `metrics` has new rules for Named: labels inside a named routine or table count through it, and a name counts as generated only when it is a type name of core or of the game, a placeholder word (`func`, `sub`, `unk`, `data`) or a list form, followed by an address
- `metrics` shows Documented in three parts, code, data and files, and the report has them as `documented.parts`
- Documented counts a file through a `note` on its file type in fileTypes.json, and a routine of a second region through the same routine of its base region, compared instruction by instruction with addresses aside; notes of files that begin alike are no longer counted as thin
- fix: `metrics` ends a types.json entry where the extract ends it, and counts a target that a member type reads inside Binary by that type
- `json` and `blocks` refuse a file type whose extension another type already has, and `merge` and `review --verified` refuse text in which a shell replaced `$0` with its own path

## 0.5.0 (2026-12-29)

- `merge --check` reports a part note stored in another bank than its label's file as an error and exits 1

## 0.4.0 (2026-12-28)

- **Changed:** needs Node 24 or later, as `@gaialabs/core` already does.
- `metrics` reports the milestone of each region, from M0 Set up to M9 Finished, with the check of each step and its current number.
- `census --resolve` writes specs that build where they failed before: jump tables get parts of their own, unneeded overrides and `Binary` types that nothing refers to are left out.
- `blocks` and `json` explain more in a dry run: every rebuild error with the place of its reference, calls into data that would print as hex, and labels that a cut takes away, with the name to give the new part.
- `json` can switch `binaryCallTargets` in config.json, and lists the routines to type in the same step.
- `trace` and `census` read the playthrough recordings of GaiaMesen (`.gmap`), and `trace` keeps where calls and interrupts entered code.
- `audit` and `census` warn when the extract is older than the map.

## 0.3.1 (2026-12-27)

- Release core 1.1.1
- metrics: +1 of a Word array read with the index of +0 is its high byte
- metrics: generated-name records that only documented data reaches count
- core extraction: a pointer member of value 0 prints as its number, not as the RAM name at 0
- metrics: unrolled runs count as one copy for the comment floor
- Built-in file type Input for recorded pad input; metrics counts it as mapped
- docs: User's rule for files and blocks, in User's words (structure or short and table-referenced: asm; compressed: file; why: override targets)
- docs, audit: uncompressed sprite sets and palette bundles stay asm parts; a file is for its own encoding, address space or a large opaque payload (User, 2026-12-27)
- audit --sanity runs-on: pointer tables of code count too
- core: a member type's target before its pointer, inside Binary read before, gets its label and type
- port: struct labels from names/, and cuts of a unit of another type out of a struct part
- guide 14: notes and comments are written by reading each routine, never by a script
- blocks to-file: types entries it removes count as a types change; the check follows a file rename
- blocks to-file: the block note of a block it empties moves to the file
- port: a part not found by bytes whose name the other map has is same or differs, not missing
- json: append slots at the end of a string map
- guide 08, CHANGES: what locationOf and a part's size need in practice
- metrics: a stub counts as documented when the routine it leads to is
- core: member types get context.locationOf(label), and target.size of a part
- metrics: a named text that any documented unit refers to counts as documented
- core: string marker only when a string type covers the label's own file or part
- metrics: list the unverified units, the largest first, with why
- CHANGES: brainlord-F8, the gate names why the extraction afresh failed
- blocks: base of a file in to-file and the file op
- blocks: references to files need no ?INCLUDE in the closure check
- blocks: name the earlier operation that renamed a missing part (iog-F4)
- CHANGES: rs1 jp numbers with the explained arrays
- metrics: fields of raw blocks, and an explained bare array counts as mapped
- metrics: list raw blocks that references land inside, with a likely record size
- metrics: opaque files and bare arrays of 64 bytes or more count as not mapped; raw blocks

## 0.3.0 (2026-12-27)

- audio: new command that writes the sounds of a game as WAV files, and for Illusion of Gaia its songs as MIDI with a SoundFont
- render: draws samples. census: joins known code in another M/X state where it reads the same, and lists left-out paths in `--log`
- metrics: more data counts as documented or mapped: a text that a documented routine shows, a record that one explained table refers to, data that a trace read (byte by byte). A failing note of its own is no longer hidden by the table
- names, blocks: a refused spec says REFUSED on its summary line; the dry run warns when a part goes on the asset-parts list; a file rename also updates the values in labels.json
- merge: `--add-only` refuses an entry that replaces or removes a stored text. audit: `--overrides --state` keeps an entry that prevents an M/X warning
- plans: two agents that write the same plan file at once no longer get EPERM on Windows

## 0.2.7 (2026-12-27)

- strings: a map character that the asm would read as syntax (the delimiter, [, {, ~, ^) is written as its byte [XX] and builds back; an unclosed { no longer loops (evermore-F3)
- codecs: a game codec whose expand or compact returns no Uint8Array stops with an error that names it (evermore-F3)
- metrics: data leaves inside a named, noted table count as named and documented through it (blazer-F4)
- metrics: a code piece of 6 instructions or fewer counts as documented through a fully documented parent that alone reaches it (blazer-F5)
- names: says that the extract is stale after it wrote (blazer-F3)
- guide 11: read the op stream of the original data before writing a packer (rs1-F3)
- Release core 1.0.24
- metrics: a call to a routine of inlineTables.json counts as a reference of its table in the undocumented order
- Pointer tables and structs stay asm, so that patches can override them
- metrics: a label that the list before it runs on into has a reference
- metrics, census: routines that take the table after their call
- metrics: mixed filler counts as mapped once a trace check passes (terranigma-F3)
- extraction: an empty run-to-end last member reads nothing behind its part
- Bank check: a COP bank operand of the same label guarantees its 2-byte operand
- blocks: refuse labels entries of the wrong operand size or with no label
- metrics: give a codec that needs the ROM the ROM and the file's offset
- metrics: rank undocumented units by references, then by size
- analysis: name the growth place for LoROM chunks larger than a page
- metrics: list the units that miss only a name
- audit --sanity: asset-parts says to move tables of numbers to files

## 0.2.6 (2026-12-27)

- Release core 1.0.23
- rebuild: a list of plain values in a record keeps the list's delimiter
- core: optional struct members by flag bits, Type?[@N & mask]
- rebuild: !label+N, a module member reference into a file
- blocks: refuse a labels entry whose target is too far from every label
- blocks: join-parts keeps the name of a data part a typed pointer reaches
- names: refuse an entry at another address than its label; new: null drops a name
- analysis: a label.bXX reference refers to its label
- blocks: a file rename keeps the earlier file operations of its spec
- analysis: game folders (--game) take the string delimiters too
- analysis: metrics lists every place of data that nothing refers to
- names, merge: read a part of one value with & ^ * as a label
- review: print the --verified reason as stored; single quotes in the guide
- metrics: Documented asks a comment for each 8 instructions, in routines of more than 16
- Overrides: core diagnostic, audit --overrides --state, blocks warning
- audit --overrides, and dead-overrides in audit --sanity
- metrics: Documented, names + notes above a floor + comments, byte-weighted
- analysis: one layout per database file, and json --format
- audit --sanity: file-types and asset-parts
- core: built-in file types Filler and SoundProgram, a warning for others
- feedback: a concern kind, the answer user, and For User in npm start

## 0.2.5 (2026-12-26)

- Release core 1.0.22
- sanity: a rewrite from the first byte of a part, and a warning at split-part
- analysis: the readers of the extract take the delimiters of the string types
- rebuild: what may follow a label comes from the string types
- strings: the rebuild writes modified characters, and refuses unknown ones
- blocks: a part takes the generated name of any type, and generated-names
- blocks to-file: the part note becomes the block note of the file
- metrics: a string that runs on into the next one with [>] fits its range
- analysis: needs view 0.1.1, which has encodePng
- guide 10, view: codecs of a game stay in its folder, and how to check them

## 0.2.4 (2026-12-26)

- blocks: split blocks-edit.ts by kind of operation
- audit --unnamed: numbered names, most referenced first
- merge: { "add": ... } adds to a note and keeps what it says
- audit: --matrix and --group warn that they go in the next release
- analysis: render, pictures of files and ROM ranges as PNG
- metrics: by twin, accuracy carried over from the base region

## 0.2.3 (2026-12-26)

- audit --sanity: hidden-type; guide 04: pitfalls seen so far
- port: carry the map of the base region over to another region

## 0.2.2 (2026-12-26)

- feedback: npm start lists what the mapping agents say about the tools
- plans: requests and messages change one entry at a time, under a lock

## 0.2.1 (2026-12-26)

- metrics: BRK is no dispute where the game handles it; a trace of another ROM is left out

## 0.2.0 (2026-12-26)

- guide: a pointer into the middle of a file gets a rewrite, not a split
- blocks file: sameBank, for files reached by offsets from a fixed block
- analysis: a review covers only what was read, and moves with a rename
- audit --sanity: binary-in-code, Binary entries that the code before runs into
- blocks file: a split key for a HiROM record across a bank
- analysis: metrics, review and trace: how much of a region is mapped, supported and explained
- guide 08: a rewrites entry per target for pushed return addresses
- guide 10: reads past the end of a file
- blocks file: rename a file of files.json, with its note, references and mentions
- CHANGES: blazer-R5
- AGENTS.md: type row in its columns
- blocks type: a part with the generated name of the other kind takes that of its type
- blocks: pointer targets without a label name the pointer, and a target inside a file gets no types spec
- blocks rename: an origin that names the renamed block follows it
- blocks: copdef.json conditions one per line under the command
- blocks: files.json and copdef.json one line per entry, as iog us has them
- audit --sanity: a lone $00 that code branches to is a BRK trap
- blocks join-parts: a joined Code part keeps its name
- blocks copdef: an entry that exists may keep a name that is not an identifier
- blocks: a reference renamed by a retype is not a new ?INCLUDE gap
- merge, audit, blocks: the block name of a file ends at its first dot
- labels on a PEA operand: the word is the address itself
- blocks to-file takes the types.json entries of its range along
- audit --sanity: where a map contradicts itself; census leaves out idle types
- guide: a chain starts at its own page start, by rule
- blocks: a removed part's references go to the part or file that now starts at its first byte

## 0.1.3 (2026-12-26)

- guide: a free layout that fails needs references, not a packer feature
- blocks: join-parts drops the joined part's name and compares its references by address
- blocks: always write blocks.json in the canonical layout; [] does only that
- core: SNES register names A1B0_-A1B7_, so a Binary line of hex is never a name
- blocks, json: check regions with patch graphics or named short-form blocks
- core: view codecs, so that a program can show the files of a game
- CHANGES.md: blank lines between the merged entries
- core: string types with a codec that packs each string on its own
- guide 07: a list that ends after a record, by chaining records
- blocks: name the types entries that Binary pointer targets before their pointer need
- core: fail a build where a data bank read lost its bank; files.json sameBank

## 0.1.2 (2026-12-25)

- core: records.json names fields reached through a direct page long pointer
- guide 03: set up GaiaMesen from a release or the local build, one server per game in gaia-games; report server problems as `mesen` requests
- CHANGES.md: the entries of this round first, newest first
- analysis: merge sets the block note of a file that is not .asm
- analysis: json writes a new key one key per line in the file's indentation
- analysis: census keeps Code types where no part of its own starts
- CHANGES.md: brainlord-R3 entry first
- analysis: blocks leaves `#$&label` loads paired with `#$^label` out of the bank check
- core: the move test is the byte-exact build with the named blocks moved
- core: a move-test build moves the movable blocks and fills their old ranges
- core: records.json names the fields of records in RAM reached through a pointer
- core: a labels.json bank of work RAM prints an immediate by its RAM name
- core: a free layout that would grow the ROM is packed again by subset sum
- blocks: split-part warns about a name whose offset is not 'at'
- blocks: the ?INCLUDE closure check compares references, not file pairs
- audit: R-2 leaves out addresses whose bank comes from the same label; string commands are not references
- census: code from a branch target ends with its part
- core: blocks count offsets from a named origin, an offset that does not fit fails, chains in ROM order
- core: a D key in overrides.json sets the direct page register
- blocks: a data cut at a label that already had a name keeps it in the comparison
- requests: status tags, claims by branch, triage, and CHANGES.md for mapping agents
- json: a main region without the file starts one
- census, blocks: name the instruction that makes a block grow
- census: a cut keeps any label the extract has at its offset

## 0.1.1 (2026-12-25)

- First release from gaia-kit
