// Writes the copy of a ROM into the private file system of the page (OPFS). It is a worker because older Safari can write there only from one.

/** Not in the types of TypeScript for a page. Older browsers answer with promises, so every step is awaited */
interface SyncFile { truncate(size: number): unknown; write(bytes: Uint8Array, at: { at: number }): number; flush(): unknown; close(): unknown }

addEventListener('message', async (e: MessageEvent<{ folder: string; name: string; bytes: Uint8Array<ArrayBuffer> }>) => {
    try {
        const { name, bytes } = e.data, folder = await (await navigator.storage.getDirectory()).getDirectoryHandle(e.data.folder, { create: true });
        const file: SyncFile = await (await folder.getFileHandle(name, { create: true }) as any).createSyncAccessHandle();
        try {
            await file.truncate(0);
            if (await file.write(bytes, { at: 0 }) !== bytes.length) throw new DOMException('Only a part was written', 'QuotaExceededError');
            await file.flush();
        } finally { await file.close(); }
        postMessage({});
    } catch (error) { postMessage({ error: (error as Error).name }); }
});
