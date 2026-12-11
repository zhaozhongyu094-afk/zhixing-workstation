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
  await page.goto("https://app.invalid/");
  const events=[{id:"course",date:"2026-12-11",start:"09:00",end:"09:45",kind:"电路实验",title:"合成实验",place:"A101"}];
  const tasks=Array.from({length:30},(_,i)=>({id:"t"+i,title:"预习记录"+i,due:"2026-12-11"}));
  const packet={events,tasks,fromDate:"2026-11-01",semester:"2026-09-07",periodTimes:[["09:00","09:45"]],
    activities:[{id:"notice",title:"协会通知",date:"2026-12-12",time:"17:00"}],
    projects:[{id:"p",name:"测试项目",field:"测试",phase:"在研"}],unscheduled:[]};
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
  const cdp=await page.context().newCDPSession(page);
  const send=(type,top)=>cdp.send("Input.dispatchTouchEvent",{type,touchPoints:top?[{x:190,y:top}]:[]});
  const start=await y();
  await send("touchStart",start+18);await send("touchMove",start+98);
  await page.waitForTimeout(140);
  assert.ok(Math.abs((await y())-start-80)<1);
  await send("touchEnd");
  await page.waitForFunction(top=>Math.abs(document.querySelector(".grip").getBoundingClientRect().y-top)<1,start);
  const memo=page.locator(".sheet-body textarea");
  await memo.fill("带上记录");await esc();await tap(".hero-record");
  assert.equal(await memo.inputValue(),"带上记录");
  await page.getByRole("button",{name:"定位课表"}).tap();
  assert.equal(await page.locator(".tt-card.located").getAttribute("data-record-id"),"events/course");

  // Expand results beyond the old eight-item limit, then return to the same search row.
  await tap("#lookup");await input.fill("预习记录");
  await page.getByText("继续显示",{exact:true}).tap();
  const row=page.locator("#itemSheet .find-results button").nth(27);
  await row.tap();assert.equal(await page.locator("#sheetTitle").textContent(),"预习记录27");
  await esc();assert.equal(await input.inputValue(),"预习记录");
  assert.ok(await row.evaluate(el=>el===document.activeElement));await esc();
  await tap("#lookup");await input.fill("测试项目");await tap("#itemSheet .find-results button");
  assert.ok(await page.locator("[data-project=p]").evaluate(e=>e.open));
  await tap(".record-link");await esc();
  await page.evaluate(()=>stationOpenTarget("activities","notice"));
  assert.equal(await page.locator("#sheetTitle").textContent(),"协会通知");

  // Access changes close stale details and suppress restricted hits without losing private local work.
  await page.evaluate(()=>showSyncInfo(0,"",false,"revoked"));
  assert.equal(await page.locator("#itemSheet").isVisible(),false);
  assert.ok(!(await page.locator("main").innerText()).includes("协会通知"));
  await tap("#lookup");await input.fill("合成实验");
  assert.equal(await page.locator("#itemSheet .find-results button").count(),0);await tap(".sheet-head button");
  await tabs.nth(4).tap();
  await page.getByLabel("随手记内容").fill("我的本机记录");
  await page.getByRole("button",{name:"保存",exact:true}).tap();
  assert.ok(await page.getByText("我的本机记录",{exact:true}).isVisible());
  await page.evaluate(()=>{
    window.StationDiary={show:()=>JSON.stringify({cards:[],entries:[]})};
  });
  await page.getByRole("button",{name:"今日日记",exact:true}).tap();
  const draft=page.getByLabel("新增补记");await draft.fill("日记草稿");
  await page.evaluate(()=>showSyncInfo(0,"",false,"active"));
  assert.equal(await draft.inputValue(),"日记草稿");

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
