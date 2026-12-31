/** Project configuration, command line, names, audit, address arithmetic and the asm index. */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import * as core from '@gaialabs/core';
import { runAudit } from '../src/audit/audit.ts';
import { addressing, bankPaired, binaryCallees, joinBack, missingBinaryTargets, partStarts, newClosureGaps, placementOf, splitBackRules, unitsInsideRetyped, joinedTargets } from '../src/blocks/blocks-verify.ts';
import { joinedNameStarts, keepJoinedNames } from '../src/blocks/blocks-edit.ts';
import { loadAsmTree, parseAsmFile } from '../src/lib/asm-index.ts';
import { addStringDelimiters, bankFromDirective, TOP_LABEL } from '../src/lib/notes-common.ts';
import { applyNames, checkNames } from '../src/notes/names.ts';
import { collectLabels } from '../src/notes/merge.ts';
import { resolveProject } from '../src/project.ts';
import { makeProject, quiet, readNotes, readText, writeJson, writeText } from './helpers.ts';
import type { TestProject } from './helpers.ts';

const PKG = join(import.meta.dirname, '..');
const withProject = (fn: (p: TestProject) => void, config = {}) => () => {
    const p = makeProject(config);
    try { fn(p); } finally { p.cleanup(); }
};

describe('project configuration', () => {
    const load = () => { throw new Error('not called'); };

    test('the default region has plain folder names, another region gets its suffix', withProject(({ root }) => {
        writeJson(root, 'jp/config.json', { memoryMode: 'Lo' });
        const config = { core, defaultRegion: 'us', regions: { us: { db: 'db-us', load }, jp: { db: 'jp', load } } };
        const us = resolveProject(root, config), jp = resolveProject(root, config, 'jp');
        assert.deepEqual([us.extracted, us.namesIndex, us.bankShift, us.commands.extractTagged], ['extracted', 'src/names.ts', 16, 'npm run extract:lt']);
        assert.deepEqual([jp.extracted, jp.namesIndex, jp.bankShift, jp.commands.extractTagged], ['extracted-jp', 'src/names-jp.ts', 15, 'npm run extract-jp:lt']);
        assert.equal(jp.notesDir, join(root, 'notes-jp'));
        assert.throws(() => resolveProject(root, config, 'eu'), /unknown region 'eu' \(configured: us, jp\)/);
    }));

    test('a memory mode the tools do not know is refused', withProject(({ root }) => {
        writeJson(root, 'db-us/config.json', { memoryMode: 'ExHi' });
        assert.throws(() => resolveProject(root, { core, defaultRegion: 'us', regions: { us: { db: 'db-us', load } } }), /memoryMode must be "Lo" or "Hi"/);
    }));

    test('a missing ROM says how to set it', withProject(({ root }) => {
        const p = resolveProject(root, { core, defaultRegion: 'us', regions: { us: { db: 'db-us', load, rom: { env: 'GAIA_TEST_NO_ROM', fallback: 'rebuilt/x.sfc' } } } });
        assert.throws(() => p.romPath(), /set GAIA_TEST_NO_ROM .* or put it at rebuilt\/x\.sfc/);
        writeText(root, 'rebuilt/x.sfc', '');
        assert.equal(p.romPath(), join(root, 'rebuilt', 'x.sfc'));
    }));
});

describe('memory modes', () => {
    test('?BANK to storage bank', () => {
        assert.equal(bankFromDirective('0A', 'Hi'), 0x0A);
        assert.equal(bankFromDirective('0B', 'Lo'), 0x05);
        assert.equal(bankFromDirective('8B', 'Lo'), 0x05);
    });

    test('LoROM addresses', () => {
        const a = addressing('Lo');
        assert.equal(a.fileOffset(0x03F0C0), 0x1F0C0);
        assert.equal(a.fileOffset(0x030000), -1);
        assert.equal(a.longAddress(0x1F0C0), '03F0C0');
        assert.equal(a.nearAddress(0x194), '8194');
    });

    test('HiROM addresses: both spellings give one offset, WRAM and registers give none', () => {
        const a = addressing('Hi');
        assert.equal(a.fileOffset(0xC18000), 0x18000);
        assert.equal(a.fileOffset(0x818000), 0x18000);
        assert.equal(a.fileOffset(0xC10010), 0x10010);
        assert.equal(a.fileOffset(0x812100), -1);
        assert.equal(a.fileOffset(0x7E8000), -1);
        assert.equal(a.longAddress(0x18000), 'C18000');
        assert.equal(a.nearAddress(0x10010), '0010');
    });

    test('the bank pin follows the bank size', () => {
        const blocks = { g: { b: { parts: { p: { start: 0x18000, end: 0x18010 } } } } };
        assert.equal(placementOf(blocks, 15).get('b')!.bank, 3);
        assert.equal(placementOf(blocks, 16).get('b')!.bank, 1);
    });
});

describe('names', () => {
    const NAMES_TS = "import bank03 from '../db-us/names/bank03.json' with { type: 'json' };\n\nconst bankNames: Record<string, string>[] = [\n    bank03,\n];\n";
    const rename = [{ address: 33000, old: 'AlphaMain', new: 'AlphaEntry' }];

    test('a rename moves the note key, rewrites docs and imports the new bank file', withProject(({ root, project }) => {
        writeText(root, 'src/names.ts', NAMES_TS);
        writeText(root, 'docs/a.md', 'AlphaMain runs first; AlphaMainLoop does not.\n');
        writeJson(root, 'notes/partNotes/bank00.json', { AlphaMain: 'AlphaMain is the entry.' });
        const spec = writeJson(root, 'spec.json', rename);
        assert.equal(quiet(() => applyNames(project, spec, { dryRun: true })).value.ok, true);
        assert.equal(readText(root, 'src/names.ts'), NAMES_TS, 'a dry run writes nothing');

        const { value } = quiet(() => applyNames(project, spec));
        assert.deepEqual(value.errors, []);
        assert.equal(readText(root, 'docs/a.md'), 'AlphaEntry runs first; AlphaMainLoop does not.\n');
        assert.deepEqual(readNotes(root, 'partNotes', 0), { AlphaEntry: 'AlphaEntry is the entry.' });
        assert.match(readText(root, 'src/names.ts'), /import bank00 from '\.\.\/db-us\/names\/bank00\.json'/);
        assert.equal(quiet(() => checkNames(project)).value, true);
    }));

    test('a part of one value is a label for names and merge: `<label> &<value>` (robotrek-R7)', withProject(({ root, project }) => {
        writeText(root, 'src/names.ts', NAMES_TS);
        writeText(root, 'extracted/engine/base.asm', '?BANK 00\n\naddr_008100 &addr_008100\n\nbank_008102 ^AlphaMain\n');
        const { value } = quiet(() => applyNames(project, writeJson(root, 'spec.json', [{ address: 0x8100, old: 'addr_008100', new: 'item_range_base' }]), { dryRun: true }));
        assert.deepEqual(value.errors, []);
        const labels = collectLabels(readText(root, 'extracted/engine/base.asm').split('\n'));
        assert.deepEqual([...labels.keys()], ['addr_008100', 'bank_008102']);
    }));

    test('an entry whose label sits at another address is refused, with the address it has (robotrek-F1, rs1-F1)', withProject(({ root, project }) => {
        writeText(root, 'src/names.ts', NAMES_TS);
        writeText(root, 'extracted/engine/strings.asm', '?BANK 00\n\nstring_008200 #00\n');
        const errors = (...entries: object[]) => quiet(() => applyNames(project, writeJson(root, 'spec.json', entries), { dryRun: true })).value.errors.join('\n');
        assert.match(errors({ address: 33002, old: 'AlphaMain', new: 'AlphaEntry' }), /'AlphaMain' is at 33000 \(the tag of its first instruction\), not at 33002/);
        assert.match(errors({ address: 0x8208, old: 'string_008200', new: 'title_text' }), /'string_008200' is at 33280 \(the file offset its name ends in\), not at 33288/);
        assert.match(errors({ address: 244000, old: 'dialogstring_03B928', new: 'title_text' }), /'dialogstring_03B928' is at 244008 .*, not at 244000/);
        assert.match(errors({ address: 33005, old: null, new: 'AlphaRepeat' }), /prints 'AlphaLoop' at 33005: give "old": "AlphaLoop"/);
        assert.equal(errors({ address: 0x8200, old: 'string_008200', new: 'title_text' }), '');
        assert.equal(readText(root, 'src/names.ts'), NAMES_TS, 'nothing written');
    }));

    test('after it wrote, names says that the extract is stale (blazer-F3)', withProject(({ root, project }) => {
        writeText(root, 'src/names.ts', NAMES_TS);
        assert.match(quiet(() => applyNames(project, writeJson(root, 'spec.json', [{ address: 33005, old: 'AlphaLoop', new: 'AlphaRepeat' }]))).out, /The extract is now stale: .* still has the old labels/);
    }));

    test('"new": null drops a name: refused while it is used, unless the spec gives it to another address', withProject(({ root, project }) => {
        writeText(root, 'src/names.ts', NAMES_TS);
        const run = (...entries: object[]) => quiet(() => applyNames(project, writeJson(root, 'spec.json', entries))).value;
        const drop = { address: 244008, old: 'dialogstring_03B928', new: null };
        assert.match(run(drop).errors.join('\n'), /'dialogstring_03B928' is dropped but still used in 1 file\(s\): notes[\\/]partNotes[\\/]bank03\.json/);
        assert.match(run({ address: 244000, old: 'dialogstring_03B928', new: null }).errors.join('\n'), /address 244000 is named nothing .*'dialogstring_03B928' is at 244008/);
        const moved = run(drop, { address: 33005, old: 'AlphaLoop', new: 'dialogstring_03B928' });
        assert.deepEqual(moved.errors, []);
        assert.deepEqual(JSON.parse(readText(root, 'db-us/names/bank03.json')), {});
        assert.equal(JSON.parse(readText(root, 'db-us/names/bank00.json'))['33005'], 'dialogstring_03B928');
        assert.deepEqual(run({ address: 33005, old: 'dialogstring_03B928', new: null }).errors.length, 1, 'still used by the note');
    }));

    test('folders outside the project follow a rename unless localOnly is set', withProject(({ root, project }) => {
        writeText(root, 'src/names.ts', NAMES_TS);
        writeText(root, 'other/b.md', 'AlphaMain\n');
        const spec = writeJson(root, 'spec.json', rename);
        quiet(() => applyNames(project, spec, { dryRun: true, localOnly: true }));
        const local = quiet(() => applyNames(project, spec, { dryRun: true, localOnly: true })).value;
        const all = quiet(() => applyNames(project, spec, { dryRun: true })).value;
        assert.ok(!local.filesChanged.includes('other/b.md'));
        assert.ok(all.filesChanged.includes('other/b.md'));
    }, { relatedDirs: ['other'] }));

    test('docs/ keeps a label that the main region has too, and follows one that only this region has', withProject(({ root, project }) => {
        writeText(root, 'src/names.ts', NAMES_TS);
        writeText(root, 'docs/a.md', 'AlphaMain runs first.\n');
        writeText(root, 'baserom/b.asm', '  JSR AlphaMain\n');
        const spec = writeJson(root, 'spec.json', rename);
        const shared = quiet(() => applyNames({ ...project, mainHas: l => l === 'AlphaMain' }, spec, { dryRun: true }));
        assert.deepEqual(shared.value.errors, []);
        assert.match(shared.out, /1 kept docs[\\/]a\.md/);
        assert.ok(!shared.value.filesChanged.includes('docs/a.md'));
        assert.ok(shared.value.filesChanged.includes('baserom/b.asm'), 'the other text folders follow the rename');
        quiet(() => applyNames({ ...project, mainHas: () => false }, spec));
        assert.equal(readText(root, 'docs/a.md'), 'AlphaEntry runs first.\n');
    }));

    test('the part of a one-part block may take the block\'s name, no other block name or label', withProject(({ root, project }) => {
        writeText(root, 'src/names.ts', NAMES_TS);
        writeText(root, 'extracted/engine/includer.asm', "?INCLUDE 'alpha_block'\n?INCLUDE 'beta_block'\n");
        const blocks = (alpha: Record<string, unknown>) => writeJson(root, 'db-us/blocks.json', { engine: {
            alpha_block: { scene: 'engine', parts: alpha },
            beta_block: { start: 70000, end: 70002, type: 'Code', scene: 'engine', movable: true },
        } });
        blocks({ AlphaMain: { start: 33000, end: 33010, type: 'Code' } });
        const toBlock = writeJson(root, 'spec.json', [{ address: 33000, old: 'AlphaMain', new: 'alpha_block' }]);
        const toOther = writeJson(root, 'spec2.json', [{ address: 33000, old: 'AlphaMain', new: 'beta_block' }]);
        assert.match(quiet(() => applyNames(project, toOther, { dryRun: true })).value.errors.join('\n'), /'beta_block' is already a label/);
        // a refused spec says so on its summary line, not 'added' (robotrek-F5)
        const refusedOut = quiet(() => applyNames(project, toOther, { dryRun: true })).out;
        assert.match(refusedOut, /^Names: REFUSED, nothing written \(1 error\(s\), listed at the end\)\. 1 entries planned: /m);
        assert.doesNotMatch(refusedOut, /added/);
        const { value } = quiet(() => applyNames(project, toBlock));
        assert.deepEqual(value.errors, []);
        assert.deepEqual(Object.keys(JSON.parse(readText(root, 'db-us/blocks.json')).engine.alpha_block.parts), ['alpha_block']);
        // a block of two parts keeps its name for itself
        blocks({ AlphaMain: { start: 33000, end: 33005, type: 'Code' }, AlphaLoop: { start: 33005, end: 33010, type: 'Code' } });
        writeJson(root, 'db-us/names/bank00.json', {});
        assert.match(quiet(() => applyNames(project, toBlock, { dryRun: true })).value.errors.join('\n'), /'alpha_block' is already a label/);
    }));

    test('a file of files.json is renamed by its name: its key, its notes and its mentions, no names entry (terranigma-R22)', withProject(({ root, project }) => {
        writeText(root, 'src/names.ts', NAMES_TS);
        writeJson(root, 'db-us/files.json', { unsorted: { '': { filler_010000: { start: 65536, end: 65600, type: 'Filler' } } } });
        writeJson(root, 'db-us/labels.json', { '1234': '&filler_010000+4' });
        writeJson(root, 'notes/blockNotes/bank01.json', { filler_010000: 'filler_010000 is never read.' });
        const errors = (...entries: object[]) => quiet(() => applyNames(project, writeJson(root, 'spec.json', entries), { dryRun: true })).value.errors.join('\n');
        assert.match(errors({ address: 65540, old: 'filler_010000', new: 'unused_space_010000' }), /'filler_010000' is at 65536 \(its file in db-us\/files\.json\), not at 65540/);
        assert.match(errors({ address: 65536, old: null, new: 'unused_space_010000' }), /prints 'filler_010000' at 65536: give "old": "filler_010000"/);
        assert.match(errors({ address: 33005, old: 'AlphaLoop', new: 'filler_010000' }), /'filler_010000' is already a label/);

        const { value, out } = quiet(() => applyNames(project, writeJson(root, 'spec.json', [{ address: 65536, old: 'filler_010000', new: 'unused_space_010000' }])));
        assert.deepEqual(value.errors, []);
        assert.match(out, /rename files\.json +65536 +filler_010000 -> unused_space_010000/);
        assert.deepEqual(Object.keys(JSON.parse(readText(root, 'db-us/files.json')).unsorted['']), ['unused_space_010000']);
        assert.deepEqual(JSON.parse(readText(root, 'db-us/labels.json')), { '1234': '&unused_space_010000+4' });
        assert.deepEqual(readNotes(root, 'blockNotes', 1), { unused_space_010000: 'unused_space_010000 is never read.' });
        assert.ok(!existsSync(join(root, 'db-us/names/bank01.json')), 'the file keeps its name in files.json, not in names/');
    }));

    test('an old label that is not in the extraction is refused', withProject(({ root, project }) => {
        const spec = writeJson(root, 'spec.json', [{ address: 33000, old: 'Nope', new: 'AlphaEntry' }]);
        assert.match(quiet(() => applyNames(project, spec)).value.errors.join('\n'), /old label 'Nope' is not defined in extracted\//);
    }));
});

describe('RAM names', () => {
    const NAMES_TS = "import bank03 from '../db-us/names/bank03.json' with { type: 'json' };\n\nconst bankNames: Record<string, string>[] = [\n    bank03,\n];\n";

    test('a RAM name is added, renamed in every printed form, and checked', withProject(({ root, project }) => {
        writeText(root, 'src/names.ts', NAMES_TS);
        writeJson(root, 'db-us/mnemonics.json', { '4624': 'old_seed' });
        writeText(root, 'docs/ram.md', 'old_seed, D_old_seed and F_old_seed; old_seeds is another word.\n');
        const twice = writeJson(root, 'twice.json', [
            { ram: '$1207', old: null, new: 'random_min' },
            { ram: 4615, old: null, new: 'random_low' },
        ]);
        assert.match(quiet(() => applyNames(project, twice)).value.errors.join('\n'), /RAM \$1207 appears twice/);
        const wrongOld = writeJson(root, 'wrong.json', [{ ram: '$1210', old: 'seed', new: 'random_seed' }]);
        assert.match(quiet(() => applyNames(project, wrongOld)).value.errors.join('\n'), /is named 'old_seed'/);
        writeJson(root, 'db-us/mnemonics.json', { '4624': 'old_seed', '4625': 'alpha_block' });
        const label = writeJson(root, 'label.json', [{ ram: '$1211', old: 'alpha_block', new: 'alphaRam' }]);
        assert.match(quiet(() => applyNames(project, label)).value.errors.join('\n'), /'alpha_block' is also a label or block name/);
        writeJson(root, 'db-us/mnemonics.json', { '4624': 'old_seed' });
        const prefixed = writeJson(root, 'prefixed.json', [{ ram: '$1211', old: null, new: 'D_step' }]);
        assert.match(quiet(() => applyNames(project, prefixed)).value.errors.join('\n'), /starts with D_, F_ or FL_/);
        const hexy = writeJson(root, 'hexy.json', [{ ram: '$1211', old: null, new: 'BEEF' }]);
        assert.match(quiet(() => applyNames(project, hexy)).value.errors.join('\n'), /made only of hex digits/);

        const ok = writeJson(root, 'ok.json', [
            { ram: '$1207', old: null, new: 'random_min' },
            { ram: '$1210', old: 'old_seed', new: 'random_seed' },
        ]);
        const { value } = quiet(() => applyNames(project, ok));
        assert.deepEqual(value.errors, []);
        assert.deepEqual(JSON.parse(readText(root, 'db-us/mnemonics.json')), { '4615': 'random_min', '4624': 'random_seed' });
        assert.equal(readText(root, 'docs/ram.md'), 'random_seed, D_random_seed and F_random_seed; old_seeds is another word.\n');
        assert.equal(quiet(() => checkNames(project)).value, true);
        // applying it again changes nothing
        assert.deepEqual(quiet(() => applyNames(project, ok)).value.filesChanged, []);
    }));

    test('an offset name needs its base and follows a rename of it', withProject(({ root, project }) => {
        writeText(root, 'src/names.ts', NAMES_TS);
        writeJson(root, 'db-us/mnemonics.json', { '4253': 'region_word', '4255': 'area_109f' });
        writeText(root, 'docs/ram.md', 'region_word and area_109f, D_area_109f.\n');
        const noBase = writeJson(root, 'nobase.json', [{ ram: '$10A0', old: null, new: 'storyFlags+3' }]);
        assert.match(quiet(() => applyNames(project, noBase)).value.errors.join('\n'), /needs 'storyFlags' at \$109D, which is 'region_word'/);
        const ok = writeJson(root, 'ok.json', [
            { ram: '$109D', old: 'region_word', new: 'storyFlags' },
            { ram: '$109F', old: 'area_109f', new: 'storyFlags+2' },
            { ram: '$10A0', old: null, new: 'storyFlags+3' },
        ]);
        const { value } = quiet(() => applyNames(project, ok));
        assert.deepEqual(value.errors, []);
        assert.deepEqual(JSON.parse(readText(root, 'db-us/mnemonics.json')), { '4253': 'storyFlags', '4255': 'storyFlags+2', '4256': 'storyFlags+3' });
        assert.equal(readText(root, 'docs/ram.md'), 'storyFlags and storyFlags+2, D_storyFlags+2.\n');
        assert.equal(quiet(() => checkNames(project)).value, true);
        // renaming the base carries its offset names along
        const base = writeJson(root, 'base.json', [{ ram: '$109D', old: 'storyFlags', new: 'storyBits' }]);
        assert.deepEqual(quiet(() => applyNames(project, base)).value.errors, []);
        assert.deepEqual(JSON.parse(readText(root, 'db-us/mnemonics.json')), { '4253': 'storyBits', '4255': 'storyBits+2', '4256': 'storyBits+3' });
        assert.equal(readText(root, 'docs/ram.md'), 'storyBits and storyBits+2, D_storyBits+2.\n');
        assert.equal(quiet(() => checkNames(project)).value, true);
    }));
});

describe('asm index and audit', () => {
    test('a reference without an ?INCLUDE that a cut moves to another file is not a new gap (iog-R2)', () => {
        const tree = (files: Record<string, string[]>, refs: [string, string, string, string][]) => ({
            files: new Map(Object.entries(files).map(([name, includes]) => [name, { includes }])),
            refs: refs.map(([fileName, fromLabel, toFile, to]) => ({ fileName, fromLabel, toFile, to })),
        }) as any;
        const before = tree({ chunk: [], spm: [] }, [['chunk', 'kara', 'spm', 'sprites'], ['chunk', 'lily', 'spm', 'sprites']]);
        const after = tree({ chunk: [], kara: [], lily: [], spm: [] }, [['kara', 'kara', 'spm', 'sprites'], ['lily', 'lily', 'spm', 'sprites']]);
        assert.deepEqual([...newClosureGaps(before, after)], []);
        const more = tree({ chunk: [], spm: [] }, [['chunk', 'kara', 'spm', 'sprites'], ['chunk', 'lily', 'spm', 'sprites'], ['chunk', 'lily', 'spm', 'other']]);
        assert.deepEqual([...newClosureGaps(before, more)], ['chunk -> spm']);
    });

    test('a reference to a file of files.json needs no ?INCLUDE, also one that extracts as asm (iog-R5)', () => {
        const tree = (includes: string[]) => ({
            files: new Map([['town_door', { includes }], ['spriteset_npc_props', { includes: [] }]]),
            refs: [{ fileName: 'town_door', fromLabel: 'town_door', toFile: 'spriteset_npc_props', to: 'spriteset_npc_props' }],
        }) as any;
        // the part was a block that town_door included; to-file made it a sprite set file, which core includes nowhere
        assert.deepEqual([...newClosureGaps(tree(['spriteset_npc_props']), tree([]), new Set(['spriteset_npc_props']))], []);
        assert.deepEqual([...newClosureGaps(tree(['spriteset_npc_props']), tree([]))], ['town_door -> spriteset_npc_props']);
    });

    test('a reference whose label a retype renames is not a new gap (robotrek-R3)', () => {
        const tree = (refs: [string, string, string, string][]) => ({
            files: new Map([['chunk', { includes: [] }], ['spm', { includes: [] }]]),
            refs: refs.map(([fileName, fromLabel, toFile, to]) => ({ fileName, fromLabel, toFile, to })),
        }) as any;
        const before = tree([['chunk', 'unk4_038010', 'spm', 'spritemap_0E8000']]);
        assert.deepEqual([...newClosureGaps(before, tree([['chunk', 'battle-spawn_038010', 'spm', 'spritemap_0E8000']]))], []);
        assert.deepEqual([...newClosureGaps(before, tree([['chunk', 'battle-spawn_038010', 'spm', 'spritemap_12A000']]))], ['chunk -> spm']);
    });

    test('blocks: a 2-byte load whose routine also loads the bank of the same label needs no bank pin (brainlord-R3)', () => {
        const ref = (form: string, fromLabel: string, to: string) => ({ form, fromLabel, to });
        const refs = [ref('short', 'Drops', 'FlagSet'), ref('bank', 'Drops', 'FlagSet'), ref('short', 'Drops', 'FlagClear'), ref('bank', 'Other', 'FlagClear')];
        assert.deepEqual([...bankPaired(refs)], [refs[0]]);
    });

    test('a pointer target inside Binary data without a label gets a types spec (evermore-R3)', withProject(({ root }) => {
        writeText(root, 'tree/g/a.asm', '---------------------------------------------\nbinary_00BB00 #00112233\n---------------------------------------------\ntbl [\n  t < !binary_00BBFD >\n  t < !binary_00BB00 >\n  t < !a.binary_1FAAEB >   ; binary_000001\n]\n');
        const tree = loadAsmTree(join(root, 'tree'));
        const hint = missingBinaryTargets(tree, "Unknown label '!binary_00BBFD' in tbl");
        assert.match(hint!, /^2 pointer target\(s\) inside Binary data have no label/);
        assert.match(hint!, /\{ "op": "types", "set": \{"48125":"Binary","2075371":"Binary"\} \} \(pointers: 00BBFD from tbl in a, 1FAAEB from tbl in a\)$/);
        // a target inside a file of files.json gets no types spec, and names the file and the pointer (robotrek-R4)
        const inFile = missingBinaryTargets(tree, "Unknown label '!binary_00BBFD' in tbl", { gfx: { '': { bitmap_00BB80: { start: 0xBB80, end: 0xBC00 } } } });
        assert.match(inFile!, /^1 pointer target\(s\) inside Binary data have no label.*"2075371":"Binary"/);
        assert.match(inFile!, /\n1 pointer target\(s\) lie inside a file of files.json.*: 00BBFD in file bitmap_00BB80 \(pointer: tbl in a\)\./);
        assert.equal(missingBinaryTargets(tree, "Unknown label '!code_008000' in x"), undefined);
        assert.equal(missingBinaryTargets(tree, null), undefined);
    }));

    test('calls of Code parts into Binary parts are listed, not those into a part start or a typed place (mariokart-F1)', withProject(({ root }) => {
        writeText(root, 'tree/g/a.asm', '---------------------------------------------\nmain {\n    JSR $&code_008010 ; {32768}\n    JSL $@binary_008004 ; {32771}\n    JSR $&code_008018 ; {32775}\n    RTS ; {32778}\n}\n---------------------------------------------\nbinary_008004 #00\n\ncode_008010 {\n    JSR $&code_008014 ; {32784}\n    RTS ; {32787}\n}\n');
        const tree = loadAsmTree(join(root, 'tree'));
        const blocks = { g: { a: { parts: { main: { start: 0x8000, end: 0x8004, type: 'Code' }, binary_008004: { start: 0x8004, end: 0x8020, type: 'Binary' } } } } };
        const found = binaryCallees(tree, blocks, { [0x8018]: 'Binary' });
        assert.deepEqual([...found], [[0x8010, { from: 0x8000, part: 'binary_008004' }]], 'not the part start, not the typed place, not a call from the decoded routine');
    }));

    test('the command of a COP line is not a reference to the routine of that name', withProject(({ root }) => {
        writeText(root, 'tree/g/a.asm', '---------------------------------------------\nUser {\n    COP [AnimOnce]\n    COP [AnimOnce] ( &AnimOnce )\n    RTL\n}\n');
        writeText(root, 'tree/g/b.asm', '---------------------------------------------\nAnimOnce {\n    RTL\n}\n');
        const refs = loadAsmTree(join(root, 'tree')).refs.filter(r => r.to === 'AnimOnce');
        assert.equal(refs.length, 1, 'only the operand');
    }));

    test('the command of a string is not a reference, `*` reads a bank and `!` a module member (brainlord-R1)', withProject(({ root }) => {
        writeText(root, 'tree/g/a.asm', '---------------------------------------------\ntext_a `Hello[TypingSoundStop]\\\n[TypingSoundStop][JMP:&TypingSoundStop]`\n---------------------------------------------\ntbl [\n  t < !TypingSoundStop >\n]\n---------------------------------------------\nUser {\n    LDA #$&TypingSoundStop\n    LDA #$*TypingSoundStop\n    RTL\n}\n');
        writeText(root, 'tree/g/b.asm', '---------------------------------------------\nTypingSoundStop {\n    RTL\n}\n');
        const refs = loadAsmTree(join(root, 'tree')).refs.filter(r => r.to === 'TypingSoundStop');
        assert.deepEqual(refs.map(r => `${r.fromLabel} ${r.form}`), ['text_a short', 'tbl module', 'User short', 'User bank']);
    }));

    test('a string line continued with `\\` does not open a label', withProject(({ root }) => {
        writeText(root, 'tree/g/s.asm', '---------------------------------------------\ntext_a `one\\\nlooks_like [a label\\\nend`\n---------------------------------------------\ntext_b `two`\n');
        assert.deepEqual([...loadAsmTree(join(root, 'tree')).labels.keys()], ['text_a', 'text_b']);
    }));

    test('the audit reads the fixture and writes its JSON report', withProject(({ root, project }) => {
        const { value } = quiet(() => runAudit(project, { json: join(root, 'audit.json') }));
        assert.equal(value, true);
        assert.equal(JSON.parse(readText(root, 'audit.json')).files, 7);
    }));
});

describe('blocks verify: a retyped part', () => {
    test('covers the named labels after its start, up to the next part', withProject(({ root }) => {
        writeText(root, 'tree/sys/chests.asm', '?BANK 01\n\n---------------------------------------------\n\nchest_table [\n  &chest_list_a   ;00\n]\n\nchest_list_a #041A0601FF\n\nchest_list_b #FF\n\n---------------------------------------------\n\nnext_part #00\n\nafter_next #00\n');
        const tree = loadAsmTree(join(root, 'tree'));
        const starts = new Map([['chest_table', 100], ['next_part', 110]]);
        assert.deepEqual(unitsInsideRetyped(tree, starts, new Set(['chest_table'])), ['chest_list_a', 'chest_list_b']);
        assert.deepEqual(unitsInsideRetyped(tree, starts, new Set(['next_part'])), ['after_next']);
        assert.deepEqual(unitsInsideRetyped(tree, starts, new Set()), []);
    }));
});

describe('blocks verify: a Binary split', () => {
    const starts = new Map([['actor_def', 0x1000], ['sFA_diary_menu', 0x1A3F], ['diary_tail', 0x1B00], ['new_cut', 0x1A80]]);
    const back = (r: ReturnType<typeof splitBackRules>, s: string) => r.splitBack.reduce((acc, [re, src, d]) => acc.replace(re, (_m, off) => `${src}+${(d + (off ? parseInt(off, 16) : 0)).toString(16).toUpperCase()}`), s);
    test('a new label is written back as the part it was cut from plus the distance', () => {
        const r = splitBackRules(new Map([['new_cut', 'actor_def']]), starts, () => false);
        assert.equal(back(r, '@new_cut+2'), '@actor_def+A82');
        assert.equal(r.rawAt.get(0x1A80), 'actor_def+A80');
    });
    test('a cut at a label the old text already had keeps its name, and a chain stops there (iog-R1)', () => {
        const had = (l: string) => l === 'sFA_diary_menu' || l === 'actor_def';
        const r = splitBackRules(new Map([['sFA_diary_menu', 'actor_def'], ['diary_tail', 'sFA_diary_menu']]), starts, had);
        assert.equal(back(r, '@sFA_diary_menu'), '@sFA_diary_menu');
        assert.equal(back(r, '@diary_tail'), '@sFA_diary_menu+C1');
        assert.equal(r.rawAt.has(0x1A3F), false);
    });
});

describe('blocks verify: a join and a file cut (brainlord-R4)', () => {
    test('a reference to a joined-away part reads as the part it joined plus the distance', () => {
        const after = { g: { b: { parts: { speeds: { start: 100, end: 116 } } } } } as any;
        const back = joinBack(new Set(['speeds_y']), new Map([['speeds', 100], ['speeds_y', 102]]), after);
        assert.equal(back('LDA #$&speeds_y'), 'LDA #$&speeds+2');
        assert.equal(back('LDA #$&speeds_y+4, X'), 'LDA #$&speeds+6, X');
        assert.equal(back('LDA #$&speeds_yz'), 'LDA #$&speeds_yz');
    });
    test('a joined Code part keeps its name in names/, a joined data part loses it (blazer-R3)', () => {
        const current = { g: { b: { parts: { idle: { start: 10, end: 20, type: 'Code' }, walk: { start: 20, end: 30, type: 'Code' }, speeds: { start: 30, end: 40, type: 'Binary' }, speeds_y: { start: 40, end: 50, type: 'Binary' } } } } } as any;
        assert.deepEqual([...joinedNameStarts(current, new Set(['walk', 'speeds_y']))], [[40, 'speeds_y']]);
    });
    test('a joined data part that a typed pointer reaches keeps its name in names/ (rs1-R21)', withProject(p => {
        // do_00 and do_01 are joined into scripts; the pointer table reaches do_01 (a generated do_script_00002A after the
        // join), nothing reaches do_02; a Code part keeps its name anyway
        const before = { g: { b: { parts: { scripts: { start: 0x20, end: 0x2A, type: 'Binary' }, do_01: { start: 0x2A, end: 0x30, type: 'Binary' }, do_02: { start: 0x30, end: 0x38, type: 'Binary' }, run: { start: 0x38, end: 0x40, type: 'Code' } } } } } as any;
        const joined = new Set(['do_01', 'do_02', 'run']);
        const targets = joinedTargets(joined, before, new Set(['do_01', 'run']), new Set(['scripts', 'do_01', 'do_02', 'run']), ['scripts', 'do_script_00002A', 'loc_000038']);
        assert.deepEqual([...targets], [['do_01', 0x2A]]);
        assert.deepEqual([...joinedTargets(joined, before, new Set(), new Set(), ['do_script_00002A'])], []);
        // the name goes into its bank file, among the others in the order of their offset
        writeJson(p.root, 'db-us/names/bank00.json', { 16: 'start', 64: 'later' });
        const writes = new Map<string, string>(), warnings: string[] = [];
        const kept = quiet(() => keepJoinedNames(p.project, targets, writes, warnings)).value;
        assert.deepEqual([...kept], [['do_01', 0x2A]]);
        assert.deepEqual(Object.entries(JSON.parse([...writes.values()][0])), [['16', 'start'], ['42', 'do_01'], ['64', 'later']]);
        // another name there stays; a bank file that is not there gets a warning and no entry
        writeJson(p.root, 'db-us/names/bank00.json', { 42: 'script_hero' });
        assert.equal(quiet(() => keepJoinedNames(p.project, targets, new Map(), [])).value.size, 0);
        assert.equal(quiet(() => keepJoinedNames(p.project, new Map([['do_x', 0x50000]]), new Map(), warnings)).value.size, 0);
        assert.match(warnings.join('\n'), /names\/bank05\.json does not exist; add the name with names \(\{ "address": 327680, "old": null, "new": "do_x" \}\) before the join/);
    }));
    test('a removed part whose bytes now start a file reads as that file (rs1-R11)', () => {
        const files = { gfx: { '': { tiles: { start: 200, end: 300 } } } } as any;
        const back = joinBack(new Set(['index_end']), new Map([['index_end', 200]]), {} as any, files);
        assert.equal(back('LDA $@index_end, X'), 'LDA $@tiles, X');
        assert.equal(back('LDA $@index_end+2, X'), 'LDA $@tiles+2, X');
    });
    test('the starts include the files, so a cut from a file reads as that file plus the distance', () => {
        const before = { blocks: {}, transforms: {}, blockNotes: {}, files: { gfx: { '': { fields_gfx: { start: 0xB0000, end: 0xC0000 } } } } } as any;
        const after = { ...before, files: { gfx: { '': { fields_gfx: { start: 0xB0000, end: 0xB6000 }, fields_gfx_6000: { start: 0xB6000, end: 0xC0000 } } } } };
        const starts = partStarts(before, after);
        const r = splitBackRules(new Map([['fields_gfx_6000', 'fields_gfx']]), starts, () => false);
        const s = r.splitBack.reduce((acc, [re, src, d]) => acc.replace(re, (_m, off) => `${src}+${(d + (off ? parseInt(off, 16) : 0)).toString(16).toUpperCase()}`), '@fields_gfx_6000+980');
        assert.equal(s, '@fields_gfx+6980');
    });
});

describe('command line', () => {
    const cli = (cwd: string, ...args: string[]) => spawnSync(process.execPath, [join(PKG, 'src', 'cli.ts'), ...args], { cwd, encoding: 'utf-8' });
    const configured = (fn: (p: TestProject) => void) => withProject(p => {
        writeText(p.root, 'gaia.config.mjs', `import * as core from ${JSON.stringify(import.meta.resolve('@gaialabs/core'))};\nexport default { core, defaultRegion: 'us', regions: { us: { db: 'db-us', load() { throw new Error('unused'); } } } };\n`);
        fn(p);
    });

    test('the project is found from a folder below it', configured(({ root }) => {
        mkdirSync(join(root, 'docs', 'deep'), { recursive: true });
        const r = cli(join(root, 'docs', 'deep'), 'merge', '--check');
        assert.equal(r.status, 0, r.stderr);
        assert.match(r.stdout, /against 7 extracted files/);
    }));

    test('--bank NN and --bank=NN give the same report; a bad value exits 1', configured(({ root }) => {
        const a = cli(root, 'merge', '--check', '--bank', '00'), b = cli(root, 'merge', '--check', '--bank=00');
        assert.match(a.stdout, /Checked bank 00 of /);
        assert.equal(a.stdout, b.stdout);
        const bad = cli(root, 'merge', '--check', '--bank=ZZ');
        assert.equal(bad.status, 1);
        assert.match(bad.stderr, /got 'ZZ'/);
    }));

    test('an unknown flag stops the run instead of being ignored', configured(({ root }) => {
        const spec = writeJson(root, 'spec.json', { 'engine/alpha_block.asm': { blockNote: 'changed' } });
        const r = cli(root, 'merge', spec, '--dry-rum');
        assert.equal(r.status, 1);
        assert.match(r.stderr, /--dry-rum/);
        assert.equal(readNotes(root, 'blockNotes', 0).alpha_block, 'Alpha block note.');
    }));

    test('missing arguments, a missing config and unknown commands exit 1', configured(({ root }) => {
        assert.match(cli(root, 'merge').stderr, /merge --check \[--bank NN\] \| merge --prune/);
        assert.equal(cli(root, 'merge').status, 1);
        assert.equal(cli(root, 'nope').status, 1);
        assert.match(cli(join(root, '..'), 'audit').stderr, /No gaia\.config\.ts/);
    }));

    test('every command has a help section', () => {
        for (const name of ['audit', 'names', 'merge', 'blocks', 'census']) {
            const r = cli(PKG, 'help', name);
            assert.equal(r.status, 0, name);
            assert.ok(r.stdout.startsWith(`## ${name}\n`), name);
        }
    });
});

test('a string type with a delimiter of its own: its labels are read once the delimiter is known (rs1-R16)', () => {
    const text = 'staff_roll_text \u00a6AB\u00a6\nname_text `BA`\n';
    addStringDelimiters(['\u00a6', undefined, 7]);
    const labels = parseAsmFile(text, 'staff', 'staff.asm').units.map(u => u.label);
    assert.deepEqual(labels, ['staff_roll_text', 'name_text']);
    assert.match('staff_roll_text \u00a6AB\u00a6', TOP_LABEL);
    assert.doesNotMatch('the \u2192 side.', TOP_LABEL);
});
