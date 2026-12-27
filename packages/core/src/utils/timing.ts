// Timings of a run: how long each step took, its CPU time and the memory peak, as a tree of spans.
//
// Off unless the environment variable GAIA_TIMINGS is set (and not "0"): then `span` only calls its function. It never
// prints and never changes what the step returns.
//
// One run is one JSON file, written by the process that started the run (in gaia-games, scripts/timings.mjs). A child
// process sees GAIA_TIMINGS_FILE and appends its own tree to `<GAIA_TIMINGS_FILE>.parts`, one JSON line at its exit:
//   { "v": 1, "parent": "<id of the parent's span that spawned it>", "pid": 123, "tree": <span> }
// The parent passes the id of its current span in GAIA_TIMINGS_PARENT (`timingEnv()`), and grafts the tree there.
//
// The recorder lives on globalThis under Symbol.for('gaialabs.timings'), with format v 1. The first module that loads
// installs it; any other copy (another bundle of core, gaia-games' scripts/timings.mjs) uses that one, so all spans of
// one process land in one tree.

export interface TimingSpan {
  name: string;
  /** Unique in the run: `<pid>-<start of the process, base 36>.<n>` */
  id: string;
  /** Epoch milliseconds (performance.timeOrigin + performance.now()), comparable across processes */
  start: number;
  /** Wall time, ms */
  wall: number;
  /** CPU time of the whole process meanwhile, user + system, ms */
  cpu: number;
  /** Peak resident memory of the process at the end of the span, MB */
  rss: number;
  /** For a tally: how many times it ran */
  count?: number;
  attrs?: Record<string, string | number | boolean>;
  children: TimingSpan[];
}

export interface Tally {
  /** Runs fn as one more pass of this span (sync or async); the times add up */
  run<T>(fn: () => T): T;
}

interface Recorder {
  v: 1;
  enabled(): boolean;
  span<T>(name: string, fn: () => T, attrs?: TimingSpan['attrs']): T;
  tally(name: string, attrs?: TimingSpan['attrs']): Tally;
  current(): TimingSpan | undefined;
  roots: TimingSpan[];
  /** Set by the process that started the run and writes its file: it appends nothing at its exit */
  owner?: boolean;
  /** The tree of this process: a span from its start until now, with `roots` below it */
  processTree(): TimingSpan;
}

const KEY = Symbol.for('gaialabs.timings');
type Env = Record<string, string | undefined>;
const env = (): Env => (globalThis as any).process?.env ?? {};
const isOn = () => { const v = env().GAIA_TIMINGS; return !!v && v !== '0'; };
const round = (n: number) => Math.round(n * 10) / 10;

function createRecorder(): Recorder {
  const proc: any = (globalThis as any).process;
  const perf: any = (globalThis as any).performance;
  const now = () => perf.timeOrigin + perf.now();
  const cpu = () => { const c = proc?.cpuUsage?.(); return c ? (c.user + c.system) / 1000 : 0; };
  const rss = () => { const r = proc?.resourceUsage?.(); return r ? round(r.maxRSS / 1024) : 0; };
  const hooks = proc?.getBuiltinModule?.('node:async_hooks');
  const als = hooks ? new hooks.AsyncLocalStorage() : null;
  const stack: TimingSpan[] = [];
  const pid = proc?.pid ?? 0;
  // the pid alone may come again in a long run (Windows reuses them soon): with the start time of the process it does not
  const tag = `${pid}-${Math.round(perf.timeOrigin).toString(36)}`;
  let seq = 0;

  const recorder: Recorder = {
    v: 1,
    enabled: isOn,
    roots: [],
    current: () => (als ? als.getStore() : stack.at(-1)),
    span(name, fn, attrs) {
      if (!isOn()) return fn();
      const s = open(name, attrs), c0 = cpu();
      let done = false;
      const close = () => { if (done) return; done = true; s.wall = round(now() - s.start); s.cpu = round(cpu() - c0); s.rss = rss(); if (!als) stack.splice(stack.lastIndexOf(s), 1); };
      let result: any;
      try {
        if (als) result = als.run(s, fn);
        else { stack.push(s); result = fn(); }
      } catch (error) { close(); throw error; }
      if (result && typeof result.then === 'function') return result.then((v: any) => { close(); return v; }, (e: any) => { close(); throw e; });
      close();
      return result;
    },
    tally(name, attrs) {
      let s: TimingSpan | undefined;
      return {
        run<T>(fn: () => T): T {
          if (!isOn()) return fn();
          if (!s) { s = open(name, attrs); s.count = 0; }
          const t = s, t0 = now(), c0 = cpu();
          const add = () => { t.wall = round(t.wall + now() - t0); t.cpu = round(t.cpu + cpu() - c0); t.rss = rss(); t.count!++; };
          let result: any;
          try { result = als ? als.run(t, fn) : fn(); } catch (error) { add(); throw error; }
          if (result && typeof result.then === 'function') return result.then((v: any) => { add(); return v; }, (e: any) => { add(); throw e; });
          add();
          return result;
        },
      };
    },
    processTree() {
      const script = String(proc?.argv?.[1] ?? '').split(/[\\/]/).pop() ?? '';
      const args = (proc?.argv ?? []).slice(2).map((a: string) => a.startsWith('--') ? a.split('=')[0] : a);
      return { name: ['node', script, ...args].filter(Boolean).join(' '), id: `${tag}.0`, start: perf.timeOrigin, wall: round(perf.now()), cpu: round(cpu()), rss: rss(), children: recorder.roots };
    },
  };

  function open(name: string, attrs?: TimingSpan['attrs']): TimingSpan {
    const s: TimingSpan = { name, id: `${tag}.${++seq}`, start: now(), wall: 0, cpu: 0, rss: 0, children: [] };
    if (attrs) s.attrs = attrs;
    const parent = recorder.current();
    (parent ? parent.children : recorder.roots).push(s);
    return s;
  }

  // A child of a run: its tree goes to the parent's file when it exits. The process that owns the run (owner: true)
  // writes the file itself
  if (proc?.on) proc.on('exit', () => {
    const file = env().GAIA_TIMINGS_FILE;
    if (!isOn() || !file || recorder.owner) return;
    try { proc.getBuiltinModule?.('node:fs')?.appendFileSync(`${file}.parts`, JSON.stringify({ v: 1, parent: env().GAIA_TIMINGS_PARENT ?? null, pid, tree: recorder.processTree() }) + '\n'); }
    catch { /* timings never fail a run */ }
  });
  return recorder;
}

function recorder(): Recorder {
  const g = globalThis as any;
  if (g[KEY]?.v !== 1) g[KEY] = createRecorder();
  return g[KEY];
}

/** Whether timings are recorded in this process (GAIA_TIMINGS is set) */
export function timingsEnabled(): boolean { return isOn(); }

/**
 * Runs `fn` (sync or async) as a span named `name`, nested in the current span. Returns what `fn` returns, also its
 * promise; an error passes through. Without GAIA_TIMINGS it only calls `fn`.
 */
export function span<T>(name: string, fn: () => T, attrs?: TimingSpan['attrs']): T {
  if (!isOn()) return fn();
  return recorder().span(name, fn, attrs);
}

/**
 * A span for work done in many small passes, such as writing each file of an extract: each `run` adds its time, and
 * `count` says how many passes there were. The span is created at the first pass, under the span current then.
 */
export function tally(name: string, attrs?: TimingSpan['attrs']): Tally {
  if (!isOn()) return { run: fn => fn() };
  return recorder().tally(name, attrs);
}

/** The variables a child process needs to add its timings under the current span: spread them into its env */
export function timingEnv(): Record<string, string> {
  if (!isOn()) return {};
  const e = env(), out: Record<string, string> = { GAIA_TIMINGS: e.GAIA_TIMINGS! };
  if (e.GAIA_TIMINGS_FILE) out.GAIA_TIMINGS_FILE = e.GAIA_TIMINGS_FILE;
  const id = recorder().current()?.id;
  if (id) out.GAIA_TIMINGS_PARENT = id;
  return out;
}

/** The spans of this process so far, below one span for the process itself. Empty without GAIA_TIMINGS */
export function timingTree(): TimingSpan | null {
  return isOn() ? recorder().processTree() : null;
}
