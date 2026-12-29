/**
 * Which names are generated, for Named and Documented (N4, User decisions 2026-12-29). A name is generated when it is a
 * kind and an address, `<kind>_XXXXXX`, and the kind is derived, not listed by hand:
 *
 *   - every type name core knows of its own: the member types (`Byte`, `Word`, `Offset`, `Address`, `Binary`, `Code`,
 *     `Branch`, `Location`) and the file types (`Bitmap`, `Tilemap`, `Spritemap`, `SoundProgram`, ...);
 *   - every type name of the game: blocks.json, types.json and files.json (the map), structs.json (the structs, their
 *     members and parents), stringTypes.json, fileTypes.json (and their structs), copdef.json (the operands) and the member
 *     types of the game's module;
 *   - each as core writes it for a label of that type (`createTypeName`: lower case, `-` and spaces as `_`, without `~`,
 *     `!` and a bank suffix, `Branch` as `loc`), and also in snake case (`SoundProgram` -> `sound_program`), with its
 *     `_list` forms (`&Code` -> `code_list`);
 *   - and, by hand (`HAND_KINDS`, User decision 2026-12-29): `chunk`, the blocks `npm run new` writes, and the
 *     placeholder words of tools and of older maps, which say nothing either: `func`, `sub`, `unk` (also with a number,
 *     `unk18`), `data`, `label`, `lbl`, `loc`.
 *
 * A list form is generated whatever its word (`<anything>_list_XXXXXX`): a list carries unknown information, so matching
 * on a list never makes a name. A name with words of its own that keeps its address (`door_script_01A3F0`, as guide 14
 * advises for things that are alike) is a name of its own. Inside a file of files.json core puts the file's name in front
 * (`<file>_code_XXXXXX`): such a name is generated when what follows the file's name is.
 */
import { BinType, MemberType } from '@gaialabs/core';
import { AUTO_LABEL } from '../lib/asm-index.ts';

/**
 * The only kinds listed by hand: names a tool writes that are no type name, `chunk` (the blocks `npm run new` of
 * gaia-games writes, `chunk_XXXXXX` with a part `binary_XXXXXX`), and the placeholder words of tools and older maps
 * (User decision 2026-12-29). `unk` also with a number (`unk18_XXXXXX`): {@link HAND_PATTERN}
 */
export const HAND_KINDS = ['chunk', 'func', 'sub', 'unk', 'data', 'label', 'lbl', 'loc'];
/** Placeholder words with a number: `unk18`, `unk36` */
export const HAND_PATTERN = /^unk\d+$/;

/** Core's own type names: member types and file types */
export const CORE_TYPES: readonly string[] = [...new Set<string>([...Object.values(MemberType), ...Object.values(BinType)])];

const SHAPE = /^([a-z][a-z0-9_]*)_([0-9A-F]{6})$/;

/** `SoundProgram` -> `sound_program`, `actor-header` -> `actor_header` */
const snake = (name: string) => name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2');

/**
 * The kinds of `type`: its name as `createTypeName` writes it, the same in snake case, and the forms with `_list` for each
 * pointer sign in front
 */
export function kindsOfType(type: string): string[] {
    const kinds: string[] = [];
    for (const form of new Set([type.trim(), snake(type.trim())])) {
        let name = form.replace(/\[[0-9A-Fa-f]*\]$/, '').replace(/\([0-9A-Fa-f]*\)$/, '').replaceAll('-', '_').replaceAll(' ', '_').toLowerCase();
        name = name.replace(/^~/, '').replace(/!$/, '').replace(/\$[0-9a-f$]*$/, '');
        let lists = 0;
        while (name.length && '&@%!*^'.includes(name[0])) { if ('&@%!'.includes(name[0])) lists++; name = name.slice(1); }
        name = name.replace(/^~/, '').replace(/__+/g, '_');
        if (!/^[a-z][a-z0-9_]*$/.test(name)) continue;
        const base = name === 'branch' ? 'loc' : name;
        for (const k of lists ? [base, `${base}${'_list'.repeat(lists)}`] : [base]) if (!kinds.includes(k)) kinds.push(k);
    }
    return kinds;
}

/** What a game's module and map hold that names a type: see the head of this file */
export interface TypeSources {
    /** Types of the map: blocks.json, types.json, files.json */
    types?: Iterable<string>;
    structs?: Readonly<Record<string, { types?: unknown; parent?: unknown } | undefined>>;
    strings?: Readonly<Record<string, unknown>>;
    fileTypes?: Readonly<Record<string, { struct?: unknown; type?: unknown } | undefined>>;
    copdef?: Readonly<Record<string, { parts?: unknown } | undefined>>;
    memberTypes?: Readonly<Record<string, unknown>>;
}

/** Every kind of a game: HAND_KINDS, and the kinds of core's types and of each type of the game */
export function generatedKinds(sources: TypeSources = {}): Set<string> {
    const kinds = new Set<string>(HAND_KINDS);
    const add = (type: unknown) => { if (typeof type === 'string') for (const k of kindsOfType(type)) kinds.add(k); };
    CORE_TYPES.forEach(add);
    for (const t of sources.types ?? []) add(t);
    for (const [name, s] of Object.entries(sources.structs ?? {})) { add(name); if (Array.isArray(s?.types)) s.types.forEach(add); add(s?.parent); }
    for (const name of Object.keys(sources.strings ?? {})) add(name);
    for (const [name, f] of Object.entries(sources.fileTypes ?? {})) { add(name); add(f?.struct); add(f?.type); }
    for (const d of Object.values(sources.copdef ?? {})) if (Array.isArray(d?.parts)) d.parts.forEach(add);
    for (const name of Object.keys(sources.memberTypes ?? {})) add(name);
    return kinds;
}

/**
 * Whether a name is generated: `<kind>_XXXXXX` with one of `kinds`, also after the name of one of `files` and `_`, and
 * any list form `<word>_list_XXXXXX` (unless `lists` is false: to measure what that rule changes). Without kinds, any
 * lower-case prefix (AUTO_LABEL)
 */
export function generatedName(kinds?: ReadonlySet<string>, files: ReadonlySet<string> = new Set(), { lists = true } = {}): (name: string) => boolean {
    if (!kinds) return name => AUTO_LABEL.test(name);
    const kind = (prefix: string) => kinds.has(prefix) || kinds.has(prefix.replace(/(?:_list)+$/, '')) || HAND_PATTERN.test(prefix.replace(/(?:_list)+$/, '')) || (lists && /_list$/.test(prefix));
    return name => {
        const m = SHAPE.exec(name);
        if (!m) return false;
        if (kind(m[1])) return true;
        for (let i = m[1].indexOf('_'); i > 0; i = m[1].indexOf('_', i + 1)) if (files.has(name.slice(0, i)) && kind(m[1].slice(i + 1))) return true;
        return false;
    };
}

/** The prefix of a name of the shape `<prefix>_XXXXXX`, for the list of prefixes that count as names of their own */
export const prefixOf = (name: string): string | undefined => SHAPE.exec(name)?.[1];
