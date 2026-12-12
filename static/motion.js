/* Input feedback shared by the browser, WebView2 and the offline WebView. */
window.stationMotion=(()=>{
  "use strict";
  const root=document.documentElement;
  const targets="button:not(:disabled),a[href],summary,[role=button],#glassPreference,label:has(input[type=checkbox]:enabled)";
  const capture={capture:true,passive:true};
  const hit=e=>document.elementFromPoint(e.clientX,e.clientY)?.closest(targets);
  let press;
  function clear(){press?.target?.removeAttribute("data-touch-pressed");}
  function cancel(){
    clear();
    if(press)press.valid=false;
  }
  function check(e){
    if(!press?.valid || e.pointerId!==press.id)return;
    if(press.direct && Math.hypot(e.clientX-press.x,e.clientY-press.y)>10)return cancel();
    if(hit(e)!==press.target)cancel();
  }
  document.addEventListener("pointerdown",e=>{
    cancel();
    if(!e.isPrimary || e.button!==0)return;
    const direct=e.pointerType==="touch"||e.pointerType==="pen";
    root.classList.remove("keyboard-input");
    root.classList.toggle("touch-input",direct);
    const target=e.target.closest?.(targets);
    press={id:e.pointerId,target,x:e.clientX,y:e.clientY,direct,valid:!!target && target===hit(e)};
    if(press.valid)target.setAttribute("data-touch-pressed","");
  },capture);
  document.addEventListener("pointermove",check,capture);
  document.addEventListener("pointerup",e=>{
    if(press?.id!==e.pointerId)return;
    check(e);clear();press.ended=true;
    if(!press.direct)press=null;
  },capture);
  document.addEventListener("pointercancel",e=>{if(press?.id===e.pointerId)cancel();},capture);
  document.addEventListener("contextmenu",cancel,capture);
  // A WebView may retarget a near miss. Never intercept keyboard or label activation.
  document.addEventListener("click",e=>{
    if(!press?.direct || !e.detail || !(e.pointerType==="touch"||e.pointerType==="pen"||e.sourceCapabilities?.firesTouchEvents))return;
    const target=e.target.closest?.(targets),tap=press;
    clear();press=null;
    if(target && (!tap.ended || !tap.valid || tap.target!==target)){
      e.preventDefault();e.stopImmediatePropagation();
    }
  },true);
  const slides=new Set();
  const enabled=()=>stationGlass.motion()&&!root.classList.contains("keyboard-input")&&!document.hidden;
  function settle(){
    cancel();
    for(const motion of slides)motion.cancel();
  }
  document.addEventListener("keydown",()=>{
    root.classList.add("keyboard-input");root.classList.remove("touch-input");
    settle();
  },true);
  window.addEventListener("blur",settle);
  window.addEventListener("stationglasschange",settle);
  document.addEventListener("visibilitychange",settle);
  window.addEventListener("resize",settle);

  // Measure relative to the tray, even when switching a mode replaces the whole page.
  function position(group){
    const active=group?.querySelector("button[aria-pressed=true]");
    if(!active)return;
    const mark=active.querySelector(".choice-slide")||active;
    const box=mark.getBoundingClientRect(),tray=group.getBoundingClientRect();
    return {active,x:box.left-tray.left,y:active.offsetTop,width:box.width};
  }
  function switchGroup(group,update){
    const before=enabled() && position(group);
    for(const old of group.querySelectorAll(".choice-slide")){
      old.getAnimations().forEach(a=>a.cancel());old.remove();
    }
    const next=update()||group;
    if(!before || !next?.isConnected || !Element.prototype.animate)return;
    const after=position(next);
    if(!after || !after.width || !before.width || after.y!==before.y ||
       (Math.abs(after.x-before.x)<.5 && Math.abs(after.width-before.width)<.5))return;
    const mark=document.createElement("i");
    mark.className="choice-slide";mark.setAttribute("aria-hidden","true");
    after.active.append(mark);
    const motion=mark.animate([
      {transform:"translateX("+(before.x-after.x)+"px) scaleX("+before.width/after.width+")"},
      {transform:"none"}
    ],{duration:200,easing:"cubic-bezier(.23,1,.32,1)"});
    slides.add(motion);
    function stop(){mark.remove();slides.delete(motion);}
    motion.finished.then(stop,stop);
  }
  // Only an explicit navigation or user action calls these. Never retain a copy
  // of the previous page, its editors, or a document whose access may change.
  const moving=new Map();
  const coarse=matchMedia("(pointer: coarse)");
  function play(node,frames,duration,role){
    if(!enabled()||!node?.isConnected||!node.animate)return;
    moving.get(node)?.cancel();
    const a=node.animate(frames,{duration,easing:role==="page"?"cubic-bezier(.32,.72,0,1)":"cubic-bezier(.23,1,.32,1)"});
    a.id="zx-"+role;
    slides.add(a);moving.set(node,a);
    const done=()=>{slides.delete(a);if(moving.get(node)===a)moving.delete(node);};
    a.finished.then(done,done);
  }
  // Capture only compositor values, before a render detaches the old node.
  // A new route owns its content immediately; no snapshot or stale DOM survives.
  function frame(host,role){
    if(!enabled()||!host)return;
    for(const [node,a] of moving){
      if(a.id!=="zx-"+role||!node.isConnected||!host.contains(node)||a.playState==="idle"||a.playState==="finished")continue;
      const style=getComputedStyle(node);
      if(!style.translate||style.translate==="none")continue;
      return {translate:style.translate,opacity:Number(style.opacity),
        remaining:Math.max(80,a.effect.getTiming().duration-(a.currentTime||0))};
    }
  }
  function scene(target,direction=0,role="panel",vertical=false,previous){
    if(!enabled()||!target)return;
    const nodes=target.nodeType?[target]:Array.from(target);
    const page=role==="page",large=page||role==="reader";
    // A row must stay under the fingertip even on the first frames of a switch.
    // The non-interactive heading can travel farther without moving a hit box.
    const distance=role==="title" ? 18 : (coarse.matches || role==="status") ? 8 : large ? 28 : 16;
    const step=Math.sign(direction)*distance;
    const x=vertical?0:step;
    const y=vertical?step:direction?0:distance;
    const duration=page?260:role==="status"?180:role==="filter"?200:220;
    for(const node of nodes){
      if(!node || node.hidden || !node.isConnected)continue;
      const current=previous||frame(node,role);
      const start=current?{translate:current.translate,opacity:current.opacity}:
        {translate:x+"px "+y+"px",opacity:large ? .32 : .48};
      stopWithin(node);
      play(node,[start,{translate:"0px 0px",opacity:1}],current?Math.min(duration,current.remaining):duration,role);
    }
  }
  function parts(host,direction,role="panel",previous,skip=".modes,[data-return-search]"){
    if(!enabled() || !host)return;
    const visible=[];
    for(const child of host.children){
      if(child.matches(skip)||child.hidden)continue;
      const rect=child.getBoundingClientRect();
      if(rect.bottom>0 && rect.top<innerHeight && rect.height)visible.push(child);
      if(visible.length===16)break;
    }
    scene(visible,direction,role,false,previous);
  }
  function progress(node,from,to){
    if(!node || from===to)return;
    play(node,[{transform:"scaleX("+from+")"},{transform:"scaleX("+to+")"}],220,"progress");
  }
  function dial(node,starting){
    play(node,[{transform:"scale("+(starting ? .93 : 1.04)+")",opacity:.62},{transform:"none",opacity:1}],220,"dial");
  }
  // Use only on an acknowledged user action. Text remains the primary signal.
  function confirm(status){
    if(status?.isConnected){
      const mark=document.createElement("i");
      mark.className="saved-check";mark.setAttribute("aria-hidden","true");
      status.prepend(mark);
      play(mark,[{opacity:.45,transform:"scale(.9)"},{opacity:1,transform:"none"}],160,"saved");
    }
    if(enabled()&&root.classList.contains("touch-input")){
      try{window.StationTheme?.confirmAction?.();}catch{/* Feedback cannot change a write result. */}
    }
  }
  function stopWithin(host){
    for(const [node,a] of moving){
      if(host.contains(node)||!node.isConnected){a.cancel();moving.delete(node);}
    }
  }
  // Older WebViews have no ::details-content. Keep the native summary
  // action and animate the revealed content only on explicit activation.
  if(!CSS.supports("(interpolate-size: allow-keywords) and selector(details::details-content)")){
    document.addEventListener("click",e=>{
      const item=e.target.closest?.("details:not(.chrome-more)>summary")?.parentElement;
      if(!item||item.open||!enabled())return;
      requestAnimationFrame(()=>{
        if(item.isConnected&&item.open)parts(item,0,"status",null,"summary");
      });
    });
  }
  return {switchGroup,cancel,enabled,frame,scene,parts,progress,dial,confirm,stopWithin};
})();
