/* Both clients use explicit revisions and render private text only through textContent. */
(function(){
  "use strict";
  const today=()=>new Date(Date.now()+8*3600000).toISOString().slice(0,10);
  const createId=()=>crypto.randomUUID();
  function el(parent,tag,text,cls){
    const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;parent.append(n);return n;
  }
  function button(parent,title,fn){
    const b=el(parent,"button",title,"diary-button");b.type="button";b.onclick=async()=>{
      b.disabled=true;try{await fn();}catch{const err=parent.closest(".diary-page")?.querySelector("[role=status]");if(err)err.textContent="操作未完成，输入仍保留。";}finally{b.disabled=false;}
    };return b;
  }
  // Private drafts live only in this WebView, scoped to the current preview or account surface.
  const sessions=new Map();
  const hasDrafts=()=>[...sessions.values()].some(s=>s.pending.size||[...s.days.values()].some(rows=>rows.size));
  window.addEventListener("beforeunload",event=>{
    if(hasDrafts()){
      event.preventDefault();event.returnValue=true;
    }
  });
  // Keep the second step inside the page. An Android WebView need not provide
  // a handler for JavaScript confirm dialogs.
  function cancelPrompt(){
    const cancel=document.querySelector(".diary-page [data-cancel-confirm]:enabled");
    if(!cancel)return false;
    cancel.click();return true;
  }
  document.addEventListener("keydown",e=>{
    if(e.key==="Escape" && !e.isComposing && e.keyCode!==229 && !e.repeat &&
       !document.querySelector("dialog[open]") && cancelPrompt()){
      e.preventDefault();e.stopImmediatePropagation();
    }
  },true);
  function mount(parent,api){
    const root=el(parent,"section",null,"diary-page"),head=el(root,"header");
    el(head,"h2","今日日记");if(!api){el(root,"p","日记未能打开，请重新打开工作站后重试。");return;}
    const mode=JSON.stringify([!!api.preview,!!api.mobile]);
    if(!sessions.has(mode))sessions.set(mode,{date:today(),manual:false,days:new Map(),pending:new Set(),retry:new Map()});
    const session=sessions.get(mode);
    function draftsFor(day){
      if(!session.days.has(day))session.days.set(day,new Map());
      return session.days.get(day);
    }
    if(!session.manual && !draftsFor(session.date).size && !session.pending.size)session.date=today();
    let date=session.date,drafts=draftsFor(date),serial=0,editing=drafts.size>0,shownDate=null;
    const field=el(head,"input");field.type="date";field.value=date;field.max=today();field.setAttribute("aria-label","日记日期");
    const status=el(root,"p",api.preview?"隔离验收 · 请使用示例内容":(api.mobile?"可离线记录，收到电脑入库回执后显示已同步。":"保存到本机私人日记，已授权手机可加密同步。"),"diary-status");status.setAttribute("role","status");
    const readyText=status.textContent;
    const body=el(root,"div");
    function confirmRemoval(box,trigger,question,label,submitRemoval){
      if(!box.isConnected||box.querySelector(".diary-confirm"))return;
      cancelPrompt();
      const row=el(box,"div",null,"diary-confirm");
      row.setAttribute("role","group");row.setAttribute("aria-label",question);
      el(row,"p",question);
      const cancel=button(row,"取消",()=>{
        row.remove();trigger.hidden=false;trigger.focus({preventScroll:true});
      });
      cancel.dataset.cancelConfirm="";
      button(row,label,async()=>{
        if(!row.isConnected)return;
        cancel.disabled=true;
        try{await submitRemoval();}finally{cancel.disabled=false;}
      });
      trigger.hidden=true;
      cancel.focus({preventScroll:true});
      row.scrollIntoView({block:"nearest"});
      window.stationMotion?.scene(row,0,"status");
    }
    function message(s){status.textContent=s;}
    async function submit(op,container,draftKey=op.itemId){
      if(!root.isConnected||!container.isConnected||date!==op.date)return;
      const pendingKey=JSON.stringify([op.date,op.type,op.itemId]);
      if(session.pending.has(pendingKey))return;
      const submitted=draftsFor(op.date),savedDraft=submitted.get(draftKey);
      const prior=session.retry.get(pendingKey);
      if(prior && prior.baseRev===op.baseRev && prior.text===op.text && prior.done===op.done)op=prior;
      session.retry.set(pendingKey,op);
      session.pending.add(pendingKey);
      let result;
      try{result=await api.apply(op);}
      finally{
        session.pending.delete(pendingKey);
        if(session.date===op.date)session.unlock?.(pendingKey);
      }
      const sameView=root.isConnected && date===op.date && container.isConnected;
      if(result.status==="conflict"){
        session.retry.delete(pendingKey);
        if(!sameView)return;
        const box=el(container,"div",null,"diary-conflict");el(box,"strong","这项记录已在另一端修改");
        el(box,"p","当前版本 · "+describe(result.current??null));el(box,"p","本次修改 · "+describe(op));
        conflictDetails(box,op.text,Date.now());
        function unchanged(){
          if(drafts.get(draftKey)===savedDraft)return true;
          message("草稿又有修改，请重新保存后核对。");box.remove();return false;
        }
        button(box,"采用当前版本",()=>{if(!unchanged())return;drafts.delete(draftKey);editing=drafts.size>0;return load();});
        button(box,"确认使用本次修改",()=>unchanged()&&submit({...op,opId:createId(),baseRev:result.currentRev},box,draftKey));
        editing=true;return;
      }
      if(!["applied","duplicate","pending"].includes(result.status)){
        if(sameView)message("未保存，请核对内容后重试。");
        return;
      }
      session.retry.delete(pendingKey);
      const unchanged=submitted.get(draftKey)===savedDraft;
      if(unchanged)submitted.delete(draftKey);
      if(session.date!==op.date)return;
      editing=drafts.size>0;
      if(sameView){
        message(api.mobile?"已保存到本机":"已在 Windows 入库");
        window.stationMotion?.confirm?.(status);
        await load(false,0,op.itemId);
      }
      else if(unchanged)session.afterSave?.();
    }
    function conflictDetails(box,draft,observedAt){
      if(observedAt)el(box,"small","发现冲突 · "+new Date(observedAt).toLocaleString("zh-CN",{hour12:false}));
      if(typeof draft!=="string")return;
      button(box,"复制草稿",async()=>{
        try{await navigator.clipboard.writeText(draft);message("草稿已复制。");return;}catch{}
        const copy=el(box,"textarea");copy.value=draft;copy.readOnly=true;copy.setAttribute("aria-label","待复制的草稿");
        copy.focus();copy.select();
        if(document.execCommand?.("copy")){copy.remove();message("草稿已复制。");}
        else message("草稿已选中，可用系统复制。");
      });
    }
    function describe(row){if(!row)return "尚无记录";if("done" in row)return row.done?"已勾选":"未勾选";return row.text===null?"已删除":row.text;}
    function op(type,id,rev){return {schemaVersion:1,opId:createId(),date:shownDate,type,itemId:id,baseRev:rev};}
    function feedback(box,row,type){
      if(!api.mobile)return;
      const labels={pending:"待发送",waiting:"等待 Windows 入库回执",conflict:"版本冲突",rejected:"Windows 拒绝本次操作"};
      el(box,"small",labels[row.syncState]||"已同步");
      if(!row.problem)return;
      const alert=el(box,"div",null,"diary-conflict");
      el(alert,"p","Windows 版本 · "+describe(row.problem.current));el(alert,"p","本机版本 · "+describe(row));
      conflictDetails(alert,row.text,row.problem.observedAt);
      async function resolve(keep){const originalDay=shownDate;
        const v=await api.resolve(originalDay,type,row.id,keep,row.problem.currentRev??-1);
        if(!box.isConnected || shownDate!==originalDay)return;
        if(v.status==="rejected"){message("版本已变化，请刷新核对。");return;}editing=false;await load();}
      button(alert,"采用 Windows 版本",()=>resolve(false));
      if(row.syncState==="conflict")button(alert,"确认使用本机版本",()=>resolve(true));
    }
    function composer(parent,row,orphanKey){
      const form=el(parent,"div",null,"diary-compose"),text=el(form,"textarea");
      const draftKey=orphanKey||row?.id||"new",existing=drafts.get(draftKey);
      // A removed entry can only be recovered by creating a new entry.
      const id=orphanKey?(existing.recoveryId??=createId()):(existing?.id||row?.id||createId());
      const baseRev=orphanKey?0:existing?.rev??row?.rev??0;
      form.dataset.pendingKey=JSON.stringify([date,"entry.set",id]);text.dataset.draftKey=draftKey;
      text.readOnly=session.pending.has(form.dataset.pendingKey);
      text.value=existing?.text??row?.text??"";text.maxLength=12000;text.placeholder="我实际做过的事";text.setAttribute("aria-label",orphanKey?"待找回的草稿":row?"编辑补记":"新增补记");
      text.oninput=()=>{
        session.retry.delete(form.dataset.pendingKey);
        if(!row&&!orphanKey&&!text.value)drafts.delete(draftKey);
        else if(orphanKey)drafts.set(draftKey,{...existing,text:text.value});
        else drafts.set(draftKey,{id,rev:baseRev,text:text.value});
        editing=!!row||drafts.size>0;
        message(editing?"本次会话草稿 · "+date:"尚未填写补记");
      };
      const save=button(form,orphanKey?"另存为新补记":row?"保存修改":"保存补记",async()=>{
        if(!text.value.trim()){message("请先填写补记。");return;}
        text.readOnly=true;
        try{await submit({...op("entry.set",id,baseRev),text:text.value},form,draftKey);}
        finally{text.readOnly=false;}
      });
      save.disabled=text.readOnly;
      text.addEventListener("compositionstart",()=>{save.disabled=true;});
      text.addEventListener("compositionend",()=>{save.disabled=text.readOnly;});
      text.onkeydown=e=>{
        if((e.ctrlKey||e.metaKey)&&e.key==="Enter"&&!e.isComposing&&e.keyCode!==229){e.preventDefault();save.click();}
      };
      if(orphanKey){
        const drop=button(form,"放弃草稿",()=>{
          if(text.readOnly)return;
          confirmRemoval(form,drop,"放弃这份未保存的草稿？","确认放弃",()=>{
            if(text.readOnly)return;
            session.retry.delete(form.dataset.pendingKey);
            session.retry.delete(JSON.stringify([date,"entry.set",orphanKey]));
            drafts.delete(orphanKey);editing=drafts.size>0;return load();
          });
        });
      }
      if(row)button(form,"取消编辑",()=>{
        if(text.readOnly)return;
        session.retry.delete(form.dataset.pendingKey);drafts.delete(draftKey);editing=drafts.size>0;return load();
      });
    }
    async function load(background=false,direction=0,changed=""){
      const n=++serial,day=date;
      if(shownDate!==day){body.replaceChildren();shownDate=null;}
      let value;
      try{value=await api.show(day);}
      catch{
        if(root.isConnected && serial===n && day===date)message("日记暂不可读");
        return;
      }
      if(!root.isConnected || serial!==n || day!==date)return;
      if(background && (editing || body.contains(document.activeElement)&&document.activeElement.tagName==="TEXTAREA"))return;
      if(value?.date && value.date!==day){message("收到其他日期的日记，请重新读取。");return;}
      if(value?.error||!Array.isArray(value?.cards)||!Array.isArray(value?.entries)){message(value?.error||"日记暂不可读");return;}
      if(shownDate!==day)message(editing?"本次会话草稿 · "+day:session.manual?day+" 的日记":readyText);
      const active=document.activeElement;
      const cursor=body.contains(active)&&active.matches("textarea")?{key:active.dataset.draftKey,start:active.selectionStart,end:active.selectionEnd,direction:active.selectionDirection}:null;
      let updated;
      shownDate=day;body.replaceChildren();const cards=el(body,"section");el(cards,"h3","日报建议");
      if(!value.cards.length)el(cards,"p",api.mobile?"这一天尚无已缓存的建议，仍可离线补记。":"这一天没有已冻结的建议。");
      for(const row of value.cards){
        const box=el(cards,"article"),label=el(box,"label"),check=el(label,"input");check.type="checkbox";check.checked=row.done;check.disabled=!!row.problem;
        el(label,"strong",row.title||row.id);el(box,"p",row.action);el(box,"small",row.doneWhen);
        if(changed===row.id)updated=box;
        check.onchange=async()=>{const done=check.checked;check.checked=row.done;check.disabled=true;
          try{await submit({...op("check.set",row.id,row.rev),done},box);}catch{message("未保存，请重试。");}finally{check.disabled=!!row.problem;}};
        feedback(box,row,"check.set");
      }
      const entries=el(body,"section");el(entries,"h3","我实际做过的");composer(entries,null);
      const unresolved=new Set(drafts.keys());unresolved.delete("new");
      for(const row of value.entries){
        if(row.text===null&&!row.syncState)continue;
        const box=el(entries,"article");if(changed===row.id)updated=box;el(box,"p",row.text??"本机已请求删除","diary-text");feedback(box,row,"entry.set");
        if(!row.problem&&row.text!==null){
          if(drafts.has(row.id)){unresolved.delete(row.id);composer(box,row);continue;}
          button(box,"编辑补记",()=>{
            editing=true;box.replaceChildren();composer(box,row);
            box.querySelector("textarea").focus();window.stationMotion?.scene(box,0,"status");
          });
          const remove=button(box,"删除补记",()=>{
            confirmRemoval(box,remove,"删除这条补记？","确认删除",()=>
              submit({...op("entry.set",row.id,row.rev),text:null},box));
          });
        }
      }
      for(const key of unresolved){
        const box=el(entries,"article",null,"diary-recovery");
        el(box,"strong","原补记已移除或暂不可编辑");
        el(box,"p","草稿仍在本次会话中。可以复制或另存，不会覆盖原记录。");
        composer(box,null,key);
      }
      if(direction)window.stationMotion?.scene(body,direction,"date");
      else if(changed)window.stationMotion?.scene(updated||entries,0,"status");
      if(cursor){
        const text=[...body.querySelectorAll("textarea")].find(t=>t.dataset.draftKey===cursor.key);
        if(text){text.focus({preventScroll:true});text.setSelectionRange(cursor.start,cursor.end,cursor.direction);}
      }
    }
    function selectDate(day){
      if(day!==date){
        if(!drafts.size)session.days.delete(date);
        date=session.date=day;drafts=draftsFor(day);editing=drafts.size>0;
        message(editing?"本次会话草稿 · "+day:"正在读取 "+day+" 的日记…");
      }
      field.value=date;goToday.hidden=date===today();
    }
    function onDay(){
      if(!field.value || field.value>today()){field.value=date;return;}
      const direction=field.value===date?0:field.value>date?1:-1;
      session.manual=field.value!==today();selectDate(field.value);load(false,direction).catch(()=>message("日记暂不可读"));
    }
    field.onchange=onDay;
    const goToday=button(head,"回到今天",async()=>{
      session.manual=false;field.max=today();selectDate(today());goToday.hidden=true;
      await load(false,1);
    });
    goToday.hidden=date===today();
    function updateDay(){
      field.max=today();goToday.hidden=date===field.max;
      if(!session.manual && !editing && !session.pending.size)selectDate(today());
    }
    button(head,"刷新日记",async()=>{updateDay();api.refresh?.();if(!editing)await load(true);else message("已请求同步；编辑内容仍保留。");});
    session.unlock=key=>{
      const form=[...body.querySelectorAll(".diary-compose")].find(f=>f.dataset.pendingKey===key);
      if(form){form.querySelector("textarea").readOnly=false;form.querySelector("button").disabled=false;}
    };
    session.afterSave=()=>{
      if(root.isConnected){editing=drafts.size>0;load().catch(()=>message("日记暂不可读"));}
    };
    session.refresh=()=>{
      if(root.isConnected)load(true).catch(()=>message("日记暂不可读"));
    };
    window.stationDiaryUpdated=()=>{
      if(!root.isConnected)return;
      field.max=today();goToday.hidden=date===field.max;
      if(editing || session.pending.size || body.querySelector(".diary-confirm") || body.contains(document.activeElement)&&document.activeElement.tagName==="TEXTAREA")return;
      updateDay();session.refresh();
    };
    load().catch(()=>message("日记暂不可读"));
  }
  window.stationDiary={mount,hasDrafts,cancelPrompt};
})();
