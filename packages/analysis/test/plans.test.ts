/** The shared plan files of a game: requests.md and messages.md, edited one entry at a time. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addLines, appendEntry, FEEDBACK_ANSWERS, FEEDBACK_KINDS, FEEDBACK_OPEN_ANSWERS, feedbackAnswers, nextId, parseFeedback, parseMessages, parseRequests, planRegressions, setDone, setStatus, statusProblem, updatePlanFile } from '../src/plans/plans.ts';

const REQUESTS = '# Requests\n\nIntro.\n\n- [ ] R1 {built tools/iog-r1 a1b2c3d} `blocks`: a\n  Case: x\n  Kit (2026-12-26, built): on the branch.\n\n- [x] R2 {declined} b\n- [ ] R3 c\n';

test('a request has its id, tag, title and the lines below it', () => {
    assert.deepEqual(parseRequests(REQUESTS, 'iog').map(r => [r.id, r.short, r.done, r.status, r.words, r.title, r.body]), [
        ['iog-R1', 'R1', false, 'built', ['tools/iog-r1', 'a1b2c3d'], '`blocks`: a', ['Case: x', 'Kit (2026-12-26, built): on the branch.']],
        ['iog-R2', 'R2', true, 'declined', [], 'b', []],
        ['iog-R3', 'R3', false, 'open', [], 'c', []],
    ]);
});

test('a message is its entry and the indented text below it, up to a line at the margin', () => {
    const text = '# Messages\n\n- [ ] M1 (2026-12-25): dead entries\r\n  Do this.\n\n  - and that\n\n- [x] M2 done\n  Old.\n\n## Later\n  not part of M2\n';
    assert.deepEqual(parseMessages(text).map(m => [m.short, m.done, m.title, m.body.join('\n')]), [
        ['M1', false, 'M1 (2026-12-25): dead entries', 'Do this.\n\n- and that'],
        ['M2', true, 'M2 done', 'Old.'],
    ]);
});

test('an edit changes its entry and no other line, and keeps the line ending', () => {
    let text = setStatus(REQUESTS, 'R3', 'accepted');
    text = addLines(text, 'R3', ['Kit (2026-12-27, accepted): analysis only.']);
    text = addLines(text, 'R1', ['Kit (2026-12-27, released): in dev.']);
    text = setStatus(text, 'R1', 'released', ['f00ba12']);
    assert.equal(text, '# Requests\n\nIntro.\n\n- [ ] R1 {released f00ba12} `blocks`: a\n  Case: x\n  Kit (2026-12-26, built): on the branch.\n  Kit (2026-12-27, released): in dev.\n\n- [x] R2 {declined} b\n- [ ] R3 {accepted} c\n  Kit (2026-12-27, accepted): analysis only.\n');
    assert.equal(setDone(REQUESTS.replace(/\n/g, '\r\n'), 'R3', true), REQUESTS.replace('- [ ] R3', '- [x] R3').replace(/\n/g, '\r\n'));
});

test('a new entry takes the next id and goes after the last entry', () => {
    const entries = parseRequests(REQUESTS);
    assert.equal(nextId(entries, 'R'), 'R4');
    assert.equal(appendEntry(REQUESTS, 'R4 {open} `json`: d', ['Case: y']), `${REQUESTS.trimEnd()}\n- [ ] R4 {open} \`json\`: d\n  Case: y\n`);
    assert.equal(appendEntry('# Messages\n', 'M1 (2026-12-27): e', ['Do it.']), '# Messages\n\n- [ ] M1 (2026-12-27): e\n  Do it.\n');
    assert.equal(appendEntry('', 'M1 (2026-12-27): e'), '- [ ] M1 (2026-12-27): e\n');
});

test('a tag takes the words of its status', () => {
    assert.equal(statusProblem('built', ['tools/x', 'abc']), null);
    assert.match(statusProblem('built', ['abc'])!, /<branch> <commit>/);
    assert.match(statusProblem('done', [])!, /no status/);
    assert.equal(statusProblem('declined', []), null);
});

test('an edit to a missing or doubled id is refused', () => {
    assert.throws(() => setStatus(REQUESTS, 'R9', 'accepted'), /no entry R9/);
    assert.throws(() => addLines(`${REQUESTS}- [ ] R3 again\n`, 'R3', ['x']), /2 times/);
});

test('a copy written back from before finds the status, tick and signed lines it takes back', () => {
    const released = addLines(setDone(setStatus(REQUESTS, 'R1', 'released', ['f00ba12']), 'R1', true), 'R1', ['Kit (2026-12-27, released): in dev.']);
    assert.deepEqual(planRegressions(released, REQUESTS), [
        'R1 was ticked [x], and is open again',
        'R1 went from {released} back to {built}',
        'R1 lost 1 line(s): "Kit (2026-12-27, released): in dev."',
    ]);
    assert.deepEqual(planRegressions(REQUESTS, REQUESTS.replace('- [ ] R3 c\n', '')), ['R3 is gone']);
    assert.deepEqual(planRegressions(REQUESTS, `${REQUESTS}- [ ] R3 again\n`), ['R3 is there 2 times']);
    assert.deepEqual(planRegressions(`${REQUESTS}- [ ] R3 again\n`, `${REQUESTS}- [ ] R3 again\n  Note (2026-12-27): x\n`), []);
    assert.deepEqual(planRegressions(`${REQUESTS}- [x] R3 {released x} again\n  Kit (2026-12-26, released): y\n`, `${REQUESTS}- [ ] R3 {open} again\n`), ['R3 was ticked [x], and is open again', 'R3 went from {released} back to {open}', 'R3 lost 1 line(s): "Kit (2026-12-26, released): y"']);
    // the asker may change its own text, and anything may move forward
    assert.deepEqual(planRegressions(REQUESTS, released.replace('Case: x', 'Case: x, narrowed')), []);
    assert.deepEqual(planRegressions('- [ ] M1 a\n', '- [ ] M1 a\n  Done (2026-12-27): did it.\n', 'messages'), []);
    assert.deepEqual(planRegressions('- [x] M1 a\n', '- [ ] M1 a\n', 'messages'), ['M1 was ticked [x], and is open again']);
});

test('two processes that change the same file at once both keep their change', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gaia-plans-')), path = join(dir, 'requests.md');
    try {
        writeFileSync(path, '- [ ] R1 a\n- [ ] R2 b\n');
        const module = new URL('../src/plans/plans.ts', import.meta.url).href;
        const run = (short: string) => new Promise<number>((done, fail) => {
            const script = `import { updatePlanFile, addLines } from ${JSON.stringify(module)};
for (let i = 0; i < 15; i++) updatePlanFile(${JSON.stringify(path)}, t => addLines(t, '${short}', ['Note (2026-12-27): ${short} ' + i]), () => { const s = Date.now(); while (Date.now() - s < 5); });`;
            const child = spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: 'inherit' });
            child.on('exit', code => done(code ?? 1)).on('error', fail);
        });
        assert.deepEqual(await Promise.all([run('R1'), run('R2')]), [0, 0]);
        const [r1, r2] = parseRequests(readFileSync(path, 'utf-8'));
        assert.equal(r1.body.length, 15);
        assert.equal(r2.body.length, 15);
        assert.equal(updatePlanFile(path, t => t), readFileSync(path, 'utf-8'));
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('feedback has its date, region, kind and title', () => {
    assert.deepEqual(parseFeedback('# Feedback\n\n- [ ] F1 (2026-12-27, jp, pitfall) `blocks --dry-run`: a\n  What happened.\n- [x] F2 free text\n').map(f => [f.short, f.done, f.date, f.region, f.kind, f.title, f.body]), [
        ['F1', false, '2026-12-27', 'jp', 'pitfall', '`blocks --dry-run`: a', ['What happened.']],
        ['F2', true, null, null, null, 'F2 free text', []],
    ]);
    assert.deepEqual(planRegressions('- [ ] F1 (2026-12-27, jp, idea) a\n  Kit (2026-12-27, noted): b\n', '- [ ] F1 (2026-12-27, jp, idea) a\n', 'feedback'), ['F1 lost 1 line(s): "Kit (2026-12-27, noted): b"']);
});

test('a concern is a kind of feedback, and the tools agent may pass an entry on to User', () => {
    assert.ok(FEEDBACK_KINDS.includes('concern'));
    assert.ok(FEEDBACK_ANSWERS.includes('user'));
    assert.deepEqual([...FEEDBACK_OPEN_ANSWERS], ['planned', 'request', 'user']);
    assert.ok(FEEDBACK_OPEN_ANSWERS.every(a => FEEDBACK_ANSWERS.includes(a)));
    const [f] = parseFeedback('- [ ] F4 (2026-12-27, us, concern) `types.json`: dead entries?\n  What I saw.\n  Kit (2026-12-27, planned): later.\n  Note (2026-12-28): a second case.\n  Kit (2026-12-28, user): a choice for User.\n');
    assert.equal(f.kind, 'concern');
    assert.deepEqual(feedbackAnswers(f), [{ date: '2026-12-27', answer: 'planned', text: 'later.' }, { date: '2026-12-28', answer: 'user', text: 'a choice for User.' }]);
});
