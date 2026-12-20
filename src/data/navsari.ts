// Map phase 0: Navsari to Surat and Hazira, as source data for the world pipeline
// (src/world/pipeline.ts). This is the hand-made stand-in for an OpenStreetMap extract: real
// latitudes and longitudes of towns, roads, rivers and the coast, traced by hand and
// simplified. The pipeline projects them, scales them down (WORLD.scale) and finishes them.
// Names are in English, Hindi and Gujarati. Businesses are invented brands.

export type LatLon = [lat: number, lon: number];

export interface Names { en: string; hi: string; gu: string }

export type RoadClass = 'nh' | 'sh' | 'town';

export interface PlaceSrc {
  id: string;
  names: Names;
  at: LatLon;
  kind: 'city' | 'town' | 'village' | 'landmark' | 'port';
  /** built-up radius in game metres (0 = no buildings) */
  radius: number;
  /** tallest building, floors */
  floors: number;
  /** for places beyond the map edge: real km past the edge, for signs */
  beyondKm?: number;
}

export interface RoadSrc {
  id: string;
  cls: RoadClass;
  /** route number on signs and milestones, e.g. "NH 48" */
  ref?: string;
  names: Names;
  /** waypoints; a string is a place id (a shared junction), 'depot' is the depot gate, and
   *  '@road' is the nearest point on that road to the previous waypoint */
  path: (LatLon | string)[];
}

export interface RiverSrc { id: string; names: Names; path: LatLon[]; /** game metres */ width: number }

export const WORLD = {
  /** road surface height above the terrain model (matches GROUND_Y in sim/physics.ts) */
  lift: 0.06,
  /** projection origin: the RTE depot in Navsari. Game (0, 0) is the depot's centre. */
  origin: [20.932, 72.962] as LatLon,
  /** game metres per real metre: towns and highways are a 1:12 recreation */
  scale: 1 / 12,
  /** map tiles are square, this many game metres */
  tile: 1000,
  /** terrain grid spacing inside a tile, m (tile / cells) */
  cells: 125,
  /** sea and river water level, m */
  water: -0.8,
};

export const PLACES: PlaceSrc[] = [
  { id: 'navsari', names: { en: 'Navsari', hi: 'नवसारी', gu: 'નવસારી' }, at: [20.946, 72.927], kind: 'town', radius: 420, floors: 5 },
  { id: 'jalalpore', names: { en: 'Jalalpore', hi: 'जलालपोर', gu: 'જલાલપોર' }, at: [20.931, 72.897], kind: 'town', radius: 170, floors: 3 },
  { id: 'vijalpore', names: { en: 'Vijalpore', hi: 'विजलपोर', gu: 'વિજલપોર' }, at: [20.925, 72.935], kind: 'village', radius: 0, floors: 3 },
  { id: 'eru', names: { en: 'Eru', hi: 'एरु', gu: 'એરુ' }, at: [20.947, 72.976], kind: 'village', radius: 90, floors: 2 },
  { id: 'dandi', names: { en: 'Dandi', hi: 'दांडी', gu: 'દાંડી' }, at: [20.889, 72.803], kind: 'landmark', radius: 90, floors: 2 },
  { id: 'matwad', names: { en: 'Matwad', hi: 'मटवाड', gu: 'મટવાડ' }, at: [20.905, 72.845], kind: 'village', radius: 70, floors: 2 },
  { id: 'amalsad', names: { en: 'Amalsad', hi: 'अमलसाड', gu: 'અમલસાડ' }, at: [20.866, 72.968], kind: 'village', radius: 90, floors: 2 },
  { id: 'gandevi', names: { en: 'Gandevi', hi: 'गणदेवी', gu: 'ગણદેવી' }, at: [20.814, 72.996], kind: 'town', radius: 170, floors: 3 },
  { id: 'bilimora', names: { en: 'Bilimora', hi: 'बिलिमोरा', gu: 'બીલીમોરા' }, at: [20.769, 72.961], kind: 'town', radius: 230, floors: 4 },
  { id: 'chikhli', names: { en: 'Chikhli', hi: 'चीखली', gu: 'ચીખલી' }, at: [20.758, 73.063], kind: 'town', radius: 150, floors: 3 },
  { id: 'maroli', names: { en: 'Maroli', hi: 'मरोली', gu: 'મરોલી' }, at: [21.012, 72.899], kind: 'village', radius: 90, floors: 2 },
  { id: 'sachin', names: { en: 'Sachin', hi: 'सचिन', gu: 'સચિન' }, at: [21.082, 72.872], kind: 'town', radius: 200, floors: 4 },
  { id: 'palsana', names: { en: 'Palsana', hi: 'पलसाणा', gu: 'પલસાણા' }, at: [21.082, 72.976], kind: 'village', radius: 110, floors: 3 },
  { id: 'udhna', names: { en: 'Udhna', hi: 'उधना', gu: 'ઉધના' }, at: [21.165, 72.843], kind: 'town', radius: 230, floors: 6 },
  { id: 'surat', names: { en: 'Surat', hi: 'सूरत', gu: 'સુરત' }, at: [21.195, 72.826], kind: 'city', radius: 650, floors: 14 },
  { id: 'kadodara', names: { en: 'Kadodara', hi: 'कडोदरा', gu: 'કડોદરા' }, at: [21.172, 72.953], kind: 'village', radius: 120, floors: 3 },
  { id: 'ichchhapor', names: { en: 'Ichchhapor', hi: 'इच्छापोर', gu: 'ઇચ્છાપોર' }, at: [21.146, 72.712], kind: 'village', radius: 110, floors: 3 },
  { id: 'hazira', names: { en: 'Hazira Port', hi: 'हजीरा बंदरगाह', gu: 'હજીરા બંદર' }, at: [21.122, 72.668], kind: 'port', radius: 0, floors: 0 },
  // junctions with no town of their own
  { id: 'nh48-navsari', names: { en: 'NH 48', hi: 'रा.रा. 48', gu: 'રા.ધો. 48' }, at: [20.948, 73.011], kind: 'village', radius: 0, floors: 0 },
  { id: 'nh48-chikhli', names: { en: 'NH 48', hi: 'रा.रा. 48', gu: 'રા.ધો. 48' }, at: [20.762, 73.058], kind: 'village', radius: 0, floors: 0 },
  // far ends of the corridor, beyond the map (shown on signs)
  { id: 'mumbai', names: { en: 'Mumbai', hi: 'मुंबई', gu: 'મુંબઈ' }, at: [20.735, 73.072], kind: 'village', radius: 0, floors: 0, beyondKm: 238 },
  { id: 'vadodara', names: { en: 'Vadodara', hi: 'वडोदरा', gu: 'વડોદરા' }, at: [21.215, 72.94], kind: 'village', radius: 0, floors: 0, beyondKm: 128 },
];

const NH: Names = { en: 'NH 48', hi: 'राष्ट्रीय राजमार्ग 48', gu: 'રાષ્ટ્રીય ધોરીમાર્ગ 48' };

export const ROADS: RoadSrc[] = [
  { id: 'nh48', cls: 'nh', ref: 'NH 48', names: NH, path: ['mumbai', 'nh48-chikhli', [20.80, 73.047], [20.868, 73.031], 'nh48-navsari', [21.00, 73.0], 'palsana', [21.13, 72.962], 'kadodara', 'vadodara'] },
  { id: 'navsari-surat', cls: 'sh', ref: 'SH 6', names: { en: 'Navsari–Surat Road', hi: 'नवसारी–सूरत मार्ग', gu: 'નવસારી–સુરત માર્ગ' }, path: ['navsari', [20.968, 72.924], 'maroli', [21.045, 72.884], 'sachin', [21.125, 72.858], 'udhna', 'surat'] },
  { id: 'navsari-nh48', cls: 'sh', ref: 'SH 701', names: { en: 'Navsari–Bardoli Road', hi: 'नवसारी–बारडोली मार्ग', gu: 'નવસારી–બારડોલી માર્ગ' }, path: ['navsari', [20.949, 72.952], 'eru', 'nh48-navsari'] },
  { id: 'dandi-road', cls: 'sh', ref: 'SH 6', names: { en: 'Dandi Road', hi: 'दांडी मार्ग', gu: 'દાંડી માર્ગ' }, path: ['navsari', 'jalalpore', [20.918, 72.868], 'matwad', [20.896, 72.822], 'dandi'] },
  { id: 'gandevi-road', cls: 'sh', ref: 'SH 88', names: { en: 'Gandevi Road', hi: 'गणदेवी मार्ग', gu: 'ગણદેવી માર્ગ' }, path: ['navsari', [20.915, 72.952], 'amalsad', [20.84, 72.985], 'gandevi', [20.79, 72.982], 'bilimora'] },
  { id: 'bilimora-chikhli', cls: 'sh', ref: 'SH 88', names: { en: 'Bilimora–Chikhli Road', hi: 'बिलिमोरा–चीखली मार्ग', gu: 'બીલીમોરા–ચીખલી માર્ગ' }, path: ['bilimora', [20.763, 73.01], 'chikhli', 'nh48-chikhli'] },
  { id: 'sachin-palsana', cls: 'sh', ref: 'SH 168', names: { en: 'Sachin–Palsana Road', hi: 'सचिन–पलसाणा मार्ग', gu: 'સચિન–પલસાણા માર્ગ' }, path: ['sachin', [21.085, 72.925], 'palsana'] },
  { id: 'surat-kadodara', cls: 'sh', ref: 'NH 53', names: { en: 'Surat–Kadodara Road', hi: 'सूरत–कडोदरा मार्ग', gu: 'સુરત–કડોદરા માર્ગ' }, path: ['surat', [21.183, 72.89], 'kadodara'] },
  { id: 'hazira-road', cls: 'sh', ref: 'SH 6', names: { en: 'Hazira Road', hi: 'हजीरा मार्ग', gu: 'હજીરા માર્ગ' }, path: ['surat', [21.172, 72.78], 'ichchhapor', [21.132, 72.69], 'hazira'] },
  // the depot's own lane: from the gate (game metres, south of the yard) to the Gandevi road
  { id: 'depot-lane', cls: 'town', names: { en: 'RTE Depot', hi: 'आरटीई डिपो', gu: 'આરટીઈ ડેપો' }, path: ['depot', [20.9205, 72.962], '@gandevi-road'] },
];

export const RIVERS: RiverSrc[] = [
  { id: 'purna', names: { en: 'Purna', hi: 'पूर्णा', gu: 'પૂર્ણા' }, width: 42, path: [[20.99, 73.07], [20.975, 73.02], [20.973, 72.975], [20.97, 72.93], [20.972, 72.88], [20.972, 72.83], [20.975, 72.74]] },
  { id: 'ambika', names: { en: 'Ambika', hi: 'अंबिका', gu: 'અંબિકા' }, width: 38, path: [[20.83, 73.09], [20.805, 73.03], [20.792, 72.985], [20.786, 72.94], [20.776, 72.89], [20.772, 72.83]] },
  { id: 'mindhola', names: { en: 'Mindhola', hi: 'मींढोला', gu: 'મીંઢોળા' }, width: 30, path: [[21.07, 73.04], [21.047, 72.96], [21.04, 72.885], [21.032, 72.8], [21.026, 72.69]] },
  { id: 'tapi', names: { en: 'Tapi', hi: 'तापी', gu: 'તાપી' }, width: 70, path: [[21.26, 72.88], [21.215, 72.836], [21.193, 72.775], [21.172, 72.71], [21.14, 72.64], [21.13, 72.55]] },
];

/** The Arabian Sea is west of this line (north to south). */
export const COAST: LatLon[] = [
  [21.26, 72.57], [21.14, 72.60], [21.10, 72.635], [21.06, 72.70], [21.0, 72.745], [20.93, 72.78],
  [20.885, 72.785], [20.82, 72.825], [20.76, 72.865], [20.70, 72.88],
];

/** The playable area: tiles are made for this box. */
export const BOUNDS = { south: 20.735, north: 21.215, west: 72.62, east: 73.075 };

/** Toll plaza on NH48 (structure only until M5). */
export const TOLL = { names: { en: 'Boriach Toll Plaza', hi: 'बोरियाच टोल प्लाज़ा', gu: 'બોરીયાચ ટોલ પ્લાઝા' }, road: 'nh48', at: [20.872, 73.03] as LatLon };
