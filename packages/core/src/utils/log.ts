// What the extraction and the build print, besides their results.
//
// Progress lines ("analyzeAndResolve started", "Re-read 3 parts ...") say only that a step ran. They print with
// GAIA_VERBOSE set (and not "0"), else never: what is left on the console is worth reading.
//
// Warnings print always, through `warn`. Inside `quietRepeats` (the byte-exact test reads the ROM a second time, in
// memory, with the same map) a warning that this process printed before is not printed again: it is the same finding.
//
// The state lives on globalThis under Symbol.for('gaialabs.log'), so that two bundled copies of core in one process
// (gaia-analysis, gaia-games' scripts) share it.

interface LogState { printed: Set<string>; quiet: number }

const KEY = Symbol.for('gaialabs.log');
const state = (): LogState => ((globalThis as Record<symbol, unknown>)[KEY] ??= { printed: new Set<string>(), quiet: 0 }) as LogState;

/** True when GAIA_VERBOSE asks for the progress lines */
export function isVerbose(): boolean {
  const value = typeof process !== 'undefined' ? process.env?.GAIA_VERBOSE : undefined;
  return !!value && value !== '0';
}

/** A line that only says that a step ran: printed with GAIA_VERBOSE=1 only */
export function progress(text: string): void {
  if (isVerbose()) console.log(text);
}

/** A warning: printed, unless `quietRepeats` runs and this process printed the same text before */
export function warn(text: string): void {
  const s = state();
  if (s.quiet > 0 && s.printed.has(text)) return;
  s.printed.add(text);
  console.warn(text);
}

/** Runs `fn`; the warnings it gives that were printed before in this process are not printed again */
export function quietRepeats<T>(fn: () => T): T {
  const s = state();
  s.quiet++;
  try { return fn(); } finally { s.quiet--; }
}
