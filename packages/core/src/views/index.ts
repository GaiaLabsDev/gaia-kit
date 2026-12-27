import type { View, ViewCodec, ViewSpec } from './types';
import { bgr555 } from './palette';
import { snesBrr } from './sample';
import { spriteFrames } from './sprites';
import { mode7Map, snesTilemap } from './tilemap';
import { mode7Tiles, snesPlanar } from './tiles';

export * from './types';

/** The formats of the SNES itself, and `sprite-frames`, which several games of one maker share. What only one game does is a codec in the code of that game (`codecs`). */
export const ViewCodecs: Record<string, ViewCodec> = {
  'snes-planar': snesPlanar,
  'mode7-tiles': mode7Tiles,
  'mode7-map': mode7Map,
  'bgr555': bgr555,
  'snes-tilemap': snesTilemap,
  'snes-brr': snesBrr,
  'sprite-frames': spriteFrames,
};

/** The codec of a view spec: one of the game itself (its code module, `codecs`) before the built-in ones. */
export function resolveViewCodec(name: string, own?: Record<string, ViewCodec>): ViewCodec {
  const codec = (own && Object.hasOwn(own, name) ? own[name] : undefined) ?? (Object.hasOwn(ViewCodecs, name) ? ViewCodecs[name] : undefined);
  if (!codec) throw new Error(`Unknown view codec: ${name} (known: ${[...new Set([...Object.keys(own ?? {}), ...Object.keys(ViewCodecs)])].join(', ')})`);
  return codec;
}

function split({ codec, skip = 0, ...params }: ViewSpec) {
  if (!Number.isInteger(skip) || skip < 0) throw new Error(`${codec}: skip must be a number of bytes, not ${JSON.stringify(skip)}`);
  return { codec, skip, params };
}

/** @param data the file as it is extracted: unpacked, with its header */
export function decodeView(data: Uint8Array, spec: ViewSpec, own?: Record<string, ViewCodec>): View {
  const { codec, skip, params } = split(spec);
  if (data.length < skip) throw new Error(`${codec}: ${data.length} bytes are fewer than the ${skip} to skip`);
  const view = resolveViewCodec(codec, own).decode(data.subarray(skip), params);
  return skip ? { ...view, head: data.slice(0, skip) } : view;
}

/** The bytes of a file from its view. Throws for a codec that only reads. */
export function encodeView(view: View, spec: ViewSpec, own?: Record<string, ViewCodec>): Uint8Array {
  const { codec, skip, params } = split(spec), { encode } = resolveViewCodec(codec, own);
  if (!encode) throw new Error(`${codec} only reads: it cannot write a file`);
  const data = encode(view, params);
  if (!skip) return data;
  if (view.head?.length !== skip) throw new Error(`${codec}: the view has no head of ${skip} bytes`);
  const out = new Uint8Array(skip + data.length);
  out.set(view.head); out.set(data, skip);
  return out;
}
