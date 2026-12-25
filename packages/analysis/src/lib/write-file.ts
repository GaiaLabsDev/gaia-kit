/**
 * Writes a file so that no other process ever reads half of it: into a temporary file next to it, which then takes its
 * place. Several agents, and the gates they run, read the same repository while a command writes.
 */
import { renameSync, rmSync, writeFileSync } from 'node:fs';

/** On Windows a rename fails for a moment while another process has the target open */
const BUSY = new Set(['EPERM', 'EACCES', 'EBUSY']);
const TRIES = 40, WAIT = 50;

export function writeFileAtomic(path: string, content: string): void {
    const temp = `${path}.${process.pid}.tmp`;
    try {
        writeFileSync(temp, content, 'utf-8');
        for (let n = 1; ; n++) {
            try { renameSync(temp, path); return; } catch (error) {
                if (n === TRIES || !BUSY.has((error as NodeJS.ErrnoException).code ?? '')) throw error;
                Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, WAIT);
            }
        }
    } catch (error) {
        rmSync(temp, { force: true });
        throw error;
    }
}
