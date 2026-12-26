// Game rules only (no drawing, no sound). In 2 player mode the host runs this.
import { heightAt, GOAL, REST, WATER } from './world.js';

const ROTATE = 40;           // speed at which the nose can lift
const APPROACH = 700;        // metres before the landing runway where the descent starts
const TOUCHDOWN = GOAL + 40; // where the glide path meets the runway

export const SPEED = 55, MOVE_X = 22, MOVE_Y = 16;
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const rnd = (a, b) => a + Math.random() * (b - a);
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const IDLE = { x: 0, y: 0, fire: false, missile: false, flare: false };
export const COUNTDOWN = 3;
const ROLL = .7; // seconds for one barrel roll
// throttle 0..1 (middle = normal), boost and lowered gear -> speed factor
const pace = (p) => (p.throttle < .5 ? .6 + .8 * p.throttle : p.throttle + .5) * (p.boosting ? 1.6 : 1) * (p.gear ? .7 : 1);

// height of whatever is under the jet (ground, hills or water)
function surfaceAt(x, d) {
  let top = -Infinity;
  for (const [dx, dz] of [[0, 0], [-1.6, 0], [1.6, 0], [0, 4]]) top = Math.max(top, heightAt(x + dx, d + dz));
  return { y: Math.max(top, WATER), water: top < WATER };
}
const CLEAR = 1.3; // room the jet needs above the surface

// move and bank a jet; the 2 player guest uses this too, to feel instant
export function steer(p, input, dt) {
  // momentum: the jet takes a moment to pick up and lose sideways / vertical speed
  const v = (p.vel ||= [0, 0]), k = 1 - Math.exp(-4 * dt);
  v[0] += (input.x * MOVE_X - v[0]) * k; v[1] += (input.y * MOVE_Y - v[1]) * k;
  p.pos[0] = clamp(p.pos[0] + v[0] * dt, -26, 26);
  p.pos[1] = clamp(p.pos[1] + v[1] * dt, -20, 15);
  if (Math.abs(p.pos[0]) === 26) v[0] = 0;
  if (p.pos[1] === 15) v[1] = Math.min(0, v[1]);
  const damp = 1 - Math.exp(-6 * dt);
  p.rot[0] += (input.y * .28 - p.rot[0]) * damp; p.rot[1] += (-input.x * .14 - p.rot[1]) * damp; p.rot[2] += (-input.x * .85 - p.rot[2]) * damp;
}

export function createGame(planes, emit) {
  let nextId = 1;
  const g = {
    players: planes.map((plane, i) => ({
      index: i, plane, pos: [planes.length > 1 ? (i ? 5.5 : -5.5) : 0, REST, 0], rot: [0, 0, 0],
      health: 100, ammo: 300, rockets: 12, flares: 8, target: 0, down: 0, safe: 0,
      throttle: .5, boosting: false, energy: 1, gear: true, landed: false, roll: 0, rollDir: 0, rollAt: -9,
      gunAt: 0, rocketAt: 0, flareAt: 0, reload: 0, side: 1,
    })),
    enemies: [], shots: [], missiles: [], decoys: [],
    phase: 'takeoff', score: 0, kills: 0, speed: 0, travelled: 0, time: 0, over: null,
  };
  const alive = () => g.players.filter((p) => !p.down);

  function hurt(p, amount) {
    if (p.down || p.safe > 0) return;
    p.health = Math.max(0, p.health - amount);
    emit('playerHit', { p: p.index, pos: [...p.pos] });
    if (p.health > 0) return;
    emit('explode', { pos: [...p.pos], big: 1.4 });
    p.down = 6; // seconds until respawn, if the wingman survives
  }
  function placeEnemy(e, far = 0) {
    Object.assign(e, {
      id: nextId++, pos: [rnd(-26, 26), rnd(-3, 12), -rnd(230, 290) - far], vel: [0, 0, 0], rot: [0, Math.PI, 0],
      hp: 5, station: -rnd(48, 85), stay: rnd(7, 12), cool: rnd(2, 5), phase: rnd(0, 6),
    });
  }
  function damageEnemy(e, amount) {
    e.hp -= amount;
    if (e.hp > 0) { emit('hit', {}); return; }
    emit('explode', { pos: [...e.pos], big: 1.8, kill: true });
    g.score += 100; g.kills++;
    placeEnemy(e, rnd(0, 60));
  }
  for (let i = 0; i < 3 + planes.length; i++) { const e = {}; placeEnemy(e, i * 60 - 120); g.enemies.push(e); }

  function launch(from, vel, hostile, target, owner) {
    g.missiles.push({ id: nextId++, pos: [...from], vel, hostile, target, life: hostile ? 6 : 4.5, rot: [0, 0, 0] });
    emit('missile', { p: owner });
  }

  function fly(p, input, dt) {
    if (p.down) {
      if ((p.down -= dt) <= 0) Object.assign(p, { down: 0, health: 60, safe: 3, pos: [p.pos[0], 2, 0], vel: [0, 0] });
      return;
    }
    p.safe = Math.max(0, p.safe - dt);
    const [x, y] = p.pos;
    steer(p, input, dt);
    if (g.phase === 'takeoff') takeoff(p, input, x, y, dt);
    else if (g.phase !== 'flight') land(p, input, x, y, dt);
    p.throttle = input.throttle ?? .5; p.gear = g.phase === 'takeoff' || !!input.gear;
    p.boosting = !!input.boost && p.energy > 0;
    p.energy = clamp(p.energy + (p.boosting ? -.35 : input.boost ? 0 : .12) * dt, 0, 1);
    if (input.roll && g.phase === 'flight' && g.time - p.rollAt > 1.6) { p.rollAt = g.time; p.rollDir = Math.sign(input.roll); p.safe = Math.max(p.safe, ROLL); emit('flare', { p: p.index }); }
    p.roll = Math.max(0, 1 - (g.time - p.rollAt) / ROLL);
    if (p.roll) p.pos[0] = clamp(p.pos[0] + p.rollDir * 26 * dt, -26, 26);

    collide(p);

    // lock on the closest enemy in front and near the nose
    let best = null, score = Infinity;
    for (const e of g.enemies) {
      const off = Math.hypot(e.pos[0] - p.pos[0], e.pos[1] - p.pos[1]);
      if (e.pos[2] < -8 && e.pos[2] > -200 && off < 8 - e.pos[2] * .2 && off - e.pos[2] * .05 < score) { best = e; score = off - e.pos[2] * .05; }
    }
    if (best && best.id !== p.target) emit('lock', { p: p.index });
    p.target = best ? best.id : 0;

    if (input.fire && p.ammo > 0 && g.time - p.gunAt > .09) {
      p.gunAt = g.time; p.ammo--; p.side = -p.side;
      g.shots.push({ id: nextId++, pos: [p.pos[0] + p.side * .7, p.pos[1], -3] }); emit('gun', { p: p.index });
    }
    if (input.missile && p.rockets > 0 && g.time - p.rocketAt > .55) {
      p.rocketAt = g.time; p.rockets--; p.side = -p.side;
      launch([p.pos[0] + p.side * 1.8, p.pos[1] - .4, -1], [p.side * 6, -3, -45], false, best, p.index);
    }
    if (input.flare && p.flares > 0 && g.time - p.flareAt > 1.2) {
      p.flareAt = g.time; p.flares--; emit('flare', { p: p.index });
      const mine = [];
      for (let i = 0; i < 6; i++) mine.push({ id: nextId++, pos: [...p.pos], vel: [(i - 2.5) * 6, rnd(-10, 3), rnd(10, 22)], life: 2.2 });
      g.decoys.push(...mine);
      for (const m of g.missiles) if (m.hostile && m.target === p) m.target = mine[Math.floor(rnd(0, 6))];
    }
    if (p.rockets < 12 && (p.reload += dt) > 3) { p.rockets++; p.reload = 0; }
    if (p.flares < 8 && g.time - p.flareAt > 6) { p.flares++; p.flareAt = g.time - 3; }
    if (p.ammo < 300 && g.time - p.gunAt > 1) p.ammo = Math.min(300, p.ammo + 2);
  }

  // hitting water or ground: damage and bounce back up, never pass through
  function collide(p) {
    p.low = false;
    if (g.phase === 'takeoff' || p.landed) return;
    const s = surfaceAt(p.pos[0], g.travelled), floor = s.y + CLEAR;
    if (g.phase !== 'flight') { if (Math.max(0, TOUCHDOWN - g.travelled) > 140) p.pos[1] = Math.max(p.pos[1], floor); return; }
    p.low = p.pos[1] < floor + 2.5;
    if (p.pos[1] >= floor) return;
    p.pos[1] = floor; p.vel = [p.vel[0], 13];
    if (s.water) emit('splash', { p: p.index, pos: [p.pos[0], s.y, 0] });
    if (p.safe > 0) return; // short protection after a hit, then it counts again
    hurt(p, s.water ? 15 : 25);
    p.safe = .9;
  }

  function takeoff(p, input, x, y, dt) {
    const onGround = y <= REST + .05;
    // pull up once fast enough; near the end of the runway the jet lifts by itself
    const climb = g.speed >= ROTATE && (input.y > .15 || g.travelled > 300 || !onGround);
    p.pos[0] = onGround ? clamp(x + input.x * 8 * dt, -8, 8) : p.pos[0];
    p.pos[1] = climb ? y + Math.max(.55, input.y) * MOVE_Y * .8 * dt : REST;
    p.rot[0] = climb ? .24 : 0;
    p.vel = [0, 0];
    if (!climb) p.rot[1] = p.rot[2] = 0;
  }

  // glide path: the ceiling sinks towards the runway, the player only has to remember the gear
  function land(p, input, x, y, dt) {
    const left = Math.max(0, TOUCHDOWN - g.travelled), near = 1 - Math.min(1, left / APPROACH);
    if (p.landed) {
      p.pos[0] = x - x * dt; p.pos[1] = REST; p.rot = [0, 0, 0];
      return;
    }
    const ceiling = REST + left * (15 - REST) / APPROACH, floor = left > 140 ? Math.min(ceiling, REST + 2) : REST;
    const half = 26 - 18 * near;
    p.pos[0] = clamp(p.pos[0], -half, half);
    p.pos[1] = clamp(y + input.y * MOVE_Y * dt, floor, ceiling);
    if (p.pos[1] > REST + .05 || g.travelled < GOAL - 60) return;
    if (input.gear) { p.landed = true; emit('hit', {}); return; }
    p.health = 0; p.down = 99; // wheels up: crash
    emit('playerHit', { p: p.index, pos: [...p.pos] });
    emit('explode', { pos: [...p.pos], big: 1.8 });
  }

  // how fast the jets move forward in this phase
  function airspeed(flying, dt) {
    const wanted = SPEED * (flying.reduce((sum, p) => sum + pace(p), 0) / (flying.length || 1));
    if (g.phase === 'takeoff' && g.time < COUNTDOWN) return 0; // hold on the runway
    if (g.phase === 'takeoff') return Math.min(Math.max(wanted, 48), g.speed + 13 * dt); // gear or low throttle must not strand the jet
    if (g.phase === 'approach') return Math.min(wanted, 40 + Math.max(0, TOUCHDOWN - g.travelled) * .1);
    if (g.phase === 'rollout') return Math.max(0, Math.min(g.speed, 40) - 12 * dt);
    return wanted;
  }

  g.step = function (dt, inputs) {
    if (g.over) return;
    g.time += dt;
    const flying = alive();
    g.speed = airspeed(flying, dt);
    g.travelled += g.speed * dt;
    for (const p of g.players) fly(p, inputs[p.index] || IDLE, dt);

    if (g.phase === 'takeoff' && alive().every((p) => p.pos[1] > -7)) g.phase = 'flight';
    if (g.phase === 'flight' && g.travelled >= GOAL + 40 - APPROACH) {
      g.phase = 'approach'; // enemies break off so the player can land
      g.enemies = []; g.missiles = [];
    }
    if (g.phase === 'approach' && alive().length && alive().every((p) => p.landed)) g.phase = 'rollout';

    // enemies close in, hold station and fight, then break away past the players
    for (const e of g.enemies) {
      const before = [...e.pos], attacking = e.stay > 0;
      if (attacking && e.pos[2] >= e.station) { e.stay -= dt; e.pos[2] += (e.station - e.pos[2]) * dt; }
      else e.pos[2] += (attacking ? 48 : 60) * dt;
      e.pos[0] = clamp(e.pos[0] + Math.sin(g.time * .8 + e.phase) * 9 * dt, -30, 30);
      e.pos[1] = clamp(e.pos[1] + Math.cos(g.time * 1.1 + e.phase) * 5 * dt, -7, 15);
      e.vel = e.pos.map((v, i) => (v - before[i]) / Math.max(dt, .001));
      e.rot[2] = e.vel[0] * .07;
      e.cool -= dt;
      const targets = alive(), incoming = g.missiles.filter((m) => m.hostile).length;
      if (targets.length && e.cool <= 0 && e.pos[2] < -35 && e.pos[2] > -130 && incoming < 1 + g.players.length && g.time > 10 && g.phase === 'flight') {
        e.cool = rnd(6, 10) / g.players.length;
        const t = targets[Math.floor(rnd(0, targets.length))];
        launch([e.pos[0], e.pos[1] - .5, e.pos[2] + 3], [rnd(-8, 8), 4, 30], true, t);
        emit('warn', { p: t.index });
      }
      const rammed = targets.find((p) => dist(e.pos, p.pos) < 4);
      if (rammed) { hurt(rammed, 20); placeEnemy(e); }
      else if (e.pos[2] > 25) placeEnemy(e, rnd(0, 50));
    }

    g.shots = g.shots.filter((s) => {
      const from = s.pos[2]; s.pos[2] -= 260 * dt;
      const swept = (o, r) => o.pos[2] <= from + 3 && o.pos[2] >= s.pos[2] - 3 && Math.hypot(o.pos[0] - s.pos[0], o.pos[1] - s.pos[1]) < r;
      const enemy = g.enemies.find((e) => swept(e, 2.6));
      if (enemy) { emit('explode', { pos: [...s.pos], big: .15, quiet: true }); damageEnemy(enemy, 1); return false; }
      const rocket = g.missiles.find((m) => m.hostile && m.life > 0 && swept(m, 1.6));
      if (rocket) { emit('explode', { pos: [...rocket.pos], big: .8 }); rocket.life = 0; g.score += 25; return false; }
      return s.pos[2] > -260;
    });

    g.missiles = g.missiles.filter((m) => {
      if (m.life <= 0) return false;
      m.life -= dt;
      let t = m.target;
      if (!m.hostile && (!t || t.pos[2] > m.pos[2])) t = m.target = g.enemies.filter((e) => e.pos[2] < m.pos[2]).sort((a, b) => dist(a.pos, m.pos) - dist(b.pos, m.pos))[0] || null;
      const speed = m.hostile ? 52 : Math.min(170, Math.hypot(...m.vel) + 160 * dt);
      let want = m.hostile ? [0, 0, 1] : [0, 0, -1];
      const chasingJet = m.hostile && g.players.includes(t);
      // hostile missiles stop steering close in, so a late hard turn dodges them
      if (t && !(chasingJet && (m.pos[2] > -14 || t.down))) { const d = dist(t.pos, m.pos) || 1; want = t.pos.map((v, i) => (v - m.pos[i]) / d); }
      else if (m.hostile) { const l = Math.hypot(...m.vel) || 1; want = m.vel.map((v) => v / l); }
      const turn = 1 - Math.exp(-(m.hostile ? 1.8 : 5) * dt);
      m.vel = m.vel.map((v, i) => v + (want[i] * speed - v) * turn);
      m.pos = m.pos.map((v, i) => v + m.vel[i] * dt);
      m.rot = [Math.atan2(m.vel[1], Math.hypot(m.vel[0], m.vel[2])), Math.atan2(-m.vel[0], -m.vel[2]), 0];
      if (m.hostile) {
        const hit = alive().find((p) => dist(m.pos, p.pos) < 2.4);
        if (hit) { hurt(hit, 12); return false; }
        if (t && !chasingJet && dist(m.pos, t.pos) < 3) { emit('explode', { pos: [...m.pos], big: .8 }); return false; }
      } else {
        const hit = g.enemies.find((e) => dist(e.pos, m.pos) < 3 + speed * dt);
        if (hit) { damageEnemy(hit, 5); return false; }
      }
      if (m.pos[1] < heightAt(m.pos[0], g.travelled - m.pos[2])) { emit('explode', { pos: [...m.pos], big: 1 }); return false; }
      return m.life > 0 && m.pos[2] < 30 && m.pos[2] > -320;
    });

    g.decoys = g.decoys.filter((f) => {
      f.life -= dt; f.vel[1] -= 9 * dt; f.pos = f.pos.map((v, i) => v + f.vel[i] * dt);
      return f.life > 0;
    });

    if (!alive().length && g.phase === 'approach') g.over = ['CRASH LANDING', 'Landing se pehle GEAR DOWN karna tha.'];
    else if (!alive().length) g.over = g.players.length > 1 ? ['SQUADRON LOST', 'Both jets were destroyed.'] : ['AIRCRAFT LOST', 'Your jet was destroyed.'];
    else if (g.phase === 'rollout' && g.speed <= .5) g.over = ['SAFE LANDING', 'Mission complete.'];
  };

  // compact copy of the state for the guest
  const r = (a) => a.map((v) => Math.round(v * 100) / 100);
  g.snapshot = () => ({
    players: g.players.map((p) => ({
      index: p.index, plane: p.plane, pos: r(p.pos), rot: r(p.rot), health: p.health, ammo: p.ammo, rockets: p.rockets, flares: p.flares,
      target: p.target, down: p.down, energy: p.energy, boosting: p.boosting, gear: p.gear, low: p.low, roll: p.roll, rollDir: p.rollDir, warn: g.missiles.some((m) => m.hostile && m.target === p),
    })),
    enemies: g.enemies.map((e) => ({ id: e.id, pos: r(e.pos), vel: r(e.vel), rot: r(e.rot) })),
    missiles: g.missiles.map((m) => ({ pos: r(m.pos), vel: r(m.vel), rot: r(m.rot), hostile: m.hostile })),
    shots: g.shots.map((s) => ({ pos: r(s.pos), vel: [0, 0, -260] })),
    decoys: g.decoys.map((f) => ({ pos: r(f.pos), vel: r(f.vel) })),
    phase: g.phase, score: g.score, kills: g.kills, speed: g.speed, travelled: g.travelled, time: g.time, over: g.over,
  });
  return g;
}
