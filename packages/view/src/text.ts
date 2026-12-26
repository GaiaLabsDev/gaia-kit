// Text as core extracts it, taken apart for display.

/** A piece of a text: characters, a line break, or a control code such as a pause or the name of the speaker */
export type Token = string | { code: string } | { line: true };
interface Dictionary { base?: number; entries: (string | null | undefined)[] }
/** The part of a string type of core that is needed here */
export interface StringTypeLike { dictionaries?: Record<string, Dictionary>; commandLookup?: Record<string, { name?: string; dictionary?: string | Dictionary } | undefined> }

/** `[NAME:1,2]` and `{NAME:1F}` are codes, a backslash before a line end is a line break of the text */
const MARKS = /\[[^\]]*\]|\{[^}]*\}|\\?\r?\n|[^[{\\\r\n]+|\\/g;

/** @param word the dictionary entry behind a code in braces, undefined when it is none */
export function tokens(text: string, word: (code: string) => string | undefined, depth = 0): Token[] {
    const list: Token[] = [], add = (t: Token) => { if (typeof t === 'string' && typeof list.at(-1) === 'string') list.push(list.pop() + t); else list.push(t); };
    for (const [mark] of text.matchAll(MARKS)) {
        const entry = mark.startsWith('{') && depth < 4 ? word(mark.slice(1, -1)) : undefined;
        if (entry !== undefined) tokens(entry, word, depth + 1).forEach(add);
        // [N] is the new line of every mapped game; a line end that the extractor writes after it is the same one
        else if (/^[[{]/.test(mark) && mark.length > 1) { add({ code: mark.slice(1, -1) }); if (mark === '[N]') add({ line: true }); }
        else if (/\n$/.test(mark)) { if (typeof list.at(-1) !== 'object' || !('line' in (list.at(-1) as object))) add({ line: true }); }
        else add(mark);
    }
    return list;
}

/** The dictionaries of a string type: `{1F}` counts from the base of a dictionary, `{NAME:1F}` names a command that has one */
export function dictionaryOf(type: StringTypeLike): (code: string) => string | undefined {
    const all = Object.values(type.dictionaries ?? {}), commands = Object.values(type.commandLookup ?? {}).filter(c => c?.dictionary);
    return code => {
        const [name, value] = code.split(':'), n = parseInt(value ?? name, 16);
        if (Number.isNaN(n)) return;
        if (value === undefined) { const d = all.find(d => d.base !== undefined && n >= d.base && n < d.base + d.entries.length); return d?.entries[n - d.base!] ?? undefined; }
        const wanted = commands.find(c => c?.name === name)?.dictionary, d = typeof wanted === 'string' ? type.dictionaries?.[wanted] : wanted;
        return d?.entries?.[n - (d?.base ?? 0)] ?? undefined;
    };
}
