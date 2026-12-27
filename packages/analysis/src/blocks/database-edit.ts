/**
 * The database operations of `blocks`: `types`, `overrides` and `copdef` change how the extractor reads the ROM, so they
 * go through the same scratch extract, rebuild and byte-exact test as a regroup, and can be combined with one in a single
 * spec (a new COP layout together with the parts its operands now fill, say).
 *
 *   { "op": "types", "set": { "1234": "Binary", "5678": null } }
 *       `<db>/types.json`: the type of the label at a file offset (decimal). `null` removes the entry.
 *   { "op": "overrides", "set": { "1234": { "M": 1, "X": 0 }, "5678": null } }
 *       `<db>/overrides.json`: the processor state at a file offset (`M`, `X`, `B`, ...), the whole entry; `null` removes it.
 *   { "op": "copdef", "set": { "Cop09": { "id": 9, "parts": ["Word", "&Code"] }, "Cop7F": null } }
 *       `<db>/copdef.json`: one COP command by name, the whole entry, checked by gaia-core's CopDef. `null` removes it.
 *       A region that takes its copdef from the region it extends edits it there.
 *   { "op": "rewrites", "set": { "575459": 575426, "5678": null } }
 *       `<db>/rewrites.json`: a reference to the first offset is written as the label at the second plus the distance
 *       (`&loc_08C7C2+21`), for a pointer into the middle of an instruction, a table or a file. The second offset must
 *       have a label.
 *   { "op": "labels", "set": { "34587": "$3", "33888": "" } }
 *       `<db>/labels.json`: the operand text written for the instruction at a file offset (a bank number, `^label`, ...).
 *
 * Every entry is re-appliable. The text of the code may change anywhere these settings reach, so the checks are: the
 * normal build assembles, the byte-exact test passes after the change, and no label with a name of its own (one that
 * does not end in its file offset, like `code_0A1B2C`) disappears.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DbGameRomModule } from '@gaialabs/core';
import type { Project } from '../project.ts';
import { writeCopdef } from '../lib/json-layout.ts';

export const DATABASE_OPS = ['types', 'overrides', 'copdef', 'rewrites', 'labels'] as const;
export type DatabaseFile = (typeof DATABASE_OPS)[number];

type Raw = Record<string, unknown>;
const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
const OFFSET = /^(0|[1-9][0-9]*)$/;
/** A type: pointer or soft marker, name, a size in parentheses, a bank suffix (`&Code$2`, `&Code$$`, `&unk21$*B`: gaia-core
 *  drops the `*`), `!` for raw. */
export const TYPE_NAME = /^[&@~]?[A-Za-z_][\w<>-]*(\([0-9A-Fa-f]+\))?(\$[0-9A-Fa-f$*]*)?!?$/;

interface FileEdit {
    path: string;
    /** The file as it is, `{}` when there is none */
    text: string;
    exists: boolean;
    /** key -> new value, null = remove; in the order the spec gives them */
    set: Map<string, unknown>;
}

export class DatabaseEdits {
    private readonly edits = new Map<DatabaseFile, FileEdit>();
    private readonly project: Project;
    private readonly db: DbGameRomModule;
    constructor(project: Project, db: DbGameRomModule) { this.project = project; this.db = db; }

    /** The keys a spec sets in one file (not those it removes), in its order */
    setKeys(name: DatabaseFile): string[] { return [...(this.edits.get(name)?.set ?? new Map()).entries()].filter(([, v]) => v !== null).map(([k]) => k); }

    get size(): number { return [...this.edits.values()].reduce((n, e) => n + e.set.size, 0); }

    /** Entries that `dropTypes` removed. They had no effect any more, so they do not count as a change of how the ROM is read */
    idle = 0;

    /** Removes the types.json entries in a range that becomes a file: a file has no labels, so they would stay for nothing. */
    dropTypes(start: number, end: number): number {
        const inside = Object.keys(this.after('types') ?? this.current('types')).filter(k => Number(k) >= start && Number(k) < end);
        const edit = this.file('types');
        for (const k of inside) { if (!edit.set.has(k)) this.idle++; edit.set.set(k, null); }
        return inside.length;
    }

    private file(name: DatabaseFile): FileEdit {
        let edit = this.edits.get(name);
        if (!edit) {
            const path = join(this.project.dbDir, `${name}.json`), exists = existsSync(path);
            edit = { path, exists, text: exists ? readFileSync(path, 'utf-8') : '{}\n', set: new Map() };
            this.edits.set(name, edit);
        }
        return edit;
    }

    /** Applies one `types` / `overrides` / `copdef` operation; returns the log lines. */
    apply(spec: Raw, where: string, errors: string[]): string[] {
        const name = spec.op as DatabaseFile, set = spec.set;
        if (set === null || typeof set !== 'object' || Array.isArray(set) || Object.keys(set).length === 0) { errors.push(`${where}: 'set' must be an object with one or more entries`); return []; }
        const edit = this.file(name);
        if (name === 'copdef' && !edit.exists && Object.keys(this.db.copdef ?? {}).length > 0) {
            errors.push(`${where}: region '${this.project.region}' has no copdef.json of its own; it takes the copdef of the region it extends, so edit it there`);
            return [];
        }
        const current = this.current(name);
        const log: string[] = [];
        let same = 0;
        for (const [key, value] of Object.entries(set as Raw)) {
            const bad = this.invalid(name, key, value);
            if (bad) { errors.push(`${where}: ${name} '${key}': ${bad}`); continue; }
            if (JSON.stringify(current[key] ?? null) === JSON.stringify(value)) { same++; continue; }
            edit.set.set(key, value);
            log.push(`  ${name.padEnd(9)} ${key}: ${current[key] === undefined ? '(none)' : JSON.stringify(current[key])} -> ${value === null ? '(removed)' : JSON.stringify(value)}`);
        }
        if (same) log.push(`  =${name.padEnd(8)} ${same} entr${same === 1 ? 'y' : 'ies'} already so`);
        return log;
    }

    private invalid(name: DatabaseFile, key: string, value: unknown): string | null {
        if (name === 'copdef') {
            // an entry that exists keeps its name, whatever it is (`"59"` of a copdef brought over by its hex id: robotrek-R1)
            if (!IDENT.test(key) && !(key in this.current(name))) return 'the name must be an identifier';
            if (value === null) return null;
            if (typeof value !== 'object' || Array.isArray(value)) return 'must be an object or null';
            try { new this.project.core.CopDef({ ...(value as object), name: key }); } catch (e) { return e instanceof Error ? e.message : String(e); }
            return null;
        }
        if (!OFFSET.test(key)) return 'the key must be a decimal file offset';
        if (value === null) return null;
        if (name === 'types') return typeof value === 'string' && TYPE_NAME.test(value) ? null : 'must be a type name or null';
        if (name === 'rewrites') return Number.isInteger(value) && (value as number) >= 0 ? (value === Number(key) ? 'must name another offset' : null) : 'must be the decimal file offset of a label, or null';
        if (name === 'labels') return typeof value === 'string' ? null : 'must be the operand text (a string) or null';
        if (typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length === 0) return 'must be an object such as { "M": 1, "X": 1 } or null';
        // recordX / recordY: the record of records.json that the register points at there
        return Object.entries(value as Raw).every(([k, v]) => k === 'recordX' || k === 'recordY' ? typeof v === 'string' && IDENT.test(v) : Number.isInteger(v)) ? null : 'every value must be an integer (recordX and recordY: the name of a record)';
    }

    /** The values the extractor uses now: the module's (for copdef with those of the region it extends). */
    /** The file as the operations so far leave it */
    now(name: DatabaseFile): Record<string, any> { return this.after(name) ?? this.current(name); }

    private current(name: DatabaseFile): Record<string, any> {
        const db = this.db;
        return ((name === 'types' ? db.types : name === 'overrides' ? db.overrides : name === 'rewrites' ? db.rewrites : name === 'labels' ? db.labels : db.copdef) ?? {}) as Record<string, any>;
    }

    /** Checks that need every operation: COP ids stay unique. */
    finish(errors: string[]): void {
        const cop = this.edits.get('copdef');
        if (!cop?.set.size) return;
        const ids = new Map<number, string>();
        for (const [n, d] of Object.entries(this.after('copdef')!)) {
            const id = (d as { id: number }).id;
            if (ids.has(id)) errors.push(`copdef: '${ids.get(id)}' and '${n}' have the same id ${id}`);
            ids.set(id, n);
        }
    }

    /** The module value after the edits, or undefined when the file is not edited. */
    after(name: DatabaseFile): Record<string, any> | undefined {
        const edit = this.edits.get(name);
        if (!edit?.set.size) return undefined;
        return applySet(this.current(name), edit.set);
    }

    /** Files to write: path -> text, in the format the file has (indent, line ends). */
    writes(): Map<string, string> {
        const out = new Map<string, string>();
        for (const [name, edit] of this.edits) {
            if (!edit.set.size) continue;
            const before = JSON.parse(edit.text) as Record<string, unknown>;
            const next = applySet(before, edit.set);
            const indent = /^( +)"/m.exec(edit.text)?.[1].length ?? (name === 'types' ? 4 : 2);
            // copdef.json: one command per line, in the order of the file (lib/json-layout.ts)
            let text = name === 'copdef' ? writeCopdef(next, edit.text) : JSON.stringify(sortNumeric(next), null, indent) + '\n';
            if (edit.text.includes('\r\n')) text = text.replace(/\n/g, '\r\n');
            if (text !== edit.text) out.set(edit.path, text);
        }
        return out;
    }
}

function applySet(base: Record<string, any>, set: Map<string, unknown>): Record<string, any> {
    const out = { ...base };
    for (const [k, v] of set) { if (v === null) delete out[k]; else out[k] = v; }
    return out;
}

function sortNumeric(o: Record<string, unknown>): Record<string, unknown> {
    return Object.fromEntries(Object.entries(o).sort((a, b) => Number(a[0]) - Number(b[0])));
}
