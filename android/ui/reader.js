// Offline catalog, reading view and raw Markdown. Navigation owns return history.

function localDocs(){
 if(restricted())return [];
 if(wikiDocs===null){
   try{wikiDocs=window.StationWiki?JSON.parse(StationWiki.catalog()):[];}catch(ignored){wikiDocs=[];}
 }
 return wikiDocs;
}
let lastBodySearch=null;
function wikiBodyMatches(q,cachedOnly=false){
 const docs=localDocs();
 if(!q || !docs.length || !window.StationWiki?.matches)return new Set();
 if(lastBodySearch?.docs===docs && lastBodySearch.query===q)return lastBodySearch.paths;
 if(cachedOnly)return new Set();
 try{
   const paths=new Set(JSON.parse(StationWiki.matches(q)));
   lastBodySearch={docs,query:q,paths};
   return paths;
 }catch{return new Set();}
}

window.onWikiSynced=()=>{
 wikiDocs=null;lastBodySearch=null;
 if(recentReading || wikiPositions.size || wikiHistory.length){
   const available=new Set(localDocs().map(doc=>doc.path));
   if(recentReading && !available.has(recentReading.path))recentReading=null;
   for(const [key,mark] of wikiPositions)if(mark.path&&!available.has(mark.path))wikiPositions.delete(key);
   const prior=pagePositions.get("学习/Wiki");
   if(prior?.path && !available.has(prior.path))pagePositions.delete("学习/Wiki");
 }
 if(detailState?.type==="search")detailState.refresh();
 if(detailState?.type==="item" && detailState.ref.domain==="events")refreshRecord(detailState.ref);
 if(tab==="今日" || (tab==="学习" && ["Wiki","学习建议","期末复习"].includes(projectMode)))requestBackground();
};
window.onImagesImported=()=>{
 if(tab==="学习" && projectMode==="Wiki" && wikiHistory.length)requestBackground();
};
window.onWikiImported=window.onWikiSynced;
function wikiPage(){
 if(restricted()){muted("当前设备未获访问权限。");return;}
 const docs=localDocs(),path=wikiHistory[wikiHistory.length-1];
 if(path){
   const doc=docs.find(x=>x.path===path);
   if(!doc){
     wikiHistory.pop();wikiRaw=false;
     if(!wikiHistory.length)studyReturn=null;
     document.getElementById("chrome-back").hidden=!(searchOrigin||wikiHistory.length||wikiFolder);
     muted("这篇资料已移出当前目录。");wikiPage();return;
   }
   const bar=node("div",null,main,"utility-actions");
   glassButton("‹ "+readerBackLabel(),window.stationWikiBack,bar);
   glassButton(wikiRaw?"阅读视图":"Markdown 原文",toggleReader,bar);
   node("h2",doc.title);muted(doc.path);
   const body=StationWiki.body(path)||"";
   if(wikiRaw){node("pre",body,main,"wiki-raw");}
   else{
     const article=node("article",null,main,"noteReader");article.dataset.sourcePath=path;
     article.innerHTML=stationNotes.render(body,docs,path,false,doc.title);
     article.onclick=e=>{const link=e.target.closest("[data-path]");if(link)readWiki(link.dataset.path,link.dataset.fragment);};
   }
   return;
 }
 const top=node("div",null,main,"section-line");node("h2","离线 Wiki",top);

 if(data?.features?.images)muted("引用的图片会在同步后保存在手机上。",top);
 const media=node("a","手动导入配图包",top,"record-link");media.href="zhixing://wiki-images";
 if(!docs.length){
   muted("在「更多 → 设备与同步」查看授权。获准后会自动读取已发布的笔记。");
   const catalog=(data&&data.wikiCatalog)||[];
   if(catalog.length){node("h3","已同步的精选摘要");for(const d of catalog){const item=node("details",null,main,"project");node("summary",d.title,item);muted(d.summary||"暂无摘要。",item);}}
   return;
 }
 const commit=window.StationWiki && StationWiki.commit?StationWiki.commit():"";if(commit)muted("GitHub 版本 · "+commit.slice(0,8));
 const box=node("section",null,main,"mini-search"),input=node("input",null,box);
 input.type="search";input.placeholder="搜索标题、路径或全文";input.setAttribute("aria-label","搜索离线笔记");input.value=wikiQuery;
 const out=node("div",null,main,"wiki-list");
 out.addEventListener("click",event=>{
   const folder=event.target.closest("[data-folder]"),doc=event.target.closest("[data-path]");
   if(folder)wikiNavigate(()=>{wikiFolder=folder.dataset.folder;},null,folder.dataset.folder.length<wikiFolder.length);
   else if(doc)readWiki(doc.dataset.path);
 });
 function results(partial=false){
   const path=out.contains(document.activeElement)&&document.activeElement.dataset.path;
   out.textContent="";const q=wikiQuery.trim().toLocaleLowerCase();
   if(!q){
     const folders=stationNotes.index(docs).folders;
     while(wikiFolder&&!folders.get(wikiFolder)?.count)wikiFolder=folders.get(wikiFolder)?.parent||"";
     out.innerHTML=stationNotes.folderView(docs,wikiFolder);return;
   }
   const bodyHits=wikiBodyMatches(q,partial);
   const hits=localDocs().map(d=>({d,rank:matchRank(q,d.title,[d.path,d.summary],bodyHits.has(d.path))}))
     .filter(hit=>hit.rank<Infinity).sort((a,b)=>a.rank-b.rank).map(hit=>hit.d);
   muted(partial?"正在检索笔记正文…":"匹配 "+hits.length+" 篇",out);
   for(const doc of hits.slice(0,wikiLimit)){
     const b=node("button",null,out);b.type="button";b.dataset.path=doc.path;
     node("strong",doc.title,b);node("small",doc.path,b);
     if(path===doc.path)b.focus({preventScroll:true});
   }
   if(hits.length>wikiLimit)glassButton("继续显示",()=>{
       const count=wikiLimit;wikiLimit+=24;results();
       stationMotion.scene(out.querySelectorAll("[data-path]")[count],0,"status");
     },out);
 }
 bindSearch(input,value=>{
   if(wikiQuery===value)return false;
   wikiQuery=value;wikiLimit=24;
   document.getElementById("chrome-back").hidden=!(wikiQuery||wikiFolder||searchOrigin);
   return true;
 },results);
 results();
}
