// The version of the next release of a kit package, computed from its change notes (User decision 2026-12-28):
//
//   a note that starts with `**Changed:**`   major (minor below 1.0.0): people have to change something
//   a note that starts with `fix:`           patch: a repair
//   any other note                           minor: something new
//
// The largest step wins. `npm run release <package>` takes the computed version; an explicit patch, minor, major or x.y.z
// still works and only warns when it differs. gaia-games has the same for its games in its own scripts/versions.mjs,
// where the milestones decide instead of the notes.

const CHANGED = /^\*\*Changed:\*\*\s*/, FIX = /^fix:\s*/i;
const ORDER = ['patch', 'minor', 'major'];

/** 'changed', 'fix' or 'other' */
export const noteKind = note => (CHANGED.test(note) ? 'changed' : FIX.test(note) ? 'fix' : 'other');

/** A note as the changelog shows it: without `fix:`, which is for the version only. `**Changed:**` stays: people need to see it */
export const publicNote = note => { const text = note.replace(FIX, ''); return text === note ? note : text.charAt(0).toUpperCase() + text.slice(1); };

/** The step that a version change makes: 'major', 'minor', 'patch', or null when it is the same or not newer */
export function stepBetween(from, to) {
    const a = from.split('.').map(Number), b = to.split('.').map(Number), i = b.findIndex((n, k) => n !== a[k]);
    return i < 0 || b[i] < a[i] ? null : ORDER[2 - i];
}

export function bump(version, step) {
    const [major, minor, patch] = version.split('.').map(Number);
    return { major: [major + 1, 0, 0], minor: [major, minor + 1, 0], patch: [major, minor, patch + 1] }[step].join('.');
}

const count = (n, what) => `${n} ${what}${n === 1 ? '' : 's'}`;

/**
 * The next version of a package from its notes. The notes are those of the commits; when there are none, the lines of a text under
 * `## Unreleased` count the same way. Returns { version, step, why }; step null: nothing says what changed, the version stays.
 */
export function kitVersion(current, notes, handText = '') {
    const lines = notes.length ? notes : handText.split('\n').filter(l => /^[-*] /.test(l)).map(l => l.slice(2).trim());
    if (!lines.length) return { version: current, step: null, why: 'no change notes' };
    const kinds = { changed: 0, fix: 0, other: 0 };
    for (const n of lines) kinds[noteKind(n)]++;
    const below = current.startsWith('0.');
    const step = kinds.changed ? (below ? 'minor' : 'major') : kinds.other ? 'minor' : 'patch';
    const why = kinds.changed ? `${count(kinds.changed, '**Changed:** note')}${below ? ' (minor below 1.0.0)' : ''}`
        : kinds.other ? `${count(kinds.other, 'note')} without fix:` : count(kinds.fix, 'fix note');
    return { version: bump(current, step), step, why };
}

/** The warning when User names another step than the rule, or null */
export function overruled(current, computed, version) {
    if (!computed.step || version === computed.version) return null;
    return `the rule says ${computed.version} (${computed.step}: ${computed.why}), you asked for ${version}${stepBetween(current, version) ? ` (${stepBetween(current, version)})` : ''}: going on with ${version}`;
}
