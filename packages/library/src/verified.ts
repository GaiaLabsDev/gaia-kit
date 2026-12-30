// The SHA-1s of the ROMs that matched a map, as all GaiaLabs tools on one address keep them: the ROM check page reads the
// same list. The name must never change.
const VERIFIED = 'gaialabs-verified-roms';

/** Where the list is kept: `localStorage` of the page, which a browser may refuse */
export type Notebook = Pick<Storage, 'getItem' | 'setItem'>;
const own = (): Notebook => localStorage;

/** The SHA-1s of the verified ROMs. Without storage there are none */
export function verifiedRoms(notebook: () => Notebook = own): string[] {
    try { const old: unknown = JSON.parse(notebook().getItem(VERIFIED) ?? '[]'); return Array.isArray(old) ? old : []; } catch { return []; }
}
/** Notes that a ROM matched a map. Without storage the ROM opens all the same */
export function rememberRom(sha1: string, notebook: () => Notebook = own): void {
    try {
        const list = verifiedRoms(notebook);
        if (!list.includes(sha1)) notebook().setItem(VERIFIED, JSON.stringify([...list, sha1]));
    } catch { /* No storage: nothing is remembered */ }
}
/** Takes a ROM from the list; without a SHA-1 all of them */
export function forgetRoms(sha1?: string, notebook: () => Notebook = own): void {
    try { notebook().setItem(VERIFIED, JSON.stringify(sha1 ? verifiedRoms(notebook).filter(s => s !== sha1) : [])); } catch { /* No storage: nothing was remembered */ }
}
