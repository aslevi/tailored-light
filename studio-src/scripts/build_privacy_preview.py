"""Assemble the standalone, non-production preview. No uploads or network calls."""
from pathlib import Path
import argparse, shutil
cli=argparse.ArgumentParser(description='Build the private light and privacy study from the original single-file HelloShade-Preview.html. Supply the 1465x1073 linen reference JPEG and nighttime interior PNG separately. Keep these review assets outside the public repository.')
cli.add_argument('preview',type=Path)
cli.add_argument('linen',type=Path)
cli.add_argument('interior',type=Path)
cli.add_argument('output',type=Path)
args=cli.parse_args()
s=args.preview.read_text()
if 'const assets=' not in s or 'function place(){' not in s or 'function paint(' in s:
    cli.error('Expected the original daylight preview HTML')

# Reuse the original standalone Three.js runtime and shader pair.
import json
_, bundle, engine, _ = s.split('<script>')
data = json.loads(bundle.split('const assets=',1)[1].split(';\nconst vs=',1)[0])
bundle = '\nconst assets=' + json.dumps({k:data[k] for k in ['room','tex']}) + ';\nconst vs=' + bundle.split(';\nconst vs=',1)[1]
layout = r'''<!doctype html><html lang=en><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' data: blob:; script-src 'unsafe-inline'; style-src 'unsafe-inline'"><title>Hello Shade • Light and privacy</title>
<style>
*{box-sizing:border-box}body{font:16px/1.4 system-ui;background:#faf6f0;color:#392b26;margin:0}main{max-width:1080px;margin:auto;padding:18px}header,nav,.row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}header{justify-content:space-between;margin-bottom:16px}strong{font:32px Georgia}small{font-size:13px;color:#756157}button,label.file{font:inherit;border:1px solid #dacbc0;padding:9px 14px;cursor:pointer;border-radius:22px;background:white;color:inherit}button[aria-pressed=true],label.file{background:#884434;color:white}#scene{position:relative;overflow:hidden;border-radius:12px;margin:14px auto;background:#e8ded4;max-height:64vh;max-width:100%}#room{display:block;width:100%;height:100%}#mount{position:absolute;top:0;left:0;transform-origin:0 0;pointer-events:none;filter:drop-shadow(0 3px 3px #33231855)}#mount canvas,#still{position:absolute;left:1%;width:98%;height:94%;top:5%}#head,#foot{position:absolute;background:linear-gradient(#e0d8cc,#cfc6b9 65%,#a89f92);width:100%;height:5.6%;z-index:2;box-shadow:0 2px 4px #32201130}#foot{height:1.6%;left:.7%;width:98.6%;background:linear-gradient(#c1b7a6,#d8cfbf,#887f73)}i{position:absolute;width:16px;height:16px;margin:-8px;border-radius:100%;border:2px solid white;background:#9d4830;pointer-events:none}#controls{display:grid;grid-template-columns:1fr 1fr;gap:14px}input{accent-color:#884434;width:100%}p{margin:8px 0}#status{color:#804130} [hidden]{display:none!important}@media(max-width:620px){button,label.file{font-size:14px;padding:8px 10px}main{padding:12px}strong{font-size:27px}#controls{grid-template-columns:1fr}header{margin-bottom:10px}}
</style><style>
body{background:#faf6ef;color:#352d26}main{max-width:870px;padding:16px 20px 38px;margin:auto}header{margin:0 0 17px}header small{letter-spacing:.12em;font-size:10px;font-weight:650}#styles,#views{display:grid;gap:6px;grid-template-columns:repeat(4,1fr)}#views{grid-template-columns:repeat(2,1fr);border-radius:13px;background:#eee5d9;padding:4px;margin-top:12px}button{touch-action:manipulation}#views button{border:none;background:transparent;padding:11px 2px;border-radius:10px;color:#5d5044;font-size:14px}#views button[aria-pressed=true]{background:white;color:#422d21;box-shadow:0 1px 4px #311c141c}.night #views button[aria-pressed=true]{background:#292938;color:#fff}#styles button{border-radius:12px;padding:11px 0;font-size:14px;font-weight:600}#styles span{display:block;font-weight:400;font-size:11px;margin-top:4px;opacity:.85}
#scene{margin:10px auto;isolation:isolate;background:#191925}#mount{filter:none}#inside{position:absolute;inset:1% 0 0;width:100%;height:99%;object-fit:cover;display:none}.night #inside{display:block}.night #room{filter:brightness(.28) saturate(.58) hue-rotate(185deg)!important}.night #head,.night #foot{filter:brightness(.35)}#head{height:5.2%}#mount #fabric{top:4.9%;height:95.1%;left:.8%;width:98.4%;position:absolute}#mount #gl,#mount #still{display:none}#controls{align-items:center;display:flex;flex-wrap:wrap;gap:12px;padding:8px 0;font-size:14px}#controls label{flex:1;min-width:130px}#drop,#open{display:block;height:23px;margin:0}#pct{float:right;font-weight:550}#zoom,#lower{font-size:13px;padding:9px 13px}#info{border-top:1px solid #dbd0c2;padding-top:12px;margin:10px 0 14px}h2{font:25px/1.12 Georgia;margin:0 0 5px}#story{margin:5px 0;font-size:15px}#info small{display:block;font-size:12px}#status:empty{display:none}#status{font-size:14px}#preview{overflow:hidden;border-radius:12px}#scene.enlarge{transform:scale(2.75);transform-origin:50% 39%}#scene.enlarge #mount{filter:none}#frame{display:flex;justify-content:space-between;align-items:center;gap:7px;margin:6px 0 0}#frame small{font-size:12px}#actions{border-top:1px solid #dbd0c2;padding-top:14px}#actions button,#actions label{font-size:13px}#actions label{padding:10px 12px}#room{transition:filter .22s}#scene i{box-sizing:border-box}.night #scene{background:#232335}#bands{display:flex;align-items:center;gap:5px;font-size:13px}#bands input{min-width:60px}#controls #bands{flex-basis:100%}#tools{display:flex;gap:6px}
@media(max-width:600px){main{padding:13px 12px}header{margin-bottom:12px}#styles button{font-size:13px}#views button{font-size:13px}#styles{gap:4px}#frame small{font-size:11px}#controls{gap:7px}#zoom,#lower{padding:9px}#actions{gap:5px}#actions button,#actions label{padding:9px;font-size:12px}h2{font-size:23px}}
#distance{display:flex;align-items:center;gap:6px;margin:5px 0 14px}#distance button{font-size:13px;padding:9px 12px}#distance small{margin-right:auto}#mount .edge{position:absolute;inset:5% 0 0;pointer-events:none;box-shadow:inset 3px 0 5px #fff4cba8,inset -3px 0 5px #fff4cba8}
@media(max-width:410px){#distance small{font-size:11px}#distance button{padding:9px 7px;font-size:12px}}
</style></head><body><main>
<header><strong>Hello Shade</strong><small>LIGHT &amp; PRIVACY</small></header>
<nav id=styles aria-label="Shade"><button data-mode=roman>Roman<span>Raw Linen</span></button><button data-mode=roller>Roller<span>Drift</span></button><button data-mode=blackout>Blackout<span>Canvas roller</span></button><button data-mode=zebra>Zebra<span>Twin Light</span></button></nav>
<nav id=views aria-label="View"><button id=day aria-pressed=true>Day · From inside</button><button id=night aria-pressed=false>Night · From outside</button></nav>
<div id=frame><small id=caption>Daylight through the fabric</small><small>Illustrative preview</small></div>
<div id=preview><div id=scene><img alt="Sample room" id=room><div id=mount><img id=inside alt="Person and lamp in a lit room" src="night.png"><div id=head></div><canvas id=gl width=1048 height=718></canvas><img id=still alt="" hidden><canvas id=fabric width=1048 height=718></canvas><div class=edge id=leak hidden></div><div id=foot></div></div></div></div>
<div id=controls><label>Shade down <output id=pct></output><input id=drop type=range min=5 max=100 value=70></label><div id=tools><button id=lower>Lower fully</button><button id=zoom>Zoom in</button></div><label id=bands>Closed<input id=open type=range min=0 max=100 value=100 aria-label="Zebra band opening">Open</label></div>
<div id=distance hidden><small>Person’s position</small><button id=near aria-pressed=true>Near window</button><button id=far aria-pressed=false>Farther back</button></div>
<div id=info aria-live=polite><h2 id=title></h2><p id=story></p><small id=limit>Simulated lighting. Actual privacy varies with the fabric, fit and distance from the window.</small></div>
<p id=status role=status></p><div class=row id=actions><label class=file>Use my photo<input type=file accept="image/*" id=file hidden></label><button id=mark>Mark corners</button><button id=reset>Sample room</button></div>
<p><small>Use a bare window for the best fit. Your photo stays on this device. The night view uses a sample interior.</small></p></main>
'''
controls = r'''
const el=id=>document.getElementById(id);
const modes={roman:['roman','linen','#D9D8CA',.94,.65],roller:['roller','r-drift-latte','#f3efe8',.68,.74],blackout:['roller','r-canvas-moonlight','#f3efe8',0,.74],zebra:['zebra','linen','#E9ECF4',.43,.86]};
let key='roman',model,meshParts,gl,program,texture,buffer,ready=false,points=[],marking=false,photoURL;
const scene=el('scene'),room=el('room'),mount=el('mount');
const sample=[[.1012,.1266],[.8988,.1266],[.8988,.9304],[.1012,.9304]];
let far=false,night=false,zoomed=false,own=false;
const linen=new Image(),inside=el('inside'),fab=el('fabric'),ctx=fab.getContext('2d');
const W=fab.width,H=fab.height;
const cache={};
function makeCanvas(w,h){const c=document.createElement('canvas');c.width=w;c.height=h;return c}
function crop(img,x,y,w,h){const c=makeCanvas(w,h);c.getContext('2d').drawImage(img,x,y,w,h,0,0,w,h);return c}
function blurPlate(){
 // Downsample first so silhouette edges stay diffuse even on Safari without canvas filters.
 const plate=makeCanvas(far?7:22,far?5:15),p=plate.getContext('2d');
 p.drawImage(inside,0,0,plate.width,plate.height);
 const b=makeCanvas(W,H),c=b.getContext('2d');c.imageSmoothingEnabled=true;
 c.drawImage(plate,0,0,W,H);cache.blur=b;draw()
}
function distance(isFar){
 far=isFar;el('near').setAttribute('aria-pressed',!far);el('far').setAttribute('aria-pressed',far);
 if(inside.naturalWidth)blurPlate()
}
el('near').onclick=()=>distance(false);el('far').onclick=()=>distance(true);
inside.onload=blurPlate;if(inside.naturalWidth)blurPlate();
linen.onload=()=>{cache.linen=crop(linen,189,165,1101,503);draw()};
linen.src='linen.jpg';
function setZoom(on){zoomed=on;scene.classList.toggle('enlarge',on);el('zoom').textContent=on?'Zoom out':'Zoom in'}
el('zoom').onclick=()=>{if(!marking)setZoom(!zoomed)};
el('lower').onclick=()=>{el('drop').value=+el('drop').value===100?60:100;draw()};
function view(value){
 if(marking)return;
 night=value;document.body.classList.toggle('night',night);
 el('day').setAttribute('aria-pressed',!night);el('night').setAttribute('aria-pressed',night);
 el('caption').textContent=night?'Sample room · Interior lights on':'Daylight through the fabric';draw()
}
el('night').onclick=()=>view(true);el('day').onclick=()=>view(false);
function describe(drop,open){
 const zebra=key==='zebra',black=key==='blackout',through=zebra&&open>.04;
 const partial=drop<.995;
 let title,story;
 if(night){
  if(through){title='Visible through the sheer bands';story='The lit room and the person can be seen through the open stripes. Slide the bands closed to compare.'}
  else if(black){title='No view through the fabric';story='The blackout layer blocks the light behind it. A bright outline can still show where the shade meets the frame.'}
  else if(zebra){title='More cover with the bands closed';story='The solid stripes overlap the mesh. A glow or outline may still show, especially close to the window.'}
  else{title='A glow, with possible silhouettes';story='The fabric softens details. With lights on, someone outside may still see a person standing near the shade.'}
  if(partial)story+=' The uncovered section is in plain view.'
 }else if(black){title=partial?'Direct light below the shade':'Blackout fabric, with light at the edges';story='Canvas blocks light through the cloth. '+(partial?'Lower it fully to see how the room darkens.':'Small side gaps can keep the room from going completely dark.')}
 else if(zebra){title=through?'A view through the mesh':'Soft light between overlapping bands';story=through?'Daylight and the outdoor view pass through the sheer stripes. Close the bands to reduce both.':'The solid bands cover the sheer openings. The room still gets diffuse light.'}
 else{title=key==='roman'?'Warm, diffused daylight':'Filtered daylight';story=(key==='roman'?'Light spreads through the linen. The layered folds look darker where the fabric overlaps.':'The roller softens glare and blurs the view. This fabric still lights the room.')+(partial?' Direct sun can enter below the shade.':'')}
 if(night&&far&&!el('distance').hidden)story='Farther from the fabric, a shadow may be less defined. The lit room can still glow through the shade.'+(partial?' The uncovered section is in plain view.':'');
 el('title').textContent=title;el('story').textContent=story;
}
function paint(bottom,drop,openness){
 const roman=key==='roman',zebra=key==='zebra',black=key==='blackout';
 const amount=Math.min(1,bottom/1.30),height=Math.ceil(H*amount),aligned=gl&&zebra?model.state.bandAlignment:openness;
 const dim=black?.68:zebra?.42-.27*aligned:roman?.19:.26;
 room.style.filter='brightness('+(1-dim*amount**2)+')';
 ctx.clearRect(0,0,W,H);ctx.save();ctx.beginPath();ctx.rect(0,0,W,height);ctx.clip();
 ctx.fillStyle=black?'#bdb9ae':zebra?'#dfdcd3':'#e2d2b9';
 if(gl)ctx.drawImage(el('gl'),0,0,W,H);else ctx.fillRect(0,0,W,height);
 if(roman&&cache.linen){
  // Map each sewn panel separately. The compressed lower panels retain the rounded hem.
  const tex=cache.linen,step=H/6,gap=.025*H/1.3;
  ctx.globalAlpha=gl?.78:1;
  for(let j=0;j<6;j++){
   const a=Math.max(0,Math.round(Math.min(j*step,height-(6-j)*gap))),b=Math.round(Math.min((j+1)*step,height-(5-j)*gap));
   const row=j<3?j:(b-a>step*.45 && j>=4 ? (j===5?3:1):j);
   const sy=[0,118,244,368,460,489,503];
   const start=sy[row],end=sy[row+1];
   ctx.drawImage(tex,0,start,tex.width,end-start,0,a,W,Math.max(1,b-a));
  }
  ctx.globalAlpha=1;
 }else if(!zebra&&cache[key]){
  ctx.save();ctx.globalCompositeOperation='soft-light';ctx.globalAlpha=.55;
  ctx.fillStyle=ctx.createPattern(cache[key],'repeat');ctx.fillRect(0,0,W,height);ctx.restore()
 }
 if(black){
  ctx.save();ctx.globalCompositeOperation='multiply';ctx.fillStyle=night?'#373643':'rgb('+[1,.992,.98].map(k=>Math.round(255*k*(1-.47*amount**2))).join(',')+')';ctx.fillRect(0,0,W,height);ctx.restore()
 }
 if(zebra){
  if(!gl){
   const pitch=H*.16/1.3;
   for(let y=0;y<height;y+=pitch){
    ctx.fillStyle='#c2bfb5';ctx.fillRect(0,y,W,2);
    ctx.clearRect(0,y+pitch*.53,W,pitch*.47*aligned);
    ctx.fillStyle='#ffffff36';ctx.fillRect(0,y+pitch*.53,W,pitch*.47*aligned)
   }
  }
  ctx.save();ctx.globalCompositeOperation='source-atop';ctx.fillStyle='#8f73521b';
  for(let x=0;x<W;x+=3)ctx.fillRect(x,0,1,height);
  for(let y=0;y<height;y+=4)ctx.fillRect(0,y,W,1);
  ctx.restore()
 }
 if(night&&!black){
  ctx.save();ctx.globalCompositeOperation='source-atop';ctx.fillStyle='#9f601f';ctx.globalAlpha=.46;ctx.fillRect(0,0,W,height);
  if(cache.blur){ctx.globalAlpha=(far?.47:1)*(zebra?.31:roman?.51:.43);ctx.drawImage(cache.blur,0,0,W,H)}
  ctx.restore()
 }
 const sides=ctx.createLinearGradient(0,0,W,0);
 for(const [a,b] of [[0,.29],[.024,.10],[.07,0],[.93,0],[.978,.12],[1,.29]])sides.addColorStop(a,'rgba(55,32,13,'+b+')');
 ctx.globalCompositeOperation='source-atop';ctx.fillStyle=sides;ctx.fillRect(0,0,W,height);
 ctx.restore();
 el('lower').textContent=+el('drop').value===100?'Raise shade':'Lower fully';
 el('foot').style.top=Math.min(98.4,4.9+95.1*amount-(zebra?2.45:1))+'%';
 el('distance').hidden=!night||black||zebra&&aligned>.04;
 el('leak').hidden=night||!black;
 describe(drop,aligned)
}

function place(){
 if(marking||points.length!==4)return;
 let w=scene.clientWidth,h=scene.clientHeight;
 const [[a,b],[c,d],[e,f],[g,h1]]=points.map(([x,y])=>[x*w,y*h]);
 const dx=c-e,dy=d-f,ex=g-e,ey=h1-f,rx=a-c+e-g,ry=b-d+f-h1,det=dx*ey-ex*dy;
 if(Math.abs(det)<.001)return;
 const u=(rx*ey-ex*ry)/det,v=(dx*ry-rx*dy)/det;
 mount.style.width=w+'px';mount.style.height=h+'px';
 mount.style.transform='matrix3d('+[(c-a+u*c)/w,(d-b+u*d)/w,0,u/w,(g-a+v*g)/h,(h1-b+v*h1)/h,0,v/h,0,0,1,0,a,b,0,1].join(',')+')';
}
function resize(){
 if(!room.naturalWidth)return;
 const k=room.naturalWidth/room.naturalHeight,w=Math.min(scene.parentElement.clientWidth-36,innerHeight*.64*k);
 scene.style.width=w+'px';scene.style.height=w/k+'px';place()
}
addEventListener('resize',resize);
function mark(){
 setZoom(false);view(false);room.style.filter='none';
 marking=true;points=[];mount.hidden=true;scene.querySelectorAll('i').forEach(n=>n.remove());hint()
}
function hint(){el('status').textContent='Tap the '+['top left','top right','bottom right','bottom left'][points.length]+' inside corner of the window.'}
scene.onclick=e=>{
 if(!marking)return;
 const r=scene.getBoundingClientRect(),x=(e.clientX-r.left)/r.width,y=(e.clientY-r.top)/r.height;
 points.push([x,y]);const dot=document.createElement('i');dot.style.cssText='left:'+x*100+'%;top:'+y*100+'%';scene.append(dot);
 if(points.length<4)return hint();
 if(!points.every(([x,y],i)=>{let [a,b]=points[(i+1)%4],[c,d]=points[(i+2)%4];return (a-x)*(d-y)-(b-y)*(c-x)>.001})){mark();el('status').textContent='Try again clockwise, starting at the top left.';return}
 scene.querySelectorAll('i').forEach(n=>n.remove());marking=false;mount.hidden=false;place();select(key,true)
};
function photo(src,isSample){
 setZoom(false);marking=false;view(false);own=!isSample;
 room.onload=()=>{resize();if(!isSample)return mark();scene.querySelectorAll('i').forEach(n=>n.remove());points=sample;marking=false;mount.hidden=false;place();select(key,true)};
 room.onerror=()=>el('status').textContent='Try a JPEG or PNG photo.';room.src=src
}
el('file').onchange=e=>{const file=e.target.files[0];if(!file)return;if(photoURL)URL.revokeObjectURL(photoURL);photoURL=URL.createObjectURL(file);photo(photoURL,false);e.target.value=''};
el('reset').onclick=()=>photo(assets.room,true);el('mark').onclick=mark;
function setup(){
 gl=el('gl').getContext('webgl2',{alpha:true,premultipliedAlpha:true,preserveDrawingBuffer:true});
 if(!gl)return;
 program=gl.createProgram();
 for(const [type,src] of [[gl.VERTEX_SHADER,vs],[gl.FRAGMENT_SHADER,fsrc]]){
  const s=gl.createShader(type);gl.shaderSource(s,src);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));gl.attachShader(program,s)
 }
 gl.linkProgram(program);if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));
 gl.useProgram(program);gl.enable(gl.BLEND);gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
 buffer=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buffer);texture=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,texture);
 gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,true);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
 [3,3,2,2].forEach((l,i)=>{gl.enableVertexAttribArray(i);gl.vertexAttribPointer(i,l,gl.FLOAT,false,40,[0,12,24,32][i])});
}
let half=.83;
function select(k,keep=false){
 key=k;
 for(let b of document.querySelectorAll('[data-mode]'))b.setAttribute('aria-pressed',String(b.dataset.mode===key));
 const [style,fabric,color,tr,drop]=modes[key];
 if(!keep && !el('drop').dataset.started){el('drop').dataset.started='1';el('drop').value=65}
 el('bands').hidden=style!=='zebra';
 if(!ready)return;
 if(gl){
 const dist=(a,b)=>Math.hypot((points[a][0]-points[b][0])*scene.clientWidth,(points[a][1]-points[b][1])*scene.clientHeight);
 half=points.length===4?Math.max(.16,Math.min(2.8,.83*(dist(0,1)+dist(2,3))/(dist(0,3)+dist(1,2))*381/536)):.83;
 model?.dispose();model=createMechanism({style,fabric,width:2*half,height:1.30,fold:'flat',color});
 meshParts=style==='roman'?model.nodes.panels:style==='zebra'?[model.nodes.rear,model.nodes.front]:[model.nodes.fabric];
 const mat=meshParts[0].material;
 gl.texImage2D(gl.TEXTURE_2D,0,gl.SRGB8_ALPHA8,gl.RGBA,gl.UNSIGNED_BYTE,mat.map.image);gl.generateMipmap(gl.TEXTURE_2D);
 gl.uniform3fv(gl.getUniformLocation(program,'tint'),mat.color.toArray());
 for(const [key,val] of Object.entries({hsHalfWidth:half,hsTransmit:tr,hsRoman:+(style==='roman'),hsZebra:+(style==='zebra')}))gl.uniform1f(gl.getUniformLocation(program,key),val)
 }
 draw()
}
function draw(){
 if(!ready||!model&&gl)return;
 let drop=+el('drop').value/100,openness=+el('open').value/100;
 let bottom;
 if(!gl){
 bottom=key==='roman'?.15+1.15*drop:key==='zebra'?.063+1.237*drop:1.30*drop;
 }else{
 const state=model.update({drop,openness,align:true});bottom=-state.bottomY;
 gl.clear(gl.COLOR_BUFFER_BIT);
 for(const part of meshParts){
 const g=part.geometry,a=g.attributes,v=new Float32Array(g.index.count*10);let k=0;
 for(const j of g.index.array){
 for(let i=0;i<3;i++)v[k++]=a.position.array[j*3+i];
 for(let i=0;i<3;i++)v[k++]=a.normal.array[j*3+i];
 v[k++]=a.uv.getX(j)*part.material.map.repeat.x;v[k++]=a.uv.getY(j)*part.material.map.repeat.y;
 v[k++]=a.panelUV?.getX(j)??.5;v[k++]=a.panelUV?.getY(j)??.5
 }
 gl.bufferData(gl.ARRAY_BUFFER,v,gl.DYNAMIC_DRAW);gl.drawArrays(gl.TRIANGLES,0,g.index.count)
 }
 }
 el('foot').style.top=(5+94*bottom/1.30-(key==='zebra'?2.25:.5))+'%';el('foot').style.height=key==='zebra'?'2.5%':'1.6%';
 el('pct').value=Math.round(drop*100)+'%';
 paint(bottom,drop,openness);if(!marking)el('status').textContent=gl?'':'Using the 2D preview on this device.'
}
for(const b of document.querySelectorAll('[data-mode]'))b.onclick=()=>select(b.dataset.mode);
el('drop').oninput=el('open').oninput=draw;
photo(assets.room,true);
(async()=>{try{
 setup();{const images={};for(const k of Object.keys(assets.tex)){let i=new Image();i.src=assets.tex[k];await i.decode();images[k]=i;
 if(k.startsWith('r-')){const tile=makeCanvas(470,470),t=tile.getContext('2d');t.filter='grayscale(100%) brightness(0.6) contrast(220%)';t.drawImage(i,0,0,470,470);cache[k.includes('canvas')?'blackout':'roller']=tile;}
 }engine.configure(images)}
}catch(err){console.warn(err);gl=null}
 ready=true;select(key)
})();
</script></html>
<!--
Three.js — MIT License
Copyright © 2010-2025 three.js authors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
-->
'''
s = '<script>'.join([layout, bundle, engine, controls])
args.output.mkdir(parents=True,exist_ok=True)
shutil.copyfile(args.linen,args.output/'linen.jpg')
shutil.copyfile(args.interior,args.output/'night.png')
(args.output/'index.html').write_text(s)
