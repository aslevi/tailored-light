// Registration measured against the 1536 × 1024 room master, not the viewport.
// Clockwise reveal corners: top-left, top-right, bottom-right, bottom-left.
export const ROOM_SIZE={width:1536,height:1024};
// Front opening between jamb boards, not the smaller rear glass opening.
export const MOUNT_CORNERS=[[504,154],[1040,154],[1040,535],[504,535]];
export function homography(corners){
 const [[x0,y0],[x1,y1],[x2,y2],[x3,y3]]=corners;
 const dx1=x1-x2,dx2=x3-x2,dx3=x0-x1+x2-x3,dy1=y1-y2,dy2=y3-y2,dy3=y0-y1+y2-y3;
 const den=dx1*dy2-dx2*dy1,g=(dx3*dy2-dx2*dy3)/den,h=(dx1*dy3-dx3*dy1)/den;
 return [x1-x0+g*x1,x3-x0+h*x3,x0,y1-y0+g*y1,y3-y0+h*y3,y0,g,h,1];
}
export function projectPoint(m,u,v){const w=m[6]*u+m[7]*v+1;return [(m[0]*u+m[1]*v+m[2])/w,(m[3]*u+m[4]*v+m[5])/w];}
const clamp=x=>Math.min(1,Math.max(0,x));
export function roomLightingLevels(state,response){
 return {day:state.mood==='evening'?.065:Math.max(.055,Math.pow(response.daylight,.65)),
 ceiling:state.ceiling?clamp(state.ceilingBrightness):0,lamp:state.lamp?(state.lampFade??1):0};
}
// 0 = full day, 1 = full evening. Follows the day/night slider continuously so the
// shade darkens gradually instead of flipping when the mood label changes.
export function eveningWeight({tod,mood}={}){
 if(Number.isFinite(tod)){const k=clamp((tod-1.05)/.8);return k*k*(3-2*k);}
 return mood==='evening'?1:0;
}
export function roomResponse({optics,coverage=0,style='roman',fabric='linen',color='#d7c5a2',opacity='filtering',alignment=1,mood='afternoon',lamp=true,tod,lampFade}={}){
 coverage=clamp(coverage);alignment=clamp(alignment);const scanned=/^w-/.test(fabric);if(scanned)fabric='reed';else if(/^(r|rp)-/.test(fabric))fabric='linen';
 const rgb=color.replace('#','').match(/../g).map(x=>parseInt(x,16)/255);
 const luma=.2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2];
 // Diffuse light transmission is independent of image/view transmission.
 // These are illustrative privacy fabrics, not open solar-screen meshes.
 const textile={linen:.43,basket:.30,smooth:.51,stripe:.40,reed:.34}[fabric]??.43;
 const clothTransmission=opacity==='blackout'?.008:textile*(.35+.65*luma);
 const transmission=optics ? optics.diffuse*(.4+.6*luma) : (style==='zebra'?.035*(.35+.65*luma)+.46*alignment:clothTransmission);
 const daylight=clamp(1-coverage+coverage*transmission);
 // Uncovered glass admits a sun patch; filtering fabric primarily scatters it.
 const direct=clamp(1-coverage+coverage*(optics?.beam??(style==='zebra'?.42*alignment:opacity==='blackout'?0:.012)));
 const w=eveningWeight({tod,mood}),mix=(day,eve)=>day+(eve-day)*w;
 const sunK=Number.isFinite(tod)?(tod<1?.18+.78*Math.min(1,tod/.8):.96):(mood==='afternoon'?.96:.18);
 return {transmission,daylight,direct,evening:w,
  clothOpacity:optics?.opacity??1,
  sun:mix(sunK*direct,0),
  dimming:mix(.74*(1-Math.pow(daylight,.34)),.12*coverage),
  diffuse:mix(coverage*transmission,0),
  reveal:mix(.035+.16*daylight,0),
  ambient:mix(.13+.62*daylight,.10),
  bounce:mix(.18+1.3*daylight,.10),
  environment:mix(.06+.20*daylight,.025),
  lampIntensity:lamp?5.8*(lampFade??1):0,
  // Mild diffuse cloth scattering, independent of the room-facing lamp.
  backscatter:opacity==='blackout'?0:mix(style==='zebra'?.06:transmission*(scanned?.9:2.5),0)
 };
}
