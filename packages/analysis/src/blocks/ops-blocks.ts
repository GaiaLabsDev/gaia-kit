// The operations of `blocks` on whole blocks: merge, move-part, rename, set, set-parts, type, add-block. Split from blocks-edit.ts (phase 6 of the plan); the command is there.
import { TYPE_NAME } from './database-edit.ts';
import { DIRECT_KEYS, IDENT, applyProps, ensureGroup, groupOf, partOwner, strList } from './blocks-work.ts';
import type { Raw, Work } from './blocks-work.ts';
import { renameGenerated } from './ops-parts.ts';

export function opSet(w: Work, spec: Raw, where: string, errors: string[], warnings: string[]): void {
    const given = ['block', 'blocks', 'part', 'parts'].filter(k => spec[k] !== undefined);
    if (given.length !== 1) { errors.push(`${where}: give one of 'block', 'blocks', 'part' or 'parts'`); return; }
    if (given[0].startsWith('part')) { opSetParts(w, spec, where, errors); return; }
    const names = spec.blocks !== undefined ? strList(spec.blocks) : typeof spec.block === 'string' ? [spec.block] : null;
    if (names === null) { errors.push(`${where}: give 'block' (a name) or 'blocks' (a list of names)`); return; }
    if (!['scene', 'group', 'order', 'movable', 'base', 'origin', ...DIRECT_KEYS].some(k => k in spec)) { errors.push(`${where}: nothing to set (scene, group, order, movable, base, origin, direct, index or indexY)`); return; }
    if ('group' in spec && !ensureGroup(w, spec.group as string, spec.createGroup === true, where, errors)) return;
    for (const name of names) {
        const g = groupOf(w, name);
        if (g === null) { errors.push(`${where}: block '${name}' does not exist`); continue; }
        const block = w.blocks[g][name];
        const before = JSON.stringify(block);
        const probe: any = { ...block };
        applyProps(probe, spec, where, errors);
        let newGroup = g;
        if ('group' in spec && spec.group !== g) newGroup = spec.group as string;
        if (JSON.stringify(probe) === before && newGroup === g) { w.log.push(`  =set      ${name} (unchanged)`); continue; }
        if (probe.movable === true && block.movable !== true && w.transforms[name]?.length) warnings.push(`${where}: '${name}' has transforms.json rules`);
        w.blocks[g][name] = probe;
        if (newGroup !== g) {
            delete w.blocks[g][name];
            w.blocks[newGroup][name] = probe;
            w.touched.add(newGroup);
        }
        w.touched.add(g);
        w.changed = true;
        if (DIRECT_KEYS.some(k => JSON.stringify(block[k]) !== JSON.stringify(probe[k]))) markDirect(w, Object.keys(probe.parts));
        const diff = ['scene', 'order', 'movable', 'base', 'origin', ...DIRECT_KEYS].filter(k => JSON.stringify(block[k]) !== JSON.stringify(probe[k])).map(k => `${k} ${block[k] === undefined ? '-' : JSON.stringify(block[k])} -> ${probe[k] === undefined ? '-' : JSON.stringify(probe[k])}`);
        if (newGroup !== g) diff.unshift(`group ${g} -> ${newGroup}`);
        w.log.push(`  set      ${name}: ${diff.join(', ')}`);
    }
}

/** The text of these parts changes with their direct page settings; the rebuild proves the bytes stay the same. */
export function markDirect(w: Work, parts: string[]): void {
    for (const p of parts) w.retyped.add(p);
}

/** `set` on parts: only `direct`, `index`, `indexY`. */
export function opSetParts(w: Work, spec: Raw, where: string, errors: string[]): void {
    const names = spec.parts !== undefined ? strList(spec.parts) : typeof spec.part === 'string' ? [spec.part] : null;
    if (names === null) { errors.push(`${where}: give 'part' (a name) or 'parts' (a list of names)`); return; }
    const other = ['scene', 'group', 'order', 'movable', 'base', 'origin', 'createGroup'].filter(k => k in spec);
    if (other.length) { errors.push(`${where}: only direct, index and indexY can be set on parts (not ${other.join(', ')})`); return; }
    if (!DIRECT_KEYS.some(k => k in spec)) { errors.push(`${where}: nothing to set (direct, index or indexY)`); return; }
    const owner = partOwner(w);
    for (const name of names) {
        const blockName = owner.get(name);
        if (blockName === undefined) { errors.push(`${where}: part '${name}' does not exist`); continue; }
        const g = groupOf(w, blockName)!;
        const part = w.blocks[g][blockName].parts[name];
        const probe: any = { ...part };
        applyProps(probe, spec, where, errors);
        const diff = DIRECT_KEYS.filter(k => JSON.stringify(part[k]) !== JSON.stringify(probe[k]));
        if (!diff.length) { w.log.push(`  =set      ${blockName}.${name} (unchanged)`); continue; }
        // keep start, end, type first, as the file has them
        const ordered: any = {};
        for (const k of Object.keys(part)) if (!DIRECT_KEYS.includes(k)) ordered[k] = part[k];
        for (const k of DIRECT_KEYS) if (probe[k] !== undefined) ordered[k] = probe[k];
        w.blocks[g][blockName].parts[name] = ordered;
        markDirect(w, [name]);
        w.touched.add(g);
        w.changed = true;
        w.log.push(`  set      ${blockName}.${name}: ${diff.map(k => `${k} ${part[k] === undefined ? '-' : JSON.stringify(part[k])} -> ${probe[k] === undefined ? '-' : JSON.stringify(probe[k])}`).join(', ')}`);
    }
}

export function opRename(w: Work, spec: Raw, where: string, errors: string[], fileNames: ReadonlySet<string>): void {
    const from = spec.block, to = spec.to;
    if (typeof from !== 'string' || typeof to !== 'string') { errors.push(`${where}: 'block' and 'to' must be names`); return; }
    if (!IDENT.test(to)) { errors.push(`${where}: '${to}' is not a valid identifier`); return; }
    const g = groupOf(w, from);
    if (g === null) {
        if (groupOf(w, to) !== null) { w.log.push(`  =rename   ${from} -> ${to} (already done)`); return; }
        errors.push(`${where}: block '${from}' does not exist`); return;
    }
    if (from === to) { errors.push(`${where}: block and 'to' are both '${from}'`); return; }
    if (groupOf(w, to) !== null) { errors.push(`${where}: a block named '${to}' already exists`); return; }
    // a block may take the name of its only part (as gaia-core reads a one-part block written without `parts`)
    const partHolder = partOwner(w).get(to);
    if (partHolder !== undefined && !(partHolder === from && Object.keys(w.blocks[g][from].parts).length === 1)) {
        errors.push(`${where}: '${to}' is already the name of a part${partHolder === from ? ` of '${from}', which has other parts too` : ''}`); return;
    }
    if (fileNames.has(to)) { errors.push(`${where}: '${to}' is the name of a file in files.json`); return; }
    const members = w.blocks[g];
    const rebuilt: Record<string, any> = {};
    for (const [k, v] of Object.entries(members)) rebuilt[k === from ? to : k] = v;
    w.blocks[g] = rebuilt;
    if (w.transforms[from] !== undefined) { w.transforms[to] = w.transforms[from]; delete w.transforms[from]; }
    if (w.notes.has(from)) { w.notes.set(to, w.notes.get(from)!); w.notes.delete(from); }
    recordNameChange(w, from, to);
    w.changed = true;
    w.log.push(`  rename   ${from} -> ${to}`);
}

/** Text that names `from` (a renamed block, or a block a merge absorbed) must name `to`; chains collapse (A -> B, B -> C gives A -> C). */
export function recordNameChange(w: Work, from: string, to: string): void {
    for (const [o, n] of w.renames) if (n === from) w.renames.set(o, to);
    w.renames.set(from, to);
    // an `origin` that names the block follows it (terranigma-R10)
    for (const members of Object.values(w.blocks)) for (const b of Object.values(members) as Array<{ origin?: string }>) if (b?.origin === from) b.origin = to;
}

export function opMerge(w: Work, spec: Raw, where: string, errors: string[], warnings: string[], fileNames: ReadonlySet<string>): void {
    const names = strList(spec.blocks);
    const into = spec.into;
    if (names === null || names.length < 2 || new Set(names).size !== names.length) { errors.push(`${where}: 'blocks' must list at least two different block names`); return; }
    if (typeof into !== 'string' || !IDENT.test(into)) { errors.push(`${where}: 'into' must be a block name (one of 'blocks' or a new name)`); return; }
    if (spec.notes !== undefined && spec.notes !== 'join') { errors.push(`${where}: 'notes' can only be "join"`); return; }
    const groups = names.map(n => groupOf(w, n));
    const missing = names.filter((_, i) => groups[i] === null);
    if (missing.length) { errors.push(`${where}: block(s) not found: ${missing.join(', ')} (a merge cannot be applied twice)`); return; }
    if (!names.includes(into)) {
        if (groupOf(w, into) !== null) { errors.push(`${where}: a block named '${into}' already exists and is not in 'blocks'`); return; }
        if (partOwner(w).has(into)) { errors.push(`${where}: '${into}' is already the name of a part`); return; }
        if (fileNames.has(into)) { errors.push(`${where}: '${into}' is the name of a file in files.json`); return; }
    }
    const defs = names.map((n, i) => w.blocks[groups[i]!][n]);

    // properties: the blocks agree, or the op decides
    const result: any = {};
    const propKeys = new Set<string>(defs.flatMap(d => Object.keys(d).filter(k => k !== 'parts')));
    for (const key of propKeys) {
        const values = defs.map(d => (d[key] === undefined ? undefined : JSON.stringify(d[key])));
        if (new Set(values).size > 1 && !(key in spec)) {
            errors.push(`${where}: the blocks disagree on '${key}' (${names.map((n, i) => `${n}=${values[i] ?? '-'}`).join(', ')}); set it in the op`);
            continue;
        }
        if (defs[0][key] !== undefined) result[key] = defs[0][key];
        else { const d = defs.find(x => x[key] !== undefined); if (d) result[key] = d[key]; }
    }
    applyProps(result, spec, where, errors);
    let group = groups[0]!;
    if ('group' in spec) {
        if (!ensureGroup(w, spec.group as string, spec.createGroup === true, where, errors)) return;
        group = spec.group as string;
    } else if (new Set(groups).size > 1) {
        errors.push(`${where}: the blocks are in different groups (${[...new Set(groups)].join(', ')}); set 'group' in the op`);
    }
    if (errors.length) return;

    // notes and transforms
    const noted = names.filter(n => w.notes.has(n));
    let note: string | undefined;
    if (noted.length > 1 && spec.notes !== 'join') { errors.push(`${where}: ${noted.length} of the blocks have a block note (${noted.join(', ')}); give "notes": "join" or combine them first with npm run merge`); return; }
    if (noted.length) note = noted.map(n => w.notes.get(n)!).join('\n\n');
    const rules = names.flatMap(n => (Array.isArray(w.transforms[n]) ? w.transforms[n] : []));
    if (rules.length) warnings.push(`${where}: ${rules.length} transforms.json rule(s) of the merged blocks now apply to the whole new block`);

    // apply
    const parts: Record<string, any> = {};
    for (const d of defs) Object.assign(parts, d.parts);
    const sorted = Object.fromEntries(Object.entries(parts).sort((a, b) => (a[1].order ?? a[1].start) - (b[1].order ?? b[1].start)));
    for (let i = 0; i < names.length; i++) {
        delete w.blocks[groups[i]!][names[i]];
        w.touched.add(groups[i]!);
        delete w.transforms[names[i]];
        w.notes.delete(names[i]);
        if (names[i] !== into) recordNameChange(w, names[i], into);
    }
    w.blocks[group][into] = { ...result, parts: sorted };
    w.touched.add(group);
    if (rules.length) w.transforms[into] = rules;
    if (note !== undefined) w.notes.set(into, note);
    w.changed = true;
    w.log.push(`  merge    ${names.join(' + ')} -> ${into} (${Object.keys(parts).length} parts, group ${group})`);
}

export function opMovePart(w: Work, spec: Raw, where: string, errors: string[], warnings: string[], fileNames: ReadonlySet<string>): void {
    const parts = spec.parts !== undefined ? strList(spec.parts) : typeof spec.part === 'string' ? [spec.part] : null;
    if ((spec.parts !== undefined) === (spec.part !== undefined) || parts === null) { errors.push(`${where}: give 'part' (a name) or 'parts' (a list of names)`); return; }
    const to = spec.to;
    if (typeof to !== 'string' || !IDENT.test(to)) { errors.push(`${where}: 'to' must be a block name`); return; }
    if (spec.from !== undefined && typeof spec.from !== 'string') { errors.push(`${where}: 'from' must be a block name`); return; }
    const owners = partOwner(w);
    for (const p of parts) if (!owners.has(p)) { errors.push(`${where}: part '${p}' does not exist`); return; }
    if (spec.from !== undefined) for (const p of parts) if (owners.get(p) !== spec.from && owners.get(p) !== to) { errors.push(`${where}: part '${p}' is in '${owners.get(p)}', not in '${spec.from}'`); return; }
    if (parts.every(p => owners.get(p) === to)) { w.log.push(`  =move     ${parts.join(', ')} -> ${to} (already done)`); return; }
    if (parts.some(p => owners.get(p) === to)) { errors.push(`${where}: some of the parts are already in '${to}' and some are not`); return; }

    let dg = groupOf(w, to);
    let created = false;
    if (dg === null) {
        const c = spec.create;
        if (c === undefined || typeof c !== 'object' || c === null || Array.isArray(c)) { errors.push(`${where}: block '${to}' does not exist (add "create": { "group": ... } to make it)`); return; }
        const cr = c as Raw;
        for (const k of Object.keys(cr)) if (!['group', 'scene', 'order', 'movable', 'createGroup'].includes(k)) { errors.push(`${where}: unknown key '${k}' in 'create'`); return; }
        if (typeof cr.group !== 'string') { errors.push(`${where}: 'create' needs a 'group'`); return; }
        // the new block may take the name of the one part it gets
        if ((owners.has(to) && !(parts.length === 1 && parts[0] === to)) || fileNames.has(to)) { errors.push(`${where}: '${to}' is already the name of a part or a file`); return; }
        if (!ensureGroup(w, cr.group, cr.createGroup === true, where, errors)) return;
        const fresh: any = {};
        applyProps(fresh, cr, where, errors);
        if (errors.length) return;
        fresh.parts = {};
        w.blocks[cr.group][to] = fresh;
        dg = cr.group;
        created = true;
    }
    const dest = w.blocks[dg][to];
    const sources = new Map<string, string[]>();
    for (const p of parts) { const s = owners.get(p)!; sources.set(s, [...(sources.get(s) ?? []), p]); }
    for (const [s, moved] of sources) {
        if (moved.length >= Object.keys(w.blocks[groupOf(w, s)!][s].parts).length) {
            errors.push(`${where}: moving ${moved.join(', ')} would leave '${s}' without parts (merge the blocks instead)`);
            if (created) delete w.blocks[dg][to];
            return;
        }
        if (w.transforms[s]?.length) warnings.push(`${where}: '${s}' has transforms.json rules and loses part(s)`);
    }
    if (w.transforms[to]?.length) warnings.push(`${where}: '${to}' has transforms.json rules and gains part(s)`);
    for (const p of parts) {
        const s = owners.get(p)!;
        const sg = groupOf(w, s)!;
        dest.parts[p] = w.blocks[sg][s].parts[p];
        delete w.blocks[sg][s].parts[p];
        w.touched.add(sg);
    }
    dest.parts = Object.fromEntries(Object.entries<any>(dest.parts).sort((a, b) => (a[1].order ?? a[1].start) - (b[1].order ?? b[1].start)));
    w.touched.add(dg);
    w.changed = true;
    w.log.push(`  move     ${parts.join(', ')} -> ${to}${created ? ' (new block)' : ''} from ${[...sources.keys()].join(', ')}`);
}

export function opType(w: Work, spec: Raw, where: string, errors: string[]): void {
    const part = spec.part, type = spec.type;
    if (typeof part !== 'string') { errors.push(`${where}: 'part' must be a part name`); return; }
    if (typeof type !== 'string' || !TYPE_NAME.test(type)) { errors.push(`${where}: 'type' must be a type name`); return; }
    const owner = partOwner(w).get(part);
    if (owner === undefined) { errors.push(`${where}: part '${part}' does not exist`); return; }
    const group = groupOf(w, owner)!;
    const p = w.blocks[group][owner].parts[part];
    if (p.type === type) { if (!renameGenerated(w, group, owner, part)) w.log.push(`  =type     ${part} ${type} (already)`); return; }
    w.log.push(`  type     ${part} ${p.type} -> ${type}`);
    const oldType = p.type;
    if (spec.labels !== undefined && spec.labels !== 'new') { errors.push(`${where}: 'labels' must be "new"`); return; }
    p.type = type;
    w.retyped.add(part);
    if (spec.labels === 'new') w.labelsMayAppear = true;
    w.touched.add(group);
    w.changed = true;
    const renamed = renameGenerated(w, group, owner, part, oldType);
    if (renamed) w.retyped.add(renamed);
}

/** `generated-names`: every part named `binary_X`, `code_X` or `loc_X` that has another type takes the generated name of its type */
export function opGeneratedNames(w: Work): void {
    // a block of one part is renamed with its part, which is the only one that can change its key: take the list first
    const parts = Object.entries(w.blocks).flatMap(([group, blocks]) => Object.entries(blocks).flatMap(([owner, block]) => Object.keys(block.parts).map(part => [group, owner, part])));
    const n = parts.filter(([group, owner, part]) => renameGenerated(w, group, owner, part)).length;
    w.log.push(`  names    ${n} part(s) took the generated name of their type`);
}

export function opAddBlock(w: Work, spec: Raw, where: string, errors: string[], fileNames: ReadonlySet<string>): void {
    const block = spec.block, group = spec.group, parts = spec.parts;
    if (typeof block !== 'string' || !IDENT.test(block)) { errors.push(`${where}: 'block' must be a valid identifier`); return; }
    if (typeof group !== 'string') { errors.push(`${where}: 'group' must be a group of blocks.json`); return; }
    if (parts === null || typeof parts !== 'object' || Array.isArray(parts) || Object.keys(parts).length === 0) { errors.push(`${where}: 'parts' must be an object of one or more parts`); return; }
    const owners = partOwner(w);
    const existing = groupOf(w, block);
    if (existing !== null) {
        const have = w.blocks[existing][block].parts;
        if (JSON.stringify(have) === JSON.stringify(parts)) { w.log.push(`  =add-block ${block} (already)`); return; }
        errors.push(`${where}: block '${block}' already exists`); return;
    }
    if (fileNames.has(block) || owners.has(block) && !(block in (parts as Raw))) { errors.push(`${where}: '${block}' is already a part or file name`); return; }
    const out: Record<string, any> = {};
    for (const [pn, p] of Object.entries(parts as Record<string, any>)) {
        if (!IDENT.test(pn)) { errors.push(`${where}: part '${pn}' is not a valid identifier`); return; }
        if (owners.has(pn) || fileNames.has(pn) || groupOf(w, pn) !== null && pn !== block) { errors.push(`${where}: '${pn}' is already a block, part or file name`); return; }
        if (p === null || typeof p !== 'object' || !Number.isInteger(p.start) || !Number.isInteger(p.end) || p.start >= p.end || typeof p.type !== 'string') { errors.push(`${where}: part '${pn}' needs integer 'start' < 'end' and a 'type'`); return; }
        if (Object.keys(p).some(k => !['start', 'end', 'type', 'order', ...DIRECT_KEYS].includes(k))) { errors.push(`${where}: part '${pn}' takes only start, end, type, order, ${DIRECT_KEYS.join(', ')}`); return; }
        out[pn] = { ...p };
    }
    if (!ensureGroup(w, group, spec.createGroup === true, where, errors)) return;
    const b: Record<string, any> = { parts: out };
    applyProps(b, spec, where, errors);
    w.blocks[group][block] = b;
    for (const pn of Object.keys(out)) w.addedParts.add(pn);
    w.touched.add(group);
    w.changed = true;
    w.log.push(`  add-block ${group}/${block}: ${Object.entries(out).map(([n, p]) => `${n} (${p.start}..${p.end} ${p.type})`).join(', ')}`);
}
