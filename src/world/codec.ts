// Small helpers to pack and unpack tile data (base64 byte arrays), usable in the browser and in
// Node without pulling in the world pipeline.
import type { TileData } from './tiles';

// Node's Buffer when there is one (the build), else atob/btoa (the browser)
const NodeBuffer = (globalThis as { Buffer?: { from(a: unknown, b?: unknown, c?: unknown): { toString(e: string): string } & ArrayLike<number> } }).Buffer;

/** Encode bytes as base64 (browser and Node). */
export function b64(bytes: Uint8Array): string {
  if (NodeBuffer) return NodeBuffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}

/** Decode a base64 string to bytes (browser and Node). */
export function unb64(s: string): Uint8Array {
  if (NodeBuffer) return new Uint8Array(NodeBuffer.from(s, 'base64'));
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** A tile's heights as metres. */
export function tileHeights(t: TileData): Float32Array {
  const b = unb64(t.h);
  const i16 = new Int16Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  const out = new Float32Array(i16.length);
  for (let i = 0; i < i16.length; i++) out[i] = i16[i] / 100;
  return out;
}

export const tileKey = (tx: number, tz: number) => `${tx},${tz}`;
