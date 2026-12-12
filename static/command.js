/* Desktop-only shell. Result data and reading positions never leave the local session. */
(() => {
  'use strict';
  const w=window.Work, root=document.documentElement, el=id=>document.getElementById(id);
  const preview=root.dataset.preview==='readonly';
  const read=(key,otherwise)=>{try{return localStorage.getItem(key)??otherwise;}catch{return otherwise;}};
  function remember(key,value){try{localStorage.setItem(key,value);}catch{w.toast('当前设置仅在本次打开时有效。');}}
  function setTheme(dark){
    root.dataset.theme=dark?'dark':'light';
    document.querySelector('meta[name=theme-color]').content=dark?'#1d1c1a':'#f7f6f3';
    const button=el('theme');
    button.innerHTML=w.icon(dark?'sun':'moon');
    button.setAttribute('aria-label',button.title=dark?'切换浅色':'切换深色');
  }
  function fold(value){
    root.classList.toggle('folded',value);
    const b=el('collapse');
    b.setAttribute('aria-expanded',String(!value));
    b.setAttribute('aria-label',b.title=value?'展开侧栏':'收起侧栏');
  }
  setTheme(read('zhixing-theme','light')==='dark');
  fold(read('zhixing-rail','open')==='folded');
  let current;
  function stop(){
    if(!current)return;
    current.animation?.cancel();current.transition.skipTransition();current=null;
    setTheme(read('zhixing-theme',root.dataset.theme)==='dark');
  }
  function toggle(e){
    stop();
    const dark=read('zhixing-theme',root.dataset.theme)!=='dark';
    remember('zhixing-theme',dark?'dark':'light');
    if(!document.startViewTransition||stationGlass.mode()==="static"||!stationGlass.motion()||!e.detail){setTheme(dark);return;}
    // Take the previous frame, switch the actual palette immediately and reveal the new frame.
    const {clientX:x,clientY:y}=e;
    const radius=Math.ceil(Math.hypot(Math.max(x,innerWidth-x),Math.max(y,innerHeight-y)));
    const frame={transition:document.startViewTransition(()=>{if(current===frame)setTheme(dark);})};
    current=frame;
    frame.transition.ready.then(()=>{
      if(current!==frame)return;
      const at='px at '+x+'px '+y+'px)';
      frame.animation=root.animate({clipPath:['circle(0'+at,'circle('+radius+at]},
        {duration:280,easing:'cubic-bezier(.77,0,.175,1)',pseudoElement:'::view-transition-new(root)'});
    }).catch(()=>{if(current===frame)setTheme(dark);});
    frame.transition.finished.finally(()=>{if(current===frame)current=null;});
  }
  el('theme').addEventListener('mousedown',e=>{
    if(document.activeElement.matches('input,textarea,[contenteditable=true]')||!window.getSelection().isCollapsed)e.preventDefault();
  });
  el('theme').onclick=toggle;
  window.addEventListener('stationglasschange',stop);
  document.addEventListener('keydown',stop,true);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)stop();});
  window.addEventListener('storage',e=>{
    if(e.key==='zhixing-theme'){stop();setTheme(e.newValue==='dark');}
    if(e.key==='zhixing-rail')fold(e.newValue==='folded');
  });
  el('collapse').innerHTML=w.icon('side');
  el('collapse').onclick=()=>{const next=!root.classList.contains('folded');fold(next);remember('zhixing-rail',next?'folded':'open');};
  el('devices').innerHTML=w.icon('devices')+'<span>设备与同步</span>';
  el('dialogBack').innerHTML=w.icon('back');
  el('globalSearch').insertAdjacentHTML('afterbegin',w.icon('search'));
  const dialogSearch=document.createElement('button');
  dialogSearch.id='dialogSearch';dialogSearch.className='tool';dialogSearch.type='button';
  dialogSearch.setAttribute('aria-label','全局搜索');dialogSearch.title='全局搜索 (Ctrl+K)';
  dialogSearch.innerHTML=w.icon('search');el('dialogBack').after(dialogSearch);
  el('quick').insertAdjacentHTML('afterbegin',w.icon('plus'));
  el('quick').hidden=el('devices').hidden=preview;
  async function quick(){
    if(preview)return;
    try{await Views.sharedNotebook();el('shared-note')?.elements.title.focus();}
    catch(err){w.toast(err.message);}
  }
  el('quick').onclick=quick;
  const lower=s=>String(s??'').normalize('NFKC').toLowerCase().trim();
  const detail=(...items)=>items.filter(Boolean).join(' · ');
  const tables=[
    ['events','课表','calendar',r=>detail(r.date,r.start,r.place)],
    ['unscheduled','待定安排','clock',r=>detail(r.kind,r.weeks)],
    ['tasks','待办','check',r=>detail(r.due,r.done?'已完成':'待办')],
    ['projects','项目','folder',r=>r.next||r.stage],
    ['activities','电科协','users',r=>detail(r.date,r.group,r.next)],
    ['docs','知识库','file',r=>r.path]
  ];
  // Store just the query and selection for a visit outside the dialog.
  // Recreate results from the current catalog when the user returns.
  const reopen=saved=>()=>{
    if(saved.review){stationReview.restore(saved.review);w.render();}
    search(saved);
  };
  function search(saved){
    if(el('commandField')){el('commandField').focus();return;}
    w.modal('全局搜索','<input type="search" id="commandField" maxlength="500" autocomplete="off" aria-label="搜索本机资料" aria-controls="commandList" aria-autocomplete="list" role="combobox" aria-expanded="true" placeholder="搜索课程、资料或事项">'+
      '<p id="commandInfo" role="status"></p><div id="commandList" role="listbox" aria-label="匹配结果"></div>',{push:true});
    const field=el('commandField'),list=el('commandList'),info=el('commandInfo');
    let initialError=!w.state() && w.loadFailed();
    let items=[],index=0,term='',serial=0,timer,composing=false,chosen='',lookup=null,more=new Set(),locked=false;
    function candidates(paths=null,notes=[]){
      const state=w.state(),out=[];
      if(!state)return out;
      if(!term){
        const pages=[['calendar','查看课表','calendar'],['study','进入学习中心','book'],['knowledge','浏览知识库','layers']];
        if(!preview)pages.unshift(['quick','写随手记','pencil'],['manage','管理待办','check']);
        return pages.map(([id,title,glyph])=>({id,title,glyph,group:'快捷操作',type:'shortcut'}));
      }
      for(const [type,group,glyph,describe] of tables){
        if(preview&&!['events','unscheduled','docs'].includes(type))continue;
        for(const row of state[type]||[]){
          const title=row.title||row.name||row.path||'未命名',sub=describe(row);
          const id=type==='docs'?row.path:row.id;
          const name=lower(title);
          const score=name===term?0:name.startsWith(term)?1:name.includes(term)?2:
            lower(detail(sub,row.note,row.status,row.teacher)).includes(term)?3:
            type==='docs'&&paths?.has(row.path)?4:5;
          if(score<5)out.push({type,group,glyph,title,sub,id,row,score});
        }
      }
      for(const row of Views.reviewRows(state)){
        const id=stationReview.key(row),name=lower(row.title),sub=stationReview.hint(row);
        const score=name===term?0:name.includes(term)?2:lower(detail(sub,row.action,"期末复习")).includes(term)?3:5;
        if(id && score<5)out.push({type:'review',group:'期末复习',id,title:row.title,sub,score,glyph:'book'});
      }
      for(const row of notes||[]){
        if(!row.id?.startsWith('note:')||!row.text)continue;
        let value;try{value=JSON.parse(row.text);}catch{continue;}
        if(!value?.title||!lower(value.title).includes(term))continue;
        out.push({type:'note',group:'随手记',glyph:'pencil',title:value.title,sub:value.itemTitle||value.focusDay,
          id:row.id,score:lower(value.title)===term?0:lower(value.title).startsWith(term)?1:2});
      }
      return out.sort((a,b)=>a.score-b.score);
    }
    function select(i,scroll){
      list.querySelector('[aria-selected=true]')?.setAttribute('aria-selected','false');
      index=i;const row=list.querySelector('[data-cmd="'+i+'"]');
      if(!row){field.removeAttribute('aria-activedescendant');return;}
      row.setAttribute('aria-selected','true');field.setAttribute('aria-activedescendant',row.id);
      if(scroll)row.scrollIntoView({block:'nearest'});
    }
    const ident=r=>r.type+':'+(r.id??detail(r.title,r.sub));
    function paint(){
      const top=list.scrollTop;
      items=[];
      const groups=new Map();
      for(const rec of candidates(lookup?.paths,lookup?.notes)){
        if(!groups.has(rec.group))groups.set(rec.group,[]);
        groups.get(rec.group).push(rec);
      }
      let html='';
      function result(item){
        const i=items.push(item)-1;
        return '<button type="button" role="option" tabindex="-1" id="cmd-'+i+'" data-cmd="'+i+'" data-result-key="'+w.esc(ident(item))+'" aria-selected="false">'+w.icon(item.glyph)+
          '<span>'+w.esc(item.title)+(item.sub?'<small>'+w.esc(item.sub)+'</small>':'')+'</span></button>';
      }
      for(const [group,all] of groups){
        html+='<div role="group" aria-label="'+w.esc(group)+'"><h3>'+w.esc(group)+'</h3>';
        const shown=more.has(group)?all:all.slice(0,12);
        for(const rec of shown)html+=result(rec);
        if(shown.length<all.length)html+=result({type:'expand',id:group,title:'显示全部 '+all.length+' 项',glyph:'list'});
        html+='</div>';
      }
      if(initialError&&!w.state())html=result({type:'reload',title:'重新读取本机资料',glyph:'refresh'});
      if(!html&&lookup?.complete)html=result({type:'clear',title:'清空搜索',glyph:'back'});
      if(lookup?.error)html+=result({type:'retry',title:'重新查找未载入的资料',glyph:'refresh'});
      list.innerHTML=html;
      if(!w.state())info.textContent=initialError?'暂时无法读取本机资料。':'正在读取本机资料…';
      else info.textContent=lookup?.error?'部分本机资料暂不可用。':!term?'':!lookup?.complete?'正在检索本机内容…':!groups.size?'未找到匹配内容。':'';
      const same=items.findIndex(x=>chosen&&ident(x)===chosen);
      if(chosen&&same<0&&items.length&&lookup?.complete)info.textContent='原条目已变化，请重新选择。';
      select(same>=0?same:Math.min(index,Math.max(0,items.length-1)),false);
      if(items[index] && (!chosen||same>=0||lookup?.complete))chosen=ident(items[index]);
      list.scrollTop=top;
    }
    function interruptOpen(){
      if(locked){w.modalRequest();locked=false;}
    }
    function load(retry=false){
      interruptOpen();
      clearTimeout(timer);const request=++serial;
      const query=field.value.trim();term=lower(query);
      if(!retry){chosen='';index=0;list.scrollTop=0;more.clear();lookup=null;}
      paint();
      if(!term||!w.state())return;
      timer=setTimeout(async()=>{
        if(!field.isConnected||serial!==request)return;
        const [docs,shared]=await Promise.allSettled([
          retry&&lookup?.paths?Array.from(lookup.paths):w.api('/api/wiki-search?q='+encodeURIComponent(query)),
          preview?{entries:[]}:retry&&lookup?.notes?{entries:lookup.notes}:w.api('/api/workspace/show',{})
        ]);
        if(serial!==request||!field.isConnected||composing||locked)return;
        lookup={complete:true,error:docs.status==='rejected'||shared.status==='rejected',
          paths:Array.isArray(docs.value)?new Set(docs.value):null,notes:shared.value?.entries};
        paint();
      },145);
    }
    async function run(){
      const r=items[index];if(!r||composing||locked===ident(r))return;
      if(locked){interruptOpen();serial++;}
      const s=w.state();
      if(r.type==='expand'){more.add(r.id);const pos=index;paint();select(pos,true);field.focus();return;}
      if(r.type==='clear'){field.value='';load();field.focus();return;}
      if(r.type==='reload'){
        initialError=false;chosen='';index=0;paint();
        try{await w.reload();}
        catch{if(field.isConnected){initialError=true;paint();}}
        return;
      }
      if(r.type==='retry'){load(true);field.focus();return;}
      const runSerial=serial;locked=chosen=ident(r);
      try{
        if(r.type==='review'){
          const review=el("main").dataset.page==="study"?stationReview.position():null;
          Views.openReview(r.id,reopen({query:field.value,key:chosen,index,more:[...more],top:list.scrollTop,review}));
          return;
        }
        if(r.type==='shortcut'){
          if(r.id==='quick')await quick();else if(r.id==='manage')Views.manageTasks();else w.go(r.id);
        }else if(r.type==='note'){
          const active=w.modalRequest();
          const current=await w.api('/api/workspace/show',{});
          if(!active()||!field.isConnected)return;
          if(!current.entries.some(e=>e.id===r.id&&e.text))throw Error('记录已变化，请重新检索。');
          await Views.sharedNotebook(current);
          document.querySelector('#shared-list [data-entry-id="'+CSS.escape(r.id)+'"]')?.scrollIntoView({block:'center'});
        }else{
          const live=(s[r.type]||[]).find(rec=>r.type==='docs'?rec.path===r.id:r.id!=null?rec.id===r.id:rec===r.row);
          if(!live)throw Error('该项已变化，请重新检索。');
          if(r.type==='docs')await w.doc(live.path);
          else if(r.type==='projects')w.project(live.id);
          else Views.openRecord(r.type,live,s);
        }
      }catch(err){if(field.isConnected&&serial===runSerial)info.textContent=err.message;}
      finally{if(serial===runSerial)locked=false;}
    }
    function refreshResults(){
      // Notes can be removed from the separate workspace between snapshots.
      if(!preview&&lookup?.notes?.length)lookup={...lookup,notes:null,complete:false};
      if(!term||composing||locked){paint();return;}
      if(!lookup?.complete)load(true);else paint();
    }
    field.addEventListener('resume',()=>{
      refreshResults();
      if(field.isConnected)field.focus({preventScroll:true});
    });
    field.addEventListener('catalogchange',refreshResults);
    field.addEventListener('catalogerror',()=>{initialError=true;paint();});
    field.addEventListener('compositionstart',()=>{
      composing=true;interruptOpen();clearTimeout(timer);serial++;
    });
    field.addEventListener('compositionend',()=>{composing=false;load();});
    field.addEventListener('input',e=>{if(!composing&&!e.isComposing)load();});
    field.addEventListener('keydown',e=>{
      if(composing||e.isComposing||e.keyCode===229||!items.length)return;
      if(e.key==='Enter'){e.preventDefault();run();}
      if(['ArrowDown','ArrowUp'].includes(e.key)){
        e.preventDefault();select((index+(e.key==='ArrowDown'?1:-1)+items.length)%items.length,true);
        chosen=ident(items[index]);
      }
    });
    list.addEventListener('mousedown',e=>e.preventDefault());
    list.addEventListener('click',e=>{
      const row=e.target.closest('[data-cmd]');if(!row)return;
      select(Number(row.dataset.cmd),false);field.focus({preventScroll:true});run();
    });
    field.focus();
    if(saved){
      field.value=saved.query;chosen=saved.key;index=saved.index;more=new Set(saved.more);
      load(true);list.scrollTop=saved.top;
    }else load();
  }
  dialogSearch.onclick=el('globalSearch').onclick=()=>search();
  document.addEventListener('keydown',e=>{
    if(e.isComposing||e.keyCode===229||e.altKey||e.shiftKey||!(e.ctrlKey||e.metaKey)||e.key.toLowerCase()!=='k')return;
    e.preventDefault();search();
  });
})();
