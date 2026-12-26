// Shared GLSL: noise, golden-hour sky, fog, biomes and physically based lighting (linear HDR).
import { norm } from '../gl.js';

export const SUN = norm([-.46, .29, -.84]);
export const SUN_GLSL = `vec3(${SUN.map((v) => v.toFixed(5))})`;

export const NOISE = `
float hash(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
float noise(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y); }
float fbm(vec2 p){ float s=0.,a=.5; for(int i=0;i<5;i++){ s+=a*noise(p); p=mat2(1.6,1.2,-1.2,1.6)*p; a*=.5; } return s; }
`;

export const COMMON = `
const vec3 SUN=${SUN_GLSL};
const vec3 SUNCOL=vec3(3.9,2.45,1.4);
uniform vec3 uEye;
${NOISE}
// sky without the sun disc (used for reflections, ambient and fog)
vec3 skyBase(vec3 d){
  float up=max(d.y,0.), s=max(dot(d,SUN),0.);
  vec3 c=mix(vec3(.66,.36,.22),vec3(.22,.34,.6),smoothstep(0.,.2,up));
  c=mix(c,vec3(.035,.09,.29),smoothstep(.1,.75,up));
  c=mix(c,vec3(.34,.32,.40),(1.-smoothstep(0.,.25,up))*(1.-s)*.55);
  return c+vec3(1.,.4,.1)*pow(s,7.)*.25+vec3(1.,.62,.28)*pow(s,80.)*.55;
}
vec3 skyColor(vec3 d){
  return skyBase(d)+vec3(1.,.8,.52)*smoothstep(.99955,.99978,dot(d,SUN))*34.;
}
vec3 fog(vec3 c, vec3 world){
  vec3 v=world-uEye; float d=length(v);
  float f=1.-exp(-pow(d*.0019,1.7));
  f=max(f, (1.-exp(-d*.0017))*.3*exp(-max(world.y+12.,0.)*.11)); // valley haze
  return mix(c,skyBase(normalize(vec3(v.x,max(v.y,0.)*.3+d*.012,v.z))),clamp(f,0.,1.));
}
// biome weights along the route: x forest, y sea, z city, w desert (mirrors world.js)
vec4 zones(float d){
  float m=mod(d,6000.);
  #define WIN(a,b) smoothstep(a-110.,a+110.,m)*(1.-smoothstep(b-110.,b+110.,m))
  float f=WIN(450.,1600.), s=WIN(1600.,2900.), c=WIN(2900.,4400.);
  return vec4(f,s,c,max(0.,1.-f-s-c));
}
// soft cloud shadows drifting over the ground
float cloudShadow(vec2 worldXZ){ return 1.-.5*smoothstep(.45,.72,fbm(worldXZ*.006)); }

// ---------- PBR: GGX / Smith / Schlick + analytic environment ----------
vec3 environment(vec3 r, float rough){
  vec3 ground=vec3(.13,.095,.065);
  vec3 sky=skyBase(vec3(r.x,max(r.y,.02),r.z));
  vec3 sharp=mix(ground,sky,smoothstep(-.08-rough*.4,.05+rough*.4,r.y));
  vec3 soft=mix(ground,vec3(.34,.38,.52),r.y*.5+.5);
  return mix(sharp,soft,rough*rough);
}
vec3 pbr(vec3 n, vec3 v, vec3 albedo, float metal, float rough, float sunVis, float ao){
  float nv=max(dot(n,v),1e-3), nl=max(dot(n,SUN),0.);
  vec3 h=normalize(v+SUN); float nh=max(dot(n,h),0.), vh=max(dot(v,h),0.);
  float a=max(rough*rough,.012), a2=a*a, dd=nh*nh*(a2-1.)+1.;
  float D=a2/(3.14159*dd*dd), k=a*.5;
  float G=nl/(nl*(1.-k)+k)*nv/(nv*(1.-k)+k);
  vec3 F0=mix(vec3(.04),albedo,metal), F=F0+(1.-F0)*pow(1.-vh,5.);
  vec3 spec=min(vec3(D*G/max(4.*nl*nv,1e-3))*F,vec3(12.));
  vec3 diff=(1.-F)*(1.-metal)*albedo/3.14159;
  vec3 direct=(diff+spec)*SUNCOL*nl*sunVis;
  vec3 irr=mix(vec3(.24,.17,.12),vec3(.42,.52,.78),n.y*.5+.5)+vec3(.20,.11,.05)*max(dot(n,SUN)*.5+.5,0.);
  vec3 Fa=F0+(max(vec3(1.-rough),F0)-F0)*pow(1.-nv,5.);
  vec3 amb=albedo*(1.-metal)*irr*(1.-Fa*.6)+environment(reflect(-v,n),rough)*Fa*(1.-rough*.45);
  return direct+amb*ao;
}
`;

export const FULLSCREEN_VS = `out vec2 vUv; void main(){ vec2 p=vec2((gl_VertexID<<1)&2, gl_VertexID&2); vUv=p; gl_Position=vec4(p*2.-1.,0,1); }`;
export function fullscreen(gl) { gl.drawArrays(gl.TRIANGLES, 0, 3); }
