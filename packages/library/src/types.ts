// What the game worker and the page tell each other. No code of @gaialabs/core gets into the page itself: only its types.
import type { View, ViewSpec } from '@gaialabs/core';

/** What the worker needs to begin: the ROM, and which map of `maps/` belongs to it */
export interface Start {
    game: string; region: string;
    /** The version of the maps, as `maps/index.json` of the tool names it. It is added to every address, so that a new build is fetched */
    stamp: string;
    /** Whether the game has code of its own, `maps/<game>/code.js` */
    code: boolean;
    /** False for a ROM that no map knows: then only bytes by their place can be read */
    mapped: boolean;
    /** Without a copier header */
    rom: Uint8Array<ArrayBuffer>;
}
/** What to decode: a file of the map by its name, or any bytes of the ROM */
export type Source = { file: string } | { ranges: [number, number][] };
/** A decoded view, the format it was read with, the bytes it came from (unpacked), and whether they were packed in the ROM */
export interface Decoded { view: View; spec: ViewSpec; bytes: Uint8Array; packed: boolean }
