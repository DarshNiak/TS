import { describe, expect, it } from 'vitest';
import { adapterIsHardware } from '../src/render/renderer';

describe('WebGPU adapter check', () => {
  it('accepts real GPUs and unknown adapters', () => {
    expect(adapterIsHardware({ vendor: 'nvidia', architecture: 'ampere' })).toBe(true);
    expect(adapterIsHardware({ vendor: 'apple', architecture: 'metal-3' })).toBe(true);
    expect(adapterIsHardware(undefined)).toBe(true);
  });
  it('rejects software adapters', () => {
    expect(adapterIsHardware({ vendor: 'google', architecture: 'swiftshader' })).toBe(false);
    expect(adapterIsHardware({ isFallbackAdapter: true, vendor: 'x' })).toBe(false);
    expect(adapterIsHardware({ description: 'Microsoft Basic Render Driver' })).toBe(false);
  });
});
