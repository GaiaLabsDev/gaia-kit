import type { ViewCodec } from './types';
import { readParams, restOf } from './params';

/** 5 bits to 8, so that 31 becomes 255 */
const widen = (c: number) => c << 3 | c >> 2;

/** Colours of 2 bytes, 5 bits each for red, green and blue. No parameters. */
export const bgr555: ViewCodec = {
  decode(data, params) {
    readParams('bgr555', params, {});
    const count = data.length >> 1, colors = new Uint16Array(count), rgb = new Uint8Array(count * 3);
    for (let i = 0; i < count; i++) {
      const c = colors[i] = data[i * 2] | data[i * 2 + 1] << 8;
      rgb.set([widen(c & 31), widen(c >> 5 & 31), widen(c >> 10 & 31)], i * 3);
    }
    return { format: 'palette', colors, rgb, rest: restOf(data, count * 2) };
  },
  encode(view, params) {
    readParams('bgr555', params, {});
    if (view.format !== 'palette') throw new Error(`bgr555 writes a palette, but the view is: ${view.format}`);
    const out = new Uint8Array(view.colors.length * 2 + (view.rest?.length ?? 0));
    view.colors.forEach((c, i) => { out[i * 2] = c & 0xFF; out[i * 2 + 1] = c >> 8; });
    if (view.rest) out.set(view.rest, view.colors.length * 2);
    return out;
  },
};
