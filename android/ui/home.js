function openDeadline({item,domain}){
 if(domain==="notes")locateNote(item);
 else if(!restricted())showRecord(itemRecord(domain,item));
}
let homeDate="";
function homeLead(day,clock){
 const heading=node("div",null,main,"date-title"),picker=node("label",null,heading,"pick-day");
 const dateText=node("strong","",picker),input=node("input",null,picker),weekday=node("span","",heading,"muted");
 input.type="date";input.setAttribute("aria-label","选择日程日期");
 input.onchange=()=>{if(input.value)select(input.value);else input.value=homeDate||day;};
 const today=btn("回今天",()=>select(china().slice(0,10)),heading);
 const strip=node("div",null,main,"strip"),indicator=node("i","",strip);
 const start=monday(homeDate||day),days=[];
 for(let i=0;i<7;i++){
   const d=shift(start,i),b=btn("一二三四五六日"[i],()=>select(d),strip);
   node("strong",+d.slice(8),b);
   b.setAttribute("aria-label",d+" 周"+"一二三四五六日"[i]);
   if(d===day)b.setAttribute("aria-current","date");
   days.push(b);
 }
 const card=node("div",null,main),picks=node("section",null,main,"priority"),agenda=node("section",null,main,"agenda");
 let displayedDate="";
 function select(d){
   const previous=displayedDate;displayedDate=d;
   if(previous===d && card.childElementCount)return;
   const direction=d>previous?1:-1;
   homeDate=d===china().slice(0,10)?"":d;
   if(monday(d)!==start||day!==china().slice(0,10)){
     render();main.querySelector(".strip [aria-pressed=true]")?.focus({preventScroll:true});
     stationMotion.scene(main.querySelectorAll(".strip,.hero-record,.agenda"),direction,"date");
     return;
   }
   const current=d===day,i=(ref(d)-ref(start))/ms;
   const weekNum=!restricted()&&data?.semester?Math.floor((ref(d)-ref(monday(data.semester)))/(7*ms))+1:0;
   input.value=d;
   dateText.textContent=+d.slice(5,7)+"月"+ +d.slice(8)+"日";
   weekday.textContent="星期"+"一二三四五六日"[i]+(weekNum>0&&weekNum<=26?" · 第 "+weekNum+" 周":"");
   today.hidden=current;
   indicator.style.transform="translateX("+i*100+"%)";
   days.forEach((b,j)=>b.setAttribute("aria-pressed",String(i===j)));
   card.replaceChildren();agenda.replaceChildren();
   const view=restricted()?null:data;
   const now=china().slice(11,16);
   const model=stationAgenda.forDay(view,d,day,now);
   const courseList=model.courses,e=model.next||model.untimed;
   const deadline=view&&stationAgenda.deadline(view,d,current?now:"00:00",visibleNotes());
   const relevant=deadline && (current||deadline.day===d);
   if(e){
     const lead=recordButton("events",e,card,"feature hero-record");
     node("station-lens",null,lead).setAttribute("aria-hidden","true");
     const title=model.current?"正在上课":current?"下一节":d<day?"当天课程":"第一节";
     const meta=node("span",model.next?title+"  ·  ":"上课时间待核",lead,"meta");
     if(model.next)node("span",e.start+" – "+e.end,meta,"hero-time");
     node("strong",e.title,lead);
     if(e.title?.length>36)lead.classList.add("long-title");
     node("span",e.place||"地点待核",lead,"hero-room");
     if(e.status?.includes("待"))node("span",e.status,lead,"muted");
     if(model.conflicts.has(e))muted("时间冲突 · 请核对下方安排",lead);
   }else if(!view){
     const empty=node("section",null,card,"feature");
     node("strong",restricted()?"设备访问受限":"尚未读取课表",empty);
     muted("在「更多 → 设备与同步」核对授权并刷新。",empty);
   }else{
     const action=btn("",relevant?()=>openDeadline(deadline):()=>choose("学习","学习建议"),card);
     action.className="feature hero-record"+(relevant?" next-deadline":"");
     node("station-lens",null,action).setAttribute("aria-hidden","true");
     node("span",courseList.length?"今日课程已结束":current?"今天暂无排课":"当天暂无排课",action,"meta");
     node("strong",relevant?deadline.item.title:"继续学习",action);
     const caption=relevant?["最近截止",label(deadline.day),deadline.time].filter(Boolean).join(" · "):"打开学习建议";
     node("span",caption,action,"muted");
   }
   if(e && relevant){
     const b=btn("",()=>openDeadline(deadline),card);b.className="todo-row synced next-deadline";
     node("span",deadline.item.title,b);node("small",["最近截止",label(deadline.day),deadline.time].filter(Boolean).join(" · "),b,"muted");
   }
   if(previous && previous!==d)stationMotion.scene([card,agenda],direction,"date");
   if(!view)return;
   const line=node("div",null,agenda,"section-line");
   node("h2",current?"今日安排":label(d)+" 安排",line);
   btn("周课表 ›",()=>{week=start;labsOnly=false;choose("课表");},line);
   if(!courseList.length)muted("暂无已登记课程。",agenda);
   courseList.forEach(e=>eventRow(e,agenda,model.conflicts.has(e)));
   if(model.later){
     const later=model.later;
     const row=recordButton("events",later,agenda,"next-class record-row");
     node("small","下次上课 · "+label(later.date)+" · "+later.start+" – "+later.end,row,"muted");
     node("strong",later.title,row);muted(later.place||"地点待核",row);
   }
 }
 select(homeDate||day);
 const personal=restricted()?[]:(data?.tasks||[]).filter(t=>!t.done);
 const local=visibleNotes().filter(t=>!t.done&&(t.focusDay===day||t.due));
 const rows=[...local,...personal].sort((a,b)=>Number(b.focusDay===day)-Number(a.focusDay===day)||(a.due||"9999").localeCompare(b.due||"9999"));
 const head=node("div",null,picks,"section-line"),h=node("h2","待办事项",head);
 node("small",rows.length+" 项",h,"muted");
 const capture=btn("＋",()=>{choose("记录","notes",{fresh:true});main.querySelector("textarea").focus();},head);
 capture.setAttribute("aria-label","写随手记");
 if(!rows.length)muted("暂无待办，点右侧加号记一条。",picks);
 rows.slice(0,3).forEach(t=>{
   if(local.includes(t)){localTodo(t,picks);return;}
   const b=btn("",()=>showRecord(itemRecord("tasks",t)),picks);
   b.className="todo-row synced";
   node("span",t.title,b);node("small",t.focusDay===day?"今日重点":t.due||"查看",b,"muted");
 });
 if(rows.length>3)glassButton("查看全部待办",()=>choose("事项"),picks);
 const reviews=node("div",null,main);
 stationReview.shortcut(reviews,phoneReviewRows(),day,r=>openPhoneReview(stationReview.key(r)));
 if(reviews.firstChild)picks.before(reviews.firstChild);
 reviews.remove();
 readingShortcut(main);
 studySection(day,node("section",null,main,"study-block"),true);
 const actions=node("div",null,main,"shortcuts");
 glassButton("Wiki 搜索",openWiki,actions);
 glassButton("专注计时",()=>choose("记录","focus"),actions);
 glassButton("学习建议",()=>choose("学习","学习建议"),actions);
 if(!restricted())changesHome();
 const find=node("details",null,main);find.open=homeSearchOpen;
 find.ontoggle=()=>{if(find.isConnected)homeSearchOpen=find.open;};
 node("summary","搜索已同步内容",find);searchPanel(find);
 if(!data||restricted())return;
 const tomorrow=data.events.filter(e=>e.date===shift(day,1)&&stationAgenda.course(e));
 if(tomorrow.length){const item=node("details",null,main,"project");node("summary","明日速览 · "+tomorrow.length+" 项",item);for(const e of tomorrow)eventRow(e,item);}
 const lab=stationItems.upcoming(data,day,clock).find(e=>e.date>day&&e.kind.includes("实验"));
 if(lab){node("h2","下一场实验");muted(label(lab.date));eventRow(lab);}
 const exams=pending(day).filter(e=>e.kind.includes("考试"));if(exams.length){node("h2","本周待核");exams.forEach(e=>muted(e.title+" · "+e.status));}
}
