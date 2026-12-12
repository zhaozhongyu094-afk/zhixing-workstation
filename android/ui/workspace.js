// Local notebook ownership and the native revisioned queue are separate.

const packetKey="zhixing-phone-tools-v1";
const defaultTools=()=>({items:[],until:0,duration:1500,focusCount:0});
let storageWarning=false;
function readTools(raw){
 try{const tools=JSON.parse(raw);if(tools&&Array.isArray(tools.items))return Object.assign(defaultTools(),tools);}catch(ignored){}
 return null;
}
let localTools=(()=>{
 let stored=null;
 try{if(window.StationNotebook)stored=readTools(StationNotebook.read());}catch(ignored){}
 if(stored)return stored;
 try{stored=readTools(localStorage.getItem(packetKey));}catch(ignored){}
 if(stored&&window.StationNotebook){try{StationNotebook.save(JSON.stringify(stored));}catch(ignored){}}
 return stored||defaultTools();
})();
let workspaceRows=new Map(),workspaceLoaded=false,workFingerprint="";
const workEnabled=()=>Boolean(!restricted() && data?.features?.workspace===true && window.StationWorkspace);
// Only locally created notes retain their device ownership when shared access is withdrawn.
if(!localTools.workspaceMigrated)for(const item of localTools.items)item.owned=true;
function visibleNotes(){
 return workEnabled()?localTools.items:localTools.items.filter(item=>item.owned);
}
function noteValue(item){
 const value={title:item.title,done:!!item.done,due:item.due||"",focusDay:item.focusDay||""};
 for(const k of ["itemId","itemDomain","itemTitle"])if(item[k])value[k]=item[k];
 return value;
}
function newNoteAttempt(value){
 const uuid=()=>window.StationWorkspace?.uuid?.() || crypto.randomUUID();
 return {note:{...value,id:uuid()},opId:uuid()};
}
function storeNewNote(attempt){
 const note=attempt.note,key="note:"+note.id,text=JSON.stringify(noteValue(note));
 const index=localTools.items.findIndex(item=>String(item.id)===String(note.id));
 if(index<0 && visibleNotes().length>=100)throw Error("已有 100 条随手记，可先清理已完成项。");
 const shared=workEnabled() && !restricted();
 if(shared){
   try{
     readWork();
     const row=workspaceRows.get(key);
     if(row){
       if(row.problem || !row.text || JSON.stringify(noteValue(JSON.parse(row.text)))!==text)throw Error("内容已变化");
     }else{
       const bridge=window.StationWorkspace;
       const ok=bridge.saveOnce?bridge.saveOnce(key,text,0,attempt.opId):bridge.save(key,text,0);
       if(!ok)throw Error("队列写入失败");
       // Read the native revision before exposing completion and undo.
       // Retrying an uncertain write reuses the same note and operation ID.
       readWork();
       const saved=workspaceRows.get(key);
       if(!saved?.rev || saved.problem || !saved.text || JSON.stringify(noteValue(JSON.parse(saved.text)))!==text)
         throw Error("本机队列尚未确认");
     }
   }catch{throw Error("保存未确认，文字仍在输入框，可重试。");}
 }
 note.owned=true;
 if(!shared && (restricted()||localTools.workspaceMigrated))note.localOnly=true;
 if(index<0)localTools.items.unshift(note);
 if(!saveNotebook()){
   if(index<0&&!shared)localTools.items.shift();
   throw Error(shared?"已进入同步队列，本机索引尚未写入，保留原文以便重试。":"暂时无法写入本机，文字仍在输入框，可重试。");
 }
 return shared?(workspaceRows.get(key)?.syncState?"已存本机 · 等待同步回执":"已存本机 · 已同步"):"已存本机";
}
function workEdit(key,value,rev=workspaceRows.get(key)?.rev||0){
 if(!workEnabled())return false;
 const ok=StationWorkspace.save(key,JSON.stringify(value),rev);
 if(ok)readWork();return ok;
}
function readWork(){
 const view=JSON.parse(StationWorkspace.read());
 if(!Array.isArray(view.entries))throw Error("读取同步队列失败");
 workspaceRows=new Map(view.entries.map(x=>[x.id,x]));
}
function workRefresh(){
 if(!workEnabled())return false;
 readWork();
 // Recover pre-upgrade notebook entries before applying the first remote view.
 if(!localTools.workspaceMigrated)for(const item of localTools.items.filter(item=>!item.localOnly)){
   const key="note:"+item.id;
   if(!workspaceRows.has(key) && !workEdit(key,noteValue(item)))throw Error("旧随手记尚待导入");
 }
 localTools.workspaceMigrated=true;
 const existing=new Map(localTools.items.map(item=>[String(item.id),item]));
 // A missing row can mean an offline or incomplete view. Only a returned tombstone deletes an owned note.
 const notes=localTools.items.filter(item=>item.localOnly || item.owned&&!workspaceRows.has("note:"+item.id));
 for(const [id,row] of workspaceRows){
   if(!id.startsWith("note:") || row.text==null)continue;
   const key=id.slice(5),item={...noteValue(JSON.parse(row.text)),id:key};
   if(existing.get(key)?.owned)item.owned=true;
   notes.push(item);
 }
 const todayOrder=new Map(localTools.items.map((x,i)=>[String(x.id),i]));
 notes.sort((a,b)=>(todayOrder.get(a.id)??-1)-(todayOrder.get(b.id)??-1));
 localTools.items=notes;
 workspaceLoaded=true;
 const fingerprint=JSON.stringify([...workspaceRows.values()]);
 const changed=workFingerprint!==fingerprint;workFingerprint=fingerprint;
 saveNotebook();return changed;
}
window.stationWorkspaceUpdated=()=>{
 try{if(workRefresh() && !(tab==="学习"&&projectMode==="Wiki") && !(tab==="记录"&&toolMode==="diary"))requestBackground();}
 catch(e){storageWarning=true;}
};
function workControls(row,parent){
 if(!row)return;
 if(restricted()){muted("仅本机 · 等待设备授权",parent);return;}
 if(!row.problem){muted(row.syncState?"已存本机 · 等待电脑回执":"已同步",parent);return;}
 muted("有一处编辑需要核对，已保留本机草稿。",parent);
 function describe(raw){
   if(raw==null)return "已删除";
   const value=JSON.parse(raw);
   return value?.title??(typeof value==="boolean"?(value?"已复习":"未复习"):value?.until?new Date(value.until).toLocaleTimeString():"已结束");
 }
 const local=describe(row.text);muted("电脑版本 · "+describe(row.problem.current?.text),parent);muted("本次修改 · "+local,parent);
 if(row.problem.at)muted("冲突时间 · "+row.problem.at,parent);
 if(row.text!=null)glassButton("复制本次修改",async()=>{
   try{await navigator.clipboard.writeText(local);}
   catch{const field=node("textarea",null,parent);field.readOnly=true;field.value=local;field.setAttribute("aria-label","选中后可复制本次修改");field.focus();field.select();}
 },parent);
 for(const [keep,label] of [[false,"采用电脑版本"],[true,"确认采用本次修改"]]){
   if(keep && row.problem.currentRev==null)continue;
   glassButton(label,()=>{
     if(!workEnabled()||!parent.isConnected)return;
     try{
       readWork();const latest=workspaceRows.get(row.id);
       if(!latest || latest.text!==row.text || JSON.stringify(latest.problem)!==JSON.stringify(row.problem)){
         muted("冲突内容已变化，请重新核对。",parent);return;
       }
       if(!StationWorkspace.resolve(row.id,keep,row.problem.currentRev??0)){
         muted("状态已变化，请重新核对。",parent);return;
       }
       workRefresh();
       if(detailState?.type==="item")showRecord(detailState.ref);
       else if(tab==="记录"&&toolMode==="notes")renderNoteList();
       else render();
     }catch{muted("核对未完成，请刷新后重试。",parent);}
   },parent);
 }
}
function saveNotebook(){
 const json=JSON.stringify({...localTools,items:localTools.items.filter(x=>x.owned)});
 try{
   if(window.StationNotebook){
     if(!StationNotebook.save(json))throw Error();
     try{localStorage.setItem(packetKey,json);}catch{}
   }else localStorage.setItem(packetKey,json);
   storageWarning=false;return true;
 }catch{storageWarning=true;return false;}
}
const phoneInbox=stationItems.changeInbox(()=>localTools.changeCursor,v=>{localTools.changeCursor=v;saveNotebook();});
