// Hashes and measures a ROM away from the page, and hands the bytes back. They never leave the device.
import { inspect } from './rom.ts';

addEventListener('message', async (e: MessageEvent<{ bytes: Uint8Array<ArrayBuffer>; name: string }>) => {
    try {
        const result = await inspect(e.data.bytes, e.data.name);
        postMessage(result, { transfer: 'rom' in result ? [result.rom.buffer] : [] });
    } catch { postMessage({ problem: 'read' }); }
});
