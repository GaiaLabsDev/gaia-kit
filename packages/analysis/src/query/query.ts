/**
 * `show` and `refs`: read-only questions to the extract of a region (User decision 2026-12-30, plans/query-commands-plan.md).
 *
 * `show <target>` prints the part that holds a place: its block, its notes and its lines. `refs <target>` lists who refers
 * to it: linked references of the extract, lines that use a RAM name or address and, with `--raw`, places in the ROM
 * that may point at it but are not linked yet. A target is a label (`FadeIn`, `block.FadeIn`), a file offset (`0x01A2B3`),
 * a CPU address (`03:8426`), a range of file offsets (`01A000-01A100`), or RAM (`!name`, `$0312`, `7E:0312`).
 * Both read the kept extract, as `get_gaia_asm` of GaiaMesen does, and warn when it is older than the map.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Project } from '../project.ts';
import { loadAsmTree } from '../lib/asm-index.ts';
import type { AsmFile, AsmTree, AsmUnit } from '../lib/asm-index.ts';
import { extractAgeWarning } from '../lib/extract-age.ts';
import { addressing } from '../blocks/blocks-verify.ts';
import type { MemoryMode } from '../project.ts';
import { loadNotes } from '../audit/audit.ts';

export interface QueryPart { name: string; block: string; start: number; end: number; type: string }

/** One instruction or data line of the extract with the file offset of its `; {offset}` tag */
interface Placed { file: AsmFile; unit: AsmUnit; line: number }

export interface QueryIndex {
    tree: AsmTree;
    memoryMode: MemoryMode;
    /** label -> file offset, from blocks.json, names/*.json and the offset in a generated name */
    offsets: Map<string, number>;
    parts: QueryPart[];
    /** file offset -> the line whose tag holds it */
    tags: Map<number, Placed>;
    /** `!name value` of every file of the extract */
    defines: Map<string, number>;
    /** RAM address -> name, from mnemonics.json */
    ramNames: Map<number, string>;
    blockNotes: Record<string, string>;
    partNotes: Record<string, string>;
}

export type Target =
    | { kind: 'label'; text: string; label: string }
    | { kind: 'rom'; text: string; start: number; end: number }
    | { kind: 'ram'; text: string; value: number; name: string | null };

const TAG = /;\s*\{(\d+)\}/;
const hex = (n: number, digits = 6) => n.toString(16).toUpperCase().padStart(digits, '0');
const readJson = (path: string): Record<string, any> => existsSync(path) ? JSON.parse(readFileSync(path, 'utf-8').replace(/^\uFEFF/, '')) : {};

/** The extract and the map of a region, as the queries need them */
export function indexFor(project: Project, tree: AsmTree = loadAsmTree(project.extractedDir)): QueryIndex {
    const parts: QueryPart[] = [], offsets = new Map<string, number>();
    for (const blocks of Object.values(readJson(join(project.dbDir, 'blocks.json')))) for (const [block, b] of Object.entries<any>(blocks)) {
        for (const [name, p] of Object.entries<any>(b.parts ?? { [block]: b })) {
            if (typeof p?.start !== 'number') continue;
            parts.push({ name, block, start: p.start, end: p.end, type: p.type ?? 'Binary' });
            offsets.set(name, p.start);
        }
    }
    parts.sort((a, b) => a.start - b.start);
    if (existsSync(project.namesDir)) for (const f of readdirSync(project.namesDir)) if (f.endsWith('.json')) {
        for (const [at, name] of Object.entries<string>(readJson(join(project.namesDir, f)))) offsets.set(name, Number(at));
    }
    const ramNames = new Map<number, string>();
    for (const [at, name] of Object.entries<string>(readJson(join(project.dbDir, 'mnemonics.json')))) ramNames.set(Number(at), name);
    return buildIndex(tree, { memoryMode: project.memoryMode, parts, offsets, ramNames, blockNotes: loadNotes(project, 'blockNotes'), partNotes: loadNotes(project, 'partNotes') });
}

/** The index from an extract and what the map says of it; `offsets` gets the offsets of generated names too */
export function buildIndex(tree: AsmTree, map: Pick<QueryIndex, 'memoryMode' | 'parts' | 'offsets' | 'ramNames' | 'blockNotes' | 'partNotes'>): QueryIndex {
    const { offsets } = map;
    const tags = new Map<number, Placed>(), defines = new Map<string, number>();
    for (const file of tree.files.values()) {
        for (const [name, v] of file.defines ?? []) defines.set(name, v);
        for (const unit of file.units) for (const [line, text] of unit.body.entries()) {
            const m = TAG.exec(text);
            if (m) tags.set(Number(m[1]), { file, unit, line });
        }
    }
    for (const label of tree.labels.keys()) { const m = /_([0-9A-F]{6})$/.exec(label); if (m && !offsets.has(label)) offsets.set(label, parseInt(m[1], 16)); }
    return { ...map, tree, parts: [...map.parts].sort((a, b) => a.start - b.start), tags, defines };
}

/** The part that holds a file offset, or null */
export function partAt(index: QueryIndex, at: number): QueryPart | null {
    let lo = 0, hi = index.parts.length - 1;
    while (lo <= hi) { const mid = (lo + hi) >> 1, p = index.parts[mid]; if (at < p.start) hi = mid - 1; else if (at >= p.end) lo = mid + 1; else return p; }
    return null;
}


/** What a target text names, or an error that says why it names nothing */
export function parseTarget(index: QueryIndex, text: string): Target | { error: string } {
    const t = text.trim(), { fileOffset } = addressing(index.memoryMode);
    const range = /^(?:0x)?([0-9A-Fa-f]{1,7})-(?:0x)?([0-9A-Fa-f]{1,7})$/.exec(t);
    if (range) {
        const [start, end] = [parseInt(range[1], 16), parseInt(range[2], 16)];
        return end > start ? { kind: 'rom', text: t, start, end } : { error: `${t}: the end of a range comes after its start` };
    }
    const cpu = /^\$?([0-9A-Fa-f]{2}):?([0-9A-Fa-f]{4})$/.exec(t.includes(':') ? t : '');
    if (cpu) {
        const v = (parseInt(cpu[1], 16) << 16) | parseInt(cpu[2], 16), at = fileOffset(v);
        if (at >= 0) return { kind: 'rom', text: t, start: at, end: at + 1 };
        const low = v >> 16 === 0x7E || v >> 16 === 0x7F ? v : v & 0xFFFF;
        return { kind: 'ram', text: t, value: low, name: index.ramNames.get(low) ?? null };
    }
    const ram = /^\$([0-9A-Fa-f]{2}|[0-9A-Fa-f]{4}|[0-9A-Fa-f]{6})$/.exec(t);
    if (ram) { const v = parseInt(ram[1], 16); return { kind: 'ram', text: t, value: v, name: index.ramNames.get(v) ?? null }; }
    const define = /^!?([A-Za-z_]\w*)$/.exec(t);
    if (define && (t.startsWith('!') || !index.tree.labels.has(define[1]))) {
        const v = index.defines.get(define[1]) ?? [...index.ramNames].find(([, n]) => n === define[1])?.[0];
        if (v !== undefined) return { kind: 'ram', text: t, value: v, name: define[1] };
        if (t.startsWith('!')) return { error: `${t}: no file of the extract defines !${define[1]}, and mnemonics.json does not name it` };
    }
    const label = t.includes('.') ? t.slice(t.lastIndexOf('.') + 1) : t;
    if (index.tree.labels.has(label) || index.offsets.has(label)) return { kind: 'label', text: t, label };
    const offset = /^(?:0x)?([0-9A-Fa-f]{4,7})$/.exec(t);
    if (offset && (t.startsWith('0x') || /[0-9]/.test(t))) { const at = parseInt(offset[1], 16); return { kind: 'rom', text: t, start: at, end: at + 1 }; }
    return { error: `${t}: no label, offset, CPU address or RAM name of this region` };
}

/** Where a place is in the extract: the unit, and the line of the place (-1 for the label line) */
interface Found { file: AsmFile; unit: AsmUnit; line: number; part: QueryPart | null; label: string }

function findUnit(tree: AsmTree, label: string): { file: AsmFile; unit: AsmUnit } | null {
    const info = tree.labels.get(label);
    if (!info) return null;
    const file = tree.files.get(info.file), unit = file?.units.find(u => u.label === info.top);
    return file && unit ? { file, unit } : null;
}

/** The unit of a label or offset, or a sentence that says why the extract does not show it */
export function locate(index: QueryIndex, target: Target): Found | string {
    const { longAddress } = addressing(index.memoryMode);
    if (target.kind === 'ram') return `${target.text} is RAM: refs ${target.text} lists the lines that use it`;
    if (target.kind === 'label') {
        const found = findUnit(index.tree, target.label);
        const at = index.offsets.get(target.label);
        if (!found) {
            const part = at === undefined ? null : partAt(index, at);
            return `${target.label} is not in the extract${part ? `: it lies in ${part.name} (${part.type}, ${hex(part.start)}-${hex(part.end)})` : ''}. Is the extract older than the map?`;
        }
        const line = found.unit.label === target.label ? -1 : found.unit.body.findIndex(l => new RegExp(`^\\s*${target.label}:`).test(l));
        return { ...found, line, part: at === undefined ? null : partAt(index, at), label: target.label };
    }
    const at = target.start, exact = index.tags.get(at), part = partAt(index, at);
    if (exact) return { file: exact.file, unit: exact.unit, line: exact.line, part, label: exact.unit.label };
    if (!part) return `${hex(at)} ($${longAddress(at)}) lies in no part of blocks.json`;
    const found = findUnit(index.tree, part.name);
    if (!found) return `${hex(at)} ($${longAddress(at)}) lies in ${part.name} (${part.type}, ${hex(part.start)}-${hex(part.end)}), which the extract shows as no unit${part.type === 'Binary' ? ': it is Binary, nobody has looked at it yet' : ''}`;
    // the last tagged line at or before the offset
    let line = -1, best = -1;
    for (const [i, text] of found.unit.body.entries()) { const m = TAG.exec(text); if (m && Number(m[1]) <= at && Number(m[1]) > best) { best = Number(m[1]); line = i; } }
    return { ...found, line, part, label: found.unit.label };
}

const stripComment = (line: string) => line.replace(/\s*;.*$/, '');

export interface ShowOptions { bare?: boolean; lines?: number; refs?: boolean }

/** The lines `show` prints for one target */
export function showLines(index: QueryIndex, target: Target, options: ShowOptions = {}): string[] {
    const found = locate(index, target);
    if (typeof found === 'string') return [found];
    const { file, unit, line, part } = found, { longAddress } = addressing(index.memoryMode);
    const start = index.offsets.get(unit.label);
    const out = [`${unit.label} (${unit.kind}) in ${file.rel}${start !== undefined ? `, at ${hex(start)} ($${longAddress(start)})` : ''}${part ? `; part ${part.name}, ${part.type}, ${hex(part.start)}-${hex(part.end)}` : ''}`];
    if (target.kind !== 'label' || target.label !== unit.label) out.push(`  ${target.text} is ${line >= 0 ? `line ${line + 1} of it, marked >` : 'its label'}`);
    const blockNote = index.blockNotes[file.name];
    if (blockNote && file.units[0] === unit) out.push(`Block note: ${blockNote}`);
    const partNote = index.partNotes[unit.label] ?? unit.leading.map(l => l.replace(/^;\s?/, '')).join(' ');
    out.push(partNote ? `Part note: ${partNote}` : 'Part note: none');
    let body = unit.body.map((l, i) => `${i === line ? '>' : ' '} ${options.bare ? stripComment(l) : l}`);
    if (options.lines !== undefined && body.length > options.lines) {
        const from = line > options.lines - 4 ? Math.max(0, line - Math.floor(options.lines / 2)) : 0;
        const kept = body.slice(from, from + options.lines);
        body = [...(from ? [`  ... ${from} line(s) before`] : []), ...kept, ...(from + options.lines < body.length ? [`  ... ${body.length - from - options.lines} more line(s): --lines=${body.length}`] : [])];
    }
    out.push(...body);
    if (options.refs) {
        const mine = new Set([unit.label, ...unit.subLabels]);
        const callers = index.tree.refs.filter(r => mine.has(r.to) && !mine.has(r.fromLabel)), callees = index.tree.refs.filter(r => r.fromLabel === unit.label && !mine.has(r.to));
        const names = (list: string[]) => { const u = [...new Set(list)]; return `${u.length}${u.length ? `: ${u.slice(0, 5).join(', ')}${u.length > 5 ? ', ...' : ''}` : ''}`; };
        out.push(`Referred to from ${names(callers.map(r => r.fromLabel))}`, `Refers to ${names(callees.map(r => r.to))}`);
    }
    return out;
}

/** The lines of a unit that mention a label, for its references */
function linesOf(index: QueryIndex, fromLabel: string, to: string): string[] {
    const found = findUnit(index.tree, fromLabel);
    const word = new RegExp(`(?<![A-Za-z0-9_])${to}(?![A-Za-z0-9_])`);
    return found?.unit.body.filter(l => word.test(l) && !new RegExp(`^\\s*${to}:`).test(l)).map(l => l.trim()) ?? [];
}

const WRITES = new Set(['STA', 'STX', 'STY', 'STZ']), MODIFIES = new Set(['INC', 'DEC', 'ASL', 'LSR', 'ROL', 'ROR', 'TSB', 'TRB']);
const OPERAND = /^\s+([A-Z]{3})\b\s*([^;]*?)\s*(?:;.*)?$/;
const FLOW = new Set(['JSR', 'JSL', 'JMP', 'JML', 'BRA', 'BRL', 'BEQ', 'BNE', 'BCC', 'BCS', 'BMI', 'BPL', 'BVC', 'BVS', 'PER', 'PEA', 'COP', 'BRK', 'MVN', 'MVP', 'REP', 'SEP']);

/** Whether an instruction line uses RAM `value` (or a name for it), and how: read, write or both */
export function ramUse(line: string, value: number, names: ReadonlySet<string>, defines: ReadonlyMap<string, number>): 'read' | 'write' | 'read-write' | null {
    const m = OPERAND.exec(line);
    if (!m || FLOW.has(m[1]) || !m[2] || m[2].startsWith('#')) return null;
    const core = m[2].replace(/[()[\]]/g, '').split(',')[0].trim();
    let hit = false;
    const number = /^\$([0-9A-F]{2}|[0-9A-F]{4}|[0-9A-F]{6})$/.exec(core);
    if (number) { const v = parseInt(number[1], 16); hit = v === value || (v > 0xFFFF && (v & 0xFFFF) === value) || (value > 0xFFFF && (value & 0xFFFF) === v && v >= 0x100); }
    else {
        const name = /^\$?([A-Za-z_]\w*)(?:\+([0-9A-Fa-f]+))?$/.exec(core);
        if (name) { const v = defines.get(name[1]) ?? (names.has(name[1]) ? value : undefined); hit = v !== undefined && v + (name[2] ? parseInt(name[2], 16) : 0) === value; }
    }
    if (!hit) return null;
    return WRITES.has(m[1]) ? 'write' : MODIFIES.has(m[1]) ? 'read-write' : 'read';
}

export interface RefsOptions { raw?: boolean; rom?: Uint8Array | null; top?: number }
export interface RawHit { at: number; how: string; part: string | null }

/** Places in the ROM and the code that may point into [start, end) but are not linked: candidates to read */
export function rawCandidates(index: QueryIndex, start: number, end: number, rom: Uint8Array | null): RawHit[] {
    const { fileOffset } = addressing(index.memoryMode), hits: RawHit[] = [];
    // a value must land on a place: the range's start, a label, or an instruction or data line of the extract.
    // In a range the extract shows no line of (Binary), every byte is a place
    const places = new Set<number>([start]);
    for (const at of index.offsets.values()) if (at >= start && at < end) places.add(at);
    for (const at of index.tags.keys()) if (at >= start && at < end) places.add(at);
    const anywhere = ![...index.tags.keys()].some(at => at >= start && at < end) && end - start > 1;
    const inRange = (v: number) => { const at = fileOffset(v); return at >= start && at < end && (anywhere || places.has(at)); };
    const skip = /code|gfx|graphic|tile|sprite|sound|audio|sample|brr|spc|music|song/i;
    if (rom) for (let at = 0; at + 3 <= rom.length; at++) {
        const v = rom[at] | (rom[at + 1] << 8) | (rom[at + 2] << 16);
        if (v >> 16 === 0 || !inRange(v)) continue;
        const part = partAt(index, at);
        if (part && skip.test(part.type)) continue;
        if (at >= start && at < end) continue;
        hits.push({ at, how: `24-bit $${hex(v)}`, part: part?.name ?? null });
    }
    // LDA #word ... LDA #bank in code, with plain numbers: a pointer that is no label yet
    for (const file of index.tree.files.values()) for (const unit of file.units) {
        const body = unit.body;
        for (const [i, line] of body.entries()) {
            const word = /^\s+LD[AXY]\s+#\$([0-9A-F]{4})\b/.exec(line);
            if (!word) continue;
            for (const next of body.slice(i + 1, i + 7)) {
                const bank = /^\s+LD[AXY]\s+#\$([0-9A-F]{2})\b/.exec(next);
                if (!bank) continue;
                const v = (parseInt(bank[1], 16) << 16) | parseInt(word[1], 16);
                if (inRange(v)) { const tag = TAG.exec(line); hits.push({ at: tag ? Number(tag[1]) : -1, how: `LDA #word, #bank $${hex(v)} in ${unit.label}`, part: unit.label }); }
                break;
            }
        }
    }
    return hits;
}

/** The lines `refs` prints for one target */
export function refsLines(index: QueryIndex, target: Target, options: RefsOptions = {}): string[] {
    const top = options.top ?? 50, out: string[] = [];
    const more = (n: number) => n > top ? [`  ... ${n - top} more: --top=${n}`] : [];
    if (target.kind === 'ram') {
        const names = new Set([...(target.name ? [target.name] : []), ...[...index.defines].filter(([, v]) => v === target.value).map(([n]) => n)]);
        const ramName = index.ramNames.get(target.value);
        if (ramName) names.add(ramName);
        const hits: string[] = [];
        for (const file of index.tree.files.values()) for (const unit of file.units) for (const line of unit.body) {
            const use = ramUse(line, target.value, names, index.defines);
            if (use) hits.push(`  ${use.padEnd(10)} ${unit.label.padEnd(28)} ${line.trim()}`);
        }
        out.push(`${target.text}: RAM $${hex(target.value, target.value > 0xFFFF ? 6 : 4)}${names.size ? ` (${[...names].join(', ')})` : ''}, used by ${hits.length} line(s)`, ...hits.slice(0, top), ...more(hits.length));
        return out;
    }
    const labels = new Set<string>();
    if (target.kind === 'label') labels.add(target.label);
    else for (const [label, at] of index.offsets) if (at >= target.start && at < target.end) labels.add(label);
    if (target.kind === 'rom' && target.end - target.start === 1) {
        const found = locate(index, target);
        if (typeof found !== 'string') { const at = index.offsets.get(found.label); if (at === target.start) labels.add(found.label); }
    }
    const inside = (label: string) => { const at = index.offsets.get(label); return target.kind === 'rom' && at !== undefined && at >= target.start && at < target.end; };
    const refs = index.tree.refs.filter(r => labels.has(r.to) && r.fromLabel !== r.to && !inside(r.fromLabel)), rows: string[] = [], seen = new Set<string>();
    for (const r of refs) {
        const key = `${r.fromLabel} ${r.to}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const lines = linesOf(index, r.fromLabel, r.to);
        for (const line of lines.length ? lines : ['']) rows.push(`  ${r.form.padEnd(6)} ${r.fromLabel.padEnd(28)} ${r.toFile === r.fileName ? '' : `(${r.fileName}) `}${line}`);
    }
    out.push(`${target.text}: ${labels.size ? `${[...labels].slice(0, 8).join(', ')}${labels.size > 8 ? `, ... (${labels.size} labels)` : ''}` : 'no label here'}, ${rows.length} linked reference(s) from ${seen.size} place(s)`);
    out.push(...rows.slice(0, top), ...more(rows.length));
    if (options.raw) {
        const [start, end] = target.kind === 'rom' ? [target.start, target.end] : (() => { const at = index.offsets.get(target.label) ?? -1; return [at, at + 1]; })();
        if (start < 0) out.push('Raw: the offset of this label is not known');
        else {
            const hits = rawCandidates(index, start, end, options.rom ?? null);
            out.push(`Raw candidates, not linked: ${hits.length}${options.rom ? '' : ' (the ROM was not read: only LDA #word, #bank in code)'}. A value can match by chance: read each place before you link it`);
            for (const h of hits.slice(0, top)) out.push(`  ${h.at >= 0 ? hex(h.at) : '      '} ${h.how}${h.part ? ` in ${h.part}` : ''}`);
            out.push(...more(hits.length));
        }
    }
    return out;
}

/** Runs `show` or `refs` on a project: prints, and returns whether every target named something */
export function runQuery(project: Project, command: 'show' | 'refs', targets: string[], options: ShowOptions & RefsOptions & { json?: boolean }): boolean {
    const tree = loadAsmTree(project.extractedDir);
    if (tree.files.size === 0) { console.error(`${project.extracted}/ has no .asm files: run ${project.commands.extractTagged}`); return false; }
    const warning = extractAgeWarning(project, command);
    if (warning) console.error(warning);
    const index = indexFor(project, tree);
    let rom: Uint8Array | null = null;
    if (command === 'refs' && options.raw) { try { rom = new Uint8Array(readFileSync(project.romPath())); } catch { console.error('! The ROM could not be read: raw candidates come only from the code'); } }
    let ok = true;
    const results: Array<{ target: string; lines: string[] }> = [];
    for (const text of targets) {
        const target = parseTarget(index, text);
        if ('error' in target) { ok = false; results.push({ target: text, lines: [target.error] }); continue; }
        const lines = command === 'show' ? showLines(index, target, options) : refsLines(index, target, { ...options, rom });
        if (command === 'show' && typeof locate(index, target) === 'string') ok = false;
        results.push({ target: text, lines });
    }
    if (options.json) console.log(JSON.stringify(results));
    else console.log(results.map(r => r.lines.join('\n')).join('\n\n'));
    return ok;
}
