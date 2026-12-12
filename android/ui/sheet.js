// A single dialog owns focus, pointer capture and the paths opened inside it.

const sheet=document.getElementById("itemSheet"),sheetPanel=sheet.firstElementChild;
stationGlass.dockRim(nav);
const reduceMotion=window.matchMedia("(prefers-reduced-motion: reduce)");
const sheetOffset="translateY(32px)",drawerEase="cubic-bezier(.32,.72,0,1)";
let detailState=null,returnFocus=null,panelMotion=null,leaving=false;
function canMoveSheet(){
  return stationGlass.motion() && !reduceMotion.matches && !document.documentElement.classList.contains("keyboard-input") && !!sheetPanel.animate;
}
function movePanel(from,to,duration,easing=drawerEase){
  panelMotion=sheetPanel.animate([{transform:from},{transform:to}],{duration,easing,fill:"forwards"});
  return panelMotion;
}
function stopPanelMotion(){
  if(panelMotion){panelMotion.cancel();panelMotion=null;}
}
function finishSheet(){
  sheetTrail.length=0;
  releaseGrip();stopPanelMotion();leaving=false;sheet.classList.remove("is-leaving");
  if(sheet.open){sheet.close();didCloseSheet();}
}
window.closeStationSheet=function(animate=true,startTransform=null,duration=220){
  if(!sheet.open)return false;
  if(!leaving && returnSheet(animate,startTransform))return true;
  if(!animate || !canMoveSheet()){finishSheet();return true;}
  if(leaving)return true;
  const from=startTransform ?? getComputedStyle(sheetPanel).transform;
  stopPanelMotion();leaving=true;sheet.classList.add("is-leaving");
  const exit=movePanel(from,"translateY(100%)",duration,startTransform?drawerEase:"ease-out");
  exit.finished.then(()=>{if(panelMotion===exit)finishSheet();},()=>{});
  return true;
};
sheet.addEventListener("cancel",event=>{event.preventDefault();window.closeStationSheet(false);});
function settleSheetMotion(){
  if(pulling)releaseGrip();
  if(leaving)finishSheet();else stopPanelMotion();
}
window.addEventListener("blur",()=>{if(pulling)releaseGrip();});
document.addEventListener("visibilitychange",()=>{if(document.hidden)settleSheetMotion();});
window.addEventListener("stationglasschange",()=>{if(!stationGlass.motion())settleSheetMotion();});
document.addEventListener("keydown",e=>{
  if(panelMotion || pulling)settleSheetMotion();
  if(e.key==="Escape" && sheet.open && !e.isComposing && e.keyCode!==229){
    e.preventDefault();if(!e.repeat)window.closeStationSheet(false);
  }
},true);
function didCloseSheet(){
  if(sheet.open || !detailState)return;
  detailState=null;
  window.stationChrome.sheetState(false);
  if(searchOrigin?.nested){backToHits();return;}
  flushBackground();
  const trigger=returnFocus?.isConnected?returnFocus:equivalentTrigger(returnFocus)||nav.querySelector('[aria-pressed="true"]');
  trigger?.focus({preventScroll:true});
  returnFocus=null;
}
sheet.addEventListener("close",didCloseSheet);
// A tap on the empty dialog surface dismisses it. All visible sheet controls live inside the panel.
function equivalentTrigger(old){
  const key=old?.dataset.recordId;
  if(key){
    return [...main.querySelectorAll("[data-record-id]")].find(b=>b.dataset.recordId===key && b.className===old.className);
  }
  if(old?.matches(".tt-card"))return [...main.querySelectorAll(".tt-card")].find(b=>b.getAttribute("aria-label")===old.getAttribute("aria-label"));
  return null;
}
let backdropTouch=null;
sheet.addEventListener("pointerdown",e=>{backdropTouch=e.isPrimary && e.target===sheet?[e.clientX,e.clientY]:null;});
sheet.addEventListener("pointercancel",()=>{backdropTouch=null;});
sheet.addEventListener("click",e=>{
  if(e.target===sheet && backdropTouch && Math.hypot(e.clientX-backdropTouch[0],e.clientY-backdropTouch[1])<10)window.closeStationSheet();
  backdropTouch=null;
});
const drafts=new Map();
let pulling=null;
function grip(handle){
 handle.setAttribute("aria-hidden","true");
 handle.onpointerdown=e=>{
   if(!e.isPrimary||e.button!==0||pulling)return;
   const y=new DOMMatrix(getComputedStyle(sheetPanel).transform).m42;
   const shade=Number(getComputedStyle(sheet,"::backdrop").opacity);
   sheetPanel.style.transform="translateY("+y+"px)";
   stopPanelMotion();leaving=false;sheet.classList.remove("is-leaving");sheet.classList.add("held");
   pulling={handle,id:e.pointerId,start:e.clientY,offset:y,height:sheetPanel.offsetHeight,shade,last:e.clientY,direction:0,samples:[[e.timeStamp,e.clientY]]};
   sheet.style.setProperty("--shade",shade);
   handle.setPointerCapture(e.pointerId);
 };
 handle.onpointermove=e=>{
   const g=pulling;if(!g||g.id!==e.pointerId)return;
   const deltaY=e.clientY-g.start+g.offset;
   const y=Math.min(g.height,deltaY<0?-12*(1-Math.exp(deltaY/60)):deltaY);
   if(Math.abs(e.clientY-g.last)>=1){g.direction=Math.sign(e.clientY-g.last);g.last=e.clientY;}
   sheetPanel.style.transform="translateY("+y+"px)";
   const delta=y-g.offset;
   const shade=delta>=0 ? g.shade*(1-delta/Math.max(1,g.height-g.offset))
     : g.shade-(1-g.shade)*delta/Math.max(1,g.offset);
   sheet.style.setProperty("--shade",Math.max(0,Math.min(1,shade)));
   g.samples.push([e.timeStamp,e.clientY]);
   while(g.samples.length>2&&g.samples[0][0]<e.timeStamp-90)g.samples.shift();
 };
 function end(e){
   const g=pulling;if(!g||g.id!==e.pointerId)return;
   const [t,y]=g.samples[0],v=e.timeStamp-g.samples.at(-1)[0]<85?(e.clientY-y)/Math.max(10,e.timeStamp-t):0;
   const from=getComputedStyle(sheetPanel).transform,dy=new DOMMatrix(from).m42;
   const down=g.direction>0 && e.clientY>=g.last-1;
   if(e.type==="pointerup" && down && (dy>=g.height*.45 || (e.clientY-g.start>=24 && v>=.6))){
     const travel=Math.max(0,g.height-dy);
     const duration=Math.max(120,Math.min(230,travel/Math.max(1,v)*1.15));
     window.closeStationSheet(true,from,duration);releaseGrip();return;
   }
   releaseGrip();
   if(canMoveSheet()&&Math.abs(dy)>.5){
     const spring=movePanel(from,"none",Math.max(140,Math.min(265,175+Math.abs(dy)*.4+Math.min(0,v)*45)));
     spring.finished.then(()=>{if(panelMotion===spring)stopPanelMotion();},()=>{});
   }
 }
 handle.onpointercancel=handle.onlostpointercapture=handle.onpointerup=end;
}
function releaseGrip(){
 const g=pulling;pulling=null;
 if(g?.handle.hasPointerCapture(g.id))g.handle.releasePointerCapture(g.id);
 sheet.classList.remove("held");sheet.style.removeProperty("--shade");sheetPanel.style.transform="";
}

function sheetBody(title){
  if(!sheet.open)returnFocus=document.activeElement;
  const opening=!sheet.open || leaving;
  const refocus=sheetPanel.contains(document.activeElement);
  const from=leaving?getComputedStyle(sheetPanel).transform:sheetOffset;
  if(leaving){stopPanelMotion();leaving=false;sheet.classList.remove("is-leaving");}
  releaseGrip();sheetPanel.replaceChildren();
  grip(node("div",null,sheetPanel,"grip"));
  const head=node("div",null,sheetPanel,"sheet-head");const heading=node("h2",title,head);heading.id="sheetTitle";
  const parent=sheetHasParent();
  const close=glassButton(parent?"‹":"×",()=>window.closeStationSheet(),head);
  close.setAttribute("aria-label",parent?"返回上一级":"关闭");
  const body=node("div",null,sheetPanel,"sheet-body");
  if(!sheet.open){window.stationChrome.sheetState(true);sheet.showModal();}
  if(opening || refocus)close.focus({preventScroll:true});
  if(opening && canMoveSheet()){
    const entrance=movePanel(from,"none",220);
    entrance.finished.then(()=>{if(panelMotion===entrance)stopPanelMotion();},()=>{});
  }
  sheetPanel.scrollTop=0;
  if(!opening && !panelMotion)stationMotion.scene(body,1,"reader");
  return body;
}

// Only descend on explicit links. Updating a record or saving a memo replaces
// the current level and must not add another entry to the back stack.
const sheetTrail=[];
function descendSheet(open,trigger){
 if(sheet.open && ["changes","change"].includes(detailState?.type)){
   const actions=[...sheetPanel.querySelectorAll(".sheet-body button")];
   sheetTrail.push({state:detailState,top:sheetPanel.scrollTop,index:actions.indexOf(trigger),seq:trigger?.dataset.changeSeq});
 }
 open();
}
function sheetHasParent(){
 return sheetTrail.length>0 || !!(searchOrigin?.nested && searchOrigin.modal);
}
function returnSheet(animate,start){
 if(!sheetHasParent()||restricted())return false;
 const prev=sheetTrail.pop();
 if(!prev)backToHits();
 else{
   if(prev.state.type==="changes")showHistory(prev.state.rows);
   else showChange(prev.state.c);
   sheetPanel.scrollTop=prev.top;
   const actions=[...sheetPanel.querySelectorAll(".sheet-body button")];
   const target=(prev.seq && actions.find(b=>b.dataset.changeSeq===prev.seq))||actions[prev.index];
   target?.focus({preventScroll:true});
 }
 if(sheet.open){
   if(start && canMoveSheet()){
     releaseGrip();stopPanelMotion();
     const m=movePanel(start,"none",200);
     m.finished.then(()=>{if(m===panelMotion)stopPanelMotion();},()=>{});
   }
   const parent=sheetPanel.querySelector(".sheet-body");
   if(animate&&!panelMotion)stationMotion.scene(parent,-1,"reader");
   else stationMotion.stopWithin(parent);
 }
 return true;
}
