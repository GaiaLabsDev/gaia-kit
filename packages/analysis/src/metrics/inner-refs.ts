/**
 * References that land inside a raw block (map.ts): a label of the asm, or `label+N`, whose offset is after the start of a
 * `Binary` entry or a bare `Byte` or `Word` array and before its end. The code or data that refers there reads the block as
 * records or as several things, so it is no array of numbers.
 *
 * Two kinds tell different things:
 * - **Fields**: `+N` written on the block's own label (`word_table+2`, `LDA table+3,X`). The code reads a member at N of
 *   a record; the record is longer than N, and how much longer the code says (an `INX` x4, an `ADC #$0004`), not the
 *   offsets. `+2` alone on a Word array is a record of two words or more. `+1` on a `Word` array, read with the same index
 *   register as `+0` in the same unit (`LDA table,Y` and `LDA table+1,Y` in 8-bit mode), is the high byte of the same word,
 *   no field and no reference inside (rs1-F13).
 * - **Inner labels**: a label after the start (`label+N` of it counts as a reference, not as a place). The block holds several things there:
 *   cut it, or it is a list of records. When the distances between them are mostly one size, that size is the likely
 *   length of a record (`stride`).
 */
import type { AsmTree } from '../lib/asm-index.ts';
import type { RawBlock, RomMap } from './map.ts';

export interface InnerReferences extends RawBlock {
    /** References that land inside, and the distinct offsets they land at, from the start of the block */
    refs: number;
    offsets: number;
    /** `+N` on the block's own label: the member offsets a reader uses, ascending, at most FIELDS_MAX */
    fields: number[];
    /** The distance between neighboring offsets of inner labels (the start counts as one) that most have, or null */
    stride: number | null;
}

/** A label, a pointer sign before it, `+N` (hex, also `+$N`) after it */
const TOKEN = /(?<![A-Za-z0-9_.])[&@^*%]?([A-Za-z_][A-Za-z0-9_]*)(?:\.([A-Za-z_][A-Za-z0-9_]*))?(?:\+\$?([0-9A-Fa-f]+))?/g;
/** Share of the distances that must be the same for a stride, and the fewest distances that make one */
const STRIDE_SHARE = 0.6, STRIDE_MIN = 3;
const FIELDS_MAX = 16;

export function strideOf(offsets: readonly number[]): number | null {
    const sorted = [0, ...offsets].sort((a, b) => a - b), counts = new Map<number, number>();
    for (let i = 1; i < sorted.length; i++) { const d = sorted[i] - sorted[i - 1]; counts.set(d, (counts.get(d) ?? 0) + 1); }
    const distances = sorted.length - 1, [best, n] = [...counts].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0] ?? [0, 0];
    return distances >= STRIDE_MIN && n / distances >= STRIDE_SHARE ? best : null;
}

/**
 * `offsets`: label to file offset for labels whose name does not tell it; a generated name (`binary_0A1B2C`) tells it.
 * @param among the blocks to look into, in place of the raw blocks of the map
 * @param guess false: only labels of `offsets` count, not the address a generated name ends with (for files, which hold no labels of the asm)
 */
export function innerReferences(tree: AsmTree, map: RomMap, offsets: ReadonlyMap<string, number>, among: readonly RawBlock[] = map.rawBlocks.filter(b => b.kind !== 'opaque'), guess = true): InnerReferences[] {
    // by the owner of each byte: a raw part can hold typed entries of types.json, whose bytes are not its own
    const blocks = among.map(b => ({ ...b, refs: 0, all: new Set<number>(), field: new Set<number>(), label: new Set<number>() }));
    if (!blocks.length) return [];
    const byEntry = new Map(blocks.map(b => [`${b.name}@${b.at}`, b]));
    const inside = (at: number) => { const o = at >= 0 && at < map.owner.length ? map.owner[at] : 0, e = o ? map.entries[o - 1] : null; return e ? byEntry.get(`${e.name}@${e.start}`) ?? null : null; };
    const offsetOf = (label: string): number | undefined => offsets.get(label) ?? (guess && /_([0-9A-F]{6})$/.test(label) ? parseInt(label.slice(-6), 16) : undefined);
    for (const file of tree.files.values()) for (const unit of file.units) {
        // in a text, words are no labels: only a pointer in a command (`[JMP:&label]`) refers
        const text = /^\s*[^\s\w[<#$&@^*%!-]/.test(unit.body[0].slice(unit.label.length));
        // rs1-F13: `label+1,Y` on a Word array is its high byte when the unit also reads `label,Y`: first the `label,index` it reads at +0
        const atZero = new Set<string>(), hits: { b: typeof blocks[number]; at: number; base: number; n: number; key: string | null }[] = [];
        unit.body.forEach((raw, i) => {
            // the label of the line itself is no reference, nor is a comment
            const line = (i === 0 ? raw.slice(unit.label.length) : raw.replace(/^\s+\w+:/, '')).replace(/;.*$/, '');
            for (const m of line.matchAll(TOKEN)) {
                if (text && !/^[&@^*%]/.test(m[0])) continue;
                const label = m[2] ?? m[1];
                if (!tree.labels.has(label) && !offsets.has(label)) continue;
                const base = offsetOf(label);
                if (base === undefined) continue;
                const n = m[3] ? parseInt(m[3], 16) : 0, at = base + n, index = /^\s*,\s*([XYS])\b/i.exec(line.slice(m.index + m[0].length))?.[1].toUpperCase();
                const key = index === undefined ? null : `${label}\n${index}`;
                if (key !== null && !n) atZero.add(key);
                const b = inside(at);
                if (b && at !== b.at) hits.push({ b, at, base, n, key });
            }
        });
        for (const { b, at, base, n, key } of hits) {
            if (n === 1 && base === b.at && key !== null && atZero.has(key) && /^Word(?![\w-])/.test(b.type)) continue;
            b.refs++; b.all.add(at - b.at);
            // +N on a label inside is a member of the record there: it says nothing of where records start
            if (base === b.at) b.field.add(at - b.at); else if (!n) b.label.add(at - b.at);
        }
    }
    return blocks.filter(b => b.refs).map(({ all, field, label, ...b }) => ({ ...b, offsets: all.size, fields: [...field].sort((x, y) => x - y).slice(0, FIELDS_MAX), stride: strideOf([...label]) }))
        .sort((a, b) => b.refs - a.refs || b.bytes - a.bytes);
}
