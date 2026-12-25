# Changelog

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
