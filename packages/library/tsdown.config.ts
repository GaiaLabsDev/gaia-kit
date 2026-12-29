import { defineConfig } from 'tsdown';

export default defineConfig({
    // index: the page. worker: the game worker of a tool. build: the build step, in Node. The last two are whole worker scripts
    entry: ['src/index.ts', 'src/worker.ts', 'src/build.ts', 'src/copy-worker.ts', 'src/rom-worker.ts'],
    format: ['esm'],
    dts: true,
    clean: true,
    platform: 'neutral',
    deps: { neverBundle: [/^node:/] },
    target: 'es2022',
    fixedExtension: true,
});
