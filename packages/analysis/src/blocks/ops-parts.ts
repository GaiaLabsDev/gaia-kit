// The operations of `blocks` on parts: split-part, join-parts, part. Split from blocks-edit.ts (phase 6 of the plan); the command is there.
import { TYPE_NAME } from './database-edit.ts';
import { IDENT, groupOf, partOwner } from './blocks-work.ts';
import type { Raw, Work } from './blocks-work.ts';
import { opMovePart, recordNameChange } from './ops-blocks.ts';

/** The name core gives a label of a type at offset X: `<type>_X`, as the extraction writes it (`actor-header` -> `actor_header`) */
export const generatedPrefix = (type: string): string => type.replaceAll('-', '_').replace(/!$/, '').toLowerCase();

/**
 * A part whose name is the generated name of another type than its own, X its start, takes the generated name of its type:
 * `binary_X` typed Code becomes `code_X` (terranigma-R8), `binary_X` typed Text `text_X` (terranigma-R14). Generated
 * are `binary_`, `code_`, `loc_` and the prefix of `oldType`, the type a `type` operation replaced; `loc_X` stays for Code.
 * Its references, its part note and the text that mentions it follow; a name of its own (names/) stays. Returns the new name.
 */
export function renameGenerated(w: Work, group: string, owner: string, part: string, oldType?: string): string | undefined {
    const block = w.blocks[group][owner], p = block.parts[part];
    const m = /^([a-z][a-z0-9_]*)_([0-9A-F]{6})$/.exec(part);
    if (!m || parseInt(m[2], 16) !== p.start) return undefined;
    const prefix = generatedPrefix(p.type);
    if (!/^[a-z][a-z0-9_]*$/.test(prefix) || m[1] === prefix || (m[1] === 'loc' && prefix === 'code')) return undefined;
    if (!['binary', 'code', 'loc'].includes(m[1]) && (oldType === undefined || m[1] !== generatedPrefix(oldType))) return undefined;
    const to = `${prefix}_${m[2]}`;
    if (partOwner(w).has(to) || groupOf(w, to) !== null || Object.values(w.files).some(s => Object.values(s).some(f => to in f))) { w.log.push(`  =name    ${part} keeps its name: ${to} is taken`); return undefined; }
    block.parts = Object.fromEntries(Object.entries(block.parts).map(([k, v]) => [k === part ? to : k, v]));
    if (owner === part && Object.keys(block.parts).length === 1) { w.blocks[group] = Object.fromEntries(Object.entries(w.blocks[group]).map(([k, v]) => [k === owner ? to : k, v])); recordNameChange(w, owner, to); }
    let first = part;
    for (const [o, n] of w.partRenames) if (n === part) first = o;
    w.partRenames.delete(part);
    w.partRenames.set(first, to);
    w.touched.add(group);
    w.changed = true;
    w.log.push(`  name     ${part} -> ${to} (the generated name of a ${p.type} part)`);
    return to;
}

/** Takes a Binary part out of its block for a file. The block keeps the parts on both sides of the hole: gaia-core places
 *  each run of adjacent parts at its original place in the byte-exact test, and the normal build packs them together.
 *  `emptied`: the block, when this was its last part and it is removed. */
export function takePart(w: Work, part: string, where: string, errors: string[]): { start: number; end: number; group: string; emptied: string | null } | null {
    const owner = partOwner(w).get(part);
    if (owner === undefined) { errors.push(`${where}: part '${part}' does not exist`); return null; }
    const g = groupOf(w, owner)!;
    const block = w.blocks[g][owner];
    const p = block.parts[part];
    if (p.type !== 'Binary') { errors.push(`${where}: part '${part}' is ${p.type}; only a Binary part becomes a file`); return null; }
    delete block.parts[part];
    const emptied = Object.keys(block.parts).length === 0 ? owner : null;
    if (emptied !== null) { delete w.blocks[g][owner]; w.log.push(`  block    ${owner} is now empty and removed`); }
    w.touched.add(g);
    return { start: p.start, end: p.end, group: g, emptied };
}

export function opSplitPart(w: Work, spec: Raw, where: string, errors: string[], warnings: string[], fileNames: ReadonlySet<string>): void {
    const part = spec.part, name = spec.name, at = spec.at;
    if (typeof part !== 'string') { errors.push(`${where}: 'part' must be a part name`); return; }
    if (typeof name !== 'string' || !IDENT.test(name)) { errors.push(`${where}: 'name' must be a valid identifier (the label at 'at')`); return; }
    if (typeof at !== 'number' || !Number.isInteger(at)) { errors.push(`${where}: 'at' must be an integer file offset`); return; }
    if (spec.create !== undefined && spec.to === undefined) { errors.push(`${where}: 'create' needs 'to'`); return; }
    if (spec.to !== undefined && (typeof spec.to !== 'string' || !IDENT.test(spec.to))) { errors.push(`${where}: 'to' must be a block name`); return; }
    const owners = partOwner(w);
    const owner = owners.get(part);
    if (owner === undefined) { errors.push(`${where}: part '${part}' does not exist`); return; }
    const group = groupOf(w, owner)!;
    const block = w.blocks[group][owner];
    const p = block.parts[part];
    // an offset in the name that is not 'at' is a slip, such as hex 0ECCD5 for 970005 (0ECD15): it may be another label (terranigma-R5)
    const named = /^[a-z][a-z0-9_]*_([0-9A-F]{6})$/.exec(name);
    if (named && parseInt(named[1], 16) !== at) warnings.push(`${where}: '${name}' names offset ${named[1]} (${parseInt(named[1], 16)}), but 'at' is ${at} (${at.toString(16).toUpperCase().padStart(6, '0')}): check both`);
    const existing = owners.get(name);
    if (existing !== undefined) {
        const q = w.blocks[groupOf(w, existing)!][existing].parts[name];
        if (q.start === at && p.end === at) w.log.push(`  =split    ${part} at ${at} -> ${name} (already done)`);
        else { errors.push(`${where}: '${name}' is already a part (${q.start}..${q.end}) and does not start at ${at}`); return; }
    } else {
        if (groupOf(w, name) !== null) { errors.push(`${where}: '${name}' is already the name of a block`); return; }
        if (fileNames.has(name)) { errors.push(`${where}: '${name}' is the name of a file in files.json`); return; }
        if (!(at > p.start && at < p.end)) { errors.push(`${where}: 'at' (${at}) must lie strictly inside part '${part}' (${p.start}..${p.end})`); return; }
        const second = { ...p, start: at };
        p.end = at;
        block.parts[name] = second;
        if (p.type !== 'Code') w.binarySplits.set(name, part);
        block.parts = Object.fromEntries(Object.entries<any>(block.parts).sort((a, b) => (a[1].order ?? a[1].start) - (b[1].order ?? b[1].start)));
        if (w.transforms[owner]?.length) warnings.push(`${where}: '${owner}' has transforms.json rules and now has one more part`);
        w.touched.add(group);
        w.changed = true;
        w.log.push(`  split    ${part} (${p.start}..${at}) + ${name} (${at}..${second.end}) in ${owner}`);
    }
    // a rewrite from the cut keeps printing the references to the new part as the old one plus a distance (rs1-R17)
    const rewrite = w.database.now('rewrites')[String(at)];
    if (typeof rewrite === 'number') warnings.push(`${where}: rewrites.json writes a reference to ${at} as the label at ${rewrite} + ${(at - rewrite).toString(16).toUpperCase()}, so references to '${name}' do not print its name: add { "op": "rewrites", "set": { "${at}": null } } to the spec unless the code indexes the other table from there`);
    if (spec.to !== undefined) opMovePart(w, { op: 'move-part', part: name, to: spec.to, ...(spec.create !== undefined ? { create: spec.create } : {}) }, where, errors, warnings, fileNames);
}

/**
 *   { "op": "join-parts", "part": "binary_009A07", "with": "code_00A08D", "type": "Code" }
 *       Folds the part `with` (which must start where `part` ends, in the same block) into `part`, and optionally retypes
 *       the result. For a cut in the wrong place (an instruction that runs over the end of a part). The label of `with`
 *       may disappear; the check is that the byte-exact test still passes. Not re-appliable.
 */
export function opJoinParts(w: Work, spec: Raw, where: string, errors: string[]): void {
    const part = spec.part, other = spec.with;
    if (typeof part !== 'string' || typeof other !== 'string') { errors.push(`${where}: 'part' and 'with' must be part names`); return; }
    const owners = partOwner(w);
    const owner = owners.get(part);
    if (owner === undefined) { errors.push(`${where}: part '${part}' does not exist`); return; }
    if (owners.get(other) !== owner) { errors.push(`${where}: '${other}' is not a part of block '${owner}'`); return; }
    const group = groupOf(w, owner)!;
    const block = w.blocks[group][owner];
    const p = block.parts[part], q = block.parts[other];
    if (q.start !== p.end) { errors.push(`${where}: '${other}' (${q.start}) does not start where '${part}' ends (${p.end})`); return; }
    p.end = q.end;
    delete block.parts[other];
    if (typeof spec.type === 'string') p.type = spec.type;
    w.retyped.add(part);
    w.joined.add(other);
    w.labelsMayAppear = true;
    w.touched.add(group);
    w.changed = true;
    w.log.push(`  join     ${part} + ${other} -> ${part} (${p.start}..${p.end}) ${p.type}`);
}

export function opPart(w: Work, spec: Raw, where: string, errors: string[], warnings: string[], fileNames: ReadonlySet<string>): void {
    const part = spec.part;
    if (typeof part !== 'string') { errors.push(`${where}: 'part' must be a part name`); return; }
    for (const k of ['start', 'end']) if (k in spec && (!Number.isInteger(spec[k]) || (spec[k] as number) < 0)) { errors.push(`${where}: '${k}' must be a non-negative integer file offset`); return; }
    if ('type' in spec && (typeof spec.type !== 'string' || !TYPE_NAME.test(spec.type))) { errors.push(`${where}: 'type' must be a type name`); return; }
    if (spec.create !== undefined && spec.to === undefined) { errors.push(`${where}: 'create' needs 'to'`); return; }
    const owner = partOwner(w).get(part);
    if (spec.remove !== undefined) {
        if (spec.remove !== true || Object.keys(spec).some(k => !['op', 'part', 'remove', 'row', 'note'].includes(k))) { errors.push(`${where}: 'remove' must be true and comes alone`); return; }
        if (owner === undefined) { w.log.push(`  =part     ${part} (already absent)`); return; }
        const g = groupOf(w, owner)!;
        const block = w.blocks[g][owner];
        const p = block.parts[part];
        delete block.parts[part];
        if (Object.keys(block.parts).length === 0) {
            delete w.blocks[g][owner];
            if (w.notes.has(owner)) warnings.push(`${where}: block '${owner}' is removed with its last part; its block note stays: move what it still says with a \`merge\` spec, then \`merge --check\` lists it for \`--prune\``);
            w.log.push(`  block    ${owner} is now empty and removed`);
        }
        w.partsEdited.add(part);
        w.touched.add(g);
        w.changed = true;
        w.log.push(`  part     ${part} removed (${p.start}..${p.end} ${p.type ?? ''}) from ${owner}`);
        return;
    }
    if (owner === undefined) { errors.push(`${where}: part '${part}' does not exist`); return; }
    if (!('start' in spec || 'end' in spec || 'type' in spec || 'to' in spec)) { errors.push(`${where}: give 'start', 'end', 'type', 'to' or 'remove'`); return; }
    const g = groupOf(w, owner)!;
    const p = w.blocks[g][owner].parts[part];
    const next = { start: (spec.start ?? p.start) as number, end: (spec.end ?? p.end) as number, type: (spec.type ?? p.type) as string | undefined };
    if (next.start >= next.end) { errors.push(`${where}: 'start' must be below 'end' (${next.start}..${next.end})`); return; }
    if (next.start !== p.start || next.end !== p.end || next.type !== p.type) {
        w.log.push(`  part     ${part} ${p.start}..${p.end} ${p.type ?? ''} -> ${next.start}..${next.end} ${next.type ?? ''}`);
        p.start = next.start; p.end = next.end;
        if (next.type !== undefined) p.type = next.type;
        const block = w.blocks[g][owner];
        block.parts = Object.fromEntries(Object.entries<any>(block.parts).sort((a, b) => (a[1].order ?? a[1].start) - (b[1].order ?? b[1].start)));
        w.partsEdited.add(part);
        w.touched.add(g);
        w.changed = true;
    } else if (spec.to === undefined) w.log.push(`  =part     ${part} (already so)`);
    if (spec.to !== undefined) opMovePart(w, { op: 'move-part', part, to: spec.to, ...(spec.create !== undefined ? { create: spec.create } : {}) }, where, errors, warnings, fileNames);
}
