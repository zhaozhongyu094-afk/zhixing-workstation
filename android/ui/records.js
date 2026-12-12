// Details and history always resolve the current record by domain and ID.

function itemRecord(domain,row){return {domain,id:row.id||"",title:row.title,row};}
function updateRecordDetails(ref,r,body){
  body.replaceChildren();
  if(!r)muted(data?"此事项已移出当前安排，关联备注仍保存在本机。":"尚无事项快照，关联备注保存在本机。",body);
  else{
    const dl=node("dl",null,body);
    function field(label,value){if(value){node("dt",label,dl);node("dd",value,dl);}}
    field("类别",r.category||r.kind||stationItems.domains[ref.domain]);
    if(ref.domain==="events"){
      field("日期",r.date);field("时间",[r.start,r.end].filter(Boolean).join("–"));field("地点",r.place||"地点待核");
      if(r.id)glassButton("定位课表",()=>atTimetable(r.id),body);
      if(courseStudy(r.id))glassButton("学习依据",()=>{
        const doc=courseStudy(r.id);
        if(!doc || !stationItems.lookup(data,"events",r.id))return;
        if(searchOrigin)searchOrigin.nested=false;
        finishSheet();openSourceNote(doc.path,"course/"+r.id,r.id);
      },body);
      if(data){const n=data.events.indexOf(r);if(n>=0){const a=node("a","加入手机日历",body,"calendar-add");a.href=calendarHref(r,n);}}
    }else if(ref.domain==="tasks"){field("截止",r.due||"未设日期");field("状态",r.done?"已完成":"未完成");}
    else{field("日期",r.until?[r.date,r.until].filter(Boolean).join(" 或 "):r.date||r.timing||(r.archived?"未记录":"具体日期待定"));field("时间",r.time);field("下一步",r.next);field("周次",r.weeks);field("说明",r.note);}
    if(ref.domain!=="tasks")field("状态",r.status);field("来源",stationItems.source(data,r));
  }
 }
function showRecord(ref,savedMessage=""){
  detailState={type:"item",ref};
  const r=restricted()?null:ref.id?stationItems.lookup(data,ref.domain,ref.id):ref.row;
  const body=sheetBody(restricted()?"设备未授权":r?r.title:ref.title);
  updateRecordDetails(ref,r,node("div",null,body,"record-details"));
  if(!ref.id||restricted())return;
  const notes=visibleNotes().filter(n=>n.itemDomain===ref.domain&&n.itemId===ref.id);
  node("h3","事项备注"+(notes.length?" · "+notes.length:""),body);
  for(const n of notes){node("p",n.title,body);workControls(workspaceRows.get("note:"+n.id),body);}
  const form=node("form",null,body),input=node("textarea",null,form);input.placeholder="记下要带的材料或要问的问题";input.setAttribute("aria-label","事项备注");input.maxLength=240;input.required=true;
  const key=JSON.stringify([ref.domain,ref.id]);
  const save=node("button","保存备注",form,"glass-action primary");save.type="submit";
  const draft=drafts.get(key)||{text:"",start:0,end:0,direction:"none"};
  input.value=draft.text;input.setSelectionRange(draft.start,draft.end,draft.direction);
  save.disabled=!input.value.trim();
  function remember(){
    draft.text=input.value;draft.start=input.selectionStart;draft.end=input.selectionEnd;draft.direction=input.selectionDirection;
    if(draft.text)drafts.set(key,draft);else drafts.delete(key);
  }
  input.onselect=input.onblur=remember;
  input.oninput=e=>{remember();save.disabled=e.isComposing||!input.value.trim();};
  let composing=false;
  input.addEventListener("compositionstart",()=>{composing=true;save.disabled=true;});
  input.addEventListener("compositionend",()=>{composing=false;remember();save.disabled=!input.value.trim();});
  const info=node("p",savedMessage,form,"muted");info.setAttribute("role","status");
  form.onsubmit=e=>{
    e.preventDefault();const title=input.value.trim();
    if(!title||save.disabled||composing||!form.isConnected||restricted())return;
    if(!draft.attempt || draft.attempt.note.title!==title){
      const latest=ref.id && stationItems.lookup(data,ref.domain,ref.id);
      const label=[latest?.title||ref.title,latest?.date].filter(Boolean).join(" · ");
      draft.attempt=newNoteAttempt({title,done:false,due:"",focusDay:"",itemId:ref.id,itemDomain:ref.domain,itemTitle:label});
    }
    save.disabled=true;
    try{
      const message=storeNewNote(draft.attempt);
      input.onblur=input.onselect=null;
      drafts.delete(key);requestBackground();showRecord(ref,message);
      const status=sheetPanel.querySelector("form [role=status]");
      status?.scrollIntoView({block:"nearest"});stationMotion.confirm(status);
    }catch(error){info.textContent=error.message;save.disabled=false;}
  };
}
function refreshRecord(ref){
 const box=sheetPanel.querySelector(".record-details");
 if(!box)return;
 const r=restricted()?null:stationItems.lookup(data,ref.domain,ref.id),offset=sheetPanel.scrollTop;
 const focusCalendar=document.activeElement?.matches(".calendar-add");
 sheetPanel.querySelector("#sheetTitle").textContent=r?r.title:ref.title;
 updateRecordDetails(ref,r,box);
 if(focusCalendar)(box.querySelector(".calendar-add")||sheetPanel.querySelector(".sheet-head button")).focus({preventScroll:true});
 sheetPanel.scrollTop=offset;
}
function calendarHref(e,index){return "zhixing://calendar/"+index+"?date="+encodeURIComponent(e.date)+"&title="+encodeURIComponent(e.title);}
function showChange(c){
  phoneInbox.readOne(data,c);if(tab==="今日")render();
  detailState={type:"change",c};
  const body=sheetBody(c.title);muted(stationItems.when(c),body);
  const fields=stationItems.lines(c);
  if(fields.length){const list=node("ul",null,body);fields.forEach(text=>node("li",text,list));}
  else node("p",stationItems.summary(c),body);
  const r=stationItems.lookup(data,c.domain,c.id),source=c.sourceLabel||(r&&stationItems.source(data,r));
  if(source)muted("来源 · "+source,body);
  if(r){glassButton("查看当前事项",e=>descendSheet(()=>showRecord(itemRecord(c.domain,r)),e.currentTarget),body);}
  else{muted("此项已移出当前安排。",body);
    if(visibleNotes().some(n=>n.itemId===c.id&&n.itemDomain===c.domain))glassButton("查看事项备注",e=>descendSheet(()=>showRecord({domain:c.domain,id:c.id,title:c.title}),e.currentTarget),body);}
}
function changeButtons(rows,parent){
  for(const c of rows){
    const b=btn("",()=>descendSheet(()=>showChange(c),b),parent);
    b.className="change-button";if(c.seq!=null)b.dataset.changeSeq=c.seq;
    const text=node("span",null,b);
    const meta=node("small",null,text);if(phoneInbox.attention(data,c))node("em","未读",meta,"change-unread");
    meta.appendChild(document.createTextNode(stationItems.when(c)));node("strong",c.title,text);node("span",stationItems.summary(c),text);const arrow=node("b","›",b);arrow.setAttribute("aria-hidden","true");}
}
function showHistory(restored){
  const history={type:"changes",rows:[]};
  detailState=history;
  const body=sheetBody("全部变化"),list=node("div",null,body);
  const bridge=window.StationFeed,received=stationItems.changes(data),shown=new Set();
  function append(rows){
    const fresh=rows.filter(c=>c && c.id && Number.isSafeInteger(c.seq) && !shown.has(c.seq));
    fresh.forEach(c=>shown.add(c.seq));history.rows.push(...fresh);changeButtons(fresh,list);return fresh.length;
  }
  append(received);
  if(Array.isArray(restored))append(restored);
  if(bridge && typeof bridge.history==="function"){
    const more=glassButton("加载更早变化",()=>{
      const before=shown.size?Array.from(shown).reduce((n,seq)=>Math.min(n,seq),Infinity):0;
      try{
        const page=JSON.parse(bridge.history(before,40));
        if(!Array.isArray(page))throw new Error();
        const start=list.childElementCount;
        if(!append(page)||page.length<40||shown.has(1))more.hidden=true;
        const first=list.children[start];
        if(first && start){
          first.focus({preventScroll:true});
          stationMotion.scene(first,0,"status");
        }
      }catch(ignored){more.textContent="读取失败，点此重试";}
    },body);
    more.hidden=shown.has(1);
    if(!shown.size)more.click();
  }
  if(!shown.size)muted("暂无已收到的变化。",body);
}
function changesHome(){
  const rows=stationItems.changes(data),unread=rows.filter(c=>phoneInbox.attention(data,c));
  const wiki=data?.wikiChanges||[];
  if(!rows.length && !wiki.length && !(data&&data.journalReceived) && !(data&&data.journalPending))return;
  const panel=node("section",null,main,"phone-changes"),line=node("div",null,panel,"section-line");node("h2","最近变化",line);
  if(wiki.length){
    const details=node("details",null,panel,"project");node("summary","Wiki 内容更新 · "+wiki.length,details);
    for(const x of wiki){const row=node("p",x.title+" · "+x.change,details);muted(x.section+" · "+x.at,row);}
  }
  if(unread.length)glassButton("全部已读",()=>{
    phoneInbox.readAll(data);render();
    stationMotion.scene(main.querySelector(".phone-changes"),0,"status");
  },line);
  if(rows.length>2 || (data&&data.journalReceived>0))glassButton("全部变化",showHistory,line);
  if(data && data.journalPending>0)muted("还有 "+data.journalPending+" 条变化待同步。",panel);
  if(rows.length)changeButtons(unread.concat(rows.filter(c=>unread.indexOf(c)<0)).slice(0,2),panel);else muted("暂无事项变更。",panel);
}
function recordButton(domain,item,parent,cls){
 const button=btn("",()=>showRecord(itemRecord(domain,item)),parent);
 button.type="button";button.className=cls;if(item.id)button.dataset.recordId=domain+"/"+item.id;return button;
}

function eventRow(e,parent=main,conflict=false){
 const row=recordButton("events",e,parent,"entry record-row");
 const t=node("span",e.start||"待核",row,"clock");node("small",e.end||e.kind,t);
 const body=node("span",null,row);node("strong",e.title,body);node("span",e.place||"地点待核",body,"muted");
 if(conflict)node("span","时间冲突",body,"note");
 if(!stationAgenda.timed(e))node("span","上课时间待核",body,"note");
 if(e.status && e.status.includes("待"))node("span",e.status,body,"note");
 (e.warnings||[]).forEach(w=>node("span",w,body,"note"));
 for(const x of e.transfers||[])node("span",x.first===e.title?"下课后 "+x.minutes+" 分钟到「"+x.second+"」":"距「"+x.first+"」下课 "+x.minutes+" 分钟",body,"note");
}
function clubActivities(day,clock){
 const groups=["成员提交截止","内部计划","正式通知","类别待核"];
 function category(a){
   if(groups.includes(a.category))return a.category;
   if(a.status==="截止已明确")return "成员提交截止";
   return "类别待核";
 }
 function row(a,parent){
   const card=recordButton("activities",a,parent,"activity record-row");
   node("strong",a.title,card);
   const when=a.until?(a.date+" 或 "+a.until+" · 择一待核"):(a.date||a.timing||(a.archived?"":"具体日期待定"));
   if(when)node("span",when+(a.time?" "+a.time:""),card,"clock");
   if(a.status)node("span",a.status,card,"muted");
   if(a.next)node("span",a.next,card);
   if(a.sourceLabel)node("span","来源 · "+a.sourceLabel,card,"muted");
 }
 const items=data.activities;
 if(!items.length){muted("暂无已同步的协会事项。");return;}
 const current=[],old=[];
 for(const a of items){
   const last=a.until||a.date;
   const past=last&&(last<day||(last===day&&a.time&&a.time<clock));
   (a.archived||past?old:current).push(a);
 }
 for(const name of groups){const list=current.filter(a=>category(a)===name);if(list.length){node("h3",name);list.forEach(a=>row(a,main));}}
 if(old.length){const archive=node("details",null,main,"project");node("summary","历史事项 · "+old.length,archive);old.forEach(a=>row(a,archive));}
}
function tasks(limit){
 const items=(data.tasks||[]).filter(t=>!t.done);for(const t of items.slice(0,limit)){const row=recordButton("tasks",t,main,"task record-row");node("strong",t.title,row);if(t.due)node("span",t.due+" 截止",row,"muted");}return items.length;
}
function pending(day){const n=Math.floor((ref(day)-ref(data.semester))/(7*ms))+1;return data.unscheduled.filter(e=>String(e.weeks).split(",").some(x=>{const parts=x.split("-").map(Number);return n>=parts[0]&&n<=(parts[1]||parts[0]);}));}

function recordPage(day,clock){
 changesHome();
 const local=visibleNotes().filter(t=>!t.done&&(t.focusDay===day||t.due));
 if(local.length){
   const box=node("section",null,main);
   node("small",local.length+" 项",node("h2","随手记  ",box),"muted");
   local.forEach(t=>localTodo(t,box));
 }
 node("h2","个人待办");if(!tasks())muted("暂无未完成待办。");
 node("h2","电科协事项");clubActivities(day,clock);
 const notes=pending(day);if(notes.length){node("h2","本周待核");for(const e of notes){const row=node("article",null,main,"activity");node("strong",e.title,row);muted(e.note,row);}}
}
