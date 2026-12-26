import Peer from './peer.js';
import { QRCode, Level } from './vendor/qrcode.js';
import { createRenderer } from './render.js';
import { createGame, steer, SPEED, COUNTDOWN } from './game.js';
import { createFx } from './fx.js';
import { GOAL, REST } from './world.js';
import { play, unlockAudio, startEngine, engineLoad, stopEngine } from './audio.js';

const $ = (s) => document.querySelector(s);
const makeCode = () => Math.random().toString(36).slice(2, 7).toUpperCase();
const PLANES = ['vajra', 'player', 'delta'], PLANE_NAMES = { vajra: 'VAJRA (stealth)', player: 'FALCON (twin tail)', delta: 'RAPTOR-D (delta)' };
const keys = {};
const NONE = { x: 0, y: 0, fire: false, missile: false, flare: false, boost: false, gear: false, roll: 0, throttle: .5 };
let view3 = 0, keyGear = false;
const phone = { ...NONE, at: 0 };

let renderer, mode = 'menu', role = 'solo', plane = 'vajra';
let game, fx = createFx(), me = 0;
let snap, snapAt = 0, mine;                    // guest only
let peer, conn, friend, friendPlane = 'delta', friendInput = { ...NONE, at: 0 };
let events = [], frameDt = 0, lastNet = 0, lastHud = 0, last = performance.now(), frames = 0, spent = 0;
let remotePeer, remoteConn;

const send = (c, m) => { if (c?.open) c.send(m); };
function showPage(id) {
  document.querySelectorAll('.page').forEach((p) => p.classList.remove('active'));
  $('#' + id).classList.add('active');
}
function overlay(id) {
  document.querySelectorAll('.overlay').forEach((o) => o.classList.remove('show'));
  if (id) $('#' + id).classList.add('show');
}
const lobbyText = (t) => { $('#lobby-message').textContent = t; };

// ---------- menu ----------
function choosePlane(p) {
  plane = p;
  $('#plane-btn').textContent = '✈ PLANE: ' + PLANE_NAMES[p];
}
function toMenu(message = '') {
  mode = 'menu'; stopEngine(); overlay();
  showPage('home'); $('#notice').textContent = message;
}
$('#plane-btn').onclick = () => choosePlane(PLANES[(PLANES.indexOf(plane) + 1) % PLANES.length]);
$('#solo-btn').onclick = () => { leaveRoom(); begin('solo'); };
$('#duo-btn').onclick = () => { unlockAudio(); leaveRoom(); showPage('lobby'); lobbyText('Ek player CREATE kare, doosra code daal kar JOIN kare.'); };

// ---------- 2 player room ----------
function leaveRoom() {
  const old = peer;
  peer = conn = friend = null; role = 'solo';
  old?.destroy();
  $('#room-code').value = ''; $('#launch-btn').hidden = true;
}
$('#create-room').onclick = () => {
  unlockAudio(); leaveRoom(); role = 'host';
  const code = makeCode();
  const p = peer = new Peer('jetstrike-' + code);
  lobbyText('Room ban raha hai…');
  p.on('open', () => { $('#room-code').value = code; lobbyText('Ye code apne dost ko bhejo. Uske judne ka intezaar…'); });
  p.on('connection', (c) => {
    if (conn?.open) { c.on('open', () => c.close()); return; } // room holds two pilots
    conn = c;
    c.on('data', (d) => {
      if (d.type === 'hello') {
        friendPlane = PLANES.includes(d.plane) ? d.plane : 'delta'; friend = c;
        $('#launch-btn').hidden = false; lobbyText('Dost jud gaya! LAUNCH dabao.');
      } else if (d.type === 'input') friendInput = { ...clean(d), at: performance.now() };
      else if (d.type === 'pause') togglePause();
    });
    c.on('close', () => {
      if (conn !== c) return;
      conn = friend = null; $('#launch-btn').hidden = true;
      lobbyText('Dost chala gaya. Naye player ka intezaar…');
      $('#net-status').textContent = 'WINGMAN LEFT';
    });
  });
  p.on('error', (e) => { if (peer === p) lobbyText('Room error: ' + e.type + '. Dobara try karo.'); });
};
$('#join-room').onclick = () => {
  unlockAudio();
  const code = $('#join-code').value.trim().toUpperCase();
  if (!code) return lobbyText('Pehle room code likho.');
  leaveRoom(); role = 'guest';
  const p = peer = new Peer();
  lobbyText('Connect ho raha hai…');
  p.on('open', () => {
    const c = conn = p.connect('jetstrike-' + code, { reliable: true });
    c.on('open', () => { send(c, { type: 'hello', plane }); lobbyText('Jud gaye! Host ke LAUNCH ka intezaar…'); });
    c.on('data', onHost);
    c.on('close', () => { if (conn === c) { leaveRoom(); toMenu('Host disconnected.'); } });
  });
  p.on('error', (e) => { if (peer === p) lobbyText('Join error: ' + e.type + '. Code check karo.'); });
};
$('#copy-code').onclick = () => navigator.clipboard?.writeText($('#room-code').value);
$('#launch-btn').onclick = () => begin('host');
$('#back-home').onclick = () => { leaveRoom(); toMenu(); };

function onHost(d) {
  if (d.type === 'start') { begin('guest'); return; }
  if (d.type === 'pause') { setPaused(d.value); return; }
  if (d.type !== 'snap' || mode === 'menu') return;
  const first = !snap;
  snap = d.state; snapAt = performance.now();
  if (first) mine = { pos: [...snap.players[1].pos], rot: [0, 0, 0] };
  d.events.forEach(([name, data]) => react(name, data));
  if (snap.over && mode === 'playing') finish(snap);
}

// ---------- phone remote ----------
const clean = (d) => {
  const axis = (v) => Math.max(-1, Math.min(1, Number(v) || 0));
  return {
    x: axis(d.x), y: axis(d.y), fire: !!d.fire, missile: !!d.missile, flare: !!d.flare,
    boost: !!d.boost, gear: !!d.gear, roll: axis(d.roll), throttle: Math.max(0, Math.min(1, Number(d.throttle ?? .5) || 0)),
  };
};
const remoteStatus = (t) => { $('#remote-status').textContent = t; $('#remote-mini').textContent = t; };
function drawQR(text) {
  const qr = new QRCode(-1, Level.M); qr.addData(text); qr.make();
  const n = qr.getModuleCount(), k = 8, c = $('#remote-qr'), g = c.getContext('2d');
  c.width = c.height = (n + 8) * k;
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.fillStyle = '#000';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x)) g.fillRect((x + 4) * k, (y + 4) * k, k, k);
}
const pairing = () => !$('#pair-panel').hidden;
const closePair = () => { $('#pair-panel').hidden = true; };
function openPair() {
  if (location.protocol === 'file:') { $('#notice').textContent = 'Phone remote ke liye game ko online (GitHub Pages) se kholo.'; return; }
  $('#pair-panel').hidden = false;
  startRemote();
}
function startRemote() {
  if (location.protocol === 'file:' || (remotePeer && !remotePeer.destroyed)) return;
  // same code after a page refresh, so a paired phone reconnects by itself
  let code;
  try { code = sessionStorage.getItem('jetstrike-rc'); } catch { /* storage blocked */ }
  code ||= makeCode();
  try { sessionStorage.setItem('jetstrike-rc', code); } catch { /* storage blocked */ }
  const url = new URL('remote.html#' + code, location.href).href;
  remoteStatus('REMOTE: CREATING…');
  const p = remotePeer = new Peer('jetstrike-rc-' + code);
  p.on('open', () => {
    $('#remote-code').textContent = code;
    $('#remote-link').textContent = $('#remote-link').href = url;
    drawQR(url);
    remoteStatus('REMOTE: WAITING FOR PHONE');
    $('#pair-message').textContent = 'Phone ke camera se QR scan karo';
  });
  p.on('connection', (c) => {
    remoteConn?.close(); remoteConn = c;
    c.on('open', () => { remoteStatus('PHONE REMOTE ✓'); closePair(); });
    c.on('data', (d) => {
      if (remoteConn !== c) return;
      if (d.type === 'ctl') Object.assign(phone, clean(d), { at: performance.now() });
      else if (d.type === 'pause') togglePause();
      else if (d.type === 'camera') view3 = (view3 + 1) % 3;
      else if (d.type === 'plane') { if (mode === 'menu') $('#plane-btn').click(); }
      else if (d.type === 'duo') { if (mode === 'menu' && role === 'solo') $('#duo-btn').click(); }
      else if (d.type === 'start') {
        if (role === 'guest') return;
        closePair();
        if (mode === 'over') begin(role);
        else if (mode === 'menu') { if (role === 'host' && friend) begin('host'); else if (role === 'solo') begin('solo'); }
      }
    });
    c.on('close', () => { if (remoteConn === c) remoteStatus('REMOTE: PHONE DISCONNECTED'); });
  });
  p.on('error', (e) => {
    remoteStatus('REMOTE ERROR: ' + e.type); $('#pair-message').textContent = 'QR nahi bana (' + e.type + '). × dabakar PHONE REMOTE phir dabao.'; p.destroy();
    if (e.type === 'unavailable-id') { try { sessionStorage.removeItem('jetstrike-rc'); } catch { /* storage blocked */ } }
  });
};
$('#remote-btn').onclick = () => { unlockAudio(); openPair(); };
$('#close-pair').onclick = closePair;
$('#copy-remote').onclick = () => navigator.clipboard?.writeText($('#remote-link').href);
const buzz = (ms) => { send(remoteConn, { type: 'buzz', ms }); navigator.vibrate?.(ms); };

// ---------- game flow ----------
function begin(as) {
  unlockAudio();
  if (!renderer) return;
  role = as; me = as === 'guest' ? 1 : 0; mode = 'playing';
  fx = createFx(); events = []; snap = null; keyGear = false; friendInput = { ...NONE, at: 0 };
  renderer.resetTerrain(0);
  if (as !== 'guest') {
    game = createGame(as === 'host' ? [plane, friendPlane] : [plane], (name, data) => {
      react(name, data);
      if (role === 'host') events.push([name, data]);
    });
    if (as === 'host') send(conn, { type: 'start' });
  }
  $('#net-status').textContent = as === 'solo' ? 'SINGLE PLAYER' : as === 'host' ? '2 PLAYER · HOST' : '2 PLAYER · WINGMAN';
  $('#friend-card').hidden = as === 'solo';
  $('#result-retry').hidden = as === 'guest';
  overlay(); showPage('game'); startEngine();
}
// sound, shake and vibration for one game event
function react(name, data) {
  const own = data.p === me;
  if (name === 'splash') {
    fx.splash(data.pos);
    if (own) { play('explode'); fx.shake = .8; buzz(200); }
  } else if (name === 'explode') {
    fx.explode(data.pos, data.big);
    if (!data.quiet) play('explode');
    if (data.kill) { fx.shake = Math.max(fx.shake, .45); buzz(90); }
  } else if (name === 'playerHit') {
    fx.explode([data.pos[0], data.pos[1], -1], .28);
    if (own) { play('explode'); fx.shake = 1; buzz(250); }
  } else if (name === 'warn' || name === 'lock') { if (own) { play(name); if (name === 'warn') buzz(60); } }
  else play(name);
}
function finish(state) {
  mode = 'over'; stopEngine();
  $('#result-title').textContent = state.over[0];
  $('#result-copy').textContent = `${state.over[1]} Kills: ${state.kills}  Score: ${state.score}` + (role === 'guest' ? ' — host RETRY dabaye.' : '');
  overlay('result');
}
function setPaused(value) {
  if (value && mode === 'playing') { mode = 'paused'; stopEngine(); overlay('pause-overlay'); }
  else if (!value && mode === 'paused') { mode = 'playing'; overlay(); startEngine(); }
}
function togglePause() {
  if (role === 'guest') { send(conn, { type: 'pause' }); return; } // the host decides
  setPaused(mode === 'playing');
  if (role === 'host') send(conn, { type: 'pause', value: mode === 'paused' });
}
function quit() { leaveRoom(); toMenu(); }
$('#pause-btn').onclick = togglePause;
$('#resume-btn').onclick = togglePause;
$('#menu-btn').onclick = quit;
$('#result-menu').onclick = quit;
$('#result-retry').onclick = () => begin(role === 'host' && !friend ? 'solo' : role);

function controls() {
  const live = performance.now() - phone.at < 500; // ignore stale phone input
  const axis = (pos, neg, analog) => Math.max(-1, Math.min(1, (pos ? 1 : 0) - (neg ? 1 : 0) + (live ? analog : 0)));
  return {
    x: axis(keys.ArrowRight || keys.KeyD, keys.ArrowLeft || keys.KeyA, phone.x),
    y: axis(keys.ArrowUp || keys.KeyW, keys.ArrowDown || keys.KeyS, phone.y),
    fire: !!(keys.Space || (live && phone.fire)),
    missile: !!(keys.KeyM || (live && phone.missile)),
    flare: !!(keys.KeyF || (live && phone.flare)),
    boost: !!(keys.ShiftLeft || keys.ShiftRight || (live && phone.boost)),
    gear: keyGear || (live && phone.gear),
    roll: keys.KeyQ ? -1 : keys.KeyE ? 1 : live ? phone.roll : 0,
    throttle: live ? phone.throttle : .5,
  };
}

// phone joystick moves the highlight in any menu, FIRE = OK, MISSILE = back
let focus = 0, menuBox = null, navAt = 0, fireWas = true, backWas = true;
function remoteMenu(now) {
  const live = now - phone.at < 500;
  const box = mode === 'playing' || !live ? null : pairing() ? $('#pair-panel') : document.querySelector('.overlay.show') || document.querySelector('.page.active');
  const list = box ? [...box.querySelectorAll('button')].filter((b) => b.getClientRects().length) : [];
  if (box !== menuBox) { menuBox = box; focus = 0; fireWas = backWas = true; }
  const step = phone.x > .5 || phone.y < -.5 ? 1 : phone.x < -.5 || phone.y > .5 ? -1 : 0;
  if (!step) navAt = 0;
  else if (list.length && now - navAt > 320) { navAt = now; focus = (focus + step + list.length) % list.length; }
  focus = Math.min(focus, Math.max(0, list.length - 1));
  document.querySelectorAll('.remote-focus').forEach((b) => { if (b !== list[focus]) b.classList.remove('remote-focus'); });
  list[focus]?.classList.add('remote-focus');
  const fire = phone.fire, back = phone.missile;
  if (list.length && fire && !fireWas) list[focus].click();
  else if (list.length && back && !backWas) {
    if (pairing()) closePair();
    else if (mode === 'paused') togglePause();
    else if (mode === 'over') quit();
    else if ($('#lobby').classList.contains('active')) $('#back-home').click();
  }
  fireWas = fire; backWas = back;
}

// state to draw: the live game, or on the guest the latest host snapshot moved forward
function view(input, dt) {
  if (role !== 'guest') return { ...game.snapshot() };
  if (!snap) return null;
  const age = mode === 'playing' ? Math.min(.25, (performance.now() - snapAt) / 1000) : 0;
  const ahead = (list) => list.map((o) => ({ ...o, pos: o.pos.map((v, i) => v + o.vel[i] * age) }));
  const players = snap.players.map((p) => ({ ...p }));
  if (mode === 'playing' && !players[1].down && snap.phase === 'flight') {
    steer(mine, input, dt); // react instantly, then ease towards the host's position
    const k = Math.min(1, 3 * dt);
    mine.pos = mine.pos.map((v, i) => v + (players[1].pos[i] - v) * k);
    Object.assign(players[1], { pos: mine.pos, rot: mine.rot });
  }
  else mine.pos = [...players[1].pos]; // takeoff and landing follow the host exactly
  return { ...snap, players, enemies: ahead(snap.enemies), missiles: ahead(snap.missiles), shots: ahead(snap.shots), decoys: ahead(snap.decoys), travelled: snap.travelled + (snap.speed || SPEED) * age };
}

const narrow = () => innerWidth < innerHeight;
addEventListener('pointerdown', unlockAudio);
addEventListener('keydown', unlockAudio);
function drawMenu(now) {
  const t = now / 1000, both = $('#lobby').classList.contains('active');
  const jets = both ? [['vajra', -5], ['delta', 5]] : [[plane, narrow() ? 0 : -4.6]];
  renderer.render({
    objects: jets.map(([mesh, x]) => ({ mesh, pos: [x, Math.sin(t + x) * .3, 0], rot: [0, .6, Math.sin(t * .7 + x) * .18], scale: 1, vapor: { load: .5, boost: 0 } })),
    particles: [], travelled: 400 + t * 25, time: t,
    eye: [Math.sin(t * .25) * 3, 3.5, both ? 20 : 13], target: [0, narrow() ? -3 : 0, 0],
  });
}

function loop(now) {
  requestAnimationFrame(loop);
  const dt = Math.max(0, Math.min((now - last) / 1000, .05)); last = now;
  phoneHud(now);
  remoteMenu(now);
  if (mode === 'menu') { drawMenu(now); return; }
  frames++; spent += dt;
  if (frames === 90) { if (spent / frames > 1 / 34) renderer.slowDown(); frames = spent = 0; }

  const input = controls();
  if (role !== 'guest' && mode === 'playing') {
    const other = friend && performance.now() - friendInput.at < 1000 ? friendInput : NONE;
    game.step(dt, [input, other]);
    if (role === 'host' && !friend && game.players[1]) game.players.length = 1; // wingman left
    if (game.over) finish(game);
  }
  if (role === 'guest' && now - lastNet > 33) { lastNet = now; send(conn, { type: 'input', ...input }); }
  const state = view(input, dt);
  if (role === 'host' && friend && now - lastNet > 50) { lastNet = now; send(conn, { type: 'snap', state, events }); events = []; }
  if (!state) return;
  frameDt = mode === 'paused' ? 0 : dt;
  if (mode === 'playing') { fx.trails(state); fx.update(dt); engineLoad(Math.abs(input.x) * .5 + Math.max(0, input.y)); }
  paint(state, now);
}

function paint(state, now) {
  const p = state.players[me] || state.players[0], friendP = state.players[1 - me];
  const shake = mode === 'playing' ? fx.shake * .9 : 0, jitter = () => (Math.random() - .5) * shake;
  const objects = [];
  for (const q of state.players) {
    if (q.down) continue;
    const load = Math.min(1, Math.abs(q.rot[2]) / .85 * .7 + Math.abs(q.rot[0]) / .28 * .6); // how hard it is turning
    const rot = q.roll ? [q.rot[0], q.rot[1], q.rot[2] - q.rollDir * (1 - q.roll) * Math.PI * 2] : q.rot;
    objects.push({ mesh: q.plane, pos: q.pos, rot, scale: 1, vapor: { load, boost: q.boosting ? 1.3 : Math.max(0, q.rot[0] / .28 - .25) * 1.3 } });
    if (q.gear) objects.push({ mesh: 'gear', pos: q.pos, rot, scale: 1 });
  }
  for (const e of state.enemies) objects.push({ mesh: 'enemy', pos: e.pos, rot: e.rot, scale: 1.15 });
  for (const m of state.missiles) objects.push({ mesh: 'missile', pos: m.pos, rot: m.rot, scale: 1.5 });
  const cam = renderer.render({
    objects, particles: fx.drain(), travelled: state.travelled, time: state.time,
    dt: frameDt, damage: shake, wind: mode === 'over' ? 0 : 1,
    // camera button: 0 chase, 1 far, 2 close
    eye: [p.pos[0] * [.82, .7, .97][view3] + jitter(), p.pos[1] * [.9, .8, .98][view3] + [3.8, 8, 2.1][view3] + jitter(), [13, 23, 8.5][view3] + (narrow() ? 5 : 0) + (friendP ? 3 : 0)],
    target: [p.pos[0] * .86, p.pos[1] * .92 + 1, -16],
  });

  const place = (el, pos) => { const at = pos && renderer.project(cam, pos); el.hidden = !at; if (at) el.style.transform = `translate(${at[0]}px,${at[1]}px)`; };
  place($('#lock'), !p.down && state.enemies.find((e) => e.id === p.target)?.pos);
  place($('#aim'), !p.down && [p.pos[0], p.pos[1], -45]);
  place($('#tag'), friendP && !friendP.down && [friendP.pos[0], friendP.pos[1] + 2.4, friendP.pos[2]]);
  const warn = p.warn && !p.down;
  $('#warning').hidden = !warn;
  $('#down').hidden = !p.down;
  if (p.down) $('#down').textContent = `JET DOWN — respawn in ${Math.ceil(p.down)}s`;
  const tip = hint(state, p);
  $('#objective').hidden = !tip;
  $('#objective').textContent = tip;
  $('#flash').style.opacity = shake * .3;
  $('#health-fill').style.width = p.health + '%';
  $('#health-fill').style.background = p.health > 35 ? '' : '#ff4b3a';
  if (friendP) $('#friend-fill').style.width = friendP.health + '%';
  $('#ammo').textContent = p.ammo;
  $('#missiles').textContent = p.rockets;
  $('#flares').textContent = p.flares;
  $('#score').textContent = state.score;
  $('#altitude').textContent = Math.max(0, Math.round((p.pos[1] - REST) * 146)) + ' FT';
  $('#distance').textContent = Math.max(0, Math.round(GOAL - state.travelled)) + ' M';
  $('#progress').style.width = Math.min(100, state.travelled / GOAL * 100) + '%';
}

// what to do during takeoff and landing
function hint(state, p) {
  if (state.over || p.down) return '';
  if (state.phase === 'takeoff' && state.time < COUNTDOWN) return 'RUNWAY — ready… ' + Math.ceil(COUNTDOWN - state.time);
  if (p.low) return '⚠ PULL UP!';
  if (state.phase === 'takeoff') return p.pos[1] > REST + .05 ? 'TAKEOFF ✓' : state.speed < 40 ? 'TAKEOFF — speed ban rahi hai…' : 'UP dabao — udo!';
  if (state.phase === 'approach') return p.gear ? 'GEAR DOWN ✓ — runway par utro' : '⚠ LANDING: GEAR DOWN karo!';
  return state.phase === 'rollout' ? 'BRAKING…' : '';
}

// what the phone shows: works in the menu too, so its START button knows what to do
function phoneHud(now) {
  if (now - lastHud < 150 || !remoteConn?.open) return;
  lastHud = now;
  const m = { type: 'hud', mode, team: role === 'solo' ? 'Single player. 2 player ke liye PC par room banao.' : friend || role === 'guest' ? 'Wingman connected ✓' : 'Wingman ka intezaar. Room code: ' + $('#room-code').value };
  const state = mode !== 'menu' && (role === 'guest' ? snap : game);
  const p = state && state.players[me];
  if (p) {
    const warn = !p.down && state.missiles.some((x) => x.hostile && (role === 'guest' ? p.warn : x.target === p));
    const blip = (o, missile) => [Math.round(o.pos[0] - p.pos[0]), Math.round(p.pos[2] - o.pos[2]), missile];
    Object.assign(m, { tip: hint(state, p), health: p.health, ammo: p.ammo, rockets: p.rockets, flares: p.flares, energy: p.energy, score: state.score, warn,
      blips: [...state.enemies.map((e) => blip(e, 0)), ...state.missiles.filter((x) => x.hostile).map((x) => blip(x, 1))] });
  }
  send(remoteConn, m);
}

addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT') return;
  keys[e.code] = true;
  if (e.code === 'KeyG' && !e.repeat) keyGear = !keyGear;
  if (e.code === 'KeyC' && !e.repeat) view3 = (view3 + 1) % 3;
  if (mode !== 'menu' && (e.code === 'Space' || e.code.startsWith('Arrow'))) e.preventDefault();
});
addEventListener('keyup', (e) => { keys[e.code] = false; });
addEventListener('blur', () => Object.keys(keys).forEach((k) => { keys[k] = false; }));
document.querySelectorAll('[data-key]').forEach((b) => {
  const set = (v) => (e) => { e.preventDefault(); keys[b.dataset.key] = v; };
  b.addEventListener('pointerdown', set(true));
  ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => b.addEventListener(ev, set(false)));
});

// graphics preset: remembered per device; phones start on the lighter one
let preset = matchMedia('(pointer:coarse)').matches ? 'low' : 'high';
try { preset = localStorage.getItem('jetstrike-gfx') === 'low' ? 'low' : localStorage.getItem('jetstrike-gfx') === 'high' ? 'high' : preset; } catch { /* storage blocked */ }
const gfxLabel = () => { $('#gfx-btn').textContent = 'GRAPHICS: ' + preset.toUpperCase(); };
$('#gfx-btn').onclick = () => {
  preset = preset === 'high' ? 'low' : 'high'; gfxLabel(); renderer?.setQuality(preset);
  try { localStorage.setItem('jetstrike-gfx', preset); } catch { /* storage blocked */ }
};
gfxLabel();
// ---------- loading: the menu opens only when everything is ready ----------
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
let shown = 1;
async function progress(target, label) {
  $('#loading-status').textContent = label;
  while (shown < target) {
    shown++;
    $('#loading-percent').textContent = shown + '%';
    $('#loading-bar').style.width = shown + '%';
    await wait(14);
  }
  await wait(30); // let the screen paint before the next heavy step
}
async function boot() {
  try {
    await progress(20, 'Engine start');
    renderer = createRenderer($('#game-canvas'), preset);
    await progress(55, 'Duniya ban rahi hai');
    renderer.resetTerrain(0);
    await progress(75, 'Jets tayyar');
    drawMenu(performance.now()); // first frame: uploads everything to the GPU
    await progress(90, 'Phone remote');
    startRemote();
    for (let i = 0; i < 40 && remotePeer && !remotePeer.open && !remotePeer.destroyed; i++) await wait(100);
    await progress(100, 'Ready');
    await wait(250);
    last = performance.now();
    requestAnimationFrame(loop);
    $('#loading').hidden = true;
    if (!matchMedia('(pointer:coarse)').matches && !remoteConn) openPair(); // single player: QR straight away
  } catch (e) { $('#loading-status').textContent = 'GRAPHICS ERROR: ' + e.message; }
}
boot();
