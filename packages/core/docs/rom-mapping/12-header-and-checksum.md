# 12 Header and checksum

Core writes the cartridge header itself, from `config.json`. Never map it as a part. It lies at `0x7FC0` (LoROM) or `0xFFC0` (HiROM), with the extended header 16 bytes before it.

## config.json

| Field | Meaning |
|---|---|
| `memoryMode` | `"Lo"`, `"Hi"` or `"ExHi"` (partly supported) |
| `cpuMode` | `"Slow"` or `"Fast"`. With `memoryMode` it gives the map mode byte, and it decides the default bank mirror |
| `chipset`, `ramSize`, `countryCode`, `developerId`, `gameVersion` | Header bytes, decimal |
| `gameTitle` | Padded with spaces to 21 characters |
| `makerCode`, `gameCode` | Extended header. **Written only when `developerId` is 51** (`$33`). Otherwise those 16 bytes belong to the bank and are mapped like the rest of it, see [01](01-project-setup.md#3-create-the-folder) |
| `nativeCop`, `nativeBrk`, `nativeAbort`, `nativeNmi`, `nativeIrq` | Native mode vectors |
| `emulationCop`, `emulationAbort`, `emulationNmi`, `emulationReset`, `emulationBrk` | Emulation mode vectors |
| `vectorFFE0`, `vectorFFE2`, `vectorFFEC`, `vectorFFF0`, `vectorFFF2`, `vectorFFF6` | Reserved words, default 0 |
| `defaultBank` | Data bank where nothing else is known, default `$81` |
| `bankMirror` | `"00"`, `"40"`, `"80"` or `"C0"`, see [08](08-references-and-banks.md#bank-mirrors) |
| `pinnedLayout` | Keep places, see [10](10-files-graphics-audio.md#layout-on-rebuild) |
| `directPage` | D of the game's code, turns on direct page names, see [06](06-code.md#direct-page-names) |
| `compression`, `uncompress`, `keepPacked` | See [11](11-compression.md) |
| `entryPoints` | Extra start points for code |

The ROM size byte, the complement and the checksum are calculated. Do not set them.

## Vectors

| Value | Written |
|---|---|
| Name of an existing label | Its address |
| Integer | That word. `63232` is `$F700` |
| **Name of a label that does not exist** | **0, without a message** |
| Nothing | 0 |

A typo or a renamed label therefore gives a ROM that rebuilds, has a stable SHA-1, and does not boot. After every change near a vector, read the vectors of the **rebuilt** ROM:

```powershell
node -e "const r=fs.readFileSync(process.argv[1]),b=(r.readUInt16LE(0x7fdc)^r.readUInt16LE(0x7fde))===0xffff?0x7f00:0xff00;for(let i=0xe0;i<256;i+=2)console.log('FF'+i.toString(16),r.readUInt16LE(b+i).toString(16))" local/mygame/rebuilt/us/mygame-us.sfc
```

Use a label where the game has a handler, and an integer for unused vectors with a filler value. Brain Lord points most of them at an `RTI` at `$F700`.

Which vectors the game has a handler for, M4 Code reached ([04](04-workflow-and-gates.md#order-of-work)) measures from the traces: `npm run metrics <game> <region>` lists under M4 `vectors still numbers: ...` each vector that is a number and that the CPU takes in this game:

- `emulationReset` always: the CPU takes it at every power-on.
- Each other vector whose target a trace records as entered: the log's entry point flag, which Mesen2 sets where an interrupt or a call entered code. `npm run trace` keeps it as `entered` since 2026-12-28; make an older trace again from its log.
- Never `nativeAbort` or `emulationAbort`: nothing on the SNES raises ABORT.
- Only from a trace without `entered`: a native vector whose target ran and is no `RTI`. An emulation vector never: a game leaves emulation mode in its first instructions, so a value that ran is the middle of other code (Terranigma EU's `emulationCop` `$A000`), and an `RTI` that ran is the end of another handler.

So a filler vector stays an integer, also when it points at the last `RTI` of the NMI handler (Harvest Moon US, `$80:8698`), and a label there would claim a handler the game does not have.

**A used vector that points inside a routine** (its handler shares the routine's code or its `RTI`) needs a label there, and `blocks split-part` refuses that cut because the text of the routine changes. Give the label with a `types.json` entry at that offset instead, typed `Code` like the routine, through a `blocks` spec (`{ "op": "types", "set": { "1688": "Code" } }`, `--dry-run` first); the extract then has `code_<offset>` inside the routine. Name it with a `names` spec, and put the name into `config.json`. Harvest Moon US did this for `InterruptReturn`.

## ROM size

The rebuild takes the pages it needs and rounds up to a size that emulators agree on: a power of two, or a power of two plus a smaller one of at least 1 Mbit (128 KB). 12 Mbit (8 + 4) is valid and stays 12 Mbit. The rest is filled with zeros. The size byte is the next power of two, so 12 Mbit gives the byte for 16 Mbit.

If the rebuilt ROM is smaller than the original, data at the end is not mapped.

## Checksum

It is the 16-bit sum of the image that the console sees. If the size is not a power of two, the part above the largest power of two counts as often as is needed to fill up to the same length. For 12 Mbit: the first 8 Mbit once, the last 4 Mbit twice.

Older cores summed the file once, which was wrong for Brain Lord (1.5 MB). The fix changed exactly the 4 checksum bytes of its rebuild. If a SHA-1 recorded with an old core differs from the new one, check these bytes first.

The checksum says nothing about the content. Emulators start a ROM with a wrong one, and a ROM full of zeros can have a right one.
