// The build step of a tool, in Node: turns the game folders of gaia-games into what the game worker fetches.
//   maps/<game>/<region>/module.json   the map of a region without its notes, as gameModuleFromFiles of @gaialabs/core takes it
//   maps/<game>/code.js                the game's own codecs and types, bundled for a browser
// Neither holds anything of a ROM. A tool adds what only it needs (an index, notes) from the same folders.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import { dirname, join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { build, type Plugin } from 'rolldown';

export const readJson = (path: string): any => JSON.parse(readFileSync(path, 'utf-8').replace(/^\uFEFF/, ''));

/**
 * The parsed JSON files of a game folder by path, as gameModuleFromFiles of @gaialabs/core takes them.
 * @param comments line comments too; they are large, and only code pages need them
 */
export function gameFiles(folder: string, region: string, { comments = false } = {}): Record<string, unknown> {
    const manifest = readJson(join(folder, 'game.json')), files: Record<string, unknown> = { 'game.json': manifest };
    const collect = (dir: string) => {
        if (!existsSync(join(folder, dir))) return;
        for (const entry of readdirSync(join(folder, dir), { withFileTypes: true })) {
            const path = `${dir}/${entry.name}`;
            if (entry.isDirectory()) collect(path);
            else if (entry.name.endsWith('.json')) files[path] = readJson(join(folder, path));
        }
    };
    for (let at: string | undefined = region; at; at = manifest.regions[at].extends) {
        collect(`regions/${at}`);
        for (const kind of ['blockNotes', 'partNotes']) collect(`notes/${at}/${kind}`);
    }
    if (comments) collect(`notes/${region}/comments`);
    return files;
}
/** What the game worker gives to core: the map without its notes, which decoding does not need */
export const moduleFiles = (folder: string, region: string): Record<string, unknown> => Object.fromEntries(Object.entries(gameFiles(folder, region)).filter(([path]) => !path.startsWith('notes/')));

export interface GameFolder {
    id: string; folder: string; manifest: any; regions: string[];
    /** The file with the game's own codecs and types, if it has one */
    code?: string;
}
/** The games of a folder that holds one folder for each, such as `games/` of gaia-games */
export function gameFolders(games: string): GameFolder[] {
    return readdirSync(games).filter(id => existsSync(join(games, id, 'game.json'))).map(id => {
        const folder = join(games, id), manifest = readJson(join(folder, 'game.json'));
        return { id, folder, manifest, regions: Object.keys(manifest.regions), ...manifest.code && { code: join(folder, manifest.code) } };
    });
}

/** @gaialabs/core imports Node modules for its file access. A page never calls that, so the names only need to exist. */
export const nodeStubs: Plugin = {
    name: 'node-stubs',
    resolveId: id => isBuiltin(id) ? `\0node:${id.replace(/^node:/, '')}` : undefined,
    async load(id) {
        if (!id.startsWith('\0node:')) return;
        const names = Object.keys(await import(id.slice(1))).filter(n => n !== 'default' && /^[a-zA-Z_$][\w$]*$/.test(n));
        return `const no = name => () => { throw new Error(name + ' of ${id.slice(1)} does not exist in a browser'); };\n${names.map(n => `const _${n} = no('${n}'); export { _${n} as ${n} };`).join('\n')}`;
    },
};
/** How large a text is on its way to a browser */
export const packed = (text: string | Uint8Array): string => `${(gzipSync(text).length / 1024).toFixed(1)} KiB compressed`;

/**
 * Bundles scripts for a browser: the page and the workers of a tool, or the code of a game. Each entry becomes `<name>.js` in `dir`.
 * @param cwd the folder of the tool, from which the entries are named @param log gets a line for each file
 */
export async function bundle(entries: Record<string, string>, dir: string, { cwd = process.cwd(), log = console.log as (line: string) => void } = {}): Promise<void> {
    const { output } = await build({
        input: entries, platform: 'browser', plugins: [nodeStubs], cwd,
        // Core tests header conditions with eval(). It works here, but a content security policy would have to allow it.
        onLog: (level, entry, next) => { if (entry.code !== 'EVAL') next(level, entry); },
        output: { dir, format: 'esm', entryFileNames: '[name].js', chunkFileNames: '[name].js', minify: true },
    });
    for (const file of output) if (file.type === 'chunk') log(`${file.fileName}: ${packed(file.code)}`);
}

/** Writes `maps/<game>/<region>/module.json` into `dist`, and gives its text */
export function writeModule(game: GameFolder, region: string, dist: string): string {
    const path = join(dist, 'maps', game.id, region, 'module.json'), text = JSON.stringify(moduleFiles(game.folder, region));
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
    return text;
}
/** Bundles the code of each game that has some to `maps/<game>/code.js` in `dist`. Each is a bundle of its own, so that a visitor fetches one game */
export async function bundleCode(games: GameFolder[], dist: string, options: { cwd?: string; log?: (line: string) => void } = {}): Promise<void> {
    await Promise.all(games.filter(g => g.code).map(g => bundle({ [`maps/${g.id}/code`]: g.code! }, dist, options)));
}
/** All that the game worker fetches, for every game and region of `games`. A tool that also makes an index of its own walks `gameFolders` itself */
export async function buildMaps(games: string, dist: string, options: { cwd?: string; log?: (line: string) => void } = {}): Promise<GameFolder[]> {
    const folders = gameFolders(games);
    for (const game of folders) for (const region of game.regions) writeModule(game, region, dist);
    await bundleCode(folders, dist, options);
    return folders;
}
