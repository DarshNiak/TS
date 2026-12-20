// Which map to drive: Navsari (1:4, the whole district squeezed) or Amalsad–Bilimora (1:1, every
// building and road at true size). Saved on this device; ?map= in the address overrides it.
// Changing map reloads the game, like changing truck.
export type MapChoice = 'navsari' | 'amalsad';

const KEY = 'rte.map';
export const MAP_IDS: MapChoice[] = ['navsari', 'amalsad'];
export const MAP_LABEL: Record<MapChoice, string> = { navsari: 'Navsari', amalsad: 'Amalsad–Bilimora' };
export const MAP_SCALE: Record<MapChoice, string> = { navsari: '1:4', amalsad: '1:1 true size' };

const valid = (s: string | null): s is MapChoice => !!s && (MAP_IDS as string[]).includes(s);

/** The map to load: ?map=, else the saved choice, else Navsari. */
export function chosenMap(params: URLSearchParams): MapChoice {
  const q = params.get('map');
  if (valid(q)) return q;
  let saved: string | null = null;
  try { saved = localStorage.getItem(KEY); } catch { /* private mode */ }
  return valid(saved) ? saved : 'navsari';
}

/** Save the choice and reload on that map, at its depot. */
export function switchMap(id: MapChoice): void {
  const url = new URL(location.href);
  url.searchParams.delete('map');
  url.searchParams.delete('spawn'); // town names differ between maps
  try { localStorage.setItem(KEY, id); } catch { url.searchParams.set('map', id); } // private mode: keep it in the address
  if (url.href === location.href) location.reload();
  else location.replace(url.href);
}
