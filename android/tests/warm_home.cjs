/* Run on the exact offline document extracted from a candidate APK. All data is synthetic. */
const {chromium}=require("playwright");
const fs=require("node:fs");
const assert=require("node:assert/strict");

async function check(page,html){
  const errors=[];
  page.on("pageerror",e=>errors.push(e.message));
  page.setDefaultTimeout(5000);
  await page.clock.setFixedTime(new Date("2026-12-11T00:15:00Z"));
  await page.route("**/*",route=>route.request().url()==="https://app.invalid/"?
    route.fulfill({contentType:"text/html; charset=utf-8",body:html}):route.abort());
  const cdp=await page.context().newCDPSession(page);
  await cdp.send("Emulation.setEmulatedMedia",{features:[
    {name:"prefers-reduced-transparency",value:"no-preference"},{name:"prefers-reduced-motion",value:"no-preference"},
    {name:"forced-colors",value:"none"},{name:"prefers-contrast",value:"no-preference"}]});
  await page.addInitScript(()=>{
    window.focusSample={until:0,duration:1500,focusCount:0,finished:false};
    window.focusResets=[];
    window.StationFocus={read:()=>JSON.stringify(focusSample),start:n=>{focusSample.until=Date.now()+n*60000;focusSample.duration=n*60;return JSON.stringify(focusSample);},
      resetIf:end=>{focusResets.push(end);if(end===focusSample.until)focusSample.until=0;return JSON.stringify(focusSample);}};
  });
  await page.goto("https://app.invalid/");
  const events=[{id:"course",date:"2026-12-11",start:"09:00",end:"09:45",kind:"电路实验",title:"合成实验",place:"A101"}];
  const tasks=Array.from({length:30},(_,i)=>({id:"t"+i,title:"预习记录"+i,due:"2026-12-11"}));
  const packet={events,tasks,fromDate:"2026-11-01",semester:"2026-09-07",periodTimes:[["09:00","09:45"]],
    activities:[{id:"notice",title:"协会通知",date:"2026-12-12",time:"17:00"}],
    projects:[{id:"p",name:"测试项目",field:"测试",phase:"在研"}],unscheduled:[]};
  await page.evaluate(s=>showData(JSON.stringify(s)),packet);
  // The next confirmed member deadline links to its source even when there are no personal tasks.
  await page.evaluate(snapshot=>{
    const deadline={id:"close",title:"确认的成员材料",date:"2026-12-11",time:"18:00",category:"成员提交截止",status:"已确认"};
    const activities=[deadline,{...deadline,id:"past",date:"2026-12-10"},{...deadline,id:"archived",time:"17:00",archived:true},
      {...deadline,id:"pending",time:"16:00",status:"待核"},{...deadline,id:"internal",time:"15:00",category:"内部计划"}];
    showData(JSON.stringify({...snapshot,tasks:[],activities}));
  },packet);
  await page.locator(".next-deadline").tap();assert.equal(await page.locator("#sheetTitle").textContent(),"确认的成员材料");
  assert.equal(await page.evaluate(()=>detailState.ref.id),"close");
  await page.keyboard.press("Escape");await page.evaluate(s=>showData(JSON.stringify(s)),packet);
  const picker=page.getByLabel("选择日程日期");
  await picker.fill("2026-12-14");
  assert.equal(await picker.inputValue(),"2026-12-14");
  assert.equal(await page.locator(".strip [aria-pressed=true]").getAttribute("aria-label"),"2026-12-14 周一");
  await page.getByRole("button",{name:"回今天",exact:true}).tap();
  const nextWeek={...events[0],id:"next-week",date:"2026-12-14"};
  await page.evaluate(s=>showData(JSON.stringify(s)),{...packet,events:[nextWeek]});
  assert.match(await page.locator(".hero-record").innerText(),/预习记录0/);
  assert.match(await page.locator(".next-class").innerText(),/12\/14/);
  await page.locator(".next-class").tap();
  assert.equal(await page.evaluate(()=>detailState.ref.id),"next-week");
  await page.keyboard.press("Escape");
  await page.evaluate(s=>showData(JSON.stringify(s)),{...packet,events:[{...events[0],start:""},nextWeek]});
  assert.match(await page.locator(".hero-record").innerText(),/上课时间待核/);
  await page.evaluate(s=>showData(JSON.stringify(s)),packet);
  const tap=s=>page.locator(s).first().tap();
  const esc=()=>page.keyboard.press("Escape");
  const grip=page.locator(".grip");
  const input=page.locator("#itemSheet input");
  const y=async()=> (await grip.boundingBox()).y;
  const tabs=page.locator("nav button");
  assert.deepEqual(await tabs.allTextContents(),["今日","课表","学习","事项","记录"]);
  await page.locator(".strip button").nth(5).tap();
  assert.equal(await page.locator(".date-title strong").textContent(),"12月12日");
  await tap(".date-title button");
  await tap("#tone");await tap("#tone");
  await page.waitForFunction(()=>document.documentElement.dataset.theme==="light"&&localStorage["zhixing-theme"]==="light");

  // Touch points are CSS pixels in this viewport. A short drag and pause must settle back.
  await tap(".hero-record");
  await page.locator(".sheet-panel").evaluate(el=>Promise.all(el.getAnimations().map(a=>a.finished)));
  const send=(type,top)=>cdp.send("Input.dispatchTouchEvent",{type,touchPoints:top?[{x:190,y:top}]:[]});
  const start=await y();
  await send("touchStart",start+18);await send("touchMove",start+98);
  await page.waitForTimeout(140);
  assert.ok(Math.abs((await y())-start-80)<1);
  await send("touchEnd");
  await page.waitForFunction(top=>Math.abs(document.querySelector(".grip").getBoundingClientRect().y-top)<1,start);
  // Real touch points, with a deterministic event clock for the 650 px/s boundary.
  const openCourse=async()=>{
    if(!await page.locator("#itemSheet").evaluate(e=>e.open))await page.locator(".hero-record").evaluate(b=>b.click());
    await grip.waitFor();
    await page.locator(".sheet-panel").evaluate(e=>Promise.all(e.getAnimations().map(a=>a.finished)));
  };
  const closed=()=>page.locator("#itemSheet").evaluate(e=>!e.open);
  async function drag(moves,shouldClose,final="touchEnd"){
    await openCourse();
    const box=await page.locator(".sheet-panel").boundingBox(),top=(await grip.boundingBox()).y+9;
    await grip.evaluate(handle=>{
      const clock=new AbortController();
      for(const type of ["pointerdown","pointermove","pointerup","pointercancel"]){
        handle.addEventListener(type,event=>{
          Object.defineProperty(event,"timeStamp",{value:window.qaGripTime});
          if(type==="pointerup"||type==="pointercancel")clock.abort();
        },{capture:true,signal:clock.signal});
      }
    });
    const emit=async(type,dy,ms)=>{
      await page.evaluate(t=>window.qaGripTime=t,ms);
      await cdp.send("Input.dispatchTouchEvent",{type,
        touchPoints:type==="touchEnd"||type==="touchCancel"?[]:[{x:190,y:top+dy}]});
    };
    await emit("touchStart",0,0);
    for(const [distance,ms] of moves)await emit("touchMove",distance,ms);
    await emit(final,0,moves.at(-1)[1]+2);
    await page.waitForTimeout(370);
    assert.equal(await closed(),shouldClose,"drag "+JSON.stringify(moves)+" height "+box.height);
  }
  const height=(await page.locator(".sheet-panel").boundingBox()).height;
  await drag([[height*.30,650]],false);
  await drag([[height*.55,900]],true);
  await drag([[20,30.8]],false);
  await drag([[30,46.2]],true);
  await drag([[height*.56,540],[height*.50,820]],false);
  await drag([[height*.55,400]],false,"touchCancel");
  for(const fraction of [.3,.7]){
    await esc();await tap(".hero-record");
    const opening=await page.evaluate(r=>{
      const a=panelMotion;if(!a)return null;
      a.pause();a.currentTime=a.effect.getTiming().duration*r;
      const before=getComputedStyle(sheetPanel).transform;
      window.closeStationSheet();
      const after=panelMotion.effect.getKeyframes()[0].transform;
      panelMotion.pause();panelMotion.currentTime=panelMotion.effect.getTiming().duration*r;
      return {before,after,shade:getComputedStyle(sheet,"::backdrop").opacity};
    },fraction);
    assert.ok(opening);assert.equal(opening.before,opening.after);
    const during=await grip.boundingBox();
    await send("touchStart",during.y+9);
    assert.ok(await page.locator("#itemSheet.held").count());
    assert.ok(Math.abs((await grip.boundingBox()).y-during.y)<1);
    await send("touchCancel");
    await openCourse();
  }
  const memo=page.locator(".sheet-body textarea");
  await memo.fill("带上记录");await memo.evaluate(e=>e.setSelectionRange(1,3,"backward"));await esc();
  await page.evaluate("stationOpenTarget('tasks','t0')");
  assert.equal(await memo.inputValue(),"");await esc();
  await tabs.first().tap();await tap(".hero-record");
  assert.deepEqual(await memo.evaluate(e=>[e.value,e.selectionStart,e.selectionEnd,e.selectionDirection]),["带上记录",1,3,"backward"]);
  await page.evaluate(()=>{window.noteOps=[];const rows=new Map();let writes=0;
    window.StationWorkspace={
      uuid:()=>crypto.randomUUID(),read:()=>JSON.stringify({entries:[...rows.values()]}),
      saveOnce:(id,text,rev,opId)=>{
        window.noteOps.push({id,text,rev,opId});
        if(++writes===1)throw Error("first write did not reach storage");
        rows.set(id,{id,text,rev:1,syncState:"pending"});
        if(writes===2)throw Error("receipt lost");return true;
      }
    };});
  await page.evaluate(s=>showData(JSON.stringify({...s,features:{workspace:true}})),packet);
  const confirmMemo=page.getByRole("button",{name:"保存备注"});
  await confirmMemo.tap();assert.equal(await memo.inputValue(),"带上记录");
  await confirmMemo.tap();assert.equal(await memo.inputValue(),"带上记录");
  await confirmMemo.tap();assert.equal(await memo.inputValue(),"");
  assert.deepEqual(await page.evaluate(()=>[noteOps.length,new Set(noteOps.map(o=>o.id)).size,new Set(noteOps.map(o=>o.opId)).size,
    JSON.parse(StationWorkspace.read()).entries.length,localTools.items.filter(x=>x.title==="带上记录").length]),[2,1,1,1,1]);
  await page.evaluate(()=>{
    const read=StationWorkspace.read;StationWorkspace.read=()=>JSON.stringify({entries:[]});stationWorkspaceUpdated();
    if(!visibleNotes().some(n=>n.title==="带上记录"&&n.owned))throw Error("Incomplete snapshot discarded an owned note");
    StationWorkspace.read=read;stationWorkspaceUpdated();
  });
  await esc();await tap(".hero-record");
  assert.equal(await page.locator(".sheet-body").getByText("带上记录",{exact:true}).count(),1);
  await page.getByRole("button",{name:"定位课表"}).tap();
  assert.equal(await page.locator(".tt-card.located").getAttribute("data-record-id"),"events/course");

  // Expand results beyond the old eight-item limit, then return to the same search row.
  await tap("#lookup");await input.fill("预习记录");
  await page.getByText("继续显示",{exact:true}).tap();
  const row=page.locator("#itemSheet .find-results button").nth(27);
  await row.tap();assert.equal(await page.locator("#sheetTitle").textContent(),"预习记录27");
  await esc();assert.equal(await input.inputValue(),"预习记录");
  assert.ok(await row.evaluate(el=>el===document.activeElement));
  await row.tap();
  await page.evaluate(s=>showData(JSON.stringify({...s,tasks:[{title:"预习记录置顶",id:"first"},...s.tasks],features:{workspace:true}})),packet);
  await esc();
  assert.equal(await page.evaluate(()=>document.activeElement.dataset.hit),"tasks/t27");await esc();
  await tap("#lookup");await input.fill("测试项目");await tap("#itemSheet .find-results button");
  assert.ok(await page.locator("[data-project=p]").evaluate(e=>e.open));
  await tap(".record-link");await esc();
  await page.evaluate(()=>stationOpenTarget("activities","notice"));
  assert.equal(await page.locator("#sheetTitle").textContent(),"协会通知");

  // Return to an item after an insertion above it, then remove the anchor itself.
  await esc();
  await page.evaluate(()=>{window.scrollTo(0,0);stationChrome.resetTravel();});
  const listAnchor=page.locator('[data-record-id="tasks/t15"]').first();
  await listAnchor.evaluate(el=>{window.scrollBy(0,el.getBoundingClientRect().top-74);stationChrome.resetTravel();});
  const position=await listAnchor.evaluate(el=>el.getBoundingClientRect().top);
  const selectTab=index=>page.evaluate(i=>document.querySelectorAll("nav button")[i].click(),index);
  await selectTab(0);
  await page.evaluate(s=>showData(JSON.stringify({...s,tasks:[{id:"extra",title:"新插入"},...s.tasks],features:{workspace:true}})),packet);
  await selectTab(3);
  assert.ok(Math.abs(await listAnchor.evaluate(el=>el.getBoundingClientRect().top)-position)<2);
  const before=await page.evaluate(()=>stationPosition.capture(main,68));
  const removed=before.keys[0].slice("record/tasks/".length);
  await page.evaluate(([s,removed])=>showData(JSON.stringify({...s,tasks:s.tasks.filter(t=>t.id!==removed),features:{workspace:true}})),[packet,removed]);
  assert.match(await page.locator("#position-info").innerText(),/相邻条目/);
  assert.ok(Math.abs(await page.locator('[data-record-id="'+before.keys[1].slice(7)+'"]').evaluate(e=>e.getBoundingClientRect().top)-before.top)<2);
  await page.evaluate(()=>{window.scrollTo(0,0);stationChrome.resetTravel();});

  // Simulate full-text-only matches, restore the ninth reader and its visible section after a revision.
  await page.evaluate(()=>{
    window.testDocs=Array.from({length:12},(_,i)=>({path:"wiki/目录/资料"+i+".md",title:"资料"+i,summary:""}));
    window.wikiUpdates=false;window.queries=[];
    window.StationWiki={catalog:()=>JSON.stringify(testDocs),matches:q=>{queries.push(q);return JSON.stringify(q==="正文词"?testDocs.map(d=>d.path):[]);},
      body:path=>path.endsWith("资料8.md")?(wikiUpdates?"前言扩充。\n\n".repeat(35):"")+"## 核验位置\n\n"+"段落。\n\n".repeat(16)+"[[资料9]]\n\n"+"后文。\n\n".repeat(35):"## 关联阅读\n\n正文词"};
    onWikiSynced();
  });
  await tap("#lookup");
  await input.evaluate(el=>{
    el.dispatchEvent(new CompositionEvent("compositionstart"));
    el.value="zheng";el.dispatchEvent(new InputEvent("input",{isComposing:true}));onWikiSynced();
    el.value="正文词";el.dispatchEvent(new CompositionEvent("compositionend"));el.dispatchEvent(new InputEvent("input"));
  });
  assert.deepEqual(await page.evaluate(()=>queries),["正文词"]);
  const ninth=page.locator('#itemSheet button[data-hit="wiki/wiki/目录/资料8.md"]');
  await ninth.tap();
  const inner=page.locator(".noteReader [data-path]").first();await inner.scrollIntoViewIfNeeded();
  const oldY=await inner.evaluate(el=>el.getBoundingClientRect().top);
  await inner.tap();assert.equal(await page.locator(".noteReader [data-heading]").textContent(),"关联阅读");
  await page.evaluate(()=>{wikiUpdates=true;onWikiSynced();});
  await tap("#chrome-back");
  assert.ok(await inner.evaluate((el,n)=>Math.abs(el.getBoundingClientRect().top-n)<2,oldY));
  await page.evaluate(()=>stationWikiBack());
  assert.equal(await input.inputValue(),"正文词");assert.ok(await ninth.evaluate(el=>document.activeElement===el));
  await esc();assert.equal(await page.locator("#lookup").evaluate(el=>el===document.activeElement),true);
  await tap("#lookup");await input.fill("资料8");await ninth.tap();
  // Revisiting an article after changes above the viewport recovers the section, not the old pixel.
  await inner.evaluate(e=>e.scrollIntoView({block:"center"}));
  const savedTop=await inner.evaluate(e=>e.getBoundingClientRect().top);
  await page.evaluate(()=>document.querySelectorAll("nav button")[0].click());
  assert.match(await page.locator(".resume-reading").innerText(),/资料8/);
  await page.evaluate(()=>{wikiUpdates=false;onWikiSynced();});
  await page.locator(".resume-reading").tap();
  assert.ok(await inner.evaluate((el,y)=>Math.abs(el.getBoundingClientRect().top-y)<3,savedTop));
  await page.locator("#chrome-back").tap();
  assert.equal(await page.locator("nav button[aria-pressed=true]").textContent(),"今日");
  await page.locator(".resume-reading").tap();
  // Access changes close stale details and suppress restricted hits without losing private local work.
  await page.evaluate(()=>showSyncInfo(0,"",false,"revoked"));
  assert.equal(await page.locator("#itemSheet").isVisible(),false);
  assert.ok(!(await page.locator("main").innerText()).includes("协会通知"));
  assert.equal(await page.locator("main").getByText("资料8",{exact:true}).count(),0);
  await tabs.nth(0).tap();assert.equal(await page.locator(".resume-reading").count(),0);
  await tap("#lookup");await input.fill("正文词");
  assert.equal(await page.locator("#itemSheet .find-results button").count(),0);
  await input.fill("合成实验");
  assert.equal(await page.locator("#itemSheet .find-results button").count(),0);await tap(".sheet-head button");
  await tabs.nth(4).tap();
  const note=page.getByLabel("随手记内容");
  await note.fill("我的本机记录");
  await note.evaluate(e=>e.setSelectionRange(1,3,"backward"));await tap("#tone");
  assert.deepEqual(await note.evaluate(e=>[e===document.activeElement,e.selectionStart,e.selectionEnd,e.selectionDirection]),[true,1,3,"backward"]);

  await page.getByRole("button",{name:"保存",exact:true}).tap();
  assert.ok(await page.getByText("我的本机记录",{exact:true}).isVisible());
  assert.ok(!(await page.evaluate(()=>stationHasDrafts())));
  await page.getByRole("checkbox",{name:"我的本机记录",exact:true}).tap();
  await page.getByRole("button",{name:"撤销",exact:true}).tap();
  assert.equal(await page.getByRole("checkbox",{name:"我的本机记录",exact:true}).isChecked(),false);
  // Re-authorize with a shared note and then revoke while the local editor still owns the caret.
  await page.evaluate(s=>{
    const read=StationWorkspace.read;
    StationWorkspace.read=()=>{const v=JSON.parse(read());v.entries.push({id:"note:other",text:JSON.stringify({title:"另一端私有样本",done:false})});return JSON.stringify(v);};
    showData(JSON.stringify({...s,features:{workspace:true}}));showSyncInfo(0,"",false,"active");
  },packet);
  await page.getByText("另一端私有样本",{exact:true}).waitFor();
  await page.evaluate(()=>{
    const original=StationWorkspace.read;
    window.remoteSample={id:"note:other",rev:4,text:JSON.stringify({title:"另一端私有样本",done:false})};
    window.toggleWrites=[];
    StationWorkspace.read=()=>{const v=JSON.parse(original());return JSON.stringify({entries:[...v.entries.filter(r=>r.id!==remoteSample.id),remoteSample]});};
    StationWorkspace.save=(id,text,rev)=>{toggleWrites.push({id,text,rev});if(id!==remoteSample.id||rev!==remoteSample.rev)return false;
      remoteSample={id,text,rev:rev+1};return true;};stationWorkspaceUpdated();
  });
  await page.getByRole("checkbox",{name:"另一端私有样本",exact:true}).tap();
  await page.evaluate(()=>{remoteSample.rev++;remoteSample.text=JSON.stringify({title:"另一端已修订",done:true});});
  await page.getByRole("button",{name:"撤销",exact:true}).tap();
  assert.deepEqual(await page.evaluate(()=>[remoteSample.rev,JSON.parse(remoteSample.text).done,toggleWrites.length]),[6,true,1]);
  await page.getByText("记录已有新版本，已保留当前内容。",{exact:true}).waitFor();
  await note.fill("尚未完成");assert.ok(await page.evaluate(()=>stationHasDrafts()));
  await page.evaluate(()=>showSyncInfo(0,"",false,"revoked"));
  assert.equal(await page.getByText("另一端私有样本",{exact:true}).count(),0);
  assert.ok(await note.evaluate(el=>el===document.activeElement&&el.value==="尚未完成"));
  assert.ok(await page.getByText("我的本机记录",{exact:true}).isVisible());
  await tap("#lookup");await input.fill("另一端私有样本");
  assert.equal(await page.locator("#itemSheet .find-results button").count(),0);await esc();
  await page.evaluate(()=>{
    window.StationDiary={show:()=>JSON.stringify({cards:[],entries:[]})};
  });
  await page.getByRole("button",{name:"专注计时",exact:true}).tap();
  await page.getByRole("button",{name:"15 分钟",exact:true}).tap();
  await page.evaluate(()=>{const b=document.querySelector("#focus-reset");b.dispatchEvent(new Event("pointerdown"));
    focusSample.until+=30000;refreshStationFocus();b.click();});
  assert.equal(await page.evaluate(()=>focusResets.length),0);
  assert.ok(await page.getByText("专注会话已变化，已保留新的计时。",{exact:true}).isVisible());
  await page.getByRole("button",{name:"结束专注",exact:true}).tap();
  assert.deepEqual(await page.evaluate(()=>[focusResets.length,focusSample.until]),[1,0]);
  await page.getByRole("button",{name:"今日日记",exact:true}).tap();
  const draft=page.getByLabel("新增补记");await draft.fill("日记草稿");
  await page.evaluate(()=>showSyncInfo(0,"",false,"active"));
  assert.equal(await draft.inputValue(),"日记草稿");
  await draft.blur();
  await tabs.nth(0).tap();await tabs.nth(4).tap();
  assert.equal(await draft.inputValue(),"日记草稿");
  await tabs.nth(0).tap();await page.getByLabel("写随手记").tap();
  assert.equal(await page.getByLabel("随手记内容").inputValue(),"尚未完成");

  for (const width of [320,355,390,420,600,790]){
    await page.setViewportSize({width,height:780});
    for(let i=0;i<5;i++){
      await page.evaluate(()=>{window.scrollTo(0,0);return new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));});
      await tabs.nth(i).tap();
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),"width "+width+" tab "+i);
    }
  }
  assert.deepEqual(errors,[]);
}
(async()=>{
  if(!process.argv[2])throw Error("Expected path to assets/dashboard.html extracted from an APK");
  const html=fs.readFileSync(process.argv[2],"utf8");
  const browser=await chromium.launch(process.env.ZHIXING_TEST_BROWSER?
    {executablePath:process.env.ZHIXING_TEST_BROWSER}:{channel:"msedge"});
  try{
    await check(await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true}),html);
    console.log("Android warm theme passed: date, gesture, draft, timetable, search, notification, access and six viewport widths.");
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
