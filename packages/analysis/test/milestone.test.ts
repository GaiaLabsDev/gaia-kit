/** The milestone ladder of a region: each rung with made-up facts, the order, recorded evidence and what commit prints */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_THRESHOLDS, factsOf, LADDERS, milestoneCheck, milestoneOf, milestoneReached, milestoneSteps, rungsOf, sanityFacts, thresholdsOf, withEvidence } from '../src/metrics/milestone.ts';
import type { MilestoneFacts } from '../src/metrics/milestone.ts';

/** A region that passes every measured rung of the base ladder; each test takes one thing away */
const done = (more: Partial<MilestoneFacts> = {}): MilestoneFacts => ({
    test: 'pass', mapped: { bytes: 990, of: 1000 }, accuracy: { bytes: 950, of: 1000 }, disputed: 0,
    named: { labels: 95, of: 100 }, documented: { bytes: 92, of: 100 }, traces: 2, executed: 600, byTrace: 500,
    outsideCode: { bytes: 0, places: [] }, vectors: [], sanity: { wrong: 0, calledHex: 0 }, base: null, conflicts: null,
    evidence: {}, ...more,
});
const at = (f: MilestoneFacts, ladder?: 'base' | 'port') => { const m = milestoneOf(f, { ladder, date: '2026-12-28' }); return [m.reached, m.next]; };

describe('the base ladder, rung by rung', () => {
    test('M0: the byte-exact test fails, so nothing is reached', () => {
        assert.deepEqual(at(done({ test: 'fail' })), [null, 'M0']);
        assert.equal(rungsOf(done({ test: 'fail' }), 'base')[0].now, 'the byte-exact test fails');
    });
    test('M1: a new region with no trace and no recording stays at M0', () => {
        assert.deepEqual(at(done({ traces: 0, byTrace: 0 })), ['M0', 'M1']);
        assert.equal(rungsOf(done({ traces: 0, byTrace: 0 }), 'base')[1].now, 'not recorded yet (npm run milestone ... boots)');
    });
    test('M2: boots recorded, research not', () => {
        const f = done({ traces: 0, byTrace: 0, evidence: { boots: { date: '2026-12-28', evidence: 'title screen, mesen/raw/title.png' } } });
        assert.deepEqual(at(f), ['M1', 'M2']);
        assert.equal(rungsOf(f, 'base')[1].now, 'recorded 2026-12-28: title screen, mesen/raw/title.png');
    });
    test('M3: both recorded, no trace yet', () => {
        const ev = { date: '2026-12-28', evidence: 'x' };
        assert.deepEqual(at(done({ traces: 0, byTrace: 0, evidence: { boots: ev, researched: ev } })), ['M2', 'M3']);
    });
    test('M3 counts the code bytes the logs ran, not the mapped bytes a trace verifies (mariokart-F8)', () => {
        // an all-Binary map with two logs kept: nothing is verified by a trace yet, and that is M4's work
        const binary = done({ executed: 26965, byTrace: 0, outsideCode: { bytes: 26965, places: [{ name: 'binary_000000', at: 0, bytes: 26965 }] } });
        assert.deepEqual(at(binary), ['M3', 'M4']);
        const rungs = rungsOf(binary, 'base');
        assert.equal(rungs[3].now, '2 trace(s), 26,965 code bytes ran, 0 mapped bytes verified by a trace');
        assert.equal(rungs[4].now, '26,965 executed bytes outside Code, in 1 part(s) (binary_000000 26,965)');
        // logs that ran nothing, and no log: M4 says which
        assert.deepEqual(at(done({ executed: 0, byTrace: 0, evidence: { boots: { date: 'd', evidence: 'e' }, researched: { date: 'd', evidence: 'e' } } })), ['M2', 'M3']);
        assert.match(rungsOf(done({ executed: 0, byTrace: 0 }), 'base')[4].now, /^2 trace\(s\), 0 code bytes ran/);
        assert.match(rungsOf(done({ traces: 0, executed: 0, byTrace: 0 }), 'base')[4].now, /^no trace kept yet \(npm run trace\)/);
        // a report that did not count what ran: the bytes verified by a trace stand for it
        assert.deepEqual(at(done({ executed: null, byTrace: 0, evidence: { boots: { date: 'd', evidence: 'e' }, researched: { date: 'd', evidence: 'e' } } })), ['M2', 'M3']);
        assert.equal(rungsOf(done({ executed: null }), 'base')[3].now, '2 trace(s), 500 bytes verified by a trace');
    });
    test('M1 and M2 count without a recording when a trace of the tested ROM shows them', () => {
        const rungs = rungsOf(done({ outsideCode: { bytes: 10, places: [{ name: 'binary_008000', at: 0x8000, bytes: 10 }] } }), 'base');
        assert.deepEqual(rungs.slice(0, 4).map(r => [r.id, r.ok, !!r.implied]), [['M0', true, false], ['M1', true, true], ['M2', true, true], ['M3', true, false]]);
    });
    test('M4: executed bytes outside Code, a vector that is a number, called-hex: each one holds it at M3', () => {
        assert.deepEqual(at(done({ outsideCode: { bytes: 48210, places: [{ name: 'binary_008000', at: 0x8000, bytes: 48000 }, { name: 'data_1', at: 0, bytes: 210 }] } })), ['M3', 'M4']);
        assert.deepEqual(at(done({ vectors: ['nativeNmi'] })), ['M3', 'M4']);
        assert.deepEqual(at(done({ sanity: { wrong: 0, calledHex: 3 } })), ['M3', 'M4']);
        const now = rungsOf(done({ outsideCode: { bytes: 48210, places: [{ name: 'binary_008000', at: 0x8000, bytes: 48000 }] }, vectors: ['nativeNmi'] }), 'base')[4].now;
        assert.equal(now, '48,210 executed bytes outside Code, in 1 part(s) (binary_008000 48,000); vectors still numbers: nativeNmi');
    });
    test('M5: Mapped below the threshold, disputed bytes, a wrong count', () => {
        assert.deepEqual(at(done({ mapped: { bytes: 940, of: 1000 } })), ['M4', 'M5']);
        assert.deepEqual(at(done({ disputed: 314 })), ['M4', 'M5']);
        assert.deepEqual(at(done({ sanity: { wrong: 2, calledHex: 0 } })), ['M4', 'M5']);
    });
    test('M6, M7, M8: accuracy, named, documented', () => {
        assert.deepEqual(at(done({ accuracy: { bytes: 899, of: 1000 } })), ['M5', 'M6']);
        assert.deepEqual(at(done({ named: { labels: 89, of: 100 } })), ['M6', 'M7']);
        assert.deepEqual(at(done({ documented: { bytes: 89, of: 100 } })), ['M7', 'M8']);
    });
    test('M9 is recorded; then the ladder is done', () => {
        assert.deepEqual(at(done()), ['M8', 'M9']);
        assert.deepEqual(at(done({ evidence: { finished: { date: '2026-12-28', evidence: 'final checklist in the plan' } } })), ['M9', null]);
    });
    test('the rungs go in order: a later rung that passes does not count while an earlier one fails', () => {
        assert.deepEqual(at(done({ traces: 0, byTrace: 0, evidence: { boots: { date: 'd', evidence: 'e' } } })), ['M1', 'M2']);
    });
    test('facts this report does not have count as passed and are listed', () => {
        const m = milestoneOf(done({ outsideCode: null, sanity: null }), { date: '2026-12-28' });
        assert.deepEqual([m.reached, m.unknown], ['M8', ['M4', 'M5']]);
    });
});

describe('a region that extends another', () => {
    const port = (more: Partial<MilestoneFacts>) => done({ base: { region: 'us', reached: 'M6' }, conflicts: 0, ...more });
    test('P1 waits for the base at M6, for 0 conflicts and 0 disputed', () => {
        assert.deepEqual(LADDERS.port, ['M0', 'P1', 'P2', 'M7', 'M8', 'M9']);
        assert.deepEqual(at(port({ base: { region: 'us', reached: 'M5' } })), ['M0', 'P1']);
        assert.deepEqual(at(port({ conflicts: 2 })), ['M0', 'P1']);
        assert.deepEqual(at(port({ disputed: 314 })), ['M0', 'P1']);
        assert.match(rungsOf(port({ disputed: 314 }), 'port')[1].now, /314 bytes disputed/);
    });
    test('iog-F11: routines that port finds similar do not hold P1 back, and the count stays visible', () => {
        const p1 = rungsOf(port({ similar: 1 }), 'port')[1];
        assert.equal(p1.ok, true);
        assert.match(p1.now, /0 name\(s\) mean something else in the base \(1 the same through Similar\)/);
        assert.doesNotMatch(rungsOf(port({}), 'port')[1].now, /Similar/);
    });
    test('blazer-R13: P1 waits for every differing code twin to have a note here or a mention in the plans; not checked is not failed', () => {
        const names = ['a_0001', 'b_0002', 'c', 'd', 'e', 'f', 'g'];
        const held = rungsOf(port({ unexplained: { count: 7, names } }), 'port')[1];
        assert.equal(held.ok, false);
        assert.match(held.now, /7 differing code twin\(s\) without a note of this region or a mention in the plans or docs: a_0001, b_0002, c, d, e, \.\.\. \(npm run audit -- --port=us\)/);
        assert.deepEqual(at(port({ unexplained: { count: 7, names } })), ['M0', 'P1']);
        assert.match(rungsOf(port({ unexplained: { count: 0, names: [] } }), 'port')[1].now, /every differing code twin explained/);
        assert.deepEqual(at(port({ unexplained: { count: 0, names: [] } })), ['P1', 'P2']);
        const unknown = rungsOf(port({ unexplained: null }), 'port')[1];
        assert.deepEqual([unknown.ok, /not checked \(no local plans folder\)/.test(unknown.now)], [null, true]);
        assert.deepEqual(at(port({ unexplained: null })), ['P1', 'P2'], 'a run without local/ (CI) keeps the rung');
        assert.doesNotMatch(rungsOf(port({}), 'port')[1].now, /twin/, 'a report from before says nothing');
        assert.deepEqual(factsOf({ agreement: { with: 'us', shared: 1, conflicts: 0, unexplained: 2 }, lists: { unexplainedTwins: [{ name: 'x', why: 'w' }, { name: 'y', why: 'w' }] } }).unexplained, { count: 2, names: ['x', 'y'] });
        assert.equal(factsOf({ agreement: { with: 'us', shared: 1, conflicts: 0, unexplained: null } }).unexplained, null);
    });
    test('P2 is recorded, then M7 to M9 as in the base', () => {
        assert.deepEqual(at(port({})), ['P1', 'P2']);
        assert.deepEqual(at(port({ evidence: { differences: { date: 'd', evidence: 'plans/differences.md' } } })), ['M8', 'M9']);
    });
    test('the ladder follows from the base', () => assert.equal(milestoneOf(port({}), { date: 'x' }).ladder, 'port'));
});

describe('evidence, since and what commit prints', () => {
    test('withEvidence records a rung and moves the milestone; removing it moves it back', () => {
        const m = milestoneOf(done({ traces: 0, byTrace: 0 }), { date: '2026-12-27' });
        const boots = withEvidence(m, 'boots', { date: '2026-12-28', evidence: 'title' }, '2026-12-28');
        assert.deepEqual([boots.reached, boots.next, boots.since, boots.evidence.boots?.evidence], ['M1', 'M2', '2026-12-28', 'title']);
        const back = withEvidence(boots, 'boots', null, '2026-12-29');
        assert.deepEqual([back.reached, back.evidence], ['M0', {}]);
    });
    test('since stays while the milestone stays', () => {
        const m = milestoneOf(done(), { date: '2026-12-29', previous: { reached: 'M8', since: '2026-12-01' } });
        assert.equal(m.since, '2026-12-01');
        assert.equal(milestoneOf(done(), { date: '2026-12-29', previous: { reached: 'M7', since: '2026-12-01' } }).since, '2026-12-29');
    });
    test('milestoneReached says so only for a step up', () => {
        assert.equal(milestoneReached({ reached: 'M3', ladder: 'base' }, { reached: 'M4', ladder: 'base' }), 'milestone M4 reached: Code reached');
        assert.equal(milestoneReached({ reached: 'M4', ladder: 'base' }, { reached: 'M4', ladder: 'base' }), null);
        assert.equal(milestoneReached({ reached: 'M5', ladder: 'base' }, { reached: 'M4', ladder: 'base' }), null);
        assert.equal(milestoneReached(null, { reached: 'M0', ladder: 'base' }), 'milestone M0 reached: Set up');
    });
});

describe('inputs', () => {
    test('sanityFacts reads the JSON of audit --sanity and what gaia-games keeps of it', () => {
        const audit = { sanity: { counts: { 'called-hex': 3, 'hidden-code': 4, islands: 9 }, checks: [{ id: 'called-hex', level: 'wrong' }, { id: 'hidden-code', level: 'wrong' }, { id: 'islands', level: 'read' }] } };
        assert.deepEqual(sanityFacts(audit), { wrong: 7, calledHex: 3 });
        assert.deepEqual(sanityFacts({ counts: { 'called-hex': 0, x: 2 }, levels: { 'called-hex': 'wrong', x: 'wrong' } }), { wrong: 2, calledHex: 0 });
        assert.equal(sanityFacts({}), null);
    });
    test('thresholds: port for M5 and M6, milestones for named and documented', () => {
        assert.deepEqual(thresholdsOf({ port: { mapped: 96, accuracy: 91, disputed: 0, wrong: 0 }, milestones: { named: 80 } }), { ...DEFAULT_THRESHOLDS, mapped: 96, accuracy: 91, named: 80 });
        assert.equal(milestoneCheck('M7', thresholdsOf({ milestones: { named: 80 } })), 'named >= 80 % of the labels, with a name that is not generated');
    });
    test('factsOf reads a report, and its recorded evidence', () => {
        const report = { test: 'pass', mapped: { bytes: 10, of: 20, opaque: 2, arrays: 0 }, verified: { bytes: 6, byTrace: 3, disputed: 1 }, documented: { named: { labels: 1, of: 2 }, bytes: 4, of: 8 }, traces: ['us-a.json'], agreement: null, milestone: { evidence: { boots: { date: 'd', evidence: 'e' } } } };
        const f = factsOf(report);
        assert.equal(f.executed, null);
        assert.deepEqual([f.accuracy, f.traces, f.byTrace, f.documented, f.conflicts, f.outsideCode, f.evidence.boots?.evidence], [{ bytes: 6, of: 12 }, 1, 3, { bytes: 4, of: 8 }, null, null, 'e']);
    });
    test('steps name the game and the region', () => assert.match(milestoneSteps('M1', 'zelda', 'us').at(-1)!, /^npm run milestone zelda us boots/));
});
