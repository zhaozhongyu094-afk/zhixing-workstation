/* The caller supplies only visible subjects, and owns all reads and writes. */
window.stationReview=(()=>{
  "use strict";
  let selected="",filter="all",term="";
  const key=row=>row.term && row.id ? row.term+"/"+row.id : "";
  function order(rows,today){
    // An actual assessment time is never inferred from a planned review.
    function rank(row){
      if(row.examDate && row.examDate<today)return 3;
      if(row.reviewDate && row.reviewDate<=today)return 0;
      return row.examDate || row.reviewDate?1:2;
    }
    const date=row=>[row.examDate,row.reviewDate].filter(Boolean).sort()[0]||"";
    return [...rows].sort((a,b)=>rank(a)-rank(b) || date(a).localeCompare(date(b)) ||
      (a.examTime||"").localeCompare(b.examTime||"") || a.title.localeCompare(b.title,"zh-CN"));
  }
  function dateLabel(date,today){
    return date && date.slice(0,4)===today?.slice(0,4)?Number(date.slice(5,7))+"月"+Number(date.slice(8))+"日":date;
  }
  function hint(row,today){
    return row.examDate?[dateLabel(row.examDate,today),row.examTime,"考核"].filter(Boolean).join(" "):"考核日期待核";
  }
  function add(parent,tag,cls,text){
    const item=document.createElement(tag);
    if(cls)item.className=cls;
    if(text!=null)item.textContent=text;
    parent.append(item);
    return item;
  }
  function button(parent,cls,text,click){
    const control=add(parent,"button",cls,text);
    control.type="button";control.onclick=click;
    return control;
  }
  function reset(){selected="";filter="all";term="";}
  function select(row,resume=false){
    if(!resume || term!==row.term || (filter!=="all" && row.reviewed!==(filter==="done")))filter="all";
    term=row.term;selected=key(row);
  }
  function shortcut(parent,subjects,today,open){
    const rows=order(subjects,today).filter(row=>key(row));
    if(!rows.length)return;
    const next=rows.find(row=>!row.reviewed && (!row.examDate||row.examDate>=today))||rows.find(row=>!row.reviewed);
    const target=next||rows[0];
    const link=button(parent,"review-shortcut","",()=>open(target));
    const known=rows.every(row=>typeof row.reviewed==="boolean"),done=rows.filter(row=>row.reviewed).length;
    if(known){
      const ring=add(link,"i","review-ring");
      ring.style.setProperty("--done",360*done/rows.length+"deg");
      ring.setAttribute("aria-hidden","true");
    }
    add(link,"small","",known?"期末复习 · "+done+"/"+rows.length:"期末复习");
    add(link,"strong","",next?next.title:"已全部复习");
    add(link,"span","",next?hint(next,today):rows.length+" 科");
  }
  function mount(host,subjects,options){
    const rows=order(subjects,options.today);
    const identity=rows[0]?.term||"";
    if(term!==identity){reset();term=identity;}
    const tracking=rows.some(row=>typeof row.reviewed==="boolean");
    const done=rows.filter(row=>row.reviewed===true).length;
    const total=rows.filter(row=>typeof row.reviewed==="boolean").length;
    const tabs=[["all","全部",rows.length],["open","待复习",total-done],["done","已复习",done]];
    if(!tracking)filter="all";

    function paint(focus){
      host.replaceChildren();
      const head=add(host,"div","review-head");
      add(head,"h2","",tracking?"复习进度":"期末复习");
      if(tracking){
        const count=add(head,"span","review-count");
        add(count,"strong","",done);
        add(count,"span",""," / "+total+" 科已复习");
        count.setAttribute("role","status");
        const progress=add(host,"div","review-progress");
        progress.setAttribute("role","progressbar");progress.setAttribute("aria-label","已复习科目");
        progress.setAttribute("aria-valuemin","0");progress.setAttribute("aria-valuemax",total);
        progress.setAttribute("aria-valuenow",done);
        progress.dataset.term=identity;
        add(progress,"i","").style.transform="scaleX("+(done/total)+")";
      }
      if(options.caption)add(host,"p","review-caption",options.caption);
      if(!rows.length){add(host,"p","review-empty",options.empty);return;}
      if(tracking){
        const controls=add(host,"div","review-filters");
        controls.setAttribute("role","group");controls.setAttribute("aria-label","复习状态");
        for(const [id,name,n] of tabs){
          const b=button(controls,"",name+" "+n,()=>{
            if(filter===id)return;
            stationMotion.switchGroup(controls,()=>{
              const direction=tabs.findIndex(t=>t[0]===id)-tabs.findIndex(t=>t[0]===filter);
              const interrupted=stationMotion.frame(host,"filter");
              filter=id;paint("filter");
              stationMotion.scene(host.querySelector(".review-layout,.review-empty"),direction,"filter",false,interrupted);
              return host.querySelector(".review-filters");
            });
          });
          b.setAttribute("aria-pressed",String(id===filter));
        }
      }
      const visible=rows.filter(r=>filter==="all" || r.reviewed===(filter==="done"));
      if(!visible.length){
        const empty=add(host,"div","review-empty",filter==="open"?"当前科目已全部复习。":"还没有标记已复习的科目。");
        button(empty,"review-link","查看全部",()=>{filter="all";paint("filter");stationMotion.scene(host.querySelector(".review-layout"),-1,"filter");});
      }else{
        const layout=add(host,"div","review-layout");
        const list=add(layout,"div","review-subjects");
        const current=visible.find(row=>selected && key(row)===selected)||visible.find(row=>!row.reviewed)||visible[0];
        selected=key(current);
        const detail=add(layout,"section","review-detail");
        detail.setAttribute("aria-label","科目详情");
        for(const row of visible){
          const item=button(list,"review-subject","",()=>{
            const old=list.querySelector('[aria-pressed=true]');
            if(old===item)return;
            const direction=Array.from(list.children).indexOf(item)-Array.from(list.children).indexOf(old);
            selected=key(row);
            for(const control of list.children)control.setAttribute("aria-pressed",String(control===item));
            show(row);reveal();
            stationMotion.scene(detail,direction,"subject");
            if(detail.getBoundingClientRect().top>=innerHeight-100)detail.scrollIntoView({block:"start"});
          });
          item.dataset.subjectKey=key(row);
          if(row.reviewed)item.setAttribute("aria-label",row.title+"，"+hint(row,options.today)+"，已复习");
          item.setAttribute("aria-pressed",String(row===current));
          add(item,"strong","",row.title);
          add(item,"span","",hint(row,options.today));
          if(row.reviewed===true)add(item,"small","","✓").setAttribute("aria-label","已复习");
        }
        function show(row){
          detail.replaceChildren();
          detail.dataset.finalsSubject=row.id||"";
          detail.dataset.studyId="review/"+key(row);
          const heading=add(detail,"h3","",row.title);
          heading.tabIndex=-1;
          if(row.action)add(detail,"p","review-action",row.action);
          const actions=add(detail,"div","review-actions");
          if(options.focus && key(row))button(actions,"review-start","进入专注",()=>options.focus(row));
          options.status(row,actions,detail);
          if(!actions.children.length)actions.remove();
          const dates=add(detail,"dl","review-dates");
          add(dates,"dt","","考核安排");
          const time=[row.examTime,row.examEnd].filter(Boolean).join("–");
          const exam=[row.examDate,time].filter(Boolean);
          add(dates,"dd","",[row.examDate?"":"考核日期待核",...exam].filter(Boolean).join(" · "));
          if(row.place){add(dates,"dt","","地点");add(dates,"dd","",row.place);}
          add(dates,"dt","","建议复习日");add(dates,"dd","",row.reviewDate||"未指定");
          if(row.kind){add(dates,"dt","","考核方式");add(dates,"dd","",row.kind);}
          if(row.scope?.length){
            add(detail,"h4","","范围与要求");
            const scope=add(detail,"ul","review-scope");
            for(const line of row.scope)add(scope,"li","",line);
          }
          if(!row.term && row.reason)add(detail,"p","review-caption",row.reason);
          const sources=add(detail,"div","review-links");
          for(const ref of options.sources(row)){
            button(sources,"review-link",ref.label,()=>ref.open());
          }
          if(row.templateUrl?.startsWith("https://")){
            const link=add(sources,"a","review-link","老师原模板 ↗");
            link.href=row.templateUrl;link.target="_blank";link.rel="noopener noreferrer";
          }
          if(!sources.children.length)add(sources,"small","",options.sourceMissing||"当前资料库没有对应原文");
        }
        show(current);
        function reveal(){
          if(!list.isConnected)return;
          const active=list.querySelector('[aria-pressed=true]');
          const a=active.getBoundingClientRect(),b=list.getBoundingClientRect();
          if(a.left<b.left || a.right>b.right)list.scrollLeft+=a.left-b.left;
          if(a.top<b.top || a.bottom>b.bottom)list.scrollTop+=a.top-b.top;
        }
        requestAnimationFrame(reveal);
      }
      if(focus==="filter")host.querySelector('.review-filters [aria-pressed=true]')?.focus({preventScroll:true});
    }
    paint();
  }
  function fraction(){
    const bar=document.querySelector(".review-progress");
    if(!bar || !bar.clientWidth)return;
    return bar.firstChild.getBoundingClientRect().width/bar.getBoundingClientRect().width;
  }
  function feedback(row,from){
    const bar=document.querySelector(".review-progress");
    if(!bar || bar.dataset.term!==row.term || from==null)return;
    stationMotion.progress(bar.firstChild,from,Number(bar.getAttribute("aria-valuenow"))/Number(bar.getAttribute("aria-valuemax")));
    if(document.querySelector(".review-detail")?.dataset.finalsSubject===row.id)
      stationMotion.scene(document.querySelector(".review-actions [aria-pressed]"),0,"status");
  }
  // Search may temporarily select a different subject. Restore IDs, never
  // copied progress, and let mount validate them against the latest term.
  function position(){return {selected,filter,term};}
  function restore(mark){
    if(mark && mark.term===term){selected=mark.selected;filter=mark.filter;}
  }
  return {mount,shortcut,key,select,reset,hint,fraction,feedback,position,restore};
})();
