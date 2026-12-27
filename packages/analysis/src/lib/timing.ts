/**
 * The timing spans of gaia-core (`span`, utils/timing.ts), for the commands here. Without GAIA_TIMINGS nothing is
 * loaded and `span` only calls its function. With it, `loadTiming()` loads gaia-core before the command's own work, and
 * a gaia-core without timings (older than 1.0.25) also leaves `span` a plain call. All spans of the process, those of
 * gaia-core included, land in one tree: gaia-core keeps it on globalThis.
 */
type SpanFn = <T>(name: string, fn: () => T, attrs?: Record<string, string | number | boolean>) => T;
type TallyFn = (name: string) => { run<T>(fn: () => T): T };

let spanImpl: SpanFn | null = null;
let tallyImpl: TallyFn | null = null;

const enabled = () => { const v = process.env.GAIA_TIMINGS; return !!v && v !== '0'; };

/** Loads the spans of gaia-core when GAIA_TIMINGS is set */
export async function loadTiming(): Promise<void> {
    if (!enabled() || spanImpl) return;
    try {
        const core = await import('@gaialabs/core') as { span?: SpanFn; tally?: TallyFn };
        spanImpl = core.span ?? null;
        tallyImpl = core.tally ?? null;
    } catch { /* timings never fail a command */ }
}

export function span<T>(name: string, fn: () => T, attrs?: Record<string, string | number | boolean>): T {
    return spanImpl ? spanImpl(name, fn, attrs) : fn();
}

export function tally(name: string): { run<T>(fn: () => T): T } {
    return tallyImpl ? tallyImpl(name) : { run: fn => fn() };
}
