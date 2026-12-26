// HDR post chain: volume composite, god rays, bloom, anamorphic streaks and lens, filmic tonemap.
import { program, texture, target, bind } from '../gl.js';
import { FULLSCREEN_VS, fullscreen, SUN as SUNV, SUN_GLSL, NOISE } from './common.js';

const COPY = `in vec2 vUv; out vec4 o; uniform sampler2D uTex; void main(){ o=texture(uTex,vUv); }`;
// pixels that shine: only open sky and bright surfaces feed the rays
const OCCLUSION = `in vec2 vUv; out vec4 o; uniform sampler2D uColor, uDepth, uClouds; uniform vec3 uR,uU,uF; uniform vec2 uK;
void main(){
  vec2 v=vUv*2.-1.;
  vec3 d=normalize(uF+uR*v.x*uK.x+uU*v.y*uK.y);
  float s=max(dot(d,${SUN_GLSL}),0.);
  float sky=step(.99999,texture(uDepth,vUv).r);
  float glow=pow(s,1400.)*5.+pow(s,120.)*.28+pow(s,14.)*.02;
  o=vec4(vec3(1.,.66,.34)*glow*sky*texture(uClouds,vUv).a,1);
}`;
const RADIAL = `in vec2 vUv; out vec4 o; uniform sampler2D uTex; uniform vec2 uSun; uniform float uSpan; ${NOISE}
void main(){
  const int N=24;
  vec2 delta=(uSun-vUv)*uSpan/float(N);
  vec2 p=vUv+delta*hash(vUv*913.);
  vec3 c=vec3(0); float w=1., sum=0.;
  for(int i=0;i<N;i++){ c+=texture(uTex,p).rgb*w; sum+=w; w*=.955; p+=delta; }
  o=vec4(c/sum,1);
}`;
const BRIGHT = `in vec2 vUv; out vec4 o; uniform sampler2D uTex; uniform vec2 uPx;
vec3 tap(vec2 d){ vec3 c=texture(uTex,vUv+d*uPx).rgb; if(any(isnan(c))||any(isinf(c))) return vec3(0); return min(c,vec3(40.)); }
void main(){
  vec3 c=(tap(vec2(-.5,-.5))+tap(vec2(.5,-.5))+tap(vec2(-.5,.5))+tap(vec2(.5,.5)))*.25;
  float l=max(c.r,max(c.g,c.b));
  o=vec4(c*max(l-1.3,0.)/max(l,1e-4),1);
}`;
const DOWN = `in vec2 vUv; out vec4 o; uniform sampler2D uTex; uniform vec2 uPx;
void main(){
  vec3 c=texture(uTex,vUv).rgb*4.;
  c+=texture(uTex,vUv+uPx*vec2(-1,-1)).rgb+texture(uTex,vUv+uPx*vec2(1,-1)).rgb+texture(uTex,vUv+uPx*vec2(-1,1)).rgb+texture(uTex,vUv+uPx*vec2(1,1)).rgb;
  o=vec4(c/8.,1);
}`;
// horizontal-only blur with growing spacing: the oval lens' long streak
const STREAK = `in vec2 vUv; out vec4 o; uniform sampler2D uTex; uniform float uStep, uCut;
void main(){
  vec3 c=vec3(0); float sum=0.;
  for(int i=-6;i<=6;i++){
    float w=exp(-float(i*i)/18.);
    vec3 s=texture(uTex,vUv+vec2(float(i)*uStep,0)).rgb;
    c+=vec3(max(dot(s,vec3(.3,.59,.11))-uCut,0.))*w; sum+=w; // luminance only: the lens sets the colour
  }
  o=vec4(c/sum,1);
}`;
const FINAL = `in vec2 vUv; out vec4 o; uniform sampler2D uColor, uBloom, uRays, uStreak; uniform vec2 uSun; uniform float uSunOn, uTime, uAspect, uDamage; ${NOISE}
vec3 aces(vec3 c){ return clamp(c*(2.51*c+.03)/(c*(2.43*c+.59)+.14),0.,1.); }
void main(){
  vec2 d=vUv-.5; float r2=dot(d,d);
  // lateral chromatic aberration towards the corners
  vec2 ca=d*r2*(.0065+uDamage*.03);
  vec3 c=vec3(texture(uColor,vUv-ca).r, texture(uColor,vUv).g, texture(uColor,vUv+ca).b);
  c+=texture(uBloom,vUv).rgb*.035;
  c+=texture(uStreak,vUv).rgb*vec3(.18,.42,1.15)*.15;
  c+=texture(uRays,vUv).rgb*.22*uSunOn;
  // ghosts: stretched ovals mirrored through the centre, with a soft anamorphic flare line
  if(uSunOn>0.){
    float vis=uSunOn*clamp(texture(uRays,clamp(uSun,0.,1.)).r*1.4,0.,1.);
    vec2 asp=vec2(uAspect,1.);
    for(int i=0;i<4;i++){
      float k=float(i);
      vec2 g=mix(uSun,vec2(.5),.55+k*.42);
      vec2 q=(vUv-g)*asp*vec2(1.9,1.); float rad=.035+.022*mod(k*1.7,2.3);
      float ring=smoothstep(rad,rad*.6,length(q))*(.35+.65*smoothstep(rad*.3,rad*.85,length(q)));
      c+=mix(vec3(.3,.55,1.),vec3(1.,.55,.25),fract(k*.37))*ring*.035*vis;
    }
    vec2 q=(vUv-uSun)*asp;
    c+=vec3(.25,.5,1.)*exp(-abs(q.y)*260.)*exp(-abs(q.x)*1.7)*.08*vis;
  }
  c*=1.-.55*smoothstep(.16,.62,r2);
  c=aces(c*.78);
  c=pow(c,vec3(1./2.2));
  c=mix(vec3(dot(c,vec3(.3,.59,.11))),c,1.07);
  c+=(hash(vUv*vec2(1733.,977.)+fract(uTime))-.5)/120.;
  o=vec4(c,1);
}`;

export function createPost(gl) {
  const P = (fs) => program(gl, FULLSCREEN_VS, fs);
  const copy = P(COPY), occlusion = P(OCCLUSION), radial = P(RADIAL), bright = P(BRIGHT), down = P(DOWN), streak = P(STREAK), final = P(FINAL);
  let res = null;
  const make = (w, h) => { const t = texture(gl, Math.max(1, w), Math.max(1, h)); return { ...target(gl, Math.max(1, w), Math.max(1, h), [t]) }; };
  function resize(w, h) {
    for (const t of res?.all || []) { gl.deleteFramebuffer(t.fb); gl.deleteTexture(t.tex); }
    const occ = make(w >> 2, h >> 2), rays = [make(w >> 2, h >> 2), make(w >> 2, h >> 2)];
    const bloom = [1, 2, 3, 4, 5].map((i) => make(w >> i, h >> i));
    const streaks = [make(w >> 2, h >> 3), make(w >> 2, h >> 3), make(w >> 2, h >> 3)];
    res = { occ, rays, bloom, streaks, all: [occ, ...rays, ...bloom, ...streaks] };
  }
  const pass = (prog, out, textures, set) => { gl.useProgram(prog.p); bind(gl, out); prog.textures(textures); set?.(prog.u); fullscreen(gl); };

  return {
    resize,
    composite(volume, out) { // over the HDR scene: scene * transmittance + light
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.SRC_ALPHA);
      pass(copy, out, { uTex: volume });
      gl.disable(gl.BLEND);
    },
    run(cam, color, depth, volume, time, damage, canvasW, canvasH) {
      // where is the sun on screen?
      const s = [SUNV[0], SUNV[1], SUNV[2]], f = s[0] * cam.forward[0] + s[1] * cam.forward[1] + s[2] * cam.forward[2];
      const sx = s[0] * cam.right[0] + s[1] * cam.right[1] + s[2] * cam.right[2], sy = s[0] * cam.up[0] + s[1] * cam.up[1] + s[2] * cam.up[2];
      const uv = f > 0 ? [sx / f / (cam.tan * cam.aspect) * .5 + .5, sy / f / cam.tan * .5 + .5] : [0, 0];
      const off = Math.max(Math.abs(uv[0] - .5), Math.abs(uv[1] - .5));
      const sunOn = f > 0 ? Math.max(0, Math.min(1, (1.05 - off) / .45)) : 0;

      pass(occlusion, res.occ, { uColor: color, uDepth: depth, uClouds: volume }, (u) => {
        gl.uniform3fv(u('uR'), cam.right); gl.uniform3fv(u('uU'), cam.up); gl.uniform3fv(u('uF'), cam.forward); gl.uniform2f(u('uK'), cam.tan * cam.aspect, cam.tan);
      });
      pass(radial, res.rays[0], { uTex: res.occ.tex }, (u) => { gl.uniform2f(u('uSun'), ...uv); gl.uniform1f(u('uSpan'), .92); });
      pass(radial, res.rays[1], { uTex: res.rays[0].tex }, (u) => { gl.uniform2f(u('uSun'), ...uv); gl.uniform1f(u('uSpan'), .16); });

      pass(bright, res.bloom[0], { uTex: color }, (u) => gl.uniform2f(u('uPx'), 1 / canvasW, 1 / canvasH));
      for (let i = 1; i < 5; i++) pass(down, res.bloom[i], { uTex: res.bloom[i - 1].tex }, (u) => gl.uniform2f(u('uPx'), 1 / res.bloom[i - 1].w, 1 / res.bloom[i - 1].h));
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
      for (let i = 3; i >= 0; i--) pass(copy, res.bloom[i], { uTex: res.bloom[i + 1].tex });
      gl.disable(gl.BLEND);

      const st = res.streaks, px = 1 / st[0].w;
      pass(streak, st[0], { uTex: res.bloom[0].tex }, (u) => { gl.uniform1f(u('uStep'), px); gl.uniform1f(u('uCut'), 2.6); });
      pass(streak, st[1], { uTex: st[0].tex }, (u) => { gl.uniform1f(u('uStep'), px * 5); gl.uniform1f(u('uCut'), 0); });
      pass(streak, st[2], { uTex: st[1].tex }, (u) => { gl.uniform1f(u('uStep'), px * 17); gl.uniform1f(u('uCut'), 0); });

      gl.useProgram(final.p); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, canvasW, canvasH);
      final.textures({ uColor: color, uBloom: res.bloom[0].tex, uRays: res.rays[1].tex, uStreak: st[2].tex });
      gl.uniform2f(final.u('uSun'), ...uv); gl.uniform1f(final.u('uSunOn'), sunOn); gl.uniform1f(final.u('uTime'), time % 10);
      gl.uniform1f(final.u('uAspect'), cam.aspect); gl.uniform1f(final.u('uDamage'), damage);
      fullscreen(gl);
    },
  };
}
