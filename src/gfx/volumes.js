// Ray-marched volumes, rendered at half resolution into one premultiplied buffer:
// cumulus clouds, then the vapour (wingtip vortices and shock collar) around each jet.
import { program, mesh, draw } from '../gl.js';
import { COMMON, FULLSCREEN_VS, fullscreen } from './common.js';

const BASE = 46, TOP = 96;

// tileable 3D noise: r = billowy value fbm, g = cellular (worley) detail
function noiseVolume(gl, N = 64) {
  const data = new Uint8Array(N * N * N * 2);
  const h = (x, y, z, s) => { let v = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 1440662683) + s; v = Math.imul(v ^ (v >>> 13), 1274126177); return ((v ^ (v >>> 16)) >>> 0) / 4294967296; };
  const value = (x, y, z, P, s) => {
    const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z), f = [x - xi, y - yi, z - zi].map((t) => t * t * (3 - 2 * t));
    const at = (i, j, k) => h((xi + i) % P, (yi + j) % P, (zi + k) % P, s);
    const l = (a, b, t) => a + (b - a) * t;
    return l(l(l(at(0, 0, 0), at(1, 0, 0), f[0]), l(at(0, 1, 0), at(1, 1, 0), f[0]), f[1]), l(l(at(0, 0, 1), at(1, 0, 1), f[0]), l(at(0, 1, 1), at(1, 1, 1), f[0]), f[1]), f[2]);
  };
  const C = 8, points = new Float32Array(C * C * C * 3);
  for (let i = 0; i < points.length; i++) points[i] = h(i, 7, 3, 99);
  const worley = (x, y, z) => {
    const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
    let best = 9;
    for (let dz = -1; dz <= 1; dz++) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const a = xi + dx, b = yi + dy, c = zi + dz, p = (((c + C) % C) * C * C + ((b + C) % C) * C + ((a + C) % C)) * 3;
      const ex = a + points[p] - x, ey = b + points[p + 1] - y, ez = c + points[p + 2] - z, d = ex * ex + ey * ey + ez * ez;
      if (d < best) best = d;
    }
    return Math.sqrt(best);
  };
  let k = 0;
  for (let z = 0; z < N; z++) for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const u = x / N, v = y / N, w = z / N;
    const f = value(u * 4, v * 4, w * 4, 4, 1) * .55 + value(u * 8, v * 8, w * 8, 8, 2) * .28 + value(u * 16, v * 16, w * 16, 16, 3) * .17;
    data[k++] = f * 255; data[k++] = Math.max(0, 1 - worley(u * C, v * C, w * C)) * 255;
  }
  const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_3D, t);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage3D(gl.TEXTURE_3D, 0, gl.RG8, N, N, N, 0, gl.RG, gl.UNSIGNED_BYTE, data);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
  for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, p, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  return t;
}

const DEPTH = `float linearDepth(float z){ return 2.*.5*1500./(1500.5-(z*2.-1.)*1499.5); }`;

const CLOUD_FS = `in vec2 vUv; out vec4 o; uniform sampler2D uDepth; uniform sampler3D uNoise;
uniform vec3 uR,uU,uF; uniform vec2 uK; uniform float uTime, uTravel; uniform int uSteps; ${COMMON} ${DEPTH}
float density(vec3 p, bool detail){
  float h=(p.y-${BASE}.)/${TOP - BASE}.;
  if(h<0.||h>1.) return 0.;
  vec3 q=vec3(p.x+uTime*1.6, p.y, p.z-uTravel);
  float cover=textureLod(uNoise,vec3(q.xz*.0016,.37),0.).r;
  float shape=textureLod(uNoise,q*vec3(.0062,.011,.0062),0.).r;
  float d=shape*.75+cover*.75-.86-(1.-smoothstep(0.,.18,h))*.18-smoothstep(.35,1.,h)*.22;
  if(d<=0.) return 0.;
  if(detail){
    float w=textureLod(uNoise,q*.028+vec3(0,uTime*.012,0),0.).g;
    d-=(1.-w)*.11;
  }
  return clamp(d*3.6,0.,1.);
}
void main(){
  vec2 v=vUv*2.-1.;
  vec3 dir=normalize(uF+uR*v.x*uK.x+uU*v.y*uK.y);
  float z=texture(uDepth,vUv).r, limit=z>=.99999?1100.:linearDepth(z)/max(dot(dir,uF),.1);
  float t0=(${BASE}.-uEye.y)/dir.y, t1=(${TOP}.-uEye.y)/dir.y;
  if(dir.y<=0.005){ o=vec4(0,0,0,1); return; }
  float near=max(t0,0.), far=min(min(t1,limit),1100.);
  if(far<=near){ o=vec4(0,0,0,1); return; }
  float ds=(far-near)/float(uSteps);
  float jitter=fract(52.98*fract(dot(gl_FragCoord.xy,vec2(.06711,.00584))));
  float mu=dot(dir,SUN);
  // two-lobe Henyey-Greenstein: silver lining towards the sun
  #define HG(g) ((1.-g*g)/pow(1.+g*g-2.*g*mu,1.5))
  float phase=mix(HG(.65),HG(-.2),.35)*.55+.35;
  vec3 col=vec3(0); float T=1., hitT=0.;
  for(int i=0;i<uSteps;i++){
    float t=near+(float(i)+jitter)*ds;
    vec3 p=uEye+dir*t;
    float d=density(p,true);
    if(d>.001){
      float shadow=0.;
      for(int k=1;k<=4;k++) shadow+=density(p+SUN*float(k*k)*1.3,false)*float(k)*2.4;
      float h=(p.y-${BASE}.)/${TOP - BASE}.;
      float beer=max(exp(-shadow*.16),exp(-shadow*.04)*.45);
      vec3 light=SUNCOL*beer*phase*.55+mix(vec3(.20,.17,.24),vec3(.34,.46,.72),h)*.9;
      float a=1.-exp(-d*ds*.11);
      col+=T*a*light; hitT+=T*a*t; T*=1.-a;
      if(T<.03) break;
    }
  }
  float cover=1.-T;
  if(cover>0.){ // aerial perspective
    float t=hitT/cover, f=clamp(1.-exp(-pow(t*.0021,1.7)),0.,1.);
    col=mix(col,skyBase(dir)*cover,f);
  }
  o=vec4(col,T);
}`;

// ---------- vapour, marched in the jet's own coordinates ----------
const BOX_MIN = [-5.2, -1.9, -3.2], BOX_MAX = [5.2, 2.4, 15];
const VAPOR_VS = `layout(location=0) in vec3 aP; uniform mat4 uVP, uM; out vec3 vL;
void main(){ vL=aP; gl_Position=uVP*uM*vec4(aP,1); }`;
const VAPOR_FS = `in vec3 vL; out vec4 o; uniform mat4 uM; uniform sampler2D uDepth; uniform sampler3D uNoise;
uniform vec3 uF, uTip; uniform vec2 uRes; uniform float uTime, uLoad, uBoost; uniform int uSteps; ${COMMON} ${DEPTH}
float vortex(vec3 p, float side){
  float t=p.z-uTip.z;
  if(t<0.) return 0.;
  float a=t*2.6-uTime*17.;
  vec2 c=vec2(side*(uTip.x-t*.028), uTip.y+t*.018)+vec2(cos(a*side),sin(a))*min(t*.02,.14);
  float r=.075+t*.021, d=length(p.xy-c)/r;
  return exp(-d*d)*smoothstep(0.,.5,t)*exp(-t*.19)/(1.+t*.1);
}
float density(vec3 p){
  float n=textureLod(uNoise,vec3(p.x*.21,p.y*.21,p.z*.075-uTime*2.3),0.).r;
  float n2=textureLod(uNoise,p*.6+vec3(0,0,-uTime*7.),0.).g;
  float d=(vortex(p,-1.)+vortex(p,1.))*(.25+uLoad*1.5)*smoothstep(.25,.75,n)*(.5+n2);
  // shock collar: a thin, broken cone behind the cockpit during hard pulls
  float z=p.z+.3;
  if(uBoost>0.&&z>0.&&z<2.6){
    float r=length(p.xy*vec2(1.,1.7)), cone=1.25+z*.75;
    float shell=exp(-pow((r-cone)/.2,2.));
    d+=shell*smoothstep(0.,.35,z)*exp(-z*1.4)*uBoost*smoothstep(.38,.72,n2*.55+n*.6)*1.6;
  }
  return d;
}
void main(){
  mat3 R=mat3(uM); vec3 origin=transpose(R)*(uEye-uM[3].xyz);
  vec3 dir=normalize(vL-origin);
  vec3 inv=1./dir, a=(vec3(${BOX_MIN})-origin)*inv, b=(vec3(${BOX_MAX})-origin)*inv;
  vec3 lo=min(a,b), hi=max(a,b);
  float near=max(max(max(lo.x,lo.y),lo.z),0.), far=min(min(hi.x,hi.y),hi.z);
  vec3 wdir=R*dir;
  float z=texture(uDepth,gl_FragCoord.xy/uRes).r;
  if(z<.99999) far=min(far,linearDepth(z)/max(dot(wdir,uF),.1));
  if(far<=near) discard;
  float ds=(far-near)/float(uSteps);
  float t=near+ds*fract(52.98*fract(dot(gl_FragCoord.xy,vec2(.06711,.00584))));
  float T=1.; vec3 col=vec3(0);
  float mu=max(dot(wdir,SUN),0.);
  vec3 light=vec3(.52,.58,.76)+SUNCOL*(.14+.5*pow(mu,5.));
  for(int i=0;i<uSteps;i++,t+=ds){
    float d=density(origin+dir*t);
    if(d>.004){ float al=1.-exp(-d*ds*1.5); col+=T*al*light; T*=1.-al; if(T<.05) break; }
  }
  o=vec4(col,T);
}`;

function boxMesh(gl) {
  const [x0, y0, z0] = BOX_MIN, [x1, y1, z1] = BOX_MAX;
  const c = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
  const faces = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 4, 7, 3], [1, 2, 6, 5], [3, 7, 6, 2], [0, 1, 5, 4]];
  return mesh(gl, new Float32Array(faces.flatMap(([a, b, d, e]) => [a, b, d, a, d, e].flatMap((i) => c[i]))), [3]);
}

export function createVolumes(gl) {
  const clouds = program(gl, FULLSCREEN_VS, CLOUD_FS), vapor = program(gl, VAPOR_VS, VAPOR_FS);
  const noise = noiseVolume(gl), box = boxMesh(gl);
  return {
    clouds(cam, depth, scene, steps) {
      gl.useProgram(clouds.p); clouds.textures({ uDepth: depth, uNoise: [noise, gl.TEXTURE_3D] });
      gl.uniform3fv(clouds.u('uEye'), cam.eye); gl.uniform3fv(clouds.u('uR'), cam.right); gl.uniform3fv(clouds.u('uU'), cam.up); gl.uniform3fv(clouds.u('uF'), cam.forward);
      gl.uniform2f(clouds.u('uK'), cam.tan * cam.aspect, cam.tan); gl.uniform1f(clouds.u('uTime'), scene.time); gl.uniform1f(clouds.u('uTravel'), scene.travelled % 40000);
      gl.uniform1i(clouds.u('uSteps'), steps); fullscreen(gl);
    },
    // jets: [{matrix, tip, load, boost}]
    vapor(cam, depth, jets, time, w, h, steps) {
      if (!jets.length) return;
      gl.useProgram(vapor.p); vapor.textures({ uDepth: depth, uNoise: [noise, gl.TEXTURE_3D] });
      gl.uniformMatrix4fv(vapor.u('uVP'), false, cam.vp); gl.uniform3fv(vapor.u('uEye'), cam.eye); gl.uniform3fv(vapor.u('uF'), cam.forward);
      gl.uniform2f(vapor.u('uRes'), w, h); gl.uniform1f(vapor.u('uTime'), time % 100); gl.uniform1i(vapor.u('uSteps'), steps);
      // composite in front of the clouds: colour adds, transmittance multiplies
      gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.ONE, gl.SRC_ALPHA, gl.ZERO, gl.SRC_ALPHA);
      gl.enable(gl.CULL_FACE); gl.cullFace(gl.FRONT);
      for (const j of jets) {
        gl.uniformMatrix4fv(vapor.u('uM'), false, j.matrix); gl.uniform3fv(vapor.u('uTip'), j.tip);
        gl.uniform1f(vapor.u('uLoad'), j.load); gl.uniform1f(vapor.u('uBoost'), j.boost); draw(gl, box);
      }
      gl.disable(gl.CULL_FACE); gl.disable(gl.BLEND);
    },
  };
}
