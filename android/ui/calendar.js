// Timetable navigation and course location share the same week and horizontal scroll.

let weekX=0;
function atTimetable(id){
 weekX=0;
 const r=stationItems.lookup(data,"events",id);
 if(!r||restricted())return;
 if(searchOrigin)searchOrigin.nested=false;
 finishSheet();
 week=monday(r.date);labsOnly=false;
 if(tab==="课表")render();else choose("课表");
 const card=[...main.querySelectorAll(".tt-card")].find(b=>b.dataset.recordId==="events/"+id);
 if(card){card.scrollIntoView({block:"center",inline:"center"});card.focus({preventScroll:true});card.classList.add("located");}
}

function calendarPage(day,calendarScroll,weekAction){
 const first=monday(data.fromDate),last=monday(data.events.reduce((m,e)=>e.date>m?e.date:m,day));week=week||monday(day);if(week<first)week=first;if(week>last)week=last;
 const bar=node("div",null,main,"week");
 const changeWeek=(date,filter=false)=>{
   if(!filter && week===date)return;
   const direction=filter?0:date>week?1:-1;
   if(filter)labsOnly=!labsOnly;
   const interrupted=stationMotion.frame(main,"week");
   week=date;render();
   stationMotion.scene(main.querySelector(".phone-board"),direction,"week",false,interrupted);
 };
 const prev=btn("‹",()=>changeWeek(shift(week,-7)),bar);prev.setAttribute("aria-label","上一周");prev.disabled=week<=first;prev.dataset.week="prev";
 const teachWeek=Math.floor((ref(week)-ref(monday(data.semester)))/(7*ms))+1;
 const current=btn("第 "+teachWeek+" 周 · "+week.slice(5).replace("-","/")+"–"+shift(week,6).slice(5).replace("-","/"),()=>changeWeek(monday(day)),bar);current.setAttribute("aria-label","回到本周");current.dataset.week="current";
 const next=btn("›",()=>changeWeek(shift(week,7)),bar);next.setAttribute("aria-label","下一周");next.disabled=week>=last;next.dataset.week="next";
 const filter=btn("实验",()=>changeWeek(week,true),bar);filter.className="lab-toggle";filter.setAttribute("aria-label",labsOnly?"显示全部课表":"只看本周实验");filter.setAttribute("aria-pressed",String(labsOnly));
 filter.dataset.week="labs";
 if(weekAction){const target=bar.querySelector('[data-week="'+weekAction+'"]');(target&&!target.disabled?target:current).focus({preventScroll:true});}
 const board=node("div",null,main,"phone-board");
 const days=Array.from({length:7},(_,i)=>shift(week,i));
 stationWeek.render(board,days,data.periodTimes||[],data.events.filter(e=>!labsOnly||e.kind.includes("实验")),day,e=>showRecord(itemRecord("events",e)),data.events,{compact:true});
 board.querySelector(".tt-scroll").scrollLeft=calendarScroll;
 const notes=pending(week).filter(e=>!labsOnly||e.kind.includes("实验"));if(notes.length){node("h2","具体日期待核");notes.forEach(e=>muted(e.title+" · "+e.note));}
}
