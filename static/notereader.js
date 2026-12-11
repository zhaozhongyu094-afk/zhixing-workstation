/* Shared offline folder browser and Markdown reader. */
(function () {
  "use strict";
  const md = window.markdownit({html:false, linkify:false});
  const esc = md.utils.escapeHtml;
  md.renderer.rules.table_open=()=>'<div class="noteTable" tabindex="0" role="region" aria-label="笔记表格"><table>\n';
  md.renderer.rules.table_close=()=>'</table></div>\n';
  const roots = [["raw/40-Learning","课程笔记"],["raw/10-Projects","项目笔记"],["wiki","Wiki 页面"]];
  const categories = {concepts:"概念",entities:"实体",summaries:"素材摘要",comparisons:"对比分析",synthesis:"综合分析",logs:"维护日志"};
  const sort = new Intl.Collator("zh-CN",{numeric:true});
  const catalogs = new WeakMap();
  function index(docs) {
    if(catalogs.has(docs))return catalogs.get(docs);
    const folders=new Map(),paths=new Set(),names=new Map();
    function dir(path,parent,label){
      if(!folders.has(path))folders.set(path,{path,parent,label,count:0,children:[],docs:[]});
      return folders.get(path);
    }
    const home=dir("",null,"全部目录");
    for(const [base,label] of roots){
      const root=dir(base,"",label);
      for(const doc of docs){
        if(!doc.path.startsWith(base+"/"))continue;
        const parts=doc.path.slice(base.length+1).split("/"),file=parts.pop();
        paths.add(doc.path);names.set(file,names.has(file)?null:doc.path);
        let folder=root;root.count++;home.count++;
        for(const part of parts){
          const path=folder.path+"/"+part;
          const child=dir(path,folder.path,folder.path==="wiki"?(categories[part]||part):part);
          if(!child.count)folder.children.push(child);
          child.count++;folder=child;
        }
        folder.docs.push(doc);
      }
      if(root.count)home.children.push(root);
    }
    for(const folder of folders.values()){
      if(folder!==home)folder.children.sort((a,b)=>sort.compare(a.label,b.label));
      folder.docs.sort((a,b)=>sort.compare(a.path.split("/").pop(),b.path.split("/").pop()));
    }
    const catalog={folders,paths,names};catalogs.set(docs,catalog);return catalog;
  }
  function folderView(docs,requested){
    const {folders}=index(docs);
    let path=requested;
    while(path&&!folders.get(path)?.count)path=path.slice(0,Math.max(0,path.lastIndexOf("/")));
    const folder=folders.get(path),ancestors=[];
    for(let n=folder;n;n=folders.get(n.parent))ancestors.unshift(n);
    const crumbs=ancestors.map(n=>n===folder?'<strong aria-current="location">'+esc(n.label)+'</strong>':
      '<button type="button" data-folder="'+esc(n.path)+'">'+esc(n.label)+'</button>').join('<span aria-hidden="true">›</span>');
    const children=folder.children.map(n=>'<button type="button" class="folder-row" data-folder="'+esc(n.path)+'"><span class="folder-icon" aria-hidden="true"></span><strong>'+esc(n.label)+'</strong><small>'+n.count+' 篇</small><span aria-hidden="true">›</span></button>').join("");
    const files=folder.docs.map(d=>'<button type="button" class="folder-file" data-act="doc" data-path="'+esc(d.path)+'">'+esc(d.title)+'</button>').join("");
    return '<div class="library-crumbs" role="group" aria-label="目录路径">'+crumbs+'</div><div class="library-entries">'+children+files+'</div>';
  }
  function normalize(path) {
    const result=[];
    for(const part of path.split("/")){
      if(!part||part===".")continue;
      if(part===".."){if(!result.length)return "";result.pop();}else result.push(part);
    }
    return result.join("/");
  }
  function unpack(raw){
    try{return decodeURIComponent(raw);}catch{return raw;}
  }
  function target(href,env,image){
    const cut=href.indexOf("#"),dest=unpack(cut<0?href:href.slice(0,cut)),fragment=unpack(cut<0?"":href.slice(cut+1));
    if(!dest)return {path:env.path,fragment};
    if(/^(?:[a-z][a-z\d+.-]*:|[\\/]{2})/i.test(dest)||dest.includes("\\"))return {};
    const name=image||/\.md$/i.test(dest)?dest:dest+".md";
    const dir=env.path.slice(0,env.path.lastIndexOf("/")+1);
    const rooted=normalize(name),relative=normalize(dir+name);
    if(image)return {path:/^(wiki|raw)\//.test(dest)?rooted:relative};
    const {paths,names}=env.catalog;
    return {path:paths.has(relative)?relative:paths.has(rooted)?rooted:names.get(name),fragment};
  }
  function reference(dest,caption,env,image){
    const link=target(dest,env,image),path=link.path;
    if(image){
      const label=caption||unpack(dest).split("/").pop();
      if((env.desktop || window.StationImages?.has(path||"")) && path && /\.(png|jpe?g|webp|gif)$/i.test(path) && /^(raw\/(?:90-Attachments|10-Projects|40-Learning)|wiki)\//.test(path))
        return '<img loading="lazy" decoding="async" src="'+(env.desktop?"/api/wiki-image":"https://app.invalid/wiki-image")+'?path='+esc(encodeURIComponent(path))+'" alt="'+esc(label)+'">';
      return '<span class="note-attachment">'+esc(label)+' <small>· '+(env.desktop?"附件":'<a href="zhixing://wiki-images">导入离线配图</a>')+'</small></span>';
    }
    if(!path)return '<span class="note-unresolved" title="当前笔记库未找到唯一目标">'+esc(caption)+'</span>';
    return '<button type="button" class="inline-link" data-act="doc" data-path="'+esc(path)+'" data-fragment="'+esc(link.fragment||"")+'">'+esc(caption)+'</button>';
  }
  md.inline.ruler.before("html_inline","note-break",(state,silent)=>{
    const match=/^<br\s*\/?\s*>/i.exec(state.src.slice(state.pos));
    if(!match)return false;
    if(!silent)state.push("hardbreak","br",0);
    state.pos+=match[0].length;return true;
  });
  md.inline.ruler.before("link","obsidian",(state,silent)=>{
    const rest=state.src.slice(state.pos);
    if(!rest.startsWith("[[")&&!rest.startsWith("![["))return false;
    const m=/^(!?)\[\[([^\]\n]+)\]\]/.exec(rest);if(!m)return false;
    if(!silent){
      const [dest,...alias]=m[2].split("|"),image=!!m[1];
      const label=alias.join("|");
      const t=state.push("wiki_reference","",0);
      t.meta={dest,caption:image&&/^\d+(?:x\d+)?$/.test(label)?"":label||(image?"":dest.split("/").pop()),image};
    }
    state.pos+=m[0].length;return true;
  });
  md.renderer.rules.wiki_reference=(ts,i,opts,env)=>{const m=ts[i].meta;return reference(m.dest,m.caption,env,m.image);};
  md.renderer.rules.image=(ts,i,opts,env)=>reference(ts[i].attrGet("src"),ts[i].content,env,true);
  md.core.ruler.after("inline","note-links",state=>{
    for(const token of state.tokens){
      const children=token.children;if(!children)continue;
      for(let i=0;i<children.length;i++){
        const t=children[i];
        if(t.type!=="link_open")continue;
        const href=t.attrGet("href"),dest=target(href,state.env,false);
        const end=children.findIndex((c,j)=>j>i&&c.type==="link_close");
        if(end<0)continue;
        if(dest.path){
          t.tag=children[end].tag="button";t.attrs=[["type","button"],["class","inline-link"],["data-act","doc"],["data-path",dest.path],["data-fragment",dest.fragment||""]];
        }else if(state.env.desktop&&/^https?:\/\//i.test(href)){
          t.attrSet("target","_blank");t.attrSet("rel","noopener noreferrer");
        }else{t.tag=children[end].tag="span";t.attrs=[["class","note-unresolved"]];}
      }
    }
  });
  md.inline.ruler.before("escape","note-math",(state,silent)=>{
    const src=state.src,start=state.pos;
    if(src[start]!=="$"||src[start+1]==="$"||!src[start+1]||/\s/.test(src[start+1]))return false;
    let end=start+1;
    while(end<state.posMax && src[end]!=="\n"){
      if(src[end]==="\\"){end+=2;continue;}
      if(src[end]==="$"&&!/\s/.test(src[end-1]))break;
      end++;
    }
    if(end<=start+1||end>=state.posMax||src[end]!=="$")return false;
    if(!silent)state.push("formula_inline","",0).content=src.slice(start+1,end);
    state.pos=end+1;return true;
  });
  md.block.ruler.before("fence","note-display",(state,line,last,silent)=>{
    const text=n=>state.src.slice(state.bMarks[n]+state.tShift[n],state.eMarks[n]);
    const first=text(line).trim();
    if(!first.startsWith("$$")||state.sCount[line]-state.blkIndent>=4)return false;
    let end=line,formula;
    if(first.length>3 && first.endsWith("$$"))formula=first.slice(2,-2);
    else{
      for(end=line+1;end<last&&text(end).trim()!=="$$";end++){}
      if(end===last)return false;
      formula=first.slice(2)+"\n"+state.getLines(line+1,end,state.blkIndent,false);
    }
    if(silent)return true;
    const t=state.push("formula_display","",0);t.map=[line,end+1];t.content=formula.trim();state.line=end+1;return true;
  },{alt:["paragraph","reference","blockquote","list"]});
  function math(formula,display){
    try{
      const markup=window.temml.renderToString(formula,{displayMode:display,throwOnError:true,trust:false,maxExpand:500});
      return display?'<div class="note-formula">'+markup+'</div>':'<span class="note-inline-math">'+markup+'</span>';
    }catch{return '<code class="note-math-source">'+esc(formula)+'</code>';}
  }
  md.renderer.rules.formula_inline=(ts,i)=>math(ts[i].content,false);
  md.renderer.rules.formula_display=(ts,i)=>math(ts[i].content,true);
  function jump(article,fragment){
    if(!article||!fragment)return false;
    const normalizeHeading=s=>s.trim().toLocaleLowerCase().replace(/\s+/g,"-");
    const heading=Array.from(article.querySelectorAll("[data-heading]")).find(h=>h.id===fragment||normalizeHeading(h.dataset.heading)===normalizeHeading(fragment));
    if(heading){heading.scrollIntoView({block:"start"});heading.focus({preventScroll:true});return true;}
    return false;
  }
  function render(body,docs,path,desktop,title){
    const env={catalog:index(docs),path,desktop};
    const source=body.replace(/^\uFEFF/,"").replace(/^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/,"");
    const tokens=md.parse(source,env),outline=[];
    for(let i=0;i<tokens.length;i++){
      const t=tokens[i];
      if(t.type==="blockquote_open"){
        const first=tokens[i+2]?.children?.[0];
        const callout=first?.type==="text"&&/^\[!(NOTE|TIP|WARNING|IMPORTANT|CAUTION)\][+-]?\s*/i.exec(first.content);
        if(callout){t.attrJoin("class","note-callout");first.content=first.content.slice(callout[0].length)||"提示";}
      }
      if(t.type==="heading_open"){
        const label=tokens[i+1].content,level=Number(t.tag[1]);
        if(i===0 && level===1 && label.trim()===title){tokens.splice(i,3);i--;continue;}
        const id="note-section-"+(outline.length+1);
        t.attrSet("id",id);t.attrSet("data-heading",label);t.attrSet("tabindex","-1");
        outline.push({id,level,label});
      }
      if(t.type==="inline" && tokens[i-2]?.type==="list_item_open"){
        const first=t.children?.[0],m=first?.type==="text"&&/^\[([ xX])\]\s+/.exec(first.content);
        if(m){first.content=(m[1]===" "?"☐  ":"☑  ")+first.content.slice(m[0].length);}
      }
    }
    const toc=outline.length>1?'<details class="note-outline"><summary>文章目录 · '+outline.length+' 节</summary>'+outline.map(h=>'<button type="button" class="outline-level-'+h.level+'" data-jump="'+h.id+'">'+esc(h.label)+'</button>').join("")+'</details>':"";
    return toc+md.renderer.render(tokens,md.options,env);
  }
  document.addEventListener("click",event=>{
    const button=event.target.closest("[data-jump]");
    if(!button)return;
    const article=button.closest(".noteReader");if(!article)return;
    button.closest("details").open=false;jump(article,button.dataset.jump);
  });
  window.stationNotes={render,index,folderView,jump};
})();
