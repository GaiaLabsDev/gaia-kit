# Changelog

## 1.7.0 (2027-01-01)

- The `snes-planar` view takes `palette` and `row`, which say where the colours of a sheet are, and `bgr555` takes `colors` for a file that is a table of palettes

## 1.6.0 (2026-12-31)

- A display step of a scenes export may name a label to go on behind when the script has ended (`after`), and a display may say that the game shows layer 2 on BG1 (`swapped`)

## 1.5.1 (2026-12-31)

- A labels.json value `"$XX"` or `""` on an absolute operand names the label at that address in bank XX (or the bank of the code) instead of the start of the bank

## 1.5.0 (2026-12-30)

- A game's code module may export `scenes`, and `readScenes`, `runScripts`, `scenesOf` and `scenesWith` give the scenes of a ROM from it: what each loads, where it lands, and its display registers

## 1.4.0 (2026-12-29)

- The view codec `sprite-frames` has a parameter `frames`: the number of words at the end of a sheet's table that lead to frames rather than animations
- The mapping guide covers playthrough mapping with GaiaMesen 0.10.0, and says where to download the server and how to check its version

## 1.3.0 (2026-12-29)

- The package includes its documentation: the ROM mapping guide and the notes on comments, graphics and patches, so the links of the README work on npmjs.com
- The extraction prints no progress lines unless `GAIA_VERBOSE=1` is set, and the byte-exact test prints each warning of the extraction once

## 1.2.0 (2026-12-28)

- A game folder may now hold the playthrough mapping pack of GaiaMesen (`regions/<region>/mapping.json`); before, a region with one did not load.
- A long jump into a bank past the end of the ROM now refers to the place it mirrors, and keeps the bank the ROM encodes as a `.bXX` suffix, so the rebuilt ROM stays byte-identical.
- New in config.json: `"binaryCallTargets": "label"` keeps a call target inside `Binary` data as `Binary` with its label, instead of reading it as code.
- New in structs.json: `delimiterSize: 2` for lists that end at a two-byte delimiter such as 0000.
- The extraction warns once for each jump table that no type declares.
- A build that fails with many errors carries every message in the error's `errors` property, not only the first 50.

## 1.1.1 (2026-12-27)

- metrics: +1 of a Word array read with the index of +0 is its high byte
- metrics: generated-name records that only documented data reaches count
- core extraction: a pointer member of value 0 prints as its number, not as the RAM name at 0
- metrics: unrolled runs count as one copy for the comment floor
- Built-in file type Input for recorded pad input; metrics counts it as mapped
- docs: User's rule for files and blocks, in User's words (structure or short and table-referenced: asm; compressed: file; why: override targets)
- docs, audit: uncompressed sprite sets and palette bundles stay asm parts; a file is for its own encoding, address space or a large opaque payload (User, 2026-12-27)
- core: a member type's target before its pointer, inside Binary read before, gets its label and type
- port: struct labels from names/, and cuts of a unit of another type out of a struct part
- guide 14: notes and comments are written by reading each routine, never by a script
- port: a part not found by bytes whose name the other map has is same or differs, not missing
- json: append slots at the end of a string map
- guide 08, CHANGES: what locationOf and a part's size need in practice
- metrics: a stub counts as documented when the routine it leads to is
- core: member types get context.locationOf(label), and target.size of a part
- metrics: a named text that any documented unit refers to counts as documented
- core: string marker only when a string type covers the label's own file or part
- metrics: list the unverified units, the largest first, with why
- blocks: base of a file in to-file and the file op
- guide 09: read decoded text in the extract before decoding it by hand (rs1-F8)
- guide 03: list_recipes before run_script, scene tour with a warp recipe (iog-F6)
- metrics: fields of raw blocks, and an explained bare array counts as mapped
- metrics: list raw blocks that references land inside, with a likely record size
- metrics: opaque files and bare arrays of 64 bytes or more count as not mapped; raw blocks

## 1.1.0 (2026-12-27)

- views: `sprite-frames` reads the sprite files of the Quintet games into the new view `sprites`: figures, their pieces and animations. It only reads
- views: `snes-brr` shows a BRR sample as the new view `sample`, with its loop. Unchanged sounds come back as the same bytes; changed ones are refused, as there is no encoder yet
- audio: `decodeBrr` is exact to the bit with the sound chip. **Changed:** it no longer guesses where a loop starts; pass the offset from the sample directory. `decodeBrrLooped` writes out a loop until it repeats
- audio: MIDI has tempo, volume, pan and pitch slides, vibrato and loop markers as the sound program plays them. `engine: 'jp'` is for the Japanese Illusion of Gaia
- audio: `buildSoundFont` and `instrumentSamples` work on bytes, without a folder; `pcmToWav` can mark a loop
- direct page: a loop head after BRA keeps the D register from before the branch
- mnemonics: low work RAM under data bank $7E takes its bank $00 name
- metrics, guide 06 and guide 10: rules and texts brought up to date

## 1.0.24 (2026-12-27)

- strings: a map character that the asm would read as syntax (the delimiter, [, {, ~, ^) is written as its byte [XX] and builds back; an unclosed { no longer loops (evermore-F3)
- codecs: a game codec whose expand or compact returns no Uint8Array stops with an error that names it (evermore-F3)
- Pointer tables and structs stay asm, so that patches can override them
- metrics, census: routines that take the table after their call
- metrics: mixed filler counts as mapped once a trace check passes (terranigma-F3)
- extraction: an empty run-to-end last member reads nothing behind its part
- Bank check: a COP bank operand of the same label guarantees its 2-byte operand
- blocks: refuse labels entries of the wrong operand size or with no label
- metrics: rank undocumented units by references, then by size
- metrics: list the units that miss only a name
- audit --sanity: asset-parts says to move tables of numbers to files

## 1.0.23 (2026-12-27)

- rebuild: a list of plain values in a record keeps the list's delimiter
- core: optional struct members by flag bits, Type?[@N & mask]
- rebuild: !label+N, a module member reference into a file
- blocks: refuse a labels entry whose target is too far from every label
- blocks: join-parts keeps the name of a data part a typed pointer reaches
- analysis: a label.bXX reference refers to its label
- analysis: game folders (--game) take the string delimiters too
- metrics: Documented asks a comment for each 8 instructions, in routines of more than 16
- Overrides: core diagnostic, audit --overrides --state, blocks warning
- metrics: Documented, names + notes above a floor + comments, byte-weighted
- core: built-in file types Filler and SoundProgram, a warning for others
- feedback: a concern kind, the answer user, and For User in npm start

## 1.0.22 (2026-12-26)

- rebuild: what may follow a label comes from the string types
- strings: the rebuild writes modified characters, and refuses unknown ones
- guide 10, view: codecs of a game stay in its folder, and how to check them
- audit --unnamed: numbered names, most referenced first
- audit: --matrix and --group warn that they go in the next release
- analysis: render, pictures of files and ROM ranges as PNG
- metrics: by twin, accuracy carried over from the base region
- audit --sanity: hidden-type; guide 04: pitfalls seen so far
- port: carry the map of the base region over to another region

## 1.0.21 (2026-12-26)

- guide: a pointer into the middle of a file gets a rewrite, not a split
- blocks file: sameBank, for files reached by offsets from a fixed block
- analysis: metrics, review and trace: how much of a region is mapped, supported and explained
- guide 08: a rewrites entry per target for pushed return addresses
- guide 10: reads past the end of a file
- guide 08: a return address pushed with LDA and PHA for an RTL or RTS
- blocks type: a part with the generated name of the other kind takes that of its type
- labels on a PEA operand: the word is the address itself
- blocks to-file takes the types.json entries of its range along
- audit --sanity: where a map contradicts itself; census leaves out idle types
- guide: a chain starts at its own page start, by rule

## 1.0.20 (2026-12-26)

- guide: a free layout that fails needs references, not a packer feature
- core: SNES register names A1B0_-A1B7_, so a Binary line of hex is never a name
- view: a package that shows what core decodes
- core: view codecs, so that a program can show the files of a game
- core: string types with a codec that packs each string on its own
- guide 07: a list that ends after a record, by chaining records
- blocks: name the types entries that Binary pointer targets before their pointer need
- core: fail a build where a data bank read lost its bank; files.json sameBank
- New GaiaMesen link

## 1.0.19 (2026-12-25)

- core: records.json names fields reached through a direct page long pointer
- guide 03: set up GaiaMesen from a release or the local build, one server per game in gaia-games; report server problems as `mesen` requests
- core: the move test is the byte-exact build with the named blocks moved
- core: a move-test build moves the movable blocks and fills their old ranges
- core: records.json names the fields of records in RAM reached through a pointer
- core: a labels.json bank of work RAM prints an immediate by its RAM name
- core: a free layout that would grow the ROM is packed again by subset sum
- blocks: the ?INCLUDE closure check compares references, not file pairs
- core: blocks count offsets from a named origin, an offset that does not fit fails, chains in ROM order
- core: a D key in overrides.json sets the direct page register
- guide 18: tool agent prompts follow the request queue (claim, triage, tags, CHANGES.md); one prompt for one request
- requests: status tags, claims by branch, triage, and CHANGES.md for mapping agents

## 1.0.18 (2026-12-25)

- guide 19: how to write code pages; the patch guide covers the assembler syntax, no page points to gaia-knowledge
- guide 18: project instructions and prompts for the people who start agents
- guides: history out of notes-and-comments, labels.json through blocks, what one census covers; old state table and paths removed
- audit --suspects: code with instructions no game runs, and routines named like one of the main region with other instructions
- core: the M/X warning only where the size matters (Brain Lord 73 -> 3), all oversize files in one error, the checksum named in byte differences
- blocks repairs a failing region with any operation; docs/ keeps labels of the main region by rule (no --keep-docs); returnM, returnX and audit --returns removed (no map used them)
- core: a failed build lists every error (one per file or label), and a failed byte-exact test says where the bytes differ and what is there
- npm start, and rules that let agents go on: where a task belongs, a worktree per tool change, commits per step, requests instead of stops
- core: a named jump target inside a part is recorded like an unnamed one, so the part is read again when it turns out to be a routine (a name never changes how a part is read) analysis: blocks: the named labels inside a retyped part are read with the new type (checked by the byte-exact test)
- core: a string that runs on into the next one ends in [>]
- analysis: the blocks file op sets chain and upper, and checks that a chain's files lie back to back in one half of a bank
- core: the layout reserves only the header that is written; rawRanges also split a block written with one part in parts
- core: an M/X override changes only the flag it names; returnM/returnX at a routine entry set the state after each call to it; warn when a label is reached with another M/X than it is read with analysis: audit --returns proposes returnM overrides as a blocks spec
- analysis: json command, and set of movable/scene/order in bootstrap specs
- analysis: json command for stringTypes, structs, fileTypes and groups core: a game's code module may export compression codecs that its config, files and file types name
- core: warn at each COP id without copdef at extraction; build errors quote the source line and label analysis: census prints log coverage and a skeleton hint, guards the "not reached" pass (--unreached-max), names both places of a duplicate label
- analysis: blocks gets the part op (R6), rewrites and labels (R7), and fuller failure output
- core: a null map slot is never a character; unmapped bytes print as [XX]
- Mapping doc wording change
- Add agent instructions
- blocks: bootstrap, file and add-block operations; keep blocks.json/files.json form; drop $ bank suffix from generated names
- New agent instructions
- analysis: types/overrides/copdef operations in blocks, census command
- Add sponsor button and support links
- Add funding links
- Changes to documentation and links

## 1.0.17 (2026-12-24)

- First release from gaia-kit
