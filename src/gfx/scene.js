// Opaque geometry: sky, terrain, jets and instanced props, all physically shaded.
import { COMMON, FULLSCREEN_VS } from './common.js';

export const SKY_FS = `in vec2 vUv; out vec4 o; uniform vec3 uR,uU,uF; uniform vec2 uK; uniform float uTime; ${COMMON}
void main(){
  vec2 v=vUv*2.-1.;
  vec3 d=normalize(uF+uR*v.x*uK.x+uU*v.y*uK.y);
  vec3 c=skyColor(d);
  if(d.y>.02){ // high cirrus, far above the volumetric layer
    vec2 p=d.xz/(d.y+.12)*vec2(1.3,.55)+vec2(uTime*.003,0.);
    float n=fbm(p*1.6+fbm(p*.7)*2.);
    c+=vec3(1.,.62,.42)*smoothstep(.55,.85,n)*.22*smoothstep(.02,.2,d.y);
  }
  o=vec4(c,1);
}`;
export const SKY_VS = FULLSCREEN_VS.replace('vec4(p*2.-1.,0,1)', 'vec4(p*2.-1.,.99999,1)');

export const LAND_VS = `layout(location=0) in vec3 aP; layout(location=1) in vec3 aN;
uniform mat4 uVP; uniform float uZ, uD; out vec3 vW, vN; out vec2 vM;
void main(){ vW=aP+vec3(0,0,uZ); vN=aN; vM=vec2(aP.x, mod(uD-aP.z, 6000.)); gl_Position=uVP*vec4(vW,1); }`;

export const LAND_FS = `in vec3 vW,vN; in vec2 vM; out vec4 o; uniform float uGround; ${COMMON}
float surfaceBumps(vec2 p){ return fbm(p*.32)+noise(p*1.7)*.16; }
void main(){
  vec3 n=normalize(vN); float h=vW.y-uGround; vec4 z=zones(vM.y);
  float dist=length(vW-uEye);
  float big=fbm(vM*.045), fine=fbm(vM*.55), steep=1.-n.y;
  float mountain=smoothstep(2.5,9.,h+big*4.);
  float rocky=clamp(mountain+smoothstep(.2,.45,steep),0.,1.);
  // fine relief that fades out with distance (triplanar-lite: side faces use height)
  vec2 e=vec2(.3,0), q=vM+vec2(0.,h*.8*steep);
  float b0=surfaceBumps(q);
  n=normalize(n+vec3(b0-surfaceBumps(q+e.xy),0,surfaceBumps(q+e.yx)-b0)*(.6+rocky*4.5)*exp(-dist*.006));
  // layered, tilted strata
  float sh=h+big*5.+vM.x*.03;
  float band=noise(vec2(sh*.55,3.))*.6+noise(vec2(sh*1.9,9.))*.4;
  vec3 rock=mix(vec3(.085,.052,.036),vec3(.30,.17,.09),band);
  rock=mix(rock,vec3(.12,.11,.105),max(smoothstep(.45,.7,big),(z.x+z.y)*.65));
  float rough=.82, metal=0.;
  // desert
  float ripple=sin((vM.y+vM.x*.35+fbm(vM*.11)*11.)*2.1)*.5+.5;
  vec3 sand=mix(vec3(.42,.21,.08),vec3(.62,.38,.16),big)*(.84+.22*ripple);
  sand*=1.-.25*smoothstep(.66,.8,noise(vM*1.9))*smoothstep(.45,.65,fbm(vM*.09));
  // forest floor
  vec3 grass=mix(vec3(.028,.062,.012),vec3(.13,.15,.032),smoothstep(.35,.65,fbm(vM*.12)));
  grass=mix(grass,vec3(.13,.085,.04),smoothstep(.55,.75,fbm(vM*.21+7.)));
  // coast
  vec3 shore=mix(vec3(.36,.25,.13),vec3(.06,.10,.028),smoothstep(.8,3.5,h+fine));
  // city: asphalt streets, kerbs, paved blocks, waterfront
  vec3 city=vec3(.11,.10,.095)*(.8+.4*noise(vM*2.));
  float ax=abs(vM.x);
  float sx=abs(mod(ax-16.+11.,22.)-11.), sz=abs(mod(vM.y+10.,20.)-10.);
  float road=max(step(sx,3.),step(sz,3.))*step(16.,ax);
  vec3 asphalt=vec3(.025,.027,.032)*(.8+.5*fine);
  float dash=max(step(sx,.14)*step(fract(vM.y/4.),.5)*step(3.,sz), step(sz,.14)*step(fract(vM.x/4.),.5)*step(3.,sx));
  asphalt=mix(asphalt,vec3(.5,.32,.04),dash);
  city=mix(city,asphalt,road);
  city=mix(city,vec3(.28,.25,.21),step(14.5,ax)*step(ax,16.2));
  vec3 c=sand*z.w+grass*z.x+shore*z.y+city*z.z;
  c=mix(c,rock,rocky*(1.-z.z*(1.-smoothstep(3.,6.,h))));
  c=mix(c,grass*1.1,z.x*mountain*smoothstep(.42,.2,steep)*smoothstep(26.,16.,h+big*8.));
  rough=mix(rough,.55,road*z.z*(1.-rocky));
  float snow=smoothstep(33.,39.,h+big*12.+fine*5.)*smoothstep(.55,.25,steep);
  c=mix(c,vec3(.72,.75,.82),snow); rough=mix(rough,.55,snow);
  c*=.72+.56*fine;
  float wet=smoothstep(.1,-.9,h); // darkened waterline and lake bed
  c*=1.-.45*wet; rough=mix(rough,.35,wet*step(-1.3,h));
  float ao=mix(.55,1.,smoothstep(-.5,4.,h)*.5+n.y*.5);
  float facing=max(dot(normalize(vN),SUN)*3.+.45,0.);
  vec3 col=pbr(n,normalize(uEye-vW),c,metal,rough,min(facing,1.)*cloudShadow(vW.xz-vec2(0.,vM.y-vW.z*0.)),ao);
  // lamp light pooling at street crossings
  col+=vec3(1.,.55,.2)*z.z*exp(-(sx*sx+sz*sz)*.09)*step(16.,ax)*.35*(1.-rocky);
  o=vec4(fog(col,vW),1);
}`;

// shared fragment shader for jets, missiles, plants and buildings
export const OBJ_FS = `in vec3 vW,vN,vC,vL,vLN; in vec4 vMat; flat in float vSeed; out vec4 o; uniform float uTime; ${COMMON}
void main(){
  vec3 n=normalize(vN), v=normalize(uEye-vW);
  if(!gl_FrontFacing && vMat.w==3.) n=-n;
  if(dot(n,v)<-.25) n=-n;
  vec3 c=vC; float metal=vMat.x, rough=vMat.y, emit=vMat.z, ao=1., sunVis=1.;
  int kind=int(vMat.w+.5);
  vec3 glow=c*emit;
  if(kind==1){ // aircraft skin: two-tone camouflage, panel seams, rivets, grime
    float camo=smoothstep(.47,.53,fbm(vL.xz*.75+vL.y*1.3+3.));
    c*=mix(.78,1.12,camo);
    vec2 pp=vL.xz*vec2(1.9,1.25)+vec2(0.,floor(abs(vL.x)*1.9)*.37);
    vec2 g=abs(fract(pp)-.5), w=fwidth(pp)*1.2;
    float seam=max(smoothstep(.5-w.x-.008,.5,g.x), smoothstep(.5-w.y-.008,.5,g.y))*(1.-smoothstep(.08,.25,max(w.x,w.y)));
    float rivet=smoothstep(.2,.08,length(fract(vL.xz*9.)-.5))*step(.455,max(g.x,g.y))*(1.-smoothstep(.01,.04,w.x));
    float tile=hash(floor(pp));
    float grime=fbm(vec2(vL.x*5.,vL.z*.7));
    c*=(1.-.55*seam)*(1.-.3*rivet)*(.9+.2*tile)*(1.-.22*smoothstep(.5,.8,grime));
    rough=clamp(rough+(tile-.5)*.16+grime*.18-.07+seam*.3,0.,1.);
  } else if(kind==2){ // canopy: gold-coated glass
    ao=1.5;
  } else if(kind==3){ // foliage: leaf noise and back-light
    c*=.7+.6*noise(vW.xz*3.+vW.y*2.);
    c*=vSeed>2.?vec3(3.6,2.2,1.1)*(vSeed-2.):vec3(vSeed,1.,.9);
    glow+=c*SUNCOL*pow(max(dot(-v,SUN),0.),3.)*.35;
    ao=mix(.45,1.,clamp(vL.y*.35,0.,1.));
    sunVis=.9;
  } else if(kind==4){ // facade: window grid with reflective glazing and lit rooms
    vec3 an=abs(vLN);
    if(an.y<.5){
      vec2 uv=vec2(an.x>an.z?vL.z:vL.x, vL.y)/vec2(1.55,1.5);
      vec2 cell=floor(uv+vec2(vSeed*7.,0.)), f=fract(uv+vec2(vSeed*7.,0.)), w=fwidth(uv);
      vec2 m=smoothstep(vec2(.12,.2)-w,vec2(.12,.2)+w,f)*(1.-smoothstep(vec2(.88,.84)-w,vec2(.88,.84)+w,f));
      float win=mix(m.x*m.y,.48,smoothstep(.3,.8,max(w.x,w.y)));
      float lit=step(.76,hash(cell+vSeed*31.))*(1.-smoothstep(.4,.9,max(w.x,w.y)))+smoothstep(.4,.9,max(w.x,w.y))*.24;
      c=mix(c*vSeed*(.85+.3*noise(uv*3.)),vec3(.11,.17,.24),win);
      metal=mix(0.,.92,win); rough=mix(.8,.07,win);
      glow+=mix(vec3(1.,.55,.2),vec3(.55,.75,1.),step(.85,hash(cell.yx+3.)))*lit*win*1.5;
      ao=mix(.45,1.,clamp((vW.y+14.)/14.,0.,1.));
    }
  }
  if(kind>=3) sunVis*=cloudShadow(vW.xz);
  vec3 col=pbr(n,v,c,metal,rough,sunVis,ao)+glow;
  o=vec4(fog(col,vW),1);
}`;

export const OBJ_VS = `layout(location=0) in vec3 aP; layout(location=1) in vec3 aN; layout(location=2) in vec3 aC; layout(location=3) in vec4 aM;
uniform mat4 uVP, uM; out vec3 vW,vN,vC,vL,vLN; out vec4 vMat; flat out float vSeed;
void main(){ vec4 w=uM*vec4(aP,1); vW=w.xyz; vN=mat3(uM)*aN; vC=aC; vMat=aM; vL=aP; vLN=aN; vSeed=1.; gl_Position=uVP*w; }`;

export const INST_VS = `layout(location=0) in vec3 aP; layout(location=1) in vec3 aN; layout(location=2) in vec3 aC; layout(location=3) in vec4 aM;
layout(location=4) in vec4 aI; layout(location=5) in vec4 aS;
uniform mat4 uVP; uniform float uZ, uTime; out vec3 vW,vN,vC,vL,vLN; out vec4 vMat; flat out float vSeed;
void main(){
  float c=cos(aI.w), s=sin(aI.w); mat3 R=mat3(c,0,-s, 0,1,0, s,0,c);
  vec3 p=aP*aS.xyz;
  vec3 w=R*p+aI.xyz+vec3(0,0,uZ);
  if(aM.w==3.){ float bend=aP.y*aP.y*aS.y*.035; w.x+=sin(uTime*1.7+aI.x*.3+aI.z*.21)*bend; w.z+=cos(uTime*1.3+aI.x*.17)*bend*.6; }
  vW=w; vN=R*(aN/aS.xyz); vC=aC; vMat=aM; vL=p; vLN=aN; vSeed=aS.w;
  gl_Position=uVP*vec4(w,1);
}`;
