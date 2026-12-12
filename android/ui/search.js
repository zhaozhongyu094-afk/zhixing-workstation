// In-page and global search use separate queries and the same guarded lookup.

// Local titles and actions remain synchronous. The native full-body query
// runs once after a burst of typing or when an IME commits a complete word.
function bindSearch(input,change,results){
 let composing=false,timer=0;
 function update(defer){
   if(!change(input.value))return;
   clearTimeout(timer);
   if(!defer||!input.value.trim()||!localDocs().length){results();return;}
   results(true);
   const query=input.value;
   function complete(){
     if(!input.isConnected||input.value!==query||composing||restricted())return;
     if(backgroundPointer!==null){timer=setTimeout(complete,60);return;}
     results();
   }
   timer=setTimeout(complete,145);
 }
 input.addEventListener("compositionstart",()=>{composing=true;clearTimeout(timer);});
 input.addEventListener("compositionend",()=>{composing=false;update(false);});
 input.oninput=e=>{if(!composing&&!e.isComposing)update(true);};
 return ()=>composing;
}
function matchRank(q,title,details,body){
 const name=(title||"").toLocaleLowerCase();
 return name===q?0:name.startsWith(q)?1:name.includes(q)?2:body||details.some(x=>String(x||"").toLocaleLowerCase().includes(q))?3:Infinity;
}

let homeQuery="",homeSearchOpen=false,searchOrigin=null;
function locateNote(t){
 choose("记录","notes");
 const target=[...main.querySelectorAll("[data-note]")].find(e=>e.dataset.note===String(t.id));
 if(!target)return;
 const archive=target.closest("details");if(archive)archive.open=true;
 target.scrollIntoView({block:"center"});target.querySelector("input").focus({preventScroll:true});
}
let inlineResume=null;
function lookupAll(saved){
 detailState={type:"search"};
 const body=sheetBody("搜索");
 detailState.refresh=searchPanel(body,true,saved);
 if(saved?.launcher?.isConnected)returnFocus=saved.launcher;
}
function backToHits(){
 const old=searchOrigin;searchOrigin=old?.parent||null;
 if(!old)return;
 rememberArticle(wikiMark());
 tab=old.tab;toolMode=old.tool;projectMode=old.mode;wikiHistory=old.history;studyReturn=old.studyReturn;wikiRaw=old.wikiRaw;
 wikiFolder=old.folder;wikiQuery=old.wikiQuery;wikiLimit=old.wikiLimit;
 if(!old.modal)homeQuery=old.query;
 if(!old.modal){inlineResume=old;homeSearchOpen=true;}
 week=old.week;labsOnly=old.labsOnly;
 if(old.review)stationReview.restore(old.review);
 render();
 const grid=main.querySelector(".tt-scroll");
 weekX=old.x;if(grid)grid.scrollLeft=old.x;
 restoreWikiMark(old.position);
 if(old.modal)lookupAll(old);
 else stationMotion.scene(main,-1,"reader");
}
function searchPanel(parent,modal,saved){
 if(!modal && inlineResume){saved=inlineResume;inlineResume=null;}
 const panel=node("section",null,parent,"mini-search"),input=node("input",null,panel);
 input.type="search";input.placeholder="课程、待办、项目、笔记";input.setAttribute("aria-label","搜索已同步内容");
 let query=modal?saved?.query||"":homeQuery;
 input.value=query;
 const hits=node("div",null,panel,"find-results");hits.setAttribute("aria-live","polite");
 let selected=saved?.key||"",limits={...saved?.limits},buttons=[],restore=saved;
 function go(run,key,nested=false){
   const old={tab,tool:toolMode,mode:projectMode,history:wikiHistory.slice(),folder:wikiFolder,wikiQuery,wikiLimit,
     week,labsOnly,x:main.querySelector(".tt-scroll")?.scrollLeft??weekX,
     review:tab==="学习"&&projectMode==="期末复习"?stationReview.position():null,
     studyReturn,wikiRaw,position:wikiMark(),modal,key,limits:{...limits},query,nested,parent:searchOrigin,
     index:buttons.findIndex(b=>b.dataset.hit===key),offset:sheetPanel.scrollTop,launcher:returnFocus};
   if(modal&&!nested)finishSheet();
   searchOrigin=old;run();
   if(!nested&&!main.querySelector("[data-return-search]"))render();
 }
 function matches(q,cachedOnly=false){
   const rows=[],s=restricted()?null:data;
   function add(group,key,title,meta,details,run,nested=false,body=false){
     const rank=matchRank(q,title,[meta,...details],body);
     if(rank<Infinity)rows.push({group,key,title,meta,rank,run,nested});
   }
   if(!q){
     if(s)rows.push({key:"timetable",title:"查看课表",run:()=>choose("课表")});
     rows.push({key:"new-note",title:"写随手记",run:()=>{choose("记录","notes",{fresh:true});main.querySelector("textarea")?.focus();}});
     return rows;
   }
   for(const [key,group] of [["events","课程"],["tasks","待办"],["activities","协会事项"]]){
     for(const x of s?.[key]||[]){
       const meta=[x.kind||stationItems.domains[key],x.date||x.due,x.start||x.time,x.place].filter(Boolean).join(" · ");
       const id=x.id||JSON.stringify([x.title,x.date,x.start,x.time,x.place,x.due]);
       add(group,key+"/"+id,x.title,meta,[x.note,x.status,x.source],()=>showRecord(itemRecord(key,x)),true);
     }
   }
   for(const r of phoneReviewRows()){
     const id=stationReview.key(r);
     if(id)add("期末复习","review/"+id,r.title,stationReview.hint(r),[r.action,"期末复习"],()=>openPhoneReview(id));
   }
   for(const p of s?.projects||[])add("项目","project/"+p.id,p.name,[p.field,p.phase].filter(Boolean).join(" · "),[p.next,p.description],()=>{
     expanded.add(p.id);choose("学习","项目列表",{fresh:true});
     const row=[...main.querySelectorAll("[data-project]")].find(x=>x.dataset.project===String(p.id));
     if(row){row.open=true;if(row.parentElement.matches("details"))row.parentElement.open=true;row.scrollIntoView({block:"center"});}
   });
   for(const x of visibleNotes())add("随手记","note/"+x.id,x.title,x.due||"随手记",[],()=>locateNote(x));
   const docs=localDocs(),body=wikiBodyMatches(q,cachedOnly);
   for(const d of docs)add("Wiki","wiki/"+d.path,d.title,d.path,[d.summary],()=>{
     studyReturn=null;wikiHistory=[d.path];wikiRaw=false;choose("学习","Wiki",{fresh:true});
   },false,body.has(d.path));
   if(!docs.length)for(const d of s?.wikiCatalog||[])add("Wiki 摘要","summary/"+(d.path||d.id||d.title),d.title,d.path||"精选摘要",[d.summary],()=>{
     detailState={type:"summary"};node("p",d.summary||"正文尚未缓存。",sheetBody(d.title));
   },true);
   return rows;
 }
 function results(partial=false){
   if(composing() || !hits.isConnected)return;
   const oldFocus=hits.contains(document.activeElement),oldIndex=restore?.index??buttons.indexOf(document.activeElement);
   if(oldFocus)selected=document.activeElement.dataset.hit||selected;
   hits.replaceChildren();buttons=[];
   const q=query.trim().toLocaleLowerCase(),groups=new Map();
   for(const row of matches(q,partial)){
     if(!groups.has(row.group))groups.set(row.group,[]);
     groups.get(row.group).push(row);
   }
   if(restricted()&&q)muted("设备未授权，仅可搜索本机记录。",hits);
   else if(syncInfo.network==="offline")muted(syncSummary(),hits);
   function button(row,parent){
     const b=btn(row.title,()=>{
       if(!b.isConnected || modal&&!sheet.open)return;
       const latest=matches(q,true).find(x=>x.key===row.key);
       if(latest)go(latest.run,latest.key,latest.nested);
       else{results();muted("原匹配项已移出当前列表。",hits);}
     },parent);
     b.dataset.hit=row.key;
     if(row.meta)node("small",row.meta,b,"muted");
     if(!q)b.className="glass-action";
     buttons.push(b);
   }
   if(!groups.size)muted(partial?"正在检索笔记正文…":"没有找到匹配项。",hits);
   for(const [group,rows] of groups){
     const box=group?node("section",null,hits):hits;
     if(group)node("h3",group+" · "+rows.length,box);
     rows.sort((a,b)=>a.rank-b.rank);
     const index=rows.findIndex(row=>row.key===selected);
     const limit=limits[group]=Math.max(limits[group]||24,index+1);
     rows.slice(0,limit).forEach(row=>button(row,box));
     if(rows.length>limit){
       const more=glassButton("继续显示",()=>{limits[group]=limit+24;results();},box);
       more.setAttribute("aria-label","继续显示"+group);buttons.push(more);
     }
   }
   let active=buttons.find(b=>selected && b.dataset.hit===selected);
   if(!active && selected && (oldFocus||restore)){
     active=buttons[Math.max(0,Math.min(buttons.length-1,oldIndex))];
     muted("原匹配项已移出当前列表。",hits);
   }
   if(active){selected=active.dataset.hit||"";active.classList.add("picked");}
   if(restore && modal)sheetPanel.scrollTop=restore.offset;
   if(oldFocus||restore)(active||input).focus({preventScroll:true});
   restore=null;
 }
 const composing=bindSearch(input,value=>{
   if(value===query)return false;
   query=value;if(!modal)homeQuery=query;
   limits={};selected="";return true;
 },results);
 panel.onkeydown=e=>{
   if(composing()||e.isComposing||e.keyCode===229||!buttons.length)return;
   const index=buttons.findIndex(b=>b===document.activeElement || input===document.activeElement&&b.classList.contains("picked"));
   if(e.key==="Enter" && document.activeElement===input){e.preventDefault();buttons[Math.max(0,index)].click();}
   if(e.key==="ArrowDown"||e.key==="ArrowUp"){
     e.preventDefault();
     const next=e.key==="ArrowDown"?(index+1)%buttons.length:((index<0?0:index)-1+buttons.length)%buttons.length;
     buttons.forEach((b,i)=>b.classList.toggle("picked",i===next));selected=buttons[next].dataset.hit||"";
     if(document.activeElement!==input)buttons[next].focus({preventScroll:true});
     buttons[next].scrollIntoView({block:"nearest"});
   }
 };
 results();
 if(modal&&!saved)input.focus({preventScroll:true});
 return results;
}
