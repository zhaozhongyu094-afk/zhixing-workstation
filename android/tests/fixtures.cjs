// Offline interaction harness. All pages, users, notes and bridge calls are synthetic.
const fs=require("node:fs"),path=require("node:path");
const today="2026-12-11",stamp=today+"T08:15:00+08:00",term="2026-2027-1";
function fixture(){
  const events=["电路实验","信号与系统"].map((title,i)=>({
    id:"e"+i,date:today,title,start:i?"10:00":"09:00",end:i?"10:45":"09:45",kind:i?"课程":"电路实验",
    place:i?"主楼 C306":"实验楼 B205",revision:1,status:"已确认"
  }));
  const changes=events.map((e,i)=>({id:e.id,title:e.title,seq:2-i,domain:"events",at:stamp,fields:[{key:"place",before:"B103",after:e.place}]}));
  const docs=["电路笔记","响应曲线"].map((title,i)=>({path:"wiki/"+i+".md",title,sourceRef:(i?"b":"a").repeat(64),summary:"学习依据",updated:today}));
  const projects=[{id:"project",name:"声学课题",next:"检查记录",phase:"进行中",description:"测量参数",field:"信号",chats:[],git:{branch:"main"}}];
  const finals=["模拟电子","信号分析","数字电路"].map((title,i)=>({id:"s"+i,term,title,origin:"finals",reviewed:false,reviewRev:0,action:"读一篇资料",reviewDate:today,examDate:"2026-12-2"+i,scope:["章节练习"],sourceRef:docs[0].sourceRef,source:docs[0].path}));
  const study=[{origin:"study",id:"plan1",title:"预习电路",eventId:"e0",sourceRef:docs[0].sourceRef,source:docs[0].path,sourceAvailable:true,action:"检查波形",doneWhen:"核对单位"}];
  return {today,checked:stamp,captured:stamp,semester:"2026-09-07",fromDate:"2026-09-07",periodTimes:[["09:00","09:45"],["10:00","10:45"]],
    events,docs,projects,changes,journalHead:2,journalReceived:2,tasks:[{title:"提交记录",id:"task",revision:1,done:false,due:today}],
    activities:[],subjects:[],inbox:[],unscheduled:[],sources:{},trace:[],issues:[],wikiCatalog:[],plan:{items:study,study,weekly:study,finals,reviewed:today},
    desktopDaily:{study,projects,activities:[]},features:{workspace:true},diaryAvailable:true,finalsReview:{subjects:finals,term,reviewedOn:today}};
}
function bridges(snapshot){
  Date.now=()=>Date.parse(snapshot.checked);
  const db=window.testBook={snapshot,rows:[],ops:[],days:{},queries:[],docs:snapshot.docs};
  window.StationNotebook={read:()=>"{}",save:()=>true};
  window.StationWiki={
    catalog:()=>JSON.stringify(db.docs),matches:q=>{db.queries.push(q);return "[]";},commit:()=>"",
    body:p=>p==="wiki/0.md"?"## 实验\n\n查看[响应曲线](1.md)。\n\n"+"一阶系统的阶跃响应。\n\n".repeat(90):"## 曲线\n\n响应时间"
  };
  window.StationDiary={show:d=>JSON.stringify(db.days[d]||{date:d,cards:[],entries:[]}),refresh:()=>{},
    apply:raw=>{const op=JSON.parse(raw);db.ops.push(op);const day=db.days[op.date]??={date:op.date,entries:[],cards:[]};
      const group=op.type==="entry.set"?day.entries:day.cards;
      const row=group.find(e=>e.id===op.itemId)||{id:op.itemId};
      if(!group.includes(row))group.unshift(row);
      Object.assign(row,{text:op.text,done:op.done,rev:op.baseRev+1,syncState:"pending"});
      return '{"status":"pending"}';
    }};
  window.StationWorkspace={read:()=>JSON.stringify({entries:db.rows}),uuid:()=>crypto.randomUUID(),
    save:(id,text,rev)=>StationWorkspace.saveOnce(id,text,rev,crypto.randomUUID()),
    saveOnce:(id,text,rev,opId)=>{
      if(db.ops.some(op=>op.opId===opId))return true;
      db.ops.push({id,text,rev,opId});
      db.rows=db.rows.filter(row=>row.id!==id);
      db.rows.push({id,text,rev:rev+1,syncState:"pending"});
      return true;
    }};
}
async function surface(browser,phone,html,root,settings={}){
  const data=settings.data||fixture(),errors=[],entries=[],hooks={};
  const viewport=settings.viewport||(phone?{width:390,height:844}:{width:1366,height:768});
  const p=await browser.newPage({viewport,deviceScaleFactor:settings.scale||1,hasTouch:phone,isMobile:phone,timezoneId:"Asia/Shanghai"});
  p.setDefaultTimeout(3500);
  p.on("pageerror",e=>errors.push(e.message));
  await p.addInitScript(bridges,data);
  const origin="https://paths.invalid";
  await p.route("**/*",async route=>{
    const u=new URL(route.request().url());
    if(u.origin!==origin)return route.abort();
    if(phone)return u.pathname==="/"?route.fulfill({contentType:"text/html; charset=utf-8",body:html}):route.abort();
    if(u.pathname.startsWith("/api/")){
      const key=u.pathname.slice(5),request=route.request();
      const json=hooks[key]?await hooks[key](request,u):
        key==="state"?data:key==="workspace/show"?{entries}:key==="wiki-search"?[]:
        key==="document"?{path:u.searchParams.get("path"),title:"电路笔记",body:"## 电路\n\n合成资料"}:
        {ready:false,entries:[],cards:[]};
      return route.fulfill({json});
    }
    const file=path.resolve(root,u.pathname==="/"?"index.html":decodeURIComponent(u.pathname.slice(1)));
    return file.startsWith(root+path.sep)&&fs.existsSync(file)?route.fulfill({path:file}):route.abort();
  });
  const cdp=await p.context().newCDPSession(p);
  const media=(reduce=false,solid=false)=>cdp.send("Emulation.setEmulatedMedia",{features:[
    {name:"prefers-reduced-motion",value:reduce?"reduce":"no-preference"},
    {name:"prefers-reduced-transparency",value:solid?"reduce":"no-preference"},
    {name:"prefers-contrast",value:"no-preference"},{name:"forced-colors",value:"none"}]});
  await media();
  await p.goto(origin);
  if(phone)await p.evaluate(()=>showData(JSON.stringify(testBook.snapshot)));
  await p.waitForSelector(phone?"nav button":".today-page");
  return {p,cdp,media,data,hooks,entries,errors};
}
module.exports={fixture,bridges,surface,today};
