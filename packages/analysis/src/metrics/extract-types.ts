/**
 * Where the extract reads a range with another type than the map gives, so that `Mapped` counts what the extract prints
 * (evermore-R17, terranigma-R20, mariokart-F10, terranigma-F11). Two cases, both made by gaia-core while it reads:
 *
 * - A routine inside a data entry of types.json. The extractor reads that entry up to the next label, and a call or a
 *   branch into the bytes after a table made a code label there: from that label on the extract prints code. Without
 *   this, the entry ran to the next entry of types.json or name, and code after it counted as Byte, Word or Binary.
 * - The target of a member type that declares `target` (`ScriptCallBack16` and its `Script`), inside Binary: the
 *   extractor reads it with that type even where nothing in types.json says so. The extract shows the type only in the
 *   generated label (`script_12BF7C`); a target with a name of its own needs its types.json entry, as before.
 *
 * Each range runs from its label to the next label the extract prints, the end of its part or the start of a file.
 */
import { AUTO_LABEL } from '../lib/asm-index.ts';
import type { AsmTree } from '../lib/asm-index.ts';
import { isRawType } from './map.ts';
import type { ExtractType, RomMap } from './map.ts';

const isCodeType = (type: string): boolean => /^Code(?![\w-])/.test(type);
/** The prefix gaia-core gives a generated label of a type (parser.ts, references.ts) */
const labelPrefix = (type: string): string => type.replace(/^[&@*^~%]+/, '').replace(/!$/, '').replaceAll('-', '_').replaceAll(' ', '_').toLowerCase();

/**
 * @param offsets the file offset of a label where its name does not end in it: parts and names of names/*.json
 * @param targetTypes the types that member types read their targets with (`DbMemberType.target`)
 */
export function extractTypes(tree: AsmTree, map: RomMap, offsets: ReadonlyMap<string, number>, targetTypes: Iterable<string>): ExtractType[] {
    const size = map.owner.length, assets = new Set(map.entries.filter(e => e.source === 'file').map(e => e.name));
    const byPrefix = new Map<string, string>();
    for (const type of targetTypes) if (!isRawType(type)) byPrefix.set(labelPrefix(type), type.replace(/^[&@*^~%]+/, '').replace(/!$/, ''));
    const targets = new Set<string>();
    for (const r of tree.refs) if (r.form === 'module') targets.add(r.to);

    const units: { label: string; at: number; code: boolean }[] = [];
    for (const file of tree.files.values()) {
        if (assets.has(file.name)) continue;
        for (const u of file.units) {
            const generated = /_([0-9A-F]{6})$/.exec(u.label), at = offsets.get(u.label) ?? (generated && AUTO_LABEL.test(u.label) ? parseInt(generated[1], 16) : -1);
            if (at >= 0 && at < size) units.push({ label: u.label, at, code: u.kind === 'code' });
        }
    }
    const stops = [...new Set([...units.map(u => u.at), ...map.entries.flatMap(e => e.source === 'part' ? [e.start, e.end] : e.source === 'file' ? e.ranges.map(r => r[0]) : []), size])].sort((a, b) => a - b);
    const nextStop = (at: number) => { let lo = 0, hi = stops.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (stops[mid] <= at) lo = mid + 1; else hi = mid; } return stops[lo] ?? size; };

    const found = new Map<number, ExtractType>();
    for (const u of units) {
        const owner = map.owner[u.at], e = owner ? map.entries[owner - 1] : null;
        if (!e || found.has(u.at)) continue;
        let type: string | null = null;
        // a routine after the data of a types.json entry: the extract ends the entry at its label
        if (u.code && e.source === 'types' && u.at > e.start && !isCodeType(e.type)) type = 'Code';
        // a member type's target inside Binary, read with the target's type: the generated label says which
        else if (!u.code && isRawType(e.type) && targets.has(u.label) && !(e.source === 'types' && u.at === e.start) && AUTO_LABEL.test(u.label)) {
            type = byPrefix.get(u.label.replace(/_[0-9A-F]{6}$/, '')) ?? null;
        }
        if (type !== null) found.set(u.at, { name: u.label, at: u.at, end: nextStop(u.at), type });
    }
    return [...found.values()].sort((a, b) => a.at - b.at);
}
