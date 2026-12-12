// Run with Node + Playwright, passing dashboard.html extracted from the signed APK.
// Hit testing uses only local fixtures. No click is sent to an OS link or a real service.
const fs=require("node:fs"),path=require("node:path"),assert=require("node:assert/strict");
const {chromium}=require("playwright");
const html=fs.readFileSync(process.argv[2],"utf8");
const date="2026-12-11",stamp=date+"T08:15:00+08:00",term="2026-2027-1";
const finals=["模拟电路","信号分析","离散数学"].map((title,i)=>({
  id:"s"+i,title,term,origin:"finals",action:"核对错题",reviewDate:date,
  examDate:"2026-12-2"+i,reviewed:i===2,reviewRev:0,scope:["练习"]
}));
const activities=[{id:"a",title:"提交材料",category:"成员提交截止",date,time:"17:00",status:"已确认"}];
const projects=[{id:"p",name:"练习项目",description:"测量",field:"实验",phase:"在研",next:"复核",chats:[],git:{branch:"main"},date}];
const study=[{origin:"study",id:"s",title:"测量",action:"画图",doneWhen:"核对单位"}];
const snapshot={today:date,checked:stamp,captured:stamp,semester:"2026-09-07",fromDate:"2026-09-07",periodTimes:[["09:00","09:45"]],
  events:[{id:"e",date,start:"09:00",end:"09:45",title:"练习",kind:"电路实验",place:"B205",revision:1}],
  tasks:[{id:"t",title:"预习",done:false,due:date,revision:1}],activities,projects,subjects:[],trace:[],sources:{},docs:[],
  unscheduled:[],changes:[],inbox:[],issues:[],wikiCatalog:[],plan:{study,finals,reviewed:date},
  desktopDaily:{study,activities,projects},diaryAvailable:true,finalsReview:{subjects:finals,term,reviewedOn:date},features:{workspace:true}};
const base=path.resolve(__dirname,"../../static"),report=[];
const content=process.argv.includes("--content");
async function check(browser,phone,touch=phone){
  const p=await browser.newPage({viewport:phone?{width:390,height:844}:{width:1366,height:768},deviceScaleFactor:phone?2:1,isMobile:phone,hasTouch:touch});
  p.setDefaultTimeout(4500);
  const errors=[];
  p.on("pageerror",e=>errors.push(e.message));
  // Freeze calendar data only. A virtual rAF cannot measure the compositor.
  if(content)await p.addInitScript(now=>{Date.now=()=>now;},Date.parse(stamp));
  else await p.clock.setFixedTime(new Date(stamp));
  const cdp=await p.context().newCDPSession(p);
  const media=async (reduced,solid=false)=>cdp.send("Emulation.setEmulatedMedia",{features:
    ["prefers-reduced-transparency","prefers-reduced-motion","prefers-contrast","forced-colors"].map(name=>({
      name,value:name==="forced-colors"?"none":
      (reduced&&name==="prefers-reduced-motion" || solid&&name==="prefers-reduced-transparency")?"reduce":"no-preference"}))});
  await media(false);
  await p.addInitScript(()=>{
    window.StationDiary={show:()=>JSON.stringify({cards:[],entries:[]})};
    window.StationWorkspace={read:()=>JSON.stringify({entries:[]}),save:()=>false};
    window.StationNotebook={read:()=>"{}",save:()=>true};
  });
  const origin="https://motion.invalid";
  await p.route("**/*",r=>{
    const u=new URL(r.request().url());
    if(u.origin!==origin)return r.abort();
    if(phone)return u.pathname==="/"?r.fulfill({contentType:"text/html; charset=utf-8",body:html}):r.abort();
    if(u.pathname.startsWith("/api/")){
      const json=u.pathname==="/api/state"?snapshot:u.pathname==="/api/wiki-search"?[]:{entries:[],cards:[],ready:false};
      return r.fulfill({json});
    }
    const file=path.resolve(base,u.pathname==="/"?"index.html":u.pathname.slice(1));
    return file.startsWith(base+path.sep)&&fs.existsSync(file)?r.fulfill({path:file}):r.abort();
  });
  await p.goto(origin);
  if(phone)await p.evaluate(s=>showData(JSON.stringify(s)),snapshot);
  await p.waitForSelector(phone?".hero-record":".today-hero");
  await p.waitForFunction(()=>stationMotion.enabled());
  if(content){
    await require("./page_motion.cjs")(p,phone,media,report);
    assert.deepEqual(errors,[]);
    await p.close();return;
  }
  const inventory=async(name,selector)=>{
    await p.waitForTimeout(240);
    const scope=p.locator(selector);
    await scope.waitFor({state:"visible"});
    const result=await scope.evaluate(async root=>{
      await Promise.allSettled(root.getAnimations().map(a=>a.finished));
      const controls="button:enabled,a[href],summary,label:has(input[type=checkbox]:enabled)";
      const short=[],blocked=[],misses=[],pressed=[];
      const top=scrollY;
      for(const b of root.querySelectorAll(controls)){
        if(!b.checkVisibility() || getComputedStyle(b).visibility!=="visible")continue;
        const id=b.id||b.dataset.viewAction||b.className||b.textContent.trim().slice(0,12);
        b.scrollIntoView({block:"center",inline:"center"});
        const box=b.getBoundingClientRect(),x=box.left+box.width/2,y=box.top+box.height/2;
        if(box.width<43.9||box.height<43.9)short.push([id,Math.round(box.width),Math.round(box.height)]);
        const target=document.elementFromPoint(x,y);
        if(!target||target.closest(controls)!==b){blocked.push([id,b.textContent.trim().slice(0,15),Math.round(x),Math.round(y),target?.tagName,target?.className]);continue;}
        const fire=type=>target.dispatchEvent(new PointerEvent(type,{pointerType:"touch",bubbles:true,isPrimary:true,
          cancelable:true,pointerId:39,button:0,clientX:x,clientY:y}));
        fire("pointerdown");
        if(!b.hasAttribute("data-touch-pressed"))misses.push(id);
        else pressed.push(id);
        fire("pointercancel");
        if(b.hasAttribute("data-touch-pressed"))throw Error("press stuck "+id);
      }
      scrollTo(0,top);
      return {count:pressed.length,misses,short,blocked};
    });
    report.push({client:phone?"Android":touch?"Windows-touch":"Windows",name,...result});
    assert.deepEqual(result.misses,[],name);
    if(touch)assert.deepEqual(result.short,[],name+" undersized");
    assert.deepEqual(result.blocked,[],name+" blocked");
  };
  const control=phone?".modes":".section-filters";
  async function transition(){
    for(const fraction of [.3,.7]){
      const delta=await p.evaluate(({control,fraction})=>{
        const tray=()=>document.querySelector(control);
        document.documentElement.dispatchEvent(new PointerEvent("pointerdown",{pointerType:"mouse",isPrimary:true,button:0}));
        tray().querySelectorAll("button")[1].click();
        const mark=tray().querySelector(".choice-slide");
        if(!mark)throw Error("No moving background");
        const motion=mark.getAnimations()[0];motion.pause();motion.currentTime=motion.effect.getTiming().duration*fraction;
        const x=mark.getBoundingClientRect().x;
        tray().querySelectorAll("button")[0].click();
        const next=tray().querySelector(".choice-slide");
        if(!next)throw Error("Selection did not reverse");
        return Math.abs(next.getBoundingClientRect().x-x);
      },{control,fraction});
      assert.ok(delta<1.2,"reversal drift "+delta);
      await p.locator(".choice-slide").waitFor({state:"detached"});
    }
    await p.evaluate(control=>{
      for(const index of [1,0,1,0,1])document.querySelector(control).querySelectorAll("button")[index].click();
    },control);
    const durations=await p.locator(".choice-slide").evaluateAll(nodes=>nodes.flatMap(n=>n.getAnimations().map(a=>a.effect.getTiming().duration)));
    assert.ok(durations.length<=1 && durations.every(ms=>ms<=220),"duplicate or slow indicators");
    await p.locator(".choice-slide").waitFor({state:"detached"});
    assert.equal(await p.locator(control+" button").nth(1).getAttribute("aria-pressed"),"true");
    assert.equal(await p.locator(".choice-slide").count(),0);
    await p.locator(control+" button").first().focus();
    await p.keyboard.press("Enter");
    assert.equal(await p.locator(".choice-slide").count(),0);
    assert.ok(await p.locator(control+" button").first().evaluate(n=>document.activeElement===n));
    await p.locator(control+" button").nth(1).click();
    await media(true);
    await p.waitForFunction(()=>!stationGlass.motion() && !document.querySelector(".choice-slide"));
    await p.locator(control+" button").first().click();
    assert.equal(await p.locator(".choice-slide").count(),0);
    await media(false);
  }
  // The press disappears on move-out and cancellation, and cannot activate
  // a retargeted direct click. The next keyboard activation stays immediate.
  const hero=phone?".hero-record":".today-hero";
  const cancelled=await p.locator(hero).evaluate(b=>{
    const rect=b.getBoundingClientRect();
    const fire=(type,x)=>b.dispatchEvent(new PointerEvent(type,{clientX:x,clientY:rect.top+30,
      bubbles:true,cancelable:true,button:0,isPrimary:true,pointerId:29,pointerType:"touch",detail:1}));
    const x=rect.left+30;
    fire("pointerdown",x);
    if(!b.hasAttribute("data-touch-pressed"))return false;
    fire("pointermove",x+16);fire("pointerup",x);
    if(b.hasAttribute("data-touch-pressed")||fire("click",x))return false;
    fire("pointerdown",x);
    window.dispatchEvent(new Event("blur"));
    return !document.querySelector("[data-touch-pressed]") && !document.querySelector("dialog[open]");
  });
  assert.ok(cancelled,"cancelled press did not settle");
  const tone=phone?"#tone":"#theme";
  await p.evaluate(tone=>{
    const b=document.querySelector(tone);
    for(let i=0;i<5;i++)b.dispatchEvent(new MouseEvent("click",{bubbles:true,detail:1,clientX:40,clientY:20}));
  },tone);
  await p.waitForFunction(()=>document.documentElement.dataset.theme==="dark");
  await p.locator(tone).focus();
  await p.keyboard.press("Enter");
  assert.equal(await p.locator("html").getAttribute("data-theme"),"light");
  if(phone){
    await inventory("home","main");
    await inventory("dock","nav");
    assert.equal(await p.locator("nav button").count(),5);
    assert.equal(await p.locator(".dock-ink").evaluate(n=>n.closest("[aria-hidden=true]")!==null),true);
    await p.evaluate(()=>{
      document.body.dispatchEvent(new PointerEvent("pointerdown",{bubbles:true,isPrimary:true}));
      const buttons=document.querySelectorAll("nav button");
      for(const index of [1,2,4,3,0])buttons[index].click();
    });
    await p.waitForFunction(()=>!document.querySelector("nav").getAnimations({subtree:true}).length);
    assert.equal(await p.locator("nav [aria-pressed=true]").textContent(),"今日");
    assert.equal(await p.locator(".dock-lens").evaluate(l=>Math.round(l.getBoundingClientRect().x-document.querySelector("nav button").getBoundingClientRect().x)),0);
    await p.locator("#chrome-more summary").click();await inventory("menu",".chrome-menu");
    await p.keyboard.press("Escape");
    await p.locator(".hero-record").click();await inventory("course","dialog[open]");
    await p.keyboard.press("Escape");
    await p.locator("nav button").nth(2).click();
    await transition();
    for(const [tab,mode] of [["课表"],["学习","学习建议"],["学习","期末复习"],["学习","项目列表"],["学习","Wiki"],
          ["事项"],["记录","notes"],["记录","diary"],["记录","focus"]]){
      await p.evaluate(([tab,mode])=>choose(tab,mode,{fresh:true}),[tab,mode]);
      await inventory(mode||tab,"main");
    }
  }else{
    await inventory("home","#main");
    await inventory("rail","#rail");
    await inventory("tools",".top-tools");
    await p.locator(".today-hero").click();await inventory("course","dialog[open]");await p.keyboard.press("Escape");
    await p.keyboard.press("Control+k");
    await p.waitForSelector("#commandField");
    assert.equal(await p.locator("dialog").evaluate(d=>d.getAnimations().length),0);
    await inventory("search","dialog[open]");await p.keyboard.press("Escape");
    await p.evaluate(()=>{
      Work.toast("测试提示",{label:"撤销",action:async()=>Work.toast("已撤销")});
      document.querySelector("#toast button").click();
    });
    await p.waitForFunction(()=>document.querySelector("#toast.on")?.textContent==="已撤销");
    await p.locator("#nav a[href='#calendar']").click();
    await p.waitForSelector('#main[data-page="calendar"]');
    await p.locator('[data-view-action="calendarMode"]').last().click();
    await p.locator('[data-view-action="calendarMode"]').first().click();
    await p.waitForSelector(".tt-card");
    for(const key of ["study","calendar","knowledge","projects","club","diary"]){
      await p.locator('#nav a[href="#'+key+'"]').click();
      await p.waitForSelector('#main[data-page="'+key+'"]');
      assert.equal(await p.locator("#main").evaluate(b=>b.getAnimations().length),0);
      if(key==="study")await transition();
      await inventory(key,"#main");
    }
  }
  assert.deepEqual(errors,[]);
  await p.close();
}
(async()=>{
  const browser=await chromium.launch({channel:"msedge",headless:true});
  try{await check(browser,true);await check(browser,false);if(!content)await check(browser,false,true);}
  finally{
    await browser.close();
    if(process.argv[3])fs.writeFileSync(process.argv[3],JSON.stringify(report,null,2));
    if(content)console.log("Content transitions sampled:",report.length);else console.log("Inspected",report.length,"views,",report.reduce((n,r)=>n+r.count,0),"press / cancel pairs");
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
