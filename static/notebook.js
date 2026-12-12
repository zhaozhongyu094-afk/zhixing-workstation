/* Window-scoped drafts and focus sessions, independent of the current view. */
"use strict";
window.createStationNotebook=({readOnlyPreview,composingFields})=>{
  const freshNote={title:""};
  const noteEdits=new Map(),noteOps=new Map(),noteWrites=new Set();
  const focusTasks=new Map(),focusRecords=new Map();
  let pendingFocusTask;
  // The single focus row has a monotonically increasing revision. Reserve a note ID per completed revision.
  const focusNoteId=rev=>"note:671baeed-86d7-5399-9692-"+rev.toString(16).padStart(12,"0");
  async function sharedNotebook(snapshot,task){
    if(readOnlyPreview())return;
    if(!snapshot){
      const current=window.Work.modalRequest();
      try{snapshot=await window.Work.api("/api/workspace/show",{});}
      catch(error){if(current())throw error;return;}
      if(!current())return;
    }
    const rows=snapshot.entries;
    let focus=rows.find(r=>r.id==="focus");
    let session=focus?.text?JSON.parse(focus.text):{until:0,duration:1500,focusCount:0,finished:false};
    if(task?.subjectKey && session.until && focusTasks.get(focus.rev)?.subjectKey!==task.subjectKey){
      window.Work.toast("已有专注进行中，请先在随手记与专注中结束本轮。");
      return;
    }
    const visibleNotes=entries=>entries.filter(r=>r.id.startsWith("note:") && r.text!=null).reverse();
    let notes=visibleNotes(rows);
    window.Work.modal("随手记与专注",'<form class="task-form" id="shared-note"><label>随手记<input required maxlength="240" name="title"></label><button class="v-button">保存</button></form><div id="shared-list" class="task-list"></div>'+
      '<h3>专注</h3><p id="shared-clock"></p><button class="v-button" id="shared-timer"></button> <button class="v-button" id="focus-record" hidden>保存本轮记录</button><p id="shared-feedback" role="status"></p>',{push:!!task});
    const form=document.querySelector("#shared-note"),list=document.querySelector("#shared-list"),feedback=document.querySelector("#shared-feedback");
    const timer=document.querySelector("#shared-timer"),out=document.querySelector("#shared-clock"),record=document.querySelector("#focus-record");
    if(task?.subjectKey){
      const section=document.createElement("section");
      section.className="review-session";
      const heading=document.createElement("h3");
      heading.textContent=task.title;
      const label=out.previousElementSibling;
      form.before(section);
      section.append(label,heading,out,timer,record);
    }
    const dirty=new Set();
    let saving=0,polling=false,ticks=0,editSerial=0;
    const lines=new Map();
    function updateClock(){
      const remaining=session.until-Date.now();
      const linked=focusTasks.get(focus?.rev)||(!session.until&&!session.finished?task:null);
      const phase=remaining>0?new Date(remaining).toISOString().slice(14,19):session.until>0?"时间已到":session.finished?"本轮已结束":"待开始";
      out.textContent=(linked && (!task?.subjectKey || linked.subjectKey!==task.subjectKey)?linked.title+" · ":"")+phase;
      timer.textContent=session.until>0?(remaining>0?"结束专注":"完成本轮"):"开始 25 分钟";
      record.hidden=!session.finished||!focus?.rev||focusRecords.get(focus.rev)?.saved===true||notes.some(n=>n.id===focusNoteId(focus.rev));
    }
    async function save(button,id,value,rev,onSaved,onAdopt){
      if(button.disabled||noteWrites.has(id))return;
      const text=JSON.stringify(value),last=noteOps.get(id),checkedDraft=noteEdits.get(id);
      editSerial++;
      const op=last?.itemId===id && last.text===text && last.baseRev===rev ? last :
        {schemaVersion:1,date:"workspace",type:"work.set",itemId:id,opId:crypto.randomUUID(),baseRev:rev,text};
      noteOps.set(id,op);noteWrites.add(id);button.disabled=true;saving++;
      delete feedback.dataset.conflict;
      try{
        const result=await window.Work.api("/api/workspace/apply",op);
        if(result.status==="applied"){
          const unchanged=onSaved(result.current);noteOps.delete(id);
          feedback.textContent=unchanged===false?"先前修改已存本机，当前输入仍是草稿。":"已存本机。";
          if(!form.isConnected)window.Work.toast("记录已存本机。");
          else if(unchanged!==false)stationMotion.confirm(feedback);
        }else if(result.status==="conflict"){
          feedback.textContent="另一端已修改，保留了你的输入。";
          if(id==="focus"&&result.current?.text){
            focus=result.current;session=JSON.parse(focus.text);noteOps.delete(id);updateClock();
            feedback.textContent="专注状态已被另一端修改，请核对当前计时。";
          }else if(form.isConnected&&onAdopt){
            // A confirmation belongs only to the exact draft displayed during
            // the conflict. Never apply it to an edit typed after this write.
            function currentDraft(){
              if(form.isConnected && noteEdits.get(id)===checkedDraft)return true;
              feedback.textContent="草稿已再次修改，请重新保存并核对。";
              return false;
            }
            if(!currentDraft())return;
            const latest=result.current?.text?JSON.parse(result.current.text):null;
            const excerpt=document.createElement("p"),accept=document.createElement("button"),copy=document.createElement("button");
            excerpt.textContent="本机核对 "+new Date().toLocaleTimeString()+" · 当前版本 "+(latest?latest.title+(latest.done?"（已完成）":""):"已移除");
            accept.textContent="放弃草稿，保留当前版本";accept.className="v-button";
            accept.onclick=()=>{
              if(!currentDraft())return;
              editSerial++;
              noteEdits.delete(id);noteOps.delete(id);
              const old=lines.get(id);
              dirty.delete(old);
              if(latest)showNote(result.current);
              else{old?.remove();lines.delete(id);}
              feedback.textContent=latest?"已保留当前版本。":"已确认移除。";
              lines.get(id)?.querySelector("input")?.focus({preventScroll:true});
            };
            copy.textContent="复制我的草稿";copy.className="v-button";
            copy.onclick=async()=>{
              const input=button.parentElement.querySelector('[aria-label="记录内容"]');
              try{await navigator.clipboard.writeText(input.value);}
              catch{input.focus();input.select();window.Work.toast("已选中草稿，可以复制。");}
            };
            feedback.append(excerpt,copy,accept);
            feedback.dataset.conflict=id;
            if(latest){
              const adopt=document.createElement("button");adopt.className="v-button";adopt.textContent="采用我的修改";
              adopt.onclick=()=>{if(currentDraft())onAdopt(result.current);};feedback.append(adopt);
            }
          }
        }else feedback.textContent="未能保存，请核对内容。";
      }catch(e){feedback.textContent="未能保存，可保留输入重试。";}
      finally{noteWrites.delete(id);button.disabled=false;saving--;}
    }
    function showNote(row,prepend=false){
      let n=JSON.parse(row.text);
      const line=document.createElement("div"),check=document.createElement("input"),field=document.createElement("input"),button=document.createElement("button");
      const draft=noteEdits.get(row.id);
      line.dataset.entryId=row.id;
      line.dataset.revision=String(row.rev);
      if(draft)dirty.add(line);
      check.type="checkbox";check.checked=draft?.done??n.done;check.setAttribute("aria-label","已完成");
      field.value=draft?.title??n.title;field.maxLength=500;field.setAttribute("aria-label","记录内容");
      button.textContent="保存修改";button.className="v-button";
      button.onclick=()=>{
        if(composingFields.has(field))return;
        const value={...n,title:field.value.trim(),done:check.checked};
        const edit=noteEdits.get(row.id);
        if(value.title)save(button,row.id,value,edit?.rev??row.rev,current=>{
          row=current;n=JSON.parse(current.text);
          line.dataset.revision=String(current.rev);
          const latest=noteEdits.get(row.id);
          if(latest===edit){noteEdits.delete(row.id);dirty.delete(line);}
          else if(latest)latest.rev=row.rev;
          return latest===edit;
        },current=>{
          row=current;n=JSON.parse(current.text);
          noteEdits.set(row.id,{title:field.value,done:check.checked,rev:current.rev});
          button.click();
        });
      };
      line.oninput=()=>{
        dirty.add(line);
        if(feedback.dataset.conflict===row.id){
          delete feedback.dataset.conflict;
          feedback.textContent="草稿已再次修改，请重新保存并核对。";
        }
        noteEdits.set(row.id,{title:field.value,done:check.checked,rev:noteEdits.get(row.id)?.rev??row.rev});
      };
      line.append(check,field,button);
      if(n.itemTitle){const ref=document.createElement("small");ref.textContent="关联 · "+n.itemTitle;line.append(ref);}
      const old=lines.get(row.id);
      if(old)old.replaceWith(line);
      else{
        if(!list.children.length)list.textContent="";
        if(prepend)list.prepend(line);else list.append(line);
      }
      lines.set(row.id,line);
    }
    function showRecovery(id,draft){
      // A tombstone must never swallow a local edit or be overwritten by it.
      const panel=document.createElement("section"),caption=document.createElement("p");
      const field=document.createElement("input"),copy=document.createElement("button"),discard=document.createElement("button");
      panel.className="note-recovery";caption.textContent="原随手记已移除。以下是保留在本窗口的草稿。";
      field.readOnly=true;field.value=draft.title;field.setAttribute("aria-label","未保存的记录草稿");
      copy.className=discard.className="v-button";
      copy.textContent="另存为新随手记";discard.textContent="放弃草稿";
      copy.disabled=!draft.title.trim();
      function forget(){
        if(noteEdits.get(id)!==draft)return;
        noteEdits.delete(id);noteOps.delete(id);lines.delete(id);panel.remove();
        if(!lines.size)list.textContent="尚无随手记。";
      }
      copy.onclick=async()=>{
        if(noteEdits.get(id)!==draft||!panel.isConnected)return;
        const key=draft.recoveryId??="note:"+crypto.randomUUID();
        discard.disabled=true;
        try{
          await save(copy,key,{title:draft.title,done:draft.done,due:"",focusDay:""},0,current=>{
            forget();showNote(current,true);
          });
        }finally{discard.disabled=false;}
      };
      discard.onclick=()=>{
        if(noteWrites.has(draft.recoveryId))return;
        if(window.confirm("放弃这份未保存的随手记草稿？")){
          noteOps.delete(draft.recoveryId);forget();
          feedback.textContent="已放弃本窗口的这份草稿。";
        }
      };
      panel.append(caption,field,copy,discard);
      const old=lines.get(id);
      if(old){dirty.delete(old);old.replaceWith(panel);}
      else{if(!list.children.length)list.textContent="";list.prepend(panel);}
      lines.set(id,panel);
    }
    const input=form.elements.title;
    input.value=freshNote.title;
    if(input.value)dirty.add(form);
    form.oninput=()=>{dirty.add(form);freshNote.edit=(freshNote.edit||0)+1;freshNote.title=input.value;};
    form.onsubmit=e=>{
      e.preventDefault();
      const field=form.elements.title,title=field.value.trim();
      if(!title||composingFields.has(field))return;
      const edit=freshNote.edit;
      freshNote.id??="note:"+crypto.randomUUID();
      save(form.querySelector("button"),freshNote.id,{title,done:false,due:"",focusDay:""},0,current=>{
        freshNote.id=null;
        const unchanged=freshNote.edit===edit;
        if(unchanged)freshNote.title="";
        const active=document.querySelector("#shared-note input");
        if(active&&unchanged&&active.value.trim()===title&&!composingFields.has(active))active.value="";
        if(!form.isConnected)return;
        if(!list.children.length)list.textContent="";
        showNote(current,true);
        if(unchanged)dirty.delete(form);
        return unchanged;
      });
    };
    if(!notes.length)list.textContent="尚无随手记。";
    notes.forEach(row=>showNote(row));
    for(const [id,draft] of noteEdits)if(!lines.has(id))showRecovery(id,draft);
    timer.onclick=()=>{
      const rev=focus?.rev||0,ending=session.until>0;
      const pending=noteOps.get("focus");
      if(pending?.baseRev!==rev)pendingFocusTask=ending?focusTasks.get(rev):task;
      const value=pending?.baseRev===rev?JSON.parse(pending.text):{until:ending?0:Date.now()+1500000,duration:ending?session.duration:1500,
        focusCount:session.focusCount+(ending&&session.until<=Date.now()?1:0),finished:ending};
      const linked=pendingFocusTask;
      save(timer,"focus",value,rev,current=>{
        if(linked)focusTasks.set(current.rev,linked);
        focus=current;session=JSON.parse(current.text);updateClock();
        stationMotion.dial(out,!!session.until);
      });
    };
    record.onclick=()=>{
      const rev=focus?.rev;
      if(!rev||!session.finished)return;
      const linked=focusTasks.get(rev);
      if(!focusRecords.has(rev))focusRecords.set(rev,{id:focusNoteId(rev),day:window.Work.state().today});
      const receipt=focusRecords.get(rev);
      const value={title:linked?"专注记录 · "+linked.title:"专注记录",done:false,due:"",focusDay:receipt.day};
      if(linked?.id)Object.assign(value,{itemId:linked.id,itemDomain:"tasks",itemTitle:linked.title});
      save(record,receipt.id,value,0,current=>{
        receipt.saved=true;if(!list.children.length)list.textContent="";
        showNote(current,true);updateClock();
      });
    };
    if(task)timer.focus({preventScroll:true});
    updateClock();
    // Do not reopen the dialog during a poll. Keep the editor, timer target,
    // focus, caret and scroll owner alive; replace only unchanged local rows.
    function reconcile(entries){
      const newer=entries.find(row=>row.id==="focus");
      if(newer?.text && newer.rev>(focus?.rev||0)){
        focus=newer;session=JSON.parse(focus.text);
        if(!feedback.dataset.conflict)feedback.textContent="专注计时已从另一端更新。";
        if(task?.subjectKey && session.until && !focusTasks.has(focus.rev)){
          const heading=form.previousElementSibling?.querySelector("h3:nth-of-type(2)");
          if(heading)heading.textContent="另一端的专注";
        }
      }
      notes=visibleNotes(entries);
      const incoming=new Map(notes.map(n=>[n.id,n]));
      for(const [id,line] of lines){
        if(line.contains(document.activeElement)||noteWrites.has(id))continue;
        const current=incoming.get(id),draft=noteEdits.get(id);
        if(!current && draft && !line.classList.contains("note-recovery")){
          showRecovery(id,draft);continue;
        }
        if(dirty.has(line)||draft)continue;
        if(!current){line.remove();lines.delete(id);}
        else if(current.rev>Number(line.dataset.revision))showNote(current);
      }
      for(const row of [...notes].reverse())if(!lines.has(row.id))showNote(row,true);
      if(!lines.size)list.textContent="尚无随手记。";
      updateClock();
    }
    let interval;
    async function tick(){
      if(!form.isConnected){clearInterval(interval);interval=null;return;}
      updateClock();
      if(++ticks%15 || polling || saving || document.hidden)return;
      polling=true;
      const started=editSerial;
      try{
        const next=await window.Work.api("/api/workspace/show",{});
        if(form.isConnected && !saving && started===editSerial)reconcile(next.entries);
      }catch(e){if(form.isConnected&&!feedback.dataset.conflict)feedback.textContent="暂时无法刷新，稍后重试。";}
      finally{polling=false;}
    }
    form.addEventListener('resume',()=>{updateClock();if(!interval)interval=setInterval(tick,1000);});
    interval=setInterval(tick,1000);
  }
  sharedNotebook.hasDrafts=()=>Boolean(freshNote.title.trim()||noteEdits.size||noteWrites.size);
  return sharedNotebook;
};
