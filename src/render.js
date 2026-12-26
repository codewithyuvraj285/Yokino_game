// Frame graph:
//   waves (FFT) + particle simulation
//   → opaque pass (terrain, city, foliage, jets, sky) into multisampled HDR
//   → resolve → water and wet runway with screen-space reflections
//   → resolve → half-res volumes (clouds, vapour) → particles → god rays, lens, tonemap
import { program, mesh, draw, model, camera, texture, target, bind, attributes } from './gl.js';
import { jetMesh, deltaMesh, vajraMesh, missileMesh, gearMesh, AIRFRAMES } from './models.js';
import { fillChunk, chunkSteps, columnIndices, visibleColumns, GROUND, WATER, GOAL, LOOP, RUNWAY_MID, RUNWAY_HALF, CHUNK, COUNT, NX, NZ, zones } from './world.js';
import { propMeshes, populate } from './scatter.js';
import { fullscreen } from './gfx/common.js';
import { SKY_VS, SKY_FS, LAND_VS, LAND_FS, OBJ_VS, OBJ_FS, INST_VS } from './gfx/scene.js';
import { createOcean, waterMesh, WATER_VS, WATER_FS, RUN_VS, RUN_FS } from './gfx/water.js';
import { createParticles } from './gfx/particles.js';
import { createVolumes } from './gfx/volumes.js';
import { createPost } from './gfx/post.js';
import { SPEED } from './game.js';

export const QUALITY = {
  high: { scale: 1, samples: 4, cloudSteps: 40, vaporSteps: 36, ssrSteps: 36, density: 1, fft: 128 },
  low: { scale: .72, samples: 2, cloudSteps: 20, vaporSteps: 20, ssrSteps: 20, density: .45, fft: 64 },
};
const FOLIAGE = ['pine', 'broadleaf', 'palm', 'cactus', 'bush', 'grass'];

export function createRenderer(canvas, preset = 'high') {
  const gl = canvas.getContext('webgl2', { antialias: false, powerPreference: 'high-performance' });
  if (!gl) throw Error('WebGL2 not available');
  if (!gl.getExtension('EXT_color_buffer_float')) throw Error('This GPU cannot render to float textures');
  let q = { ...QUALITY[preset] };
  const sky = program(gl, SKY_VS, SKY_FS), land = program(gl, LAND_VS, LAND_FS), obj = program(gl, OBJ_VS, OBJ_FS),
    inst = program(gl, INST_VS, OBJ_FS), water = program(gl, WATER_VS, WATER_FS), run = program(gl, RUN_VS, RUN_FS);
  const quad = mesh(gl, new Float32Array([-1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1]), [2]);
  const sea = waterMesh(gl);
  let ocean = createOcean(gl, q.fft);
  const particles = createParticles(gl), volumes = createVolumes(gl), post = createPost(gl);
  const meshes = {
    vajra: vajraMesh(gl),
    player: jetMesh(gl, [.13, .16, .19], [.8, .34, .015]),
    enemy: jetMesh(gl, [.14, .085, .05], [.5, .02, .015]),
    delta: deltaMesh(gl),
    missile: missileMesh(gl),
    gear: gearMesh(gl),
  };
  const props = propMeshes(gl);

  // ---------- streamed world chunks ----------
  const idx = columnIndices(), scratch = new Float32Array((NX + 1) * (NZ + 1) * 6);
  let chunks = [];
  function makeBatch(prop) {
    const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, prop.vbo); attributes(gl, [3, 3, 3, 4]);
    const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf); attributes(gl, [4, 4], 4, 1);
    gl.bindVertexArray(null);
    return { vao, buf, n: 0, verts: prop.count };
  }
  function load(c, d, data = fillChunk(scratch, d)) {
    c.d = d;
    gl.bindBuffer(gl.ARRAY_BUFFER, c.m.vbo); gl.bufferSubData(gl.ARRAY_BUFFER, 0, data);
    const placed = populate(d);
    for (const [name, data] of Object.entries(placed)) {
      const b = c.batches[name];
      gl.bindBuffer(gl.ARRAY_BUFFER, b.buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW); b.n = data.length / 8;
    }
  }
  // the next chunk is prepared a little every frame, before it is needed
  const ahead = new Float32Array(scratch.length);
  let job = null;
  function stream(travelled) {
    let oldest = chunks[0];
    for (const c of chunks) if (c.d < oldest.d) oldest = c;
    const passed = travelled - oldest.d;
    if (!job && passed > CHUNK * .4) job = { c: oldest, d: oldest.d + CHUNK * COUNT, steps: chunkSteps(ahead, oldest.d + CHUNK * COUNT), done: false };
    if (!job) return;
    const due = passed > CHUNK * 1.5;
    for (let n = 0; !job.done && (due || n < 2); n++) job.done = !!job.steps.next().done;
    if (due) { load(job.c, job.d, ahead); job = null; }
  }
  function buildWorld(travelled) {
    job = null;
    const first = (Math.floor(travelled / CHUNK) - 1) * CHUNK;
    if (!chunks.length) chunks = Array.from({ length: COUNT }, () => ({
      m: mesh(gl, scratch, [3, 3], idx, gl.DYNAMIC_DRAW), d: 0,
      batches: Object.fromEntries(Object.entries(props).map(([k, p]) => [k, makeBatch(p)])),
    }));
    chunks.forEach((c, i) => load(c, first + i * CHUNK));
  }
  function resetTerrain(travelled = 0) { particles.reset(); buildWorld(travelled); }

  // ---------- render targets ----------
  let size = '', T = null;
  function resize(w, h) {
    if (T) {
      for (const t of [T.msaa, T.opaque, T.hdr, T.volume]) gl.deleteFramebuffer(t.fb);
      for (const t of [T.opaque.tex, T.opaqueDepth, T.hdr.tex, T.depth, T.volume.tex]) gl.deleteTexture(t);
      for (const r of T.msaa.buffers) gl.deleteRenderbuffer(r);
    }
    const samples = Math.min(q.samples, gl.getParameter(gl.MAX_SAMPLES));
    const msaa = { fb: gl.createFramebuffer(), w, h, buffers: [] };
    gl.bindFramebuffer(gl.FRAMEBUFFER, msaa.fb);
    for (const [format, slot] of [[gl.RGBA16F, gl.COLOR_ATTACHMENT0], [gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT]]) {
      const r = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, r);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, format, w, h); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, slot, gl.RENDERBUFFER, r);
      msaa.buffers.push(r);
    }
    const depthTex = () => texture(gl, w, h, gl.DEPTH_COMPONENT24, { filter: gl.NEAREST });
    const opaqueDepth = depthTex(), depth = depthTex();
    const opaque = target(gl, w, h, [texture(gl, w, h)], opaqueDepth);
    const hdr = target(gl, w, h, [texture(gl, w, h)]);
    const resolve = target(gl, w, h, [hdr.tex], depth); // same colour, plus depth, for the blit only
    const hw = Math.max(1, w >> 1), hh = Math.max(1, h >> 1);
    const volume = target(gl, hw, hh, [texture(gl, hw, hh)]);
    T = { msaa, opaque, opaqueDepth, hdr, depth, resolve, volume };
    post.resize(w, h);
  }
  function resolve(into) {
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, T.msaa.fb); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, into.fb);
    gl.blitFramebuffer(0, 0, T.msaa.w, T.msaa.h, 0, 0, T.msaa.w, T.msaa.h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.blitFramebuffer(0, 0, T.msaa.w, T.msaa.h, 0, 0, T.msaa.w, T.msaa.h, gl.DEPTH_BUFFER_BIT, gl.NEAREST);
  }

  let lastTime = null;
  return {
    resetTerrain,
    setQuality(name) {
      const fft = q.fft; q = { ...QUALITY[name] };
      if (fft !== q.fft) ocean = createOcean(gl, q.fft);
      size = '';
    },
    slowDown() {
      if (q.samples > 2) this.setQuality('low');
      else { q.scale = Math.max(.5, q.scale - .1); }
    },
    render(scene) {
      const cw = canvas.clientWidth, ch = canvas.clientHeight, ratio = Math.min(devicePixelRatio, 1.5) * q.scale;
      const w = Math.max(32, Math.round(cw * ratio)), h = Math.max(32, Math.round(ch * ratio));
      if (size !== w + 'x' + h) { size = w + 'x' + h; canvas.width = w; canvas.height = h; resize(w, h); }
      const dt = scene.dt ?? (lastTime === null ? 0 : Math.max(0, Math.min(.05, scene.time - lastTime)));
      lastTime = scene.time;
      const fov = cw < ch ? 1.35 : 1.08;
      const cam = camera(scene.eye, scene.target, fov, cw / ch);
      const common = (p) => { gl.useProgram(p.p); gl.uniform3fv(p.u('uEye'), cam.eye); };

      // simulation
      gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE);
      ocean.update(scene.time % 600);
      const floor = zones(scene.travelled).desert > .5 ? GROUND : WATER;
      particles.step(dt, scene.time, floor, SPEED * (scene.wind ?? 1), scene.particles);
      // stream chunks forward; rebuild if the view jumped (menu after a mission, new game)
      const behind = chunks.length ? scene.travelled - Math.min(...chunks.map((c) => c.d)) : -1;
      if (behind < 0 || behind > CHUNK * 3) resetTerrain(scene.travelled);
      stream(scene.travelled);

      // ---------- opaque ----------
      bind(gl, T.msaa); gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.depthFunc(gl.LESS);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      common(land); gl.uniformMatrix4fv(land.u('uVP'), false, cam.vp); gl.uniform1f(land.u('uGround'), GROUND);
      for (const c of chunks) {
        gl.uniform1f(land.u('uZ'), scene.travelled - c.d); gl.uniform1f(land.u('uD'), ((c.d % LOOP) + LOOP) % LOOP);
        // only the strip of land the camera can see
        const depth = scene.eye[2] - (scene.travelled - c.d - CHUNK);
        if (depth <= 0) continue;
        const [first, columns] = visibleColumns(depth * cam.tan * cam.aspect * 1.2 + Math.abs(scene.eye[0]) + 25);
        gl.bindVertexArray(c.m.vao); gl.drawElements(gl.TRIANGLES, columns * NZ * 6, gl.UNSIGNED_INT, first * NZ * 24);
      }
      common(obj); gl.uniformMatrix4fv(obj.u('uVP'), false, cam.vp); gl.uniform1f(obj.u('uTime'), scene.time);
      const jets = [];
      for (const o of scene.objects) {
        const matrix = model(...o.pos, ...o.rot, o.scale);
        gl.uniformMatrix4fv(obj.u('uM'), false, matrix); draw(gl, meshes[o.mesh]);
        if (o.vapor) jets.push({ matrix, tip: AIRFRAMES[o.mesh].tip, ...o.vapor });
      }
      common(inst); gl.uniformMatrix4fv(inst.u('uVP'), false, cam.vp); gl.uniform1f(inst.u('uTime'), scene.time % 1000);
      for (const c of chunks) {
        const z = scene.travelled - c.d;
        if (z - CHUNK > scene.eye[2] + 30) continue; // wholly behind the camera
        gl.uniform1f(inst.u('uZ'), z);
        for (const [name, b] of Object.entries(c.batches)) {
          if (!b.n) continue;
          let n = b.n;
          if (FOLIAGE.includes(name)) { // thinner with distance (placement order is random)
            const far = Math.max(0, -z), lod = name === 'grass' ? (far > 200 ? 0 : far > 90 ? .5 : 1) : far > 420 ? .5 : 1;
            n = Math.floor(n * lod * q.density);
            if (!n) continue;
          }
          gl.bindVertexArray(b.vao); gl.drawArraysInstanced(gl.TRIANGLES, 0, b.verts, n);
        }
      }
      common(sky);
      gl.uniform3fv(sky.u('uR'), cam.right); gl.uniform3fv(sky.u('uU'), cam.up); gl.uniform3fv(sky.u('uF'), cam.forward);
      gl.uniform2f(sky.u('uK'), cam.tan * cam.aspect, cam.tan); gl.uniform1f(sky.u('uTime'), scene.time);
      gl.depthFunc(gl.LEQUAL); gl.bindVertexArray(null); fullscreen(gl);
      resolve(T.opaque);

      // ---------- reflective surfaces ----------
      bind(gl, T.msaa);
      const reflective = (p) => {
        common(p); p.textures({ uColor: T.opaque.tex, uDepth: T.opaqueDepth, ...(p === water ? { uDisp: ocean.disp, uSlope: ocean.slope, uFoam: ocean.disp } : {}) });
        gl.uniformMatrix4fv(p.u('uVP'), false, cam.vp); gl.uniform3fv(p.u('uF'), cam.forward);
        gl.uniform2f(p.u('uRes'), w, h); gl.uniform1i(p.u('uSteps'), q.ssrSteps); gl.uniform1f(p.u('uTime'), scene.time % 600);
      };
      reflective(water); gl.uniform1f(water.u('uLevel'), WATER); gl.uniform1f(water.u('uTravel'), scene.travelled % (LOOP * 16));
      draw(gl, sea);
      reflective(run); gl.uniform1f(run.u('uLevel'), GROUND + .15); gl.uniform1f(run.u('uHalf'), RUNWAY_HALF);
      const lap = Math.floor(scene.travelled / LOOP);
      for (const d of [RUNWAY_MID, GOAL + RUNWAY_MID, lap * LOOP + RUNWAY_MID, (lap + 1) * LOOP + RUNWAY_MID].filter((v, i, a) => a.indexOf(v) === i)) {
        if (Math.abs(scene.travelled - d) > 1100) continue;
        gl.uniform1f(run.u('uZ'), scene.travelled - d); draw(gl, quad);
      }
      resolve(T.resolve);

      // ---------- volumes, particles, lens ----------
      gl.disable(gl.DEPTH_TEST); gl.bindVertexArray(null);
      bind(gl, T.volume); volumes.clouds(cam, T.depth, scene, q.cloudSteps);
      volumes.vapor(cam, T.depth, jets, scene.time, T.volume.w, T.volume.h, q.vaporSteps);
      gl.bindVertexArray(null);
      post.composite(T.volume.tex, T.hdr);
      bind(gl, T.hdr); particles.draw(cam, T.depth, w, h);
      post.run(cam, T.hdr.tex, T.depth, T.volume.tex, scene.time, scene.damage || 0, w, h);
      return cam;
    },
    // world position -> CSS pixels, or null when behind the camera
    project(cam, p) {
      const m = cam.vp, x = m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], y = m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13], w = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15];
      return w > 0 ? [(x / w + 1) / 2 * canvas.clientWidth, (1 - y / w) / 2 * canvas.clientHeight] : null;
    },
  };
}
