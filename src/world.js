// Terrain: domain-warped ridged multifractal mountains around a flyable valley.
// The route repeats every LOOP metres: desert → forest river → open sea → city canal → desert.
export const GROUND = -14;
export const WATER = GROUND - 1.1;
export const GOAL = 6000, LOOP = 6000;
// runways: one from d = -100 to 340 (takeoff), the same again at GOAL (landing)
export const RUNWAY_MID = 120, RUNWAY_HALF = 220;
export const REST = GROUND + 1.65; // height of a jet standing on its wheels
export const CHUNK = 120, COUNT = 7, WIDTH = 560, NX = 240, NZ = 60;

export const hash = (x, y) => { let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// value noise; also leaves its gradient in dX / dY for the erosion damping below
let dX = 0, dY = 0;
export function noise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1), k = a - b - c + d;
  dX = 6 * xf * (1 - xf) * (b - a + k * v); dY = 6 * yf * (1 - yf) * (c - a + k * u);
  return a + (b - a) * u + (c - a) * v + k * u * v;
}

// Ridged multifractal: sharp crests (1-|n|)², detail grows on ridges (weight) and
// is damped on steep accumulated slopes, which leaves eroded gullies and smooth fans.
export function ridged(x, y) {
  let sum = 0, amp = .56, weight = 1, gx = 0, gy = 0;
  for (let i = 0; i < 7; i++) {
    const s = noise(x, y) * 2 - 1;
    let n = 1 - Math.abs(s); n *= n;
    gx += dX * amp; gy += dY * amp;
    sum += n * amp * weight / (1 + (gx * gx + gy * gy) * .12);
    weight = Math.min(1, Math.max(0, n * 1.9));
    const nx = x * 1.62 - y * 1.21 + 17.3; y = x * 1.21 + y * 1.62 + 9.1; x = nx;
    amp *= .5;
  }
  return sum;
}

// biome weights along the route (the same function exists in GLSL, see shaders.js)
export function zones(d) {
  const m = ((d % LOOP) + LOOP) % LOOP;
  const win = (a, b) => smooth(a - 110, a + 110, m) * (1 - smooth(b - 110, b + 110, m));
  const forest = win(450, 1600), sea = win(1600, 2900), city = win(2900, 4400);
  return { forest, sea, city, desert: Math.max(0, 1 - forest - sea - city) };
}
export const riverCentre = (d) => Math.sin(d * .011) * 9 + Math.sin(d * .031 + 2) * 4;

export function heightAt(x, d) {
  const z = zones(d), ax = Math.abs(x);
  const wx = x + (noise(x * .012, d * .012) - .5) * 34;
  const side = smooth(30 + z.city * 62 + z.sea * 36, 105 + z.city * 75 + z.sea * 50, Math.abs(wx));
  let floor = 0;
  if (z.desert > 0) {
    const dune = Math.pow(1 - Math.abs(Math.sin(d * .045 + noise(x * .03, d * .02) * 6)), 2) * 5 * smooth(10, 34, ax) * (1 - side) + Math.max(0, noise(x * .11, d * .11) - .78) * 9 * smooth(12, 18, ax);
    floor += z.desert * dune;
  }
  if (z.forest > 0) {
    const hills = (noise(x * .035, d * .035) * .7 + noise(x * .09, d * .09) * .3) * 4.2;
    const bank = (noise(x * .07, d * .045) - .5) * 9 + (noise(x * .2, d * .14) - .5) * 3; // ragged shoreline
    const river = 1 - smooth(5, 15, Math.abs(x - riverCentre(d) + bank));
    floor += z.forest * (hills * (1 - river) - 4 * river);
  }
  if (z.city > 0) floor += z.city * (-5 * (1 - smooth(14, 16, ax)));
  if (z.sea > 0) floor += z.sea * (-7 + Math.max(0, noise(x * .045, d * .045) - .7) * 34 * smooth(30, 45, ax));
  const mass = .45 + noise(x * .006, d * .006) * 1.15;
  const q = noise(wx * .02, d * .02) - .5; // second domain warp bends the ridge lines
  return GROUND + floor + (side > 0 ? side * ridged(wx * .0135 + q * .45, d * .0135 - q * .45) * 76 * mass : 0);
}

// lateral grid: dense in the flight corridor, coarse far away
const columnX = (i) => { const u = i / NX * 2 - 1; return WIDTH / 2 * (.42 * u + .58 * u * u * u); };
const XS = Array.from({ length: NX + 3 }, (_, i) => columnX(i - 1));

// fill interleaved [position, normal] grid for the chunk that starts at distance d0.
// Returns the height grid too, so props can be placed without re-evaluating noise.
export function fillChunk(out, d0) {
  const steps = chunkSteps(out, d0);
  let s = steps.next();
  while (!s.done) s = steps.next();
  return s.value;
}
// the same work in small slices, so a new chunk can be built over several frames
export function* chunkSteps(out, d0) {
  const dz = CHUNK / NZ, W = NX + 3, h = new Float32Array(W * (NZ + 3));
  for (let j = 0; j < NZ + 3; j++) {
    for (let i = 0; i < W; i++) h[j * W + i] = heightAt(XS[i], d0 + (j - 1) * dz);
    if (j % 3 === 2) yield;
  }
  let k = 0;
  for (let j = 1; j <= NZ + 1; j++) for (let i = 1; i <= NX + 1; i++) {
    const c = j * W + i;
    const nx = (h[c - 1] - h[c + 1]) / (XS[i + 1] - XS[i - 1]), nz = (h[c + W] - h[c - W]) / (2 * dz), l = Math.hypot(nx, 1, nz);
    out[k++] = XS[i]; out[k++] = h[c]; out[k++] = -(j - 1) * dz; out[k++] = nx / l; out[k++] = 1 / l; out[k++] = nz / l;
  }
  return out;
}
// terrain indices stored column by column, so a range of columns is one draw call
export function columnIndices(nx = NX, nz = NZ) {
  const idx = new Uint32Array(nx * nz * 6); let k = 0;
  for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
    const a = j * (nx + 1) + i, b = a + nx + 1;
    idx.set([a, a + 1, b, a + 1, b + 1, b], k); k += 6;
  }
  return idx;
}
// which columns fall inside -half..half metres: [first, count]
export function visibleColumns(half) {
  let a = 0, b = NX;
  while (a < NX && XS[a + 2] < -half) a++;
  while (b > a && XS[b] > half) b--;
  return [a, b - a];
}
export function gridIndices(nx = NX, nz = NZ) {
  const idx = new Uint32Array(nx * nz * 6); let k = 0;
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const a = j * (nx + 1) + i, b = a + nx + 1;
    idx.set([a, a + 1, b, a + 1, b + 1, b], k); k += 6;
  }
  return idx;
}
