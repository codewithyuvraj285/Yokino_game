// Particle emitters. Both host and guest build them from the game state and events;
// the motion itself is simulated on the GPU (gfx/particles.js).
import { model } from './gl.js';
import { AIRFRAMES } from './models.js';
const rnd = (a, b) => a + Math.random() * (b - a);
const spread = (n) => [rnd(-n, n), rnd(-n, n), rnd(-n, n)];

export function createFx() {
  const fx = { pending: [], shake: 0 };
  // hands a new particle to the GPU simulation
  function add(pos, vel, size, grow, life, color, additive, alpha = 1, gravity = 0, drag = 0, turbulence = 0, stretch = 0) {
    if (fx.pending.length < 6000) fx.pending.push({ pos: [...pos], vel, size, grow, life, color, additive, alpha, gravity, drag, turbulence, stretch, seed: Math.random() });
  }
  fx.drain = () => fx.pending.splice(0);
  fx.explode = (pos, big) => {
    const n = (count) => Math.ceil(count * Math.min(2, big));
    const near = (r) => pos.map((v) => v + rnd(-r, r) * big);
    add(pos, [0, 0, 8], 2.2 * big, 14 * big, .12, [1, .8, .5], true, .55);
    // fireball, smoke, sparks and tumbling debris
    for (let i = 0; i < n(26); i++) add(near(.6), spread(8 * big), rnd(1, 2) * big, 2.2, rnd(1.6, 3.2), [.05, .042, .038], false, .8, -3, 1.1, 10);
    for (let i = 0; i < n(28); i++) add(near(1), [rnd(-7, 7) * big, rnd(-5, 8) * big, rnd(-4, 10)], rnd(1, 2.4) * big, 2.6, rnd(.5, 1.2), [1, rnd(.16, .42), .025], true, .5, -2, 2.2, 14);
    for (let i = 0; i < n(300); i++) add(pos, spread(30 * Math.sqrt(big)).map((v) => v * Math.random()), rnd(.05, .12), -.02, rnd(.6, 2.2), [1, rnd(.45, .8), .2], true, 1, 22, .5, 4, .06);
    for (let i = 0; i < n(60); i++) add(near(.5), spread(18), rnd(.1, .24), 0, rnd(1, 2.6), [.03, .028, .026], false, 1, 24, .25, 2, .012);
  };
  fx.splash = (pos) => {
    for (let i = 0; i < 220; i++) add([pos[0] + rnd(-1.5, 1.5), pos[1], pos[2] + rnd(-2, 2)], [rnd(-7, 7), rnd(4, 17), rnd(0, 16)], rnd(.12, .4), .1, rnd(.6, 1.4), [.75, .86, .92], false, .85, 24, .4, 3, .02);
    for (let i = 0; i < 30; i++) add([pos[0] + rnd(-2, 2), pos[1] + rnd(0, 1), pos[2] + rnd(-2, 2)], [rnd(-3, 3), rnd(1, 6), rnd(4, 14)], rnd(.8, 1.8), 2.5, rnd(.8, 1.5), [.8, .88, .93], false, .4, 6, 1.2, 4);
  };
  // continuous trails for whatever is in the air right now
  fx.trails = (s) => {
    for (const p of s.players) {
      if (p.down) continue;
      const { nozzles } = AIRFRAMES[p.plane], m = model(...p.pos, ...p.rot), wide = nozzles.length > 1 ? 1 : 1.5;
      for (const [x, y, z] of nozzles) {
        const at = (back) => [m[0] * x + m[4] * y + m[8] * (z + back) + m[12], m[1] * x + m[5] * y + m[9] * (z + back) + m[13], m[2] * x + m[6] * y + m[10] * (z + back) + m[14]];
        // afterburner: hot blue core, orange sheath, shock diamonds
        add(at(.25), [0, 0, 20], rnd(.24, .34) * wide, -1.8, .07, [1, .42, .1], true, .55);
        add(at(0), [0, 0, 12], .16 * wide, -.5, .05, [.35, .55, 1], true, .9);
        for (const k of [.45, 1.05]) add(at(k), [0, 0, 0], .085 * wide, 0, .03, [1, .7, .45], true, .9);
        add(at(.3), [rnd(-1, 1), rnd(-1, 1), 26], .03, 0, rnd(.15, .4), [1, .55, .2], true, .8, 0, 0, 25, .05);
      }
      if (p.health < 40) add(p.pos, [rnd(-1, 1), 1, 6], .45, 2, 1.4, [.03, .028, .028], false, .7, -2, 2, 6);
    }
    for (const e of s.enemies) for (const x of [-.35, .35]) add([e.pos[0] + x, e.pos[1], e.pos[2] - 3], [0, 0, -5], .35, -2, .09, [1, .45, .15], true, .8);
    for (const b of s.shots) for (let k = 0; k < 5; k++) add([b.pos[0], b.pos[1], b.pos[2] + k * .8], [0, 0, -200], .2 - k * .025, 0, .04, [1, .7 - k * .08, .18], true, 1, 0, 0, 0, .012);
    for (const m of s.missiles) {
      const l = Math.hypot(...m.vel) || 1, back = m.vel.map((v) => -v / l), at = (n) => m.pos.map((v, i) => v + back[i] * n);
      for (const n of [1, 2]) add(at(n), [rnd(-1, 1), rnd(-1, 1), 8], .25, 1.4, rnd(1, 1.8), [.55, .55, .58], false, .45, -.5, 1.6, 5);
      add(at(1), [0, 0, 0], .5, -3, .07, [1, .65, .25], true);
    }
    for (const f of s.decoys) {
      add(f.pos, [0, 0, 4], rnd(.5, .9), -1, .12, [1, .85, .55], true);
      add(f.pos, [0, 0, 10], .25, .8, 1.3, [.3, .29, .28], false, .2, 0, 1.5, 6);
      for (let i = 0; i < 4; i++) add(f.pos, spread(9), .07, 0, rnd(.3, .8), [1, .75, .4], true, 1, 14, 1, 3, .07);
    }
  };
  fx.update = (dt) => { fx.shake = Math.max(0, fx.shake - dt * 2.2); };
  return fx;
}
