// The map: Amalsad to Bilimora in South Gujarat, at true size (1:1). Roads, railways, rivers,
// buildings, towns, landmarks, land cover, the colour of the ground and the lie of the land all
// come from real data (src/data/real/amalsad.json, made by tools/realmap from Overture Maps /
// OpenStreetMap, ESA WorldCover, Copernicus Sentinel-2 and the Copernicus DEM). This file holds
// the constants of the world pipeline and the towns beyond the map edge that signs point to.

export type LatLon = [lat: number, lon: number];

export interface Names { en: string; hi: string; gu: string }

/** nh: national highway (divided), major: four-lane main road, sh: state highway (two lanes),
 *  town: district and town roads, lane: single-lane village roads and residential streets */
export type RoadClass = 'nh' | 'major' | 'sh' | 'town' | 'lane';

export interface PlaceSrc {
  id: string;
  names: Names;
  at: LatLon;
  kind: 'city' | 'town' | 'village' | 'landmark' | 'port';
  /** built-up radius, m (for the map and town boards) */
  radius: number;
  /** for places beyond the map edge: real km past the edge, for signs */
  beyondKm?: number;
}

export const WORLD = {
  /** road surface height above the terrain model (matches GROUND_Y in sim/physics.ts) */
  lift: 0.06,
  /** projection origin: the RTE depot at Amalsad (picked by tools/realmap). Game (0, 0) is its centre. */
  origin: [20.817589, 72.945918] as LatLon,
  /** game metres per real metre */
  scale: 1,
  /** map tiles are square, this many metres */
  tile: 1000,
  /** terrain grid spacing inside a tile, m (tile / cells) */
  cells: 125,
  /** river water level, m */
  water: -0.8,
};

/** The playable area: tiles are made for this box (the same as the real data's bounds). */
export const BOUNDS = { south: 20.75, north: 20.835, west: 72.935, east: 72.995 };

/** Towns beyond the map edges: signs point to them along the road that leaves the map towards each. */
export const BEYOND: PlaceSrc[] = [
  { id: 'navsari', names: { en: 'Navsari', hi: 'नवसारी', gu: 'નવસારી' }, at: [20.947, 72.952], kind: 'town', radius: 0, beyondKm: 13 },
  { id: 'gandevi', names: { en: 'Gandevi', hi: 'गणदेवी', gu: 'ગણદેવી' }, at: [20.812, 72.996], kind: 'town', radius: 0, beyondKm: 1 },
  { id: 'chikhli', names: { en: 'Chikhli', hi: 'चीखली', gu: 'ચીખલી' }, at: [20.758, 73.063], kind: 'town', radius: 0, beyondKm: 8 },
  { id: 'valsad', names: { en: 'Valsad', hi: 'वलसाड', gu: 'વલસાડ' }, at: [20.599, 72.934], kind: 'town', radius: 0, beyondKm: 19 },
];
