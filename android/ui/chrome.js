/* Chrome state belongs to the view. Scrolling and keyboard changes never rebuild the page. */
window.stationChrome = (() => {
  const root = document.documentElement;
  const menu = document.getElementById("chrome-more");
  const notice = document.getElementById("chrome-notice");
  const status = document.getElementById("chrome-status");
  const update = document.getElementById("chrome-update");
  const dock=document.querySelector("nav");
  const dockTabs=Array.from(dock.querySelectorAll("button"));
  const dockLens=document.createElement("span");
  dockLens.className="dock-lens";
  dockLens.setAttribute("aria-hidden","true");
  dock.prepend(dockLens);
  let drag=null,suppressDockClick=false;
  function releaseDock(event){
    if(!drag || (event?.pointerId!=null && event.pointerId!==drag.id))return;
    const {id,tracking,bounds,first,step,grab}=drag;
    const commit=tracking && event?.type==="pointerup" &&
      event.clientX>=bounds.left && event.clientX<bounds.right &&
      event.clientY>=bounds.top && event.clientY<bounds.bottom;
    drag=null;
    if(dock.hasPointerCapture(id))dock.releasePointerCapture(id);
    dock.querySelector(".over")?.classList.remove("over");
    dockLens.classList.remove("tracking");
    dockLens.style.removeProperty("transform");
    dock.style.removeProperty("--drag-index");
    if(commit){
      const index=Math.max(0,Math.min(dockTabs.length-1,Math.round((event.clientX-grab-first)/step)));
      const target=dockTabs[index];
      if(target.getAttribute("aria-pressed")!=="true")target.click();
    }
  }
  dock.addEventListener("pointerdown",event=>{
    if(!event.isPrimary || event.button!==0 || !dockTabs.includes(event.target.closest("button")))return;
    suppressDockClick=false;
    const rect=dockTabs[0].getBoundingClientRect(),last=dockTabs.at(-1).getBoundingClientRect();
    const lens=dockLens.getBoundingClientRect();
    const grab=event.clientX>=lens.left && event.clientX<=lens.right ? event.clientX-(lens.left+lens.right)/2 : 0;
    drag={id:event.pointerId,x:event.clientX,y:event.clientY,bounds:dock.getBoundingClientRect(),
      first:rect.left+rect.width/2,step:(last.left-rect.left)/(dockTabs.length-1),grab,tracking:false};
  },{passive:true});
  dock.addEventListener("pointermove",event=>{
    if(!drag || event.pointerId!==drag.id)return;
    if(!drag.tracking){
      const dx=Math.abs(event.clientX-drag.x),dy=Math.abs(event.clientY-drag.y);
      if(Math.max(dx,dy)<6)return;
      if(dy>=dx){releaseDock(event);return;}
      drag.tracking=true;suppressDockClick=true;
      if(contact?.id===drag.id){contact.valid=false;clearPress();}
      dock.setPointerCapture(event.pointerId);
      dockLens.classList.add("tracking");
    }
    const offset=Math.max(0,Math.min(drag.step*(dockTabs.length-1),event.clientX-drag.first-drag.grab));
    dockLens.style.transform="translateX("+offset+"px)";
    dock.style.setProperty("--drag-index",String(offset/drag.step));
    const index=Math.round(offset/drag.step);
    if(drag.over!==index){
      dockTabs[drag.over]?.classList.remove("over");dockTabs[index].classList.add("over");drag.over=index;
    }
  },{passive:true});
  for(const type of ["pointerup","pointercancel"])dock.addEventListener(type,releaseDock);
  dock.addEventListener("lostpointercapture",event=>{if(event.target===dock)releaseDock(event);});
  dock.addEventListener("pointerleave",event=>{if(!drag?.tracking)releaseDock(event);});
  dock.addEventListener("click",event=>{
    if(suppressDockClick && event.detail>0){event.preventDefault();event.stopImmediatePropagation();}
  },true);
  document.addEventListener("pointerdown",event=>{if(!event.isPrimary)releaseDock();},{capture:true,passive:true});
  window.addEventListener("blur",()=>releaseDock());
  window.addEventListener("resize",()=>releaseDock());
  window.addEventListener("stationglasschange",()=>{releaseDock();updateBadgeOptics();});
  const editor = "textarea,input:not([type]),input:is([type=text],[type=search],[type=email],[type=tel],[type=url],[type=password],[type=number]),[contenteditable=true]";
  let pageKey = "", hideAfter = 76, lastY = window.scrollY, travel = 0;
  let lastTouch = -Infinity;
  let nativeIme = null, pendingEdit = false, armTimer = 0, anchor = null, restoreFrame = 0;

  // Chromium can retarget a near miss to a nearby link/button and even change click coordinates.
  // Observe the original touch, then let the browser deliver its click only for the actual control.
  const actionSelector="button:not(:disabled),a[href],summary,[role=button],#glassPreference";
  let contact=null;
  const actionAt=e=>document.elementFromPoint(e.clientX,e.clientY)?.closest(actionSelector);
  function clearPress(){
    if(contact && contact.target)contact.target.removeAttribute("data-touch-pressed");
  }
  function checkContact(e){
    if(!contact || contact.id!==e.pointerId || !contact.valid)return;
    if(Math.hypot(e.clientX-contact.x,e.clientY-contact.y)>10 || actionAt(e)!==contact.target){
      contact.valid=false;
      clearPress();
    }
  }
  document.addEventListener("pointerdown",e=>{
    clearPress();
    if(!e.isPrimary){
      if(contact)contact.valid=false;
      return;
    }
    const direct=e.pointerType==="touch" || e.pointerType==="pen";
    root.classList.remove("keyboard-input");
    root.classList.toggle("touch-input",direct);
    contact=null;
    if(!direct)return;
    const target=e.target.closest?.(actionSelector);
    contact={id:e.pointerId,target,x:e.clientX,y:e.clientY,valid:!!target && target===actionAt(e),ended:false};
    if(contact.valid)target.setAttribute("data-touch-pressed","");
  },{capture:true,passive:true});
  document.addEventListener("pointermove",checkContact,{capture:true,passive:true});
  document.addEventListener("pointerup",e=>{
    if(!contact || e.pointerId!==contact.id)return;
    checkContact(e);contact.ended=true;clearPress();
  },{capture:true,passive:true});
  document.addEventListener("pointercancel",e=>{
    if(contact && contact.id===e.pointerId){contact.valid=false;clearPress();}
  },{capture:true,passive:true});
  document.addEventListener("contextmenu",()=>{if(contact){contact.valid=false;clearPress();}},{capture:true,passive:true});
  document.addEventListener("click",e=>{
    if(!contact || e.detail===0 || !(e.pointerType==="touch" || e.pointerType==="pen" || e.sourceCapabilities?.firesTouchEvents))return;
    const target=e.target.closest?.(actionSelector),tap=contact;
    clearPress();contact=null;
    if(target && (!tap.ended || !tap.valid || tap.target!==target)){
      e.preventDefault();e.stopImmediatePropagation();
    }
  },true);
  window.addEventListener("blur",()=>{clearPress();contact=null;});
  function resetTravel() { lastY = window.scrollY; travel = 0; }
  function reveal() { root.classList.remove("chrome-away"); resetTravel(); }
  function closeMenu(restoreFocus = true) {
    if (!menu.open) return false;
    menu.open = false;
    if (restoreFocus) menu.querySelector("summary").focus({preventScroll:true});
    return true;
  }
  function page(key, reading) {
    if (key === pageKey) return;
    pageKey = key;
    hideAfter = reading ? 28 : 76;
    anchor = null;
    closeMenu(false);
    reveal();
  }
  function sheetState(open) {
    closeMenu(false);
    root.classList.toggle("sheet-open",open);
    if (open) root.classList.remove("chrome-away");
    resetTravel();
  }
  function onScroll() {
    const y = Math.max(0,window.scrollY);
    const delta = y-lastY; lastY = y;
    if (menu.open || root.classList.contains("sheet-open") || root.classList.contains("editing") ||
        window.visualViewport?.scale > 1.02) { travel=0; return; }
    if (y <= 2) { reveal(); return; }
    if (!delta) return;
    travel = Math.sign(delta) === Math.sign(travel) ? travel+delta : delta;
    if (travel >= hideAfter) { root.classList.add("chrome-away"); travel=0; }
    if (travel <= -16) reveal();
  }
  function rememberPosition() {
    if (!anchor) anchor={page:pageKey, y:window.scrollY, inSheet:sheet.open, sheetY:sheetPanel.scrollTop};
  }
  function editing() {
    const viewport=window.visualViewport;
    const viewportIme=nativeIme===null && viewport && viewport.scale===1 &&
        document.activeElement?.matches(editor) && window.innerHeight-viewport.height>100;
    const active=Boolean(pendingEdit || nativeIme || viewportIme);
    const was=root.classList.contains("editing");
    if (active===was) return;
    cancelAnimationFrame(restoreFrame);
    if (active) {
      rememberPosition(); reveal(); closeMenu(false);
    }
    root.classList.toggle("editing",active);
    if (!active) {
      const saved=anchor; anchor=null;
      restoreFrame=requestAnimationFrame(()=>{
        if (saved && saved.page===pageKey && !root.classList.contains("editing") && saved.inSheet===sheet.open) {
          if (sheet.open) sheetPanel.scrollTop=saved.sheetY;
          else window.scrollTo({top:saved.y,behavior:"instant"});
        }
        resetTravel();
      });
    }
  }
  function anticipateEditor(e) {
    if (e.type==="focusin" && performance.now()-lastTouch>1200) return;
    if (!e.target.closest?.(editor)) return;
    if (e.type==="pointerdown" && e.pointerType==="mouse") return;
    rememberPosition();
    pendingEdit=true;
    clearTimeout(armTimer);
    editing();
    armTimer=setTimeout(()=>{pendingEdit=false;editing();},500);
  }
  // Displace only the painted text in a stationary lens, leaving the hit box and label intact.
  let badgeImage=null, badgeSize="";
  function updateBadgeOptics(){
    if(!notice.classList.contains("update-lens") || notice.hidden || stationGlass.mode()!=="full" ||
       !stationGlass.motion() || !window.SVGFEDisplacementMapElement){
      notice.classList.remove("optical-badge");
      return;
    }
    const width=notice.clientWidth,height=notice.clientHeight;
    const density=Math.min(3,window.devicePixelRatio || 1);
    const size=[width,height,density].join("/");
    if(!width || !height)return;
    if(badgeSize===size){notice.classList.add("optical-badge");return;}
    const map=stationGlass.lensMap(Math.round(width*density),Math.round(height*density),height*density/2,density);
    if(!map)return;
    if(!badgeImage){
      const ns="http://www.w3.org/2000/svg";
      const defs=document.createElementNS(ns,"svg");
      defs.setAttribute("width","0");defs.setAttribute("height","0");defs.setAttribute("aria-hidden","true");
      defs.classList.add("glass-defs");
      const filter=document.createElementNS(ns,"filter");
      for(const [key,value] of Object.entries({id:"badge-rim",x:"0",y:"0",width:"100%",height:"100%","color-interpolation-filters":"sRGB"}))filter.setAttribute(key,value);
      badgeImage=document.createElementNS(ns,"feImage");
      for(const [key,value] of Object.entries({preserveAspectRatio:"none",result:"normals"}))badgeImage.setAttribute(key,value);
      const bend=document.createElementNS(ns,"feDisplacementMap");
      for(const [key,value] of Object.entries({in:"SourceGraphic",in2:"normals",scale:"9",xChannelSelector:"R",yChannelSelector:"G"}))bend.setAttribute(key,value);
      filter.append(badgeImage,bend);defs.append(filter);document.body.append(defs);
    }
    // Percentages can resolve against the zero-size SVG viewport on some WebViews.
    badgeImage.setAttribute("width",width);
    badgeImage.setAttribute("height",height);
    badgeImage.setAttribute("href",map);
    badgeSize=size;
    notice.classList.add("optical-badge");
  }
  if(window.ResizeObserver)new ResizeObserver(updateBadgeOptics).observe(notice);
  const syncVisibility=()=>{
    root.classList.toggle("app-background",document.hidden);
    if(document.hidden)releaseDock();
  };
  document.addEventListener("visibilitychange",syncVisibility);
  syncVisibility();
  function nativeState(message,attention,hasUpdate,ime,reminder) {
    if(typeof reminder==="string"){
      document.getElementById("reminder-mode").textContent=reminder;
      document.getElementById("reminder-setup").hidden=reminder!=="需允许通知";
    }
    if (status.textContent!==message) status.textContent=message;
    const label=attention || (hasUpdate?"有新版":"");
    const flowing=hasUpdate && !attention;
    if(notice.getAttribute("aria-label")!==label || notice.classList.contains("update-lens")!==flowing){
      notice.setAttribute("aria-label",label);
      notice.classList.toggle("update-lens",flowing);
      notice.replaceChildren();
      const windowEl=document.createElement("span");
      windowEl.setAttribute("aria-hidden","true");
      if(flowing){
        windowEl.className="badge-window";
        const track=document.createElement("span");
        track.className="badge-track";
        for(let i=0;i<3;i++){
          const word=document.createElement("span");
          word.textContent=label;track.append(word);
        }
        windowEl.append(track);
      }else windowEl.textContent=label;
      notice.append(windowEl);
    }
    notice.hidden=!label;
    updateBadgeOptics();
    update.hidden=!hasUpdate;
    if (nativeIme!==ime) {
      nativeIme=ime;
      if (ime || !pendingEdit) { clearTimeout(armTimer); pendingEdit=false; }
      editing();
    }
  }
  window.addEventListener("scroll",onScroll,{passive:true});
  window.visualViewport?.addEventListener("resize",editing,{passive:true});
  document.addEventListener("pointerdown",e=>{
    if (e.pointerType!=="mouse") lastTouch=performance.now();
    if (!menu.contains(e.target) && e.target!==notice) closeMenu(false);
    anticipateEditor(e);
  },{passive:true});
  document.addEventListener("focusin",e=>{
    if (!menu.contains(e.target) && e.target!==notice) closeMenu(false);
    anticipateEditor(e);
  });
  // Once a reader deliberately moves while typing, retain the new reading position.
  document.addEventListener("touchmove",()=>{if(root.classList.contains("editing"))anchor=null;},{passive:true});
  document.addEventListener("keydown",e=>{
    root.classList.add("keyboard-input");root.classList.remove("touch-input");lastTouch=-Infinity;
    releaseDock();
    if (e.key==="Tab") reveal();
    if (e.key==="Escape" && closeMenu()) e.preventDefault();
  },true);
  menu.addEventListener("toggle",()=>{if (menu.open) reveal();});
  menu.addEventListener("click",e=>{if(e.target.closest("a"))setTimeout(()=>closeMenu(false),0);});
  notice.addEventListener("click",()=>{menu.open=true;reveal();menu.querySelector("summary").focus({preventScroll:true});});
  const tone=document.getElementById("tone");
  let wipe=null,nextTheme;
  function setTheme(dark){
    const name=dark?"dark":"light";
    root.dataset.theme=name;
    tone.setAttribute("aria-label",dark?"切换浅色":"切换深色");
    tone.innerHTML='<svg aria-hidden="true" viewBox="0 0 24 24">'+(dark?'<circle cx="12" cy="12" r="4"/><path d="M12 1v3m0 16v3M1 12h3m16 0h3M4 4l2 2m12 12 2 2M4 20l2-2M18 6l2-2"/>':'<path d="M21 15A9.4 9.4 0 0 1 9 3a9.5 9.5 0 1 0 12 12Z"/>')+'</svg>';
    window.StationTheme?.setDark?.(dark);
  }
  let saved;
  try{saved=localStorage.getItem("zhixing-theme");}catch{}
  setTheme(nextTheme=saved==="dark");
  tone.addEventListener("pointerdown",e=>{if(document.activeElement?.matches(editor))e.preventDefault();});
  tone.onclick=e=>{
    const dark=nextTheme=!nextTheme;
    wipe?.skipTransition();
    if(canMoveSheet()&&e.detail&&document.startViewTransition){
      const radius=Math.hypot(Math.max(e.clientX,innerWidth-e.clientX),Math.max(e.clientY,innerHeight-e.clientY))+4;
      root.style.setProperty("--point",e.clientX+"px "+e.clientY+"px");
      root.style.setProperty("--radius",radius+"px");
      wipe=document.startViewTransition(()=>setTheme(nextTheme));
    }else setTheme(dark);
    try{localStorage.setItem("zhixing-theme",dark?"dark":"light");}catch{}
  };
  document.getElementById("lookup").onclick=()=>lookupAll();
  return {page,sheetState,nativeState,closeMenu,resetTravel};
})();
