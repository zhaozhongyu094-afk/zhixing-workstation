// The timer follows an absolute deadline and refreshes from the native session.

const nativeFocus=window.StationFocus;
let focusNotification=false,canUseSystemCard=false,systemCard=false;
function applyNativeFocus(raw){
  if(!raw)return;
  try{
    const saved=JSON.parse(raw);
    if(typeof saved.until!=="number")return;
    localTools.until=saved.until;localTools.duration=saved.duration;localTools.focusCount=saved.focusCount;
    localTools.finished=saved.finished;focusNotification=saved.notifications;canUseSystemCard=!!saved.canUseSystemCard;systemCard=!!saved.systemCard;
  }catch(ignored){}
}
function focusRemaining(){return localTools.until?Math.max(0,Math.ceil((localTools.until-Date.now())/1000)):localTools.duration;}
function settleFocus(){
  if(!localTools.until||focusRemaining()!==0)return;
  if(nativeFocus){applyNativeFocus(nativeFocus.read());return;}
  localTools.until=0;localTools.focusCount++;localTools.finished=true;saveNotebook();
}
function timerDisplay(){
  const el=document.getElementById("focus-clock");if(!el)return;
  settleFocus();const n=focusRemaining();el.textContent=localTools.finished?"已完成":String(Math.floor(n/60)).padStart(2,"0")+":"+String(n%60).padStart(2,"0");
  const fraction=localTools.finished?1:localTools.until?1-n/(localTools.duration||1500):0;
  el.parentElement.style.setProperty("--elapsed",Math.max(0,Math.min(1,fraction))*360+"deg");
  const reset=document.getElementById("focus-reset"),settings=document.getElementById("focus-settings");
  if(reset){
    for(const button of reset.parentElement.children)if(button!==reset)button.hidden=!!localTools.until;
    reset.hidden=!localTools.until && !localTools.finished;
    reset.textContent=localTools.until?"结束专注":"重置";reset.dataset.until=String(localTools.until);}if(settings)settings.hidden=focusNotification;
  const status=document.getElementById("focus-status");
  if(status)status.textContent=localTools.until?(nativeFocus&&focusNotification?"通知栏可查看":"专注中"):localTools.focusCount?"已完成 "+localTools.focusCount+" 轮":"选择时长开始";
}
window.refreshStationFocus=()=>{
  if(nativeFocus)applyNativeFocus(nativeFocus.read());
  timerDisplay();
};

function focusPage(){
 if(nativeFocus)applyNativeFocus(nativeFocus.read());
 const timer=node("section",null,main,"utility");timer.id="focus";node("h3","专注计时",timer);
 const subject=phoneReview(focusSubjectKey);
 if(subject)btn(subject.title+" · 回到复习 ›",()=>openPhoneReview(focusSubjectKey,true),timer).className="record-link";
 const dial=node("div",null,timer,"focus-dial");
 const out=node("div","",dial,"timer-readout");out.id="focus-clock";out.setAttribute("role","timer");
 workControls(workspaceRows.get("focus"),timer);
 const summary=muted("",dial);summary.id="focus-status";timerDisplay();
 const acts=node("div",null,timer,"utility-actions");
 for(const minutes of [15,25,45])glassButton(minutes+" 分钟",()=>{
   if(nativeFocus)applyNativeFocus(nativeFocus.read());
   if(localTools.until){render();return;}
   if(nativeFocus)applyNativeFocus(nativeFocus.start(minutes));
   else{localTools.duration=minutes*60;localTools.until=Date.now()+localTools.duration*1000;localTools.finished=false;saveNotebook();}
   render();
   stationMotion.dial(main.querySelector(".focus-dial"),true);
   stationMotion.scene(main.querySelector("#focus .utility-actions"),0,"status");
 },acts);
 const reset=glassButton(localTools.until?"结束专注":"重置",()=>{
   if(!reset.isConnected)return;
   const displayedUntil=Number(reset.dataset.pressedUntil??reset.dataset.until);delete reset.dataset.pressedUntil;
   if(nativeFocus){
     applyNativeFocus(nativeFocus.read());
     if(localTools.until!==displayedUntil){render();muted("专注会话已变化，已保留新的计时。",main);return;}
     applyNativeFocus(nativeFocus.resetIf?nativeFocus.resetIf(displayedUntil):nativeFocus.reset());
     if(localTools.until && localTools.until!==displayedUntil){render();muted("专注会话已变化，已保留新的计时。",main);return;}
   }
   else{localTools.until=0;localTools.finished=false;saveNotebook();}
   render();
   stationMotion.dial(main.querySelector(".focus-dial"),false);
   stationMotion.scene(main.querySelector("#focus .utility-actions"),0,"status");
 },acts);reset.id="focus-reset";reset.dataset.until=String(localTools.until);
 timerDisplay();
 reset.onpointerdown=()=>{reset.dataset.pressedUntil=reset.dataset.until;};
 reset.onpointercancel=()=>{delete reset.dataset.pressedUntil;};
 if(nativeFocus && canUseSystemCard){
   const label=node("label",null,timer,"focus-presentation"),option=node("input",null,label);option.type="checkbox";option.checked=systemCard;
   node("span","使用系统胶囊样式",label);
   option.onchange=()=>{applyNativeFocus(nativeFocus.systemCard(option.checked));option.checked=systemCard;};
 }
 if(nativeFocus){const settings=glassButton("通知设置",()=>nativeFocus.settings(),acts);settings.id="focus-settings";settings.hidden=focusNotification;}

}

setInterval(()=>{if(tab==="记录"&&!document.hidden)timerDisplay();},1000);
document.addEventListener("visibilitychange",()=>{if(!document.hidden&&tab==="记录")window.refreshStationFocus();});
