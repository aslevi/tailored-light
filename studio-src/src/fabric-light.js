// Catalog categories govern visibility separately from diffuse transmission.
// Relative visual weights for the preview only. These are not measured VLTs.
export function lightClass(f){
 return f.blackout?'blackout':f.light||(/sheer/i.test(f.name)?'sheer':'filtering');
}
export function fabricLight(f,state,alignment=1){
 const kind=f.weave?({none:'unlined',filter:'filtering',dark:'blackout'}[state.liner]||'unlined'):
   state.style==='zebra'?'zebra':state.style==='roman'&&state.opacity==='blackout'?'blackout':lightClass(f);
 const open=f.open||[],pct=open.length?open[Math.floor(open.length/2)]:0;
 const level=Math.min(1,Math.max(0,alignment));
 const [diffuse,opacity,beam]={
  blackout:[0,1,0],filtering:[f.weave?.21:.34,1,0],
  unlined:[.39,.999,.055],sheer:[.68,.54,.18],
  screen:[.13+.038*pct,1-.042*pct,pct/100],
  zebra:[.115+.41*level,1,.36*level]
 }[kind];
 return {kind,diffuse,opacity,beam};
}
export function roomAdvice(f,state){
 const {kind}=fabricLight(f,state);
 const exposed=['sheer','screen','unlined','zebra'].includes(kind);
 if(state.room==='bathroom'){
  if(exposed)return 'Skip this for bathroom privacy. Try a Canvas blackout roller.';
  if(f.weave||state.style==='roman')return 'For steamy bathrooms, check moisture suitability before choosing fabric.';
  if(kind==='filtering')return 'Shadows may show at night. Choose blackout for more privacy.';
  return 'Blackout blocks the view through the cloth. Check side gaps and moisture suitability.';
 }
 if(['nursery','bedroom'].includes(state.room)&&kind!=='blackout')
  return exposed?'This can expose a nighttime view. Try blackout for privacy and sleep.':'For a darker room at bedtime, try blackout.';
 if(state.room==='kitchen'&&f.weave)return 'Keep woven shades away from splashes and cooking grease.';
 return '';
}
