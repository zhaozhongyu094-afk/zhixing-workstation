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
  const lessonWeek = (s, day) => Math.floor(daysBetween(s.semester, day) / 7) + 1;
  const isLab = e => e.kind.includes("实验");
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
  const editRecord=(domain,item)=>item.id&&Number.isInteger(item.revision)?'<button class="v-button" '+action('editRecord',item.id)+' data-domain="'+domain+'">修订安排</button>':'';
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
      (domain==="tasks"?'<button class="v-button" '+action("tasks","")+'>管理个人待办</button>':'')+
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
    form.onsubmit=async event=>{
      event.preventDefault();const button=form.querySelector('[type=submit]'),status=form.querySelector('.edit-status');
      const changes={};for(const [key] of fields){const value=form.elements[key].value.trim();if(value!==(item[key]||''))changes[key]=value;}
      if(!Object.keys(changes).length){status.textContent='内容没有变化。';return;}
      button.disabled=true;
      try{
        await window.Work.api('/api/records',{domain,id:item.id,expectedRevision:item.revision,expectedView:item.editToken,changes});
        await window.Work.reload();if(!form.isConnected)return;
        const state=window.Work.state(),latest=stationItems.lookup(state,domain,item.id);
        if(latest)openRecord(domain,latest,state);else window.Work.close();
        window.Work.toast('修订已保存。');
      }catch(e){status.textContent=e.message;button.disabled=false;}
    };
  }
  function eventDetails(e,s) {
    window.Work.modal(e.title,`<div class="v-dialog-view"><div class="v-label">${esc(e.kind)} · ${esc(e.status || "待核对")}</div>
      <dl>${detailRow("日期",`${e.date}（周${weekday(e.date)}）`)}${detailRow("时间",clockRange(e)||period(e))}
      ${e.slot?detailRow("节次",period(e)):""}${e.periods?detailRow("分节时间",e.periods.map(pair=>pair.join("–")).join("、")):""}
      ${e.id?detailRow("事项编号",e.id):""}${detailRow("地点",e.place || "待核对")}${e.teacher?detailRow("教师",e.teacher):""}
      ${!(e.source in s.sources)?"":detailRow("来源",s.sources[e.source].label)}${e.locator?detailRow("定位",e.locator):""}
      ${isLab(e)?detailRow("预习与报告","课表未列出截止时间"):""}</dl>
      ${(e.warnings||[]).map(w=>`<div class="v-warn">${icon("alert")}${esc(w)}</div>`).join("")}
      ${(e.transfers||[]).map(t=>`<div class="v-note">${icon("time")}${esc(t.first)}（${esc(t.origin)}）→ ${esc(t.second)}（${esc(t.destination)}），间隔 ${esc(t.minutes)} 分钟。</div>`).join("")}
      <div class="v-sources">${(e.sources||[e.source]).filter(id=>s.sources[id]).map(id=>src(id,s.sources[id].label)).join("")}${editRecord("events",e)}</div></div>`);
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
  function courseEntry(e,s){
    const room=(e.place || "地点待核").replace(/楼(?=[A-Za-z0-9])/g,"楼 ");
    return `<button class="journal-course" ${action("event",recordKey(e,s.events))}>
      <span class="journal-period"><b>${esc(clockRange(e)||period(e))}</b>${e.slot?`<small>${esc(period(e))}</small>`:""}</span>
      <span class="journal-course-body"><strong>${esc(e.title)}</strong><span class="journal-room">${icon("pin")}${esc(room)}</span>
      ${scheduleNotices(e)}</span></button>`;
  }
  function nextLab(s,clock){
    const lab=s.events.find(e=>isLab(e) && (e.date>s.today || (e.date===s.today && (!e.end || e.end>clock))));
    if(!lab)return empty("暂无已确定日期的后续实验。")+go("查看课表与实验","calendar");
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
    return rows.map(t=>`<label class="personal-task"><input type="checkbox" data-task-id="${esc(t.id)}" ${t.done?"checked":""}>
      <span>${esc(t.title)}</span>${t.due?`<time class="${!t.done&&t.due<today?"late":""}" datetime="${esc(t.due)}">${t.due<today&&!t.done?"已逾期 · ":""}${esc(short(t.due))}</time>`:""}</label>`).join("");
  }
  async function sharedNotebook(snapshot){
    if(!snapshot){
      const current=window.Work.modalRequest();
      try{snapshot=await window.Work.api("/api/workspace/show",{});}
      catch(error){if(current())throw error;return;}
      if(!current())return;
    }
    const rows=snapshot.entries;
    let focus=rows.find(r=>r.id==="focus");
    let session=focus?.text?JSON.parse(focus.text):{until:0,duration:1500,focusCount:0,finished:false};
    const notes=rows.filter(r=>r.id.startsWith("note:") && r.text!=null).reverse();
    window.Work.modal("随手记与专注",'<form class="task-form" id="shared-note"><label>随手记<input required maxlength="240" name="title"></label><button class="v-button">保存</button></form><div id="shared-list" class="task-list"></div>'+
      '<h3>专注</h3><p id="shared-clock"></p><button class="v-button" id="shared-timer"></button><p id="shared-feedback" role="status"></p>');
    const form=document.querySelector("#shared-note"),list=document.querySelector("#shared-list"),feedback=document.querySelector("#shared-feedback");
    const timer=document.querySelector("#shared-timer"),out=document.querySelector("#shared-clock");
    const dirty=new Set(),attempts=new WeakMap();
    let saving=0,polling=false,ticks=0;
    function updateClock(){
      const remaining=session.until-Date.now();
      out.textContent=remaining>0?new Date(remaining).toISOString().slice(14,19):session.until>0||session.finished?"已结束":"待开始";
      timer.textContent=remaining>0?"结束专注":"开始 25 分钟";
    }
    async function save(button,id,value,rev,onSaved){
      if(button.disabled)return;
      const text=JSON.stringify(value),last=attempts.get(button);
      const op=last?.itemId===id && last.text===text && last.baseRev===rev ? last :
        {schemaVersion:1,date:"workspace",type:"work.set",itemId:id,opId:crypto.randomUUID(),baseRev:rev,text};
      attempts.set(button,op);button.disabled=true;saving++;
      try{
        const result=await window.Work.api("/api/workspace/apply",op);
        if(!form.isConnected)return;
        if(result.status==="applied"){
          onSaved(result.current);attempts.delete(button);feedback.textContent="已保存。";
        }else{
          feedback.textContent=result.status==="conflict"?"另一端已修改，此次编辑未覆盖。可复制当前输入后重新打开核对。":"未能保存，请核对内容。";
        }
      }catch(e){feedback.textContent="未能保存，可保留输入重试。";}
      finally{button.disabled=false;saving--;}
    }
    function showNote(row,prepend=false){
      let n=JSON.parse(row.text);
      const line=document.createElement("div"),check=document.createElement("input"),field=document.createElement("input"),button=document.createElement("button");
      check.type="checkbox";check.checked=n.done;check.setAttribute("aria-label","已完成");
      field.value=n.title;field.maxLength=500;field.setAttribute("aria-label","记录内容");
      button.textContent="保存修改";button.className="v-button";
      button.onclick=()=>{
        const value={...n,title:field.value.trim(),done:check.checked};
        if(value.title)save(button,row.id,value,row.rev,current=>{
          row=current;n=JSON.parse(current.text);
          if(field.value.trim()===n.title && check.checked===n.done)dirty.delete(line);
        });
      };
      line.oninput=()=>dirty.add(line);
      line.append(check,field,button);
      if(n.itemTitle){const ref=document.createElement("small");ref.textContent="关联 · "+n.itemTitle;line.append(ref);}
      if(prepend)list.prepend(line);else list.append(line);
    }
    let newId="note:"+crypto.randomUUID();
    form.oninput=()=>dirty.add(form);
    form.onsubmit=e=>{
      e.preventDefault();
      const field=form.elements.title,title=field.value.trim();
      if(!title)return;
      save(form.querySelector("button"),newId,{title,done:false,due:"",focusDay:""},0,current=>{
        if(!list.children.length)list.textContent="";
        showNote(current,true);newId="note:"+crypto.randomUUID();
        if(field.value.trim()===title){field.value="";dirty.delete(form);}
      });
    };
    if(!notes.length)list.textContent="尚无随手记。";
    notes.forEach(row=>showNote(row));
    timer.onclick=()=>save(timer,"focus",{until:session.until>Date.now()?0:Date.now()+1500000,duration:1500,focusCount:session.focusCount+(session.until>0&&session.until<=Date.now()?1:0),finished:false},focus?.rev||0,current=>{
      focus=current;session=JSON.parse(current.text);updateClock();
    });
    updateClock();
    const previous=JSON.stringify(rows.map(r=>[r.id,r.rev]));
    const busy=()=>saving || dirty.size || form.contains(document.activeElement) || list.contains(document.activeElement) || document.activeElement===timer;
    const interval=setInterval(async()=>{
      if(!form.isConnected){clearInterval(interval);return;}
      updateClock();
      if(++ticks%15 || polling || busy() || document.hidden)return;
      polling=true;
      try{
        const next=await window.Work.api("/api/workspace/show",{});
        if(form.isConnected && !busy() && JSON.stringify(next.entries.map(r=>[r.id,r.rev]))!==previous)await sharedNotebook(next);
      }catch(e){if(form.isConnected)feedback.textContent="暂时无法刷新，稍后重试。";}
      finally{polling=false;}
    },1000);
  }
  function manageTasks(){
    const state=window.Work.state(),tasks=state.tasks||[];
    window.Work.modal("个人待办",`<form id="taskForm" class="task-form"><label for="taskTitle">事项名称</label>
      <input id="taskTitle" maxlength="120" required autocomplete="off" placeholder="例如：补完实验预习">
      <label for="taskDue">截止日期（选填）</label><input id="taskDue" type="date">
      <button class="base-button solid">添加待办</button></form><div class="task-list">${taskRows(tasks,state.today)}</div>`);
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
    return `<section class="v-section daily-learning">${heading(title,showCenter?go("学习中心","study"):"")}${window.Work.dailyStamp(s,status)}
      ${cards?`<div class="daily-cards">${cards}</div>`:""}</section>`;
  }
  function home(s){
    const today=s.today, week=lessonWeek(s,today);
    const stamp=new Date(Date.now()+8*3600000).toISOString();
    const clock=stamp.startsWith(today)?stamp.slice(11,16):(s.checked?.startsWith(today)?s.checked.slice(11,16):"00:00");
    const courses=s.events.filter(e=>e.date===today);
    const activeProjects=s.projects.filter(p=>p.wikiReview?.status!=="archived");
    const defaultProject=activeProjects.find(p=>p.id==="sea")||activeProjects[0];
    let lastProject;
    try{lastProject=localStorage.getItem("journal.lastProject");}catch{}
    const featured=activeProjects.find(p=>p.id===lastProject)||defaultProject;
    const mainChat=featured?.chats?.find(c=>c.main);
    const next=stationItems.next(s,today,clock);
    const upcoming=next && next.date===today && next.start<=clock;
    const pending=(s.tasks||[]).filter(t=>!t.done).sort((a,b)=>(a.due||'9999').localeCompare(b.due||'9999'));
    const top=pending[0];
    const nextCard=next?`<button class="desk-next" ${action('event',recordKey(next,s.events))}>
      <station-lens aria-hidden="true"></station-lens><span class="desk-kicker">${upcoming?'正在上课':'下一节'} · ${next.date===today?'今天':short(next.date)+' 周'+weekday(next.date)} · ${esc(next.kind)}</span>
      <span class="desk-clock">${esc(clockRange(next))}</span><strong>${esc(next.title)}</strong>
      <span class="desk-place">${icon('pin')}${esc(next.place||'地点待核')}</span></button>`:
      '<section class="desk-next"><station-lens aria-hidden="true"></station-lens><p class="desk-kicker">下一节</p><strong>暂无已排课程或实验</strong>'+go('查看课表','calendar')+'</section>';
    const focusCard=`<section class="desk-focus"><div class="journal-section-head"><h2>今日重点</h2><button class="v-link" ${action("tasks","")}>＋ 记待办</button></div>
      ${top?`<button class="desk-focus-link" ${action('record',top.id)} data-domain="tasks"><strong>${esc(top.title)}</strong>
      <span>${top.due?esc(top.due)+' 截止':'未设截止日期'}</span></button>`:'<p class="desk-empty">暂无未完成的个人待办。</p>'}</section>`;
    return `<div class="v-root v-home">
      <div class="journal-date">
        <h1 aria-label="${esc(full(today))} 星期${weekday(today)}"><span class="date-number">${Number(today.slice(5,7))}</span><span>月</span><span class="date-number date-circle">${Number(today.slice(8))}</span><span>日</span><span class="date-weekday">星期${weekday(today)}</span></h1>
        <button class="journal-week" ${action("currentWeek","")} title="查看本周课表">${week>=1&&week<=17?`第 ${week} 教学周`:"查看本周课表"}</button>
      </div>
      <div class="desk-lead" data-next="${esc(next?(next.date+next.start+Number(upcoming)):"")}">${nextCard}${focusCard}${dailyLearning(s,true)}</div>
      <div class="journal-columns">
        <div class="journal-main">
          <section><h2>今日课程</h2><div class="journal-agenda">${courses.map(e=>courseEntry(e,s)).join("")||empty("今天暂无已登记的课程或实验。")}</div></section>
          <section class="journal-project"><div class="journal-section-head"><h2>继续项目</h2>${go("全部项目","projects")}</div>${featured?`<div class="journal-feature">${featured.id==="sea"?'<span class="journal-wave" aria-hidden="true"></span>':`<span class="journal-symbol" aria-hidden="true">${window.Work.icon(({ris:"layers",inc:"chip",wiki:"book",loop:"wave"})[featured.id]||"folder")}</span>`}<strong>${esc(featured.name)}</strong><button class="journal-open" data-act="project" data-id="${esc(featured.id)}">打开项目</button></div>
            ${mainChat?`<button class="v-link" data-act="continue" data-id="${esc(featured.id)}">${mainChat.issue?"重新绑定":"继续主要对话"} ↗</button>`:""}`:go("项目中心","projects")}</section>
        </div>
        <aside class="journal-side"><section><button class="v-button" ${action("sharedNotebook","")}>随手记与专注</button></section>${recentChanges(s)}
          ${pending.length>1?`<section><div class="journal-section-head"><h2>其他待办</h2><button class="v-link" ${action("tasks","")}>管理待办</button></div>
          <div class="task-list">${taskRows(pending.slice(1,4),today)}</div></section>`:""}
          <section><h2>协会与课程提醒</h2>${weeklyReminders(s,clock)}</section>
          ${next&&isLab(next)?"":`<section><h2>下一场实验</h2>${nextLab(s,clock)}</section>`}</aside>
      </div>
      <section class="journal-more v-section">${heading("最近学习记录")}<div class="v-list">${recentLearning(s)||empty("暂无本周起的学习记录。")}</div></section>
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
  }
  function finalsSection(review){
    const rows=review?.subjects||[];
    const note=[review?.issue,review?.reviewedOn?"最近有效核对 "+review.reviewedOn:"尚无有效期末包"].filter(Boolean).join(" · ");
    const cards=rows.map(r=>{
      const exam=[r.examDate,r.examTime,r.examEnd?"至 "+r.examEnd:"",r.place].filter(Boolean).join(" ");
      return '<article class="v-card v-subject" data-finals-subject="'+esc(r.id)+'"><small>'+esc(r.kind)+'</small><h3>'+esc(r.title)+'</h3>'+
        '<p>'+esc(r.action)+'</p><p>考核安排 · '+esc(exam||"待核")+'</p>'+
        (r.reviewDate?'<p>建议复习日 · '+esc(r.reviewDate)+'</p>':'')+
        (r.scope.length?'<details><summary>范围与要求</summary><ul>'+r.scope.map(x=>'<li>'+esc(x)+'</li>').join("")+'</ul></details>':'')+
        '<div class="v-sources">'+docLink("Wiki 来源",r.source)+(r.detailSource?docLink("范围底稿",r.detailSource):"")+
        (r.templateUrl?'<a class="v-link" target="_blank" rel="noopener noreferrer" href="'+esc(r.templateUrl)+'">老师原模板 ↗</a>':"")+'</div>'+
        '<button class="v-button" '+action("finalReview",r.id)+' aria-pressed="'+Boolean(r.reviewed)+'">'+(r.reviewed?"已复习 · 撤销":"标记已复习")+'</button></article>';
    });
    return '<section class="v-section">'+heading("期末复习 · 全科")+'<p class="v-note">'+esc(note)+'</p><div class="v-subjects">'+
      (cards.join("")||empty(review?.reviewedOn?"这份期末清单没有活跃科目。":"暂未读到有效期末清单。"))+'</div></section>';
  }
  function study(s){
    const records=learningRecords(s);
    const latest=records[0];
    const tagOptions=["全部","资料或讨论","本人练习","自我评价","已验证"];
    const anchors=[
      ["已验证","MATLAB · 采样与频率","每周期 100 个采样点及 3、8 Hz 的振动次数两题已核对。","2026-11-12"],
      ["本人练习","电路 · 运放实验排查","本人报告测量异常，并讨论接线、引脚和测试点；最终结果待核。","2026-11-12"],
      ["资料或讨论","信号处理 · FFT 频谱","已讨论频谱与横轴显示范围，独立脚本和频谱图待核。","2026-11-12"],
      ["自我评价","数电 · 补码理解","本人自评基本理解，愿意继续学新内容。","2026-11-09"]
    ];
    const evidence=anchors.filter(a=>ui.evidence==="全部"||ui.evidence===a[0]).map(([tag,title,summary,dt])=>{
      const note=records.find(d=>d.path.includes(dt));
      if(!note) return "";
      return `<button class="v-evidence" data-act="doc" data-path="${esc(note.path)}"><span class="v-tag ${tag==="已验证"?"v-teal":""}">${tag}</span><strong>${title}</strong><span>${summary}</span><small>${short(dt)} · 核对记录 ${arrow}</small></button>`;
    }).join("");
    const plan=s.plan||{};
    const planCard=(p,tag)=>`<article class="v-card v-subject"><small>${esc(tag)}</small><h3>${esc(p.title)}</h3><p>${esc(p.action)}</p>
      ${p.reason?`<p>${esc(p.reason)}</p>`:""}${p.source?window.Work.dailySource(p):`<small>${esc(p.sourceLabel)}</small>`}
      ${Number.isInteger(p.eventIndex)?`<button class="v-link" ${action("event",s.events[p.eventIndex]?recordKey(s.events[p.eventIndex],s.events):p.eventIndex)}>课表原始记录 ↗</button>`:""}</article>`;
    return `<div class="v-root">${pageTitle("学习中心",latest?`最近一次个人进度核对 · ${latest.updated}`:"近期个人学习进度")}
      ${dailyLearning(s)}
      <section class="v-section">${heading("未来 7 天 · 建议草稿",plan.reviewSource?docLink("查看核对记录",plan.reviewSource):"")}
      <p class="v-note">${esc(plan.fromDay)} 至 ${esc(plan.throughDay)}。可按实际进度选做。</p><div class="v-subjects">${(plan.items||[]).map(p=>planCard(p,"下一步")).join("")||empty("暂无可用的课程、待办或学习资料。")}</div></section>
        ${finalsSection(s.finalsReview)}
        <section class="v-section">${heading("近期目标 · 草稿")}<div class="v-subjects">${(plan.goals||[]).map(p=>planCard(p,"预期成果")).join("")||empty("暂缺可核对的目标来源。")}</div></section>
      <section class="v-section">${heading("学习证据",docLink("查看进度摘要",progressPath))}
      <div class="v-pills v-filters">${tagOptions.map(t=>`<button ${action("evidence",t)} aria-pressed="${ui.evidence===t}">${t}</button>`).join("")}</div>
      <div class="v-evidence-grid">${evidence||empty("此类核对记录暂无可读来源。")}</div></section>
      <section class="v-section">${heading("科目进度",docLink("打开索引","wiki/index.md"))}<div class="v-subjects">${s.subjects.filter(r=>r.length>=4 && !["学期规划","近期计划","数学建模"].includes(r[0])).map(r=>`<article class="v-card v-subject"><small>${esc(r[3])}</small><h3>${esc(r[0])}</h3><b>${esc(r[1])}</b><p>${esc(r[2])}</p></article>`).join("")}</div></section>
      <section class="v-section">${heading("最近 14 天的学习记录")}<div class="v-card v-list">${records.map(d=>docRow(d)).join("")||empty("最近 14 天暂无已核对记录。")}</div></section></div>`;
  }
  function club(s){
    const rows=s.activities;
    const card=a=>`<article class="v-card v-club"><small>${esc(a.group)} · ${esc(a.status)}</small>
      <h3><button class="record-title" ${action("dailyActivity",a.id||a.source)}>${esc(a.title)}</button></h3><b>${esc(activityTime(a))}</b><p>${esc(a.next)}</p>${a.wikiReview?window.Work.dailySource(a.wikiReview):src(a.source,a.sourceLabel)}</article>`;
    const groups=["成员提交截止","内部计划","正式通知"];
    const old=rows.filter(a=>a.archived);
    return `<div class="v-root">${pageTitle("电科协工作台","培训收件、部门筹备与赛事通知")}
      ${window.Work.dailyStamp(s)}${groups.map(g=>`<section class="v-section">${heading(g)}<div class="v-subjects">${rows.filter(a=>a.category===g&&!a.archived).map(card).join("")||empty("暂无已登记事项。")}</div></section>`).join("")}
      ${old.length?`<details><summary>历史通知 · ${old.length}</summary><div class="v-subjects">${old.map(card).join("")}</div></details>`:""}</div>`;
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
      <section class="v-card v-index"><div><h2>my-wiki</h2><small>F:\\my-wiki</small></div><div><a class="v-button" href="/api/wiki-export" download="知行工作站-完整笔记.zxwiki">导出手机离线全文</a><a class="v-button" href="/api/wiki-image-pack" download="知行工作站-Wiki配图.zip">导出离线配图</a>${docLink("打开知识库索引","wiki/index.md")}<button class="v-button" data-act="project" data-id="wiki">Git 与项目状态 ${arrow}</button></div></section>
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
    event.preventDefault();const btn=form.querySelector("button");if(btn.disabled)return;
    btn.disabled=true;
    try{
      const title=form.querySelector("#taskTitle").value.trim(),due=form.querySelector("#taskDue").value;
      const key=JSON.stringify([title,due]);
      if(form.dataset.key!==key){form.dataset.key=key;form.dataset.ident=crypto.randomUUID();}
      const res=await window.Work.api("/api/tasks",{action:"add",id:form.dataset.ident,title,due});
      window.Work.state().tasks=res.tasks;await window.Work.reload();
      if(form.isConnected){
        const field=form.querySelector("#taskTitle"),date=form.querySelector("#taskDue");
        if(field.value.trim()===title && date.value===due){form.reset();delete form.dataset.key;}
        form.nextElementSibling.innerHTML=taskRows(window.Work.state().tasks,window.Work.state().today);
        if(document.activeElement===btn || document.activeElement===document.body)field.focus();
      }
    }catch(error){window.Work.toast(error.message);}finally{btn.disabled=false;}
  });
  document.addEventListener("change",async event=>{
    const box=event.target;
    if(box.dataset.taskId){
      const done=box.checked,id=box.dataset.taskId;box.disabled=true;
      try{
        const res=await window.Work.api("/api/tasks",{action:"set",id,done});
        window.Work.state().tasks=res.tasks;await window.Work.reload();
        if(box.isConnected){
          const list=box.closest(".task-list");
          const refocus=document.activeElement===box || document.activeElement===document.body;
          if(list){list.innerHTML=taskRows(window.Work.state().tasks,window.Work.state().today);
            if(refocus)list.querySelector('[data-task-id="'+CSS.escape(id)+'"]')?.focus({preventScroll:true});}
        }
        else window.Work.toast(done?"待办已完成":"待办已恢复");
      }catch(error){box.checked=!done;window.Work.toast(error.message);}finally{box.disabled=false;}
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
    if(target){folder=target.dataset.folder;const out=document.querySelector("#viewResults");out.innerHTML=results(window.Work.state());out.querySelector("button")?.focus({preventScroll:true});return;}
    const button=event.target.closest("[data-view-action]");if(!button)return;
    const {viewAction:name,viewId:id}=button.dataset;
    const s=window.Work.state();
    if(name==="change"){const c=stationItems.changes(s).find(row=>String(row.seq)===id);if(c){window.Work.inbox.readOne(s,c);window.Work.render();changeDetail(c,s);}return;}
    if(name==="sharedNotebook"){try{await sharedNotebook();}catch(e){window.Work.toast("个人记录暂时不可用");}return;}
    if(name==="finalReview"){
      button.disabled=true;
      try{
        await window.Work.api("/api/finals/review",{term:s.finalsReview.term,id,baseRev:s.finalsReview.subjects.find(x=>x.id===id).reviewRev,reviewed:button.getAttribute("aria-pressed")!=="true"});
        await window.Work.reload();
      }catch(error){button.disabled=false;window.Work.toast(error.message);}
      return;
    }
    if(name==="readChanges"){window.Work.inbox.readAll(s);window.Work.render();return;}
    if(name==="allChanges"){window.Work.modal("最近变化",'<div class="desk-changes">'+changeList(stationItems.changes(s))+'</div>');return;}
    if(name==="record"||name==="editRecord"){
      const domain=button.dataset.domain,item=stationItems.lookup(s,domain,id);
      if(item){if(name==="editRecord")editItem(domain,item);else openRecord(domain,item,s);}return;
    }
    if(name==="tasks"){manageTasks();return;}
    if(name==="event"){const e=stationItems.lookup(s,"events",id)||s.events[Number(id)];if(e)eventDetails(e,s);return;}
    if(name==="dailyActivity"){const a=s.activities.find(x=>x.id===id);if(a)activityDetails(a);return;}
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
    if(name==="week"){ui.week=id;window.Work.render();return;}
    if(name==="calendarMode"){ui.calendarMode=id;window.Work.render();return;}
    if(name==="evidence"){ui.evidence=id;window.Work.render();return;}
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
  window.Views = {diary:()=>"",home,calendar,mountCalendar,study,club,knowledge,refreshSearch,resumeSearch,traceChart};
})();
