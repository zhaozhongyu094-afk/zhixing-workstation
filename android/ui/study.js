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
       const current=phoneReview(id),from=stationReview.fraction();
       if(current?.reviewed===r.reviewed && (current.record?.rev||0)===rev && !current.record?.problem &&
          workEdit("review:"+id,!r.reviewed,rev)){
         const point=wikiMark();
         render();restoreWikiMark(point);stationReview.feedback(r,from);
       }else muted("状态已变化，请刷新后核对。",detail);
     },actions);
     mark.disabled=!!r.record?.problem;
     mark.setAttribute("aria-pressed",String(r.reviewed));
     workControls(r.record,detail);
   }
 });
}
