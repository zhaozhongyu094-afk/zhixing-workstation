/* Session-only list positions. Never serialize row text or input values. */
window.stationPosition=(()=>{
  "use strict";
  const selector=[
    "[data-record-id]:not(.hero-record)", "[data-project]", "[data-note]", "[data-study-id]",
    ".today-row[data-view-id]", "[data-view-action=dailyActivity][data-view-id]", ".v-doc-row[data-path]", ".wiki-list [data-path]",
    ".folder-row[data-folder]", ".folder-file[data-path]", "[data-daily-project]", ".pj-name[data-id]"
  ].join(",");
  function key(row){
    const d=row.dataset;
    if(d.recordId)return "record/"+d.recordId;
    if(d.project)return "project/"+d.project;
    if(d.note)return "note/"+d.note;
    if(d.studyId)return "study/"+d.studyId;
    if(d.viewId)return [d.viewAction,d.domain,d.viewId].join("/");
    if(d.path)return "doc/"+d.path;
    if(d.folder)return "folder/"+d.folder;
    return (d.dailyProject||d.id) ? "project/"+(d.dailyProject||d.id) : null;
  }
  function capture(root,edge=0){
    const mark={y:window.scrollY};
    if(mark.y<1)return mark;
    const rows=Array.from(root.querySelectorAll(selector));
    const index=rows.findIndex(node=>{
      const rect=node.getBoundingClientRect();
      return rect.height && rect.bottom>edge && rect.top<innerHeight && key(node);
    });
    if(index>=0){
      mark.keys=[rows[index],rows[index+1],rows[index-1]].filter(Boolean).map(key).filter(Boolean);
      mark.top=rows[index].getBoundingClientRect().top;
    }
    return mark;
  }
  function restore(root,mark,onMissing){
    if(mark?.keys){
      const rows=Array.from(root.querySelectorAll(selector));
      for(const id of mark.keys){
        const row=rows.find(node=>key(node)===id && node.getClientRects().length);
        if(!row)continue;
        window.scrollBy(0,row.getBoundingClientRect().top-mark.top);
        if(id!==mark.keys[0])onMissing?.(row);
        return;
      }
      onMissing?.(null);
    }
    window.scrollTo(0,mark?.y||0);
  }
  return {capture,restore};
})();
