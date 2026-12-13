// Same room controls and mechanical state on browsers without WebGL2.
import {roomAsset,roomWindow} from './room-catalog.js';
export function createFallback(host){
 const canvas=document.createElement('canvas'),c=canvas.getContext('2d');
 canvas.width=1536;canvas.height=1024;canvas.style.cssText='width:100%;height:100%;display:block';
 host.replaceChildren(canvas);
 let photo,room,request=0;
 function wash(x,y,r,alpha){
  if(!alpha)return;
  const glow=c.createRadialGradient(x,y,0,x,y,r);
  glow.addColorStop(0,'rgba(255,222,161,'+alpha+')');glow.addColorStop(1,'rgba(255,191,125,0)');
  c.fillStyle=glow;c.fillRect(0,0,1536,1024);
 }
 return {
  async load(next){
   const id=++request,img=new Image();img.src=next.src||roomAsset(next.id);
   await img.decode();if(id!==request)return false;room=next;photo=img;return img;
  },
  update(s,r,m,optics){
   if(!photo)return;
   const [left,top,right,bottom]=roomWindow(room).outer,w=right-left,h=bottom-top;
   const night=Math.max(0,s.tod-1),sun=1-night,day=(.77+.23*Math.min(s.tod,1))*sun;
   c.drawImage(photo,0,0,1536,1024);
   c.fillStyle='rgba(19,23,39,'+(.91-day*(.14+.77*Math.pow(r.daylight,.63)))+')';c.fillRect(0,0,1536,1024);
   if(s.lamp&&room.lamp)wash(...room.lamp,620,.59*(s.lampFade??1));
   if(s.ceiling&&room.fixture)wash(room.fixture[0],room.fixture[1],1250,.52*s.ceilingBrightness);
   const x=left+w*.012,y=top+h*.05,width=w*.976,scale=h/1.38,L=-m.state.bottomY*scale;
   // Leave the revealed glass bright even when most of the window is covered.
   c.drawImage(photo,left,top,w,h,left,top,w,h);
   c.fillStyle='rgba(10,18,40,'+night*.9+')';c.fillRect(left,top,w,h);
   const mat=(m.nodes.fabric||m.nodes.front||m.nodes.panels[0]).material;
   const tex=mat.map.image,swatch='#'+mat.color.getHexString();
   const lit=day*(.25+.27*r.daylight+.87*r.transmission)+.09+(s.lamp?.15*(s.lampFade??1):0)+(s.ceiling?.18:0);
   function material(){
    c.fillStyle=swatch;c.fillRect(x,y,width,L);
    const pattern=c.createPattern(tex,'repeat');
    const repeat=scale*.28/mat.map.repeat.x;
    pattern.setTransform(new DOMMatrix().translate(x,y).scale(repeat/tex.width,repeat/tex.height));
    c.fillStyle=pattern;c.globalCompositeOperation='multiply';c.globalAlpha=s.style==='roman'&&!/^w-/.test(s.fabric)?.36:.8;c.fillRect(x,y,width,L);
    c.globalAlpha=1;c.globalCompositeOperation='source-over';
    c.fillStyle='rgba(15,20,35,'+Math.max(0,.79-lit)+')';c.fillRect(x,y,width,L);
    wash(x+width*.48,y+L*.28,width*.8,Math.min(.48,day*r.transmission*1.3));
    const g=c.createLinearGradient(x,0,x+width,0);
    for(const [p,a] of [[0,.32],[.036,.07],[.15,0],[.88,0],[.97,.08],[1,.32]])g.addColorStop(p,'rgba(42,26,18,'+a+')');
    c.fillStyle=g;c.fillRect(x,y,width,L);
   }
   c.save();c.beginPath();c.rect(x,y,width,L);c.clip();
   if(s.style==='zebra'){
    // UV phase on both moving sheets determines which bands overlap.
    for(const panel of [m.nodes.rear,m.nodes.front]){
     const uv=panel.geometry.attributes.uv,pitch=m.state.bandPitch*scale;
     const sign=panel===m.nodes.front?1:-1;
     const start=-sign*uv.getY(0)*pitch,phase=((start%pitch)+pitch)%pitch;
     c.globalAlpha=.13;c.fillStyle=swatch;c.fillRect(x,y,width,L);c.globalAlpha=1;
     for(let b=phase-pitch;b<L+pitch;b+=pitch){
      c.save();c.beginPath();c.rect(x,y+b-pitch*.265625,width,pitch*.53125);c.clip();
      c.fillStyle=swatch;c.fillRect(x,y,width,L);
      const band=c.createLinearGradient(0,y+b-pitch*.265625,0,y+b+pitch*.265625);
      band.addColorStop(0,'#39240935');band.addColorStop(.07,'#fff4d82a');band.addColorStop(.94,'#fff4d810');band.addColorStop(1,'#39240935');
      c.fillStyle=band;c.fillRect(x,y,width,L);c.restore();
      c.fillStyle='rgba(28,22,24,'+Math.max(.055,.79-lit)+')';c.fillRect(x,y+b-pitch*.265625,width,pitch*.53125);
     }
    }
   }else{
    const alpha=optics.kind==='unlined'?.77:optics.opacity;
    if(alpha<1)c.save();
    material();
    if(alpha<1){c.globalAlpha=1-alpha;c.drawImage(photo,0,0,1536,1024);c.fillStyle='rgba(10,18,40,'+night+')';c.fillRect(x,y,width,L);c.restore()}
   }
   if(s.style==='roman'){
    for(const v of m.state.foldBoundaries.slice(1)){
     const b=y+v*scale,span=s.fold==='hobbled'?24:10;
     const g=c.createLinearGradient(0,b-span,0,b+span*.7);
     for(const [p,col] of [[0,'#4c301600'],[.42,'#fff0cb29'],[.59,'#45250c63'],[1,'#45250c00']])g.addColorStop(p,col);
     c.fillStyle=g;c.fillRect(x,b-span,width,span*1.7);
    }
   }
   c.restore();
   for(const [pos,thick] of [[top,h*.054],[Math.min(bottom-h*.014,y+L-h*.012),h*.015]]){
    const rail=c.createLinearGradient(0,pos,0,pos+thick);
    rail.addColorStop(0,'#eee9df');rail.addColorStop(1,'#aaa194');c.fillStyle=rail;c.fillRect(x-2,pos,width+4,thick);
    c.fillStyle='rgba(24,24,36,'+Math.max(.06,.78-lit)+')';c.fillRect(x-2,pos,width+4,thick);
   }
  }
 };
}
