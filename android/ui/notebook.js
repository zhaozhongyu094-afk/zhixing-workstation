// Editor and action handlers for notes, completion, undo and the record subpages.

const noteAction=document.getElementById("note-action");
let noteUndoTimer=0;
function noteVersion(note){
 const row=workspaceRows.get("note:"+note.id);
 if(workEnabled() && !note.localOnly)return row&&!row.problem?"shared/"+row.rev:null;
 if(localTools.workspaceMigrated&&!note.localOnly)return null;
 return "local/"+(note.localRev||0);
}
function reviseNote(id,expected,done){
 const item=visibleNotes().find(n=>String(n.id)===String(id));
 if(!item||!expected)return false;
 const key="note:"+item.id,shared=workEnabled()&&!item.localOnly;
 try{
   if(shared)readWork();
   if(noteVersion(item)!==expected)return false;
   if(shared){
     const value=done===null?null:{...noteValue(item),done};
     if(!workEdit(key,value) || workspaceRows.get(key)?.problem)return false;
   }
   const i=localTools.items.indexOf(item),oldDone=item.done,rev=item.localRev||0;
   if(done===null)localTools.items.splice(i,1);else{item.done=done;item.localRev=rev+1;}
   if(!saveNotebook()&&!shared){
     if(done===null)localTools.items.splice(i,0,item);else{item.done=oldDone;item.localRev=rev;}
     return false;
   }
   return true;
 }catch{return false;}
}
function refreshWorkspaceNotes(){
 if(workEnabled())try{workRefresh();}catch{storageWarning=true;}
}
function repaintNotes(){
 if(!["今日","事项"].includes(tab)&&!(tab==="记录"&&toolMode==="notes"))return;
 const mark=stationPosition.capture(main,68);
 if(tab==="记录")renderNoteList();else render();
 stationPosition.restore(main,mark);
 stationChrome.resetTravel();
}
function clearNoteAction(){
 clearTimeout(noteUndoTimer);
 if(noteAction.contains(document.activeElement))nav.querySelector('[aria-pressed="true"]')?.focus({preventScroll:true});
 noteAction.replaceChildren();
}
function noteNotice(message,action){
 clearNoteAction();
 node("span",message,noteAction);
 if(action){
   const undo=glassButton("撤销",()=>{
     if(!undo.isConnected||Date.now()>action.expires)return;
     const changed=reviseNote(action.id,action.version,action.before);
     if(!changed)refreshWorkspaceNotes();
     repaintNotes();
     noteNotice(changed?"已撤销。":"记录已有新版本，已保留当前内容。");
     if(changed)stationMotion.confirm();
   },noteAction);
   if(document.documentElement.classList.contains("keyboard-input"))undo.focus({preventScroll:true});
 }
 noteUndoTimer=setTimeout(clearNoteAction,action?6000:3200);
 stationMotion.scene(noteAction,0,"status");
}
function toggleNote(item,expected){
 const before=item.done;
 if(!reviseNote(item.id,expected,!before)){
   refreshWorkspaceNotes();repaintNotes();noteNotice("记录已变化或未能保存，请重新核对。");return;
 }
 const current=visibleNotes().find(n=>String(n.id)===String(item.id));
 const version=current&&noteVersion(current);
 repaintNotes();
 noteNotice(before?"已恢复待办":"已标记完成",version?{id:item.id,before,version,expires:Date.now()+6000}:null);
 stationMotion.confirm();
}
function localTodo(t,box){
 const row=node("div",null,box,"todo-row writable"),version=noteVersion(t);
 const check=btn("",()=>toggleNote(t,version),row);check.disabled=!version;
 row.dataset.note=t.id;check.setAttribute("aria-pressed",String(t.done));check.setAttribute("aria-label",(t.done?"恢复待办":"标记完成")+" · "+t.title);
 const go=btn(t.title,()=>locateNote(t),row);go.className="priority-choice";
 node("small",t.focusDay===china().slice(0,10)?"今日重点":t.due,row,"muted");
}

let noteDraft={body:"",due:"",pin:false},noteAttempt=null,noteMessage="";
window.stationHasDrafts=()=>Boolean((main.querySelector("#notebook textarea")?.value??noteDraft.body).trim() || drafts.size || window.stationDiary?.hasDrafts?.());
function notePage(){
 const book=node("section",null,main,"utility notebook");book.id="notebook";
 const head=node("div",null,book,"section-line");node("h2","写一条",head);node("small",workEnabled()&&!restricted()?"已启用跨端同步":"仅本机",head,"muted");
 const form=node("form",null,book);
 const body=node("textarea",null,form);body.required=true;body.maxLength=240;body.placeholder="记下作业、想法，或下一步要做的事…";body.setAttribute("aria-label","随手记内容");
 const line=node("div",null,form,"note-actions");
 const options=node("details",null,line,"note-options");
 node("summary","日期与重点",options);
 const settings=node("div",null,options,"note-fields");
 const dateLabel=node("label",null,settings);node("span","截止日期",dateLabel);
 const field=node("input",null,dateLabel);field.type="date";field.setAttribute("aria-label","可选截止日期");
 const pinLabel=node("label",null,settings),pin=node("input",null,pinLabel);pin.type="checkbox";node("span","设为今日重点",pinLabel);
 const submit=node("button","保存",line,"glass-action primary");submit.type="submit";
 body.value=noteDraft.body;field.value=noteDraft.due;pin.checked=noteDraft.pin;options.open=!!noteDraft.options;
 body.setSelectionRange(noteDraft.start||0,noteDraft.end||0,noteDraft.direction||"none");
 let composing=false;
 function ready(){submit.disabled=composing||!body.value.trim();}
 body.addEventListener("compositionstart",()=>{composing=true;ready();});
 body.addEventListener("compositionend",()=>{composing=false;ready();});
 body.addEventListener("input",ready);ready();
 const feedback=node("p",storageWarning?"暂时无法写入本机，请保留输入内容。":noteMessage,book,"note-feedback");feedback.setAttribute("role","status");
 form.addEventListener("input",()=>{
   if(!composing){
     noteMessage="";
     feedback.textContent=body.value.trim()?"本次会话草稿":"";
   }
 });
 form.onsubmit=event=>{
   event.preventDefault();const title=body.value.trim();
   if(!title||composing||submit.disabled||!form.isConnected)return;
   const value={title,done:false,due:field.value,focusDay:pin.checked?china().slice(0,10):""};
   if(!noteAttempt||JSON.stringify(noteValue(noteAttempt.note))!==JSON.stringify(value))noteAttempt=newNoteAttempt(value);
   submit.disabled=true;
   try{
     noteMessage=storeNewNote(noteAttempt);noteAttempt=null;
     form.reset();options.open=false;render();
     stationMotion.confirm(main.querySelector(".note-feedback"));
     stationMotion.scene(main.querySelector(".note-list .local-item"),0,"status");
   }
   catch(error){feedback.textContent=error.message;submit.disabled=false;}
 };
 renderNoteList();
}
function renderNoteList(){
 main.querySelector(".note-list")?.remove();
 const list=node("section",null,main,"note-list"),visible=visibleNotes();
 const pending=visible.filter(item=>!item.done),finished=visible.filter(item=>item.done);
 const title=node("div",null,list,"section-line");node("h2","我的记录",title);node("small",pending.length+" 条待处理",title,"muted");
 if(!pending.length)muted(finished.length?"待处理记录已清空。":"写下第一条后，会保存在这里。",list);
 const renderItem=(item,parent)=>{
   const p=node("div",null,parent,"local-item"),label=node("label",null,p),mark=node("input",null,label);mark.type="checkbox";mark.checked=item.done;p.dataset.note=item.id;
   const version=noteVersion(item);mark.disabled=!version;mark.onchange=()=>toggleNote(item,version);
   node("span",item.title,label);
   workControls(workspaceRows.get("note:"+item.id),p);
   if(!version&&!workEnabled())muted("本机留存 · 待授权后可修改",p);
   if(item.itemId && item.itemDomain&&!restricted()){const r=!restricted()&&stationItems.lookup(data,item.itemDomain,item.itemId);
     const ref={domain:item.itemDomain,id:item.itemId,title:item.itemTitle||"关联事项"};
     btn("关联 · "+(r?r.title:ref.title),()=>showRecord(ref),p).className="record-link";
   }
   const meta=[item.focusDay===china().slice(0,10)?"今日重点":"",item.due?item.due+" 截止":""].filter(Boolean);
   if(meta.length)muted(meta.join(" · "),p);
 };
 pending.forEach(item=>renderItem(item,list));
 if(finished.length){
   const archive=node("details",null,list,"note-archive");archive.open=completedOpen;archive.ontoggle=()=>{if(archive.isConnected)completedOpen=archive.open;};
   node("summary","已完成 · "+finished.length,archive);finished.forEach(item=>renderItem(item,archive));
   const cleanup=finished.map(item=>[item.id,noteVersion(item)]).filter(([,version])=>version);
   if(!cleanup.length)return;
   glassButton("清理已完成",()=>{
     if(archive.querySelector(".clear-confirm"))return;
     const row=node("div",null,archive,"utility-actions clear-confirm");
     glassButton("确认清理",()=>{
       const removed=cleanup.filter(([id,version])=>reviseNote(id,version,null)).length;
       if(removed!==cleanup.length)refreshWorkspaceNotes();
       repaintNotes();
       noteNotice(removed===cleanup.length?"已清理已完成记录。":"已保留有新版本或未确认的记录。");
       if(removed===cleanup.length)stationMotion.confirm();
     },row);
     glassButton("取消",()=>{row.remove();stationMotion.scene(archive.querySelector("summary"),0,"status");},row);
     stationMotion.scene(row,0,"status");
   },archive);
 }
}
let completedOpen=false;

function toolsPage(){
 const modes=node("div",null,main,"modes tool-modes");modes.setAttribute("role","group");modes.setAttribute("aria-label","笔记与专注");
 for(const [key,title] of [["notes","笔记"],["diary","今日日记"],["focus","专注计时"]]){
   const button=btn(title,()=>chooseMode(modes,"记录",key),modes);button.setAttribute("aria-pressed",String(toolMode===key));
 }
 if(toolMode==="diary"){
   const b=window.StationDiary;
   stationDiary.mount(main,b?{mobile:true,preview:b.isPreview?.()===true,show:async d=>JSON.parse(await b.show(d)),apply:async op=>JSON.parse(await b.apply(JSON.stringify(op))),
      resolve:async(...args)=>JSON.parse(await b.resolve(...args)),refresh:()=>b.refresh()}:null);
 }else if(toolMode==="focus")focusPage();else notePage();
}
