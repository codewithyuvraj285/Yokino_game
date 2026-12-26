// Ocean wave spectrum (Phillips spectrum, evolved and inverse-FFT'd on the GPU)
// and the water / wet-runway shaders with screen-space reflections.
import { program, texture, target, bind, mesh } from '../gl.js';
import { COMMON, FULLSCREEN_VS, fullscreen } from './common.js';

export const PATCH = 96; // metres covered by one tile of the wave field

const EVOLVE_FS = `layout(location=0) out vec4 o0; layout(location=1) out vec4 o1;
uniform sampler2D uH0; uniform float uTime; uniform int uN;
vec2 cmul(vec2 a, vec2 b){ return vec2(a.x*b.x-a.y*b.y, a.x*b.y+a.y*b.x); }
vec2 muli(vec2 a){ return vec2(-a.y,a.x); }
void main(){
  ivec2 p=ivec2(gl_FragCoord.xy);
  vec2 k=vec2(p.x<uN/2?p.x:p.x-uN, p.y<uN/2?p.y:p.y-uN)*(6.2831853/${PATCH}.0);
  float len=max(length(k),1e-4), w=sqrt(9.81*len)*uTime;
  vec4 h0=texelFetch(uH0,p,0); vec2 e=vec2(cos(w),sin(w));
  vec2 h=cmul(h0.xy,e)+cmul(h0.zw,vec2(e.x,-e.y));
  vec2 ih=muli(h);
  vec2 dx=-ih*(k.x/len), dz=-ih*(k.y/len), sx=ih*k.x, sz=ih*k.y;
  o0=vec4(h+muli(dx), dz+muli(sx)); o1=vec4(sz,0,0);
}`;
// one Stockham radix-2 pass along uDir
const FFT_FS = `layout(location=0) out vec4 o0; layout(location=1) out vec4 o1;
uniform sampler2D uA, uB; uniform int uN, uStride; uniform ivec2 uDir;
vec2 cmul(vec2 a, vec2 b){ return vec2(a.x*b.x-a.y*b.y, a.x*b.y+a.y*b.x); }
void main(){
  ivec2 p=ivec2(gl_FragCoord.xy); ivec2 across=ivec2(1)-uDir;
  int j=p.x*uDir.x+p.y*uDir.y, line=p.x*across.x+p.y*across.y;
  int base=(j/(2*uStride))*uStride+(j%uStride);
  ivec2 i0=uDir*base+across*line, i1=uDir*(base+uN/2)+across*line;
  float ang=3.14159265*float(j%(2*uStride))/float(uStride);
  vec2 w=vec2(cos(ang),sin(ang));
  vec4 a=texelFetch(uA,i0,0), b=texelFetch(uA,i1,0), c=texelFetch(uB,i0,0), d=texelFetch(uB,i1,0);
  o0=a+vec4(cmul(w,b.xy),cmul(w,b.zw));
  o1=c+vec4(cmul(w,d.xy),cmul(w,d.zw));
}`;
const ASSEMBLE_FS = `layout(location=0) out vec4 oDisp; layout(location=1) out vec4 oSlope;
uniform sampler2D uA, uB; uniform int uN;
void main(){
  ivec2 p=ivec2(gl_FragCoord.xy);
  vec4 a=texelFetch(uA,p,0);
  const float CHOP=.9;
  ivec2 px=ivec2((p.x+1)%uN,p.y), pz=ivec2(p.x,(p.y+1)%uN);
  vec4 ax=texelFetch(uA,px,0), az=texelFetch(uA,pz,0);
  float cell=${PATCH}.0/float(uN);
  float jxx=1.+CHOP*(ax.y-a.y)/cell, jzz=1.+CHOP*(az.z-a.z)/cell, jxz=CHOP*(az.y-a.y)/cell;
  float foam=clamp((.55-(jxx*jzz-jxz*jxz))*2.2,0.,1.);
  oDisp=vec4(a.y*CHOP, a.x, a.z*CHOP, foam);
  oSlope=vec4(a.w, texelFetch(uB,p,0).x, 0, 1);
}`;

function spectrum(N) {
  let seed = 1234567;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const gauss = () => { const r = Math.sqrt(-2 * Math.log(rand() + 1e-9)), a = rand() * Math.PI * 2; return [r * Math.cos(a), r * Math.sin(a)]; };
  const wind = [.45, .89], V = 8.5, L = V * V / 9.81, h = new Float32Array(N * N * 2);
  const K = (i) => (i < N / 2 ? i : i - N) * 2 * Math.PI / PATCH;
  let power = 0;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const kx = K(i), kz = K(j), k = Math.hypot(kx, kz), g = gauss();
    if (!k || i === N / 2 || j === N / 2) continue;
    const along = (kx * wind[0] + kz * wind[1]) / k;
    let ph = Math.exp(-1 / (k * k * L * L)) / k ** 4 * along * along * Math.exp(-k * k * .09);
    if (along < 0) ph *= .08; // little energy travels against the wind
    const a = Math.sqrt(ph / 2);
    h[(j * N + i) * 2] = g[0] * a; h[(j * N + i) * 2 + 1] = g[1] * a;
    power += 2 * (h[(j * N + i) * 2] ** 2 + h[(j * N + i) * 2 + 1] ** 2);
  }
  const scale = .36 / Math.sqrt(power), out = new Float32Array(N * N * 4); // RMS wave height in metres
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const m = ((N - j) % N) * N + ((N - i) % N), c = (j * N + i) * 4;
    out.set([h[(j * N + i) * 2] * scale, h[(j * N + i) * 2 + 1] * scale, h[m * 2] * scale, -h[m * 2 + 1] * scale], c);
  }
  return out;
}

export function createOcean(gl, N = 128) {
  const h0 = texture(gl, N, N, gl.RGBA32F, { filter: gl.NEAREST, data: spectrum(N) });
  const pair = () => { const t = [texture(gl, N, N, gl.RGBA32F, { filter: gl.NEAREST }), texture(gl, N, N, gl.RGBA32F, { filter: gl.NEAREST })]; return { t, ...target(gl, N, N, t) }; };
  let a = pair(), b = pair();
  const maps = [texture(gl, N, N, gl.RGBA16F, { wrap: gl.REPEAT, mips: true }), texture(gl, N, N, gl.RGBA16F, { wrap: gl.REPEAT, mips: true })];
  const out = target(gl, N, N, maps);
  const evolve = program(gl, FULLSCREEN_VS, EVOLVE_FS), fft = program(gl, FULLSCREEN_VS, FFT_FS), assemble = program(gl, FULLSCREEN_VS, ASSEMBLE_FS);
  return {
    disp: maps[0], slope: maps[1],
    update(time) {
      gl.useProgram(evolve.p); bind(gl, a); evolve.textures({ uH0: h0 }); gl.uniform1f(evolve.u('uTime'), time); gl.uniform1i(evolve.u('uN'), N); fullscreen(gl);
      gl.useProgram(fft.p); gl.uniform1i(fft.u('uN'), N);
      for (const dir of [[1, 0], [0, 1]]) for (let s = 1; s < N; s *= 2) {
        bind(gl, b); fft.textures({ uA: a.t[0], uB: a.t[1] });
        gl.uniform1i(fft.u('uStride'), s); gl.uniform2i(fft.u('uDir'), ...dir); fullscreen(gl);
        [a, b] = [b, a];
      }
      gl.useProgram(assemble.p); bind(gl, out); assemble.textures({ uA: a.t[0], uB: a.t[1] }); gl.uniform1i(assemble.u('uN'), N); fullscreen(gl);
      for (const m of maps) { gl.bindTexture(gl.TEXTURE_2D, m); gl.generateMipmap(gl.TEXTURE_2D); }
    },
  };
}

// ---------- screen-space reflections, shared by water and runway ----------
const SSR = `
uniform sampler2D uColor, uDepth; uniform mat4 uVP; uniform vec3 uF; uniform vec2 uRes; uniform int uSteps;
float linearDepth(float z){ return 2.*.5*1500./(1500.5-(z*2.-1.)*1499.5); }
float sceneDepth(vec2 uv){ return linearDepth(textureLod(uDepth,uv,0.).r); }
vec3 project(vec3 p){ vec4 c=uVP*vec4(p,1); return vec3(c.xy/c.w*.5+.5, dot(p-uEye,uF)); }
// march the reflected ray against the depth buffer; rgb = hit colour, a = confidence
vec4 traceReflection(vec3 p, vec3 r, float jitter){
  float t=.4, stepLen=.7, last=0.;
  for(int i=0;i<uSteps;i++){
    t+=stepLen*(i==0?jitter+.5:1.); stepLen*=1.14;
    vec3 q=project(p+r*t);
    if(q.z<=.5||q.x<0.||q.x>1.||q.y<0.||q.y>1.) break;
    float d=sceneDepth(q.xy), behind=q.z-d;
    if(behind>0. && behind<stepLen*1.6+.6 && d<1200.){
      float lo=last, hi=t;
      for(int k=0;k<5;k++){ float m=(lo+hi)*.5; vec3 s=project(p+r*m); if(s.z>sceneDepth(s.xy)) hi=m; else lo=m; }
      vec3 s=project(p+r*hi);
      vec2 edge=smoothstep(vec2(0),vec2(.07,.1),s.xy)*(1.-smoothstep(vec2(.93,.9),vec2(1),s.xy));
      return vec4(textureLod(uColor,s.xy,0.).rgb, edge.x*edge.y);
    }
    last=t;
  }
  return vec4(0);
}
vec3 reflection(vec3 p, vec3 r, float rough){
  r.y=max(r.y,.015); r=normalize(r);
  vec3 sky=skyColor(r);
  float cl=smoothstep(.45,.75,fbm(r.xz/(r.y+.15)*1.6));
  sky=mix(sky,vec3(.75,.5,.42),cl*.35*smoothstep(0.,.2,r.y));
  vec4 hit=traceReflection(p,r,hash(gl_FragCoord.xy));
  return mix(sky,hit.rgb,hit.a*(1.-rough));
}
`;

export const WATER_VS = `layout(location=0) in vec2 aP; uniform mat4 uVP; uniform float uLevel, uTravel;
uniform sampler2D uDisp; out vec3 vW; out vec2 vQ; out float vAmp;
${COMMON.match(/vec4 zones[\s\S]*?\n}/)[0]}
void main(){
  vec3 p=vec3(aP.x,uLevel,aP.y);
  vec2 q=vec2(p.x, p.z-uTravel);            // position fixed to the world
  vec4 z=zones(uTravel-p.z);
  vAmp=z.y+z.x*.12+z.z*.1+z.w*.1;
  float near=1.-smoothstep(150.,420.,-p.z);
  vec3 d=textureLod(uDisp,q/${PATCH}.0,1.).xyz;
  p+=d*vAmp*near;
  vW=p; vQ=q; gl_Position=uVP*vec4(p,1);
}`;

export const WATER_FS = `in vec3 vW; in vec2 vQ; in float vAmp; out vec4 o; uniform float uTime, uTravel;
uniform sampler2D uSlope, uFoam; ${COMMON} ${SSR}
void main(){
  vec2 uv=gl_FragCoord.xy/uRes;
  vec3 V=uEye-vW; float dist=length(V); vec3 v=V/dist;
  // two scales of the same spectrum hide the tiling
  mat2 rot=mat2(.8,.6,-.6,.8);
  vec2 s=texture(uSlope,vQ/${PATCH}.0).xy*max(vAmp,.12) + texture(uSlope,rot*vQ/23.+uTime*.011).xy*rot*.22*(.22+vAmp*.78);
  vec3 n=normalize(vec3(-s.x,1.,-s.y));
  float nv=max(dot(n,v),.02);
  float F=.02+.98*pow(1.-nv,5.);
  vec3 refl=reflection(vW,reflect(-v,n),0.);
  // refraction with depth-dependent absorption
  float surface=dot(vW-uEye,uF);
  vec2 ruv=uv+n.xz*.025*clamp(20./dist,0.,1.);
  float below=sceneDepth(ruv);
  if(below<surface){ ruv=uv; below=sceneDepth(uv); }
  float thick=max(below-surface,0.)*max(v.y*2.,.25);
  vec3 trans=exp(-thick*vec3(.75,.24,.17));
  vec3 deep=vec3(.006,.045,.062)+vec3(.02,.10,.09)*max(dot(n,SUN),0.)*.6;
  vec3 body=textureLod(uColor,ruv,0.).rgb*trans+deep*(1.-trans);
  body+=vec3(.03,.22,.17)*pow(max(dot(-v,SUN),0.),3.)*max(vW.y+15.1,0.)*vAmp*.8;
  vec3 c=mix(body,refl,F);
  // sun glitter
  vec3 h=normalize(v+SUN); float a=.05+smoothstep(20.,500.,dist)*.12, a2=a*a, dd=pow(max(dot(n,h),0.),2.)*(a2-1.)+1.;
  c+=SUNCOL*min(a2/(3.14159*dd*dd),30.)*(.02+.98*pow(1.-max(dot(v,h),0.),5.))*.22*cloudShadow(vW.xz);
  // whitecaps and shoreline foam
  float cap=texture(uFoam,vQ/${PATCH}.0).a*smoothstep(.45,1.,vAmp);
  float shore=(1.-smoothstep(0.,1.2,below-surface))*(.1+.9*vAmp);
  float foam=clamp(cap+shore*smoothstep(.35,.75,fbm(vQ*1.7+uTime*.35)),0.,1.)*smoothstep(.25,.65,fbm(vQ*.9-uTime*.1)+cap*.3);
  c=mix(c,vec3(.75,.72,.70),foam*.85);
  float soft=smoothstep(0.,.25,below-surface);
  c=mix(textureLod(uColor,uv,0.).rgb,fog(c,vW),soft);
  o=vec4(c,1);
}`;

export const RUN_VS = `layout(location=0) in vec2 aP; uniform mat4 uVP; uniform float uZ, uLevel, uHalf; out vec3 vW; out vec2 vU;
void main(){ vU=aP; vW=vec3(aP.x*11.,uLevel,uZ+aP.y*uHalf); gl_Position=uVP*vec4(vW,1); }`;
export const RUN_FS = `in vec3 vW; in vec2 vU; out vec4 o; uniform float uTime, uHalf; ${COMMON} ${SSR}
void main(){
  float x=vU.x*11., z=vU.y*uHalf;
  float grain=fbm(vec2(x,z)*.8);
  vec3 c=vec3(.028,.03,.034)*(.6+.8*grain);
  c*=1.-.45*smoothstep(.55,.8,fbm(vec2(x*.9,z*.08))); // tyre rubber
  float line=step(9.6,abs(x))*step(abs(x),10.2)+step(abs(x),.25)*step(fract(z/12.),.55)
    +step(uHalf-20.,abs(z))*step(abs(z),uHalf-6.)*step(fract(x/2.2),.5)*step(abs(x),8.8);
  line=clamp(line,0.,1.);
  c=mix(c,vec3(.55,.55,.5),line);
  float puddle=smoothstep(.52,.64,fbm(vec2(x*.19,z*.09)+4.));
  vec3 v=normalize(uEye-vW);
  vec3 n=normalize(vec3((noise(vec2(x,z)*3.)-.5)*.12*(1.-puddle),1.,(noise(vec2(z,x)*3.)-.5)*.12*(1.-puddle)));
  vec3 col=pbr(n,v,c*(1.-.5*puddle),0.,mix(.75,.1,puddle),cloudShadow(vW.xz),1.);
  float F=.03+.97*pow(1.-max(dot(n,v),0.),5.);
  col=mix(col,reflection(vW,reflect(-v,n),0.),puddle*clamp(F*2.2+.12,0.,1.));
  // edge lights
  float lamp=smoothstep(.45,.15,length(vec2(abs(x)-10.7,mod(z,10.)-5.)));
  col+=vec3(1.,.6,.15)*lamp*6.;
  o=vec4(fog(col,vW),1);
}`;

// water sheet in view space, finer close to the camera
export function waterMesh(gl) {
  const NX = 180, NZ = 220, data = new Float32Array((NX + 1) * (NZ + 1) * 2), idx = new Uint32Array(NX * NZ * 6);
  let k = 0;
  for (let j = 0; j <= NZ; j++) for (let i = 0; i <= NX; i++) {
    const u = i / NX * 2 - 1, v = j / NZ;
    data[k++] = 280 * (.35 * u + .65 * u * u * u); data[k++] = 45 - (260 * v + 640 * v * v * v);
  }
  k = 0;
  for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) { const a = j * (NX + 1) + i, b = a + NX + 1; idx.set([a, a + 1, b, a + 1, b + 1, b], k); k += 6; }
  return mesh(gl, data, [2], idx);
}
