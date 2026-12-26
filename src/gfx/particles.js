// GPU particle simulation: state lives in vertex buffers and is advanced by
// transform feedback (drag towards the moving air, gravity, curl-noise turbulence, bouncing).
import { program, attributes } from '../gl.js';
import { COMMON, NOISE } from './common.js';

export const MAX = 32768;
const STRIDE = 20; // floats
// a: position,life  b: velocity,maxLife  c: colour,alpha  d: size,grow,gravity,drag  e: turbulence,additive,seed,stretch
const LAYOUT = [4, 4, 4, 4, 4];

const UPDATE_VS = `layout(location=0) in vec4 a; layout(location=1) in vec4 b; layout(location=2) in vec4 c; layout(location=3) in vec4 d; layout(location=4) in vec4 e;
out vec4 oa,ob,oc,od,oe; uniform float uDt, uTime, uFloor, uWind;
${NOISE}
// divergence-free swirl from the curl of a noise potential
vec3 curl(vec3 p){
  const float h=.25;
  #define N1(q) noise((q).yz)
  #define N2(q) noise((q).zx+19.1)
  #define N3(q) noise((q).xy+47.3)
  vec3 X=vec3(h,0,0), Y=vec3(0,h,0), Z=vec3(0,0,h);
  return vec3((N3(p+Y)-N3(p-Y))-(N2(p+Z)-N2(p-Z)), (N1(p+Z)-N1(p-Z))-(N3(p+X)-N3(p-X)), (N2(p+X)-N2(p-X))-(N1(p+Y)-N1(p-Y)))/(2.*h);
}
void main(){
  oa=a; ob=b; oc=c; od=d; oe=e;
  if(a.w<=0.) return;
  vec3 p=a.xyz, v=b.xyz;
  v.y-=d.z*uDt;
  vec3 air=vec3(0,0,uWind);              // still air streams past in the jet's frame
  v=mix(v,air,1.-exp(-d.w*uDt));
  if(e.x>0.) v+=curl(vec3(p.x,p.y,p.z-uTime*uWind)*.22+e.z*3.)*e.x*uDt;
  p+=v*uDt;
  if(p.y<uFloor && d.z>0.){ p.y=uFloor; v.y=abs(v.y)*.35; v.xz*=.6; }
  oa=vec4(p,a.w-uDt); ob=vec4(v,b.w);
  od.x=max(.02,d.x+d.y*uDt);
}`;
const UPDATE_FS = `out vec4 o; void main(){ o=vec4(0); }`;

const DRAW_VS = `layout(location=0) in vec4 a; layout(location=1) in vec4 b; layout(location=2) in vec4 c; layout(location=3) in vec4 d; layout(location=4) in vec4 e;
uniform mat4 uVP; uniform vec3 uRight, uUp, uF, uEyeV; out vec2 vU; out vec4 vC; out vec3 vI; out float vDepth;
void main(){
  if(a.w<=0.){ gl_Position=vec4(2,2,2,1); return; }
  int i=gl_VertexID; vec2 q=vec2(i==1||i==2||i==4?1.:-1., i==2||i==4||i==5?1.:-1.);
  vec3 r=uRight, u=uUp; float len=1.;
  if(e.w>0.){ // streak along the velocity for sparks and tracers
    vec3 view=normalize(a.xyz-uEyeV), along=b.xyz-view*dot(b.xyz,view);
    float s=length(along);
    if(s>1e-3){ r=along/s; u=normalize(cross(view,r)); len=1.+s*e.w; }
  }
  vec3 w=a.xyz+(r*q.x*len+u*q.y)*d.x;
  float fade=min(1.,a.w/b.w*1.6);
  vU=q; vC=vec4(c.rgb,c.a*fade); vI=vec3(e.y,e.z,a.w/b.w); vDepth=dot(w-uEyeV,uF);
  gl_Position=uVP*vec4(w,1);
}`;
const DRAW_FS = `in vec2 vU; in vec4 vC; in vec3 vI; in float vDepth; out vec4 o; uniform sampler2D uDepth; uniform vec2 uRes; ${COMMON}
void main(){
  float scene=2.*.5*1500./(1500.5-(texture(uDepth,gl_FragCoord.xy/uRes).r*2.-1.)*1499.5);
  float soft=clamp((scene-vDepth)*.8,0.,1.);
  float r=length(vU); if(r>1.) discard;
  float n=fbm(vU*2.2+vI.y*31.);
  float a=smoothstep(1.,.15,r+(n-.5)*1.1)*vC.a*smoothstep(1.,.75,r)*soft;
  vec3 col=vC.rgb*(.7+n*.6);
  if(vI.x>.5){ o=vec4(col*a*2.2,0); }           // glowing: purely additive
  else {
    float lit=.55+.45*clamp(dot(vec3(vU,.6),vec3(SUN.x,SUN.y,.5)),0.,1.)*1.8;
    o=vec4(col*lit*a,a);                        // smoke and spray: premultiplied
  }
}`;

export function createParticles(gl) {
  const update = program(gl, UPDATE_VS, UPDATE_FS, ['oa', 'ob', 'oc', 'od', 'oe']), render = program(gl, DRAW_VS, DRAW_FS);
  const empty = new Float32Array(MAX * STRIDE);
  const buffers = [0, 1].map(() => {
    const vbo = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vbo); gl.bufferData(gl.ARRAY_BUFFER, empty, gl.DYNAMIC_COPY);
    const vao = (divisor) => { const v = gl.createVertexArray(); gl.bindVertexArray(v); gl.bindBuffer(gl.ARRAY_BUFFER, vbo); attributes(gl, LAYOUT, 0, divisor); gl.bindVertexArray(null); return v; };
    return { vbo, sim: vao(0), quad: vao(1) };
  });
  const tf = gl.createTransformFeedback(), staging = new Float32Array(MAX * STRIDE);
  let cur = 0, head = 0, used = 0;

  function spawn(list) {
    const n = Math.min(list.length, MAX);
    for (let i = 0; i < n; i++) {
      const p = list[list.length - n + i];
      staging.set([p.pos[0], p.pos[1], p.pos[2], p.life, p.vel[0], p.vel[1], p.vel[2], p.life, p.color[0], p.color[1], p.color[2], p.alpha,
        p.size, p.grow, p.gravity, p.drag, p.turbulence, p.additive ? 1 : 0, p.seed, p.stretch], i * STRIDE);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, buffers[cur].vbo);
    const first = Math.min(n, MAX - head);
    if (first) gl.bufferSubData(gl.ARRAY_BUFFER, head * STRIDE * 4, staging, 0, first * STRIDE);
    if (n > first) gl.bufferSubData(gl.ARRAY_BUFFER, 0, staging, first * STRIDE, (n - first) * STRIDE);
    used = Math.min(MAX, Math.max(used, head + n)); head = (head + n) % MAX;
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
  }

  return {
    reset() {
      for (const b of buffers) { gl.bindBuffer(gl.ARRAY_BUFFER, b.vbo); gl.bufferSubData(gl.ARRAY_BUFFER, 0, empty); }
      gl.bindBuffer(gl.ARRAY_BUFFER, null); head = used = 0;
    },
    // advance the existing particles, then add the newly emitted ones
    step(dt, time, floor, wind, emitted) {
      if (dt > 0 && used) {
        gl.useProgram(update.p);
        gl.uniform1f(update.u('uDt'), dt); gl.uniform1f(update.u('uTime'), time % 1000); gl.uniform1f(update.u('uFloor'), floor); gl.uniform1f(update.u('uWind'), wind);
        gl.bindVertexArray(buffers[cur].sim);
        gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, tf); gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, buffers[1 - cur].vbo);
        gl.enable(gl.RASTERIZER_DISCARD); gl.beginTransformFeedback(gl.POINTS); gl.drawArrays(gl.POINTS, 0, used); gl.endTransformFeedback(); gl.disable(gl.RASTERIZER_DISCARD);
        gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, null); gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null);
        gl.bindVertexArray(null);
        cur = 1 - cur;
      }
      if (emitted.length) spawn(emitted);
    },
    draw(cam, depth, w, h) {
      if (!used) return;
      gl.useProgram(render.p);
      gl.uniformMatrix4fv(render.u('uVP'), false, cam.vp);
      gl.uniform3fv(render.u('uRight'), cam.right); gl.uniform3fv(render.u('uUp'), cam.up); gl.uniform3fv(render.u('uF'), cam.forward);
      gl.uniform3fv(render.u('uEyeV'), cam.eye); gl.uniform2f(render.u('uRes'), w, h);
      render.textures({ uDepth: depth });
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.bindVertexArray(buffers[cur].quad); gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, used); gl.bindVertexArray(null);
      gl.disable(gl.BLEND);
    },
  };
}
