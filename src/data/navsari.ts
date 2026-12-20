// The Navsari map: constants for the world pipeline (src/world/pipeline.ts) and the places on
// it, with their names in English, Hindi and Gujarati. The roads, rivers, sea and town density
// come from real map data (src/data/real/navsari.json, made by tools/realmap from Overture
// Maps / OpenStreetMap). Everything is a 1:4 recreation: real distances are a quarter as long
// in the game, roads keep their real widths. Businesses are invented brands.

export type LatLon = [lat: number, lon: number];

export interface Names { en: string; hi: string; gu: string }

/** nh: national highway / expressway (divided), major: other main roads (4 lanes), sh: state
 *  highway or district road (2 lanes), town: town streets, lane: narrow lanes in the towns */
export type RoadClass = 'nh' | 'major' | 'sh' | 'town' | 'lane';

export interface PlaceSrc {
  id: string;
  names: Names;
  at: LatLon;
  kind: 'city' | 'town' | 'village' | 'landmark' | 'port';
  /** built-up radius in game metres (for the map and town boards; buildings follow the real density) */
  radius: number;
  /** tallest building, floors */
  floors: number;
  /** for places beyond the map edge: real km past the edge, for signs */
  beyondKm?: number;
}

export const WORLD = {
  /** road surface height above the terrain model (matches GROUND_Y in sim/physics.ts) */
  lift: 0.06,
  /** projection origin: the RTE depot east of Navsari (picked by tools/realmap). Game (0, 0) is the depot's centre. */
  origin: [20.937694, 72.959385] as LatLon,
  /** game metres per real metre */
  scale: 1 / 4,
  /** map tiles are square, this many game metres */
  tile: 1000,
  /** terrain grid spacing inside a tile, m (tile / cells) */
  cells: 125,
  /** sea and river water level, m */
  water: -0.8,
};

export const PLACES: PlaceSrc[] = [
  { id: 'navsari', names: { en: 'Navsari', hi: 'नवसारी', gu: 'નવસારી' }, at: [20.946, 72.927], kind: 'town', radius: 650, floors: 5 },
  { id: 'jalalpore', names: { en: 'Jalalpore', hi: 'जलालपोर', gu: 'જલાલપોર' }, at: [20.931, 72.897], kind: 'town', radius: 250, floors: 3 },
  { id: 'vijalpore', names: { en: 'Vijalpore', hi: 'विजलपोर', gu: 'વિજલપોર' }, at: [20.925, 72.935], kind: 'village', radius: 0, floors: 3 },
  { id: 'eru', names: { en: 'Eru', hi: 'एरु', gu: 'એરુ' }, at: [20.947, 72.976], kind: 'village', radius: 120, floors: 2 },
  { id: 'dandi', names: { en: 'Dandi', hi: 'दांडी', gu: 'દાંડી' }, at: [20.889, 72.803], kind: 'landmark', radius: 120, floors: 2 },
  { id: 'matwad', names: { en: 'Matwad', hi: 'मटवाड', gu: 'મટવાડ' }, at: [20.905, 72.845], kind: 'village', radius: 90, floors: 2 },
  { id: 'amalsad', names: { en: 'Amalsad', hi: 'अमलसाड', gu: 'અમલસાડ' }, at: [20.866, 72.968], kind: 'village', radius: 120, floors: 2 },
  { id: 'gandevi', names: { en: 'Gandevi', hi: 'गणदेवी', gu: 'ગણદેવી' }, at: [20.814, 72.996], kind: 'town', radius: 250, floors: 3 },
  { id: 'bilimora', names: { en: 'Bilimora', hi: 'बिलिमोरा', gu: 'બીલીમોરા' }, at: [20.769, 72.961], kind: 'town', radius: 400, floors: 4 },
  { id: 'chikhli', names: { en: 'Chikhli', hi: 'चीखली', gu: 'ચીખલી' }, at: [20.758, 73.063], kind: 'town', radius: 250, floors: 3 },
  { id: 'maroli', names: { en: 'Maroli', hi: 'मरोली', gu: 'મરોલી' }, at: [21.012, 72.899], kind: 'village', radius: 150, floors: 2 },
  { id: 'sachin', names: { en: 'Sachin', hi: 'सचिन', gu: 'સચિન' }, at: [21.082, 72.872], kind: 'town', radius: 400, floors: 4 },
  { id: 'palsana', names: { en: 'Palsana', hi: 'पलसाणा', gu: 'પલસાણા' }, at: [21.082, 72.976], kind: 'village', radius: 180, floors: 3 },
  { id: 'udhna', names: { en: 'Udhna', hi: 'उधना', gu: 'ઉધના' }, at: [21.165, 72.843], kind: 'town', radius: 450, floors: 6 },
  { id: 'surat', names: { en: 'Surat', hi: 'सूरत', gu: 'સુરત' }, at: [21.195, 72.826], kind: 'city', radius: 2000, floors: 14 },
  { id: 'kadodara', names: { en: 'Kadodara', hi: 'कडोदरा', gu: 'કડોદરા' }, at: [21.172, 72.953], kind: 'village', radius: 200, floors: 3 },
  { id: 'ichchhapor', names: { en: 'Ichchhapor', hi: 'इच्छापोर', gu: 'ઇચ્છાપોર' }, at: [21.146, 72.712], kind: 'village', radius: 180, floors: 3 },
  { id: 'hazira', names: { en: 'Hazira Port', hi: 'हजीरा बंदरगाह', gu: 'હજીરા બંદર' }, at: [21.122, 72.668], kind: 'port', radius: 0, floors: 0 },
  // far ends of the corridor, beyond the map (shown on signs)
  { id: 'mumbai', names: { en: 'Mumbai', hi: 'मुंबई', gu: 'મુંબઈ' }, at: [20.735, 73.072], kind: 'village', radius: 0, floors: 0, beyondKm: 238 },
  { id: 'vadodara', names: { en: 'Vadodara', hi: 'वडोदरा', gu: 'વડોદરા' }, at: [21.215, 72.94], kind: 'village', radius: 0, floors: 0, beyondKm: 128 },
];

/** The playable area: tiles are made for this box (the same as the real data's bounds). */
export const BOUNDS = { south: 20.735, north: 21.215, west: 72.62, east: 73.075 };

/** Toll plaza on NH 48 (structure only until M5). */
export const TOLL = { names: { en: 'Boriach Toll Plaza', hi: 'बोरियाच टोल प्लाज़ा', gu: 'બોરીયાચ ટોલ પ્લાઝા' }, ref: 'NH 48', at: [20.872, 73.03] as LatLon };
