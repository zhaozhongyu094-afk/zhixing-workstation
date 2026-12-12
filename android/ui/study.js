// No course names, note paths or progress are guessed from display text.
let focusSubjectKey="";
function studyDoc(ref){
 return /^[0-9a-f]{64}$/.test(ref||"") && localDocs().find(d=>d.sourceRef===ref);
}
function courseStudy(id){
 const p=data?.plan;
 return id && studyDoc((p?.weekly||p?.items||[]).find(r=>r.origin==="study" && r.eventId===id)?.sourceRef);
}
function phoneReviewRows(){
 if(restricted())return [];
 const plan=data?.plan||{},prefix="期末 · ";
 if(!Array.isArray(plan.finals))return (plan.items||[]).filter(p=>p.title?.startsWith(prefix))
   .map(p=>({title:p.title.slice(prefix.length),action:p.action,reason:p.reason}));
 return plan.finals.map(p=>{
   const id=stationReview.key(p);
   const canWrite=id && workEnabled() && workspaceLoaded;
   const record=canWrite && workspaceRows.get("review:"+id);
   return {...p,record,reviewed:canWrite?(record?record.text==="true":p.reviewed===true):undefined};
 });
}
function phoneReview(id){
 return id && phoneReviewRows().find(p=>stationReview.key(p)===id);
}
function openPhoneReview(id,resume=false){
 const row=phoneReview(id);
 if(!row)return;
 stationReview.select(row,resume);
 choose("学习","期末复习",{fresh:true});
}
function mountPhoneReview(day){
 const host=node("section",null,main,"review-board"),rows=phoneReviewRows();
 stationReview.mount(host,rows,{
   today:day,empty:"当前快照没有可在手机查看的期末科目。",
   caption:rows.length&&!rows.some(r=>r.reviewed!=null)?"只读 · 复习进度暂不可用":"",
   sourceMissing:"手机未保存对应原文，可在设备与同步中更新离线笔记。",
   sources:r=>[["查看依据",r.sourceRef],["范围底稿",r.detailSourceRef]].filter(([,ref])=>studyDoc(ref))
     .map(([label,ref])=>({label,open(){
       const id=stationReview.key(r),current=phoneReview(id),doc=studyDoc(ref);
       if(doc && current && [current.sourceRef,current.detailSourceRef].includes(ref))openSourceNote(doc.path,"review/"+id);
     }})),
   focus(r){
     if(nativeFocus)applyNativeFocus(nativeFocus.read());
     const id=stationReview.key(r);
     if(!host.isConnected || !phoneReview(id))return;
     if(localTools.until && focusSubjectKey!==id){
       const box=host.querySelector(".review-actions");
       if(!box.querySelector("small"))node("small","已有专注进行中，请先在记录中结束本轮。",box);
       return;
     }
     focusSubjectKey=id;
     choose("记录","focus",{fresh:true});
   },
   status(r,actions,detail){
     if(typeof r.reviewed!=="boolean")return;
     const id=stationReview.key(r),rev=r.record?.rev||0;
     const mark=btn(r.reviewed?"已复习 · 撤销":"标记已复习",()=>{
       if(!mark.isConnected||mark.disabled)return;
       mark.disabled=true;
       const from=stationReview.fraction(),key="review:"+id;
       function notify(message){
         const parent=main.querySelector(".review-detail")||host;
         const line=parent.querySelector(".review-result")||node("p",null,parent,"muted review-result");
         line.setAttribute("role","status");line.textContent=message;
       }
       try{
         readWork();
         const current=phoneReview(id);
         if(current?.reviewed!==r.reviewed || (current.record?.rev||0)!==rev || current.record?.problem){
           const point=wikiMark();render();restoreWikiMark(point);notify("状态已变化，请重新核对。");return;
         }
         if(!workEdit(key,!r.reviewed,rev))throw Error();
         const stored=workspaceRows.get(key);
         if(!stored || stored.rev<=rev)throw Error();
         const point=wikiMark();render();restoreWikiMark(point);
         if(stored.problem || stored.text!==String(!r.reviewed))notify("状态已变化，请重新核对。");
         else{stationReview.feedback(r,from);stationMotion.confirm();}
       }catch{
         notify("保存未确认，请重试。");
       }finally{
         if(mark.isConnected)mark.disabled=false;
       }
     },actions);
     mark.disabled=!!r.record?.problem;
     mark.setAttribute("aria-pressed",String(r.reviewed));
     workControls(r.record,detail);
   }
 });
}

function studyCard(p,parent){
 const box=node("article",null,parent,"activity");
 if(p.id||p.sourceRef)box.dataset.studyId=p.id||p.sourceRef;
 node("strong",p.title,box);node("p",p.action,box);
 if(p.doneWhen)node("p","完成标准 · "+p.doneWhen,box);
 if(p.reason)muted(p.reason,box);
 if(p.origin==="study"){
   const ref=p.sourceRef,doc=/^[0-9a-f]{64}$/.test(ref||"") && localDocs().find(d=>d.sourceRef===ref);
   if(doc){
     const button=btn("查看依据 · "+doc.title,()=>openSourceNote(doc.path,box.dataset.studyId),box);
     button.className="record-link";
   }else muted(ref?"依据文档尚未保存在手机上。":"当前快照未提供可定位的依据文档。",box);
 }else if(p.sourceLabel)muted("来源 · "+p.sourceLabel,box);
}
function studySection(day,parent,home){
 const plan=restricted()?{}:data?.plan||{},reviewed=plan.reviewed,rows=plan.study||[];
 const current=reviewed===day && !["cached","unavailable"].includes(plan.reviewStatus);
 const heading=current?"今日学习建议":rows.length?"最近核对的学习建议":"学习建议";
 node("h2",heading,parent);
 const status={first:"首次记录学习建议",changed:"该次核对发现学习建议有变化",unchanged:"该次核对没有新的学习事实",
               cached:"来源读取异常，沿用上次有效核对",unavailable:"尚无有效学习核对记录"}[plan.reviewStatus];
 const details=[reviewed?"内容核对日 · "+reviewed:"",status];
 if(reviewed && reviewed<day)details.push("手机尚未收到今天的核对记录");
 if(details.some(Boolean))muted(details.filter(Boolean).join(" · "),parent);
 if(rows.length)(home?rows.slice(0,1):rows).forEach(p=>studyCard(p,parent));
 else muted(data?"当前快照没有可查看的学习建议。":"尚未收到学习建议快照。",parent);
 if(home && rows.length>1)glassButton("查看全部 "+rows.length+" 条学习建议",()=>choose("学习","学习建议",{fresh:true}),parent);
 node("p",syncSummary(),parent,"study-sync muted");
}

function studyPage(day,opened){
 const modes=node("div",null,main,"modes");modes.setAttribute("role","group");modes.setAttribute("aria-label","项目与学习");
 for(const mode of ["学习建议","期末复习","Wiki","项目列表"]){
   const control=btn(mode,()=>{if(mode!==projectMode)studyReturn=null;chooseMode(modes,"学习",mode);},modes);control.setAttribute("aria-pressed",String(mode===projectMode));
 }
 if(projectMode==="Wiki"){wikiPage();return;}
 if(!data){muted("尚无项目快照，离线笔记请打开 Wiki。");return;}
 const plan=data.plan||{};
 const items=plan.items||[],prefix="期末 · ";
 if(projectMode==="期末复习"){
   mountPhoneReview(day);
 }else if(projectMode==="学习建议"){
 readingShortcut(main);
 studySection(day,main,false);
 node("h2","未来 7 天 · 建议草稿");
 if(plan.fromDay&&plan.throughDay)muted(plan.fromDay+" 至 "+plan.throughDay+(plan.throughDay<day?" · 已过期，可刷新快照":""));
 const weekly=plan.weekly||items.filter(p=>!p.title?.startsWith(prefix));weekly.forEach(p=>studyCard(p,main));
 if(!weekly.length)muted("当前快照没有可在手机查看的周建议。");
 if(plan.goals && plan.goals.length){const box=node("details",null,main,"project");node("summary","近期目标 · 草稿",box);plan.goals.forEach(p=>studyCard(p,box));}
 }else if(projectMode==="项目列表"){
 if(!data.projects.length)muted("尚无已同步项目。");
 let archive=null;
 for(const p of data.projects){
 if(p.phase==="已归档" && !archive){archive=node("details",null,main,"project");node("summary","历史项目",archive);}
 const row=node("details",null,p.phase==="已归档"?archive:main,"project");row.dataset.project=p.id;row.open=opened.includes(p.id);
 const summary=node("summary",null,row);node("strong",p.name,summary);node("small",p.field,summary);
 const body=node("div",null,row,"project-content");muted(p.phase,body);if(p.next)node("p","下一步 · "+p.next,body);if(p.description)muted(p.description,body);}
 }
}
