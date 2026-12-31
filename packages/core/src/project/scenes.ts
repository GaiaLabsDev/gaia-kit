// The scene contract: what a game's code says about its scenes (`scenes` of its code module), and how the steps are run.
// Nothing here knows a game: commands, tables and their names come from the game's export.

/** A file that a scene loads, and where it lands */
export interface Load {
    kind: 'tiles' | 'palette' | 'blocks' | 'map' | 'sprites';
    /** The file, by its start in the ROM */
    file: number;
    /** The part of the file that is loaded: from, and up to but not including, to. In single tiles, colors and metatiles */
    from: number; to: number;
    /** Where it lands: a tile number, a color number, a metatile number */
    dest: number;
    /** 1, 2 or both (3), for blocks and maps */
    layers: number;
    /** Tiles for sprites or a text layer, not for the background. `dest` then counts from the first of those */
    aside?: boolean;
    /** Sprite frames: the game moves all their palette rows by the way from `from` to `to` */
    rows?: { from?: number; to: number };
}
/**
 * One command of a scene script. A display may name a label to go on at once the script has ended (`after`): a game
 * that keeps the loads of several scenes in one place writes the jump there before the loads of the scene itself.
 */
export type Step = Load | { kind: 'label' | 'jump'; id: number } | { kind: 'branch'; flag: number; id: number } | { kind: 'display'; id: number; after?: number };
/** What the PPU is told for a scene */
export interface Display {
    /** The game adds 256 to the tile numbers of layer 2 */
    shifted: boolean;
    /** TM, TS, CGWSEL and CGADSUB ($212C, $212D, $2130, $2131), where the record has them */
    registers?: { tm: number; ts: number; cgwsel: number; cgadsub: number };
    /** The priority bit is set on every tile of layer 1, layer 2 */
    forced?: [boolean, boolean];
    /**
     * The game shows layer 2 on BG1 and layer 1 on BG2, so layer 2 is in front where both have the same priority.
     * `registers` and `forced` stay by layer: bit 0 is layer 1
     */
    swapped?: boolean;
}
/** A scene once its script has run */
export interface Scene {
    /** Where its script or record starts in the ROM: its identity in links and stores */
    at: number;
    name: string;
    /** In the order the game loads them. A later load replaces an earlier one at the same place */
    loads: Load[];
    display: Display;
}
/** How the tile number of a metatile's cell is split: the mask of the number, and bits that mean something to the game */
export interface Metatile { tile: number; marks: { name: string; mask: number }[] }
/** The export `scenes` of a game's code */
export interface GameScenes {
    format: number;
    step(entry: unknown): Step | undefined;
    setup?(entry: unknown, lists: Record<string, number[] | undefined>): Scene | undefined;
    lists?: string[];
    display?: { table: string; read(rom: Uint8Array, at: number, id: number): Display };
    metatile?: Metatile;
}
/** The format of the export that this code reads */
export const SCENES_FORMAT = 1;
/** A scene whose script names no display record */
export const DEFAULT_DISPLAY: Display = { shifted: true };

/**
 * The scenes export of a game's code for a region. Like `codecs`, it is an object or a function of the region.
 * @returns nothing for a game without one; `format` says whether it can be read
 */
export function scenesOf(code: Record<string, any> | undefined, region: string): GameScenes | undefined {
    const made = typeof code?.scenes === 'function' ? code.scenes(region) : code?.scenes;
    return made && typeof made === 'object' ? made : undefined;
}

/**
 * Says what is wrong with a scenes export, before anything calls it. An export of a newer format is not looked into: a
 * tool compares `format` with `SCENES_FORMAT` and tells its user.
 * @param where the file, for the message
 */
export function checkScenes(made: unknown, where: string): asserts made is GameScenes {
    const fail = (why: string): never => { throw new Error(`${where}: scenes ${why}`); };
    if (!made || typeof made !== 'object') fail('must be an object, or a function (region) => object');
    const s = made as Record<string, any>;
    if (!Number.isInteger(s.format) || s.format < 1) fail(`needs format: ${SCENES_FORMAT}`);
    if (s.format !== SCENES_FORMAT) return;
    if (typeof s.step !== 'function') fail('needs step(entry), which says what a command of a scene script loads');
    if (s.setup !== undefined && typeof s.setup !== 'function') fail('.setup must be a function (entry, lists) => scene');
    if (s.lists !== undefined && !(Array.isArray(s.lists) && s.lists.every((l: unknown) => typeof l === 'string'))) fail('.lists must be labels of the map, as strings');
    if (s.display !== undefined && (typeof s.display?.table !== 'string' || typeof s.display.read !== 'function')) fail('.display must be { table, read(rom, at, id) }');
    if (s.metatile !== undefined && (!Number.isInteger(s.metatile?.tile) || !Array.isArray(s.metatile.marks) || s.metatile.marks.some((m: any) => typeof m?.name !== 'string' || !Number.isInteger(m.mask)))) fail('.metatile must be { tile, marks: [{ name, mask }] }');
}

/** What the ROM has for a scene */
export interface SceneScript { at: number; name: string; steps: Step[] }
const MAX_PATHS = 16;
const hex = (n: number, digits: number) => `$${n.toString(16).toUpperCase().padStart(digits, '0')}`;
/**
 * Runs the scripts. A jump goes on behind its label, often in the script of another scene, and does not come back. A branch
 * does the same when its flag is set: each way through a script that loads other files is a scene of its own, named with
 * its flags. At most 16 ways for one script. A display with `after` makes the script go on behind that label when it has
 * ended, once.
 * @param displayOf reads a display record; without it, or for a script that names none, the default
 */
export function runScripts(scripts: SceneScript[], displayOf?: (id: number) => Display | undefined): Scene[] {
    const labels = new Map<number, { steps: Step[]; next: number }>();
    for (const { steps } of scripts) steps.forEach((s, i) => { if (s.kind === 'label' && !labels.has(s.id)) labels.set(s.id, { steps, next: i + 1 }); });
    const scenes: Scene[] = [];
    for (const { at, name, steps } of scripts) {
        const known = new Set<string>();
        const run = (steps: Step[], next: number, loads: Load[], display: number | undefined, flags: Map<number, boolean>, visited: Set<number>, after?: number): void => {
            for (let i = next; i < steps.length; i++) {
                const s = steps[i];
                if (s.kind === 'label') continue;
                if (s.kind === 'display') { display = s.id; if (s.after !== undefined) after = s.after; continue; }
                if ('file' in s) { loads.push(s); continue; }
                const target = visited.has(s.id) ? undefined : labels.get(s.id);
                if (s.kind === 'branch') {
                    if (flags.get(s.flag) === false || !target) continue;
                    if (!flags.has(s.flag)) {
                        run(steps, i + 1, [...loads], display, new Map(flags).set(s.flag, false), visited, after);
                        flags = new Map(flags).set(s.flag, true);
                    }
                }
                if (!target) break;
                return run(target.steps, target.next, loads, display, flags, new Set(visited).add(s.id), after);
            }
            const then = after === undefined || visited.has(after) ? undefined : labels.get(after);
            if (then) return run(then.steps, then.next, loads, display, flags, new Set(visited).add(after!));
            const same = JSON.stringify([loads, display]), set = [...flags].filter(([, on]) => on).map(([f]) => hex(f, 2));
            if (known.has(same) || known.size >= MAX_PATHS) return;
            known.add(same);
            scenes.push({ at, name: set.length ? `${name}, with flag ${set.join(' and ')}` : name, loads, display: (display === undefined ? undefined : displayOf?.(display)) ?? { ...DEFAULT_DISPLAY } });
        };
        run(steps, 0, [], undefined, new Map(), new Set());
    }
    return scenes;
}

/**
 * The scenes of a ROM: walks what the analysis found, asks the game what each entry means, and runs the scripts.
 * @param chunks what `BlockReader.analyzeAndResolve` of core returns
 * @param names the name the map has for a scene number
 */
export function readScenes(chunks: any[], scenes: GameScenes, names: (id: number) => string | undefined, rom: Uint8Array): Scene[] {
    const scripts: SceneScript[] = [], setups: Scene[] = [], lists: Record<string, number[]> = {}, seen = new Set<object>(), wanted = scenes.lists ?? [];
    let table: number | undefined;
    for (const chunk of chunks) {
        if (scenes.display && chunk?.name === scenes.display.table) table ??= chunk.location;
        for (const part of chunk?.parts ?? []) {
            if (scenes.display && part?.label === scenes.display.table) table ??= part.location;
            if (wanted.includes(part?.label)) lists[part.label] = (part.objList ?? []).flatMap((o: any) => o?.object ?? []).map((o: any) => o?.location);
        }
    }
    const walk = (o: any): void => {
        if (!o || typeof o !== 'object' || seen.has(o) || ArrayBuffer.isView(o)) return;
        seen.add(o);
        if (typeof o.string === 'string') return;   // a text
        if (Array.isArray(o)) return o.forEach(walk);
        const setup = scenes.setup?.(o, lists);
        if (setup) return void setups.push(setup);
        if (Array.isArray(o.parts)) for (const list of o.parts) {
            const steps = Array.isArray(list) ? list.map(e => scenes.step(e)).filter(s => s !== undefined) : [];
            if (!steps.length) continue;
            // The numbers of the entry say which scene it is: one number, or several, such as an area and a scene
            const ids: number[] = o.parts.filter((p: any) => typeof p?.value === 'number').map((p: any) => p.value);
            const number = `Scene ${(ids.length ? ids : [scripts.length]).map(n => hex(n, 2)).join(' / ')}`, name = ids.length === 1 ? names(ids[0]) : undefined;
            scripts.push({ at: o.location ?? list[0].location, name: name ? `${number}, ${name}` : number, steps });
        }
        walk(o.object); walk(o.objList); walk(o.parts); walk(o.operands);
    };
    for (const chunk of chunks) for (const part of chunk?.parts ?? []) walk(part.objList);
    const { display } = scenes, at = table;
    return [...runScripts(scripts, display && at !== undefined ? id => display.read(rom, at, id) : undefined), ...setups];
}

/** The scenes that load a file, those that load the most kinds of things first */
export function scenesWith(scenes: Scene[], file: number): Scene[] {
    const kinds = (s: Scene) => new Set(s.loads.filter(l => !l.aside).map(l => l.kind)).size;
    return scenes.filter(s => s.loads.some(l => l.file === file)).sort((a, b) => kinds(b) - kinds(a));
}
