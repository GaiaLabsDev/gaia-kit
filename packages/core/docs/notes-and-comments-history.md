# Notes and comments: history

> **Not instructions.** How the notes tools came to be, and ideas from that time, with the paths of the older baserom repositories. To map a game, use [the guide](rom-mapping/README.md) and [the commands](../../analysis/AGENTS.md); where this page differs, they are right.

## Process Improvements and Lessons Learned

This section captures workflow improvements discovered through practical annotation experience.

### Problem: Address Contamination Across Overlapping Files

Multiple engine files can occupy overlapping address ranges. For example, in Bank 00:
- `cop_handlers_solid.asm`: 34382–46208
- `cop_handlers_flags.asm`: 45150–46336
- `actor_pool.asm`: 44864–46367

When adding comments for one file using addresses read from a DIFFERENT extract:lt run (where comments shifted the tags), the addresses can land in a completely different file's range. This caused ~107 movement handler comments to overwrite flag handler addresses.

**Prevention:** Always read addresses from the CURRENT extract:lt output. Never carry addresses across extraction runs. If you add comments and re-extract, the tags shift — re-read the fresh output.

### Problem: Off-by-One Address Cascades

When the extract:lt output has a comment on line N, the `{address}` tag on that line is consumed by the comment display. If you read the NEXT line's tag (N+1) and mistakenly assign it to the comment you're writing for line N, every subsequent comment is shifted by one instruction. This cascading off-by-one affected ~500 entries.

**Prevention:** The `{address}` tag on a commented line is STILL VISIBLE in the extract:lt output — it appears as `; {39414} existing comment text`. Read the address from the SAME line you're annotating, not from adjacent lines.

### Problem: Manual Address Computation Was Error-Prone

The original workflow required counting instruction byte sizes from a known anchor label to compute each comment's decimal address key. This involved:
- Knowing the 65C816 instruction size for every addressing mode
- Tracking M/X flag state to determine 8-bit vs 16-bit immediate sizes
- Looking up COP operand counts from `copdef.json` for every COP instruction
- Converting between hex label addresses and decimal JSON keys

For a file with ~100 instruction lines, this process could easily take 30+ minutes and was the primary source of misaligned comments.

### Solution: Location-Tagged Extraction (`extract:lt`)

The `emitLineTracking` config option (exposed via `npm run extract:lt`) solves this entirely. The engine emits `; {decimal_address}` on every instruction line, making the JSON key visible in-place. See the [Location-Tagged Extraction](notes-and-comments.md#location-tagged-extraction-extractlt) section for details.

**Impact:** Comment address errors drop to zero. The annotation time for inline comments is reduced to reading the code and deciding *what to say*, not *where to say it*. Combined with `npm run merge`, agents give the address in a JSON spec and the tool validates it against the tag.

### Observation: Comment Placement on the First Instruction of a Group

When a comment explains a multi-instruction logical operation (e.g., "BCD increment jewelsCollected"), place it on the **first instruction** of the group. The `extract:lt` output confirms this naturally — the first instruction's address becomes the JSON key, and subsequent instructions in the group show their own (unused) addresses.

Example from `extract:lt` output:
```asm
    SED                   ; BCD mode: jewelsCollected is packed decimal — SED/CLD bracket
    LDA $jewelsCollected ; {230621}
    CLC  ; {230624}
    ADC #$0001 ; {230625}
    STA $jewelsCollected ; {230628}
    CLD  ; {230631}
```

The comment at the `SED` instruction (address 230620) covers the entire 6-instruction BCD sequence. The remaining `; {address}` tags confirm the addresses are available if finer-grained comments are ever needed.

### Observation: Documenting Repetitive Patterns Efficiently

Many item handlers follow identical structural patterns (check scene → check tiles → activate). The comment authoring guide recommends documenting the first occurrence thoroughly and abbreviating subsequent ones. With `extract:lt`, this becomes even more efficient:

1. Fully annotate the first instance (e.g., UseItem_PrisonKey as the first scene-gated pattern)
2. For subsequent identical patterns, write only the part note — skip inline comments entirely
3. The `extract:lt` addresses remain visible on those uncommented instances, ready if someone later decides to add comments

### Observation: Block Notes and Part Notes Don't Need Addresses

Block notes and part notes are keyed by **name strings** (block names from `blocks.json`, routine labels from `db-us/names/bankNN.json`), not by addresses. This means they can be written entirely from the standard `extract` output — `extract:lt` is only needed for inline comments.

With `merge`, the simplest workflow is:
1. Run `extract:lt` (provides both name structure and address tags in one pass)
2. Write one spec with all three tiers (`blockNote`, `partNotes`, `comments`) per file
3. Run `npm run merge -- <spec.json>` — the tool handles all three tiers simultaneously

### Future Improvement: Coverage Gap Detection

Running `extract:lt` after writing comments provides a natural coverage audit. Any remaining `; {address}` tags in complex routines indicate uncommented instructions. A simple text search for `; {` in the `extract:lt` output reveals all gaps.

This could be automated with a script that:
1. Runs `extract:lt`
2. Parses the output for `; {address}` tags within routines that already have some comments
3. Reports "partially annotated" routines that may need additional coverage

### Future Improvement: Annotation Validation Tooling

The JSON-keyed annotation system enables straightforward automated validation. These tools don't exist yet but would significantly improve reliability:

**1. Comment address validation (`validate:comments`)**

Check every key in `notes/comments/bankNN.json` against the set of valid instruction addresses from the ROM analysis. Catches:
- Stale comments pointing at addresses where instructions no longer exist (e.g., after `blocks.json` changes)
- Comments pointing at data/string addresses instead of instructions
- Duplicate keys across bank files

```
# Pseudocode
for each address in comments.keys():
  if address not in rom.instructionAddresses:
    warn("Stale comment at {address} — no instruction at this address")
```

**2. Part note name validation (`validate:partNotes`)**

Check every key in `notes/partNotes/bankNN.json` against the union of `db-us/names/bankNN.json` values and auto-generated `code_XXXXXX` labels. Catches:
- Typos in routine names (e.g., `"UseItem_Redjewel"` vs `"UseItem_RedJewel"`)
- Part notes for routines that were renamed or removed
- Missing part notes for named routines (coverage report)

**3. Block note name validation (`validate:blockNotes`)**

Check every key in `notes/blockNotes/bankNN.json` against `blocks.json` keys. Simpler than part notes since block names change less often.

**4. Comment density metrics**

Generate per-block statistics showing comment coverage relative to instruction count. Flag routines with high instruction counts but zero comments — these are candidates for annotation. Would pair naturally with `extract:lt` coverage gap detection.

**5. Diff-aware comment migration**

When `blocks.json` or `overrides.json` changes cause addresses to shift, a tool could detect affected comment keys and suggest updates. This is harder to implement but would prevent silent comment misalignment after structural changes.

### Future Improvement: Structured Comment Storage

The current flat `Record<string, string>` format is simple and works well, but has limitations:

- **No metadata**: Can't distinguish a magic-number comment from an algorithm comment
- **No grouping**: Can't express "these 5 comments are a logical group covering one algorithm"
- **No ordering guarantee**: JSON object key order isn't guaranteed (though in practice it's preserved)

A potential evolution would be a structured format:

```json
{
  "230620": { "text": "BCD mode: jewelsCollected is packed decimal", "group": "bcd_increment" },
  "230621": { "group": "bcd_increment" }
}
```

This would enable tools like "collapse all comments in group X" or "validate that grouped comments are contiguous." However, the added complexity may not be worth it — the current freeform strings with the "comment at first instruction" convention achieve similar grouping implicitly.

### Implemented: Notes Merge (`npm run merge`)

`merge` is the **only way to change notes and comments**. It takes a JSON edit spec and writes each entry **directly into `notes/blockNotes`, `notes/partNotes` and `notes/comments`**; the extracted `.asm` is never edited. The whole process is three steps:

```bash
cd <baserom-repo>
npm run extract:lt                              # 0. labels and {address} tags to validate against
# 1. create the spec, e.g. plans/extracted-audit/edits/I021.json (Write tool, whole file)
npm run merge -- <spec.json> --dry-run          # 2. validate and preview (optional but cheap)
npm run merge -- <spec.json>                    #    write notes/*.json and verify
npm run extract:lt                              # 3. the extractor re-reads notes/: verify the output
```

The command exits non-zero on any error, so it can gate a script.

**Spec format:** see [Merge spec format](#merge-spec-format-and-iteration-files) (`blockNote`, `partNotes`, `comments`; string or array = set, `null` or an empty string = remove; `"expect"` guard on comments; top-level keys starting with `_` or `$` ignored). Re-applying a full-text spec is safe and reports `=unchanged`. The `.asm` is only **read**, to validate the spec, so the result shows in `extracted/` after the next `extract` / `extract:lt`.

**Partial edits (`merge` only):** to change part of an existing block or part note without pasting the whole text again, give an `edit` list instead of the text:

```json
"blockNote": { "edit": [
  { "find": "8 bytes nothing reads", "with": "the two collision boxes" },
  { "find": "=== SPRITES (", "until": "=== NOTES ===", "with": "=== SPRITES ===\n\nnew section\n\n" }
] }
```

`find` must occur exactly once in the stored note (otherwise the run aborts with the count); with `until`, everything from the start of `find` up to, but not including, the next `until` is replaced; `with` is a string or an array of lines. Edits apply in order. They need an existing note (a missing note is an error) and are not repeatable: once applied, `find` no longer matches, so re-running the spec reports an error instead of `=unchanged`. Use a full-text spec when the spec must stay re-applicable. Never write a helper script to rebuild note text: extend the spec instead.

**Where each entry lands:**

| Entry | File | Key |
|-------|------|-----|
| block note | `notes/blockNotes/bankNN.json` | file name without `.asm` (and without `.sprite`); bank from `?BANK` if present, else the block's start in `blocks.json` / `files.json`, else code labels, address tags, names lookup |
| part note | `notes/partNotes/bankNN.json` | label; bank = the bank that already holds the label, otherwise the file's bank (a note is never duplicated into a second bank) |
| comment | `notes/comments/bankNN.json` | decimal address; bank = address / 65536 |

Key order and formatting (sorted keys, 4-space indent) are done by the save helper in `src/notes-common.ts`, and a file is rewritten only when its content changed.

**Validation (all checked before any write; one error aborts everything):**

- File must be an `.asm` under `extracted/`. (`MenuSelectionHandler.asm` is accepted like any other file: its three `transforms.json` patterns are anchored to the instruction line start, so no note or comment can be rewritten by them.)
- Part-note labels must exist exactly once in the file (near-misses print "Did you mean ..."). Top-level parts and indented sub-labels are both accepted.
- Comment addresses must have exactly one `; {address}` tag; a file without tags tells you to run `extract:lt`. The `expect` guard must match the instruction on that line. A line that already has a comment is tagged too (`; {n} existing text`), so it is edited with `expect` like any other. Exception: a stored comment whose address has no tag in the file (an orphan) can be replaced or removed when `expectOld` matches its current text (see the spec format).
- Comment text must be one line, must not contain `{digits}`, and warns when longer than 160 characters or when it matches a `db-us/transforms.json` pattern.
- Two entries in one spec may not set the same key.
- The transform guard (see [Transform guard](#transform-guard)): a part note on a label that a multi-line `transforms.json` key names, a comment on a line a multi-line rule would stop matching, and note or comment text that contains a literal a single-line rule rewrites are errors. A part note written for the new name of a rename rule is stored under the old name (warning).
- A part note stored in another bank file than the one its file resolves to moves to that bank (`part note 'X' moves from bank09 to bank00, the bank of its file`), also when the spec gives the same text: the engine looks it up in the bank of its file.

**After writing:** `merge` reloads `notes/` from disk and confirms every set is present with the exact text, every removal is gone, and no key exists in more than one bank file.

**Rules of thumb:**

- Run `extract:lt` first, and again whenever labels or addresses may have changed (renames, new names, notes merged by someone else). Specs are validated against the extracted `.asm`, so a stale extract rejects a renamed label.
- `extracted/` is **stale after a merge** until the next extract. Do not copy text out of it into another spec without re-extracting.
- `extract` and `extract:lt` overwrite every file they write and then remove the files a run did not write (see [Extraction hygiene](#extraction-hygiene-stale-sweep-and-completeness-marker)); nothing is lost because the notes live in `notes/`.
- Keep the specs under `plans/extracted-audit/edits/` as the replayable record, one new file per iteration (see "Write new files" below).
- Names (`db-us/names/bankNN.json`), `blocks.json`, `overrides.json`, `transforms.json` and code changes are outside its scope. Rename a label with [`npm run names`](#implemented-names-merge-npm-run-names) (it also moves the part-note key), re-run `extract:lt`, then merge any further notes for the new name.
- **Transforms that match across labels (adjacency hazard).** A `transforms.json` regex that spans two labels (for example `diary_menu_window_dma`, which needs `diary_band_empty` and `diary_band_slot1` back to back) only matches while nothing sits between them. A part note or comment on either label puts a comment line between them, the regex stops matching, and the ROM bytes change (the rebuild CRC gate fails). Do not annotate between such labels; put the text in the block note. Prefer rules that match one label or one instruction sequence. `merge` now refuses a part note on such a label (the [transform guard](#transform-guard)). After a merge run `npm run rebuild` and compare `artifacts/crc.json` with the baseline.

**Availability:** in `@gaialabs/analysis` (`src/notes/merge.ts`, `merge-check.ts`, `transform-guard.ts`; tests in `test/`). Do not copy the files into a baserom.

### Notes check and prune (`merge --check`, `merge --prune`)

```bash
npm run extract:lt                                  # the check needs the line-tracked tree
npm run merge -- --check [--bank NN]                # read-only audit of notes/; exit 1 on any error, 0 with warnings only
npm run merge -- --prune <orphans.json> [--dry-run] # remove listed orphans (or one copy of a duplicated key); nothing else
```

`--check` refuses to run (exit 1) with `extracted/ has no address tags; run npm run extract:lt` when the tree has no tags or when `.extract-state.json` says `mode: plain`, and with `extracted/ is incomplete` when the marker says `running`. `--bank NN` (or `--bank=NN`, two hex digits) limits the report to keys and files of that bank; duplicate keys are reported when one of the copies is in that bank.

| # | Check | Result |
|---|-------|--------|
| 1 | Comment key: exactly one extracted line carries `; {key}`, and the key is in `bankFloor(key / 65536)` | error; no tag = **orphan** (the message says which `blocks.json` block, part and offset hold the address and whether the part is code or data) |
| 2 | Part-note key: a top-level label or sub-label of an extracted file, or the old name of a transform rename rule whose new name is printed; stored in the bank of that file | no label: error = **orphan**; for `<prefix>_<6 hex digits>` the message adds `names maps <address> to '<name>'`. Another bank: error (`stored in bank09 but <file> resolves to bank00`), since 2026-12-28; it was a warning, and the engine never finds such a note |
| 3 | Block-note key: an extracted file that is also a block in `blocks.json` / `files.json`, stored in the bank of the block's start | no file = **orphan**; wrong bank = error |
| 4 | A key lives in one bank file per kind | error with `bankNN.json:<line>` of every copy |
| 5 | Bank rules per extracted file: `?BANK` equals the bank of the block in `blocks.json` / `files.json`; a file with neither is warned about with the strategy that guessed its bank | error / warning |
| 6 | The transform guard on the stored notes | error (literals a rule rewrites, part notes on label-spanning rules, comments that block a multi-line rule), warning (a multi-line rule that matches the plain text but not the tagged text) |

**`--prune` file shape:** `{ "comments": ["47052"], "partNotes": ["loc_03B928"], "blockNotes": ["cop_handlers_flags", "bank13:CreditPositionLookup"] }`. A key the check does not list as an orphan is refused (it is a live note), unless it is one copy of a duplicated key and another copy stays; a duplicated key must be written `bankNN:key` to name the copy. All keys are checked first: one refusal writes nothing. After the write the tool reloads `notes/`, confirms the keys are gone and every other key is unchanged, and prints the check summary again. Facts an orphan still carries must be moved with a normal `merge` spec **before** it is pruned; prune never changes text. Always `--dry-run` first.

### Transform guard

`db-us/transforms.json` rewrites the generated text of a block with regular expressions, and the block notes, part notes and comments are inside that text when the rules run. A note can therefore stop a rule from matching (the ROM changes) or be rewritten by it. `merge` (before it writes) and `merge --check` (for the stored notes) look for four cases, per block (block name = file name without `.asm` / `.sprite`; keys of blocks that are not in `blocks.json` / `files.json` are ignored):

1. **Comment on a line inside a multi-line rule.** A rule is multi-line when its key contains `\s`, `\r`, `\n` or a line break. The tool matches the key against the file with every `;` tail removed (what the plain build sees without comments), then simulates the comment (`instr ; text` plain, `instr ; {n} text` tagged) and refuses it when the rule matches fewer sites afterwards. A comment after the last character of the match does not stop the rule and is accepted.
2. **Part note on a label a multi-line key names with definition syntax** (`diary_band_slot1\s\[`): a note line between the labels stops the match or is moved by it. Removing a note is allowed.
3. **Rename rules** (key and value are plain identifiers, `sub_0B9CE8` to `sub2_0B9CE8`): the extracted file prints the new name, the engine looks the note up under the old one. A part note written for the new name is stored under the old name; `--check` accepts the old name as long as the new label is printed.
4. **Literal rewrites** (a plain-text key whose value differs, e.g. `combat_collision` rewrites every `$8000` to `$0080`): note, part-note and comment text of the block that contains the literal is refused, because the rule rewrites it too. Write the value the build produces.

**Limit.** The tool reads the extracted `.asm`, which is the text *after* the rules ran. A rule that fired is gone from it, so the guard cannot measure it; it has work only for rules that did not fire (not tolerant of a comment or a tag, or unused) and for the cases above that do not depend on the text. Make a rule tolerant of the `; {n}` tail or a comment (see the tolerant rules in `db-us/transforms.json`) instead of relying on the guard, and gate every notes change with `extract:lt` + `rebuild` against `artifacts/crc.json`.

### Merge spec format and iteration files

**Spec format.** Keys are `.asm` paths relative to `extracted/` (a leading `extracted/` is also accepted). Each file takes any of three sections:

```json
{
  "system/engine/smooth_follow.asm": {
    "blockNote": ["First line.", "", "Second paragraph."],
    "partNotes": {
      "ComputeFollowStep": "Produces this frame's step.\n\nInputs: ...",
      "OldHelper": null
    },
    "comments": {
      "60956": "Y = slope row offset (orbitAngle x 32 bytes)",
      "60960": { "text": "x32 via five ASL", "expect": "ASL" },
      "60961": null
    }
  }
}
```

| Section | Key | Value |
|---------|-----|-------|
| `blockNote` | (none) | text, array of lines, or `null` |
| `partNotes` | label name | text, array of lines, or `null` |
| `comments` | decimal address (the `{n}` in `; {n}`, or the key of the stored comment) | text, `{ "text", "expect" }`, `{ "text", "expectOld" }`, or `null` |

- **string or array** = set (add or replace). In note text, `\n` ends a line and an empty line becomes a `; ` paragraph break. An array is joined with `\n`.
- **`null` or `""`** = remove. Removing something that is already absent is a no-op.
- **`expect`** is an optional guard on comments: the instruction on that tagged line must contain the string (case-insensitive), otherwise the run fails. Use it whenever the address came from memory or an earlier pass.
- **`expectOld`** replaces or removes a stored comment whose address has **no tag** in the file (an orphan: the address no longer starts an instruction). The address is the key of the stored comment in `notes/comments/bankNN.json` and `expectOld` must be a substring (case-insensitive) of that stored text, otherwise the run fails. Find the key by searching `notes/comments/` for the old text (read-only). To edit a comment on a live line, use `expect`: `extract:lt` prints `; {address} <comment>` on a commented line as well, so the line is located by its tag and `expectOld` on a tagged line is an error. An address that has neither a tag nor a stored comment fails with "address tag not found".
- Keys starting with `_` or `$` at the top level are ignored (use `"_note"` for annotations in the spec).
- Re-applying the same spec is safe: identical content reports `unchanged`.

**Which labels work for `partNotes`.** Any label form the extractor emits: `Name {`, `Name [`, data parts (`Name #hex`, ``Name `text``, `Name ~text`, `Name |text`), and indented sub-labels (`  Name:`). Sub-label notes render above the sub-label with no separator. A label that appears more than once in a file is rejected as ambiguous.

**Keep the specs.** Save each spec under the project (the IOG audit uses `plans/extracted-audit/edits/<iteration>.json`). They are a reviewable, replayable record of every annotation change, which hand edits and throwaway scripts never were.

**Write new files; never append to or splice into a large file.** The merge tool changes `notes/` safely, but audit documentation (results, rename proposals, open questions) is a different matter: growing one long ledger with `StrReplace`, shell `cat >>` or `sed` is slow and error-prone and tempts an agent into one-off helper scripts. The audit therefore writes **one new file per iteration** with a single whole-file write:

```
plans/extracted-audit/
  edits/I021.json              merge spec for iteration I021 (new file; corrections get a new spec, e.g. sanity-<topic>.json)
  results/I021_results.md      verdicts, dispositions, gate result, suggested commit message (always written)
  renames/I021_renames.md      rename proposals R-I021-1.. (only if any)
  questions/I021_questions.md  unverified claims OQ-I021-1.. (only if any)
```

- IDs are scoped to the iteration (`OQ-I021-2`, `R-I021-1`) so no file needs to be read to pick the next number. Reference an older item by ID from a newer file; never edit the older file to close or amend it.
- Progress is derived, not recorded: an iteration is done when its `results/` file exists, so no checklist tick or progress log is edited.
- Ledgers from before this convention live in `*/I001-I020_*.md` and stay frozen; their numbering (OQ-1..OQ-69, rename rows 1..96) is cited from asm notes and remains valid.
- A final consolidation pass reads all files in a folder and writes a new consolidated file.

**When the tool is *not* the right choice:**

- Renames (`db-us/names/bankNN.json`, `blocks.json`), `overrides.json`, `transforms.json` and code changes are outside its scope.
- To change a constant value use a patch (`Label#offset`), not a comment or note.
- Do not hand-edit the `.asm` expecting it to reach `notes/`: nothing reads the `.asm` back (the `ingest` and `annotate` commands were removed). Use `merge`.
- Do not write a helper script for notes, comments or names. If `merge` or `names` lacks a feature, extend the tool in `src/` and document it here.

**Rules of thumb:**

- Work from a fresh `extract:lt`: comment addresses and labels come from that output. If you extracted with different notes since, re-extract before writing the spec.
- `npm run extract` and `extract:lt` overwrite `extracted/*` (and sweep files they did not write). `merge` writes to `notes/`, so nothing is lost. Any hand edit to `extracted/*.asm` is lost at the next extraction.
- Record the rebuild CRC baseline in the extraction mode you gate with, and say which mode it is. In `gaia-iog-baserom` the tagged (`extract:lt`) and plain (`extract`) builds are identical: both give checksum 222965960, crc -34152415, totalSize 3062205 and the same SHA-1 (measured after the tolerant rules in `db-us/transforms.json` landed), so a difference between the two modes is a regression, not an artefact of the mode.

### Extraction hygiene: stale sweep and completeness marker

Implemented in gaia-core (`src/project/extract-state.ts`: `extractWithSweep`, `assertExtractComplete`, `readExtractState`); baseroms that were not moved over yet still have their own copy in `src/extract-state.ts`. Called from `extract()` / `extractJP()` and `rebuild()` / `rebuildJp()` in `src/index.ts`).

`npm run extract`, `extract:lt` and `extract-jp` no longer delete the output folder first. The old `rm -rf extracted/* && ...` failed with "Device or resource busy" whenever a process held a directory open, deleted part of the tree and skipped the extraction. Instead:

1. `extracted/.extract-state.json` is written with `{ "status": "running", "mode": "tagged" | "plain", "startedAt": ... }` before the first file.
2. The extractor writes every file it owns (it overwrites unconditionally: `saveFileAsText` / `saveFileAsBinary` in `DbRootUtils.extractAllContent`).
3. Every file whose modification time is before the start of the run was not written by it (a block that no longer exists, a renamed file) and is removed with retries. Empty directories stay. The run prints `stale files removed: N` and the first 20 paths when it removed any (with `GAIA_VERBOSE=1` also `stale files removed: 0`). A run that wrote no file refuses to sweep.
4. The marker becomes `{ "status": "complete", "mode": ..., "startedAt": ..., "files": N, "finishedAt": ... }`.

`npm run rebuild` (and `rebuild-jp`) reads the marker first. `running` stops the build with `extracted/ is incomplete (.extract-state.json says 'running'); run npm run extract:lt` (an interrupted or still running extraction leaves `running`); a missing marker (a tree from before the marker existed) only prints a warning. `artifacts/crc.json` carries `mode`, detected from the extracted text (`tagged` when `; {n}` tags are present).

The marker starts with a dot: `listDirectory` (`gaia-core/src/utils/file.ts`) gives such a name no extension and `applyFolder` (`gaia-core/src/database/root.ts`) skips entries without one, so the marker never reaches the ROM build. `merge`, `names` and `flags inventory` read only `.asm` files. The marker holds timestamps: keep it out of commits (it is an untracked file in the baserom unless `.gitignore` lists it).

`rebuild-jp` now calls `rebuildJp` (it called the US `rebuild` before). The JP paths could not be run without the JP inputs.

### Bank detection

`merge` uses a 6-strategy fallback to determine which `bankNN.json` file an annotation belongs to. The first strategy that yields a bank wins:

1. `?BANK` directive in the file. **Optional**: the extractor writes it only for non-movable blocks; the ~740 `movable` blocks and every `files.json` entry (sprite maps etc.) have none, so most files rely on strategies 2-6.
2. **The block's start address in `db-us/blocks.json` / `db-us/files.json`** (bank = floor(start / 65536)). The lookup key is the file name without `.asm`, and without `.sprite` for sprite maps (`spm_x.sprite.asm` is block `spm_x` in `files.json`). A block with `parts` uses the lowest part start. This is the strategy that makes sprite files, route tables and pointer-only files (`scene_actors`) annotatable: look the block up in `blocks.json` (group -> block) or `files.json` (group -> scene -> name) and take `start / 65536`.
3. `code_XXXXXX` / `loc_XXXXXX` labels (hex address encodes the bank)
4. `; {address}` tags from extract:lt (bank = floor(address / 65536))
5. File name lookup in `db-us/names/bankNN.json`
6. First top-level label lookup in `db-us/names/bankNN.json`

Bank = floor(address / 65536) throughout, so a block at 819200 (`$0C8000`) is bank `0C` (`bank0C.json`); the ROM bank seen by the CPU is the extraction bank + `$80`. A block or part note that already exists keeps the file that holds it (a note is never duplicated into a second bank), so an old note filed under a different bank does not move by itself; to move one, null it in one spec (`"blockNote": null`, part notes `null`), merge, then merge the real text.

If `merge` still reports "cannot determine the ROM bank of this file", the file name is not a key in `blocks.json` / `files.json` (for example a renamed or removed block): fix the name, do not add a `?BANK` line to the extracted file (it is overwritten on the next extract).

For inline comments, the bank is always determined directly from the decimal address (bank = floor(address / 65536)), regardless of the file's bank.

### Implemented: Names Merge (`npm run names`)

`names` is the **only way to add or rename a name**. It takes a JSON list of `{ address, old, new }` entries, writes `db-us/names/bankNN.json`, and carries each rename into every file that mentions the old label. It exists so that no agent ever writes a one-off script to edit name files, move part-note keys or search-and-replace labels.

```bash
cd <baserom-repo>
npm run extract:lt                                # old labels are validated against extracted/
# 1. create the spec, e.g. plans/extracted-audit/renames/apply-I065_names.json (Write tool, whole file)
npm run names -- <spec.json> --dry-run            # 2. validate; lists every file that would change
npm run names -- <spec.json>                      #    write names, notes, db files, docs
npm run extract:lt && npm run rebuild             # 3. verify: output uses the new names, CRC gate unchanged
npm run names -- --check                          # optional: names files sorted, correct bank, imported, no duplicates
```

**Spec format** (JSON array; the ROM location, old name and new name are the three required fields):

```json
[
  { "address": 49863,  "old": "loc_00C2C7",  "new": "BossRewardFindScene", "row": "R-I051-3" },
  { "address": 49875,  "old": "loc_00C2D3",  "new": "BossRewardCheckClaimed" },
  { "address": 244008, "old": null,          "new": "SomeNewLabel", "note": "brand new label" }
]
```

| Field | Meaning |
|-------|---------|
| `address` | A plain integer: the **`; {n}` line-tracking number of the part's first instruction** in the `extract:lt` output. That is also the key in the names files. A part starts where its first instruction does, so read the number off the first instruction line of the label you are naming or renaming. Bank = floor(address / 65536) picks `bankNN.json`. Data parts have no instructions and therefore no tag; for those, take the integer from the part's own address (an auto label such as `sprite_set_0E8000` carries it as a 6-digit hex suffix: 0x0E8000 = 950272). Write the integer, not hex; the tool warns when an auto label's suffix does not equal the address. |
| `old` | The label the extracted `.asm` prints at that address **now**: the current names value, or the auto-generated label (`loc_00C2C7`, `code_03B922`, `sprite_set_0E8000`). `null` = brand-new name. The source is always the `.asm` files in `extracted/`; never look names up in `blocks.json` or `files.json` (they miss every auto-generated part). |
| `new` | The new label. Must be a valid identifier and unused anywhere. |
| `row`, `note` | Free text for the audit trail (rename row ID, reason). Ignored by the tool. Any other key is rejected. |

**What each entry does:**

| Situation | Result |
|-----------|--------|
| names has an entry at `address` | **rename**: `old` must equal it; the value is replaced |
| no entry; `old` is an auto label defined in `extracted/` (or `null`) | **add**: entry created |
| names already holds `new` at `address` | **unchanged**: re-applying a spec is safe |

A block or part that has the **same name** in `blocks.json` / `files.json` needs no extra entry: the raw whole-word replacement below renames it there too. `blocks.json` / `files.json` are never consulted to classify an entry.

**Validation (checked before any write; one error aborts everything):** identifiers are valid; no address, `old` or `new` repeats within the spec; `new` is not already used in names or as a label or `?INCLUDE` name in `extracted/` (unless that name is freed by another entry in the same spec); `old` matches what the address really holds; `extracted/` exists. A warning is printed when an auto label's hex suffix does not equal the address.

**What gets rewritten** (whole-word replacement; a label is never matched inside a longer identifier):

| Area | How |
|------|-----|
| `db-us/names/bankNN.json` | entry replaced or added; file sorted, 4-space indent. A missing bank file is created and imported in `src/names.ts`. |
| `notes/{blockNotes,partNotes,comments}` | JSON is parsed: the part-note key (or block-note key) is renamed **within its bank**, and note text mentioning the label is rewritten. A rename that would collide with an existing note key is an error. |
| `db-us/*.json` (blocks, files, transforms, overrides ...), `baserom/`, `docs/` | raw whole-word replacement |
| `../gaia-core/docs`, `../IOGRXLT/IOGRetranslation/{modules,docs}` | raw whole-word replacement; skipped with `--local-only` |
| **Not touched** | `extracted/` (regenerate it), `plans/`, `temp/`, `artifacts/`, `db-jp/`, `rebuilt/`, `archived/`, and the gaia-knowledge corpus copies (refresh them with `npm run ingest:all` there) |

**Flags:** `--dry-run` (report only), `--local-only` (skip the two external roots), `--check` (no spec; validates the names files themselves).

**Rules of thumb:**

- Run `extract:lt` first and again afterwards. The extracted `.asm` is the source of both `old` and `address`; it is also read to prove that `old` really is what the extractor prints.
- Keep each spec under `plans/extracted-audit/renames/apply-<range>_names.json` as the replayable record, and write a new file per iteration.
- A rename changes labels only, never ROM bytes: `npm run rebuild` must still match the CRC gate in `artifacts/crc.json`.
- Renaming moves the part-note key; do not also null and re-merge the note. Notes about the new name that are *new* go through `npm run merge` afterwards.
- Sub-labels (`Parent:` colon labels) have their own names entry and need their own spec entry.
- **Part label shadowing a names entry:** when a `blocks.json` part sits on the same address as a `names/bankNN.json` entry with a different name, the extraction prints the part name while references may use the names entry. Put the label the `.asm` prints in `old`: the tool then rewrites the names entry and both old names (the part key in `blocks.json` is replaced by the same whole-word rewrite).
- **Block patches are matched by file name:** a block patch file (for example `baserom/equipped-icon/<block>.asm`) must be renamed by hand to the new block name after a block rename; the tool rewrites its content but cannot move the file.
- **Derived `_value` labels:** the `Extract(n)` post-process of `scene_actors` cuts the title out of each record and names it `<record label>_value` (and the copied pointer table `<table>_extract_table`). These labels have no address of their own, so they cannot be named; they follow their record. Renaming a record label `R` to `S` therefore also rewrites every reference to `R_value` into `S_value` (notes keys, db files, patches, docs and modules), and the extractor emits the new name.
- **Limitation:** it cannot delete a names entry or turn a name back into an auto label. That is a deliberate manual change; ask the user.

**Availability:** in `@gaialabs/analysis` (`src/notes/names.ts`). It needs names split into bank files (`names/bankNN.json`).

### Implemented: Audit Report (`npm run audit`)

`audit` is a **read-only** report over the extracted tree. It answers "where is the documentation thin", "which files depend on which" and "is the block structure consistent". It never changes notes, names, blocks or the extracted tree; `--json=<path>` is the only thing it can write. Run `npm run extract:lt` (or `extract`) first: the report is only as fresh as `extracted/`, and it refuses an incomplete extraction (see "Extraction hygiene").

```bash
npm run audit                          # summary: coverage per group, top fan-in, group x group matrix, findings
npm run audit -- --blocks              # one row per block (add --group=<name> to filter)
npm run audit -- --block=<name>        # one block in detail: every label with note / auto-name state, includes, reference counts
npm run audit -- --matrix              # file -> file reference pairs, sorted by count
npm run audit -- --top=N               # rows in the fan-in and matrix tables (default 25)
npm run audit -- --json=<path>         # also write the whole report as JSON
```

| Column | Meaning |
|--------|---------|
| `blocks`, `lines`, `instr` | blocks (extracted files), source lines and instructions |
| `top`, `sub` | top-level labels (`name {`, `name:`, `[name]`, `\|name`) and sub-labels (`Parent:` colon labels inside a block) |
| `auto` | labels still carrying a generated name (`code_0064F8`, `binary_006516`, ...: lower-case type, `_`, six hex digits); shown as a percentage in the group table |
| `bnote` | the block has a block note (`✓` in the per-block table) |
| `pnote` | top-level labels that have a part note, as a percentage |
| `comm` | inline comments, as a percentage of instructions |
| `out`, `in` | cross-file references written by this block / aimed at labels of this block (counted per reference site, `block.label` qualified) |

The reference matrix has three levels: **group -> group** (rows reference columns; the diagonal is between two files of one group), **file -> file** pairs (`--matrix`), and the **top fan-in** labels and files, i.e. the targets that most other code leans on. A reference is classified by form (`short` `&`, `long` `@`, `bank` `^`, `rel` branch), which is how the findings below are found.

**Findings** (printed at the end; every one is a consistency problem to read, none is fatal): blocks of `blocks.json` without an extracted file; extracted files without a block; labels defined twice; `block.label` qualifiers whose block does not define the label; dangling `?INCLUDE`; cross-file references without a matching `?INCLUDE` (closure gaps); lines in column 0 that are not labels or directives; and **2-byte references that target a movable block** (the packer chooses that block's bank, so a `&`/`$&` reference from another bank is a bank-base hazard).

**Availability:** in `@gaialabs/analysis` (`src/audit/audit.ts`, parser in `src/lib/asm-index.ts`). The group, scene and movable data come from `blocks.json` of the region.

### Implemented: Blocks Merge (`npm run blocks`)

`blocks` is the **only way to regroup `us/blocks.json` in bulk**: merge blocks, move a part between blocks, rename a block, set `scene` / `group` / `order` / `movable`. It exists so that nobody writes a one-off script that edits `blocks.json`, moves block-note keys or search-and-replaces block names. Labels, part notes, comments and names are keyed by label or address, which a regroup keeps, so they are never touched.

```bash
cd <baserom-repo>
npm run extract:lt                                # a fresh tree (audit reads it)
npm run audit -- --block=<name>                   # who references the blocks you are about to join or move
# 1. create the spec, e.g. plans/extracted-audit/edits/I010_blocks.json (Write tool, whole file)
npm run blocks -- <spec.json> --dry-run           # 2. everything below is checked; nothing is written
npm run blocks -- <spec.json>                     #    write blocks.json, transforms.json, block notes, text
npm run extract:lt && npm run rebuild             # 3. the extracted tree now follows the new layout
npm run merge -- --check && npm run names -- --check
```

**Spec format:** a JSON array of operations, applied in order (each sees the result of the one before). `row` and `note` are free text for the audit trail; any other unknown key is an error. The first operation that fails stops the run.

```json
[
  { "op": "merge", "blocks": ["lib_010000", "lib_010069"], "into": "lib_010000", "row": "G-12" },
  { "op": "move-part", "parts": ["code_010069"], "to": "lib_010069", "create": { "group": "library", "order": -1 } },
  { "op": "rename", "block": "engine_0064F8", "to": "engine_inventory_lookup" },
  { "op": "set", "blocks": ["w6_actor_01EC4B", "w6_actor_01EC4B_part2"], "scene": "story" }
]
```

| Operation | Fields | Effect |
|-----------|--------|--------|
| `merge` | `blocks` (>= 2), `into` (one of them, or a new name); optional `group`, `scene`, `order`, `movable`, `createGroup`, `notes: "join"` | all parts of the listed blocks become the block `into` (parts sorted by `order`, else start). The blocks must agree on `movable` / `order` / `scene` and on the group, or the op sets them. At most one block may have a block note unless `notes` is `"join"` (notes are joined in the listed order). `transforms.json` lists are concatenated (a warning says they now apply to the whole block). Mentions of the absorbed names are rewritten to `into`. **Not re-appliable.** |
| `move-part` | `part` or `parts` (part names), `to`; optional `from` (checked), `create` | moves parts into another block. `to` may be new: `create` needs `group` and may give `scene`, `order`, `movable`. A block cannot be emptied (merge it instead). Re-appliable (a part already in `to` is unchanged). |
| `split-part` | `part`, `at`, `name`; optional `to`, `create` | cuts one part in two at the file offset `at` (the decimal `; {n}` tag of the first instruction of the second half, strictly inside the part). The first half keeps the name and the start; the second half is called `name` and copies the type. `name` must be the label the extraction prints at `at` (another name loses that label and the text check fails). `to` moves the second half into another block with the rules of `move-part` (`create` as there). Write several cuts as several operations. **The verifier cannot see fall-through:** the instruction before `at` must end a routine (`RTS`, `RTL`, `RTI`, `JMP`, `BRA`, `BRL`); read it in the `extract:lt` output before cutting. A cut that changes the accumulator or index width the extraction infers at the cut shows up as a text difference (see I022: fix it with an `M` / `X` entry in `overrides.json`). Re-appliable (a part `name` that already starts at `at` is unchanged). |
| `rename` | `block`, `to` | renames the `blocks.json` key, the `transforms.json` key, the block-note key (re-sorted within its bank file) and every whole-word mention in `notes/` text, `docs/`, `baserom/` and `us/*.json`. Re-appliable. |
| `set` | `block` or `blocks`; any of `scene`, `group`, `order`, `movable`; `createGroup` | sets properties; `null` removes `scene` / `order`; `movable: false` removes the property; `group` moves the block to another top-level key (a new group needs `createGroup: true`). Re-appliable. |

**Validation (before any write; one error aborts everything):**

| Check | What it proves |
|-------|----------------|
| Structure | identifiers valid; block and part names unique and not colliding with each other or with `files.json`; no part crosses a bank; no two parts overlap; a non-movable block lies in one bank; every block fits one bank |
| Text | in a scratch folder (system temp, always removed) the project is extracted and rebuilt twice, with the current blocks and with the new ones. **Every label has the same text** (the `block.` qualifier, part-note lines and comment padding are ignored, the `; {address}` tags are not); no label lost or created |
| Rebuild | the new layout assembles: **0 undefined references**, no duplicate label, no short branch that no longer reaches, no bank overflow. ROM size and SHA-1 of both builds are printed |
| Includes | every `?INCLUDE` names an existing block or asset; every cross-file reference has its `?INCLUDE` (a gap the old tree already had is a warning); `block.label` qualifiers name the block that holds the label |
| Banks | every 2-byte reference that was guaranteed to stay in one bank (same file, or both blocks pinned to one bank) still is, and the target of a cross-file 2-byte reference keeps its bank pin. This catches a part moved into a block of another bank and `movable: true` on a block that short references reach |
| Names | a new block name must not already be a label of the code |

The packer places files per bank, largest first, so **a regroup normally changes the ROM bytes** (a warning says so; SHA-1 and size are in the report). The text and bank checks are what make that safe; verify any actor-heavy area at runtime, with Mesen2 where it matters. `rename`, and `scene` / `order` changes, must **not** change the bytes. Never compare the result with the original ROM; the baseline is the build before the spec.

**Limits:** it rewrites names in text with whole-word replacement and leaves a name alone (with a warning) when the old block name is also a label of the code (rename the label with `npm run names` first); a file under `baserom/` named after a renamed block must be renamed by hand; it cuts a part only with `split-part` (a cut needs a label at the offset) and cannot touch `files.json`.

**Files touched:** `us/blocks.json` (rewritten in the project format: 4-space indent, one line per part, block properties before `parts`; the tool warns if the current file is not already in that format), `us/transforms.json` (only when a rule list moves), `notes/blockNotes/bankNN.json` (key moves with the block, into the bank of its lowest part start), and the text files listed above.

**Availability:** in `@gaialabs/analysis` (`src/blocks/blocks-edit.ts`, `blocks-verify.ts`), which also has `join-parts`, `type`, `to-file` and `file-tail`; see its `AGENTS.md`. The verification calls `DbRootUtils.extractAllContent` / `rebuildAllContent` from `@gaialabs/core` in-process.

### Future Improvement: Part Note Templates

Common routine patterns appear repeatedly across blocks. Template-based generation would accelerate documentation for agents:

- **COP handler template:** `COP #XX with [operand description]. [Purpose sentence]. [Implementation detail].`
- **JSL wrapper template:** `JSL helper that [verb] a [noun] at base $XXXX. Masks to byte, adds $XXXX, and calls [CoreRoutine].`
- **Data table template:** `[Count]-entry [format] lookup table mapping [input] to [output]. Used by [callers].`

Agents could detect the pattern from the code structure (e.g., a routine that only does `AND, CLC, ADC, JSR, RTL` is clearly a JSL offset wrapper) and apply the appropriate template with filled-in specifics.

---

### Suggested improvements that would make this process more manageable

The following would significantly reduce the time and context required for documentation work:

**1. ~~Inline comment ingestion~~ ✅ IMPLEMENTED (superseded by `merge`)** — `npm run merge` lets agents write all annotations (block notes, part notes, and inline comments) from a JSON spec straight into `notes/`. See [Notes Merge](#implemented-notes-merge-npm-run-merge).

**2. Coverage audit report** — A single command (`npm run audit:coverage`) that reports which blocks have block notes, which routines have part notes, which routines have inline comments, and which `db-us/names/` labels are still generic. This would let agents instantly identify what needs attention without manually scanning multiple JSON files.

**3. Name audit report** — A tool that scans `db-us/names/` for generic labels (`code_XXXXXX`, `sub_XXXXXX`, `loc_XXXXXX` at part boundaries) and reports them as candidates for renaming.

**4. Part note scaffolding** — A tool that generates template part notes for all named routines that lack them, using pattern detection (COP handler → COP handler template, 5-instruction JSL wrapper → wrapper template, data table → table template). Agents could then review and refine rather than writing from scratch.

**5. Validation on extract** — Run basic validation during `npm run extract` that warns about orphaned part notes (keys not matching any names value), missing part notes for named routines, and comment addresses that don't match any instruction. Currently agents discover these issues only through manual verification.

**6. Reduced context requirements** — The current workflow requires holding the entire `.asm` file, three JSON files, and the names files in context simultaneously. A focused audit view that shows one routine at a time with its part note, comments, and names entry would let agents work routine-by-routine instead of file-by-file.
