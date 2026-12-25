# Changelog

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
