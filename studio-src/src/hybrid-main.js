import {createFallback} from './room-fallback.js';
let fallback=false;
import { lightClass, fabricLight, roomAdvice } from './fabric-light.js';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { configureTextureImages, clothTexture, normalFromHeight, registerTextureImage, hasTextureImage } from './materials.js';
import { CATALOG, FOLDS } from './tl-catalog.js';
import { DANA_SMS, smsHref } from './dana.js';
import { SWATCH } from './swatch-map.js';
import { designCode } from './design-code.js';
import { site } from './site-root.js';
let SITE={DANA_SMS,LEAD_FORM_URL:'',REPLY_PROMISE:'',priceFor:()=>null,quote:()=>({price:null}),fromPrice:()=>null,parseInches:v=>{const n=parseFloat(v);return v===''?'':isFinite(n)&&n>0?n:null;},formatInches:n=>n+'"',money:n=>'$'+n,PRICE_HOLD_NOTE:''};
const siteReady=Promise.all([import(/* @vite-ignore */ site('flow/config.js')),import(/* @vite-ignore */ site('flow/pricing.js'))]).then(([c,pr])=>{SITE={...SITE,...c,...pr};setupLead();updatePrice();updatePick();if(c.REPLY_PROMISE){const el=document.getElementById('reply-promise');if(el)el.textContent=c.REPLY_PROMISE.replace(/\.$/,'');}}).catch(()=>{});
const swatchURL=(f,c)=>SWATCH[f+'|'+c]?`url(${site('swatches/'+SWATCH[f+'|'+c]+'.webp')})`:'none';
import { createMechanism } from './shade-mechanisms.js';
import { createRoomInstallation, fitShadeCanvas, aspectFactor } from './room-installation.js';
import { roomResponse } from './room-response.js';
import { setDaylight } from './daylight.js';
import { prepareClothLighting } from './cloth-lighting.js';
import { ROOMS, roomWindow, windowCorners } from './room-catalog.js';
// Dana's 3 picks for this customer (from a texted link via /snap/): [{id:"type|Family|Color", reason}].
let DANA_NOTE='';try{DANA_NOTE=sessionStorage.getItem('tl-dana-note')||'';}catch{}
let DANA_PICKS=null;try{const raw=sessionStorage.getItem('tl-dana-picks');const p=raw&&JSON.parse(raw);if(Array.isArray(p)&&p.length)DANA_PICKS=p.slice(0,3).map(x=>{const [t,f,c]=String(x.id).split('|');return{chip:t,f,c,reason:x.reason||''};});}catch{}
const DANA_SLOTS=['Best fit','Different light','Wildcard'];
// The customer's own restyled photo (flow/my-room.js, saved on their phone by Try on your window).
let myRoom=null;
const myRoomReady=import(/* @vite-ignore */ site('flow/my-room.js')).then(m=>m.loadMyRoom()).then(r=>{myRoom=r;return r;}).catch(()=>null);
const roomById=id=>id==='mine'?myRoom:ROOMS.find(r=>r.id===id);
const curRoom=()=>roomById(state.room)||ROOMS[0];
import { createRoomPlateRenderer } from './room-plate-renderer.js';

const $=id=>document.getElementById(id),cap=s=>s[0].toUpperCase()+s.slice(1),W=1536,H=1024;
const state={tod:.5,room:'living-room',style:'roman',family:'Raw Linen',colorName:'Flax',fold:'flat',fabric:'linen',color:'flax',drop:.65,openness:1,opacity:'filtering',mood:'afternoon',liner:'none',lamp:false,ceiling:false,ceilingBrightness:.75,inspect:false,playing:false};
let roomPlate,ceilingLight,roomRequest=0,winK=1;
const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
state.breeze=false; // trees outside stay still: the moving leaves made the window look wavy
let renderer,scene,camera,roomCamera,inspectCamera,controls,mechanism,installation,key,fill,ambient,environment,frame=0,last=0,actualDrop=.65,actualOpen=1,playTime=0,zoom=1,pan={x:0,y:0},drag=null;
const descriptions={roller:'Clean, simple, rolls up tight',roman:'Soft folds, tailored look',zebra:'Sheer + solid bands you can align'};
const FOLD_SHORT={flat:'Stacks into neat folds',hobbled:'Folds even when lowered',relaxed:'Gentle curve at the hem'};
const fam=()=>CATALOG[state.style].families.find(f=>f.name===state.family)||CATALOG[state.style].families[0];
const col=()=>fam().colors.find(c=>c.name===state.colorName)||fam().colors[0];
const hex=()=>col().hex;
const foldsApply=()=>state.style==='roman'&&!fam().weave;
// Room-darkening lining: Roman fabrics only, not the sheer, the blackout or the woven (same rule as flow/pricing.js).
const liningOK=()=>state.style==='roman'&&!fam().weave&&!fam().blackout&&!/Sheer/.test(fam().name);
function syncFamily(reset){const f=fam();state.family=f.name;if(!f.colors.some(c=>c.name===state.colorName))state.colorName=f.colors[0].name;const sw=SWATCH[f.name+'|'+state.colorName];state.fabric=f.weave?(sw?'w-'+sw:'reed'):(state.style==='roller'&&sw&&f.light)?(PATTERNED.has(f.name)?'rp-':'r-')+sw:/Stripe/.test(f.name)?'stripe':f.tex;if(!f.colors.some(c=>c.name===state.colorName))state.colorName=f.colors[0].name;
 if(reset||state.style!=='roman'||f.weave||f.blackout)state.opacity=f.blackout?'blackout':'filtering';
 if(!f.blackout&&!liningOK())state.opacity='filtering';}
function renderOptions(){
 
 $('families').innerHTML=CATALOG[state.style].families.map(f=>`<div class="card tex-${f.tex}${f.weave?' tex-reed':''}" data-card="${f.name}" aria-current="${f.name===state.family}">
  ${(()=>{const cc=f.name===state.family?(f.colors.find(c=>c.name===state.colorName)||f.colors[0]):f.colors[0];return `<button class="card-face" data-family="${f.name}" style="--c:${cc.hex};--img:${swatchURL(f.name,cc.name)}">`;})()}<span class="card-name">${f.name}</span><span class="card-meta">${f.blackout?'Blackout':f.weave?'Woven':'Light filtering'}</span></button>
  <div class="dots">${f.colors.map(c=>`<button data-pick="${f.name}|${c.name}" aria-label="${f.name} in ${c.name}" title="${c.name}" aria-pressed="${f.name===state.family&&c.name===state.colorName}" style="--swatch:${c.hex};--img:${swatchURL(f.name,c.name)}"></button>`).join('')}</div></div>`).join('');
 $('folds').innerHTML=Object.entries(FOLDS).map(([k,f])=>`<button data-fold="${k}" aria-pressed="${k===state.fold}">${f.label}</button>`).join('');
}
const loadImage=name=>new Promise((resolve,reject)=>{const i=new Image();i.onload=()=>resolve([name,i]);i.onerror=()=>reject(new Error('Missing '+name+' texture'));i.src=site('textures/'+name+'-web.webp');});
function refresh(){
 $('ceiling-toggle').setAttribute('aria-pressed',String(state.ceiling));$('ceiling-toggle').textContent='Ceiling';
 $('ceiling-brightness').disabled=!state.ceiling;$('ceiling-value').textContent=Math.round(state.ceilingBrightness*100)+'%';
 document.querySelectorAll('[data-room]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.room===state.room)));
 for(const key of['style','mood','opacity','fold'])document.querySelectorAll('[data-'+key+']').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset[key]===state[key])));
 document.querySelectorAll('[data-card]').forEach(c=>{const on=c.dataset.card===state.family;c.setAttribute('aria-current',String(on));if(on){const cf=c.querySelector('.card-face');cf.style.setProperty('--c',hex());cf.style.setProperty('--img',swatchURL(state.family,state.colorName));}});document.querySelectorAll('[data-pick]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.pick===state.family+'|'+state.colorName)));
 $('fabric-name').textContent=state.family+' · '+state.colorName;$('fold-set').hidden=state.style!=='roman';$('fold-set').classList.toggle('locked',!foldsApply());$('fold-name').textContent=FOLDS[state.fold].label;$('fold-note').textContent=foldsApply()?FOLD_SHORT[state.fold]:'Woven comes in a classic flat fold';
 $('price').textContent=SITE.fromPrice(state.style,state.family)?'From '+SITE.money(SITE.fromPrice(state.style,state.family)):'';
 $('drop-value').textContent=Math.round(state.drop*100)+'% down';const band=mechanism?.state.bandAlignment??state.openness;if(state.style==='zebra'&&document.activeElement!==$('alignment'))$('alignment').value=band*100;$('alignment-value').textContent=band>.8?'Sheer':band<.2?'Closed':'Partly open';
 $('zebra-controls').hidden=state.style!=='zebra';$('opacity-options').hidden=!liningOK();
 $('mechanism-description').textContent=descriptions[state.style];$('selection').textContent=summary();if($('swatch-row'))updatePrice();
 $('lamp-toggle').textContent='Lamp';$('lamp-toggle').setAttribute('aria-pressed',String(state.lamp));$('lamp-hotspot').setAttribute('aria-label',state.lamp?'Turn lamp off':'Turn lamp on');$('lamp-hotspot').setAttribute('aria-pressed',String(state.lamp));$('ceiling-hotspot').setAttribute('aria-pressed',String(state.ceiling));$('ceiling-hotspot').setAttribute('aria-label',state.ceiling?'Turn ceiling light off':'Turn ceiling light on');
 $('inspect-toggle').textContent=state.inspect?'Back to room':'3D';$('inspect-toggle').setAttribute('aria-pressed',String(state.inspect));
 $('play').textContent=state.playing?'Ⅱ Pause movement':'▷ Watch it move';$('play').setAttribute('aria-pressed',String(state.playing));
 $('outside-toggle').textContent=state.breeze?'Outdoor breeze on · Pause':'Outdoor breeze paused · Play';$('outside-toggle').setAttribute('aria-pressed',String(state.breeze));
}
function positionModel(){
 mechanism.root.position.set(0,0,0);mechanism.root.scale.setScalar(1);mechanism.root.rotation.set(0,0,0);
}
const wovenLoading=new Set();
const PATTERNED=new Set(['Hexagon Screen','Geo Screen','Palm Screen']);
function ensureWoven(kind){
 if(!/^(w|r|rp)-/.test(kind)||hasTextureImage(kind)||wovenLoading.has(kind))return;
 wovenLoading.add(kind);const i=new Image();
 i.onload=()=>{registerTextureImage(kind,i);wovenLoading.delete(kind);if(state.fabric===kind)rebuild();};
 i.onerror=()=>wovenLoading.delete(kind);i.src=site((/^w-/.test(kind)?'textures/woven/':'textures/roller/')+kind.replace(/^[a-z]+-/,'')+'.webp');
}
// Valance comes in white, beige or grey: pick the closest to the fabric.
const valanceFor=hx=>{const v=hx.slice(1).match(/../g).map(x=>parseInt(x,16)/255),L=.2126*v[0]+.7152*v[1]+.0722*v[2],warm=v[0]-v[2];return L>.78&&warm<.06?'#F1EFEA':warm>.035&&L>.35?'#D8CAB0':'#A3A4A2';};
const valanceName=hx=>({'#F1EFEA':'White','#D8CAB0':'Beige','#A3A4A2':'Grey'})[valanceFor(hx)];
const shadeColor=()=>/^(w|r|rp)-/.test(state.fabric)&&hasTextureImage(state.fabric)?'#f3efe8':hex();
function rebuild(){
 if(!installation){refresh();return;}
 ensureWoven(state.fabric);
 if(mechanism){scene?.remove(mechanism.root);mechanism.dispose();}
 mechanism=createMechanism({style:state.style,fabric:state.fabric,fold:foldsApply()?state.fold:'flat',color:shadeColor(),valance:state.style==='roller'?valanceFor(hex()):null,width:1.66*winK,height:1.30});
 mechanism.update({drop:actualDrop,openness:actualOpen});scene?.add(mechanism.root);positionModel();lighting();
}
function lighting(){
 if(!mechanism)return;
 const even=state.mood==='evening',afternoon=state.mood==='afternoon',alignment=mechanism.state.bandAlignment??1;
 const wl=fam().weave?state.liner:null;
 const optics=fabricLight(fam(),state,alignment);
 const response=roomResponse({...state,optics,opacity:optics.kind,color:hex(),coverage:mechanism.state.actualDrop,alignment});
 const clothTrans=response.transmission,by=mechanism.state.bottomY??-1.3;
 if(state.style==='zebra')$('alignment-value').textContent=alignment>.8?'Sheer':alignment<.2?'Closed':'Partly open';
 const shadeBottomY=OPEN.y0+(.07-by)/1.38*(OPEN.y1-OPEN.y0);
 roomPlate?.update({...state,tod:state.tod??.5,clothTrans,shadeBottom:shadeBottomY},response,mechanism,optics);
 if(fallback)return;
 {const tod=state.tod??.5,night=Math.min(1,Math.max(0,tod-1)),sun=(tod<1?1:Math.pow(Math.max(0,1-(tod-1)/.85),1.3))*(1-night);
  const g=$('window-glow'),cover=mechanism.state.actualDrop??state.drop,shadeBottom=shadeBottomY;
  g.style.height=((Math.max(shadeBottom,OPEN.y0+6)-OPEN.y0)/1024*100)+'%';
  g.style.opacity=String(Math.min(.95,clothTrans*sun*1.25*Math.min(1,cover*3)*(fam().weave?.25:1)));}
 ceilingLight.intensity=state.ceiling?state.ceilingBrightness*5.5:0;
 scene.environmentIntensity=response.environment;
 ambient.intensity=response.ambient;key.intensity=response.bounce;fill.intensity=response.lampIntensity;
 {const w=response.evening??(even?1:0),lerp=(a,b)=>new THREE.Color(a).lerp(new THREE.Color(b),w);
  ambient.color.copy(lerp('#f6eee0','#b7c8e9'));ambient.groundColor.copy(lerp('#b8b2a7','#50566d'));
  key.color.copy(lerp(afternoon||even?'#fff0dc':'#e4ecf4','#b7c9ee'));}
 $('inspect-stage').style.background=(response.evening??0)>.5?'radial-gradient(ellipse at 40% 35%,#454951,#20252d)':'radial-gradient(ellipse at 40% 35%,#fbf7ef,#e6dccb)';
 key.position.set(-1.5,2.5,3.5);key.target.position.set(0,-.6,0);
 // Lamp sits to the left and below the window head, in front of the fabric.
 // A point source gives a warm left-to-right falloff, not a uniform yellow fill.
 fill.position.set(-1.9,-.60,1.05);
 key.shadow.camera.left=-1.15;key.shadow.camera.right=1.15;key.shadow.camera.top=1.15;key.shadow.camera.bottom=-1.15;key.shadow.camera.near=.05;key.shadow.camera.far=15;key.shadow.camera.updateProjectionMatrix();key.shadow.normalBias=.0015;
 const mats=new Set();mechanism.root.traverse(o=>{if(o.material&&/textile|fabric|Sewn_hems/.test(o.material.name))mats.add(o.material);});
 for(const m of mats){
  if(installation.lightField.backlit)installation.lightField.backlit.value=clothTrans===0?0:1;const LF=installation.lightField;LF.gaps??={value:0};LF.meanLum??={value:.6};LF.backlit??={value:1};
  const day=1-(response.evening||0),woven=!!fam().weave&&/^w-/.test(state.fabric);
  if(woven){
   // Sunlit woven woods glow: light passing through the reeds picks up a deeper, warmer version of their colour.
   const v=hex().slice(1).match(/../g).map(x=>Math.pow(parseInt(x,16)/255,1.7)),mx=Math.max(...v,.05);
   const glow=new THREE.Color(v[0]/mx,v[1]/mx,v[2]/mx).lerp(new THREE.Color('#ffc978'),.3);
   m.emissive.copy(glow);m.emissiveMap=m.map;
   const lum=(()=>{const q=hex().slice(1).match(/../g).map(x=>parseInt(x,16)/255);return .2126*q[0]+.7152*q[1]+.0722*q[2];})();
   m.emissiveIntensity=wl==='dark'?0:day*(wl==='filter'?1.15:1.25)*(.55+.6*lum);
   installation.lightField.gaps.value=wl==='none'?.45:0;installation.lightField.meanLum.value=Math.pow(lum,2.2);
  }else{
   if(installation.lightField.gaps)installation.lightField.gaps.value=0;
   m.emissive.copy(m.color).lerp(new THREE.Color('#ffe9c6'),.24);m.emissiveMap=m.map;m.emissiveIntensity=clothTrans===0?0:response.backscatter;
  }
  if(m.name==='Sewn_hems'){m.emissiveIntensity*=.18;continue;}
  if(!fam().weave){
   // Opaque zebra bands stay opaque as the two sheer sections travel.
   const transmit=state.style==='zebra'?.34:Math.min(1.12,clothTrans*(state.style==='roman'?3:2.1));
   const practical=state.lamp||state.ceiling;
   const sunAngle=.76+.24*Math.min(1,state.tod);
   setDaylight(m,{style:state.style,widthScale:winK,day:state.inspect?0:day*(practical?.65:1),transmit:transmit*sunAngle,coverage:mechanism.state.actualDrop});
  }
  if(state.style!=='zebra'){
   if(fam().weave)prepareClothLighting(m,installation.lightField);
   m.roughness=.98;m.sheen=.28;m.normalScale?.set(/^(reed|w-)/.test(state.fabric)?.9:/^(r|rp)-/.test(state.fabric)?.55:state.fabric==='stripe'?.5:.36,/^(reed|w-)/.test(state.fabric)?.9:/^(r|rp)-/.test(state.fabric)?.55:state.fabric==='stripe'?.5:.36);
   const transparent=response.clothOpacity<1;
   if(m.transparent!==transparent){m.transparent=transparent;m.needsUpdate=true;}
   m.opacity=response.clothOpacity;m.depthWrite=!transparent;
  }
 }
 $('viewport').dataset.daylight=response.daylight.toFixed(4);
}
function size(){
 fitShadeCanvas($('shade-canvas'),$('composition'),windowCorners(curRoom()));
 const host=state.inspect?$('inspect-stage'):$('shade-canvas'),width=host.clientWidth,height=host.clientHeight;
 if(!renderer||!width||!height)return;renderer.setPixelRatio(Math.min(devicePixelRatio*(state.inspect?1:zoom),6));renderer.setSize(width,height,false);inspectCamera.aspect=width/height;inspectCamera.updateProjectionMatrix();
}
function showInspect(value){
 if(fallback)return;
 state.inspect=value;$('viewport').classList.toggle('inspecting',value);$('inspect-stage').hidden=!value;$('inspect-caption').hidden=!value;
 $('zoom-in').disabled=false;
 (value?$('inspect-stage'):$('shade-canvas')).append(renderer.domElement);camera=value?inspectCamera:roomCamera;controls.enabled=value;
 if(value){inspectCamera.position.set(1.55,.05,2.9);controls.target.set(0,-.56,0);controls.update();}positionModel();lighting();size();refresh();renderZoom();
 $('scene-hint').textContent=value?'Turn the window to check the top-jamb mount and clearance from the glass.':'Try the lamp. Change the light. Make it yours.';
}
function renderZoom(){
 const maxX=(zoom-1)*$('viewport').clientWidth/2,maxY=(zoom-1)*$('viewport').clientHeight/2;
 pan.x=THREE.MathUtils.clamp(pan.x,-maxX,maxX);pan.y=THREE.MathUtils.clamp(pan.y,-maxY,maxY);
 $('composition').style.transform=`translate(${pan.x}px,${pan.y}px) scale(${zoom})`;$('composition').style.setProperty('--z',zoom);$('viewport').classList.toggle('zoomed',zoom>1.01);$('zoom-value').value=state.inspect?'3D':Math.round(zoom*100)+'%';
 $('zoom-in').disabled=!state.inspect&&zoom>=Math.max(2.5,Math.min(3.5,1536/$('viewport').clientWidth));
}
function setZoom(next){
 // Do not magnify the fixed room beyond the source image's native CSS resolution.
 const maxZoom=Math.max(2.5,Math.min(3.5,1536/$('viewport').clientWidth));
 zoom=THREE.MathUtils.clamp(next,1,maxZoom);if(zoom===1)pan={x:0,y:0};renderZoom();size();
 $('zoom-in').disabled=zoom>=maxZoom;
 $('zoom-in').title=zoom>=maxZoom?'Room image detail limit — explore the shade in 3D for a closer view':'Zoom in';
 $('scene-hint').textContent=zoom>=maxZoom?'Room image detail limit. Explore the shade in 3D to get closer.':'Try the lamp. Change the light. Make it yours.';
}
function frameLoop(now){
 const dt=Math.min(.04,(now-last)/1000||.016);last=now;
 if(state.playing){playTime+=dt;state.drop=.5-.48*Math.cos(playTime*.95);$('drop').value=state.drop*100;$('drop-value').textContent=Math.round(state.drop*100)+'% down';}
 actualDrop=state.drop;actualOpen=state.openness;
 if(Math.abs(actualDrop-mechanism.state.drop)>.00001||Math.abs(actualOpen-mechanism.state.openness)>.00001){mechanism.update({drop:actualDrop,openness:actualOpen,time:now/1000});lighting();}
 installation.update?.({...state,time:now/1000});placeHandle();if(state.inspect)controls.update();renderer?.render(scene,camera);frame=requestAnimationFrame(frameLoop);
}
function summary(){const st=fam().weave?'Woven':CATALOG[state.style].label,fold=foldsApply()&&state.fold!=='flat'?FOLDS[state.fold].label.toLowerCase()+' ':'';return `${fold}${state.family} ${st} in ${state.colorName}`+(liningOK()&&state.opacity==='blackout'?' with room-darkening lining':'')+(linerName()?' with '+linerName():'');}
function lookQuery(){const q=new URLSearchParams({room:state.room,s:state.style,f:state.family,c:state.colorName});if(foldsApply())q.set('r',state.fold);if(fam().weave&&state.liner!=='none')q.set('l',state.liner);else if(state.opacity==='blackout'&&state.style==='roman')q.set('l','dark');return q;}
function lookURL(){return location.origin+location.pathname+'?'+lookQuery();}
let ref='';try{ref=new URLSearchParams(location.search).get('ref')||sessionStorage.getItem('tl-ref')||'';if(!/^[\w.-]{1,30}$/.test(ref))ref='';if(ref)sessionStorage.setItem('tl-ref',ref);}catch{}
let mount='Inside';
function sizeInfo(){const w=SITE.parseInches($('size-w').value),h=SITE.parseInches($('size-h').value);const ok=!!(w&&h);
 const q=ok?SITE.quote({style:state.style,family:state.family,width:w,height:h,lining:liningOK()&&state.opacity==='blackout',liner:fam().weave?state.liner:''}):{price:null};
 return{w,h,ok,bad:w===null||h===null,price:q.price,estimate:!!q.estimate,outOfRange:!!q.outOfRange,text:ok?`${SITE.formatInches(w)} wide x ${SITE.formatInches(h)} high`:''};}
function updatePrice(){const out=$('price-out');const z=sizeInfo();
 if(out){if(z.price)out.innerHTML=`<b>${SITE.money(z.price)}</b>${z.estimate?' <span class="est">estimate</span>':''} <span>${SITE.PRICE_HOLD_NOTE||''}</span>`;
  else if(z.bad)out.textContent='Check the size: use inches, like 34 3/8.';
  else if(z.outOfRange)out.textContent=SITE.OUT_OF_RANGE_NOTE||'For this size, text a designer for your price.';
  else out.textContent='';}
 updatePick();}
/* ---------- Simple picker: style chips, one row of swatches, one action ---------- */
const chipOf=()=>state.style==='roman'&&fam().weave?'woven':state.style;
// Woven: see-through by default; a light-filtering liner stops the view, a blackout liner stops the light.
const LINER_LIGHT={none:'sheer',filter:'filtering',dark:'blackout'},LIGHT_LINER={sheer:'none',filtering:'filter',blackout:'dark'};
const famLight=lightClass;
const lightOf=()=>fam().weave?LINER_LIGHT[state.liner]||'sheer':famLight(fam());
const linerName=()=>fam().weave?{none:'',filter:'light-filtering liner',dark:'blackout liner'}[state.liner]||'':'';
const typeFams=(chip,light)=>{const style=chip==='woven'?'roman':chip;return CATALOG[style].families.filter(x=>(chip==='woven'?x.weave:!x.weave)&&(light==null||famLight(x)===light));};
const slugify=v=>v.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
const tileURL=(f,c)=>SWATCH[f+'|'+c]?site('swatches/'+SWATCH[f+'|'+c]+'.webp'):'';
// Dana's pick for each room: type, light, fabric, color.
const RECS={'living-room':{text:'a <b>Roman in Raw Linen</b> for living rooms',chip:'roman',f:'Raw Linen',c:'Flax'},
 mine:{text:'a <b>Roman in Raw Linen</b> for your room',chip:'roman',f:'Raw Linen',c:'Flax'},
 bedroom:{text:'a <b>blackout Roller</b> for bedrooms',chip:'roller',f:'Canvas',c:'Alabaster'},
 nursery:{text:'a <b>blackout Roller</b> for nurseries',chip:'roller',f:'Matte',c:'White'},
 kitchen:{text:'a <b>Woven</b> shade for kitchens',chip:'woven',f:'Grasscloth',c:'Warm Tan'},
 'home-office':{text:'a <b>solar screen Roller</b> for home offices',chip:'roller',f:'Clear View',c:'Pure White'},
 bathroom:{text:'a <b>blackout Roller</b> for bathroom privacy',chip:'roller',f:'Canvas',c:'Alabaster'},
 'dining-room':{text:'a <b>Roman</b> for dining rooms',chip:'roman',f:'Raw Linen',c:'Cream'}};
function setLook(chip,family,color){const style=chip==='woven'?'roman':chip;state.style=style;state.family=family;state.colorName=color;syncFamily(true);renderOptions();rebuild();lighting();refresh();document.body.classList.add('designed');}
function updatePick(){
 const f=fam(),c=col(),chip=chipOf(),light=lightOf();
 document.querySelectorAll('[data-chip]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.chip===chip)));
 const hasBo=typeFams(chip,'blackout').length>0,has=l=>typeFams(chip,l).length>0;
 const wv=chip==='woven';document.querySelectorAll('[data-light]').forEach(b=>{b.setAttribute('aria-pressed',String(b.dataset.light===light));b.hidden=wv?b.dataset.light==='screen':!has(b.dataset.light);b.textContent=wv?{sheer:'No liner',filtering:'Light filtering',blackout:'Blackout'}[b.dataset.light]:{sheer:'Sheer',filtering:'Light filtering',screen:'Solar screen',blackout:'Blackout'}[b.dataset.light];});
 $('pick-fabric').textContent=f.name;$('pick-color').textContent=c.name;
 const row=$('swatch-row'),fams=typeFams(chip,wv?null:light),key=chip+'|'+(wv?'':light);
 if(row.dataset.key!==key){row.dataset.key=key;row.innerHTML=fams.map(x=>x.colors.map(cc=>{const u=tileURL(x.name,cc.name);return `<button type="button" data-pick="${x.name}|${cc.name}" aria-label="${x.name} in ${cc.name}" title="${x.name} · ${cc.name}" style="background-color:${cc.hex}">${u?`<img src="${u}" alt="" loading="lazy" decoding="async">`:''}</button>`;}).join('')).join('');}
 row.querySelectorAll('[data-pick]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.pick===f.name+'|'+c.name)));
 const z=sizeInfo(),label=chip==='woven'?'Woven':CATALOG[state.style].label,name=`${f.name} ${label} in ${c.name}`+(linerName()?`, ${linerName()}`:'')+(state.style==='roller'?`, ${valanceName(c.hex).toLowerCase()} valance`:'');
 const from=SITE.fromPrice(state.style,f.name);
 $('cta-sub').textContent=name+(z.price?` · ${SITE.money(z.price)}${z.estimate?' est.':''}`:from?` · from ${SITE.money(from)}`:'');
 $('size-open').textContent=z.price?`${z.text.replace(' wide x ',' × ').replace(' high','')} · ${SITE.money(z.price)} · edit size`:'Add your window size';
 $('sz-prod').textContent=name;$('sz-dot').style.background=c.hex;
 $('sz-price-num').textContent=z.price?SITE.money(z.price)+(z.estimate?'*':''):'—';
 $('sz-cta-sub').textContent=z.price?`${z.text.replace(' wide x ',' × ').replace(' high','').replace(/"/g,'')} · ${SITE.money(z.price)}`:'Add your size to see your price';
 const rn=curRoom();if(rn)$('room-name').textContent=rn.label;
 if(state.room!=='mine'&&$('rec').classList.contains('dana-picks')){$('rec').classList.remove('dana-picks');document.querySelector('.dp-strip')?.remove();}
 if(DANA_PICKS&&state.room==='mine'){
  const box=$('rec');if(!box.classList.contains('dana-picks')){box.classList.add('dana-picks');$('rec-apply').hidden=true;
   const strip=document.createElement('div');strip.className='dp-strip';strip.innerHTML=DANA_PICKS.map((p,i)=>`<button type="button" data-dpick="${i}"><b>${DANA_SLOTS[i]||'Pick '+(i+1)}</b><span>${p.f} ${p.chip==='woven'?'Woven':(CATALOG[p.chip]?.label||p.chip)}</span></button>`).join('');box.after(strip);}
  const cur=DANA_PICKS.findIndex(p=>p.chip===chip&&p.f===f.name&&p.c===c.name);
  document.querySelectorAll('[data-dpick]').forEach(b=>b.setAttribute('aria-pressed',String(+b.dataset.dpick===cur)));
  const p=DANA_PICKS[cur];const esc=t=>t.replace(/[<>&]/g,'');$('rec-text').innerHTML=(p?`<b>${DANA_SLOTS[cur]}.</b> ${esc(p.reason)}`:`Dana picked 3 shades for your room. Tap one to see it on your window.`)+(DANA_NOTE?`<br><small>${esc(DANA_NOTE)}</small>`:'');
 }else if(state.room==='mine'){
 $('rec-text').innerHTML='Text Dana this photo and she\'ll pick shades that fit this exact opening.';const ap=$('rec-apply');ap.textContent='Text Dana';ap.removeAttribute('aria-pressed');
 }else{
 const rec=RECS[state.room]||RECS['living-room'];
 $('rec-apply').hidden=false;
 const advice=roomAdvice(f,state);
 if(advice)$('rec-text').textContent=advice;
 else $('rec-text').innerHTML=`Dana recommends ${rec.text}`;
 const applied=chip===rec.chip&&f.name===rec.f;const ap=$('rec-apply');ap.setAttribute('aria-pressed',String(applied));ap.textContent=applied?'Applied':'Apply';}
}
document.addEventListener('click',e=>{
 const ch=e.target.closest('[data-chip]');
 if(ch){const k=ch.dataset.chip,list=typeFams(k,k==='woven'?null:lightOf()),fams=list.length?list:typeFams(k,'filtering');setLook(k,fams[0].name,fams[0].colors[0].name);engaged('pick:'+k);return;}
 const li=e.target.closest('[data-light]');
 if(li&&chipOf()==='woven'){state.liner=LIGHT_LINER[li.dataset.light]||'none';engaged('pick:liner-'+state.liner);lighting();refresh();return;}
 if(li){const fams=typeFams(chipOf(),li.dataset.light);if(fams.length){setLook(chipOf(),fams[0].name,fams[0].colors[0].name);engaged('pick:'+li.dataset.light);}return;}
 const dp=e.target.closest('[data-dpick]');if(dp&&DANA_PICKS){const p=DANA_PICKS[+dp.dataset.dpick];if(p){setLook(p.chip,p.f,p.c);engaged('pick:dana-'+dp.dataset.dpick);}return;}
 if(e.target.closest('#rec-apply')&&state.room==='mine'&&!DANA_PICKS){engaged('pick:rec-text');location.href=smsHref(DANA_SMS,"Hi Dana! I'm sending a photo of my window.");return;}
 if(e.target.closest('#rec-apply')){const rec=RECS[state.room]||RECS['living-room'];setLook(rec.chip,rec.f,rec.c);engaged('pick:rec');return;}
});
/* Room menu on the room name */
{const btn=$('room-btn'),menu=$('room-menu');
 menu.innerHTML=`<li><a class="own-win" href="../try-your-window/">Your own window →</a></li>`+ROOMS.map(r=>`<li><button type="button" role="option" data-room-pick="${r.id}">${r.label}</button></li>`).join('');
 const setOpen=o=>{menu.hidden=!o;btn.setAttribute('aria-expanded',String(o));};
 btn.addEventListener('click',e=>{e.stopPropagation();setOpen(menu.hidden);});
 menu.addEventListener('click',e=>{const b=e.target.closest('[data-room-pick]');if(!b)return;setOpen(false);document.querySelector(`#room-choices [data-room="${b.dataset.roomPick}"]`)?.click();});
 document.addEventListener('click',e=>{if(!menu.hidden&&!e.target.closest('.tb-left'))setOpen(false);});
 document.addEventListener('keydown',e=>{if(e.key==='Escape')setOpen(false);});}
/* Day to night slider: 0 = morning, 50 = midday-afternoon, 100 = night */
$('dtn').addEventListener('input',e=>{setTod(Number(e.target.value)/50);engaged('day');});
{const sheet=$('size-sheet');let last=null;
 const open=()=>{last=document.activeElement;sheet.hidden=false;$('size-w').focus();};
 const close=()=>{sheet.hidden=true;updatePick();last?.focus();};
 $('size-open').addEventListener('click',open);$('size-close').addEventListener('click',close);
 sheet.addEventListener('click',e=>{if(e.target===sheet)close();});
 document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!sheet.hidden)close();});
 sheet.addEventListener('click',e=>{const m=e.target.closest('[data-mount]');if(!m)return;mount=m.dataset.mount;sheet.querySelectorAll('[data-mount]').forEach(b=>b.setAttribute('aria-pressed',String(b===m)));updatePick();});
 $('sz-help-link').addEventListener('click',e=>{e.preventDefault();location.href=smsHref(SITE.DANA_SMS||DANA_SMS,`Hi Dana! Can you walk me through measuring my window for the ${fam().name} ${chipOf()==='woven'?'Woven':CATALOG[state.style].label}?`);});}
function setupLead(){const form=$('lead-form');if(!form||!SITE.LEAD_FORM_URL)return;form.hidden=false;
 form.addEventListener('submit',async e=>{e.preventDefault();const st=$('lead-status'),phone=form.phone.value.replace(/[^\d+]/g,'');
  if(phone.replace(/\D/g,'').length<10){st.textContent='Please enter a 10-digit mobile number.';return;}
  if(!form.consent.checked){st.textContent='Please check the box so we can text you.';return;}
  st.textContent='Sending…';
  try{const r=await fetch(SITE.LEAD_FORM_URL,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({phone,consent:true,consentText:$('lead-consent-text').textContent.trim(),context:'studio:'+designCode(lookQuery())+' '+summary()+(sizeInfo().ok?' '+sizeInfo().text:''),page:lookURL(),ts:new Date().toISOString()})});if(!r.ok)throw 0;st.textContent="Thanks! We'll text you shortly.";}catch{st.textContent="That didn't go through. Please text a designer instead.";}});}
for(const id of['size-w','size-h'])$(id).addEventListener('input',updatePrice);
function textDana(kind){
 const room=curRoom().label.toLowerCase(),tag=ref?` (via ${ref})`:'';const z=sizeInfo(),sz=z.ok?` Window: ${z.text}, ${mount.toLowerCase()} mount.`+(z.price?` Shown price ${SITE.money(z.price)}${z.estimate?' (estimate)':''}.`:''):'';
 if(kind==='self'){location.href=(b=>`sms:${/iPhone|iPad|Macintosh/i.test(navigator.userAgent)?'&':'?'}body=${encodeURIComponent(b)}`)(`My Hello Shade design for the ${room}: ${summary()}. ${lookURL()}`);return;}
 const code=designCode(lookQuery());
 const body=kind==='kit'?`Hi Dana! Can I get samples? I'm leaning toward ${summary()} (${code}) for my ${room}. ${lookURL()}`:`Hi Dana! Here's my design for my ${room}: ${summary()} (${code}).${sz} ${z.price?'I\'d like to order.':'Can you help me measure and price it?'} ${lookURL()}`;
 location.href=smsHref(SITE.DANA_SMS||DANA_SMS,body+tag);
}
document.querySelectorAll('[data-text]').forEach(b=>b.addEventListener('click',()=>textDana(b.dataset.text)));
{const q=new URLSearchParams(location.search);
 if(CATALOG[q.get('s')])state.style=q.get('s');
 if(CATALOG[state.style].families.some(f=>f.name===q.get('f')))state.family=q.get('f');else if(q.get('s'))state.family=CATALOG[state.style].families[0].name;
 if(q.get('c'))state.colorName=q.get('c');if(FOLDS[q.get('r')])state.fold=q.get('r');if(q.get('l')==='dark'){state.opacity='blackout';state.liner='dark';}if(q.get('l')==='filter')state.liner='filter';
 if(ROOMS.some(r=>r.id===q.get('room'))||q.get('room')==='mine')state.room=q.get('room');
 syncFamily();renderOptions();}
const yieldUI=()=>new Promise(r=>setTimeout(r,0));
// Compile and first-use one material's shader program at a time, yielding between them, so a tap
// can be handled while the 3D scene warms up (one long compile per frame instead of one giant task).
async function warmShaders(){
 // Where the browser compiles shaders off-thread (KHR_parallel_shader_compile), let it finish without blocking.
 try{if(renderer.extensions.has('KHR_parallel_shader_compile'))await renderer.compileAsync(scene,camera);}catch{}
 const meshes=[];scene.traverse(o=>{if(o.isMesh||o.isLine||o.isPoints)meshes.push(o);});
 const vis=new Map(meshes.map(m=>[m,m.visible])),groups=new Map();
 for(const m of meshes){if(!vis.get(m))continue;const mats=Array.isArray(m.material)?m.material:[m.material];const k=mats.map(x=>x.type+(x.map?'m':'')+(x.normalMap?'n':'')+(x.transparent?'t':'')+(x.side)).join('|');if(!groups.has(k))groups.set(k,[]);groups.get(k).push(m);}
 // Warm-up draws go to a 1x1 viewport with the shadow pass skipped: they only need to compile and
 // first-use each program, not paint, so they cost almost no GPU time.
 const shadow=renderer.shadowMap.autoUpdate,vp=renderer.getViewport(new THREE.Vector4()),sc=renderer.getScissorTest();
 renderer.shadowMap.autoUpdate=false;renderer.shadowMap.needsUpdate=false;renderer.setViewport(0,0,1,1);
 for(const group of groups.values()){
  for(const m of meshes)m.visible=false;for(const m of group)m.visible=true;
  try{renderer.render(scene,camera);}catch(e){}
  await yieldUI();
 }
 for(const m of meshes)m.visible=vis.get(m);renderer.setViewport(vp);renderer.setScissorTest(sc);renderer.shadowMap.autoUpdate=shadow;renderer.shadowMap.needsUpdate=true;
}
async function start3D(){try{
 await yieldUI();
 configureTextureImages(Object.fromEntries(await Promise.all(['linen'].map(loadImage))));
 const probe=document.createElement('canvas');
 if(!probe.getContext('webgl2',{alpha:true,antialias:true,powerPreference:'high-performance'})){
  fallback=true;
  await myRoomReady;if(state.room==='mine'&&!myRoom)state.room='living-room';addMyRoomButton();
  roomPlate=createFallback($('room-plate'));
  const room=curRoom();await roomPlate.load(room);
  installation={setWindow:aspectFactor,setExterior(){}};
  $('inspect-toggle').hidden=true;$('window-glow').hidden=true;
  applyWindow(room);setRoomHotspot(room);if(!mechanism)rebuild();lighting();refresh();frameWindow(room);
  $('loading').remove();frame=requestAnimationFrame(frameLoop);return;
 }
 scene=new THREE.Scene();renderer=new THREE.WebGLRenderer({canvas:probe,alpha:true,antialias:true,powerPreference:'high-performance'});renderer.setPixelRatio(Math.min(devicePixelRatio,2));renderer.setClearColor(0x000000,0);renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=1.12;renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFSoftShadowMap;
 $('shade-canvas').append(renderer.domElement);renderer.domElement.setAttribute('aria-label','Moving three-dimensional shade');
 await yieldUI();
 roomPlate=createRoomPlateRenderer($('room-plate'));
 await myRoomReady;if(state.room==='mine'&&!myRoom)state.room='living-room';addMyRoomButton();
 const startRoom=curRoom();const firstTexture=await roomPlate.load(startRoom);
 await yieldUI();
 installation=await createRoomInstallation(firstTexture);scene.add(installation.group);roomCamera=installation.camera;camera=roomCamera;applyWindow(startRoom);
 inspectCamera=new THREE.PerspectiveCamera(39,1,.01,40);controls=new OrbitControls(inspectCamera,renderer.domElement);controls.enableDamping=true;controls.enablePan=false;controls.minDistance=1.4;controls.maxDistance=5;controls.enabled=false;
 await yieldUI();
 const pmrem=new THREE.PMREMGenerator(renderer);environment=pmrem.fromScene(new RoomEnvironment(),.04);scene.environment=environment.texture;pmrem.dispose();
 await yieldUI();
 ambient=new THREE.HemisphereLight('#fff2d9','#8f7659',.85);scene.add(ambient);
 key=new THREE.DirectionalLight('#ffe6bf',2.8);key.castShadow=true;key.shadow.mapSize.set(2048,2048);key.shadow.bias=-.00003;scene.add(key,key.target);
 fill=new THREE.PointLight('#ffe3be',5.8,0,2);fill.castShadow=true;fill.shadow.mapSize.set(1024,1024);fill.shadow.camera.near=.1;fill.shadow.camera.far=8;fill.shadow.normalBias=.01;fill.shadow.bias=-.0004;scene.add(fill);
 ceilingLight=new THREE.PointLight('#fff0d8',0,0,2);ceilingLight.position.set(0,.75,1.1);scene.add(ceilingLight);
 await yieldUI();
 // Build the fabric texture and its normal map in their own task, then the shade geometry in the next.
 {const tex=clothTexture(state.fabric==='reed'?'reed':state.fabric);normalFromHeight(tex);}
 await yieldUI();
 // First build, split across tasks (rebuild() does the same steps in one go for later changes).
 ensureWoven(state.fabric);mechanism=createMechanism({style:state.style,fabric:state.fabric,fold:foldsApply()?state.fold:'flat',color:shadeColor(),valance:state.style==='roller'?valanceFor(hex()):null,width:1.66*winK,height:1.30});
 await yieldUI();
 mechanism.update({drop:actualDrop,openness:actualOpen});scene?.add(mechanism.root);positionModel();
 await yieldUI();
 lighting();
 await yieldUI();
 await warmShaders();
 await yieldUI();
 const ro=new ResizeObserver(()=>{size();renderZoom();});ro.observe($('viewport'));size();refresh();setRoomHotspot(startRoom);frameWindow(startRoom);$('loading').remove();frame=requestAnimationFrame(frameLoop);
}catch(error){$('loading').textContent='The shade viewer could not load. Please refresh or try a current browser.';console.error(error);}}
start3D();
document.addEventListener('click',e=>{
 const b=e.target.closest('[data-style],[data-family],[data-pick],[data-fold],[data-mood],[data-opacity]');if(!b)return;
 const d=b.dataset;
 if(d.style){state.style=d.style;state.family=CATALOG[d.style].families[0].name;syncFamily(true);renderOptions();rebuild();}
 else if(d.family){const ch=d.family!==state.family;state.family=d.family;syncFamily(ch);renderOptions();rebuild();}
 else if(d.pick){const [f,c]=d.pick.split('|');const changed=f!==state.family;state.family=f;state.colorName=c;syncFamily(changed);if(changed||fam().weave||state.style==='roller'){rebuild();}else mechanism?.update({color:hex()});}
 else if(d.fold){state.fold=d.fold;rebuild();}
 else if(d.mood)state.mood=d.mood;
 else if(d.opacity)state.opacity=d.opacity;
 lighting();refresh();
});

$('drop').addEventListener('input',e=>{state.drop=Number(e.target.value)/100;state.playing=false;actualDrop=state.drop;mechanism?.update({drop:actualDrop});lighting();refresh();});
$('alignment').addEventListener('input',e=>{state.openness=Number(e.target.value)/100;state.playing=false;actualDrop=state.drop;actualOpen=state.openness;mechanism?.update({drop:actualDrop,openness:actualOpen,align:true});lighting();refresh();});
for(const id of['lamp-toggle','lamp-hotspot'])$(id).addEventListener('click',()=>{state.lamp=!state.lamp;state.lampFade=1;engaged('lamp');lighting();refresh();});
$('outside-toggle').addEventListener('click',()=>{state.breeze=!state.breeze;refresh();});
for(const id of['ceiling-toggle','ceiling-hotspot'])$(id).addEventListener('click',()=>{state.ceiling=!state.ceiling;engaged('ceiling');lighting();refresh();});
$('ceiling-brightness').addEventListener('input',e=>{state.ceilingBrightness=Number(e.target.value)/100;lighting();refresh();});
function setRoomHotspot(room){
 const place=(el,x,y)=>{el.style.left=(x/1536*100)+'%';el.style.top=(y/1024*100)+'%';};
 const lit=!!room.lamp;for(const id of['lamp-hotspot','lamp-toggle'])$(id).hidden=!lit;for(const id of['ceiling-hotspot','ceiling-toggle'])$(id).hidden=!room.fixture;
 if(!lit)state.lamp=false;if(!room.fixture)state.ceiling=false;
 if(room.lamp)place($('lamp-hotspot'),...room.lamp);if(room.fixture)place($('ceiling-hotspot'),room.fixture[0],room.fixture[1]);
 $('room-description').textContent=room.note;
}
requestAnimationFrame(()=>document.querySelector('.rooms [aria-pressed=true]')?.scrollIntoView({inline:'center',block:'nearest'}));
function roomButton(room,first){
 const b=document.createElement('button');b.innerHTML=`<span class="thumb" style="background-image:url(${room.src||site('rooms/frontal-v2/'+room.id+'.webp')})"></span><span>${room.label}</span>`;b.dataset.room=room.id;b.setAttribute('aria-pressed',String(room.id===state.room));first?$('room-choices').prepend(b):$('room-choices').append(b);
 b.addEventListener('click',async()=>{
  if(!roomPlate||!installation){state.room=room.id;const l=$('loading');if(l)l.style.backgroundImage=`url(${room.src||site('rooms/frontal-v2/'+room.id+'.webp')})`;refresh();return;}
  const ticket=++roomRequest;$('room-status').textContent='Opening '+room.label.toLowerCase()+'…';$('viewport').setAttribute('aria-busy','true');
  try{
   const texture=await roomPlate.load(room);if(ticket!==roomRequest||!texture)return;
   installation.setExterior(texture);state.room=room.id;applyWindow(room);setRoomHotspot(room);lighting();refresh();$('room-status').textContent='';
  }catch(error){if(ticket===roomRequest)$('room-status').textContent='This room could not load. Tap its name to retry.';console.error(error);}
  finally{if(ticket===roomRequest)$('viewport').setAttribute('aria-busy','false');}
 });
}
for(const room of ROOMS)roomButton(room);
function addMyRoomButton(){
 if(!myRoom||document.querySelector('[data-room="mine"]'))return;roomButton(myRoom,true);
 const li=document.createElement('li');li.innerHTML='<button type="button" role="option" data-room-pick="mine">Your room</button>';$('room-menu').children[0].after(li);
}
myRoomReady.then(addMyRoomButton);
$('inspect-toggle').addEventListener('click',()=>showInspect(!state.inspect));
$('play').addEventListener('click',()=>{state.playing=!state.playing;playTime=Math.acos(THREE.MathUtils.clamp((.5-state.drop)/.48,-1,1))/.95;refresh();});
function inspectZoom(factor){inspectCamera.position.sub(controls.target).multiplyScalar(factor).add(controls.target);controls.update();}
$('zoom-in').addEventListener('click',()=>state.inspect?inspectZoom(.85):setZoom(zoom+.3));
$('zoom-out').addEventListener('click',()=>state.inspect?inspectZoom(1.15):setZoom(zoom-.3));
$('window-zoom').addEventListener('click',()=>{if(state.inspect)showInspect(false);setZoom(2.5);pan={x:0,y:.16*$('viewport').clientHeight*zoom};renderZoom();});
$('reset-view').addEventListener('click',()=>{if(state.inspect)showInspect(false);setZoom(1);});
const pointers=new Map();let pinchStart=null;
$('viewport').addEventListener('pointerdown',e=>{if(state.inspect||e.target.closest('button'))return;pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});if(pointers.size===2){const p=[...pointers.values()];pinchStart={distance:Math.hypot(p[1].x-p[0].x,p[1].y-p[0].y),zoom};}else if(zoom>1){drag={x:e.clientX,y:e.clientY,pan:{...pan}};$('viewport').setPointerCapture(e.pointerId);$('viewport').classList.add('dragging');}});
$('viewport').addEventListener('pointermove',e=>{if(state.inspect)return;if(pointers.has(e.pointerId))pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});if(pointers.size===2&&pinchStart){const p=[...pointers.values()];setZoom(pinchStart.zoom*Math.hypot(p[1].x-p[0].x,p[1].y-p[0].y)/pinchStart.distance);}else if(drag){pan={x:drag.pan.x+e.clientX-drag.x,y:drag.pan.y+e.clientY-drag.y};renderZoom();}});
for(const type of['pointerup','pointercancel'])$('viewport').addEventListener(type,e=>{pointers.delete(e.pointerId);drag=null;pinchStart=null;$('viewport').classList.remove('dragging');});
$('viewport').addEventListener('wheel',e=>{if(state.inspect)return;if(e.ctrlKey||zoom>1){e.preventDefault();setZoom(zoom-e.deltaY*.003);}},{passive:false});
$('viewport').addEventListener('keydown',e=>{if(e.key==='+'||e.key==='=')setZoom(zoom+.25);if(e.key==='-')setZoom(zoom-.25);if(e.key==='Escape'){if(state.inspect)showInspect(false);setZoom(1);}});
document.addEventListener('visibilitychange',()=>{cancelAnimationFrame(frame);if(!document.hidden&&mechanism){last=performance.now();frame=requestAnimationFrame(frameLoop);}});


/* ---------- Direct manipulation ---------- */
let OPEN={x0:504,x1:1040,y0:154,y1:535};const SPAN=1.38;
const BOTTOM={roller:[.006,1.30],roman:[.15,1.30],zebra:[.063,1.30]};
function placeHandle(){if(!mechanism)return;const y=mechanism.state.bottomY??-1.3,my=OPEN.y0+(.07-y)/SPAN*(OPEN.y1-OPEN.y0);
 const h=$('shade-handle');h.style.top=(Math.min(my,OPEN.y1-6)/1024*100)+'%';h.style.left=((OPEN.x0+OPEN.x1)/2/1536*100)+'%';}
function setDropFromY(clientY){const r=$('composition').getBoundingClientRect(),my=(clientY-r.top)/r.height*1024;
 const bottom=(my-OPEN.y0)/(OPEN.y1-OPEN.y0)*SPAN-.07,[b0,b1]=BOTTOM[state.style];
 state.drop=THREE.MathUtils.clamp((bottom-b0)/(b1-b0),0,1);state.playing=false;$('drop').value=state.drop*100;refresh();}
{const grab=$('shade-grab'),handle=$('shade-handle');let active=null;
 placeGrab();
 for(const el of[grab,handle]){
  el.addEventListener('pointerdown',e=>{if(state.inspect||active!==null)return;e.preventDefault();e.stopPropagation();active=e.pointerId;el.setPointerCapture(e.pointerId);document.body.classList.add('dragging-shade');setDropFromY(e.clientY);engaged('drag');});
  el.addEventListener('pointermove',e=>{if(e.pointerId!==active)return;e.stopPropagation();setDropFromY(e.clientY);});
  for(const t of['pointerup','pointercancel'])el.addEventListener(t,e=>{if(e.pointerId!==active)return;e.stopPropagation();active=null;document.body.classList.remove('dragging-shade');});
 }
 handle.addEventListener('keydown',e=>{if(e.key==='ArrowUp'||e.key==='ArrowDown'){e.preventDefault();state.drop=THREE.MathUtils.clamp(state.drop+(e.key==='ArrowDown'?.05:-.05),0,1);$('drop').value=state.drop*100;refresh();engaged('drag');}});
}
/* Swipe the room left/right to change rooms */
{let start=null;const vp=$('viewport');
 vp.addEventListener('pointerdown',e=>{start=(state.inspect||zoom>1.01||e.target.closest('button,.ov'))?null:{x:e.clientX,y:e.clientY,t:performance.now()};});
 vp.addEventListener('pointerup',e=>{if(!start)return;const dx=e.clientX-start.x,dy=e.clientY-start.y;const quick=performance.now()-start.t<700;start=null;
  if(quick&&Math.abs(dx)>55&&Math.abs(dy)<45){const i=ROOMS.findIndex(r=>r.id===state.room),n=ROOMS[(i+(dx<0?1:-1)+ROOMS.length)%ROOMS.length];document.querySelector(`[data-room="${n.id}"]`).click();engaged('swipe');}});
 vp.addEventListener('pointercancel',()=>{start=null;});}
/* Keep the selected room chip in view */
document.addEventListener('click',e=>{const b=e.target.closest('[data-room]');if(b)b.scrollIntoView({behavior:'smooth',inline:'center',block:'nearest'});});
/* Coach marks fade after the visitor interacts; Dana responds to what they do */
const touched=new Set();
{const hide=()=>{const el=document.getElementById('intro-line');if(el)el.classList.add('gone');};['pointerdown','keydown','wheel'].forEach(t=>addEventListener(t,hide,{once:true,passive:true}));}
function engaged(kind){touched.add(kind);if(kind==='swipe')document.body.classList.add('swiped');if(kind==='drag')document.body.classList.add('dragged');if(kind==='lamp'||kind==='ceiling')document.body.classList.add('lit');danaSays();}
function danaSays(){const room=curRoom().label.toLowerCase();
 const lines=[`<strong>Dana</strong> · Ooh, ${state.family} in ${state.colorName} would be lovely in a ${room}. Text me a photo of your window and I'll show you.`,
  `<strong>Dana</strong> · Measure with me by text and your fit is guaranteed.`,
  `<strong>Dana</strong> · Want to feel it first? I'll mail you samples: up to 5 fabrics for $10, and the $10 comes off your order.`];
 const i=Math.min(lines.length-1,Math.floor((touched.size-1)/3));}
let toastTimer;function toast(html){$('dana-line').innerHTML=html;$('dana').classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('dana').classList.remove('show'),6500);}
$('dana').addEventListener('click',()=>$('dana').classList.remove('show'));
document.addEventListener('click',e=>{const pk=e.target.closest('[data-family],[data-pick],[data-style],[data-fold]');if(pk)engaged('pick:'+(pk.dataset.pick||pk.dataset.family||pk.dataset.style||pk.dataset.fold));});
/* Share the look (spouse approval is a real step) */
$('share-look')?.addEventListener('click',async()=>{const url=lookURL(),text=`What do you think of this for our ${curRoom().label.toLowerCase()}? ${summary()}`;
 try{if(navigator.share){await navigator.share({title:'Hello Shade',text,url});return;}await navigator.clipboard.writeText(text+' '+url);toast('<strong>Link copied</strong> · send it to whoever gets a vote.');}catch{}});
/* Intro: the shade lowers itself once so visitors see it's alive */
(function intro(){if(reduced||new URLSearchParams(location.search).has('s'))return;const target=state.drop,t0=performance.now()+700;state.drop=.04;
 const step=now=>{if(document.body.classList.contains('dragged'))return;const k=Math.min(1,Math.max(0,(now-t0)/1400)),e=1-Math.pow(1-k,3);state.drop=.04+(target-.04)*e;$('drop').value=state.drop*100;if(mechanism)refresh();if(k<1)requestAnimationFrame(step);};requestAnimationFrame(step);})();


/* ---------- Guided steps ---------- */
function goStep(name){const sb=document.querySelector('.step-body');sb.dataset.show=name;sb.scrollTop=0;document.querySelectorAll('[data-step]').forEach(x=>x.setAttribute('aria-selected',String(x.dataset.step===name)));document.querySelector('.panel').dataset.current=name;}
document.querySelectorAll('[data-step]').forEach(t=>t.addEventListener('click',()=>goStep(t.dataset.step)));
document.querySelectorAll('[data-goto]').forEach(t=>t.addEventListener('click',()=>goStep(t.dataset.goto)));
document.addEventListener('click',e=>{
 if(e.target.closest('#room-choices [data-room]'))setTimeout(()=>goStep('style'),450);
 const st=e.target.closest('.style-tiles [data-style]');if(st&&st.dataset.style==='roller')setTimeout(()=>goStep('fabric'),450);
 const bd=e.target.closest('[data-bands]');if(bd){const a=$('alignment');a.value=bd.dataset.bands;a.dispatchEvent(new Event('input'));document.querySelectorAll('[data-bands]').forEach(x=>x.setAttribute('aria-pressed',String(x===bd)));}
 if(e.target.closest('[data-pick],[data-family]'))document.body.classList.add('designed');
});
goStep('fabric');
/* Day / Night: night shows privacy and the room lit from inside */
const PHASES=['Morning','Midday','Evening','Night'];let dayAnim=null;
function setTod(t){$('dtn').value=String(t*50);state.tod=t;state.mood=t<.5?'morning':t<1.5?'afternoon':'evening';state.lamp=t>1.15&&!!curRoom()?.lamp;state.lampFade=Math.min(1,Math.max(0,(t-1.15)/.55));const i=t<.45?0:t<1.2?1:t<1.85?2:3;$('day-label').textContent=PHASES[i];lighting();refresh();}
$('play-day').addEventListener('click',()=>{if(dayAnim)return;const from=(state.tod??1)>1.9?2:0,to=from===0?2:1,t0=performance.now(),dur=from===0?1500:700;
 $('play-day').classList.add('playing');engaged('day');
 const step=now=>{const k=Math.min(1,(now-t0)/dur),e=k<.5?2*k*k:1-Math.pow(-2*k+2,2)/2;setTod(from+(to-from)*e);
  if(k<1)dayAnim=requestAnimationFrame(step);else{dayAnim=null;$('play-day').classList.remove('playing');$('play-day').querySelector('b').textContent=to===2?'↺ Night to day':'▶ Day to night';}};
 dayAnim=requestAnimationFrame(step);});
setTimeout(()=>document.body.classList.add('settled'),7000);
/* Real height of the controls under the room, so the CSS can give the room what is left of the visible viewport. */
{const pick=document.querySelector('.pick'),foot=document.querySelector('.panel-foot'),set=()=>document.documentElement.style.setProperty('--panel-h',Math.ceil((pick?.offsetHeight||0)+(foot?.offsetHeight||0))+'px');
 set();if(window.ResizeObserver){const ro=new ResizeObserver(set);pick&&ro.observe(pick);foot&&ro.observe(foot);}addEventListener('resize',set);}
window.__tl={setTod,setDrop:d=>{state.drop=d;state.playing=false;$('drop').value=d*100;refresh();}};

/* ---------- Any window size: stock rooms or the customer's own photo ---------- */
function placeGrab(){const grab=$('shade-grab'),pct=(v,t)=>(v/t*100)+'%';
 grab.style.left=pct(OPEN.x0,1536);grab.style.top=pct(OPEN.y0,1024);grab.style.width=pct(OPEN.x1-OPEN.x0,1536);grab.style.height=pct(OPEN.y1-OPEN.y0,1024);
 const g=$('window-glow');g.style.left=pct(OPEN.x0,1536);g.style.top=pct(OPEN.y0,1024);g.style.width=pct(OPEN.x1-OPEN.x0,1536);}
function applyWindow(room){
 const w=roomWindow(room),[x0,y0,x1,y1]=w.outer;OPEN={x0,y0,x1,y1};placeGrab();
 const k=installation.setWindow(windowCorners(room),w.glass,{ownPhoto:room.id==='mine'});
 $('viewport').classList.toggle('own-room',room.id==='mine');
 if(Math.abs(k-winK)>1e-3){winK=k;if(mechanism)rebuild();}
 if(inspectCamera||fallback){size();frameWindow(room);}
}
// On phones the room view is small, so open "Your room" zoomed onto the window (pinch or − to see the room).
function frameWindow(room){
 const vp=$('viewport'),comp=$('composition');
 if(room.id!=='mine'||vp.clientWidth>=700||state.inspect){if(zoom!==1)setZoom(1);return;}
 setZoom(1);
 const v=vp.getBoundingClientRect(),c=comp.getBoundingClientRect(),s=c.width/1536;
 const want=Math.max(1,.5*v.height/((OPEN.y1-OPEN.y0)*s));setZoom(want);
 const ccx=c.left+c.width/2,ccy=c.top+c.height/2,wx=c.left+(OPEN.x0+OPEN.x1)/2*s,wy=c.top+(OPEN.y0+OPEN.y1)/2*s;
 pan={x:v.left+v.width/2-ccx-(wx-ccx)*zoom,y:v.top+v.height/2-ccy-(wy-ccy)*zoom};renderZoom();
}
