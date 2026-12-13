// Shared room-view shading. Linear RGB, illustrative estimates until measured
// backlit samples are available. Fabric alpha controls visibility, not glow.
export const daylightGLSL = `
uniform float hsHalfWidth, hsCoverage, hsDay, hsTransmit, hsRoman, hsZebra;
float hsYarn(float a){
  float lo=floor(a);
  vec2 g=fract(sin(mod(vec2(lo,lo+1.),8192.)*17.317)*1363.41);
  return mix(g.x,g.y,smoothstep(.12,.88,fract(a)))-.5;
}
vec3 hsDaylight(vec3 base, vec3 p, vec2 panel, vec3 n) {
  float x = clamp(p.x / hsHalfWidth, -1., 1.);
  float edge = max(0.,hsHalfWidth-abs(p.x));
  float y = clamp(-p.y/1.30,0.,1.);
  float reveal = (1.-.32*exp(-edge/.037))*(1.-.37*exp(-y/.046));
  float sky = .93+.24*(1.-y)-.32*x*x-.065*x;
  float v = 1.-panel.y;
  float pocket = exp(-v*12.);
  float lip = smoothstep(.64,.90,v)*(1.-smoothstep(.90,1.,v));
  float seam = smoothstep(.955,1.,v);
  float gathered = smoothstep(.05,.13,p.z);
  float folds = 1.+hsRoman*(.155*lip-.38*pocket-.18*seam-.38*gathered);
  float thread = sin(573.*p.x+1.8*sin(27.*p.y))*.026+sin(431.*p.y+sin(21.*p.x))*.032;
  float aa = 1.-smoothstep(1.,3.1,max(fwidth(573.*p.x),fwidth(431.*p.y)));
  float weave = 1.+aa*thread+.016*sin(82.*p.x+sin(18.*p.y))*sin(112.*p.y);
  // Larger yarn clusters stay visible at room scale. The detail fades
  // when the projected yarn spacing is narrower than one pixel.
  vec2 st=vec2(p.x,-p.y);
  vec2 yarn=st*vec2(114.,162.)+.22*sin(st.yx*17.);
  vec2 fade=1.-smoothstep(vec2(.45),vec2(1.45),fwidth(yarn));
  float slubs=dot(fade,vec2(hsYarn(yarn.x),hsYarn(yarn.y)));
  weave *= 1.+mix(.085,.24,hsRoman)*slubs;
  float facing = clamp(.84+.16*abs(n.z)+.12*n.y-.065*n.x,.60,1.1);
  float through = sky*hsTransmit*mix(1.,.64,hsZebra*step(p.z,0.));
  float bounce=1.-.68*hsCoverage*hsCoverage*(1.-smoothstep(0.,.55,hsTransmit));
  vec3 light = vec3(.49,.46,.425)*facing*bounce + vec3(1.0,.94,.82)*through;
  return base*light*folds*weave*reveal;
}`;

export function setDaylight(m,{style,widthScale,day,transmit,coverage=1}){
  const old=m.userData.hsUniforms;
  if(old){
    old.hsCoverage.value=coverage;old.hsDay.value=day;old.hsTransmit.value=transmit;
    old.hsHalfWidth.value=.83*widthScale;
    return;
  }
  const uniforms=m.userData.hsUniforms={
    hsCoverage:{value:coverage},hsDay:{value:day},hsTransmit:{value:transmit},hsHalfWidth:{value:.83*widthScale},
    hsRoman:{value:Number(style==='roman')},hsZebra:{value:Number(style==='zebra')}
  };
  m.onBeforeCompile=s=>{
    Object.assign(s.uniforms,uniforms);
    const vars='varying vec3 hsPos, hsNormal; varying vec2 hsPanel;';
    s.vertexShader=s.vertexShader.replace('#include <common>',`#include <common>
      ${vars}
      ${style==='roman'?'attribute vec2 panelUV;':''}`)
      .replace('#include <begin_vertex>',`#include <begin_vertex>
        hsPos=position; hsNormal=normal; hsPanel=${style==='roman'?'panelUV':'vec2(.5)'};`);
    s.fragmentShader=s.fragmentShader.replace('#include <common>',`#include <common>
      ${vars}
      ${daylightGLSL}`)
      .replace('#include <opaque_fragment>',`
        vec3 daylightRGB=hsDaylight(diffuseColor.rgb,hsPos,hsPanel,normalize(hsNormal));
        outgoingLight=mix(outgoingLight,daylightRGB,hsDay);
        #include <opaque_fragment>`);
  };
  m.customProgramCacheKey=()=> 'hs-daylight-v2-'+style;
  m.needsUpdate=true;
}
