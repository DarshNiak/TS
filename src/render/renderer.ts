// Creates the three.js WebGPU renderer, which can also drive a WebGL2 backend.
// WebGL2 is used when:
//  - the browser has no WebGPU, or only a software adapter (SwiftShader / fallback
//    adapter: slow, and three's pipelines fail on it);
//  - WebGPU failed at startup earlier in this tab session (see watchWebGPU);
//  - the address has ?webgl (testing). ?webgpu forces WebGPU even on a software adapter.
import * as THREE from 'three/webgpu';

export type Backend = 'webgpu' | 'webgl2';

const FALLBACK_KEY = 'rte.forceWebGL';

// sessionStorage can be missing or throw (sandboxed frames, privacy modes)
function remembered(): boolean {
  try { return !!sessionStorage.getItem(FALLBACK_KEY); } catch { return false; }
}
function remember(): boolean {
  try { sessionStorage.setItem(FALLBACK_KEY, '1'); return true; } catch { return false; }
}

/** Pure: should this adapter be used, given what it reports about itself? */
export function adapterIsHardware(info: { isFallbackAdapter?: boolean; architecture?: string; vendor?: string; description?: string } | undefined): boolean {
  if (!info) return true; // older browsers report nothing; trust them
  if (info.isFallbackAdapter) return false;
  const text = `${info.vendor ?? ''} ${info.architecture ?? ''} ${info.description ?? ''}`;
  return !/swiftshader|llvmpipe|software|basic render/i.test(text);
}

async function webgpuUsable(): Promise<boolean> {
  const gpu = (navigator as unknown as { gpu?: { requestAdapter(o?: object): Promise<{ info?: object } | null> } }).gpu;
  if (!gpu) return false;
  try {
    const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' });
    return !!adapter && adapterIsHardware(adapter.info as Parameters<typeof adapterIsHardware>[0]);
  } catch {
    return false;
  }
}

export async function chooseBackend(params: URLSearchParams): Promise<Backend> {
  if (params.has('webgl')) return 'webgl2';
  if (params.has('webgpu')) return 'webgpu';
  if (remembered() || params.has('fallback')) return 'webgl2';
  return (await webgpuUsable()) ? 'webgpu' : 'webgl2';
}

export async function createRenderer(host: HTMLElement, want: Backend, pixelRatio = Math.min(window.devicePixelRatio || 1, 2)): Promise<{ renderer: THREE.WebGPURenderer; backend: Backend }> {
  const renderer = new THREE.WebGPURenderer({ antialias: true, forceWebGL: want === 'webgl2' });
  await renderer.init();
  const backend: Backend = (renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend ? 'webgpu' : 'webgl2';
  renderer.setPixelRatio(pixelRatio);
  renderer.setSize(host.clientWidth, host.clientHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.domElement.id = 'game-canvas';
  host.appendChild(renderer.domElement);
  return { renderer, backend };
}

/**
 * If WebGPU throws GPU errors in the first seconds (pipelines that fail to build, a lost
 * device), remember it for this tab and reload on WebGL2 instead of showing a blank screen.
 */
export function watchWebGPU(params: URLSearchParams, ms = 6000): void {
  if (params.has('webgpu')) return; // explicitly asked for; let it fail visibly
  const until = performance.now() + ms;
  const onError = (reason: unknown) => {
    if (performance.now() > until) return;
    const name = (reason as { name?: string })?.name ?? '';
    const msg = String((reason as { message?: string })?.message ?? reason);
    if (name === 'OperationError' || name === 'GPUPipelineError' || /webgpu|popErrorScope|device (was )?lost/i.test(msg)) {
      if (remember()) {
        location.reload();
      } else {
        // can't remember across a reload: reload with a flag in the address instead
        const u = new URL(location.href);
        u.searchParams.set('fallback', '1');
        location.replace(u.toString());
      }
    }
  };
  window.addEventListener('unhandledrejection', (e) => onError(e.reason));
  window.addEventListener('error', (e) => onError(e.error ?? e.message));
}
