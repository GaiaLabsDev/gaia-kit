/**
 * Which names are generated, for Named and Documented (N4, User decision 2026-12-29). A name is generated only when it is
 * exactly a kind and an address, `<kind>_XXXXXX`, with a kind the tools write:
 *
 *   - `code` (a routine without a name), `loc` (a branch target), `binary`, `byte`, `word`, `unknown`, `filler` and the
 *     other names core gives a type of its own (`Address`, `Long`, `Offset`, ...);
 *   - the name of every type of the game, as core writes it for a label of that type (`createTypeName`): lower case, `-`
 *     and spaces as `_`, without `~`, `!` and a bank suffix (`$2`); each pointer sign in front adds `_list` (`&Code` ->
 *     `code_list`). The types are those of blocks.json, types.json and files.json (the map), structs.json (the structs,
 *     their members and parents), stringTypes.json, fileTypes.json, copdef.json (the operands) and the member types of
 *     the game's module: what the extraction and the commands can write;
 *   - a word that only says "something is here" (`func`, `sub`, `unk`, `data`, `label`, `table`, `words`, `bytes`): such a
 *     name has no word of its own; and `chunk`, the block names `npm run new` writes.
 *
 * A name with words of its own that keeps its address (`gv_npc_lisa_text_01D4D0`, `door_script_01A3F0`, as guide 14
 * advises for things that are alike) is a name of its own. Inside a file of files.json core puts the file's name in front
 * (`<file>_code_XXXXXX`): such a name is generated when what follows the file's name is.
 */
import { AUTO_LABEL } from '../lib/asm-index.ts';

/** Kinds every game has: core's own types, and the names a branch target and an unnamed routine get */
export const BUILT_IN_KINDS = ['code', 'loc', 'branch', 'binary', 'unknown', 'filler', 'byte', 'word', 'long', 'address', 'offset', 'header', 'chunk'];
/** Words that only say that something is there: a name of such a word and an address has no word of its own */
export const PLACEHOLDER_KINDS = ['func', 'sub', 'unk', 'data', 'label', 'lbl', 'table', 'words', 'bytes'];

const SHAPE = /^([a-z][a-z0-9_]*)_([0-9A-F]{6})$/;

/** The kinds core writes for a label of `type`: its name as `createTypeName` makes it, and the name of what a pointer type points at */
export function kindsOfType(type: string): string[] {
    let name = type.trim().replace(/\[[0-9A-Fa-f]*\]$/, '').replace(/\([0-9A-Fa-f]*\)$/, '').replaceAll('-', '_').replaceAll(' ', '_').toLowerCase();
    name = name.replace(/^~/, '').replace(/!$/, '').replace(/\$[0-9a-f$]*$/, '');
    let lists = 0;
    while (name.length && '&@%!*^'.includes(name[0])) { if ('&@%!'.includes(name[0])) lists++; name = name.slice(1); }
    if (!/^[a-z][a-z0-9_]*$/.test(name)) return [];
    const base = name === 'branch' ? 'loc' : name;
    return lists ? [base, `${base}${'_list'.repeat(lists)}`] : [base];
}

/** What a game's module and map hold that names a type: see the head of this file */
export interface TypeSources {
    /** Types of the map: blocks.json, types.json, files.json */
    types?: Iterable<string>;
    structs?: Readonly<Record<string, { types?: unknown; parent?: unknown } | undefined>>;
    strings?: Readonly<Record<string, unknown>>;
    fileTypes?: Readonly<Record<string, { struct?: unknown } | undefined>>;
    copdef?: Readonly<Record<string, { parts?: unknown } | undefined>>;
    memberTypes?: Readonly<Record<string, unknown>>;
}

/** Every kind of a game: BUILT_IN_KINDS, PLACEHOLDER_KINDS and the kinds of each of its types */
export function generatedKinds(sources: TypeSources = {}): Set<string> {
    const kinds = new Set<string>([...BUILT_IN_KINDS, ...PLACEHOLDER_KINDS]);
    const add = (type: unknown) => { if (typeof type === 'string') for (const k of kindsOfType(type)) kinds.add(k); };
    for (const t of sources.types ?? []) add(t);
    for (const [name, s] of Object.entries(sources.structs ?? {})) { add(name); if (Array.isArray(s?.types)) s.types.forEach(add); add(s?.parent); }
    for (const name of Object.keys(sources.strings ?? {})) add(name);
    for (const [name, f] of Object.entries(sources.fileTypes ?? {})) { add(name); add(f?.struct); }
    for (const d of Object.values(sources.copdef ?? {})) if (Array.isArray(d?.parts)) d.parts.forEach(add);
    for (const name of Object.keys(sources.memberTypes ?? {})) add(name);
    return kinds;
}

/**
 * Whether a name is generated: `<kind>_XXXXXX` with one of `kinds` (a kind with `_list` after it too), also after the name of
 * one of `files` and `_`. Without kinds, any lower-case prefix (AUTO_LABEL)
 */
export function generatedName(kinds?: ReadonlySet<string>, files: ReadonlySet<string> = new Set()): (name: string) => boolean {
    if (!kinds) return name => AUTO_LABEL.test(name);
    const kind = (prefix: string) => kinds.has(prefix) || kinds.has(prefix.replace(/(?:_list)+$/, ''));
    return name => {
        const m = SHAPE.exec(name);
        if (!m) return false;
        if (kind(m[1])) return true;
        for (let i = m[1].indexOf('_'); i > 0; i = m[1].indexOf('_', i + 1)) if (files.has(name.slice(0, i)) && kind(m[1].slice(i + 1))) return true;
        return false;
    };
}
