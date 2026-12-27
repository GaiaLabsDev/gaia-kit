/**
 * The floor a part note must reach to explain its unit: the checks of `audit` on the text of notes, which the
 * `Documented` metric reuses. A note below the floor still prints in the extract; it only does not count.
 *
 *   - at least NOTE_WORDS words
 *   - more than a restatement of its label: at least NOTE_OWN_WORDS words of its own, beyond the words of the label
 *     and small words such as "the" or "routine"
 *   - not one of more than NOTE_TWINS notes that begin with the same NOTE_LEAD words (a template)
 *   - no placeholder: TODO, TBD, FIXME, "??", "purpose unknown", "not yet understood"
 */

export const NOTE_WORDS = 15;
export const NOTE_OWN_WORDS = 5;
export const NOTE_LEAD = 6;
export const NOTE_TWINS = 10;

const SMALL = new Set(('a an the of to for and or in on at by from with as is are was be it its this that these those which who when then '
    + 'than into onto via per each all any not no if else so do does one two its their there here up out off over under '
    + 'routine routines function subroutine code data table tables part block entry entries value values byte bytes word words label').split(' '));

/** The words of a text, in lower case, without punctuation */
export const wordsOf = (text: string): string[] => text.toLowerCase().split(/[^\p{L}\p{N}$#]+/u).filter(w => /[\p{L}\p{N}]/u.test(w));

/** The words of a label: `ReadPadInput_02`, `dialog_string_0A1234` */
export function labelWords(label: string): Set<string> {
    return new Set(label.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').split(/[^A-Za-z0-9]+/).map(w => w.toLowerCase()).filter(Boolean));
}

const PLACEHOLDER = /\b(?:TODO|TBD|FIXME|XXX)\b|\?\?|\b(?:purpose|meaning|use|function) (?:is |still )?(?:unknown|unclear)\b|\bnot (?:yet )?(?:understood|known|clear)\b/i;

/** The first NOTE_LEAD words of a note: notes that share them are counted together */
export const leadOf = (note: string): string => wordsOf(note).slice(0, NOTE_LEAD).join(' ');

/** Leads that more than NOTE_TWINS notes share */
export function templateLeads(notes: Iterable<string>): Map<string, number> {
    const count = new Map<string, number>();
    for (const note of notes) { const lead = leadOf(note); if (wordsOf(note).length >= NOTE_LEAD) count.set(lead, (count.get(lead) ?? 0) + 1); }
    return new Map([...count].filter(([, n]) => n > NOTE_TWINS));
}

/** Why a note does not reach the floor, or null when it does. `templates` from `templateLeads` over the notes of the region */
export function noteProblem(note: string, label: string, templates: ReadonlyMap<string, number> = new Map()): string | null {
    const words = wordsOf(note);
    if (words.length < NOTE_WORDS) return `the note has ${words.length} word(s), the floor is ${NOTE_WORDS}`;
    if (PLACEHOLDER.test(note)) return `the note holds a placeholder ("${PLACEHOLDER.exec(note)![0]}")`;
    const own = new Set(words.filter(w => !SMALL.has(w) && !labelWords(label).has(w)));
    if (own.size < NOTE_OWN_WORDS) return `the note says little more than its label: ${own.size} word(s) of its own, the floor is ${NOTE_OWN_WORDS}`;
    const twins = templates.get(leadOf(note));
    if (twins) return `the note is one of ${twins} that begin "${leadOf(note)}": say what is particular to this one first`;
    return null;
}
