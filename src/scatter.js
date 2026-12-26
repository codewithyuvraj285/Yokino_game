// Procedural foliage and city: meshes plus deterministic placement per terrain chunk.
import { Builder, KIND, norm, sub, cross } from './gl.js';
import { CHUNK, GROUND, WATER, hash, noise, heightAt, zones, LOOP } from './world.js';

const TAU = Math.PI * 2;
// deterministic random stream
const stream = (seed) => { let i = 0; return () => hash(seed, i++); };

// ---------- plant meshes (base at the origin, about 1 unit tall) ----------
// a leaf card: small diamond; its normal points away from the crown so it shades as a volume
function leaf(b, c, size, color, r, up) {
  const a = r() * TAU, tilt = (r() - .5) * 1.6;
  const u = [Math.cos(a) * size, Math.sin(tilt) * size * .7, Math.sin(a) * size];
  const v = [-Math.sin(a) * size * .6, Math.cos(tilt) * size * .35, Math.cos(a) * size * .6];
  const n = norm([c[0], (c[1] - up) * 1.3 + .12, c[2]]);
  const at = (p, q) => c.map((x, i) => x + u[i] * p + v[i] * q);
  b.tri(at(-1, 0), at(0, -1), at(1, 0), color, n, n, n); b.tri(at(-1, 0), at(1, 0), at(0, 1), color, n, n, n);
}
const shade = (c, k) => c.map((v) => v * k);
function trunk(b, h, r0, r1, color, bend = 0, seg = 6) {
  b.material(0, .95);
  b.surface([0, .5, 1].map((t) => Array.from({ length: seg }, (_, i) => {
    const a = i / seg * TAU, r = r0 + (r1 - r0) * t; return [Math.cos(a) * r + bend * t * t, h * t, -Math.sin(a) * r];
  })), color);
}
function pine(gl) {
  const b = new Builder(), r = stream(11);
  trunk(b, .5, .035, .022, [.05, .03, .017]);
  b.material(0, .85, 0, KIND.leaf);
  for (let k = 0; k < 6; k++) {
    const y = .2 + k * .125, R = .3 * (1 - k / 7.5), tip = y + .25 * (1 - k / 12), seg = 11;
    const rim = Array.from({ length: seg }, (_, i) => { const a = (i + k * .37) / seg * TAU, rr = R * (i % 2 ? .66 : 1.08); return [Math.cos(a) * rr, y + (i % 2 ? .035 : -.02), Math.sin(a) * rr]; });
    for (let i = 0; i < seg; i++) {
      const a = rim[i], c = rim[(i + 1) % seg], col = shade([.018, .062, .03], .75 + k * .07 + r() * .25);
      b.tri(a, [0, tip, 0], c, col, norm([a[0], R * .8, a[2]]), [0, 1, 0], norm([c[0], R * .8, c[2]]));
    }
  }
  return b.build(gl);
}
function broadleaf(gl) {
  const b = new Builder(), r = stream(23);
  trunk(b, .45, .045, .03, [.07, .045, .025]);
  for (const [x, z] of [[.16, .05], [-.14, .09], [.01, -.17]]) b.slab([[0, .3, 0], [.012, .3, 0], [x + .012, .6, z], [x, .6, z]], .014, [.07, .045, .025]);
  b.material(0, .8, 0, KIND.leaf);
  for (const [cx, cy, cz, R] of [[0, .72, 0, .25], [.2, .56, .06, .18], [-.19, .6, .1, .19], [0, .55, -.2, .18]]) {
    for (let i = 0; i < 26; i++) {
      const y = r() * 2 - 1, a = r() * TAU, s = Math.sqrt(1 - y * y), d = R * (.55 + r() * .45);
      leaf(b, [cx + Math.cos(a) * s * d, cy + y * d * .85, cz + Math.sin(a) * s * d], .086, shade([.055, .12, .022], .6 + (y + 1) * .35 + r() * .2), r, .55);
    }
  }
  return b.build(gl);
}
function palm(gl) {
  const b = new Builder(), r = stream(37), top = .16;
  trunk(b, .82, .035, .022, [.11, .07, .035], top, 7);
  b.material(0, .7, 0, KIND.leaf);
  for (let k = 0; k < 9; k++) {
    const a = k / 9 * TAU + r() * .4, len = .38 + r() * .12;
    const at = (t) => [top + Math.cos(a) * len * t, .82 + Math.sin(t * Math.PI * .8) * .13 - t * t * .14, Math.sin(a) * len * t];
    for (let s = 0; s < 5; s++) {
      const p = at(s / 5), q = at((s + 1) / 5), w0 = .075 * Math.sin((s / 5 * .85 + .15) * Math.PI), w1 = .075 * Math.sin(((s + 1) / 5 * .85 + .15) * Math.PI);
      const side = (v, w, sign) => [v[0] - Math.sin(a) * w * sign, v[1] - w * .45, v[2] + Math.cos(a) * w * sign];
      for (const sign of [-1, 1]) {
        const col = shade([.06, .13, .025], .8 + r() * .35);
        b.tri(p, side(p, w0, sign), side(q, w1, sign), col, [0, 1, 0], [0, 1, 0], [0, 1, 0]);
        b.tri(p, side(q, w1, sign), q, col, [0, 1, 0], [0, 1, 0], [0, 1, 0]);
      }
    }
  }
  return b.build(gl);
}
function cactus(gl) {
  const b = new Builder(), col = [.045, .1, .045];
  b.material(0, .75);
  const column = (x, y0, y1, r) => b.surface([[y0, r], [y1 - r, r], [y1 - r * .35, r * .72], [y1, 0]].map(([y, rr]) => Array.from({ length: 10 }, (_, i) => {
    const a = i / 10 * TAU, k = i % 2 ? .82 : 1; return [x + Math.cos(a) * rr * k, y, -Math.sin(a) * rr * k];
  })), col);
  column(0, 0, 1, .085);
  column(.22, .42, .78, .05); column(-.2, .3, .66, .048);
  b.slab([[0, .42, 0], [.22, .42, 0], [.22, .5, 0], [0, .5, 0]], .07, col);
  b.slab([[-.2, .3, 0], [0, .3, 0], [0, .38, 0], [-.2, .38, 0]], .07, col);
  return b.build(gl);
}
function bush(gl) {
  const b = new Builder(), r = stream(41);
  b.material(0, .85, 0, KIND.leaf);
  for (let i = 0; i < 46; i++) {
    const y = r(), a = r() * TAU, d = .5 * Math.sqrt(1 - y * y * .8) * (.5 + r() * .5);
    leaf(b, [Math.cos(a) * d, .12 + y * .55, Math.sin(a) * d], .15, shade([.07, .11, .026], .6 + y * .7), r, .1);
  }
  return b.build(gl);
}
function grass(gl) {
  const b = new Builder(), r = stream(53);
  b.material(0, .9, 0, KIND.leaf);
  for (let i = 0; i < 9; i++) {
    const a = r() * TAU, x = (r() - .5) * .8, z = (r() - .5) * .8, h = .6 + r() * .5, lean = (r() - .5) * .5;
    const n = [0, 1, 0];
    b.tri([x - Math.cos(a) * .07, 0, z - Math.sin(a) * .07], [x + lean, h, z + lean * .5], [x + Math.cos(a) * .07, 0, z + Math.sin(a) * .07], shade([.11, .17, .035], .7 + r() * .6), n, n, n);
  }
  return b.build(gl);
}

// ---------- building meshes (unit footprint 1x1, height 1) ----------
function box(b, x0, x1, y0, y1, z0, z1, color) {
  const p = (x, y, z) => [x, y, z];
  b.quad(p(x0, y0, z1), p(x1, y0, z1), p(x1, y1, z1), p(x0, y1, z1), color);
  b.quad(p(x1, y0, z0), p(x0, y0, z0), p(x0, y1, z0), p(x1, y1, z0), color);
  b.quad(p(x1, y0, z1), p(x1, y0, z0), p(x1, y1, z0), p(x1, y1, z1), color);
  b.quad(p(x0, y0, z0), p(x0, y0, z1), p(x0, y1, z1), p(x0, y1, z0), color);
  b.quad(p(x0, y1, z1), p(x1, y1, z1), p(x1, y1, z0), p(x0, y1, z0), color);
}
const facade = (b) => b.material(0, .75, 0, KIND.facade);
function slabTower(gl) {
  const b = new Builder();
  facade(b); box(b, -.5, .5, 0, .96, -.5, .5, [.3, .26, .22]);
  b.material(0, .9); box(b, -.52, .52, .96, .975, -.52, .52, [.18, .17, .16]);
  box(b, -.28, .05, .975, 1, -.2, .22, [.12, .12, .12]); box(b, .16, .36, .975, .99, -.34, -.08, [.2, .2, .2]);
  return b.build(gl);
}
function stepTower(gl) {
  const b = new Builder(), stone = [.22, .25, .3];
  facade(b); box(b, -.5, .5, 0, .45, -.5, .5, stone); box(b, -.39, .39, .45, .72, -.39, .39, stone); box(b, -.27, .27, .72, .9, -.27, .27, stone);
  b.material(.8, .35); box(b, -.3, .3, .9, .915, -.3, .3, [.3, .3, .32]);
  b.lathe([[-.05, .05, .05], [.05, .05, .05]], stone, 4); box(b, -.012, .012, .915, 1.12, -.012, .012, [.4, .4, .42]);
  b.material(0, .4, 8); box(b, -.022, .022, 1.12, 1.135, -.022, .022, [1, .05, .03]);
  return b.build(gl);
}
function glassTower(gl) {
  const b = new Builder(), seg = 10;
  const ring = (y, r) => Array.from({ length: seg }, (_, i) => { const a = (i + .5) / seg * TAU; return [Math.cos(a) * r, y, -Math.sin(a) * r]; });
  const band = (y0, y1, r0, r1, col) => { const lo = ring(y0, r0), hi = ring(y1, r1); for (let i = 0; i < seg; i++) b.quad(lo[i], lo[(i + 1) % seg], hi[(i + 1) % seg], hi[i], col); };
  facade(b); band(0, .9, .54, .5, [.07, .12, .17]); band(.9, .98, .5, .3, [.07, .12, .17]);
  b.material(.9, .2); const top = ring(.98, .3); for (let i = 0; i < seg; i++) b.tri(top[i], top[(i + 1) % seg], [0, 1, 0], [.35, .36, .38]);
  return b.build(gl);
}

export const PROPS = { pine, broadleaf, palm, cactus, bush, grass, slabTower, stepTower, glassTower };
export const propMeshes = (gl) => Object.fromEntries(Object.entries(PROPS).map(([k, f]) => [k, f(gl)]));

// ---------- placement ----------
// instance: x, y, z, rotation, sizeX, sizeY, sizeZ, tint
export function populate(d0) {
  const out = Object.fromEntries(Object.keys(PROPS).map((k) => [k, []]));
  const loopD = ((d0 % LOOP) + LOOP) % LOOP;
  const r = stream(Math.round(loopD / CHUNK) * 7919 + 101);
  const put = (kind, x, d, y, rot, sx, sy, sz, tint) => out[kind].push(x, y, -(d - d0), rot, sx, sy, sz, tint);
  const runway = (x, d) => { const m = ((d % LOOP) + LOOP) % LOOP; return Math.abs(x) < 20 && (m < 360 || m > LOOP - 120); };

  function scatter(tries, halfWidth, choose) {
    for (let i = 0; i < tries; i++) {
      const x = (r() * 2 - 1) * halfWidth, d = d0 + r() * CHUNK, a = r(), b = r(), c = r();
      if (runway(x, d)) continue;
      const z = zones(d), y = heightAt(x, d);
      if (y < WATER + .5 || y > GROUND + 34) continue;
      const slope = Math.max(Math.abs(heightAt(x + 1.5, d) - y), Math.abs(heightAt(x, d + 1.5) - y)) / 1.5;
      if (slope > 1.1) continue;
      choose(x, d, y - .15, z, a, b, c);
    }
  }
  // trees: clumped forests; kept low inside the flight corridor
  scatter(1500, 175, (x, d, y, z, a, b, c) => {
    const corridor = Math.abs(x) < 33, clump = noise(x * .035, d * .035);
    let kind, h;
    if (a < z.forest) { if (clump < .36 && b < .85) return; kind = noise(x * .02 + 9, d * .02) > .5 ? 'pine' : 'broadleaf'; h = 3.4 + c * 3.6; }
    else if (a < z.forest + z.desert) {
      if (b > .13) return;
      kind = clump > .62 ? 'palm' : b < .06 ? 'cactus' : 'bush'; h = kind === 'palm' ? 5 + c * 3 : kind === 'cactus' ? 2 + c * 2.6 : .9 + c * 1.4;
    } else if (a < z.forest + z.desert + z.sea) { if (b > .5) return; kind = c > .45 ? 'palm' : 'bush'; h = kind === 'palm' ? 4 + c * 3 : 1.2 + c; }
    else { if (Math.abs(x) > 19.5 && Math.abs(x) < 150) return; kind = b > .5 ? 'broadleaf' : 'bush'; h = kind === 'bush' ? .8 + c : 2 + c * 1.6; }
    if (corridor) h = Math.min(h, Math.max(.6, GROUND + 4.6 - y));
    put(kind, x, d, y, c * 37 % TAU, h, h, h, .7 + b * .6);
  });
  // bushes and grass tufts close to the flight path
  scatter(2000, 62, (x, d, y, z, a, b, c) => {
    if (y > GROUND + 12) return;
    if (a < z.forest) { const bushy = b > .84, h = bushy ? .7 + c : .45 + c * .65; put(bushy ? 'bush' : 'grass', x, d, y, c * 41 % TAU, h, h, h, .7 + b * .6); }
    else if (a < z.forest + z.desert && b < .16) { const h = .35 + c * .45; put('grass', x, d, y, c * 41 % TAU, h, h, h, 2.6 + b); } // tint > 2 = dry grass
  });

  // city blocks on a 22 x 20 m street grid, towers rising away from the canal
  for (let row = 0; row < CHUNK / 20; row++) for (let col = -8; col < 8; col++) {
    const d = d0 + row * 20 + 10;
    const lx = col < 0 ? col * 22 - 5 : col * 22 + 27; // block centres: ±27, ±49 …
    const z = zones(d), a = r(), b = r(), c = r(), e = r();
    if (a > z.city * .96 || Math.abs(lx) > 165) continue;
    const y = heightAt(lx, d);
    if (y > GROUND + 3 || y < GROUND - .5) continue;
    const near = Math.abs(lx) < 36; // under the flight envelope
    const sy = near ? 2 + b * 2.4 : 8 + b * b * 24 + Math.max(0, noise(lx * .02, d * .012) - .45) * 60;
    const kind = near ? 'slabTower' : e < .4 ? 'slabTower' : e < .72 ? 'stepTower' : 'glassTower';
    const sx = 10 + c * 5, sz = 9 + e * 5;
    put(kind, lx, d, GROUND - .1, 0, kind === 'glassTower' ? sz : sx, sy, sz, .7 + c * .7);
  }
  return out;
}
