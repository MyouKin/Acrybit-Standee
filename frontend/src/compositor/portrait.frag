#version 300 es
precision highp float;
in vec2 uv;
uniform sampler2D src;
uniform int style;
uniform float strength, time;
out vec4 color;
float lum(vec3 c) {return dot(c,vec3(.2126,.7152,.0722));}
vec3 unmul(vec4 c) {return c.rgb/max(c.a,0.001);}
float grain(vec2 p) {return fract(52.982*fract(dot(p,vec2(.06711056,.00583715))))-.5;}
// Smooth out the edges of the mip cells without a full-resolution blur pass.
vec4 soft(vec2 p,float d){
  vec2 o=vec2(d/1.333,d*.5);
  float level=max(0.,log2(d*float(textureSize(src,0).y)));
  return .25*(textureLod(src,p+o,level)+textureLod(src,p-o,level)
      +textureLod(src,p+vec2(-o.x,o.y),level)+textureLod(src,p+vec2(o.x,-o.y),level));
}
void main(){
  vec2 p=uv;
  vec4 base=textureLod(src,p,0.);
  if(style==0 || strength<=0.) {
    color=base;
    return;
  }
  vec3 c=unmul(base);
  float a=base.a, l=lum(c);
  float diagonal=p.y+.34*p.x;
  float wave=.5+.5*sin(time*.83);
  vec3 glow=vec3(0.);
  float halo=0.;
  if(style==1){
    vec4 s=soft(p,.009);
    float bright=smoothstep(.48,.86,lum(unmul(s)))*s.a;
    vec3 paper=mix(vec3(.08,.15,.18),vec3(1.13,.94,.73),smoothstep(.02,1.05,l));
    c=mix(paper,c,.42)*vec3(1.06,1.,.96);
    c+=.083*grain(floor(p*vec2(505.,758.))+floor(time*9.));
    glow=vec3(1.,.32,.12);
    c+=glow*.5*max(0.,bright-l*.88);
    halo=.48*bright;
  } else if(style==2){
    vec4 s=soft(p,.006);
    float edge=abs(a-s.a)+abs(lum(s.rgb)-lum(base.rgb));
    float phase=diagonal*26.+.6*sin(p.x*12.+time*.64)-time*.7;
    float shine=pow(.5+.5*sin(phase),12.);
    vec3 foil=mix(vec3(.18,.91,1.),vec3(1.,.42,.84),.5+.5*sin(phase*.47));
    glow=mix(foil,vec3(1.),.46*shine);
    c=mix(vec3(.045,.045,.22),c,.82)+foil*(.04+.15*l);
    c+=glow*(edge*.52+shine*(.11+.14*l))*(1.-.54*l);
    c+=vec3(.012,.015,.055);
    halo=min(1.,s.a*1.65);
  } else if(style==3){
    vec2 size=vec2(120.,180.);
    vec2 cell=floor(p*size);
    vec4 block=textureLod(src,(cell+.5)/size,max(0.,log2(float(textureSize(src,0).y)/size.y)-.55));
    a=smoothstep(.27,.72,block.a);
    vec3 b=unmul(block);
    float dith=dot(mod(cell,2.),vec2(1.,2.));
    float offset=(dith<.5?0.:dith<1.5?2.:dith<2.5?3.:1.)*.2+.2;
    b=mix(b,b*vec3(1.08,.94,1.13)+vec3(-.035,-.055,.015),.85);
    vec3 levels=vec3(9.,8.,10.);
    c=clamp(floor(b*levels+offset)/levels,vec3(.07,.055,.16),vec3(1.));
    // A moving LCD reflection, snapped to the same grid as the dither.
    float band=fract((cell.y+.5*cell.x-time*35.-75.)/256.)-.5;
    c+=vec3(.10,.14,.125)*max(0.,1.-abs(band)*256./12.);
  } else if(style==4){
    vec2 d=vec2(.0055,0.);
    vec4 r=textureLod(src,p+d,0.), b=textureLod(src,p-d,0.);
    float scan=.5+.5*cos(p.y*6.2831853*154.);
    float bar=pow(.5+.5*sin(p.y*6.-time*1.5),18.);
    // Sample straight colour like the centre channel. Multiplying the edge
    // alpha twice darkens translucent hair and the VRM antialiasing fringe.
    c=mix(vec3(.13,.03,.26),vec3(.43,1.,.89),l)*.55+.61*vec3(unmul(r).r,c.g,unmul(b).b);
    c*=.78+.24*scan;
    c+=vec3(.22,.05,.28)*bar;
    glow=r.a>b.a?vec3(1.,.13,.51):vec3(.02,.96,1.);
    halo=.8*max(r.a,b.a);
  } else if(style==5){
    vec4 s=soft(p,.012), w=soft(p,.03);
    float light=s.a*smoothstep(.44,.95,lum(unmul(s)))+.85*w.a*smoothstep(.38,.94,lum(unmul(w)));
    glow=vec3(.79,.85,1.);
    c=1.-(1.-c*vec3(.98,.97,1.))*(1.-glow*min(.45,.025+light*(.23+.06*wave)));
    c+=vec3(.07,.035,.16)*max(0.,s.a-l);
    halo=min(.74,light*.69+.18*w.a);
  } else if(style==6){
    float stripe=exp(-abs(diagonal-.14-.56*wave)*28.);
    float silver=smoothstep(.18,.92,l);
    vec3 mono=mix(vec3(.015,.027,.083),vec3(.94,.96,1.),silver);
    vec3 gold=mix(vec3(.51,.24,.02),vec3(1.2,.83,.42),l);
    c=mix(mono,gold,min(1.,stripe+.6*smoothstep(.06,.24,c.r-c.b)));
  } else {
    float stripe=sin((p.y-.31*p.x)*32.+.8*wave);
    float beams=smoothstep(-.43,.14,stripe);
    vec3 shade=c*vec3(.52,.61,.82)+vec3(.01,.02,.054);
    vec3 sun=c*vec3(1.22,.88,.58)+vec3(.2,.054,.015);
    c=mix(shade,sun,.13+.87*beams);
    glow=vec3(1.,.54,.18);
    halo=soft(p,.014).a*.72*beams;
  }
  vec4 result=vec4(clamp(c,0.,1.)*a,a);
  result+=vec4(glow,1.)*halo*(1.-a);
  color=mix(base,result,strength);
}
