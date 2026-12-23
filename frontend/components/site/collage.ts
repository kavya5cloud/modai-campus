/**
 * The home page collage. Positions are fractions of the stage (tile centre) and widths are in design
 * pixels at 1440 x 900, scaled to the screen. `m` places a tile on narrow screens; tiles without it are
 * left out there. All artwork is our own: rendered scenes and a modAI screen.
 */
export type Tile = { src: string; x: number; y: number; w: number; ar: number; m?: [x: number, y: number, w: number] };

export const TILES: Tile[] = [
  { src: "aisle", x: 0.07, y: 0.065, w: 352, ar: 4 / 3, m: [0.1, 0.13, 190] },
  { src: "ridges", x: 0.335, y: 0.1, w: 254, ar: 2.58, m: [0.62, 0.09, 180] },
  { src: "torus", x: 0.492, y: 0.05, w: 112, ar: 3 / 4 },
  { src: "graph", x: 0.655, y: 0.055, w: 236, ar: 16 / 11 },
  { src: "chip", x: 0.93, y: 0.075, w: 344, ar: 4 / 3, m: [0.93, 0.2, 170] },
  { src: "thermal", x: 0.79, y: 0.225, w: 96, ar: 1, m: [0.5, 0.215, 74] },
  { src: "spectro", x: 0.085, y: 0.345, w: 212, ar: 1.6 },
  { src: "clusters", x: 0.946, y: 0.345, w: 136, ar: 1 },
  { src: "books", x: 0.045, y: 0.625, w: 168, ar: 11 / 16 },
  { src: "sheet", x: 0.142, y: 0.69, w: 104, ar: 1, m: [0.34, 0.835, 84] },
  { src: "plan", x: 0.935, y: 0.565, w: 252, ar: 16 / 11, m: [0.86, 0.84, 160] },
  { src: "facade", x: 0.792, y: 0.7, w: 98, ar: 19 / 28 },
  { src: "app-editor", x: 0.268, y: 0.725, w: 172, ar: 1.596 },
  { src: "fibre", x: 0.93, y: 0.86, w: 330, ar: 18 / 11, m: [0.88, 0.94, 230] },
  { src: "contour", x: 0.018, y: 0.89, w: 138, ar: 1 },
  { src: "page", x: 0.12, y: 0.96, w: 178, ar: 0.7, m: [0.12, 0.88, 120] },
  { src: "terrain", x: 0.7, y: 0.945, w: 178, ar: 1 },
  { src: "sea", x: 0.318, y: 0.965, w: 262, ar: 1.9 },
  { src: "notes", x: 0.52, y: 0.92, w: 250, ar: 4 / 3, m: [0.5, 0.935, 150] },
];
