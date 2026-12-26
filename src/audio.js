// All sounds are synthesised with WebAudio, so there are no audio files.
let ac, out, noiseBuf, engine;

export function unlockAudio() {
  if (!ac) {
    ac = new (window.AudioContext || window.webkitAudioContext)();
    out = ac.createDynamicsCompressor(); out.connect(ac.destination);
    noiseBuf = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  ac.resume();
}
function env(volume, attack, length, at) {
  const g = ac.createGain();
  g.gain.setValueAtTime(.0001, at); g.gain.exponentialRampToValueAtTime(volume, at + attack);
  g.gain.exponentialRampToValueAtTime(.0001, at + length);
  g.connect(out); return g;
}
function noise({ volume, length, from, to = from, type = 'lowpass', attack = .005, delay = 0, q = 1 }) {
  const t = ac.currentTime + delay, s = ac.createBufferSource(), f = ac.createBiquadFilter();
  s.buffer = noiseBuf; s.loop = true; f.type = type; f.Q.value = q;
  f.frequency.setValueAtTime(from, t); f.frequency.exponentialRampToValueAtTime(to, t + length);
  s.connect(f).connect(env(volume, attack, length, t)); s.start(t, Math.random()); s.stop(t + length + .1);
}
function tone({ volume, length, from, to = from, type = 'sine', delay = 0 }) {
  const t = ac.currentTime + delay, o = ac.createOscillator();
  o.type = type; o.frequency.setValueAtTime(from, t); o.frequency.exponentialRampToValueAtTime(to, t + length);
  o.connect(env(volume, .005, length, t)); o.start(t); o.stop(t + length + .1);
}
const SOUNDS = {
  gun() { noise({ volume: .25, length: .09, from: 3200, to: 500 }); tone({ volume: .18, length: .08, from: 190, to: 60, type: 'square' }); },
  missile() { noise({ volume: .5, length: 1.3, from: 400, to: 3500, type: 'bandpass', attack: .08 }); noise({ volume: .35, length: .9, from: 900, to: 200 }); tone({ volume: .2, length: .5, from: 120, to: 45, type: 'sawtooth' }); },
  explode() { tone({ volume: .9, length: .9, from: 110, to: 28 }); noise({ volume: .9, length: 1.8, from: 2600, to: 60 }); noise({ volume: .4, length: .25, from: 6000, to: 800 }); noise({ volume: .3, length: 1.2, from: 700, to: 100, delay: .18 }); },
  hit() { tone({ volume: .25, length: .18, from: 900, to: 300, type: 'triangle' }); noise({ volume: .35, length: .12, from: 5000, to: 900 }); },
  flare() { for (let i = 0; i < 4; i++) noise({ volume: .25, length: .2, from: 5000, to: 1500, type: 'bandpass', delay: i * .09 }); },
  warn() { for (let i = 0; i < 3; i++) tone({ volume: .16, length: .09, from: 1250, type: 'square', delay: i * .13 }); },
  lock() { tone({ volume: .09, length: .07, from: 1800 }); tone({ volume: .09, length: .07, from: 2400, delay: .08 }); },
};
export function play(name) { if (ac?.state === 'running') SOUNDS[name](); }

export function startEngine() {
  if (!ac || engine) return;
  const gain = ac.createGain(), rumble = ac.createBiquadFilter(), src = ac.createBufferSource(), whine = ac.createOscillator(), wg = ac.createGain();
  src.buffer = noiseBuf; src.loop = true; rumble.type = 'lowpass'; rumble.frequency.value = 320;
  whine.type = 'sawtooth'; whine.frequency.value = 520; wg.gain.value = .012;
  gain.gain.value = .28; src.connect(rumble).connect(gain).connect(out); whine.connect(wg).connect(gain);
  src.start(); whine.start(); engine = { src, whine, rumble };
}
export function engineLoad(x) { if (engine) { engine.rumble.frequency.setTargetAtTime(320 + x * 420, ac.currentTime, .2); engine.whine.frequency.setTargetAtTime(520 + x * 160, ac.currentTime, .2); } }
export function stopEngine() { engine?.src.stop(); engine?.whine.stop(); engine = null; }
