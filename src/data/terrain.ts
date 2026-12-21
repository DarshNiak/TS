// Made by tools/terrain/build.py: the real ground heights grid (public/terrain/amalsad.json).
// Base64 of: heights in cm above sea level (int16), then ESA WorldCover land cover (uint8), row by row
// from the north-west corner; x east and z south in metres from the depot.
export const TERRAIN = {"x0": -3220.0, "z0": -3040.0, "step": 20.0, "nx": 470, "nz": 555, "depot": 7.13, "origin": [20.817589, 72.945918], "bounds": {"west": 72.915, "east": 73.005, "south": 20.745, "north": 20.845}} as const;
