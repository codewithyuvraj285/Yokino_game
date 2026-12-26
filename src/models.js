import { Builder, KIND, norm, sub, cross } from './gl.js';

const DARK = [.022, .025, .028], GLASS = [.55, .32, .07], WHITE = [.62, .64, .66], RED = [.5, .025, .015];
const metal = (b) => b.material(1, .34);
const paint = (b, rough = .42) => b.material(.3, rough, 0, KIND.paint);
const glass = (b) => b.material(.9, .06, 0, KIND.glass);

function missileInto(b, x, y, z, body = WHITE) {
  b.material(.2, .35);
  b.lathe([[z - .95, 0, 0], [z - .82, .055, .055], [z - .62, .09, .09], [z + .6, .09, .09], [z + .65, .05, .05], [z + .66, 0, 0]], body, 12, x, y);
  b.lathe([[z - .955, 0, 0], [z - .82, .058, .058], [z - .66, .091, .091]], DARK, 12, x, y);
  b.lathe([[z - .4, .093, .093], [z - .3, .093, .093]], RED, 12, x, y);
  for (const s of [-1, 1]) for (const [a, c] of [[s, 0], [0, s]]) {
    b.slab([[x, y, z + .2], [x + a * .28, y + c * .28, z + .5], [x + a * .28, y + c * .28, z + .65], [x, y, z + .65]], .022, [.09, .1, .11]);
    b.slab([[x, y, z - .5], [x + a * .17, y + c * .17, z - .34], [x + a * .17, y + c * .17, z - .27], [x, y, z - .3]], .018, [.09, .1, .11]);
  }
}
export function missileMesh(gl) { const b = new Builder(); missileInto(b, 0, 0, 0); return b.build(gl); }

// ---------- aerofoil surfaces ----------
// NACA 4-digit style thickness, loop around the section: upper TE→LE, lower LE→TE
const SECTION = (() => {
  const xs = [1, .9, .74, .56, .38, .22, .1, .035, 0];
  const th = (x) => 5 * (.2969 * Math.sqrt(x) - .126 * x - .3516 * x * x + .2843 * x ** 3 - .103 * x ** 4);
  return [...xs.map((x) => [x, th(x)]), ...xs.slice(0, -1).reverse().map((x) => [x, -th(x)])];
})();
// stations: [x, y, leadingEdgeZ, trailingEdgeZ, thickness]. `vertical` gives fins (thickness along x)
function foil(b, stations, color, { side = 1, vertical = false, trim } = {}) {
  const rows = stations.map(([x, y, le, te, t]) => SECTION.map(([c, h]) => {
    const z = le + (te - le) * c, o = h * t;
    return vertical ? [side * (x + o), y, z] : [side * x, y + o, z];
  }));
  const last = rows.length - 1;
  const pick = (k) => (trim && k === last - 1 ? trim : color);
  // winding so normals face out for either side
  b.surface(rows, pick, { flip: (side < 0) !== vertical });
  const tip = rows[last], centre = tip.reduce((a, p) => a.map((v, i) => v + p[i] / tip.length), [0, 0, 0]);
  for (let i = 0; i < tip.length; i++) b.tri(centre, tip[i], tip[(i + 1) % tip.length], trim || color);
}
// dark control-surface gap drawn just above a wing: points are [x, y, z]
function seam(b, a, c, side, w = .018) {
  const p = [side * a[0], a[1], a[2]], q = [side * c[0], c[1], c[2]];
  b.material(.2, .8);
  b.slab([[p[0], p[1], p[2]], [q[0], q[1], q[2]], [q[0], q[1], q[2] + w], [p[0], p[1], p[2] + w]], .012, DARK);
}

// ---------- VAJRA: blended-body stealth fighter, nose towards -z ----------
// stations: z, half width, top height, bottom depth, chine pinch (higher = sharper edge)
const HULL = [
  [-5.6, 0, 0, 0, 1], [-5.25, .11, .075, .06, 1.3], [-4.7, .23, .16, .13, 1.45], [-4, .36, .25, .2, 1.55],
  [-3.2, .48, .34, .27, 1.6], [-2.4, .6, .4, .33, 1.55], [-1.7, .86, .42, .37, 1.5], [-1, 1.04, .44, .4, 1.35],
  [-.2, 1.12, .45, .41, 1.2], [.7, 1.16, .41, .39, 1.15], [1.6, 1.15, .34, .34, 1.15], [2.4, 1.08, .27, .27, 1.2], [3, 1, .19, .2, 1.3],
];
function hull(b, skin, belly) {
  const seg = 48;
  const rows = HULL.map(([z, w, top, bot, sharp]) => Array.from({ length: seg }, (_, i) => {
    const a = i / seg * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
    return [Math.sign(c) * w * Math.abs(c) ** (.55 + sharp * .3), Math.sign(s) * (s > 0 ? top : bot) * Math.abs(s) ** sharp, z];
  }));
  paint(b);
  b.surface(rows, (k, i) => (k < 3 ? DARK : i >= seg / 2 ? belly : skin));
  const end = rows[rows.length - 1];
  b.material(.6, .55);
  for (let i = 0; i < seg; i++) b.tri([0, 0, 3], end[i], end[(i + 1) % seg], DARK);
}
function nozzle(b, x, y, z) {
  const n = 18, petal = [[.17, .15, .13], [.07, .065, .07]];
  b.material(1, .3);
  b.lathe([[z - .35, .39, .39], [z + .05, .4, .4], [z + .12, .37, .37]], [.1, .1, .11], 28, x, y);
  for (let i = 0; i < n; i++) {
    const a0 = i / n * Math.PI * 2, a1 = (i + .9) / n * Math.PI * 2;
    const p = (a, r, zz) => [x + Math.cos(a) * r, y + Math.sin(a) * r, zz];
    b.quad(p(a0, .375, z + .1), p(a1, .375, z + .1), p(a0 * .25 + a1 * .75, .29, z + .72), p(a0 * .75 + a1 * .25, .29, z + .72), petal[i % 2]);
  }
  b.material(.8, .5); b.lathe([[z + .66, .27, .27], [z + .1, .23, .23], [z - .2, .16, .16]], DARK, 24, x, y);
  b.material(0, 1, 5); b.lathe([[z - .19, .16, .16], [z - .18, 0, 0]], [1, .36, .08], 24, x, y);
  b.material(0, 1, 1.6); b.lathe([[z + .08, .235, .235], [z + .16, .22, .22]], [1, .3, .06], 24, x, y);
}
function navLight(b, p, color) {
  b.material(0, .3, 7);
  b.lathe([[p[2] - .07, 0, 0], [p[2], .045, .045], [p[2] + .07, 0, 0]], color, 8, p[0], p[1]);
}
export function vajraMesh(gl) {
  const b = new Builder(), skin = [.062, .078, .096], belly = [.11, .128, .148], panel = [.034, .042, .054], trim = [.8, .34, .015];
  hull(b, skin, belly);
  // canopy: gold-tinted bubble with a frame hoop and a sill
  const bubble = [[-3.55, .03, .02, .22], [-3.1, .2, .17, .3], [-2.5, .3, .33, .36], [-1.9, .32, .38, .39], [-1.3, .26, .3, .4], [-.7, .16, .16, .4], [-.25, .03, .02, .4]];
  glass(b); b.lathe(bubble, GLASS, 32);
  paint(b, .35);
  b.lathe([[-2.28, .312, .352, .37], [-2.2, .318, .36, .374]], panel, 32);
  b.lathe([[-1.02, .216, .236, .403], [-.94, .2, .215, .403]], panel, 32);
  // dorsal spine and air brake
  paint(b); b.lathe([[-.8, .1, .08, .42], [.2, .24, .16, .38], [1.6, .2, .13, .31], [2.9, .06, .05, .19]], skin, 20);
  for (const s of [-1, 1]) {
    // intake duct under the chine, dark mouth with a bright lip
    paint(b); b.lathe([[-1.75, .27, .25], [-1.1, .33, .3], [.6, .34, .3], [2.2, .36, .32], [2.9, .38, .36]], belly, 24, s * .66, -.2);
    b.material(.3, .9); b.lathe([[-1.76, 0, 0], [-1.755, .23, .21]], [.004, .004, .005], 24, s * .66, -.2);
    metal(b); b.lathe([[-1.79, .235, .215], [-1.76, .265, .246], [-1.73, .272, .253]], [.45, .46, .48], 24, s * .66, -.2);
    nozzle(b, s * .56, -.03, 2.95);
    // main wing with leading-edge root extension
    paint(b);
    foil(b, [[.9, 0, -1.25, 2.25, .26], [1.45, -.005, -.45, 2.22, .19], [2.6, -.03, .55, 2.12, .11], [3.55, -.05, 1.35, 2.05, .065], [3.75, -.055, 1.55, 2.02, .05]], skin, { side: s, trim: panel });
    foil(b, [[.45, .09, -3.15, -.9, .05], [1.05, .02, -1.35, -.2, .05], [1.35, .01, -.7, .1, .03]], panel, { side: s }); // chine strake
    seam(b, [1.35, .105, 1.62], [2.5, .045, 1.7], s); seam(b, [2.55, .042, 1.68], [3.45, -.005, 1.75], s);
    seam(b, [1.35, .1, 1.62], [1.35, .09, 2.18], s); seam(b, [2.52, .045, 1.7], [2.52, .04, 2.1], s);
    seam(b, [1.6, .09, -.2], [3.45, .0, 1.45], s, .03);
    // all-moving tailplanes
    paint(b);
    foil(b, [[1.0, -.02, 2.25, 3.75, .11], [1.6, -.02, 2.9, 3.95, .07], [2.35, -.02, 3.65, 4.12, .04]], skin, { side: s, trim: panel });
    // canted fins (built upright, then tilted by shearing x with height)
    const fin = [[.8, .2, .65, 2.75, .11], [1.02, .75, 1.38, 2.95, .085], [1.36, 1.6, 2.5, 3.25, .05], [1.45, 1.82, 2.8, 3.32, .035]];
    paint(b); foil(b, fin, skin, { side: s, vertical: true, trim });
    b.material(.2, .8); b.slab([[s * .935, .52, 2.5], [s * 1.36, 1.6, 3.02], [s * 1.36, 1.6, 3.05], [s * .935, .52, 2.53]], .1, DARK);
    // pylons and weapons
    metal(b);
    for (const [x, z] of [[1.85, .95], [2.7, 1.25]]) {
      b.material(.5, .5); b.slab([[s * (x - .04), -.06, z - .35], [s * (x + .04), -.06, z - .35], [s * (x + .04), -.06, z + .7], [s * (x - .04), -.06, z + .7]], .18, DARK);
      missileInto(b, s * x, -.25, z);
    }
    b.material(.5, .4); b.lathe([[.75, 0, 0], [.95, .07, .07], [2.45, .07, .07], [2.55, 0, 0]], panel, 10, s * 3.8, -.055);
    missileInto(b, s * 3.93, -.055, 1.6);
    navLight(b, [s * 3.8, .04, 2.5], s < 0 ? [1, .02, .01] : [.02, 1, .15]);
    navLight(b, [s * 1.45, 1.86, 3.3], [1, 1, 1]);
    // ventral strakes, antenna blades, static dischargers
    paint(b); b.slab([[s * .95, -.22, 1.7], [s * 1.2, -.62, 2.5], [s * 1.2, -.62, 2.85], [s * .95, -.22, 2.85]], .045, panel);
    metal(b); for (const [x, y, z] of [[3.3, -.04, 2.08], [2.9, -.03, 2.12], [1.9, -.02, 4.02]]) b.lathe([[z, .012, .012], [z + .38, .002, .002]], DARK, 5, s * x, y);
    // cannon port and formation strip
    b.material(.3, .9); b.slab([[s * .62, .2, -2.05], [s * .7, .17, -2.05], [s * .78, .2, -1.6], [s * .7, .23, -1.6]], .05, DARK);
    b.material(0, .5, 1.6); b.slab([[s * .9, .29, -.9], [s * .97, .25, -.9], [s * 1.03, .24, .1], [s * .96, .28, .1]], .012, [.15, 1, .55]);
  }
  metal(b);
  b.lathe([[-6.35, .004, .004], [-5.55, .022, .022]], [.5, .5, .52], 6);                 // pitot probe
  b.slab([[0, .5, .1], [0, .78, .5], [0, .78, .66], [0, .45, .62]], .035, panel);       // antenna
  b.slab([[0, -.4, -.6], [0, -.64, -.3], [0, -.64, -.14], [0, -.4, -.05]], .035, panel);
  b.lathe([[-3.2, 0, 0], [-2.95, .15, .1], [-2.45, .15, .1], [-2.2, 0, 0]], DARK, 16, 0, -.32); // sensor pod
  navLight(b, [0, -.46, 1.2], [1, .03, .02]);
  return b.build(gl);
}

// Twin-tail fighter, nose towards -z.
export function jetMesh(gl, skin, trim) {
  const b = new Builder();
  paint(b); b.lathe([[-4.6, 0, 0], [-4, .13, .11], [-3.1, .3, .26], [-2, .42, .38], [-.8, .62, .42], [.8, .78, .4], [2, .72, .35], [2.9, .55, .28], [2.91, 0, 0]], skin);
  b.material(.2, .5); b.lathe([[-4.62, 0, 0], [-4.05, .135, .115]], DARK);                          // radome
  glass(b); b.lathe([[-2.9, 0, 0, .2], [-2.5, .2, .18, .3], [-1.7, .3, .32, .37], [-.8, .24, .24, .36], [0, .02, .02, .34]], GLASS);
  for (const s of [-1, 1]) {
    paint(b);
    foil(b, [[.4, .02, -2.3, .2, .08], [1.15, 0, -.6, .2, .08]], skin, { side: s });
    foil(b, [[.6, 0, -.9, 1.6, .15], [2.6, -.035, .65, 1.72, .08], [3.5, -.05, 1.15, 1.75, .06]], skin, { side: s, trim });
    foil(b, [[.7, -.02, 2.1, 3.3, .09], [2.1, -.02, 3.25, 3.65, .05]], skin, { side: s });
    foil(b, [[.55, .25, 1, 2.85, .09], [.9, 1.29, 2.11, 3.03, .065], [1.05, 1.76, 2.6, 3.1, .05]], skin, { side: s, vertical: true, trim });
    paint(b); b.lathe([[-1.3, .25, .26], [1.6, .3, .28], [2.6, .28, .28]], skin, 20, s * .58, -.14);
    b.material(.3, .9); b.lathe([[-1.32, 0, 0], [-1.31, .22, .23]], DARK, 20, s * .58, -.14);
    metal(b); b.lathe([[2.6, .28, .28], [3.3, .2, .2], [3.2, .12, .12], [2.8, 0, 0]], [.1, .09, .09], 20, s * .42, -.08);
    b.material(0, 1, 4); b.lathe([[2.95, .15, .15], [2.96, 0, 0]], [1, .36, .08], 16, s * .42, -.08);
    b.material(.5, .5); b.slab([[s * 1.75, -.12, .2], [s * 1.85, -.12, .2], [s * 1.85, -.12, 1.2], [s * 1.75, -.12, 1.2]], .14, DARK);
    missileInto(b, s * 1.8, -.3, .6);
    missileInto(b, s * 3.55, -.08, 1.3);
    navLight(b, [s * 3.5, .03, 1.75], s < 0 ? [1, .02, .01] : [.02, 1, .15]);
  }
  return b.build(gl);
}

// Single-fin delta-canard fighter.
export function deltaMesh(gl) {
  const b = new Builder(), skin = [.28, .035, .028], trim = [.7, .7, .68];
  paint(b, .3); b.lathe([[-4.9, 0, 0], [-4.1, .16, .15], [-2.6, .42, .4], [-1, .6, .5], [1, .75, .46], [2.4, .6, .42], [3, .45, .38]], skin);
  b.material(.2, .5); b.lathe([[-4.93, 0, 0], [-4.15, .165, .155]], DARK);
  glass(b); b.lathe([[-3.2, 0, 0, .25], [-2.7, .22, .2, .38], [-1.8, .32, .34, .44], [-.9, .24, .24, .42], [0, .02, .02, .38]], GLASS);
  metal(b); b.lathe([[3, .45, .38], [3.55, .36, .31], [3.45, .22, .2], [3, 0, 0]], [.1, .09, .09]);
  b.material(0, 1, 4); b.lathe([[3.2, .2, .18], [3.21, 0, 0]], [1, .36, .08], 16);
  paint(b, .3); foil(b, [[0, .42, .35, 2.9, .11], [0, 1.77, 1.91, 3.08, .07], [0, 2.36, 2.56, 3.15, .05]], skin, { vertical: true, trim });
  for (const s of [-1, 1]) {
    paint(b, .3);
    foil(b, [[.55, 0, -1.3, 2.55, .2], [1.5, -.012, -.15, 2.55, .13], [1.95, -.018, .4, 2.56, .1], [3.7, -.04, 2.2, 2.6, .05]], skin, { side: s });
    seam(b, [1.2, .085, 1.95], [3.3, .002, 2.28], s);
    foil(b, [[.4, .18, -2.7, -1.6, .07], [1.6, .25, -1.7, -1.4, .04]], trim, { side: s });
    paint(b, .3); b.lathe([[-1.4, .2, .25], [.6, .25, .26], [1.6, .1, .12]], skin, 16, s * .7, -.2);
    b.material(.3, .9); b.lathe([[-1.42, 0, 0], [-1.41, .17, .22]], DARK, 16, s * .7, -.2);
    b.material(.5, .5); b.slab([[s * 2, -.12, 1], [s * 2.1, -.12, 1], [s * 2.1, -.12, 2.1], [s * 2, -.12, 2.1]], .15, DARK);
    missileInto(b, s * 2.05, -.3, 1.4);
    missileInto(b, s * 3.75, -.06, 2.2);
    navLight(b, [s * 3.7, .02, 2.6], s < 0 ? [1, .02, .01] : [.02, 1, .15]);
  }
  return b.build(gl);
}

// landing gear, drawn under the jet while it is lowered
export function gearMesh(gl) {
  const b = new Builder();
  for (const [x, z] of [[0, -2.4], [-1, .7], [1, .7]]) {
    metal(b); b.slab([[x - .06, -.3, z], [x + .06, -.3, z], [x + .06, -1.15, z], [x - .06, -1.15, z]], .1, WHITE);
    b.material(.2, .8); b.slab([[x + .1, -1, z - .28], [x + .1, -1, z + .28], [x + .1, -1.5, z + .28], [x + .1, -1.5, z - .28]], .2, DARK);
  }
  return b.build(gl);
}

// where each airframe's exhaust leaves and where its wingtips shed vortices
export const AIRFRAMES = {
  vajra: { nozzles: [[-.56, -.03, 3.7], [.56, -.03, 3.7]], tip: [3.85, -.05, 2.1] },
  player: { nozzles: [[-.42, -.08, 3.35], [.42, -.08, 3.35]], tip: [3.55, -.05, 1.75] },
  delta: { nozzles: [[0, 0, 3.6]], tip: [3.7, -.04, 2.6] },
};
