// Inlined into the same script as the offline views. State is scoped to this WebView.
let toolMode="notes";
const pagePositions=new Map(),expanded=new Set();
function pageKey(){
 return tab==="记录"?tab+"/"+toolMode:tab==="学习"?tab+"/"+projectMode:tab;
}
function rememberPage(){
 const position=wikiMark();
 pagePositions.set(pageKey(),position);
 rememberArticle(position);
}
function chooseMode(group,name,mode){
 const focus=group.contains(document.activeElement);
 stationMotion.switchGroup(group,()=>{
   choose(name,mode);
   const next=main.querySelector(".modes");
   if(focus)next?.querySelector('[aria-pressed=true]')?.focus({preventScroll:true});
   return next;
 });
}
function choose(name,mode,{fresh=false}={}){
 const oldTab=tab,oldMode=tab==="记录"?toolMode:projectMode;
 const heading=document.querySelector(".chrome-context h1"),oldTitle=heading.textContent;
 const same=name===tab && (!mode || oldMode===mode);
 if(same && !fresh){window.scrollTo(0,0);return;}
 document.getElementById("position-info").textContent="";
 const interrupted=stationMotion.frame(main,name!==oldTab?"page":"reader");
 stationMotion.stopWithin(main);rememberPage();
 if(name==="记录" && mode){
   if(mode==="focus" && !fresh && !localTools.until)focusSubjectKey="";
   toolMode=mode;
 }
 if(name==="学习" && mode)projectMode=mode;
 tab=name;
 render();
 restoreWikiMark(fresh?null:pagePositions.get(pageKey()));
 const modes=name==="记录"?["notes","diary","focus"]:["学习建议","期末复习","Wiki","项目列表"];
 const direction=name!==oldTab?tabs.indexOf(name)-tabs.indexOf(oldTab):modes.indexOf(mode)-modes.indexOf(oldMode)||1;
 if(heading.textContent!==oldTitle)stationMotion.scene(heading,direction,"title");
 if(name!==oldTab)stationMotion.scene(main,direction,"page",false,interrupted);
 else if(!same || fresh)stationMotion.parts(main,direction,"reader",interrupted);
}
tabs.forEach((name,i)=>{
 const b=btn("",()=>{
   if(name!==tab)searchOrigin=null;
   choose(name);
 },nav);
 b.innerHTML='<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">'+glyphs[i]+'</svg>';
 node("span",name,b);
});

let wikiDocs=null,wikiQuery="",wikiLimit=24,wikiHistory=[],wikiRaw=false,wikiFolder="",studyReturn=null;
const wikiPositions=new Map();
let recentReading=null;
function rememberArticle(position){
 const path=position.path;
 if(!path || position.raw || restricted() || !localDocs().some(d=>d.path===path))return;
 recentReading={path,position};
}
function readingShortcut(parent){
 if(!recentReading || restricted())return;
 const doc=localDocs().find(d=>d.path===recentReading.path);
 if(!doc){recentReading=null;return;}
 const open=btn("",()=>{
   if(!recentReading || !localDocs().some(d=>d.path===doc.path)){requestBackground();return;}
   const position=recentReading.position;
   openSourceNote(doc.path);
   restoreWikiMark(position);
 },parent);
 open.className="resume-reading";
 open.dataset.studyId="resume/"+doc.path;
 node("small","继续阅读",open,"muted");node("strong",doc.title,open);
}
function wikiLocation(){return JSON.stringify([wikiFolder,wikiQuery,wikiHistory.at(-1)||"",wikiRaw]);}
// A sticky menu can scroll the document to reveal its focused button.
// Capture the reading anchor before the menu receives that focus.
let readerMenuMark=null;
function rememberReaderMenu(open){
 readerMenuMark=open && tab==="学习" && projectMode==="Wiki" && wikiHistory.length?wikiMark():null;
}
function toggleReader(){
 if(restricted()||tab!=="学习"||projectMode!=="Wiki"||!wikiHistory.length)return;
 const mark=readerMenuMark;
 readerMenuMark=null;
 window.stationChrome.closeMenu();
 if(mark?.path===wikiHistory.at(-1))restoreWikiMark(mark);
 const ratio=scrollY/Math.max(1,document.documentElement.scrollHeight-innerHeight);
 wikiNavigate(()=>{wikiRaw=!wikiRaw;},null,wikiRaw,ratio);
}
function wikiMark(){
 const article=main.querySelector(".noteReader");
 if(!article){
   if(main.querySelector(".wiki-raw"))return {raw:true,path:wikiHistory.at(-1),y:scrollY};
   return stationPosition.capture(main,68);
 }
 const mark={y:window.scrollY,path:article.dataset.sourcePath};
 if(!mark.y)return mark;
 // Anchor to a section and direct paragraph, so edits or a font-size change above do not shift the reader.
 const headings=new Map();
 let heading="",occurrence=0,block=-1;
 for(const el of article.children){
   if(el.matches("details.note-outline"))continue;
   const top=el.getBoundingClientRect().top;
   if(top>90)break;
   if(el.hasAttribute("data-heading")){
     heading=el.dataset.heading;block=0;
     occurrence=headings.get(heading)||0;headings.set(heading,occurrence+1);
   }else block++;
   Object.assign(mark,{heading,occurrence,block,top});
 }
 return mark;
}
function restoreWikiMark(mark){
 try{restorePosition(mark);}
 finally{stationChrome.resetTravel();}
}
function restorePosition(mark){
 const article=main.querySelector(".noteReader");
 if(mark?.raw&&main.querySelector(".wiki-raw")&&mark.path===wikiHistory.at(-1)){
   window.scrollTo(0,mark.y);return;
 }
 if(mark?.path && article?.dataset.sourcePath!==mark.path){window.scrollTo(0,0);return;}
 if(article && mark?.block!=null){
   const blocks=[...article.children].filter(el=>!el.matches("details.note-outline"));
   const heading=mark.heading && blocks.filter(el=>el.dataset.heading===mark.heading)[mark.occurrence];
   const index=mark.heading?blocks.indexOf(heading):0;
   if(index>=0){
     let i=index;
     while(i-index<mark.block && blocks[i+1]&&!blocks[i+1].hasAttribute("data-heading"))i++;
     if(blocks[i]){window.scrollBy(0,blocks[i].getBoundingClientRect().top-mark.top);return;}
   }
 }
 stationPosition.restore(main,mark,row=>{
   const message=document.getElementById("position-info");
   message.textContent=row?"原条目已变化，已定位到相邻条目。":"原条目已移出当前列表。";
   clearTimeout(positionTimer);
   positionTimer=setTimeout(()=>message.textContent="",2600);
 });
}
let positionTimer;
function wikiNavigate(change,fragment,back=false,ratio=null){
 const interrupted=stationMotion.frame(main,"reader");
 const mark=wikiMark();
 rememberArticle(mark);
 const key=wikiLocation();
 wikiPositions.delete(key);wikiPositions.set(key,mark);
 if(wikiPositions.size>64)wikiPositions.delete(wikiPositions.keys().next().value);
 change();render();
 const article=main.querySelector(".noteReader");
 const stored=wikiPositions.get(wikiLocation());
 if(!stationNotes.jump(article,fragment)){
   const fallback=ratio==null?null:{y:ratio*Math.max(0,document.documentElement.scrollHeight-innerHeight)};
   restoreWikiMark(stored||fallback);
 }
 stationMotion.scene(article||main.querySelector(".wiki-raw,.wiki-list"),back?-1:1,"reader",false,interrupted);
}
function readerBackLabel(){
 if(wikiHistory.length>1)return "上一篇";
 if(studyReturn?.course)return "返回课程";
 if(studyReturn?.id?.startsWith("resume/"))return "返回原页";
 if(studyReturn?.id?.startsWith("review/"))return "返回期末复习";
 if(studyReturn)return "返回学习建议";
 return searchOrigin||wikiQuery?"搜索结果":"返回目录";
}
window.stationWikiBack=()=>{
 if(window.stationDiary?.cancelPrompt?.())return true;
 if(tab==="记录" && toolMode==="focus" && phoneReview(focusSubjectKey)){
   openPhoneReview(focusSubjectKey,true);return true;
 }
 if(searchOrigin && !sheet.open && !(studyReturn && tab==="学习" && projectMode==="Wiki") && !(tab==="学习"&&projectMode==="Wiki"&&wikiHistory.length>1)){backToHits();return true;}
 if(tab!=="学习"||projectMode!=="Wiki")return false;
 if(studyReturn && wikiHistory.length===1){
   const origin=studyReturn;
   rememberArticle(wikiMark());
   studyReturn=null;wikiHistory=[];wikiRaw=false;
   tab=origin.tab;projectMode=origin.mode;render();
   restoreWikiMark(origin.mark);
   if(!origin.course)stationMotion.scene(main,-1,"reader");
   if(origin.course){
     const row=stationItems.lookup(data,"events",origin.course);
     if(row&&!restricted()){
       if(searchOrigin)searchOrigin.nested=true;
       showRecord(itemRecord("events",row));
     }
   }
   const trigger=[...main.querySelectorAll("[data-study-id]")].find(n=>n.dataset.studyId===origin.id);
   (trigger?.matches("button")?trigger:trigger?.querySelector(".record-link,.review-link"))?.focus({preventScroll:true});
   return true;
 }
 if(wikiHistory.length)wikiNavigate(()=>{wikiHistory.pop();wikiRaw=false;},null,true);
 else if(wikiQuery)wikiNavigate(()=>{wikiQuery="";wikiLimit=24;},null,true);
 else if(wikiFolder)wikiNavigate(()=>{wikiFolder=stationNotes.index(localDocs()).folders.get(wikiFolder)?.parent||"";},null,true);
 else return false;
 return true;
};
document.getElementById("chrome-back").onclick=window.stationWikiBack;
function readWiki(path,fragment){
 if(wikiHistory[wikiHistory.length-1]===path){stationNotes.jump(main.querySelector(".noteReader"),fragment);return;}
 wikiNavigate(()=>{wikiHistory.push(path);wikiRaw=false;},fragment);
}

function openWiki(){
 studyReturn=null;wikiHistory=[];wikiQuery="";wikiLimit=24;
 choose("学习","Wiki",{fresh:true});
}
function openSourceNote(path,id="resume/"+path,course=""){
 if(!localDocs().some(doc=>doc.path===path))return;
 studyReturn={tab,mode:projectMode,mark:wikiMark(),id,course};
 wikiHistory=[path];wikiQuery="";wikiRaw=false;
 choose("学习","Wiki",{fresh:true});
}
