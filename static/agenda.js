/* Desktop and offline phone share calendar rules, never the user's access scope.
   Callers supply only rows that are visible on the current device. */
window.stationAgenda=(()=>{
  "use strict";
  const subjects=new Set(["理论课","课程","网课","数电实验","电路实验","实验","实验课","课程实验","实践","实践课","其他教学环节","考试","智慧树网课考试"]);
  const cancelledStatuses=new Set(["已取消","取消","已撤销","已停课","停课"]);
  const validClock=/^(?:[01]\d|2[0-3]):[0-5]\d$/;
  const cancelled=row=>Boolean(row.cancelled || cancelledStatuses.has(row.status));
  const course=row=>subjects.has(row.kind) && !row.archived && !cancelled(row);
  const timed=row=>validClock.test(row.start) && validClock.test(row.end) && row.start<row.end;
  function upcoming(snapshot,day,clock){
    return (snapshot?.events||[]).filter(row=>course(row) && timed(row) && row.date &&
      (row.date>day || row.date===day && row.end>clock)
    ).sort((a,b)=>(a.date+a.start).localeCompare(b.date+b.start));
  }

  // Candidate dates and internal preparation are never member deadlines.
  function memberDeadline(snapshot,day,clock){
    return (snapshot?.activities||[]).filter(row=>{
      const member=row.category==="成员提交截止" || !row.category && row.status==="截止已明确";
      if(!member || !row.id || !row.date || row.until || row.archived || cancelled(row))return false;
      if(row.wikiReview?.status==="pending" || !["截止已明确","已确认","进行中","已确定","已核实","已核对"].includes(row.status))return false;
      if(row.time && !validClock.test(row.time))return false;
      return row.date>day || row.date===day && (!row.time || row.time>=clock);
    }).sort((a,b)=>(a.date+(a.time||"23:59")).localeCompare(b.date+(b.time||"23:59")))[0];
  }

  function deadline(snapshot,day,clock,local=[]){
    const member=memberDeadline(snapshot,day,clock);
    let result=member && {item:member,domain:"activities",day:member.date,time:member.time};
    for(const [domain,items] of [["notes",local],["tasks",snapshot?.tasks||[]]]){
      for(const item of items){
        if(item.done || !item.due || item.due<day || (result && result.day<=item.due))continue;
        result={item,domain,day:item.due};
      }
    }
    return result;
  }

  function forDay(snapshot,day,today,clock){
    const actual=day===today;
    const all=(snapshot?.events||[]).filter(e=>e.date===day && !e.archived)
      .sort((a,b)=>(a.start||"~").localeCompare(b.start||"~"));
    const courses=all.filter(course);
    const remaining=upcoming(snapshot,day,actual?clock:"00:00");
    const next=remaining[0]?.date===day?remaining[0]:undefined;
    const later=actual && !next?remaining[0]:undefined;
    const untimed=courses.find(e=>!timed(e));
    const current=Boolean(next && actual && next.start<=clock);
    const conflicts=new Set();
    let latest;
    for(const row of all){
      if(cancelled(row)||!timed(row))continue;
      if(latest && latest.end>row.start){conflicts.add(row);conflicts.add(latest);}
      if(!latest || latest.end<row.end)latest=row;
    }
    return {day,actual,clock,all,courses,next,current,untimed,later,conflicts};
  }

  function timeKey(snapshot,day,clock){
    const live=upcoming(snapshot,day,clock)[0];
    const deadline=memberDeadline(snapshot,day,clock);
    return [live?.date,live?.start,live?.end,Number(Boolean(live && live.date===day && live.start<=clock)),deadline?.id].join("|");
  }
  return {cancelled,course,timed,upcoming,memberDeadline,deadline,forDay,timeKey};
})();
