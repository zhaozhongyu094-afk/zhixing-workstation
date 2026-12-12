import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";
import test from "node:test";

const shared=readFileSync(new URL("./static/workstation.js",import.meta.url),"utf8").split("/* Desktop workstation */")[0];
const view={window:{},matchMedia:()=>({matches:false})};
runInNewContext(readFileSync(new URL("./static/agenda.js",import.meta.url),"utf8"),view);
runInNewContext(shared,view);
const {changeInbox}=view.window.stationItems;
const change=(seq)=>({seq,id:"experiment",domain:"events",action:"updated",fields:[{key:"place",before:"A302",after:"B205"}]});
const snap=(head,rows)=>({journalHead:head,events:[{id:"experiment",date:"2099-08-01"}],changes:rows});

test("first 2.0 snapshot is a baseline even if its journal pages arrive later",()=>{
  let saved=null;
  const inbox=changeInbox(()=>saved,v=>{saved=v;});
  inbox.observe({events:[]});
  assert.equal(saved,null);
  inbox.observe(snap(20,[]));
  const s=snap(21,[change(21),change(20)]);
  inbox.observe(s);
  assert.equal(inbox.attention(s,change(20)),false);
  assert.equal(inbox.attention(s,change(21)),true);
});

test("opening one item, all items and restarting retain distinct read positions",()=>{
  let saved=null;
  const open=()=>changeInbox(()=>saved,v=>{saved=JSON.parse(JSON.stringify(v));});
  const a=open(),base=snap(10,[change(10)]);a.observe(base);
  const s=snap(13,[change(13),change(12),change(11)]);
  a.observe(s);a.readOne(s,change(13));
  const b=open();b.observe(s);
  assert.equal(b.attention(s,change(13)),false);
  assert.equal(b.attention(s,change(11)),true);
  b.readOne(s,change(11));
  assert.equal(saved.through,11);
  assert.equal(b.attention(s,change(12)),true);
  b.readAll(s);
  assert.equal(saved.through,13);
  a.observe(s);
  assert.equal(a.attention(s,change(12)),false);
  assert.equal(a.attention(s,change(14)),true);
  assert.equal(s.changes.length,3);
});

test("past lessons and completed tasks stay in the history without an alert",()=>{
  const inbox=changeInbox(()=>null,()=>{});inbox.observe(snap(1,[]));
  const s={events:[{id:"experiment",date:"2000-01-01"}],tasks:[{id:"t",done:true}],changes:[]};
  assert.equal(inbox.attention(s,change(2)),false);
  assert.equal(inbox.attention(s,{...change(3),domain:"tasks",id:"t"}),false);
  assert.equal(inbox.attention(s,{...change(4),domain:"activities",id:"a",action:"removed"}),true);
});


test("next class matches widget boundaries across midnight and skips incomplete or cancelled slots",()=>{
  const next=view.window.stationItems.next;
  const course=(id,date,start,end,status)=>({id,kind:"实验",date,start,end,status});
  const data={events:[course("past","2026-11-30","20:00","21:30"),course("cancel","2026-12-01","08:00","09:00","已取消"),
    course("bad","2026-12-01","08:00","07:00"),course("unknown","2026-12-01","待定","10:00"),course("current","2026-12-01","10:00","11:00")]};
  assert.equal(next(data,"2026-11-30","23:59").id,"current");
  assert.equal(next(data,"2026-12-01","00:00").id,"current");
  assert.equal(next(data,"2026-12-01","10:35").id,"current");
  assert.equal(next(data,"2026-12-01","11:00"),undefined);
});

test("a later week cannot replace today's deadline or an untimed course",()=>{
  const {forDay,deadline,timeKey}=view.window.stationAgenda;
  const day="2026-12-13",tomorrow="2026-12-14";
  const lab={id:"A",title:"实验",kind:"实验",date:tomorrow,start:"09:00",end:"10:00"};
  const due={id:"d",category:"成员提交截止",date:day,time:"17:00",status:"已确认"};
  const snapshot={events:[lab,{...lab,id:"old",date:day,cancelled:true}],
    activities:[{...due,id:"draft",status:"待核",time:"09:00"},{...due,id:"internal",category:"内部计划",time:"10:00"},due],
    tasks:[{id:"t",due:tomorrow}]};
  const empty=forDay(snapshot,day,day,"14:00");
  assert.equal(empty.next,undefined);
  assert.equal(empty.later,lab);
  assert.equal(deadline(snapshot,day,"17:00").item,due);
  assert.equal(deadline(snapshot,day,"17:01").domain,"tasks");
  assert.notEqual(timeKey(snapshot,day,"17:00"),timeKey(snapshot,day,"17:01"));
  assert.equal(deadline(snapshot,day,"17:01",[{id:"local",due:day}]).domain,"notes");
  snapshot.events.push({...lab,id:"unknown",date:day,start:""});
  assert.equal(forDay(snapshot,day,day,"14:00").untimed.id,"unknown");
  assert.equal(forDay(snapshot,tomorrow,day,"14:00").next,lab);
});

test("overlapping courses use occurrence identity and half-open time ranges",()=>{
  const day="2026-12-11";
  const lab={kind:"电路实验",title:"同名实验",date:day,start:"09:00",end:"10:00"};
  const rows=[{...lab,id:"a"},{...lab,id:"b",start:"09:30"},{...lab,id:"c",start:"10:00",end:"10:45"},
    {...lab,id:"cancelled",status:"停课"},{...lab,id:"archived",archived:true}];
  const model=view.window.stationAgenda.forDay({events:rows},day,day,"09:30");
  assert.equal(model.current,true);
  assert.deepEqual([...model.conflicts].map(row=>row.id).sort(),["a","b"]);
  assert.equal(view.window.stationAgenda.forDay({events:rows},day,day,"10:00").next.id,"c");
});
