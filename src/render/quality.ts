// Graphics quality by device. Phones and tablets get a lighter preset: fewer pixels (their
// screens are dense enough that 1.5x looks sharp), a smaller shadow map and fewer trees.
// ?hq / ?lq in the address force one or the other.

export interface Quality { name: 'high' | 'low'; pixelRatio: number; shadowSize: number; trees: number }

/** A phone or tablet: touch first, no mouse hover. ?touch forces it (for testing on a desktop). */
export function isTouchDevice(params: URLSearchParams): boolean {
  if (params.has('touch')) return true;
  if (params.has('notouch') || typeof matchMedia === 'undefined') return false;
  return matchMedia('(pointer: coarse)').matches && matchMedia('(hover: none)').matches;
}

export function chooseQuality(params: URLSearchParams, touch: boolean): Quality {
  const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
  const low = params.has('lq') || (touch && !params.has('hq'));
  return low
    ? { name: 'low', pixelRatio: Math.min(dpr, 1.5), shadowSize: 1024, trees: 300 }
    : { name: 'high', pixelRatio: Math.min(dpr, 2), shadowSize: 2048, trees: 600 };
}
