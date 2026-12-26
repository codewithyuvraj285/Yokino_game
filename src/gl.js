// Small WebGL2 toolkit: no 3D library needed.
export const norm = (a) => { const l = Math.hypot(...a) || 1; return a.map((v) => v / l); };
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const NEAR = .5, FAR = 1500;

export function mul(a, b) {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++)
    o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  return o;
}
// translate * rotY(yaw) * rotX(pitch) * rotZ(roll) * scale
export function model(x, y, z, pitch = 0, yaw = 0, roll = 0, s = 1) {
  const cp = Math.cos(pitch), sp = Math.sin(pitch), cy = Math.cos(yaw), sy = Math.sin(yaw), cr = Math.cos(roll), sr = Math.sin(roll);
  return new Float32Array([
    (cy * cr + sy * sp * sr) * s, cp * sr * s, (-sy * cr + cy * sp * sr) * s, 0,
    (-cy * sr + sy * sp * cr) * s, cp * cr * s, (sy * sr + cy * sp * cr) * s, 0,
    sy * cp * s, -sp * s, cy * cp * s, 0,
    x, y, z, 1]);
}
export function camera(eye, target, fov, aspect) {
  const f = norm(sub(target, eye)), r = norm(cross(f, [0, 1, 0])), u = cross(r, f);
  const t = 1 / Math.tan(fov / 2);
  const proj = new Float32Array([t / aspect, 0, 0, 0, 0, t, 0, 0, 0, 0, (FAR + NEAR) / (NEAR - FAR), -1, 0, 0, 2 * FAR * NEAR / (NEAR - FAR), 0]);
  const view = new Float32Array([r[0], u[0], -f[0], 0, r[1], u[1], -f[1], 0, r[2], u[2], -f[2], 0, -dot(r, eye), -dot(u, eye), dot(f, eye), 1]);
  return { vp: mul(proj, view), right: r, up: u, forward: f, eye, tan: 1 / t, aspect };
}

export function program(gl, vs, fs, varyings) {
  const p = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
    const s = gl.createShader(type);
    gl.shaderSource(s, '#version 300 es\nprecision highp float;\nprecision highp sampler3D;\n' + src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s) + '\n' + src.slice(0, 200));
    gl.attachShader(p, s);
  }
  if (varyings) gl.transformFeedbackVaryings(p, varyings, gl.INTERLEAVED_ATTRIBS);
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(p));
  const cache = {};
  const u = (n) => (n in cache ? cache[n] : (cache[n] = gl.getUniformLocation(p, n)));
  // bind textures to named samplers: use({uColor: tex, uNoise: [tex3d, gl.TEXTURE_3D]})
  const textures = (map) => Object.entries(map).forEach(([name, t], i) => {
    const [tex, target] = Array.isArray(t) ? t : [t, gl.TEXTURE_2D];
    gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(target, tex); gl.uniform1i(u(name), i);
  });
  return { p, u, textures };
}

// interleaved float attributes starting at `first`, from the bound ARRAY_BUFFER
export function attributes(gl, sizes, first = 0, divisor = 0) {
  const stride = sizes.reduce((a, b) => a + b, 0) * 4;
  let off = 0;
  sizes.forEach((n, i) => {
    gl.enableVertexAttribArray(first + i); gl.vertexAttribPointer(first + i, n, gl.FLOAT, false, stride, off);
    gl.vertexAttribDivisor(first + i, divisor); off += n * 4;
  });
}
// attributes: list of sizes; data is interleaved floats.
export function mesh(gl, data, sizes, indices, usage = gl.STATIC_DRAW) {
  const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
  const vbo = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vbo); gl.bufferData(gl.ARRAY_BUFFER, data, usage);
  attributes(gl, sizes);
  let count = data.length / sizes.reduce((a, b) => a + b, 0);
  if (indices) { const ibo = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW); count = indices.length; }
  gl.bindVertexArray(null);
  return { vao, vbo, count, indexed: !!indices };
}
export function draw(gl, m, count = m.count) {
  gl.bindVertexArray(m.vao);
  m.indexed ? gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_INT, 0) : gl.drawArrays(gl.TRIANGLES, 0, count);
}

export function texture(gl, w, h, format = gl.RGBA16F, { filter = gl.LINEAR, wrap = gl.CLAMP_TO_EDGE, mips = false, data = null } = {}) {
  const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
  const levels = mips ? Math.floor(Math.log2(Math.max(w, h))) + 1 : 1;
  gl.texStorage2D(gl.TEXTURE_2D, levels, format, w, h);
  if (data) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RGBA, gl.FLOAT, data);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mips ? gl.LINEAR_MIPMAP_LINEAR : filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
  return t;
}
export function target(gl, w, h, colors, depth) {
  const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  colors.forEach((t, i) => gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0));
  if (depth) gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, depth, 0);
  gl.drawBuffers(colors.map((_, i) => gl.COLOR_ATTACHMENT0 + i));
  return { fb, w, h, tex: colors[0] };
}
export function bind(gl, t) { gl.bindFramebuffer(gl.FRAMEBUFFER, t ? t.fb : null); if (t) gl.viewport(0, 0, t.w, t.h); }

// ---------- model building ----------
// vertex: position, normal, colour, material (metalness, roughness, emission, kind)
export const KIND = { plain: 0, paint: 1, glass: 2, leaf: 3, facade: 4 };
export class Builder {
  data = [];
  mat = [0, .7, 0, 0];
  material(metal, rough, emit = 0, kind = 0) { this.mat = [metal, rough, emit, kind]; return this; }
  vert(p, n, c) { this.data.push(p[0], p[1], p[2], n[0], n[1], n[2], c[0], c[1], c[2], this.mat[0], this.mat[1], this.mat[2], this.mat[3]); }
  tri(a, b, c, color, na, nb, nc) {
    const n = norm(cross(sub(b, a), sub(c, a)));
    this.vert(a, na || n, color); this.vert(b, nb || n, color); this.vert(c, nc || n, color);
  }
  quad(a, b, c, d, color) { this.tri(a, b, c, color); this.tri(a, c, d, color); }
  // smooth surface through a grid of points; rows[k][i]. colour may be a function(k, i)
  surface(rows, color, { closed = true, flip = false } = {}) {
    const K = rows.length, I = rows[0].length;
    const at = (k, i) => rows[Math.max(0, Math.min(K - 1, k))][closed ? (i + I) % I : Math.max(0, Math.min(I - 1, i))];
    const normals = rows.map((row, k) => row.map((_, i) => {
      let n = cross(sub(at(k, i + 1), at(k, i - 1)), sub(at(k + 1, i), at(k - 1, i)));
      if (Math.hypot(...n) < 1e-6) n = sub(at(k, i), [0, 0, at(k, i)[2] + (k ? -1 : 1)]); // pole
      n = norm(n); return flip ? n.map((v) => -v) : n;
    }));
    for (let k = 0; k < K - 1; k++) for (let i = 0; i < (closed ? I : I - 1); i++) {
      const j = (i + 1) % I, c = typeof color === 'function' ? color(k, i) : color;
      this.tri(rows[k][i], rows[k][j], rows[k + 1][j], c, normals[k][i], normals[k][j], normals[k + 1][j]);
      this.tri(rows[k][i], rows[k + 1][j], rows[k + 1][i], c, normals[k][i], normals[k + 1][j], normals[k + 1][i]);
    }
  }
  // smooth body of revolution along z. rows: [z, radiusX, radiusY, centreY]
  lathe(rows, color, seg = 24, ox = 0, oy = 0) {
    this.surface(rows.map(([z, rx, ry, cy = 0]) => Array.from({ length: seg }, (_, i) => {
      const a = i / seg * Math.PI * 2; return [ox + Math.cos(a) * rx, oy + cy + Math.sin(a) * ry, z];
    })), color);
  }
  // thin plate from 4 corners (convex), given thickness along its normal
  slab(pts, t, color) {
    const n = norm(cross(sub(pts[1], pts[0]), sub(pts[2], pts[0]))).map((v) => v * t / 2);
    const top = pts.map((p) => p.map((v, i) => v + n[i])), bot = pts.map((p) => p.map((v, i) => v - n[i]));
    this.quad(...top, color); this.quad(bot[3], bot[2], bot[1], bot[0], color);
    for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; this.quad(top[i], bot[i], bot[j], top[j], color); }
  }
  build(gl) { return mesh(gl, new Float32Array(this.data), [3, 3, 3, 4]); }
}
