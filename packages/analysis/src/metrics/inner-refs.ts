/**
 * References that land inside a raw block (map.ts): a label of the asm, or `label+N`, whose offset is after the start of a
 * `Binary` entry or a bare `Byte` or `Word` array and before its end. The code or data that refers there reads the block as
 * records, so it is no array of numbers: cut it at those offsets, or give it the struct its reader uses. When the distances
 * between the offsets are mostly one size, that size is the likely length of a record (`stride`).
 */
import type { AsmTree } from '../lib/asm-index.ts';
import type { RawBlock, RomMap } from './map.ts';

export interface InnerReferences extends RawBlock {
    /** References that land inside, and the distinct offsets they land at, from the start of the block */
    refs: number;
    offsets: number;
    /** The distance between neighboring offsets (the start counts as one) that most of them have, or null */
    stride: number | null;
}

/** A label, a pointer sign before it, `+N` (hex, also `+$N`) after it */
const TOKEN = /(?<![A-Za-z0-9_.])[&@^*%]?([A-Za-z_][A-Za-z0-9_]*)(?:\.([A-Za-z_][A-Za-z0-9_]*))?(?:\+\$?([0-9A-Fa-f]+))?/g;
/** Share of the distances that must be the same for a stride, and the fewest distances that make one */
const STRIDE_SHARE = 0.6, STRIDE_MIN = 3;

export function strideOf(offsets: readonly number[]): number | null {
    const sorted = [0, ...offsets].sort((a, b) => a - b), counts = new Map<number, number>();
    for (let i = 1; i < sorted.length; i++) { const d = sorted[i] - sorted[i - 1]; counts.set(d, (counts.get(d) ?? 0) + 1); }
    const distances = sorted.length - 1, [best, n] = [...counts].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0] ?? [0, 0];
    return distances >= STRIDE_MIN && n / distances >= STRIDE_SHARE ? best : null;
}

/** `offsets`: label to file offset for labels whose name does not tell it; a generated name (`binary_0A1B2C`) tells it */
export function innerReferences(tree: AsmTree, map: RomMap, offsets: ReadonlyMap<string, number>): InnerReferences[] {
    // by the owner of each byte: a raw part can hold typed entries of types.json, whose bytes are not its own
    const blocks = map.rawBlocks.filter(b => b.kind !== 'opaque').map(b => ({ ...b, refs: 0, at_: new Set<number>() }));
    if (!blocks.length) return [];
    const byEntry = new Map(blocks.map(b => [`${b.name}@${b.at}`, b]));
    const inside = (at: number) => { const o = at >= 0 && at < map.owner.length ? map.owner[at] : 0, e = o ? map.entries[o - 1] : null; return e ? byEntry.get(`${e.name}@${e.start}`) ?? null : null; };
    const offsetOf = (label: string): number | undefined => offsets.get(label) ?? (/_([0-9A-F]{6})$/.test(label) ? parseInt(label.slice(-6), 16) : undefined);
    for (const file of tree.files.values()) for (const unit of file.units) {
        // in a text, words are no labels: only a pointer in a command (`[JMP:&label]`) refers
        const text = /^\s*[^\s\w[<#$&@^*%!-]/.test(unit.body[0].slice(unit.label.length));
        unit.body.forEach((raw, i) => {
            // the label of the line itself is no reference, nor is a comment
            const line = (i === 0 ? raw.slice(unit.label.length) : raw.replace(/^\s+\w+:/, '')).replace(/;.*$/, '');
            for (const m of line.matchAll(TOKEN)) {
                if (text && !/^[&@^*%]/.test(m[0])) continue;
                const label = m[2] ?? m[1];
                if (!tree.labels.has(label) && !offsets.has(label)) continue;
                const base = offsetOf(label);
                if (base === undefined) continue;
                const at = base + (m[3] ? parseInt(m[3], 16) : 0), b = inside(at);
                if (!b || at === b.at) continue;
                b.refs++; b.at_.add(at - b.at);
            }
        });
    }
    return blocks.filter(b => b.refs).map(({ at_, ...b }) => ({ ...b, offsets: at_.size, stride: strideOf([...at_]) }))
        .sort((a, b) => b.refs - a.refs || b.bytes - a.bytes);
}
