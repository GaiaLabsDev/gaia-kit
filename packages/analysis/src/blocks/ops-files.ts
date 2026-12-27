// The operations of `blocks` on files.json: to-file, file-tail, file, and the checks of file ranges. Split from blocks-edit.ts (phase 6 of the plan); the command is there.
import { writeFiles } from '../lib/json-layout.ts';
import type { BlocksFile } from './blocks-verify.ts';
import { IDENT, PATH_PART, ensureGroup, groupOf, partOwner } from './blocks-work.ts';
import type { Raw, Work } from './blocks-work.ts';
import { recordNameChange } from './ops-blocks.ts';
import { takePart } from './ops-parts.ts';

/**
 * `base` of a files.json entry, which overrides that of its file type (core guide 10, iog-R5): the address the 16-bit
 * pointers inside the file count from (a ROM-resident sprite set: its own address AND $FFFF). `null` (only where an entry
 * is edited) removes it. `struct` is refused: core extracts a file with the struct of its entry, but the rebuild reads
 * the file as asm only when its file type has one, so such an entry never passes the byte-exact test; `null` removes one.
 * An error, or null when the spec is fine.
 */
function fileOverrideError(spec: Raw, where: string, allowNull: boolean): string | null {
    if ('base' in spec && !(allowNull && spec.base === null) && !(Number.isInteger(spec.base) && (spec.base as number) >= 0 && (spec.base as number) <= 0xFFFFFF))
        return `${where}: 'base' must be an address from 0 to 16777215 (0xFFFFFF)${allowNull ? ' or null' : ''}`;
    if ('struct' in spec && !(allowNull && spec.struct === null))
        return `${where}: 'struct' goes on the file type, not on one file: the rebuild reads a file as asm only when its file type has a struct (core guide 10). Add a file type with the struct (a json operation on fileTypes) and give the file its own 'base'${allowNull ? '; null removes a struct of the entry' : ''}`;
    return null;
}

/** base and struct of an entry for the log: ` base $DA00 struct &sprite-set` */
function overrideText(e: Record<string, any>): string {
    return `${e.base !== undefined ? ` base $${(e.base as number).toString(16).toUpperCase()}` : ''}${e.struct !== undefined ? ` struct ${e.struct}` : ''}`;
}

export function opToFile(w: Work, spec: Raw, where: string, errors: string[], fileNames: Set<string>, fileTypes: Record<string, unknown>): void {
    const part = spec.part, type = spec.type;
    const group = (spec.group ?? 'system') as string, scene = (spec.scene ?? '') as string;
    if (typeof part !== 'string') { errors.push(`${where}: 'part' must be a part name`); return; }
    if (typeof type !== 'string' || !(type in fileTypes)) { errors.push(`${where}: 'type' must be a file type of <db>/fileTypes.json, or one that an earlier json operation adds`); return; }
    if (typeof group !== 'string' || !PATH_PART.test(group) || typeof scene !== 'string' || (scene !== '' && !PATH_PART.test(scene))) { errors.push(`${where}: 'group'/'scene' must be folder names`); return; }
    const bad = fileOverrideError(spec, where, false);
    if (bad) { errors.push(bad); return; }
    const overrides: Record<string, unknown> = 'base' in spec ? { base: spec.base } : {};
    const existing = Object.values(w.files).flatMap(g => Object.values(g)).find(s => part in s);
    if (existing) {
        const e = existing[part];
        if (e.type === type && Object.entries(overrides).every(([k, v]) => e[k] === v)) { w.log.push(`  =to-file  ${part} ${type}${overrideText(e)} (already)`); return; }
        if (e.type === type) { errors.push(`${where}: '${part}' is already a file of type ${type}${overrideText(e) || ' without a base'}: change it with the file operation`); return; }
        errors.push(`${where}: '${part}' is already a file of type ${existing[part].type}`); return;
    }
    const p = takePart(w, part, where, errors);
    if (!p) return;
    // `with`: the part right after it in the next bank (a file the ROM lays across a bank boundary)
    let end = p.end, crossPage = false, q: ReturnType<typeof takePart> = null;
    if (spec.with !== undefined) {
        if (typeof spec.with !== 'string') { errors.push(`${where}: 'with' must be a part name`); return; }
        const owner2 = partOwner(w).get(spec.with);
        if (owner2 === undefined) { errors.push(`${where}: part '${spec.with}' does not exist`); return; }
        const q2 = w.blocks[groupOf(w, owner2)!][owner2].parts[spec.with];
        if (q2.start !== p.end) { errors.push(`${where}: '${spec.with}' (${q2.start}) does not start where '${part}' ends (${p.end})`); return; }
        q = takePart(w, spec.with, where, errors);
        if (!q) return;
        end = q.end; crossPage = (p.start >> 15) !== ((end - 1) >> 15);
        w.joined.add(spec.with);
    }
    ((w.files[group] ??= {})[scene] ??= {})[part] = { start: p.start, end, type, ...overrides, ...(crossPage ? { crossPage: true } : {}) };
    fileNames.add(part);
    w.toFiles.add(part);
    // the note of the part is now that of the file: a part note keyed by a label that no longer exists would be an orphan
    const partNote = w.partNotes.get(part);
    if (partNote !== undefined && w.notes.has(part)) w.log.push(`  !note    ${part} has a part note and a block note: the part note stays, and merge --check lists it; fold it into the block note`);
    else if (partNote !== undefined) { w.notes.set(part, partNote); w.movedPartNotes.add(part); w.log.push(`  note     the part note of ${part} becomes the block note of the file`); }
    // the block note of a block this emptied: a note of a block that no longer exists fails merge --check (brainlord-F11)
    for (const owner of [p.emptied, q?.emptied]) {
        if (owner == null || owner === part || !w.notes.has(owner)) continue;
        const text = w.notes.get(owner)!;
        w.notes.delete(owner);
        if (!w.notes.has(part)) { w.notes.set(part, text); w.log.push(`  note     the block note of ${owner}, now empty and removed, becomes the block note of the file ${part}`); }
        else w.log.push(`  !note    the block note of ${owner}, now empty and removed, is dropped: the file ${part} has a note already. Fold in what it still says: "${text}"`);
    }
    w.log.push(`  to-file  ${part} (${p.start}..${end}) -> files.json ${group}/${scene || '-'} ${type}${overrideText(overrides)}${crossPage ? ' crossPage' : ''}`);
    const dropped = w.database.dropTypes(p.start, end);
    if (dropped) w.log.push(`  types    ${dropped} entr${dropped === 1 ? 'y' : 'ies'} inside ${part} removed: a file has no labels`);
    w.changed = true;
}

export function opFileTail(w: Work, spec: Raw, where: string, errors: string[], fileNames: ReadonlySet<string>): void {
    const { file, at, name, type, block } = spec as Record<string, any>;
    const group = spec.group as string, scene = (spec.scene ?? null) as string | null;
    if (typeof file !== 'string') { errors.push(`${where}: 'file' must be a file name of files.json`); return; }
    if (typeof at !== 'number' || !Number.isInteger(at)) { errors.push(`${where}: 'at' must be an integer file offset`); return; }
    if (typeof name !== 'string' || !IDENT.test(name) || typeof block !== 'string' || !IDENT.test(block)) { errors.push(`${where}: 'name' and 'block' must be valid identifiers`); return; }
    if (typeof type !== 'string') { errors.push(`${where}: 'type' must be a part type`); return; }
    if (typeof group !== 'string') { errors.push(`${where}: 'group' must be a group of blocks.json`); return; }
    const entry = Object.values(w.files).flatMap(g => Object.values(g)).find(sc => file in sc)?.[file];
    if (!entry) { errors.push(`${where}: file '${file}' does not exist`); return; }
    const owner = partOwner(w).get(name);
    if (owner !== undefined) {
        const q = w.blocks[groupOf(w, owner)!][owner].parts[name];
        if (owner === block && q.start === at && entry.end === at) { w.log.push(`  =file-tail ${file} at ${at} (already done)`); return; }
        errors.push(`${where}: '${name}' is already a part`); return;
    }
    if (!(at > entry.start && at < entry.end)) { errors.push(`${where}: 'at' (${at}) must lie strictly inside file '${file}' (${entry.start}..${entry.end})`); return; }
    if (groupOf(w, block) !== null || fileNames.has(block) || fileNames.has(name)) { errors.push(`${where}: '${block}' or '${name}' is already a block or file name`); return; }
    if (!ensureGroup(w, group, spec.createGroup === true, where, errors)) return;
    w.blocks[group][block] = { ...(scene ? { scene } : {}), parts: { [name]: { start: at, end: entry.end, type } } };
    w.log.push(`  file-tail ${file} (${entry.start}..${at}) + ${name} (${at}..${entry.end}) in new block ${group}/${block}`);
    entry.end = at;
    w.binarySplits.set(name, file);
    w.touched.add(group);
    w.changed = true;
}

/** Every files.json entry: name -> [group, scene, entry]. */
export function fileEntries(files: Work['files']): Map<string, [string, string, Record<string, any>]> {
    const m = new Map<string, [string, string, Record<string, any>]>();
    for (const [g, scenes] of Object.entries(files)) for (const [sc, members] of Object.entries(scenes)) for (const [n, e] of Object.entries(members)) m.set(n, [g, sc, e]);
    return m;
}

export function opFile(w: Work, spec: Raw, where: string, errors: string[], fileNames: Set<string>, fileTypes: Record<string, unknown>): void {
    const name = spec.name;
    if (typeof name !== 'string' || !IDENT.test(name)) { errors.push(`${where}: 'name' must be a valid identifier`); return; }
    for (const k of ['start', 'end']) if (k in spec && (!Number.isInteger(spec[k]) || (spec[k] as number) < 0)) { errors.push(`${where}: '${k}' must be a non-negative integer file offset`); return; }
    if ('type' in spec && (typeof spec.type !== 'string' || !(spec.type in fileTypes))) { errors.push(`${where}: 'type' must be a file type of <db>/fileTypes.json, or one that an earlier json operation adds`); return; }
    if ('compressed' in spec && typeof spec.compressed !== 'boolean') { errors.push(`${where}: 'compressed' must be true or false`); return; }
    if ('chain' in spec && spec.chain !== null && (typeof spec.chain !== 'string' || !IDENT.test(spec.chain))) { errors.push(`${where}: 'chain' must be a name (an identifier) or null`); return; }
    if ('upper' in spec && spec.upper !== null && typeof spec.upper !== 'boolean') { errors.push(`${where}: 'upper' must be true, false or null`); return; }
    if ('split' in spec && spec.split !== null && spec.split !== true) { errors.push(`${where}: 'split' must be true or null`); return; }
    if ('sameBank' in spec && spec.sameBank !== null && (typeof spec.sameBank !== 'string' || !IDENT.test(spec.sameBank))) { errors.push(`${where}: 'sameBank' must be the name of a block or file, or null`); return; }
    if ('view' in spec && spec.view !== null && spec.view !== false && typeof (spec.view as Raw | undefined)?.codec !== 'string') { errors.push(`${where}: 'view' must be { "codec": "<name>", ... }, false or null`); return; }
    { const bad = fileOverrideError(spec, where, true); if (bad) { errors.push(bad); return; } }
    if ('group' in spec && (typeof spec.group !== 'string' || !PATH_PART.test(spec.group))) { errors.push(`${where}: 'group' must be a folder name`); return; }
    if ('scene' in spec && (typeof spec.scene !== 'string' || (spec.scene !== '' && !PATH_PART.test(spec.scene)))) { errors.push(`${where}: 'scene' must be a folder name or ""`); return; }
    const found = fileEntries(w.files).get(name);
    if (spec.rename !== undefined) {
        // a new name for a file (blazer-R4): its entry keeps its place; its block note, the text that mentions it and the references follow
        const to = spec.rename;
        if (typeof to !== 'string' || !IDENT.test(to) || Object.keys(spec).some(k => !['op', 'name', 'rename', 'row', 'note'].includes(k))) { errors.push(`${where}: 'rename' must be a valid identifier and comes alone`); return; }
        if (!found) {
            if (fileEntries(w.files).has(to)) { w.log.push(`  =file     ${name} -> ${to} (already done)`); return; }
            errors.push(`${where}: file '${name}' does not exist`); return;
        }
        if (to === name) { w.log.push(`  =file     ${name} (already so)`); return; }
        if (fileNames.has(to) || groupOf(w, to) !== null || partOwner(w).has(to)) { errors.push(`${where}: '${to}' is already the name of a file, block or part`); return; }
        const [g, sc] = found;
        w.files[g][sc] = Object.fromEntries(Object.entries(w.files[g][sc]).map(([k, v]) => [k === name ? to : k, v]));
        fileNames.delete(name); fileNames.add(to);
        if (w.notes.has(name)) { w.notes.set(to, w.notes.get(name)!); w.notes.delete(name); }
        let first = name;
        for (const [o, n] of w.partRenames) if (n === name) first = o;
        w.partRenames.delete(name);
        w.partRenames.set(first, to);
        w.renamedFiles.add(to);
        recordNameChange(w, name, to);
        w.changed = true;
        w.log.push(`  file     ${name} -> ${to}`);
        return;
    }
    if (spec.remove !== undefined) {
        if (spec.remove !== true || Object.keys(spec).some(k => !['op', 'name', 'remove', 'row', 'note'].includes(k))) { errors.push(`${where}: 'remove' must be true and comes alone`); return; }
        if (!found) { w.log.push(`  =file     ${name} (already absent)`); return; }
        const [g, sc] = found;
        delete w.files[g][sc][name];
        if (Object.keys(w.files[g][sc]).length === 0) delete w.files[g][sc];
        if (Object.keys(w.files[g]).length === 0) delete w.files[g];
        fileNames.delete(name);
        w.filesEdited.add(name);
        w.changed = true;
        w.log.push(`  file     ${name} removed (${found[2].start}..${found[2].end} ${found[2].type})`);
        return;
    }
    if (!found) {
        for (const k of ['group', 'start', 'end', 'type']) if (!(k in spec)) { errors.push(`${where}: new file '${name}' needs '${k}'`); return; }
        if (groupOf(w, name) !== null || partOwner(w).has(name)) { errors.push(`${where}: '${name}' is already a block or part name`); return; }
        const entry: Record<string, any> = { start: spec.start, end: spec.end, type: spec.type, ...(spec.compressed === true ? { compressed: true } : {}), ...(typeof spec.upper === 'boolean' ? { upper: spec.upper } : {}), ...(spec.split === true ? { split: true } : {}), ...(typeof spec.chain === 'string' ? { chain: spec.chain } : {}), ...(typeof spec.sameBank === 'string' ? { sameBank: spec.sameBank } : {}), ...('view' in spec && spec.view !== null ? { view: spec.view } : {}), ...(Number.isInteger(spec.base) ? { base: spec.base } : {}) };
        if (entry.start >= entry.end) { errors.push(`${where}: 'start' must be below 'end'`); return; }
        ((w.files[spec.group as string] ??= {})[(spec.scene ?? '') as string] ??= {})[name] = entry;
        fileNames.add(name);
        w.filesEdited.add(name);
        w.changed = true;
        w.log.push(`  file     ${name} added (${entry.start}..${entry.end} ${entry.type}${entry.compressed ? ' compressed' : ''}${overrideText(entry)}) in ${spec.group}/${spec.scene || '-'}`);
        return;
    }
    const [g, sc, entry] = found;
    const old = JSON.stringify(entry);
    const next: Record<string, any> = { ...entry };
    for (const k of ['start', 'end', 'type']) if (k in spec) next[k] = spec[k];
    if (spec.compressed === true) next.compressed = true; else if (spec.compressed === false) delete next.compressed;
    for (const k of ['upper', 'split', 'chain', 'sameBank', 'view', 'base', 'struct']) if (k in spec) { if (spec[k] === null) delete next[k]; else next[k] = spec[k]; }
    if (next.start >= next.end) { errors.push(`${where}: 'start' must be below 'end'`); return; }
    const ng = (spec.group ?? g) as string, nsc = (spec.scene ?? sc) as string;
    if (JSON.stringify(next) === old && ng === g && nsc === sc) { w.log.push(`  =file     ${name} (already so)`); return; }
    // the entry keeps its place among its neighbours, and its keys their order
    if (ng === g && nsc === sc) w.files[g][sc] = Object.fromEntries(Object.entries(w.files[g][sc]).map(([k, v]) => [k, k === name ? next : v]));
    else {
        delete w.files[g][sc][name];
        if (Object.keys(w.files[g][sc]).length === 0) delete w.files[g][sc];
        if (Object.keys(w.files[g]).length === 0) delete w.files[g];
        ((w.files[ng] ??= {})[nsc] ??= {})[name] = next;
    }
    w.filesEdited.add(name);
    w.changed = true;
    const extra = (e: Record<string, any>) => `${e.compressed ? ' compressed' : ''}${e.chain !== undefined ? ` chain ${e.chain}` : ''}${e.upper !== undefined ? ` upper ${e.upper}` : ''}${e.split ? ' split' : ''}${e.sameBank !== undefined ? ` sameBank ${e.sameBank}` : ''}${e.view !== undefined ? ` view ${JSON.stringify(e.view)}` : ''}${overrideText(e)}`;
    w.log.push(`  file     ${name} ${entry.start}..${entry.end} ${entry.type}${extra(entry)} -> ${next.start}..${next.end} ${next.type}${extra(next)}${ng !== g || nsc !== sc ? ` in ${ng}/${nsc || '-'}` : ''}`);
}

/** The ranges a file covers: a split file (`"split": true`) holds only the 32 KiB halves whose bit 15 is that of its start. */
export function fileRanges(e: { start: number; end: number; split?: boolean }): Array<[number, number]> {
    if (!e.split) return [[e.start, e.end]];
    const out: Array<[number, number]> = [];
    for (let s = e.start; s < e.end;) {
        const halfEnd = Math.min(e.end, (s | 0x7FFF) + 1);
        if (((s ^ e.start) & 0x8000) === 0) out.push([s, halfEnd]);
        s = halfEnd;
    }
    return out;
}

/**
 * Chains (files.json `chain`), as core's RomLayout places them: the files of one chain, in the order of their start, lie back to
 * back (in HiROM a chain may also go on from the end of a half of a bank to the same half of the next bank), all with the
 * same `upper`, and in HiROM a file with `upper` starts in that half.
 */
export function chainErrors(files: Work['files'], bankShift: number): string[] {
    const errors: string[] = [];
    const chains = new Map<string, Array<[string, any]>>();
    for (const [n, [, , e]] of fileEntries(files)) if (typeof (e as any).chain === 'string') { const c = chains.get((e as any).chain) ?? []; c.push([n, e]); chains.set((e as any).chain, c); }
    const hi = bankShift === 16;
    for (const [chain, members] of chains) {
        members.sort(([, a], [, b]) => a.start - b.start);
        const uppers = new Set(members.map(([, e]) => e.upper));
        if (uppers.size > 1) errors.push(`chain '${chain}': its files do not share one 'upper' (${[...uppers].map(String).join(', ')})`);
        for (let i = 0; i < members.length; i++) {
            const [n, e] = members[i];
            if (hi && typeof e.upper === 'boolean' && ((e.start & 0x8000) !== 0) !== e.upper) errors.push(`chain '${chain}': file '${n}' (${e.start}..${e.end}) starts in the ${e.upper ? 'lower' : 'upper'} half of a bank, but has upper ${e.upper}`);
            if (i === 0) continue;
            const [pn, p] = members[i - 1];
            const next = p.end === e.start || (hi && (p.end & 0x7FFF) === 0 && e.start === p.end + 0x8000);
            if (!next) errors.push(`chain '${chain}': file '${n}' (${e.start}..${e.end}) does not start where '${pn}' (${p.start}..${p.end}) ends`);
        }
    }
    return errors;
}

/** Overlaps of files with files and of files with parts (validateStructure checks parts against parts). */
export function fileOverlaps(blocks: BlocksFile, files: Work['files']): string[] {
    const spans: Array<{ start: number; end: number; what: string }> = [];
    for (const [n, [, , e]] of fileEntries(files)) if (Number.isInteger(e.start) && Number.isInteger(e.end)) for (const [s, t] of fileRanges(e as any)) spans.push({ start: s, end: t, what: `file '${n}'` });
    for (const members of Object.values(blocks)) for (const [bn, b] of Object.entries<any>(members)) for (const [pn, p] of Object.entries<any>(b.parts ?? {})) spans.push({ start: p.start, end: p.end, what: `part '${pn}' (${bn})` });
    spans.sort((a, b) => a.start - b.start || a.end - b.end);
    const errors: string[] = [];
    let last = spans[0];
    for (let i = 1; i < spans.length; i++) {
        const s = spans[i];
        if (s.start < last.end && (s.what.startsWith('file') || last.what.startsWith('file'))) errors.push(`${last.what} (${last.start}..${last.end}) and ${s.what} (${s.start}..${s.end}) overlap`);
        if (s.end > last.end) last = s;
    }
    return errors;
}

/** files.json in the layout of lib/json-layout.ts: one line per file, keys in the order `original` has them. */
export function serializeFiles(files: Work['files'], original: string): string {
    return writeFiles(files, original);
}
