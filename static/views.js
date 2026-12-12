(function () {
  "use strict";
  const boundary = "2026-11-09";
  const dayMs = 86400000;
  const weekdays = "日一二三四五六";
  const ui = {week: "", calendarMode: "week", query: "", results: 30, evidence: "全部"};
  const esc = value => window.Work.esc(String(value ?? ""));
  const epoch = day => Date.parse(day + "T00:00:00Z");
  const offset = (day, delta) => new Date(epoch(day) + delta * dayMs).toISOString().slice(0, 10);
  const daysBetween = (a, b) => Math.round((epoch(b) - epoch(a)) / dayMs);
  const weekday = day => weekdays[new Date(epoch(day)).getUTCDay()];
  const monday = day => offset(day, -((new Date(epoch(day)).getUTCDay() + 6) % 7));
  const short = day => day.slice(5).replace("-", "/");
  const full = day => `${Number(day.slice(5,7))} 月 ${Number(day.slice(8))} 日`;
  const lessonWeek = (s, day) => s.semester ? Math.floor(daysBetween(monday(s.semester), day) / 7) + 1 : 0;
  const isLab = e => String(e.kind).includes("实验");
  const period = e => e.slot ? `第 ${e.slot}–${e.slot+1} 节` : e.start ? `${e.start}–${e.end}` : "全天";
  const clockRange = e => e.start && e.end ? `${e.start}–${e.end}` : "";
  const progressPath = "wiki/summaries/近期个人学习进度-摘要.md";
  const docLink = (label,path) => `<button class="v-link" data-act="doc" data-path="${esc(path)}">${esc(label)} ${arrow}</button>`;
  const go = (label,page) => `<button class="v-link" data-act="go" data-page="${page}">${esc(label)} ${arrow}</button>`;
  const src = (id,label="查看原件") => `<button class="v-button" data-act="source" data-id="${esc(id)}">${icon("source")}${esc(label)}</button>`;
  const empty = label => `<p class="v-empty">${esc(label)}</p>`;
  const action = (a,id) => `data-view-action="${a}" data-view-id="${esc(id)}"`;
  const arrow = '<span aria-hidden="true">↗</span>';
  const shapes = {
    plus:'<path d="M5 12h14M12 5v14"/>',
    chevron:'<path d="m9 5 7 7-7 7"/>',
    open:'<path d="m6 18 12-12M6 6h12v12"/>',
    calendar:'<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18m-13 4h2m3 0h2"/>',
    time:'<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3 2"/>',
    pin:'<path d="M18.5 10c0 5-6.5 11-6.5 11s-6.5-6-6.5-11a6.5 6.5 0 0 1 13 0Z"/><circle cx="12" cy="10" r="2"/>',
    bell:'<path d="M5 17h14c-2-2-2-4-2-7a5 5 0 0 0-10 0c0 3 0 5-2 7Zm5 3a2.5 2.5 0 0 0 4 0"/>',
    lab:'<path d="M9 3h6m-5 1v6l-5 8a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-8V4M8 16h8"/>',
    alert:'<path d="M10 4.4a2.2 2.2 0 0 1 4 0l7 13A2 2 0 0 1 19 20H5a2 2 0 0 1-2-2.6Z"/><path d="M12 8v5m0 3v.2"/>',
    book:'<path d="M3 5c4-.5 7 .5 9 2.5 2-2 5-3 9-2.5v14c-4-.5-7 .5-9 2-2-1.5-5-2.5-9-2Zm9 2.5V21"/>',
    sea:'<path d="M2 12c3 0 3-7 6-7s4 14 7 14 4-10 7-10"/>',
    ris:'<path d="M3 19.5h18M5 16l4-5 3 2 6-8m-4 0h4v4"/>',
    inc:'<rect x="5.5" y="5.5" width="13" height="13" rx="2"/><rect x="9.5" y="9.5" width="5" height="5" rx=".6"/><path d="M9 3v2m6-2v2M9 19v2m6-2v2M3 9h2m-2 6h2m14-6h2m-2 6h2"/>',
    chat:'<path d="M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-8l-5 3v-3H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z"/><path d="M7 9h10m-10 4h6"/>',
    source:'<path d="M6 3h8l5 5v13H6Z"/><path d="M14 3v6h5M9 13h7m-7 4h5"/>',
    search:'<circle cx="10" cy="10" r="6.5"/><path d="m15 15 5 5"/>',
    layers:'<path d="m12 3 9 5-9 5-9-5Zm-9 10 9 5 9-5m-18 5 9 5 9-5"/>'
  };
  function icon(name) {
    return `<svg class="v-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">${shapes[name] || shapes.book}</svg>`;
  }
  function heading(title,extra="") {return `<div class="v-section-title"><h2>${esc(title)}</h2>${extra}</div>`;}
  function pageTitle(title,detail="") {return `<div class="v-page-title"><div><h1>${esc(title)}</h1>${detail ? `<p>${esc(detail)}</p>` : ""}</div></div>`;}
  function dateStamp(day) {return `<time class="v-date" datetime="${day}">${short(day)}</time>`;}
  function traceChart(points) {
    const data=(points || []).filter(r=>Array.isArray(r)&&Number.isFinite(r[0]));
    if(data.length<2) return "";
    const maxT=Math.ceil(Math.max(...data.map(r=>r[0]))*10)/10;
    const values=data.flatMap(r=>r.slice(1).filter(Number.isFinite));
    const maxK=Math.max(5,Math.ceil(Math.max(...values)/5000)*5);
    if(!values.length || maxT<=0) return "";
    const x=t=>32+t*300/maxT, y=hz=>86-hz*70/(maxK*1000);
    const curve=col=>{
      let path="", move=true;
      for(const row of data){
        if(!Number.isFinite(row[col])){move=true;continue;}
        path+=(move?"M":"L")+x(row[0]).toFixed(2)+","+y(row[col]).toFixed(2);
        move=false;
      }
      return path;
    };
    const grid=[0,.25,.5,.75,1].map(v=>`<path d="M32,${16+70*v}H332M${32+300*v},16V86"/>`).join("");
    return `<figure class="v-trace">
      <span class="v-trace-heading"><span class="v-live"></span> 哨声频率轨迹</span>
      <svg role="img" aria-label="CNN 与连续性法的频率轨迹，横轴为秒，纵轴为千赫兹" viewBox="0 0 345 105"><g class="v-chart-grid">${grid}</g>
      <g class="v-axis"><text x="1" y="20">${maxK}k</text><text x="5" y="87">0</text><text x="32" y="101">0 s</text><text x="332" y="101" text-anchor="end">${maxT.toFixed(1)} s</text></g>
      <path class="v-curve1" d="${curve(1)}"/><path class="v-curve2" d="${curve(2)}"/></svg>
      <span class="v-trace-legend"><i></i>CNN<i></i>连续性法 <span>频率 / Hz</span></span></figure>`;
  }
  function detailRow(label,value) {return `<dt>${esc(label)}</dt><dd>${esc(value)}</dd>`;}
  const recordKey=(item,rows)=>item.id || String(rows.indexOf(item));
  const editRecord=(domain,item)=>!readOnlyPreview()&&item.id&&Number.isInteger(item.revision)?'<button class="v-button" '+action('editRecord',item.id)+' data-domain="'+domain+'">修订安排</button>':'';
  function changeDetail(c,s){
    const current=stationItems.lookup(s,c.domain,c.id),lines=stationItems.lines(c);
    const source=c.sourceLabel || (current&&stationItems.source(s,current));
    window.Work.modal(c.title,'<div class="v-dialog-view"><p class="v-label">'+esc(stationItems.when(c))+'</p>'+
      (lines.length?'<ul class="change-fields">'+lines.map(line=>'<li>'+esc(line)+'</li>').join('')+'</ul>':'<p>'+esc(stationItems.summary(c))+'</p>')+
      (source?'<p class="v-dim">来源 · '+esc(source)+'</p>':'')+
      (current?'<button class="v-button" '+action('record',c.id)+' data-domain="'+esc(c.domain)+'">查看当前事项</button>':'<p class="v-dim">此项已移出当前安排。</p>')+'</div>');
  }
  function changeList(rows){
    const s=window.Work.state();
    return rows.map(c=>'<button class="desk-change" '+action('change',c.seq)+'><span><small>'+(window.Work.inbox.attention(s,c)?'<em class="change-unread">未读</em>':'')+esc(stationItems.when(c))+'</small><strong>'+esc(c.title)+'</strong><span>'+esc(stationItems.summary(c))+'</span></span><b aria-hidden="true">›</b></button>').join('');
  }
  function recentChanges(s){
    const rows=stationItems.changes(s),unread=rows.filter(c=>window.Work.inbox.attention(s,c));
    const head=unread.concat(rows.filter(c=>unread.indexOf(c)<0)).slice(0,3);
    return '<section class="desk-changes"><div class="journal-section-head"><h2>最近变化</h2>'+
      (unread.length?'<button class="v-link" '+action('readChanges','')+'>全部已读</button>':'')+
      (rows.length>3?'<button class="v-link" '+action('allChanges','')+'>全部 '+rows.length+'</button>':'')+'</div>'+
      (changeList(head)||'<p class="desk-empty">暂无事项变更。</p>')+
      (s.finalsReview?.changes?.length?'<details><summary>Wiki 内容更新</summary><ul>'+
        s.finalsReview.changes.map(c=>'<li>'+esc(c.at.slice(0,10)+" · "+c.title+" · "+c.change)+'</li>').join("")+'</ul></details>':'')+'</section>';
  }
  function openRecord(domain,item,s){
    if(domain==='events'){eventDetails(item,s);return;}
    if(domain==='activities'){activityDetails(item);return;}
    const due=domain==='tasks'?(item.due||'未设截止日期'):(item.weeks?'第 '+item.weeks+' 周':'日期待定');
    window.Work.modal(item.title,'<div class="v-dialog-view"><p class="v-label">'+esc(stationItems.domains[domain])+'</p><p>'+esc(due)+'</p>'+
      (domain==="tasks"&&!readOnlyPreview()?'<button class="v-button" '+action("taskFocus",item.id)+'>进入专注</button> <button class="v-button" '+action("tasks","")+'>管理个人待办</button>':'')+
      (item.note?'<p>'+esc(item.note)+'</p>':'')+(item.sourceLabel?'<p>来源 · '+esc(item.sourceLabel)+'</p>':'')+'</div>');
  }
  function editItem(domain,item){
    const fields=domain==='events'?[['date','日期','date'],['start','开始','time'],['end','结束','time'],['place','地点','text']]:
      [['date','确定日期','date'],['time','时间','time'],['next','下一步','text'],['status','状态','text']];
    const inputs=fields.map(([key,title,type])=>'<label>'+title+'<input name="'+key+'" type="'+type+'" value="'+esc(item[key]||'')+'" '+
      (type==='text'?'maxlength="200"':domain==='events'?'required':'')+'></label>').join('');
    window.Work.modal('修订安排','<form class="record-edit"><h3>'+esc(item.title)+'</h3>'+inputs+
      '<p role="status" class="edit-status"></p><div class="device-tools"><button type="button" class="v-button" '+action('record',item.id)+' data-domain="'+domain+'">取消</button><button class="base-button solid" type="submit">保存修订</button></div></form>');
    const form=document.querySelector('#dialog .record-edit');
    let edits=0;form.oninput=()=>edits++;
    form.onsubmit=async event=>{
      event.preventDefault();const button=form.querySelector('[type=submit]'),status=form.querySelector('.edit-status');
      if(button.disabled)return;
      const submitted=edits;
      const changes={};for(const [key] of fields){const value=form.elements[key].value.trim();if(value!==(item[key]||''))changes[key]=value;}
      if(!Object.keys(changes).length){status.textContent='内容没有变化。';return;}
      button.disabled=true;
      try{
        await window.Work.api('/api/records',{domain,id:item.id,expectedRevision:item.revision,expectedView:item.editToken,changes});
        await window.Work.reload();if(!form.isConnected)return;
        const state=window.Work.state(),latest=stationItems.lookup(state,domain,item.id);
        if(latest&&edits!==submitted){item=latest;status.textContent='先前修订已保存，新输入仍是草稿。';button.disabled=false;return;}
        if(latest)openRecord(domain,latest,state);else window.Work.close();
        window.Work.toast('修订已保存。');
      }catch(e){
        status.textContent=e.message;button.disabled=false;
        if(e.status!==409||!form.isConnected)return;
        try{await window.Work.reload();}catch{return;}
        if(!form.isConnected)return;
        const latest=stationItems.lookup(window.Work.state(),domain,item.id);
        if(!latest){status.textContent='事项已移除。输入仍可复制。';return;}
        status.textContent='当前版本 '+latest.revision+' · '+new Date().toLocaleTimeString()+' 本机核对';
        for(const [key,label] of fields){
          const line=document.createElement('span');line.style.display='block';
          line.textContent=label+' · 当前：'+(latest[key]||'未填')+'　我的：'+(form.elements[key].value||'未填');
          status.append(line);
        }
        const compare=document.createElement('button');
        compare.type='button';compare.className='v-button';compare.textContent='保留草稿，按当前版本核对';
        compare.onclick=()=>{
          for(const [key] of fields)if(form.elements[key].value===(item[key]||''))form.elements[key].value=latest[key]||'';
          item=latest;status.textContent='已载入当前版本。核对草稿后可保存修订。';
        };
        status.append(compare);
      }
    };
  }
  // Keep each unsaved note and retry token in this window only, keyed by occurrence.
  const noteDrafts=new Map();
  function locateCourse(e){
    ui.week=monday(e.date);ui.calendarMode="week";ui.locate=e.id;
    window.Work.go("calendar");
  }
  function noteEditor(e){
    if(readOnlyPreview())return '<p class="v-dim">只读预览中无法写入随手记。</p>';
    if(!e.id)return '<p class="v-dim">课程缺少稳定编号，暂时不能关联记录。</p>';
    return `<form class="course-note"><label for="courseMemo">关联随手记</label>
      <textarea id="courseMemo" maxlength="500" name="memo" placeholder="记下课程要点…" required></textarea>
      <div><span role="status"></span><button type="submit" disabled>保存记录</button></div>
      <div class="course-notes"></div></form>`;
  }
  function mountNote(e){
    const form=document.querySelector("#dialog .course-note");if(!form)return;
    const key=JSON.stringify([e.id,e.date]);
    const draft=noteDrafts.get(key)||{text:"",start:0,end:0};
    noteDrafts.set(key,draft);
    const field=form.elements.memo,save=form.querySelector("button"),feedback=form.querySelector('[role="status"]');
    const list=form.querySelector(".course-notes");
    let composing=false,read=0;
    function refresh(){
      field.value=draft.text;
      field.setSelectionRange(draft.start,draft.end);
      feedback.textContent=draft.busy?"正在保存…":draft.message||(draft.text?"本次会话草稿":"保存至随手记");
      save.disabled=Boolean(composing||draft.busy||!draft.text.trim());
    }
    const remember=()=>{draft.start=field.selectionStart;draft.end=field.selectionEnd;};
    field.oninput=()=>{draft.edit=(draft.edit||0)+1;draft.text=field.value;draft.message="";remember();
      save.disabled=Boolean(composing||draft.busy||!draft.text.trim());
      feedback.textContent=draft.text?"本次会话草稿":"保存至随手记";
    };
    field.onselect=field.onblur=field.onkeyup=field.onpointerup=remember;
    field.addEventListener('compositionstart',()=>{composing=true;save.disabled=true;});
    field.addEventListener('compositionend',()=>{composing=false;field.oninput();});
    field.onkeydown=event=>{
      if(!event.isComposing&&!composing&&event.key==="Enter"&&(event.metaKey||event.ctrlKey)){event.preventDefault();form.requestSubmit();}
    };
    function showNotes(){
      list.innerHTML=[...(draft.entries||new Map()).values()].reverse().map(n=>`<p>${esc(n.title)}</p>`).join("");
    }
    async function readNotes(){
      const serial=++read;
      try{
        const snapshot=await window.Work.api("/api/workspace/show",{});
        if(!form.isConnected||serial!==read)return;
        const entries=new Map();
        for(const row of snapshot.entries){
          if(!row.id.startsWith("note:")||!row.text)continue;
          const n=JSON.parse(row.text);
          if(n.itemDomain==="events"&&n.itemId===e.id)entries.set(row.id,n);
        }
        draft.entries=entries;showNotes();
      }catch{
        if(form.isConnected&&serial===read){
          list.innerHTML='<button type="button" class="v-link">暂时无法读取记录，点击重试</button>';
          list.firstChild.onclick=readNotes;
        }
      }
    }
    // A delayed write may complete after the user has reopened the same course.
    draft.update=(saved)=>{
      if(!form.isConnected)return;
      if(saved){read++;showNotes();readNotes();}
      if(draft.text!==field.value&&!composing)refresh();
      else{
        feedback.textContent=draft.busy?"正在保存…":draft.message;
        save.disabled=Boolean(composing||draft.busy||!draft.text.trim());
      }
    };
    form.onsubmit=async event=>{
      event.preventDefault();
      if(draft.busy||save.disabled||composing)return;
      const latest=stationItems.lookup(window.Work.state(),"events",e.id);
      if(!latest||latest.date!==e.date){feedback.textContent="课程已变化，请核对日期。草稿已保留。";return;}
      const title=draft.text.trim();
      const value={title,done:false,due:"",focusDay:e.date,itemDomain:"events",itemId:e.id,itemTitle:latest.title};
      const text=JSON.stringify(value);
      if(draft.op?.text!==text)draft.op={schemaVersion:1,date:"workspace",type:"work.set",itemId:draft.op?.itemId||"note:"+crypto.randomUUID(),opId:crypto.randomUUID(),baseRev:0,text};
      const op=draft.op,edit=draft.edit;
      draft.busy=true;draft.update();
      let saved=false;
      try{
        const receipt=await window.Work.api("/api/workspace/apply",op);
        if(receipt.status==="applied"&&receipt.current?.id===op.itemId){
          saved=true;
          (draft.entries??=new Map()).set(op.itemId,value);
          if(draft.edit===edit && !composing){draft.text="";draft.start=draft.end=0;}
          draft.message=draft.text?"已存本机，新输入尚未保存":"已存本机";
          draft.op=null;
        }else if(receipt.status==="conflict"){
          draft.message="已有另一版记录，未覆盖。请在随手记中核对。";draft.op=null;readNotes();
        }else draft.message="未保存，保留草稿。";
      }catch{draft.message="保存未确认，请重试。";}
      finally{draft.busy=false;draft.update(saved);}
    };
    refresh();showNotes();readNotes();
  }
  function courseSummary(e,s){
    const sourceIds=[...new Set(e.sources||[e.source])].filter(id=>s.sources[id]);
    const study=e.id && s.plan?.items?.find(x=>x.origin==="study" && x.eventId===e.id && x.sourceAvailable && s.docs.some(d=>d.path===x.source));
    const canLocate=e.date>=boundary&&e.id&&clockRange(e);
    return `<p>${icon("time")}${e.date===s.today?"今天":esc(e.date)+" 周"+weekday(e.date)}　${esc(clockRange(e)||period(e))}</p>
      <p>${icon("pin")}${esc(e.place||"地点待核")}</p>
      ${cancelled(e)?'<div class="v-warn">课程已取消。</div>':""}
      ${(e.warnings||[]).map(w=>`<div class="v-warn">${icon("alert")}${esc(w)}</div>`).join("")}
      ${(e.transfers||[]).map(t=>`<div class="v-note">${icon("time")}${esc(t.first)}（${esc(t.origin)}）→ ${esc(t.second)}（${esc(t.destination)}），间隔 ${esc(t.minutes)} 分钟。</div>`).join("")}
      <div class="course-links">
        ${canLocate?`<button class="v-button" ${action("locate",e.id)}>${icon("calendar")}定位课表</button>`:""}
        ${sourceIds.length?src(sourceIds[0],"查看资料"):""}
        ${study?docLink("学习依据",study.source):""}
      </div>`;
  }
  function courseFacts(e,s){
    const sourceIds=[...new Set(e.sources||[e.source])].filter(id=>s.sources[id]);
    return `<summary>课程信息 · ${esc(e.kind)} · ${esc(e.status||"待核对")}</summary>
      <dl>${detailRow("日期",`${e.date}（周${weekday(e.date)}）`)}${detailRow("时间",clockRange(e)||period(e))}
      ${e.slot?detailRow("节次",period(e)):""}${e.periods?detailRow("分节时间",e.periods.map(pair=>pair.join("–")).join("、")):""}
      ${e.id?detailRow("事项编号",e.id):""}${detailRow("地点",e.place || "待核对")}${e.teacher?detailRow("教师",e.teacher):""}
      ${!(e.source in s.sources)?"":detailRow("来源",s.sources[e.source].label)}${e.locator?detailRow("定位",e.locator):""}
      ${isLab(e)?detailRow("预习与报告","课表未列出截止时间"):""}</dl>
      <div class="v-sources">${sourceIds.map(id=>src(id,s.sources[id].label)).join("")}${editRecord("events",e)}</div>`;
  }
  function refreshCourse(s){
    const dialog=document.querySelector("#dialog[open] .course-detail");
    if(!dialog?.dataset.courseId)return;
    const row=stationItems.lookup(s,"events",dialog.dataset.courseId);
    const summary=dialog.querySelector(".course-summary"),details=dialog.querySelector("details");
    if(row){
      document.querySelector("#dialogTitle").textContent=row.title;
      const snapshot=JSON.stringify([s.today,row]);
      if(dialog.snapshot===snapshot)return;
      dialog.snapshot=snapshot;
      summary.innerHTML=courseSummary(row,s)+(row.date!==dialog.dataset.date?'<p role="status">日期已调整，草稿仍属于原日期。请先复制，再打开改期课程。</p>':"");
      details.innerHTML=courseFacts(row,s);
    }else{
      dialog.snapshot=null;
      summary.innerHTML='<p role="status">课程已从课表移除。草稿暂时保留，请复制需要的内容。</p>';
      details.replaceChildren();
    }
    details.hidden=!row;
  }
  function eventDetails(e,s=window.Work.state()) {
    if(!e)return;
    window.Work.modal(e.title,`<div class="v-dialog-view course-detail" data-course-id="${esc(e.id)}" data-date="${esc(e.date)}">
      <div class="course-summary">${courseSummary(e,s)}</div>
      ${noteEditor(e)}<details>${courseFacts(e,s)}</details></div>`);
    const detail=document.querySelector("#dialog .course-detail");
    detail.snapshot=JSON.stringify([s.today,e]);
    mountNote(e);
  }
  function activityDetails(a) {
    window.Work.modal(a.title,`<div class="v-dialog-view"><div class="v-label">${esc(a.group)} · ${esc(a.status)}</div><dl>
      ${detailRow("时间",activityTime(a))}${detailRow("负责人",a.owner)}${detailRow("下一步",a.next)}</dl>${a.wikiReview?window.Work.dailySource(a.wikiReview):src(a.source)}${editRecord("activities",a)}</div>`);
  }
  function activityTime(a){
    if(!a.date)return a.timing||"具体日期待定";
    return a.until ? `${a.date} 或 ${a.until}，待最终通知` : `${a.date} ${a.time || ""}`.trim();
  }
  function activeWeeks(weeks,week){
    return weeks.split(",").some(span=>{
      const ends=span.split("-").map(Number);
      return week>=ends[0] && week<=ends.at(-1);
    });
  }
  function unstated(s,week){
    return (s.unscheduled||[]).filter(e=>activeWeeks(e.weeks,week));
  }
  function unknownRows(rows){
    return rows.map(u=>`<button class="v-doc-row" data-act="source" data-id="${esc(u.source)}"><span class="v-doc-mark">${icon("calendar")}</span><span><strong>${esc(u.title)}</strong><small>${esc(u.kind)} · ${esc(u.note)}</small></span><span class="v-tag v-amber">${esc(u.status)}</span><span class="v-chevron">›</span></button>`).join("");
  }
  function eventRow(e,s){
    const id=recordKey(e,s.events);
    const when=e.slot ? `第 ${e.slot}–${e.slot+1} 节` : e.start || "全天";
    const end=e.slot ? clockRange(e) : e.end ? `${e.end} 结束` : "";
    return `<button class="v-event" ${action("event",id)}>
      <span class="v-event-time"><b>${esc(when)}</b><small>${esc(end)}</small></span>
      <span class="v-event-rail ${isLab(e)?"is-lab":""}"></span><span class="v-event-content"><strong>${esc(e.title)}</strong><small>${icon("pin")}${esc(e.place||"地点待核")}${e.teacher?`<span>·</span>${esc(e.teacher)}`:""}</small></span>
      <span class="v-tag ${e.status?.includes("待")?"v-amber":isLab(e)?"v-teal":""}">${esc(e.status?.includes("待")?e.status:e.kind)}</span><span class="v-chevron">›</span></button>`;
  }
  function weeklyReminders(s, clock){
    const end=offset(monday(s.today),6);
    const items=s.activities.filter(a=>a.date && !a.archived && a.date<=end && ((a.until||a.date)>s.today ||
      ((a.until||a.date)===s.today && (!a.time || a.time>=clock)))).sort((a,b)=>a.date.localeCompare(b.date));
    const list=items.map(a=>{
      const when=a.until ? `${short(a.date)} 或 ${short(a.until)} · 待定` : `${short(a.date)} ${a.time||""}`.trim();
      return `<li><button ${action("activity",a.id||a.source)}><time>${esc(when)}</time><span>${esc(a.category)} · ${esc(a.title)}</span></button></li>`;
    });
    const exams=unstated(s,lessonWeek(s,s.today)).filter(e=>e.kind.includes("考试"));
    if(exams.length)list.push(`<li><button ${action("exams","")} aria-label="本周 ${exams.length} 门网课考试，日期待核">网课考试 · 日期待核</button></li>`);
    return list.length ? `<ul class="journal-reminders">${list.join("")}</ul>` : empty("本周暂无已登记的提醒。");
  }
  function scheduleNotices(e){
    const notes=[];
    if(e.status?.includes("待"))notes.push(e.status);
    for(const t of e.transfers||[]){
      notes.push(`${t.first===e.title?"下课后":"上课前"} ${t.minutes} 分钟转场`);
    }
    const clashes=(e.warnings||[]).filter(w=>!(e.sourceWarnings||[]).includes(w));
    if(clashes.some(w=>/^(时间冲突|节次冲突)/.test(w)))notes.push("排课冲突");
    else if(clashes.length)notes.push("时段待核");
    return notes.length ? `<small class="journal-notice">${esc(notes.join(" · "))}</small>` : "";
  }
  function nextLab(s,lab){
    return `<button class="journal-lab" ${action("event",recordKey(lab,s.events))}>
      <time>${short(lab.date)} · ${esc(clockRange(lab)||period(lab))}</time><strong>${esc(lab.title)}</strong>
      <span class="journal-room">${icon("pin")}${esc(lab.place||"地点待核")}</span>
      ${scheduleNotices(lab)}</button>`;
  }

  function learningRecords(s){
    const since=offset(s.today,-13);
    return s.docs.filter(d=>d.path.startsWith("raw/40-Learning/学期规划/")&&d.path.endsWith("近期个人学习进度核对.md")&&d.updated>=since&&d.updated<=s.today);
  }
  function recentLearning(s){
    const records=learningRecords(s);
    const rows=s.subjects.filter(r=>r.length>=4 && ["信号处理","电路","数字电子技术"].includes(r[0]) && r[3]>=offset(s.today,-13) && r[3]<=s.today)
      .sort((a,b)=>b[3].localeCompare(a[3]));
    if(!rows.length) return records.slice(0,3).map(d=>docRow(d)).join("");
    return rows.map(r=>{
      const note=records.find(d=>d.path.includes(r[3]));
      return docRow({title:r[0]+" · "+r[1],path:note?.path||"wiki/index.md",updated:r[3]},r[2]);
    }).join("");
  }
  function docRow(d,sub=""){
    return `<button class="v-doc-row" data-act="doc" data-path="${esc(d.path)}"><span class="v-doc-mark">${icon("source")}</span><span><strong>${esc(d.title)}</strong><small>${esc(sub || d.summary || d.path)}</small></span>${dateStamp(d.updated)}<span class="v-chevron">›</span></button>`;
  }
  function taskRows(rows, today){
    return rows.map(t=>`<label class="personal-task"><input type="checkbox" data-task-id="${esc(t.id)}" data-revision="${esc(t.revision)}" ${t.done?"checked":""} ${readOnlyPreview()?"disabled":""}>
      <span title="${esc(t.title)}">${esc(t.title)}</span>${t.due?`<time class="${!t.done&&t.due<today?"late":""}" datetime="${esc(t.due)}">${t.due<today&&!t.done?"逾期 · ":""}${esc(short(t.due))}</time>`:""}</label>`).join("");
  }
  const taskWrites=new Set(),taskIntents=new Map(),reviewWrites=new Set(),reviewIntents=new Map();
  function retryableWrite(intents,key,payload){
    const previous=intents.get(key),signature=JSON.stringify(payload);
    if(previous?.signature===signature)return previous.op;
    const op={...payload,opId:crypto.randomUUID()};
    intents.set(key,{signature,op});return op;
  }
  function paintTaskList(){
    const list=document.querySelector("#dialog .task-list[data-tasks]");
    if(!list)return;
    const s=window.Work.state(),mode=list.dataset.tasks;
    const rows=(s.tasks||[]).filter(t=>mode==="all"||(mode==="done"?t.done:
      !t.done&&(mode!=="late"||t.due&&t.due<s.today)));
    list.innerHTML=taskRows(rows,s.today)||empty("该分组暂无待办。");
  }
  async function writeTask(op,box){
    const {id,done}=op;
    if(taskWrites.has(id)){if(box)box.checked=!done;return;}
    taskWrites.add(id);
    if(box)box.disabled=true;
    const root=box?.closest("#dialog")?"#dialog":"#main";
    const w=window.Work;
    try{
      if(!Number.isInteger(op.expectedRevision)||op.expectedRevision<1)throw Error("缺少待办版本，请重新核对后操作。");
      let saved;
      try{
        const intent=op.opId?op:retryableWrite(taskIntents,id,op);
        saved=await w.api("/api/tasks",intent);
        taskIntents.delete(id);
      }catch(error){
        if(box)box.checked=!done;
        try{await w.reload();paintTaskList();}catch{}
        if(error.status===409){
          taskIntents.delete(id);
          const current=stationItems.lookup(w.state(),"tasks",id);
          w.toast(error.message+(current?" 当前待办"+(current.done?"已完成。":"未完成。"):""));
        }else{
          const retry=op.opId?op:taskIntents.get(id)?.op;
          w.toast("待办回执未确认。"+error.message,retry?{label:"重试",action:()=>writeTask(retry)}:undefined);
        }
        return;
      }
      let label=op.action==="undo"?"已撤销":done?"待办已完成":"已恢复待办";
      try{await w.reload();}
      catch{
        label+="，刷新失败请重试";
        // Never roll another pending task back to a possibly stale snapshot.
        const row=saved.tasks?.find(t=>t.id===id);
        const live=stationItems.lookup(w.state(),"tasks",id);
        if(row&&live&&live.revision<=row.revision){Object.assign(live,row);w.render();}
      }
      if(saved.warning)label+="。"+saved.warning;
      paintTaskList();
      const task=document.querySelector(root+' [data-task-id="'+CSS.escape(id)+'"]');
      stationMotion.scene(task?.closest("label")||task,0,"status");
      if(box&&document.activeElement===document.body){
        document.querySelector(root+' [data-task-id="'+CSS.escape(id)+'"]')?.focus({preventScroll:true});
      }
      const undo=saved.undo;
      w.toast(label,undo?.action==="undo"&&undo.id===id?{label:"撤销",action:()=>writeTask(undo)}:undefined);
    }catch(error){
      if(box)box.checked=!done;
      w.toast(error.message);
      try{await w.reload();paintTaskList();}catch{}
    }finally{
      taskWrites.delete(id);if(box)box.disabled=false;
    }
  }
  // Drafts are window-local and never enter wiki search, storage or the URL.
  const taskDraft={title:"",due:""},freshNote={title:""};
  const noteEdits=new Map(),noteOps=new Map(),noteWrites=new Set();
  const focusTasks=new Map(),focusRecords=new Map();
  let pendingFocusTask;
  // The single focus row has a monotonically increasing revision. Reserve a note ID per completed revision.
  const focusNoteId=rev=>"note:671baeed-86d7-5399-9692-"+rev.toString(16).padStart(12,"0");
  const composingFields=new WeakSet();
  document.addEventListener("compositionstart",e=>composingFields.add(e.target));
  document.addEventListener("compositionend",e=>composingFields.delete(e.target));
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
    const notes=rows.filter(r=>r.id.startsWith("note:") && r.text!=null).reverse();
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
    let saving=0,polling=false,ticks=0;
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
      const text=JSON.stringify(value),last=noteOps.get(id);
      const op=last?.itemId===id && last.text===text && last.baseRev===rev ? last :
        {schemaVersion:1,date:"workspace",type:"work.set",itemId:id,opId:crypto.randomUUID(),baseRev:rev,text};
      noteOps.set(id,op);noteWrites.add(id);button.disabled=true;saving++;
      try{
        const result=await window.Work.api("/api/workspace/apply",op);
        if(result.status==="applied"){
          const unchanged=onSaved(result.current);noteOps.delete(id);
          feedback.textContent=unchanged===false?"先前修改已存本机，当前输入仍是草稿。":"已存本机。";
          if(!form.isConnected)window.Work.toast("记录已存本机。");
        }else if(result.status==="conflict"){
          feedback.textContent="另一端已修改，保留了你的输入。";
          if(id==="focus"&&result.current?.text){
            focus=result.current;session=JSON.parse(focus.text);noteOps.delete(id);updateClock();
            feedback.textContent="专注状态已被另一端修改，请核对当前计时。";
          }else if(form.isConnected&&onAdopt){
            const latest=result.current?.text?JSON.parse(result.current.text):null;
            const excerpt=document.createElement("p"),accept=document.createElement("button"),copy=document.createElement("button");
            excerpt.textContent="本机核对 "+new Date().toLocaleTimeString()+" · 当前版本 "+(latest?latest.title+(latest.done?"（已完成）":""):"已移除");
            accept.textContent="放弃草稿，保留当前版本";accept.className="v-button";
            accept.onclick=()=>{
              noteEdits.delete(id);noteOps.delete(id);
              sharedNotebook().catch(()=>window.Work.toast("无法读取最新内容，请重试。"));
            };
            copy.textContent="复制我的草稿";copy.className="v-button";
            copy.onclick=async()=>{
              const input=button.parentElement.querySelector('[aria-label="记录内容"]');
              try{await navigator.clipboard.writeText(input.value);}
              catch{input.focus();input.select();window.Work.toast("已选中草稿，可以复制。");}
            };
            feedback.append(excerpt,copy,accept);
            if(latest){
              const adopt=document.createElement("button");adopt.className="v-button";adopt.textContent="采用我的修改";
              adopt.onclick=()=>onAdopt(result.current);feedback.append(adopt);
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
        noteEdits.set(row.id,{title:field.value,done:check.checked,rev:noteEdits.get(row.id)?.rev??row.rev});
      };
      line.append(check,field,button);
      if(n.itemTitle){const ref=document.createElement("small");ref.textContent="关联 · "+n.itemTitle;line.append(ref);}
      if(prepend)list.prepend(line);else list.append(line);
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
    const previous=JSON.stringify(rows.map(r=>[r.id,r.rev]));
    const busy=()=>saving || dirty.size || form.contains(document.activeElement) || list.contains(document.activeElement) || document.activeElement===timer;
    let interval;
    async function tick(){
      if(!form.isConnected){clearInterval(interval);interval=null;return;}
      updateClock();
      if(++ticks%15 || polling || busy() || document.hidden)return;
      polling=true;
      try{
        const next=await window.Work.api("/api/workspace/show",{});
        if(form.isConnected && !busy() && JSON.stringify(next.entries.map(r=>[r.id,r.rev]))!==previous)await sharedNotebook(next);
      }catch(e){if(form.isConnected)feedback.textContent="暂时无法刷新，稍后重试。";}
      finally{polling=false;}
    }
    form.addEventListener('resume',()=>{updateClock();if(!interval)interval=setInterval(tick,1000);});
    interval=setInterval(tick,1000);
  }
  function manageTasks(){
    window.Work.modal("个人待办",`<form id="taskForm" class="task-form"><label for="taskTitle">事项名称</label>
      <input id="taskTitle" maxlength="120" required autocomplete="off" placeholder="例如：补完实验预习">
      <label for="taskDue">截止日期（选填）</label><input id="taskDue" type="date">
      <button class="base-button solid">添加待办</button></form>
      <div id="taskFilters" role="group" aria-label="筛选待办">
        ${[["all","全部"],["open","未完成"],["done","已完成"],["late","逾期"]].map(([key,label])=>
        `<button type="button" data-filter="${key}" aria-pressed="${key==="all"}">${label}</button>`).join("")}
      </div><div class="task-list" data-tasks="all"></div>`);
    const form=document.querySelector("#taskForm"),filters=document.querySelector("#taskFilters");
    filters.onclick=event=>{
      const target=event.target.closest("[data-filter]");
      if(!target)return;
      if(target.getAttribute("aria-pressed")==="true")return;
      stationMotion.switchGroup(filters,()=>{
        for(const b of filters.children)b.setAttribute("aria-pressed",String(b===target));
        filters.nextElementSibling.dataset.tasks=target.dataset.filter;
        paintTaskList();
        stationMotion.scene(filters.nextElementSibling,0,"filter");
      });
    };
    paintTaskList();
    form.elements.taskTitle.value=taskDraft.title;form.elements.taskDue.value=taskDraft.due;
    form.oninput=()=>{taskDraft.edit=(taskDraft.edit||0)+1;taskDraft.title=form.elements.taskTitle.value;taskDraft.due=form.elements.taskDue.value;};
  }
  function dailyLearning(s,showCenter=false){
    const daily=s.desktopDaily||{};
    const status=daily.studyReviewStatus??daily.reviewStatus;
    const valid=Boolean(daily.reviewedOn) && status!=="unavailable";
    const current=valid && daily.reviewedOn===s.today && !daily.issue && status!=="cached";
    const title=current?"今日学习建议":valid?"上次核对的学习建议":"学习建议";
    const cards=(valid?daily.study||[]:[]).map(w=>`<article class="v-card v-subject" data-daily-study="${esc(w.id)}">
      <h3>${esc(w.title)}</h3><p><b>下一步</b> · ${esc(w.next)}</p><p><b>验收</b> · ${esc(w.doneWhen)}</p>
      ${window.Work.dailySource(w)}</article>`).join("");
    return `<section class="v-section daily-learning" data-scope="week">${heading(title,showCenter?go("学习中心","study"):"")}${window.Work.dailyStamp(s,status)}
      ${cards?`<div class="daily-cards">${cards}</div>`:""}</section>`;
  }
  // Keep today's clock and the browsed date separate, including after a rollover.
  const readOnlyPreview=()=>document.documentElement.dataset.preview==="readonly";
  function clockAt(s){
    const stamp=new Date(Date.now()+8*3600000).toISOString();
    return stamp.startsWith(s.today)?stamp.slice(11,16):(s.checked?.startsWith(s.today)?s.checked.slice(11,16):"00:00");
  }
  const cancelled=stationAgenda.cancelled;
  function dayModel(s,day){
    const clock=clockAt(s);
    const model=stationAgenda.forDay(s,day,s.today,clock);
    model.pending=(s.tasks||[]).filter(t=>!t.done).sort((a,b)=>(a.due||"9999").localeCompare(b.due||"9999"));
    return model;
  }
  // Rasterise one immutable curve family once. No animation loop or network dependency.
  let waveSource;
  function soundWave(){
    if(waveSource)return waveSource;
    const canvas=document.createElement("canvas"),ctx=canvas.getContext("2d");
    canvas.width=1620;canvas.height=624;ctx.scale(3,3);
    const ink=ctx.createLinearGradient(0,0,540,0);
    ink.addColorStop(0,"#cdc7bb00");ink.addColorStop(.36,"#f6f2e9cc");ink.addColorStop(.64,"#f6f2e9");
    ink.addColorStop(.93,"#c8c1b5bf");ink.addColorStop(1,"#ece8e200");
    ctx.strokeStyle=ink;ctx.lineWidth=.78;
    for(let i=0;i<=103;i++){
      const t=i/103;
      ctx.globalAlpha=.15+.42*Math.pow(Math.abs(Math.cos(t*6.9)),3);
      ctx.beginPath();
      for(let x=-4;x<=544;x+=4){
        const f=x/540,peak=Math.exp(-(((f-.59+t*.064)/.174)**2)),p2=Math.exp(-(((f-.35-t*.4)/.24)**2));
        const y=135+66*t+22*Math.sin(9*f+t*2.7)-peak*(100+23*Math.cos(t*4.8))+p2*(47*Math.cos(t*5.9+.45))+18*Math.sin(16*f-6*t);
        ctx.lineTo(x,y);
      }
      ctx.stroke();
    }
    waveSource=canvas.toDataURL();return waveSource;
  }
  // Avoid reparsing a large data URI on every reload. The cached image is identical across dates.
  customElements.define("today-wave",class extends HTMLElement{
    connectedCallback(){
      if(this.firstChild)return;
      const image=new Image();image.alt="";image.draggable=false;image.src=soundWave();this.append(image);
    }
  });
  function heroContent(s,m){
    const {day,actual,next,current,pending,courses,untimed,conflicts}=m;
    if(next){
      const label=current?"正在上课":!actual?(day<s.today?"当天课程":"第一节"):"下一节";
      return {attrs:action("event",recordKey(next,s.events)),label:label+"　·　"+clockRange(next),
        title:next.title,meta:(next.place||"地点待核")+(conflicts.has(next)?" · 时间冲突":""),symbol:"pin"};
    }
    if(untimed){
      return {attrs:action("event",recordKey(untimed,s.events)),label:"上课时间待核",
        title:untimed.title,meta:untimed.place||"地点待核",symbol:"pin"};
    }
    const label=courses.length?"今日课程已结束":actual?"今天暂无排课":"当天暂无排课";
    const deadline=stationAgenda.deadline(readOnlyPreview()?{tasks:s.tasks}:s,day,actual?m.clock:"00:00");
    if(deadline && (actual || deadline.day===day)){
      const member=deadline.domain==="activities";
      return {attrs:action("record",deadline.item.id)+' data-domain="'+deadline.domain+'"',
        label:label+(member?"　·　成员提交截止":"　·　待办事项"),title:deadline.item.title,
        meta:[deadline.day,deadline.time,"截止"].filter(Boolean).join(" "),symbol:"time"};
    }
    const task=actual&&pending.find(t=>!t.due);
    if(task)return {attrs:action("record",task.id)+' data-domain="tasks"',label:label+"　·　待办事项",title:task.title,meta:"未设截止日期",symbol:"time"};
    return {attrs:'data-act="go" data-page="study"',label,title:"继续学习",meta:"打开学习中心",symbol:"book"};
  }
  const heroText=h=>`<span>${esc(h.label)}</span><strong>${esc(h.title)}</strong><span>${icon(h.symbol)}${esc(h.meta)}</span>`;
  function todayHeader(s,day){
    const week=lessonWeek(s,day);
    return `<h1><label class="pick-day">${Number(day.slice(5,7))}月${Number(day.slice(8))}日<input type="date" value="${day}" aria-label="选择日程日期"></label></h1>
      <button ${action("homeWeek",day)} title="查看本周课表">星期${weekday(day)}${week>=1&&week<=26?" · 第 "+week+" 周":""}</button>
      ${day!==s.today?`<button class="today-return" ${action("homeDay",s.today)}>回今天</button>`:""}`;
  }
  function agenda(s,m){
    const {all,day,next,actual}=m;
    const rows=all.map(e=>{
      const notice=cancelled(e)?"已取消":m.conflicts.has(e)?"时间冲突":!stationAgenda.timed(e)?"时间待核":"";
      const place=(e.place||"地点待核").replace(/楼(?=[A-Za-z0-9])/g,"楼 ");
      return `<button class="today-row${e===next?" active":""}" ${action("event",recordKey(e,s.events))} title="${esc(clockRange(e)||period(e))}">
        <time>${esc(e.start||"待核")}</time><i></i><span><b>${esc(e.title)}</b><small>${esc(place)}${notice?" · "+notice:""}</small>
        ${!notice?scheduleNotices(e):""}</span>${icon("chevron")}</button>`;
    }).join("");
    const later=m.later;
    const nextDay=later?`<button class="today-book" ${action("event",recordKey(later,s.events))}>
      <span><small>下次上课 · ${short(later.date)} 周${weekday(later.date)} · ${esc(clockRange(later))}</small>
      <b>${esc(later.title)}</b><small>${esc(later.place||"地点待核")}</small></span>${icon("chevron")}</button>`:"";
    return `<div class="today-heading"><h2>${actual?"今日":short(day)}安排</h2><button ${action("homeWeek",day)}>周课表 ${icon("chevron")}</button></div>
      ${rows||`<div class="today-idle">暂无已登记的课程或实验。<button ${action("bellTimes","")}>查看节次作息</button></div>`}${nextDay}`;
  }
  document.addEventListener("change",event=>{
    const picker=event.target;
    if(!picker.matches(".today-date .pick-day input"))return;
    if(!picker.value){picker.value=ui.day||window.Work.state().today;return;}
    selectDay(window.Work.state(),picker.value,false);
    document.querySelector(".today-week [aria-pressed=true]")?.focus({preventScroll:true});
  });
  function selectDay(s,day,animate){
    const root=document.querySelector(".today-page");
    if(!root || !Number.isFinite(epoch(day)))return;
    const selected=day===s.today?"":day,old=ui.day||s.today;
    if(day===old)return;
    ui.day=selected;
    if(monday(old)!==monday(day)){
      window.Work.render();
      document.querySelector(".today-week [aria-pressed=true]")?.focus({preventScroll:true});
      stationMotion.scene(document.querySelectorAll(".today-hero-text,.today-agenda"),day>old?1:-1,"date");
      return;
    }
    const model=dayModel(s,day),content=heroContent(s,model);
    const strip=root.querySelector(".today-week");
    strip.classList.toggle("instant",!animate);
    strip.querySelector("i").style.transform=`translateX(${daysBetween(monday(day),day)*100}%)`;
    strip.querySelectorAll("button").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.viewId===day)));
    const fromReturn=root.querySelector(".today-return")===document.activeElement;
    root.querySelector(".today-date").innerHTML=todayHeader(s,day);
    if(fromReturn)strip.querySelector("[aria-pressed=true]").focus({preventScroll:true});
    root.querySelector(".today-agenda").innerHTML=agenda(s,model);
    const card=root.querySelector(".today-hero"),attrs=document.createElement("template");
    attrs.innerHTML=`<button ${content.attrs}></button>`;
    for(const key of Object.keys(card.dataset))delete card.dataset[key];
    Object.assign(card.dataset,attrs.content.firstChild.dataset);
    const words=card.querySelector(".today-hero-text");
    words.innerHTML=heroText(content);
    stationMotion.scene([words,root.querySelector(".today-agenda")],day>old?1:-1,"date");
  }
  function continueReading(s){
    const daily=s.desktopDaily||{},docs=new Map(s.docs.map(d=>[d.path,d]));
    const seen=new Set(),rows=[];
    const push=(path,title,caption,resume=false)=>{
      if(!path||seen.has(path)||rows.length>=2)return;
      seen.add(path);
      rows.push(`<button class="today-book" data-act="doc" data-path="${esc(path)}"${resume?" data-resume":""}>
        <i>${icon(rows.length?"source":"sea")}</i><span><b>${esc(title)}</b><small>${esc(caption)}</small></span>${icon("open")}</button>`);
    };
    const recent=docs.get(window.Work.readingPath());
    if(recent)push(recent.path,recent.title,"回到上次阅读位置",true);
    if(daily.reviewStatus!=="unavailable")for(const card of daily.study||[]){
      if(card.sourceAvailable??docs.has(card.source))push(card.source,card.title,docs.get(card.source)?.title||"学习资料");
    }
    for(const note of learningRecords(s))push(note.path,note.title,note.updated);
    if(!rows.length){
      for(const p of s.plan?.items||[])if(p.sourceAvailable??docs.has(p.source))push(p.source,p.title,p.sourceLabel||"学习计划");
    }
    return rows.join("")||`<button class="today-book" data-act="go" data-page="knowledge"><i>${icon("book")}</i><span><b>浏览知识库</b><small>查找课程和学习资料</small></span>${icon("open")}</button>`;
  }
  function refreshReading(s){
    const block=document.querySelector('.today-reading .today-books');
    if(block)block.innerHTML=continueReading(s);
  }
  function todayTasks(s,pending){
    const tasks=s.tasks||[],complete=tasks.length-pending.length;
    const deadline=!readOnlyPreview()&&stationAgenda.memberDeadline(s,s.today,clockAt(s));
    const top=pending.concat(tasks.filter(t=>t.done)).slice(0,deadline?2:3);
    const member=deadline?`<button class="today-row" ${action("record",deadline.id)} data-domain="activities"><span><b>${esc(deadline.title)}</b><small>成员提交截止 · ${esc([deadline.date,deadline.time].filter(Boolean).join(" "))}</small></span>${icon("chevron")}</button>`:"";
    if(readOnlyPreview())return `<div class="today-heading"><h2>待办事项 <small>只读</small></h2></div>
      <div class="today-checks">${taskRows(top,s.today)||empty("暂无待办事项。")}</div>`;
    return `<div class="today-heading"><h2><button ${action("tasks","")} title="管理个人待办">待办事项</button> <small>${complete} / ${tasks.length}</small></h2>
      <button class="today-add" aria-label="新增待办" ${action("newTask","")}>${icon("plus")}</button></div>
      <div class="today-checks">${member}${taskRows(top,s.today)||(!deadline?empty("暂无待办事项。"):"")}</div>`;
  }
  function home(s){
    const day=ui.day||s.today,first=monday(day),m=dayModel(s,day),h=heroContent(s,m);
    const days=Array.from({length:7},(_,i)=>offset(first,i));
    const active=s.projects.filter(p=>p.wikiReview?.status!=="archived");
    let lastProject;
    try{lastProject=localStorage.getItem("journal.lastProject");}catch{}
    const featured=active.find(p=>p.id===lastProject)||active.find(p=>p.id==="sea")||active[0];
    const mainChat=featured?.chats?.find(c=>c.main),lab=stationItems.upcoming(s,s.today,m.clock).find(isLab);
    return `<div class="v-root v-home today-page">
      <div class="today-date" aria-live="polite">${todayHeader(s,day)}</div>
      <div class="today-week" role="group" aria-label="选择日期"><i style="transform:translateX(${days.indexOf(day)*100}%)"></i>
        ${days.map(d=>`<button ${action("homeDay",d)} aria-label="${full(d)}星期${weekday(d)}" aria-pressed="${d===day}" ${d===s.today?'aria-current="date"':""}>
        <span><span>周</span>${weekday(d)}</span><strong>${Number(d.slice(8))}</strong></button>`).join("")}
      </div>
      <div class="desk-lead" data-next="${esc(stationAgenda.timeKey(s,s.today,m.clock))}">
        <button class="today-hero" ${h.attrs}><today-wave aria-hidden="true"></today-wave>
          <span class="today-hero-text">${heroText(h)}</span><span class="today-open">${icon("open")}</span></button>
        <section class="today-tasks">${todayTasks(s,m.pending)}</section>
        <section class="today-agenda">${agenda(s,m)}</section>
        <section class="today-reading"><div class="today-heading"><h2>继续学习</h2><button data-act="go" data-page="study">全部 ${icon("chevron")}</button></div><div class="today-books">${continueReading(s)}</div></section>
      </div>
      ${dailyLearning(s,true)}
      <div class="today-extra">
        <div>
          <section><div class="today-heading"><h2>继续项目</h2>${go("全部项目","projects")}</div>
            ${featured?`<button class="today-book" data-act="project" data-id="${esc(featured.id)}"><i>${icon("layers")}</i>
            <span><b>${esc(featured.name)}</b><small>${esc(featured.next||featured.phase)}</small></span>${icon("open")}</button>
            ${mainChat?`<button class="v-link" data-act="continue" data-id="${esc(featured.id)}">${mainChat.issue?"重新绑定":"继续主要对话"} ↗</button>`:""}`:empty("暂无进行中的项目。")}
          </section>
          <section><div class="today-heading"><h2>最近学习记录</h2>${readOnlyPreview()?"":`<button ${action("sharedNotebook","")}>随手记与专注 ${icon("open")}</button>`}</div>
            ${recentLearning(s)||empty("暂无近期学习记录。")}</section>
        </div>
        <div>${recentChanges(s)}<section><h2>协会与课程提醒</h2>${weeklyReminders(s,m.clock)}</section>
          <section><h2>下一场实验</h2>${lab?nextLab(s,lab):empty("暂无已排实验。")}</section></div>
      </div>
    </div>`;
  }
  function dailyNotes(s,day){
    const notices=s.events.filter(e=>e.date===day).flatMap(e=>(e.transfers||[]).filter(t=>t.first===e.title).map(t=>`<p class="v-note">${icon("time")} ${esc(t.origin)} 至 ${esc(t.destination)}，转场 ${esc(t.minutes)} 分钟。</p>`));
    const seen=new Set();
    for(const e of s.events.filter(e=>e.date===day && e.warnings?.length)){
      for(const w of e.warnings){
        if((e.sourceWarnings||[]).includes(w)){
          notices.push(`<p class="v-note v-note-warn">${icon("alert")} ${esc(e.title)} · ${esc(w)}</p>`);
          continue;
        }
        const [msg, ...parts]=w.split(" · ");
        const other=parts.join(" · ");
        const key=[e.title,other].sort().join("|");
        if(seen.has(key))continue;
        seen.add(key);
        notices.push(`<p class="v-note v-note-warn">${icon("alert")} ${esc(e.title)} / ${esc(other)}：${esc(msg)}。</p>`);
      }
    }
    return notices.join("");
  }
  function calendar(s){
    const first=monday(boundary);
    const all=s.events.filter(e=>e.date>=boundary);
    const last=monday(all.reduce((max,e)=>e.date>max?e.date:max,s.today>first?s.today:first));
    const selectedWeek=ui.week || monday(s.today);
    const w=selectedWeek<first?first:selectedWeek>last?last:selectedWeek;
    const end=offset(w,6);
    const labs=all.filter(isLab);
    let contents="";
    if(ui.calendarMode==="labs"){
      const days=Array.from(new Set(labs.map(e=>e.date)));
      contents=days.map(d=>`<section class="v-card v-day">${heading(`${full(d)} · 周${weekday(d)}`,`<span class="v-dim">第 ${lessonWeek(s,d)} 周</span>`)}
        ${labs.filter(e=>e.date===d).map(e=>eventRow(e,s)).join("")}${dailyNotes(s,d)}</section>`).join("")||empty("暂无已登记的实验。");
    } else {
      const days=Array.from({length:7},(_,i)=>offset(w,i));
      contents=`<div class="v-week-nav"><button class="v-button" ${action("week",offset(w,-7))} ${w<=first?"disabled":""} aria-label="上一周">‹</button>
        <b>${esc(short(w))} – ${esc(short(end))}</b><span>第 ${lessonWeek(s,w)} 教学周</span>
        <button class="v-button" ${action("week",offset(w,7))} ${w>=last?"disabled":""} aria-label="下一周">›</button>
        <button class="v-link" ${action("week",monday(s.today))}>本周</button></div>`+
      '<div id="weekBoard" data-week="'+w+'"></div>'+
      days.map(d=>{
        const acts=s.activities.filter(a=>!a.archived && a.date===d);
        const notes=dailyNotes(s,d);
        if(!acts.length&&!notes)return "";
        return `<details class="v-card v-day"><summary>${short(d)} · 安排提示</summary>
          ${acts.map(a=>`<button class="v-activity-line" ${action("activity",a.id||a.source)}>${esc(a.title)} · ${esc(activityTime(a))}</button>`).join("")}${notes}</details>`;
      }).join("");
    }
    return `<div class="v-root">${pageTitle("课表与实验","25 水声 01 班 · 从 2026 年 11 月 9 日起")}
      <div class="v-toolbar"><div class="v-pills"><button ${action("calendarMode","week")} aria-pressed="${ui.calendarMode==="week"}">周课表</button>
      <button ${action("calendarMode","labs")} aria-pressed="${ui.calendarMode==="labs"}">实验列表 (${labs.length})</button></div><div class="v-pills"><button ${action("bellTimes","")}>节次作息</button><button class="v-button" ${action("import","")}>导入日程</button></div></div><div class="v-cal-stack">${contents}</div>
      <section class="v-section">${heading("具体日期待核")}<div class="v-card v-list">${unknownRows(ui.calendarMode==="labs"?(s.unscheduled||[]).filter(u=>isLab(u)):unstated(s,lessonWeek(s,w)))||empty("该周暂无待核安排。")}</div></section></div>`;
  }
  function mountCalendar(s){
    const host=document.querySelector("#weekBoard");
    if(!host)return;
    const days=Array.from({length:7},(_,i)=>offset(host.dataset.week,i));
    stationWeek.render(host,days,s.periodTimes,s.events,s.today,e=>eventDetails(e,s));
    if(ui.locate){
      const target=host.querySelector('[data-record-id="events/'+CSS.escape(ui.locate)+'"]');
      ui.locate="";
      if(!target){window.Work.toast("当前周课表没有对应课程，请核对时间。");return;}
      target.classList.add("located");
      requestAnimationFrame(()=>{
        if(!target.isConnected)return;
        target.focus({preventScroll:true});
        target.scrollIntoView({block:"center",inline:"center"});
      });
    }
  }
  let reviewTarget="";
  function reviewRows(s){
    return (s.finalsReview?.subjects||[]).map(r=>({...r,term:s.finalsReview.term}));
  }
  function openReview(id){
    const row=reviewRows(window.Work.state()).find(r=>stationReview.key(r)===id);
    if(!row)return window.Work.toast("科目已变更，请刷新后再试。");
    stationReview.select(row);
    reviewTarget=id;
    window.Work.go("study");
  }
  function mountReviews(s,main){
    const host=main.querySelector(".review-board"),home=main.querySelector(".today-reading");
    if(!host&&!home)return;
    const rows=reviewRows(s);
    if(home){
      const slot=document.createElement("div");
      stationReview.shortcut(slot,rows,s.today,row=>openReview(stationReview.key(row)));
      if(slot.firstChild)home.querySelector(".today-books").before(slot.firstChild);
    }
    if(!host)return;
    const info=s.finalsReview||{},preview=readOnlyPreview();
    stationReview.mount(host,rows,{
      today:s.today,
      caption:[info.issue,info.reviewedOn?"核对于 "+info.reviewedOn:"",preview?"只读预览":""].filter(Boolean).join(" · "),
      empty:info.reviewedOn?"当前没有需要复习的科目。":"暂未读到有效期末清单。",
      sources:r=>[["查看依据",r.source],["范围底稿",r.detailSource]]
        .filter(([,path])=>path && s.docs.some(d=>d.path===path))
        .map(([label,path])=>({label,open:()=>window.Work.doc(path).catch(e=>window.Work.toast(e.message))})),
      focus:preview?null:r=>sharedNotebook(null,{title:r.title,subjectKey:stationReview.key(r)})
        .catch(()=>window.Work.toast("专注状态暂不可用。")),
      status(r,actions){
        if(preview || !Number.isInteger(r.reviewRev))return;
        const b=document.createElement("button");
        Object.assign(b.dataset,{viewAction:"finalReview",viewId:r.id,term:r.term,revision:r.reviewRev});
        b.setAttribute("aria-pressed",String(!!r.reviewed));
        b.textContent=r.reviewed?"已复习 · 撤销":"标记已复习";
        actions.append(b);
      }
    });
    if(reviewTarget){
      reviewTarget="";
      main.querySelector('.section-filters [data-filter="exam"]')?.click();
      requestAnimationFrame(()=>{
        if(!host.isConnected)return;
        window.scrollTo(0,0);
        host.querySelector('.review-subject[aria-pressed=true]')?.focus({preventScroll:true});
      });
    }
  }
  function study(s){
    const records=learningRecords(s);
    const latest=records[0];
    // Derive evidence from registered sources, never a canned assessment or a guessed match.
    const sources=new Map(s.docs.map(d=>[d.path,d]));
    const checked=new Map();
    function collect(rows,group){
      for(const row of rows||[]){
        const path=row.source||row.path;
        const doc=sources.get(path);
        if(!doc||row.sourceAvailable===false)continue;
        if(!checked.has(path))checked.set(path,{doc,tags:new Set()});
        checked.get(path).tags.add(group);
      }
    }
    collect(records,"进度核对");
    collect(s.desktopDaily?.study,"学习建议");
    collect(s.plan?.items,"计划依据");
    collect(s.plan?.goals,"计划依据");
    const tagOptions=["全部",...new Set([...checked.values()].flatMap(r=>[...r.tags]))];
    if(!tagOptions.includes(ui.evidence))ui.evidence="全部";
    const evidence=[...checked.values()].filter(r=>ui.evidence==="全部"||r.tags.has(ui.evidence)).map(({doc,tags})=>
      `<button class="v-evidence" data-act="doc" data-path="${esc(doc.path)}"><span class="v-tag">${esc([...tags].join(" · "))}</span><strong>${esc(doc.title)}</strong><span>${esc(doc.summary||doc.path)}</span><small>${esc(doc.updated)} · 读原文</small></button>`).join("");
    const link=(label,path)=>sources.has(path)?docLink(label,path):"";
    const plan=s.plan||{};
    const planCard=(p,tag)=>`<article class="v-card v-subject"><small>${esc(tag)}</small><h3>${esc(p.title)}</h3><p>${esc(p.action)}</p>
      ${p.reason?`<p>${esc(p.reason)}</p>`:""}${p.source?window.Work.dailySource(p):`<small>${esc(p.sourceLabel)}</small>`}
      ${Number.isInteger(p.eventIndex)?`<button class="v-link" ${action("event",s.events[p.eventIndex]?recordKey(s.events[p.eventIndex],s.events):p.eventIndex)}>课表原始记录 ↗</button>`:""}</article>`;
    return `<div class="v-root">${pageTitle("学习中心",latest?`最近一次个人进度核对 · ${latest.updated}`:"近期个人学习进度")}
      ${dailyLearning(s)}
      <section class="v-section" data-scope="week">${heading("未来 7 天 · 建议草稿",plan.reviewSource?docLink("查看核对记录",plan.reviewSource):"")}
      <p class="v-note">${plan.fromDay&&plan.throughDay?esc(plan.fromDay)+" 至 "+esc(plan.throughDay)+"。":""}可按实际进度选做。</p><div class="v-subjects">${(plan.items||[]).map(p=>planCard(p,"下一步")).join("")||empty("暂无可用的课程、待办或学习资料。")}</div></section>
        <section class="v-section review-board" data-scope="exam"></section>
        <section class="v-section" data-scope="week">${heading("近期目标 · 草稿")}<div class="v-subjects">${(plan.goals||[]).map(p=>planCard(p,"预期成果")).join("")||empty("暂缺可核对的目标来源。")}</div></section>
      <section class="v-section" data-scope="work">${heading("学习证据",link("查看进度摘要",progressPath))}
      <div class="v-pills v-filters">${tagOptions.map(t=>`<button ${action("evidence",t)} aria-pressed="${ui.evidence===t}">${t}</button>`).join("")}</div>
      <div class="v-evidence-grid">${evidence||empty("此类核对记录暂无可读来源。")}</div></section>
      <section class="v-section" data-scope="work">${heading("科目进度",link("打开索引","wiki/index.md"))}<div class="v-subjects">${s.subjects.filter(r=>r.length>=4 && !["学期规划","近期计划","数学建模"].includes(r[0])).map(r=>`<article class="v-card v-subject"><small>${esc(r[3])}</small><h3>${esc(r[0])}</h3><b>${esc(r[1])}</b><p>${esc(r[2])}</p></article>`).join("")}</div></section>
      <section class="v-section" data-scope="work">${heading("最近 14 天的学习记录")}<div class="v-card v-list">${records.map(d=>docRow(d)).join("")||empty("最近 14 天暂无已核对记录。")}</div></section></div>`;
  }
  function club(s){
    const rows=s.activities;
    const card=a=>`<article class="v-card v-club"><small>${esc(a.group)} · ${esc(a.status)}</small>
      <h3><button class="record-title" ${action("dailyActivity",a.id||a.source)}>${esc(a.title)}</button></h3><b>${esc(activityTime(a))}</b><p>${esc(a.next)}</p>${a.wikiReview?window.Work.dailySource(a.wikiReview):src(a.source,a.sourceLabel)}</article>`;
    const groups=[...new Set(["成员提交截止","内部计划","正式通知",...rows.map(a=>a.category||"其他事项")])];
    const old=rows.filter(a=>a.archived);
    return `<div class="v-root">${pageTitle("电科协工作台","培训收件、部门筹备与赛事通知")}
      ${window.Work.dailyStamp(s)}${groups.map(g=>`<section class="v-section" data-scope="${esc(g)}">${heading(esc(g))}<div class="v-subjects">${rows.filter(a=>(a.category||"其他事项")===g&&!a.archived).map(card).join("")||empty("暂无已登记事项。")}</div></section>`).join("")}
      ${old.length?`<details data-scope="past"><summary>历史通知 · ${old.length}</summary><div class="v-subjects">${old.map(card).join("")}</div></details>`:""}</div>`;
  }
  let searchMatches=null, searchTimer, folder="";
  function results(s){
    const text=ui.query.toLocaleLowerCase().trim();
    if(!text)return stationNotes.folderView(s.docs,folder);
    const filtered=s.docs.filter(d=>!text||(searchMatches && searchMatches.has(d.path))||[d.title,d.path,d.summary].some(v=>String(v).toLocaleLowerCase().includes(text)));
    return `<div class="v-section-title"><h2>${text?"搜索结果":"最近更新"}</h2><small>${filtered.length} 篇</small></div>
      <div class="v-card v-list">${filtered.slice(0,ui.results).map(d=>docRow(d)).join("")||empty("没有匹配的笔记。")}</div>
      ${filtered.length>ui.results?`<button class="v-button v-more" ${action("more","")}>再显示 ${Math.min(30,filtered.length-ui.results)} 篇</button>`:""}`;
  }
  function knowledge(s){
    return `<div class="v-root">${pageTitle("知识库与同步",`本机索引 ${s.docs.length} 篇 · 待整理 ${s.inbox.length} 项`)}
      <section class="v-card v-index"><div><h2>本地知识库</h2></div><div><a class="v-button" href="/api/wiki-export" download="知行工作站-完整笔记.zxwiki">导出手机离线全文</a><a class="v-button" href="/api/wiki-image-pack" download="知行工作站-Wiki配图.zip">导出离线配图</a>${docLink("打开知识库索引","wiki/index.md")}<button class="v-button" data-act="project" data-id="wiki">Git 与项目状态 ${arrow}</button></div></section>
      ${(s.issues||[]).map(i=>`<p class="v-note v-note-warn">${esc(i)}</p>`).join("")}
      ${s.inbox.length?`<details class="v-card v-inbox"><summary>待整理（${s.inbox.length}）</summary><ul>${s.inbox.map(i=>`<li>${esc(i)}</li>`).join("")}</ul></details>`:""}
      <label class="v-search">${icon("search")}<input id="viewSearch" value="${esc(ui.query)}" placeholder="搜索标题、路径或笔记全文" aria-label="搜索笔记"></label>
      <div id="viewResults" class="v-section">${results(s)}</div></div>`;
  }
  function importForm(){
    window.Work.modal("导入日程",`<div class="v-dialog-view"><p>选择 UTF-8 CSV，检查日期、时间及冲突后导入。表头依次为</p>
      <code class="v-csv">日期,事项,类别,开始,结束,地点</code><p>日期填写 YYYY-MM-DD，起止时间填写 HH:MM。仅整理 2026-11-09 起的日程。修订已导入的场次时，可增加「事项编号」列并填写详情中显示的编号。</p>
      <input id="viewImport" type="file" accept=".csv,text/csv" aria-label="选择日程 CSV"><p class="v-import-msg" role="status" id="viewImportMsg"></p></div>`);
  }
  let pending=null;
  async function preview(file,current){
    pending=null;
    if(!file) return;
    if(file.size>400000) throw new Error("CSV 文件超过 400 KB。");
    const payload={name:file.name,original:await file.text()};
    if(!current())return;
    const rows=await window.Work.api("/api/import-preview",payload);
    if(!current())return;
    if(rows.some(r=>r.date<boundary)) throw new Error("文件含 11 月 9 日之前的记录，请先移除后重新导入。");
    pending={...payload,confirmation:rows[0]?.confirmation};
    window.Work.modal("核对导入日程",`<div class="v-dialog-view"><p>${esc(file.name)} · ${rows.length} 条</p>
      <div class="v-import-table">${rows.map(r=>`<div><b>${esc(({added:"新增",updated:"修订",unchanged:"无变化"})[r.importAction]||"日程")} · ${esc(r.date)}　${esc(r.title)}</b><span>${esc(period(r))} · ${esc(r.place)} · ${esc(r.kind)}</span>${(r.warnings||[]).map(w=>`<small>${esc(w)}</small>`).join("")}</div>`).join("")}</div>
      <button class="v-button" ${action("commitImport","")}>确认导入</button></div>`);
  }
  document.addEventListener("submit",async event=>{
    const form=event.target;if(form.id!=="taskForm")return;
    event.preventDefault();const btn=form.querySelector("button");
    if(btn.disabled||taskDraft.saving||composingFields.has(form.elements.taskTitle))return;
    taskDraft.saving=true;btn.disabled=true;
    try{
      const title=form.querySelector("#taskTitle").value.trim(),due=form.querySelector("#taskDue").value,edit=taskDraft.edit;
      const key=JSON.stringify([title,due]);
      if(taskDraft.key!==key){taskDraft.key=key;taskDraft.ident=crypto.randomUUID();}
      const res=await window.Work.api("/api/tasks",{action:"add",id:taskDraft.ident,title,due});
      taskDraft.key=null;
      if(taskDraft.edit===edit){
        taskDraft.title="";taskDraft.due="";
        const active=document.querySelector("#taskForm");
        if(active&&!composingFields.has(active.elements.taskTitle))active.reset();
      }
      window.Work.state().tasks=res.tasks;
      let status=res.warning?"待办已写入。"+res.warning:"";
      try{await window.Work.reload();}catch{window.Work.render();status=(status||"待办已写入。")+"列表刷新失败，请重试。";}
      const mode=document.querySelector("#dialog .task-list[data-tasks]")?.dataset.tasks;
      if(mode==="done"||mode==="late")status=status||"已添加待办，可在「全部」中查看。";
      if(status)window.Work.toast(status);
      paintTaskList();
      if(form.isConnected&&(document.activeElement===btn||document.activeElement===document.body))form.elements.taskTitle.focus();
    }catch(error){window.Work.toast(error.message);}finally{taskDraft.saving=false;btn.disabled=false;}
  });
  document.addEventListener("change",async event=>{
    const box=event.target;
    if(box.dataset.taskId){
      await writeTask({action:"set",id:box.dataset.taskId,done:box.checked,expectedRevision:Number(box.dataset.revision)},box);
      return;
    }
    if(event.target.id!=="viewImport")return;
    const current=window.Work.modalRequest();
    try{await preview(event.target.files[0],current);}
    catch(error){const node=document.querySelector("#viewImportMsg");if(current() && node)node.textContent=error.message;}
  });
  let composing=false, searchSerial=0;
  function refreshSearch(){
    const out=document.querySelector("#viewResults");
    if(out && !composing)out.innerHTML=results(window.Work.state());
  }
  function resumeSearch(){
    const field=document.querySelector("#viewSearch");
    if(field && ui.query.trim() && !searchMatches)searchInput({target:field});
  }
  function searchInput(event){
    if(event.target.id!=="viewSearch")return;
    if(event.isComposing || composing)return;
    const serial=++searchSerial;
    ui.query=event.target.value; ui.results=30;searchMatches=null;clearTimeout(searchTimer);
    const query=ui.query.trim();
    document.querySelector("#viewResults").innerHTML=results(window.Work.state());
    if(query)searchTimer=setTimeout(async()=>{
      try{
        const paths=await window.Work.api("/api/wiki-search?q="+encodeURIComponent(query));
        if(serial!==searchSerial || composing || !document.querySelector("#viewSearch"))return;
        searchMatches=new Set(paths);
        const out=document.querySelector("#viewResults");if(out)out.innerHTML=results(window.Work.state());
      }catch(e){if(serial===searchSerial && !composing && document.querySelector("#viewSearch"))window.Work.toast(e.message);}
    },140);
  }
  document.addEventListener("compositionstart",e=>{if(e.target.id==="viewSearch"){composing=true;clearTimeout(searchTimer);searchSerial++;}});
  document.addEventListener("compositionend",e=>{if(e.target.id==="viewSearch"){composing=false;searchInput(e);}});
  window.addEventListener("hashchange",()=>{composing=false;clearTimeout(searchTimer);searchSerial++;});
  document.addEventListener("input",searchInput);
  document.addEventListener("click",async event=>{
    const target=event.target.closest("#viewResults [data-folder]");
    if(target){
      const direction=target.dataset.folder.length>folder.length?1:-1;
      folder=target.dataset.folder;
      const out=document.querySelector("#viewResults");
      out.innerHTML=results(window.Work.state());
      out.querySelector("button")?.focus({preventScroll:true});
      stationMotion.scene(out,direction,"reader");
      return;
    }
    const button=event.target.closest("[data-view-action]");if(!button)return;
    const {viewAction:name,viewId:id}=button.dataset;
    const s=window.Work.state();
    if(name==="change"){const c=stationItems.changes(s).find(row=>String(row.seq)===id);if(c){window.Work.inbox.readOne(s,c);window.Work.render();changeDetail(c,s);}return;}
    if(name==="sharedNotebook"){try{await sharedNotebook();}catch(e){window.Work.toast("个人记录暂时不可用");}return;}
    if(name==="taskFocus"&&!readOnlyPreview()){
      const task=stationItems.lookup(s,"tasks",id);
      if(task)try{await sharedNotebook(null,{id:task.id,title:task.title});}catch{window.Work.toast("专注状态暂不可用。");}
      return;
    }
    if(name==="finalReview"){
      if(readOnlyPreview())return;
      const subject=s.finalsReview?.subjects.find(x=>x.id===id);
      if(!button.isConnected || !subject || !Number.isInteger(subject.reviewRev) ||
        button.dataset.term!==s.finalsReview.term || +button.dataset.revision!==subject.reviewRev)return;
      const term=s.finalsReview.term,key=term+"/"+id;
      if(reviewWrites.has(key))return;
      const op=retryableWrite(reviewIntents,key,{term,id,baseRev:subject.reviewRev,reviewed:button.getAttribute("aria-pressed")!=="true"});
      reviewWrites.add(key);
      button.disabled=true;
      try{
        await window.Work.api("/api/finals/review",op);
        reviewIntents.delete(key);
        const from=stationReview.fraction();
        await window.Work.reload();
        stationReview.feedback({term,id},from);
      }catch(error){
        if(error.status===409){reviewIntents.delete(key);try{await window.Work.reload();}catch{}}
        window.Work.toast(error.message);
      }finally{reviewWrites.delete(key);button.disabled=false;}
      return;
    }
    if(name==="readChanges"){window.Work.inbox.readAll(s);window.Work.render();return;}
    if(name==="allChanges"){window.Work.modal("最近变化",'<div class="desk-changes">'+changeList(stationItems.changes(s))+'</div>');return;}
    if(name==="record"||name==="editRecord"){
      if(name==="editRecord"&&readOnlyPreview())return;
      const domain=button.dataset.domain,item=stationItems.lookup(s,domain,id);
      if(item){if(name==="editRecord")editItem(domain,item);else openRecord(domain,item,s);}return;
    }
    if(name==="tasks"||name==="newTask"){
      if(readOnlyPreview())return;
      manageTasks();if(name==="newTask")document.querySelector("#taskTitle")?.focus();return;
    }
    if(name==="locate"){
      const row=stationItems.lookup(s,"events",id);
      if(row)locateCourse(row);else window.Work.toast("课程已变更，请重新核对。");return;
    }
    if(name==="homeDay"){selectDay(s,id,event.detail>0);return;}
    if(name==="homeWeek"){ui.week=monday(id);ui.calendarMode="week";window.Work.go("calendar");return;}
    if(name==="event"){const e=stationItems.lookup(s,"events",id)||s.events[Number(id)];if(e)eventDetails(e,s);return;}
    if(name==="dailyActivity"){const a=s.activities.find(x=>(x.id||x.source)===id);if(a)activityDetails(a);return;}
    if(name==="activity"){const a=s.activities.find(x=>x.id===id)||s.activities.find(x=>x.source===id);if(a)activityDetails(a);return;}
    if(name==="exams"){window.Work.modal("本周网课考试",`<div class="v-list">${unknownRows(unstated(s,lessonWeek(s,s.today)).filter(e=>e.kind.includes("考试")))}</div>`);return;}
    if(name==="currentWeek"){ui.week=monday(s.today);ui.calendarMode="week";window.Work.go("calendar");return;}
    if(name==="bellTimes"){
      const rows=(s.periodTimes||[]).map(([start,end],i)=>`<tr><th scope="row">第 ${i+1} 节</th><td>${esc(start)}</td><td>${esc(end)}</td></tr>`).join("");
      const source=s.sources?.bells;
      const reference=source?`<div class="v-sources">${src("bells",source.label)}</div>`:"";
      const schedule=rows?`<table class="bell-times"><thead><tr><th>节次</th><th>上课</th><th>下课</th></tr></thead><tbody>${rows}</tbody></table>`:"<p>暂无已登记的节次作息。</p>";
      window.Work.modal("节次作息",`<div class="v-dialog-view">${schedule}${reference}</div>`);
      return;
    }
    if(name==="week"){
      const old=ui.week||monday(s.today);
      ui.week=id;window.Work.render();
      if(id!==old)stationMotion.scene(document.querySelector("#weekBoard"),id>old?1:-1,"week");
      return;
    }
    if(name==="calendarMode" || name==="evidence"){
      if(ui[name]===id)return;
      stationMotion.switchGroup(button.closest(".v-pills"),()=>{
        const buttons=[...button.parentElement.querySelectorAll("button")];
        const direction=buttons.indexOf(button)-buttons.findIndex(b=>b.getAttribute("aria-pressed")==="true");
        ui[name]=id;window.Work.render();
        stationMotion.scene(document.querySelector(name==="calendarMode"?".v-cal-stack":".v-evidence-grid"),direction,"filter");
        return document.querySelector('#main [data-view-action="'+name+'"]')?.closest(".v-pills");
      });
      return;
    }
    if(name==="more"){ui.results+=30;document.querySelector("#viewResults").innerHTML=results(s);return;}
    if(name==="import"){importForm();return;}
    if(name==="commitImport"&&pending){
      button.disabled=true;
      try{
        const submitted=pending;
        const res=await window.Work.api("/api/import",submitted);
        if(pending===submitted)pending=null;
        if(button.isConnected)window.Work.close();
        await window.Work.reload();window.Work.toast(`已新增 ${res.added} 条，修订 ${res.updated||0} 条日程`);
      }catch(error){button.disabled=false;window.Work.toast(error.message);}
    }
  });
  document.addEventListener("keydown",event=>{
    const button=event.target.closest(".today-week button");
    if(!button||event.altKey||event.ctrlKey||event.metaKey||event.isComposing)return;
    const keys=["ArrowLeft","ArrowRight","Home","End"];
    if(!keys.includes(event.key))return;
    event.preventDefault();
    const day=button.dataset.viewId;
    const to=event.key==="Home"?monday(day):event.key==="End"?offset(monday(day),6):offset(day,event.key==="ArrowLeft"?-1:1);
    selectDay(window.Work.state(),to,false);
    document.querySelector(".today-week [aria-pressed=true]")?.focus({preventScroll:true});
  });
  window.Views = {openReview,reviewRows,mountReviews,refreshReading,refreshCourse,eventDetails,openRecord,sharedNotebook,manageTasks,locateCourse,diary:()=>"",home,calendar,mountCalendar,study,club,knowledge,refreshSearch,resumeSearch,traceChart};
})();
