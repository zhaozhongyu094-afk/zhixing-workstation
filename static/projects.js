(function initProjectCenter() {
  "use strict";
  const work = () => window.Work;
  const esc = value => work().esc(String(value ?? ""));
  const project = id => work().state().projects.find(item => item.id === id);
  const primary = p => p.chats.find(chat => chat.main);
  const themes = {sea:"ocean",ris:"iris",inc:"amber",wiki:"moss",loop:"blue"};
  const icons = {
    sea:'<path d="M2 8q3-4 6 0t6 0 6 0 4 0M2 13q3-4 6 0t6 0 6 0 4 0M2 18q3-4 6 0t6 0 6 0 4 0"/>',
    ris:'<path d="m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5"/>',
    inc:'<path d="M9 14.5V6a3 3 0 0 1 6 0v8.5a5 5 0 1 1-6 0Zm3-6v8m5-10h3m-3 4h2"/><circle cx="12" cy="18" r="1"/>',
    wiki:'<path d="M3 4.5c3-.5 6 0 9 2 3-2 6-2.5 9-2V18c-3-.5-6 0-9 2-3-2-6-2.5-9-2V4.5ZM12 6.5V20"/>',
    loop:'<path d="M2 12h4l3-7 4 14 3-7h6"/>',
    chat:'<path d="M5 4h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-7l-6 4v-4H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z"/>',
    branch:'<circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="6" r="2"/><path d="M6 7v10m12-9a9 9 0 0 1-9 9H6"/>',
    folder:'<path d="M3 7V5a1 1 0 0 1 1-1h6l2 3h8a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7Z"/>',
    arrow:'<path d="M4 12h15m-6-6 6 6-6 6"/>',
    plus:'<path d="M12 4v16M4 12h16"/>',
    link:'<path d="M9 15 15 9m-5-2 2-2a5 5 0 0 1 7 7l-2 2m-3 3-2 2a5 5 0 0 1-7-7l2-2"/>'
  };
  const icon = name => `<svg class="pj-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${icons[name] || icons.folder}</svg>`;
  const stamp = time => time ? String(time).replace("T"," ").slice(0,16) : "";
  const mark = p => `<span class="pj-mark pj-${themes[p.id] || 'moss'}">${icon(p.id)}</span>`;
  const action = (act, p, label, className="", glyph="") =>
    `<button type="button" class="pj-btn ${className}" data-act="${act}" data-id="${esc(p.id)}">${glyph ? icon(glyph):""}${label}</button>`;
  const localAction = (act, p, label, extra="") =>
    `<button type="button" class="pj-btn" data-pj="${act}" data-project="${esc(p.id)}" ${extra}>${label}</button>`;

  function entryButtons(p) {
    return `<div class="pj-actions">
      ${action("continue",p,"继续主要对话","pj-primary","chat")}
      ${action("manage",p,"查看关联对话")}
      ${action("start",p,"新建 Codex 对话","","plus")}</div>`;
  }

  function chatLabel(p) {
    const chat = primary(p);
    if (!chat) return p.chats.length ? "待选择主要对话" : "尚未绑定主要对话";
    return chat.issue ? "主要对话需要重新绑定" : `主要对话 · ${chat.title}`;
  }

  function card(p) {
    if(p.wikiOnly)return `<article class="pj-card" data-daily-project="${esc(p.id)}"><div class="pj-heading">${mark(p)}<h2>${esc(p.name)}</h2></div>
      <p>${esc(p.phase)} · ${esc(p.description)}</p><div class="pj-next"><span>下一步</span><p>${esc(p.next)}</p></div>${work().dailySource(p.wikiReview)}</article>`;
    const git = p.git;
    return `<article class="pj-card">
      <div class="pj-heading">${mark(p)}<div><span class="pj-field">${esc(p.field)}</span>
      <h2><button class="pj-name" data-act="project" data-id="${esc(p.id)}">${esc(p.name)}</button></h2></div>
      <button class="pj-more" data-act="project" data-id="${esc(p.id)}" aria-label="查看${esc(p.name)}详情">${icon("arrow")}</button></div>
      <p class="pj-phase">${esc(p.phase)}${p.wikiReview?" · "+esc(p.description):""}</p>
      <div class="pj-next"><span>下一步</span><p>${esc(p.next)}</p></div>
      <div class="pj-gitline">${icon(git.error?"folder":"branch")}<span>${esc(git.error || `${git.branch} · ${git.changes ? `${git.changes} 项修改` : "工作区干净"}`)}</span><time>${esc(p.date)}</time></div>
      <div class="pj-bound" title="${esc(chatLabel(p))}">${icon("link")}<span>${esc(chatLabel(p))}</span></div>
      ${p.wikiReview?work().dailySource(p.wikiReview):""}${entryButtons(p)}</article>`;
  }

  function page(state) {
    const active=state.projects.filter(p=>p.wikiReview?.status!=="archived");
    const history=state.projects.filter(p=>p.wikiReview?.status==="archived");
    return `<div class="pj-center"><div class="pj-pagehead"><div><h1>项目中心</h1><p>从项目记录、代码目录或上次的 Codex 对话继续。</p></div><span>${active.length} 个当前项目</span></div>
      ${work().dailyStamp(state)}<div class="pj-grid" data-scope="active">${active.map(card).join("")||"<p>暂无当前项目。</p>"}</div>
      ${history.length?'<details class="v-card" data-scope="past"><summary>历史项目 · '+history.length+'</summary><div class="pj-grid">'+history.map(card).join("")+'</div></details>':""}</div>`;
  }

  function gitDetail(p) {
    const g=p.git;
    if (g.error) return `<p class="pj-note">${esc(g.error)}</p>`;
    const check=p.remoteCheck;
    const status=check ? `${check.state} · ${stamp(check.checked)}` : (g.ref ? "尚未核实远端" : (g.remote ? "当前分支没有配置跟踪分支" : "尚未配置远端"));
    return `<dl class="pj-dl"><dt>本地分支</dt><dd>${esc(g.branch)}</dd><dt>工作区</dt><dd>${g.changes ? `${esc(g.changes)} 项待提交修改` : "工作区干净"}</dd>
      ${g.conflicts?.length ? `<dt>合并冲突</dt><dd class="pj-alert">${g.conflicts.map(esc).join("、")}</dd>` : ""}
      <dt>最近提交</dt><dd><code>${esc(g.sha.slice(0,8))}</code> ${esc(g.commit)}</dd>
      <dt>远端状态</dt><dd>${esc(status)}</dd><dt>本机检查</dt><dd>${esc(stamp(g.checked))}</dd></dl>
      <div class="pj-actions">${g.github ? `<a class="pj-btn" href="${esc(g.github)}" target="_blank" rel="noopener noreferrer">GitHub 仓库 ${icon("arrow")}</a>` : ""}
      ${g.ref ? localAction("check",p,"核实远端状态") : ""}</div>`;
  }

  function open(id) {
    const p=project(id);
    if (!p) return work().toast("项目未登记。");
    let refreshHome=false;
    try{
      if(localStorage.getItem("journal.lastProject")!==id){
        localStorage.setItem("journal.lastProject",id);
        refreshHome=!location.hash||location.hash==="#home";
      }
    }catch{}
    if(p.wikiOnly)work().modal(p.name,card(p));
    else work().modal(p.name, `<div class="pj-detail" data-project-detail="${esc(id)}">
      <div class="pj-detail-heading">${mark(p)}<div><span class="pj-field">${esc(p.field)}</span><p>${esc(p.phase)}</p></div></div>
      <p class="pj-description">${esc(p.description)}</p><div class="pj-next"><span>下一步</span><p>${esc(p.next)}</p></div>
      ${p.wikiReview?work().dailySource(p.wikiReview):""}<section><h3>项目资料</h3><p class="pj-note">记录日期 ${esc(p.date || "未登记")}</p><code class="pj-path">${esc(p.path)}</code>
      <div class="pj-actions">${localAction("folder",p,"本地目录")}${localAction("entry",p,"工程资料")}
      <button type="button" class="pj-btn" data-act="doc" data-path="${esc(p.note)}">wiki 原文</button></div></section>
      <section><h3>Codex 对话</h3><p class="pj-note">${esc(chatLabel(p))}</p>${entryButtons(p)}</section>
      <section><h3>Git 状态</h3>${gitDetail(p)}</section>${p.id==="sea"?window.Views.traceChart(work().state().trace):""}</div>`);
    if(refreshHome)work().render();
  }

  function boundRow(p, chat) {
    const id=`data-chat="${esc(chat.id)}"`;
    return `<li><div class="pj-chat-meta"><strong>${esc(chat.title)}</strong>${chat.main ? '<b class="pj-main-tag">主要</b>':""}${chat.tag?`<span class="pj-tag">${esc(chat.tag)}</span>`:""}</div>
      <div class="pj-chat-sub">${chat.issue?`<span class="pj-alert">${esc(chat.issue)}</span> · `:""}${chat.last_open ? `上次唤起 ${esc(stamp(chat.last_open))} · `:""}<code>${esc(chat.id.slice(-8))}</code></div>
      <div class="pj-actions">${chat.issue ? "" : localAction("resume",p,"打开",id)}
      ${!chat.main && !chat.issue ? localAction("promote",p,"设为主要对话",id) : ""}
      ${localAction("remove",p,"解除关联",id)}</div></li>`;
  }

  // Retain unfinished bindings in this window only, scoped to the owning project.
  const bindingDrafts=new Map(), savingBindings=new Set();
  function remember(form){
    const f=form.elements;
    bindingDrafts.set(form.dataset.pjForm,{
      mode:f.candidate.disabled?"paste":"select",candidate:f.candidate.value,
      link:f.link.value,tag:f.tag.value,main:!!f.main?.checked
    });
  }

  async function manage(id) {
    const p=project(id);
    if (!p) return work().toast("项目未登记。");
    const bound=p.chats;
    work().modal(`${p.name} · 关联对话`, `<div class="pj-manage" data-manage-project="${esc(p.id)}">
      <code class="pj-path">${esc(p.path)}</code>
      ${bound.length ? `<h3>已关联的对话</h3><ul class="pj-list">${bound.map(c=>boundRow(p,c)).join("")}</ul>` : '<p class="pj-note">选定第一条后，项目卡片的“继续主要对话”就会打开它。</p>'}
      <form class="pj-bind" data-pj-form="${esc(id)}"><h3>绑定已有对话</h3>
      <div class="pj-tabs" role="group" aria-label="绑定方式">
        <button type="button" data-pj="mode" data-mode="select" aria-pressed="true">从项目选择</button>
        <button type="button" data-pj="mode" data-mode="paste" aria-pressed="false">粘贴深链</button></div>
      <label data-pj-panel="select">该目录下的 Codex 对话<select name="candidate" required><option value="">读取中…</option></select></label>
      <label data-pj-panel="paste" hidden>Codex 本地对话链接或 ID<input name="link" disabled placeholder="codex://threads/…" autocomplete="off" spellcheck="false"></label>
      <label>标签（可选）<input name="tag" maxlength="32" placeholder="例如　开发、排错、资料整理" autocomplete="off"></label>
      ${bound.length ? '<label class="pj-check"><input type="checkbox" name="main">设为主要对话</label>' : ""}
      <p class="pj-feedback" aria-live="polite"></p><button type="submit" class="pj-btn pj-primary">保存绑定</button></form>
      <div class="pj-actions">${action("start",p,"新建 Codex 对话","","plus")}${action("project",p,"项目详情")}</div></div>`);
    const form=document.querySelector("[data-pj-form]");
    const select=form.elements.candidate,draft=bindingDrafts.get(id);
    if(draft){
      form.elements.link.value=draft.link;
      form.elements.tag.value=draft.tag;
      if(form.elements.main)form.elements.main.checked=draft.main;
      mode(form,draft.mode,false);
    }
    form.addEventListener("input",()=>remember(form));
    form.addEventListener("change",()=>remember(form));
    try {
      const candidates=await work().api("/api/candidates?project="+encodeURIComponent(id));
      if (!form.isConnected) return;
      const ids=new Set(bound.filter(chat=>!chat.issue).map(chat=>chat.id));
      const choices=candidates.filter(chat=>!ids.has(chat.id));
      select.replaceChildren(new Option(choices.length ? "请选择一条对话" : "暂无可绑定的项目对话，可切换到粘贴深链", ""));
      choices.forEach(chat=>select.add(new Option(`${chat.title || "未命名对话"} · ${chat.id.slice(-8)}`,chat.id)));
      if(draft?.candidate && choices.some(chat=>chat.id===draft.candidate))select.value=draft.candidate;
    } catch(error) {
      if (!form.isConnected) return;
      select.replaceChildren(new Option("项目对话目录读取失败",""));
      form.querySelector(".pj-feedback").textContent=error.message;
    }
  }

  async function launch(id, chat) {
    const key=`${id}/${chat || "new"}`;
    if (pendingLaunches.has(key)) return;
    pendingLaunches.add(key);
    const current=work().modalRequest();
    try {
      const response=await work().api("/api/launch",chat ? {project:id,id:chat} : {project:id,new:true});
      work().toast(response.message);
      if (chat) await work().reload();
    } catch(error) {
      work().toast(error.message);
      if (chat && current()) {
        await work().reload();
        if(current())await manage(id);
      }
    } finally {
      pendingLaunches.delete(key);
    }
  }
  const pendingLaunches=new Set();

  async function continueMain(id) {
    const p=project(id);
    if (!p) return work().toast("项目未登记。");
    const main=primary(p);
    if (!main || main.issue) return manage(id);
    return launch(id,main.id);
  }

  function mode(form, selected, focus=true) {
    const choose=selected==="select";
    form.elements.candidate.disabled=!choose;
    form.elements.link.disabled=choose;
    form.elements.link.required=!choose;
    form.querySelectorAll("[data-pj-panel]").forEach(panel => {panel.hidden=panel.dataset.pjPanel!==selected;});
    form.querySelectorAll("[data-mode]").forEach(button => {button.setAttribute("aria-pressed",String(button.dataset.mode===selected));});
    if(focus){
      remember(form);
      (choose ? form.elements.candidate : form.elements.link).focus();
    }
  }

  document.addEventListener("submit",async event=>{
    const form=event.target.closest("[data-pj-form]");
    if (!form) return;
    event.preventDefault();
    const status=form.querySelector(".pj-feedback");
    const submit=form.querySelector("button[type=submit]");
    const id=form.dataset.pjForm;
    if (submit.disabled || savingBindings.has(id)) return;
    savingBindings.add(id);
    submit.disabled=true;
    const draft=bindingDrafts.get(id);
    let saved=false;
    const chosen=form.elements.candidate.disabled ? form.elements.link.value.trim() : form.elements.candidate.value;
    try {
      if (!chosen) throw new Error("请选择对话或填写本地深链。");
      await work().api("/api/chat",{project:id,action:"bind",id:chosen,tag:form.elements.tag.value.trim(),main:!!form.elements.main?.checked});
      saved=true;
      if(bindingDrafts.get(id)===draft)bindingDrafts.delete(id);
      await work().reload();
      if (form.isConnected && !bindingDrafts.has(id)) await manage(id);
      work().toast("已保存项目对话绑定");
    } catch(error) {
      status.textContent=saved?"绑定已保存，列表刷新失败。请刷新数据。":error.message;
    } finally {savingBindings.delete(id);submit.disabled=false;}
  });

  document.addEventListener("click",async event=>{
    const btn=event.target.closest("[data-pj]");
    if (!btn) return;
    const key=btn.dataset.pj;
    const id=btn.dataset.project;
    if (key==="mode") return mode(btn.closest("form"),btn.dataset.mode);
    const p=project(id);
    if (!p || btn.disabled) return;
    btn.disabled=true;
    try {
      if (key==="folder" || key==="entry") {
        await work().api("/api/open",{target:`${key}/${id}`});
      } else if (key==="check") {
        btn.textContent="正在核实…";
        const check=await work().api("/api/remote",{project:id});
        const detail=btn.closest("[data-project-detail]");
        if(!detail?.isConnected || detail.dataset.projectDetail!==id)return;
        const current=project(id);
        if(!current || current.git?.sha!==check.local || current.git.remoteKey!==check.remoteKey){
          work().toast("项目分支已变化，请刷新后重新核实。");
          return;
        }
        current.remoteCheck=check;
        const section=btn.closest("section");
        const focused=document.activeElement===btn || document.activeElement===document.body;
        section.innerHTML="<h3>Git 状态</h3>"+gitDetail(current);
        if(focused)section.querySelector('[data-pj="check"]')?.focus({preventScroll:true});
        work().toast(check.state);
      } else if (key==="resume") {
        await launch(id,btn.dataset.chat);
      } else if (key==="promote" || key==="remove") {
        const chat=p.chats.find(c=>c.id===btn.dataset.chat);
        if (!chat) throw new Error("对话关联已变化，请重新加载。");
        if(key==="remove" && !window.confirm(`解除「${p.name}」与「${chat.title}」的关联？原对话会保留。`))return;
        const data=key==="remove" ? {action:"remove"} : {action:"bind",main:true,title:chat.title,tag:chat.tag};
        await work().api("/api/chat",{project:id,id:chat.id,...data});
        await work().reload();
        if (btn.isConnected) await manage(id);
        work().toast(key==="remove" ? "已解除项目关联" : "已切换主要对话");
      }
    } catch(error) {
      if (btn.isConnected) work().toast(error.message);
    } finally {
      if(key==="check")btn.textContent="核实远端状态";
      btn.disabled=false;
    }
  });
  const hasDrafts=()=>savingBindings.size>0 || [...bindingDrafts.values()].some(d=>
    d.link.trim()||d.tag.trim()||d.main||d.candidate);
  window.Projects={page,open,manage,hasDrafts,continue:continueMain,start:id=>launch(id,null)};
})();
