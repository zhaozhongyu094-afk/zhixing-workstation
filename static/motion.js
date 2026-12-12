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
  return {switchGroup,cancel,enabled};
})();
