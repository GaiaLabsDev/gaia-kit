/** `audit --sanity`: file types without their built-in type, and asset data kept as parts of blocks.json (User's rule: blocks are code and text). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadAsmTree } from '../src/lib/asm-index.ts';
import { mapSanity } from '../src/audit/sanity.ts';
import { assetChecks, assetPartHits, fileTypeHits, newAssetPartWarnings, partsOfBlocks, typeOfName, typeOfView, words } from '../src/audit/assets.ts';
import type { SanityPart } from '../src/audit/sanity.ts';

const part = (name: string, start: number, end: number, type: string): SanityPart => ({ name, block: 'chunk', start, end, type });

test('names split into words', () => {
    assert.deepEqual(words('PaletteAnimStep'), ['palette', 'anim', 'step']);
    assert.deepEqual(words('SpcDriverBlock'), ['spc', 'driver', 'block']);
    assert.deepEqual(words('sprite-set'), ['sprite', 'set']);
    assert.deepEqual(words('palettes_026BE8'), ['palettes', '026', 'be8']);
    assert.deepEqual(words('BGMData'), ['bgm', 'data']);
});

test('a view codec says the type; a game codec does not', () => {
    assert.equal(typeOfView({ codec: 'snes-planar', bpp: 4 }), 'Bitmap');
    assert.equal(typeOfView({ codec: 'bgr555' }), 'Palette');
    assert.equal(typeOfView({ codec: 'mode7-map' }), 'Tilemap');
    assert.equal(typeOfView({ codec: 'snes-tilemap', width: 32 }), 'Tilemap');
    assert.equal(typeOfView({ codec: 'snes-tilemap', block: [2, 2] }), 'Tileset');
    assert.equal(typeOfView({ codec: 'room-map' }), 'Tilemap');
    assert.equal(typeOfView({ codec: 'my-own' }), undefined);
    assert.equal(typeOfView(undefined), undefined);
});

test('names of file types', () => {
    const want: Record<string, string | undefined> = {
        SoundDriver: 'SoundProgram', SpcUpload: 'SoundProgram', SpcProgram: 'SoundProgram', Sample: 'Sound', AudioSamples: 'Sound', SoundEffect: 'Sound',
        Song: 'Music', AudioSequence: 'Music', RoomMap: 'Tilemap', WorldMap: 'Tilemap', MapStream: 'Tilemap', MapLayer: 'Tilemap', Metatiles: 'Tileset',
        Filler: 'Filler', SpriteTile: 'Bitmap', Graphics: 'Bitmap',
        Unknown: undefined, Packed: undefined, PackedResource: undefined, PackedActor: undefined,
        DemoInput: 'Input', JoypadInput: 'Input', DemoPad: 'Input', Replay: 'Input', DemoScene: undefined, Padding: 'Filler',
    };
    for (const [name, type] of Object.entries(want)) assert.equal(typeOfName(name, false), type, name);
    assert.equal(typeOfName('demo_input_buffer', true), undefined, 'a part of a block named input is no file of input');
});

test('file-types: Binary or a type that is not built in, with the type to use', () => {
    const hits = fileTypeHits({
        Bitmap: { type: 'Bitmap', view: { codec: 'snes-planar' } },
        Unknown: { type: 'Unknown' },
        Filler: { type: 'Unknown' },
        Raw: { type: 'Binary' },
        DemoInput: { type: 'Binary' },
        Mode7Map: { type: 'Binary', view: { codec: 'mode7-map', width: 64 } },
        SoundDriver: { type: 'Binary' },
        SpriteTile: { type: 'Tileset', view: { codec: 'snes-planar', bpp: 4 } },
        Assembly: { type: 'Assembly' },
        Odd: { type: 'Gfx' },
    });
    assert.deepEqual(hits.map(h => `${h.label}: ${h.text}`), [
        'Unknown: type Unknown: use Binary (not a built-in type)',
        'Filler: type Unknown: use Filler (its name says Filler)',
        'DemoInput: type Binary: use Input (its name says Input)',
        'Mode7Map: type Binary: use Tilemap (its view (mode7-map) reads Tilemap data)',
        'SoundDriver: type Binary: use SoundProgram (its name says SoundProgram)',
        'SpriteTile: type Tileset, but its view (snes-planar) reads Bitmap data: use Bitmap',
        'Odd: type Gfx: use Binary (not a built-in type)',
    ]);
});

test('asset-parts: names of asset data in plain parts; parts typed with a struct stay asm (iog-F7); tables that only point at it stay', () => {
    const structs = { PaletteAnimStep: {}, 'sprite-set': {}, 'palette-bundle': {}, song_entry: {}, AnimStep: {}, 'map-colour': {}, SpriteTileRef: {}, palette_list: {} };
    const parts = [
        part('PaletteAnimLists', 0x100, 0x3900, '&PaletteAnimStep'),       // a struct: stays asm
        part('spriteset_will', 0x4000, 0x8000, '&sprite-set'),            // a struct: stays asm (User, iog-F7)
        part('palette_bundles', 0x8000, 0x8800, 'palette-bundle'),        // a struct: stays asm
        part('MenuBgPalette', 0x9000, 0x9100, 'Word'),
        part('SpcDriverBlock', 0xA000, 0xA700, 'Binary(10)'),
        part('spc_sound_engine', 0xB000, 0xBB00, 'Binary'),
        part('PlayerAnims', 0xC000, 0xD000, '&AnimStep'),                 // not asset data
        part('song_table', 0xC000, 0xC0EC, 'song_entry'),                 // entries of an index
        part('map_record_colour', 0xD000, 0xD003, 'map-colour'),          // too small
        part('MusicPointerTable', 0xD100, 0xD200, 'Word'),                // an index
        part('debug_music_tracks', 0xD200, 0xD260, 'Word'),               // track numbers
        part('sprite_tile_directory', 0xD300, 0xE000, 'SpriteTileRef'),   // a struct of references
        part('start_palettes', 0xE000, 0xE100, 'palette_list'),           // a list
        part('sprite_frame_pointers', 0xE100, 0xE200, '&sprite-set'),     // pointers by its own name
        part('MagicPalettePointers', 0xE200, 0xE300, 'Address'),          // not a value type
        part('Title', 0xE300, 0xE400, 'DialogString'),                    // text
        part('PaletteFade', 0xE400, 0xE500, 'Code'),                      // code
    ];
    assert.deepEqual(assetPartHits(parts, structs).map(h => `${h.label}: ${h.text}`), [
        'MenuBgPalette: 256 bytes, Palette data by its name, Word',
        'SpcDriverBlock: 1792 bytes, SoundProgram data by its name, Binary(10)',
        'spc_sound_engine: 2816 bytes, SoundProgram data by its name, Binary',
    ]);
});

test('mapSanity reports both checks, also without file types', () => {
    const dir = mkdtempSync(join(tmpdir(), 'gaia-sanity-assets-'));
    try {
        mkdirSync(join(dir, 'g'));
        writeFileSync(join(dir, 'g', 'chunk.asm'), '?BANK 00\n\n-----\n\nMain {\n    RTS ; {0}\n}\n');
        const parts = [part('Main', 0, 1, 'Code'), part('MenuBgPalette', 0x100, 0x200, 'Word')];
        const input = { tree: loadAsmTree(dir), parts, types: {}, structs: {}, ownStructs: [], offsets: new Map(parts.map(p => [p.name, p.start])), explained: () => false };
        const ids = (r: ReturnType<typeof mapSanity>) => Object.fromEntries(['file-types', 'asset-parts'].map(id => [id, r.counts[id]]));
        assert.deepEqual(ids(mapSanity(input)), { 'file-types': 0, 'asset-parts': 1 });
        assert.deepEqual(ids(mapSanity({ ...input, fileTypes: { Filler: { type: 'Unknown' } } })), { 'file-types': 1, 'asset-parts': 1 });
        assert.equal(mapSanity(input).checks.find(c => c.id === 'asset-parts')!.level, 'read');
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('asset-parts: a table of palette numbers is listed by its name, stays in the block, and leaves the list by a name for what it holds (brainlord-F2)', () => {
    const hits = assetPartHits([part('icon_palettes_08A000', 0x100, 0x180, 'Byte')], {});
    assert.deepEqual(hits.map(h => `${h.label}: ${h.text}`), ['icon_palettes_08A000: 128 bytes, Palette data by its name, Byte']);
    assert.deepEqual(assetPartHits([part('icon_palette_numbers_08A000', 0x100, 0x180, 'Byte')], {}), []);
    const check = assetChecks([], {}, undefined).find(c => c.id === 'asset-parts')!;
    assert.match(check.fix, /`to-file`/);
    assert.match(check.fix, /stays in the block, typed with its struct, so that patches can override it/);
    assert.match(check.fix, /A part note does not take a part off this list/);
    assert.doesNotMatch(check.fix, /leave it/i);
});

test('a dry run warns of a part that a new name, type or struct puts on the asset-parts list (rs1-F5)', () => {
    const blocks = { data: { fade: { parts: { fade_steps: { start: 100, end: 140, type: 'Byte' }, icon_palettes: { start: 140, end: 180, type: 'Byte' } } }, solo: { start: 200, end: 240, type: 'Word' } } };
    const before = partsOfBlocks(blocks);
    assert.deepEqual(before.map(q => [q.name, q.block, q.type]), [['fade_steps', 'fade', 'Byte'], ['icon_palettes', 'fade', 'Byte'], ['solo', 'solo', 'Word']]);
    const renamed = (m: Record<string, string>) => before.map(q => ({ ...q, name: m[q.name] ?? q.name }));
    // a name that says palette: warned, with the rule of audit --sanity
    const w = newAssetPartWarnings(before, renamed({ fade_steps: 'opening_fade_colors' }), {}, {});
    assert.equal(w.length, 1);
    assert.match(w[0], /^opening_fade_colors goes on the asset-parts list of audit --sanity \(40 bytes, Palette data by its name, Byte\)/);
    // already listed before (icon_palettes): no warning; a name for what it holds: none either
    assert.deepEqual(newAssetPartWarnings(before, renamed({ icon_palettes: 'icon_palette_sets' }), {}, {}), []);
    assert.deepEqual(newAssetPartWarnings(before, renamed({ fade_steps: 'opening_fade_color_ids' }), {}, {}), []);
    // a struct whose name says asset: no warning, a part typed with a struct stays asm (iog-F7)
    const retyped = before.map(q => q.name === 'solo' ? { ...q, type: 'SongCommand[4]' } : q);
    assert.deepEqual(newAssetPartWarnings(before, retyped, {}, { SongCommand: {} }), []);
});
