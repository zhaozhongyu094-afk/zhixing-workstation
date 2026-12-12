/* Shared offline timetable for the desktop and the Android WebView. */
(function () {
  "use strict";
  const minutes = t => Number(t.slice(0,2))*60+Number(t.slice(3,5));
  const hhmm = m => String(Math.floor(m/60)).padStart(2,"0")+":"+String(m%60).padStart(2,"0");
  function add(parent,tag,text,cls) {
    const el=document.createElement(tag);
    if(cls)el.className=cls;
    if(text!=null)el.textContent=text;
    parent.appendChild(el);
    return el;
  }
  function lanes(rows) {
    const result=[[]];
    for(const row of rows.sort((a,b)=>a.start-b.start || b.end-a.end)){
      let lane=result.find(list=>!list.length || list[list.length-1].end<=row.start);
      if(!lane){lane=[];result.push(lane);}
      lane.push(row);
    }
    return result;
  }
  const compactNames=new Map([
    ["大学英语3","英语 3"],["毛泽东思想和中国特色社会主义理论体系概论","毛概"],["数字电子技术","数电"],
    ["复变函数与积分变换","复变与积分变换"],["体育3：排球（男）","排球（男）"]
  ]);
  function compactPlace(place) {
    return place.replace(/^综合楼(?=[A-Z])/,"综").replace(/^教学楼(?=[0-9])/,"教").replace(/^常规地点待核$/,"地点待核");
  }
  function render(host,days,periods,events,today,open,allEvents,options={}) {
    host.textContent="";
    const source=allEvents||events;
    // Keep a weekend column if it still has a class this week or later.
    const weekend=new Set(source.filter(e=>e.date>=days[0]).map(e=>new Date(e.date+"T00:00:00Z").getUTCDay()));
    days=days.filter((_,i)=>i<5 || weekend.has((i+1)%7));
    const times=periods.filter(p=>Array.isArray(p)&&p.length===2).map(p=>p.map(minutes)).filter(p=>Number.isFinite(p[0])&&p[0]<p[1]);
    const all=events.filter(e=>days.includes(e.date) && /^\d\d:\d\d$/.test(e.start) && /^\d\d:\d\d$/.test(e.end) && e.start<e.end)
      .map(e=>({e,start:minutes(e.start),end:minutes(e.end)}));
    const subjects=Array.from(new Set(events.filter(e=>!String(e.kind).includes("实验")).map(e=>e.title))).sort();
    const colors=new Map(subjects.map((subject,i)=>[subject,"c"+(i%10)]));
    const points=new Set();times.forEach(p=>p.forEach(t=>points.add(t)));all.forEach(r=>{points.add(r.start);points.add(r.end);});
    const ticks=Array.from(points).sort((a,b)=>a-b);
    const columns=days.map(d=>lanes(all.filter(r=>r.e.date===d)));
    const scroll=add(host,"div",null,"tt-scroll");scroll.tabIndex=0;scroll.setAttribute("aria-label","按星期和节次排列的周课表");
    const table=add(scroll,"table",null,"tt-table");if(columns.some(day=>day.length>1))table.classList.add("tt-overlap");
    const group=add(table,"colgroup");add(group,"col",null,"tt-axis-col");
    const tracks=columns.reduce((count,list)=>count+list.length,0);
    if(options.compact)table.style.setProperty("--tt-tracks",tracks);
    columns.forEach(list=>list.forEach(()=>{const col=add(group,"col");col.style.width="calc((100% - var(--tt-axis)) / "+(options.compact?tracks:days.length*list.length)+")";}));
    const header=add(add(table,"thead"),"tr"),corner=add(header,"th","节次");corner.scope="col";
    days.forEach((d,i)=>{
      const th=add(header,"th",null,d===today?"tt-today":"");th.colSpan=columns[i].length;th.scope="col";
      add(th,"strong","周"+"日一二三四五六"[new Date(d+"T00:00:00Z").getUTCDay()]);add(th,"small",Number(d.slice(5,7))+"/"+Number(d.slice(8)));
    });
    const body=add(table,"tbody"),top=new Map();
    let used=0;
    for(let i=0;i<ticks.length-1;i++){
      const t=ticks[i],end=ticks[i+1],idx=times.findIndex(p=>p[0]<=t&&t<p[1]);
      const prior=times.filter(p=>p[1]<=t),next=times.find(p=>p[0]>t);
      const from=idx>=0?times[idx][0]:prior.length?prior[prior.length-1][1]:ticks[0];
      const to=idx>=0?times[idx][1]:next?next[0]:ticks[ticks.length-1];
      const longGap=idx<0 && to-from>=45;
      let height=(end-t)/(to-from)*(idx>=0?43:longGap?25:5);
      // A course can span several ticks or be split by an overlapping course.
      // Count only its own rows. Reserve 44px of touch area plus card insets.
      top.set(t,used);
      for(const r of all)if(r.end===end)height=Math.max(height,49-(used-top.get(r.start)));
      const row=add(body,"tr",null,idx<0?"tt-gap":"");
      height=Math.max(2,height);used+=height;
      row.style.height=height+"px";
      if(t===from){
        const th=add(row,"th",null,"tt-axis");th.rowSpan=ticks.indexOf(to)-i;th.scope="rowgroup";
        if(idx>=0){add(th,"strong",String(idx+1));add(th,"small",hhmm(t));}
        else if(longGap){add(th,"small",!prior.length?"课前":!next?"课后":t<12*60?"午间":"傍晚");if(!next)add(th,"small",hhmm(to));}
        else th.setAttribute("aria-label","课间");
      }
      columns.forEach((day,dayIndex)=>day.forEach(lane=>{
        const item=lane.find(r=>r.start<=t && t<r.end);
        if(item && item.start!==t)return;
        const cell=add(row,"td",null,days[dayIndex]===today?"tt-current-col":"");
        if(!item)return;
        const e=item.e;
        cell.rowSpan=ticks.indexOf(item.end)-i;
        const card=add(cell,"button",null,"tt-card tt-"+(String(e.kind).includes("实验")?"lab":colors.get(e.title)));card.type="button";
        if(e.id)card.dataset.recordId="events/"+e.id;
        card.setAttribute("aria-label",[e.date,e.start+"–"+e.end,e.title,e.place||"地点待核",e.kind].join("，"));
        card.title=card.getAttribute("aria-label");card.onclick=()=>open(e);
        add(card,"strong",options.compact?(compactNames.get(e.title)||e.title):e.title);
        if(e.place)add(card,"span",options.compact?compactPlace(e.place):e.place);
        if(options.compact && item.end-item.start<=50)card.classList.add("tt-short");
        add(card,"small",e.start+"–"+e.end);
      }));
    }
    if(!all.length)add(host,"p","本周暂无符合条件的已排课程。","tt-empty");
    if(!times.length && !all.length)scroll.hidden=true;
  }
  window.stationWeek={render};
})();
