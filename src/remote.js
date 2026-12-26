import Peer from './peer.js';
const BG = 'src/assets/remote-bg.jpg', BALL = 'src/assets/stick.png', KNOB = 'src/assets/knob.png';

const clamp = (v, a = -1, b = 1) => Math.max(a, Math.min(b, v));
const input = { x: 0, y: 0, fire: false, missile: false, flare: false, boost: false, gear: false, roll: 0, throttle: .5 };
let peer, conn, retry, auto = false, tilt = false, zero = null, sense = 1, hud = null, blips = [];
let locked = false;
try { locked = localStorage.getItem('jetstrike-lock') === '1'; } catch { /* storage blocked */ }
let code = location.hash.slice(1).toUpperCase();

const oct = (x, y, w, h, c = 30) => `M${x + c} ${y}h${w - 2 * c}l${c} ${c}v${h - 2 * c}l${-c} ${c}h${2 * c - w}l${-c} ${-c}v${2 * c - h}z`;
const BUTTONS = {
  fire: oct(956, 214, 232, 212), missile: oct(1218, 214, 224, 212), auto: oct(1466, 214, 220, 212),
  boost: oct(956, 452, 232, 204), flare: oct(1218, 452, 224, 204), gear: oct(1466, 452, 220, 204),
  camera: oct(100, 718, 200, 122), rollL: oct(355, 738, 72, 90, 16), rollR: oct(628, 738, 72, 90, 16),
  plane: oct(78, 52, 340, 110), team: oct(1372, 56, 214, 108), setup: oct(1597, 56, 126, 108), wifi: oct(800, 46, 170, 100),
  start: 'M1607 683a85 85 0 1 0 .1 0z',
};
const badge = (id, x, y) => `<text id="${id}" x="${x}" y="${y}" class="badge"></text>`;

document.body.innerHTML = `
<svg id="pad" viewBox="32 36 1710 816" preserveAspectRatio="none">
  <image href="${BG}" x="32" y="36" width="1710" height="816"/>
  <g id="bars"></g>
  <image id="knob" href="${KNOB}" x="718" y="410" width="138" height="66"/>
  <image id="ball" href="${BALL}" x="268" y="348" width="196" height="196"/>
  <g id="radar"><circle cx="524" cy="776" r="86" fill="#04200c" stroke="#3dff5a" stroke-width="4"/>
    <g fill="none" stroke="#2bbf46" stroke-width="2" opacity=".7"><circle cx="524" cy="776" r="58"/><circle cx="524" cy="776" r="30"/><path d="M438 776h172M524 690v172"/></g>
    <path id="sweep" d="M524 776V690A86 86 0 0 1 598 733Z" fill="#3dff5a" opacity=".45"/>
    <g id="blips"></g><path d="M524 766l8 18h-16z" fill="#fff"/></g>
  ${Object.entries(BUTTONS).map(([id, d]) => `<path class="btn" id="b-${id}" d="${d}"/>`).join('')}
  ${badge('ammo', 1072, 418)}${badge('rockets', 1330, 418)}${badge('autoText', 1576, 418)}
  ${badge('boostText', 1072, 648)}${badge('flares', 1330, 648)}${badge('gearText', 1576, 648)}
  <rect x="770" y="134" width="230" height="10" rx="5" fill="#123047"/><rect id="armor" x="770" y="134" width="230" height="10" rx="5" fill="#35ff8a"/>
  <g id="b-lock"><rect x="500" y="52" width="200" height="84" rx="20"/><text id="lockText" x="600" y="104" class="badge">🔓 LOCK</text></g>
  <text id="score" x="1090" y="838" class="badge"></text>
  <text id="state" x="887" y="182" class="badge"></text>
</svg>
<div id="panel" hidden>
  <div class="box">
    <h2 id="panel-title">SETTINGS</h2>
    <div id="p-setup">
      <div class="row"><input id="code" maxlength="5" placeholder="CODE"><button id="connect">CONNECT</button></div>
      <div class="row"><button id="tilt">TILT: OFF</button><button id="centre">RE-CENTRE</button><button id="full">FULL SCREEN</button></div>
      <label>JOYSTICK SPEED <input id="sense" type="range" min="0.5" max="1.8" step="0.1" value="1"></label>
    </div>
    <div id="p-team"><p id="team-text"></p><button id="duo">PC PAR 2 PLAYER KHOLO</button></div>
    <button id="close">CLOSE</button>
  </div>
</div>`;

const $ = (s) => document.querySelector(s);
const pad = $('#pad');
const send = (m) => { if (conn?.open) conn.send(m); };
const buzz = (ms) => navigator.vibrate?.(ms);
const stayAwake = () => navigator.wakeLock?.request('screen').catch(() => {});
const state = (t, ok = false) => {
  $('#state').textContent = ok ? '' : t;
  $('#b-wifi').classList.toggle('off', !ok); // red when there is no link
};

function connect() {
  if (!code) return state('CODE LIKHO (⚙)');
  clearTimeout(retry);
  const old = peer; peer = null; old?.destroy();
  state('CONNECTING…');
  const p = peer = new Peer();
  const again = (why) => { if (peer !== p) return; state(why + ' — RETRY…'); clearTimeout(retry); retry = setTimeout(connect, 3000); };
  p.on('open', () => {
    conn = p.connect('jetstrike-rc-' + code);
    conn.on('open', () => { state('CONNECTED', true); buzz(80); stayAwake(); });
    conn.on('data', onGame);
    conn.on('close', () => again('DISCONNECTED'));
  });
  p.on('error', (e) => again(e.type.toUpperCase()));
}

function onGame(d) {
  if (d.type === 'buzz') return buzz(Number(d.ms) || 50);
  if (d.type !== 'hud') return;
  hud = d;
  blips = d.blips || [];
  const live = d.health !== undefined;
  for (const id of ['ammo', 'rockets', 'flares']) $('#' + id).textContent = live ? d[id] : '';
  $('#score').textContent = live ? d.score : '';
  $('#armor').setAttribute('width', 2.3 * (live ? d.health : 100));
  $('#armor').setAttribute('fill', !live || d.health > 35 ? '#35ff8a' : '#ff4b3a');
  $('#boostText').textContent = live ? Math.round(d.energy * 100) + '%' : '';
  $('#state').textContent = d.warn ? '⚠ MISSILE! SHIELD DABAO' : d.mode === 'playing' && d.tip ? d.tip : d.mode === 'menu' ? 'JOYSTICK: CHUNO · FIRE: OK · MISSILE: BACK' : d.mode === 'paused' ? 'PAUSED · FIRE: OK' : d.mode === 'over' ? 'JOYSTICK: CHUNO · FIRE: OK' : '';
  document.body.classList.toggle('danger', !!d.warn);
  teamText();
}
const teamText = () => { $('#team-text').textContent = hud?.team || 'PC se connected nahi.'; };

// ---------- pointers ----------
// screen point -> picture coordinates (also when the page is turned 90° on an upright phone)
function point(e) {
  const r = pad.getBoundingClientRect(), turned = innerHeight > innerWidth;
  const w = turned ? r.height : r.width, h = turned ? r.width : r.height;
  const x = turned ? e.clientY - r.top : e.clientX - r.left, y = turned ? r.right - e.clientX : e.clientY - r.top;
  return [32 + x * 1710 / w, 36 + y * 816 / h]; // the picture is stretched to fill the screen
}
const HOLD = { 'b-fire': ['fire', true], 'b-missile': ['missile', true], 'b-flare': ['flare', true], 'b-boost': ['boost', true], 'b-rollL': ['roll', -1], 'b-rollR': ['roll', 1] };
const held = new Map(); // pointerId -> what that finger is doing

function moveStick([x, y]) {
  let dx = (x - 366) / 150, dy = (y - 446) / 150;
  const len = Math.hypot(dx, dy);
  if (len > 1) { dx /= len; dy /= len; }
  input.x = dx; input.y = -dy;
  drawStick();
}
const drawStick = () => $('#ball').setAttribute('transform', `translate(${input.x * 80} ${-input.y * 80})`);
function moveThrottle([, y]) { input.throttle = clamp((650 - y) / 330, 0, 1); drawThrottle(); }
function drawThrottle() {
  const y = 650 - input.throttle * 330;
  $('#knob').setAttribute('y', y - 33);
  let bars = '<rect x="744" y="296" width="86" height="384" fill="#06142c"/>';
  for (let i = 0; i < 12; i++) {
    const top = 302 + i * 31.5;
    bars += `<rect x="751" y="${top}" width="73" height="23" fill="${top + 12 > y ? '#19d9ff' : '#123f8f'}"/>`;
  }
  $('#bars').innerHTML = bars;
}
function toggle(key) {
  if (key === 'auto') { auto = !auto; $('#b-auto').classList.toggle('on', auto); $('#autoText').textContent = auto ? 'AUTO ON' : ''; }
  else { input.gear = !input.gear; $('#b-gear').classList.toggle('on', input.gear); $('#gearText').textContent = input.gear ? 'GEAR DOWN' : ''; }
}
function openPanel(which) {
  $('#panel').hidden = false;
  $('#panel-title').textContent = which === 'team' ? 'SQUAD' : 'SETTINGS';
  $('#p-setup').hidden = which === 'team'; $('#p-team').hidden = which !== 'team';
  $('#code').value = code; teamText();
}
const TAP = {
  'b-auto': () => toggle('auto'), 'b-gear': () => toggle('gear'),
  'b-camera': () => send({ type: 'camera' }), 'b-plane': () => send({ type: 'plane' }),
  'b-start': () => send({ type: !hud || hud.mode === 'menu' || hud.mode === 'over' ? 'start' : 'pause' }),
  'b-lock': () => setLock(!locked),
  'b-team': () => openPanel('team'), 'b-setup': () => openPanel('setup'), 'b-wifi': () => openPanel('setup'),
};

pad.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  const at = point(e), id = e.target.closest('#b-lock') ? 'b-lock' : e.target.id;
  try { pad.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
  if (Math.hypot(at[0] - 366, at[1] - 446) < 265) { held.set(e.pointerId, { stick: true }); moveStick(at); }
  else if (at[0] > 690 && at[0] < 885 && at[1] > 270 && at[1] < 705) { held.set(e.pointerId, { throttle: true }); moveThrottle(at); }
  else if (HOLD[id]) {
    const [key, value] = HOLD[id];
    input[key] = value; e.target.classList.add('press'); held.set(e.pointerId, { key, el: e.target }); buzz(20);
  } else if (TAP[id]) {
    TAP[id](); e.target.classList.add('press'); held.set(e.pointerId, { el: e.target }); buzz(20);
  }
});
pad.addEventListener('pointermove', (e) => {
  const h = held.get(e.pointerId);
  if (h?.stick) moveStick(point(e));
  else if (h?.throttle) moveThrottle(point(e));
});
function release(e) {
  const h = held.get(e.pointerId);
  if (!h) return;
  held.delete(e.pointerId);
  if (h.stick) { input.x = input.y = 0; drawStick(); }
  if (h.key) input[h.key] = h.key === 'roll' ? 0 : false;
  h.el?.classList.remove('press');
}
pad.addEventListener('pointerup', release);
pad.addEventListener('pointercancel', release);
document.addEventListener('contextmenu', (e) => e.preventDefault());

// ---------- settings ----------
$('#close').onclick = () => { $('#panel').hidden = true; };
$('#connect').onclick = () => { code = $('#code').value.trim().toUpperCase(); $('#panel').hidden = true; connect(); };
$('#duo').onclick = () => { send({ type: 'duo' }); $('#panel').hidden = true; };
$('#sense').oninput = (e) => { sense = Number(e.target.value); };
async function fullScreen() {
  try {
    if (!document.fullscreenElement) await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    await screen.orientation.lock('landscape');
  } catch { /* not supported on every phone (iPhone: use Add to Home Screen) */ }
  stayAwake();
}
$('#full').onclick = fullScreen;
addEventListener('pointerup', () => { if (!document.fullscreenElement) fullScreen(); });
// lock: the screen stays in landscape and moving the phone does nothing
function setLock(value) {
  locked = value;
  try { localStorage.setItem('jetstrike-lock', locked ? '1' : '0'); } catch { /* storage blocked */ }
  if (locked && tilt) { tilt = false; input.x = input.y = 0; drawStick(); $('#tilt').textContent = 'TILT: OFF'; }
  $('#b-lock').classList.toggle('on', locked);
  $('#lockText').textContent = locked ? '🔒 LOCKED' : '🔓 LOCK';
  $('#tilt').disabled = locked;
}
$('#tilt').onclick = async () => {
  if (!tilt && typeof globalThis.DeviceOrientationEvent?.requestPermission === 'function') {
    if (await DeviceOrientationEvent.requestPermission() !== 'granted') return state('TILT DENIED');
  }
  tilt = !tilt; zero = null; input.x = input.y = 0; drawStick();
  $('#tilt').textContent = 'TILT: ' + (tilt ? 'ON' : 'OFF');
};
$('#centre').onclick = () => { zero = null; };
addEventListener('deviceorientation', (e) => {
  if (locked || !tilt || e.beta === null || [...held.values()].some((h) => h.stick)) return;
  const angle = screen.orientation?.angle ?? window.orientation ?? 0;
  let roll = e.gamma, pitch = e.beta;
  if (angle === 90) { roll = e.beta; pitch = -e.gamma; }
  else if (angle === 270 || angle === -90) { roll = -e.beta; pitch = e.gamma; }
  zero ||= { roll, pitch };
  input.x = clamp((roll - zero.roll) / 25);
  input.y = clamp((pitch - zero.pitch) / 20);
  drawStick();
});

addEventListener('visibilitychange', () => {
  if (!document.hidden) return stayAwake();
  held.clear(); Object.assign(input, { x: 0, y: 0, fire: false, missile: false, flare: false, boost: false, roll: 0 });
  document.querySelectorAll('.press').forEach((el) => el.classList.remove('press'));
  drawStick();
});
setInterval(() => send({ type: 'ctl', ...input, x: clamp(input.x * sense), y: clamp(input.y * sense), fire: input.fire || auto }), 33);

// radar: sweep turns, enemies red, incoming missiles yellow
let spin = 0;
setInterval(() => {
  spin = (spin + 9) % 360;
  $('#sweep').setAttribute('transform', `rotate(${spin} 524 776)`);
  $('#blips').innerHTML = blips.map(([x, z, missile]) => {
    let dx = x * 1.6, dy = -z * .33;
    const len = Math.hypot(dx, dy);
    if (len > 80) { dx *= 80 / len; dy *= 80 / len; }
    return `<circle cx="${524 + dx}" cy="${776 + dy}" r="${missile ? 5 : 8}" fill="${missile ? '#ffe13d' : '#ff4b3a'}"/>`;
  }).join('');
}, 80);

drawThrottle();
setLock(locked);
state('CONNECTING…');
if (code) connect(); else openPanel('setup');
