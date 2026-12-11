// Exercise the actual desktop files without touching a user's server or workspace.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const today = "2026-12-11";
function snapshot(){
  const lesson = (id, day, start, end, title, place) =>
    ({id,date:day,start,end,title,place,kind:"课程",status:"已确认",revision:1});
  return {
    today, checked:today+"T08:00:00+08:00", semester:"2026-09-07", periodTimes:[],
    projects:[], activities:[], docs:[], inbox:[], subjects:[], unscheduled:[], changes:[], sources:{}, plan:{},
    desktopDaily:{projects:[],activities:[],study:[]},
    tasks:[{id:"task-a",title:"合成预习记录",due:today,done:false,revision:1}],
    events:[
      {...lesson("cancel",today,"08:30","09:20","已取消的课","A101"),cancelled:true},
      lesson("event-a",today,"09:00","09:45","合成实验","B205"),
      lesson("event-b",today,"10:00","11:30","合成实验","C306"),
      lesson("event-c","2026-12-12","10:10","11:45","合成复习","图书馆")
    ]
  };
}

test("desktop today, note drafts, request identity, timetable, undo and layout",async t=>{
  let playwright;
  try { playwright=require("playwright"); }
  catch(error){
    if(error.code!=="MODULE_NOT_FOUND")throw error;
    t.skip("Requires Playwright on NODE_PATH.");return;
  }
  const temp=fs.mkdtempSync(path.join(__dirname,".today-flow-test-"));
  const prior={TEMP:process.env.TEMP,TMP:process.env.TMP};
  process.env.TEMP=process.env.TMP=temp;
  t.after(()=>{
    for(const [name,value] of Object.entries(prior)){
      if(value===undefined)delete process.env[name];else process.env[name]=value;
    }
    assert.equal(path.dirname(fs.realpathSync(temp)),fs.realpathSync(__dirname));
    fs.rmSync(temp,{recursive:true,force:true,maxRetries:6,retryDelay:150});
  });
  const browser=await playwright.chromium.launchPersistentContext(path.join(temp,"profile"),{
    ...(process.env.ZHIXING_TEST_BROWSER?{executablePath:process.env.ZHIXING_TEST_BROWSER}:{channel:"msedge"}),
    headless:true,viewport:{width:1344,height:820},env:{...process.env,LOCALAPPDATA:temp},
    args:["--disable-background-networking","--no-proxy-server"]
  });
  let finish;
  try{
    const origin="https://workstation.test",staticRoot=path.join(__dirname,"static");
    const data=snapshot(),entries=[],errors=[],notes=[],tasks=[];
    let start;
    const started=new Promise(resolve=>{start=resolve;}),gate=new Promise(resolve=>{finish=resolve;});
    await browser.route("**/*",async route=>{
      const url=new URL(route.request().url()),reply=json=>route.fulfill({json});
      if(url.origin!==origin)return route.abort();
      if(url.pathname==="/api/state")return reply(data);
      if(url.pathname==="/api/software-update")return reply({ready:false});
      if(url.pathname==="/api/workspace/show")return reply({entries});
      if(url.pathname==="/api/workspace/apply"){
        const op=route.request().postDataJSON();notes.push(op);start();await gate;
        const current={id:op.itemId,text:op.text,rev:1};entries.push(current);
        return reply({status:"applied",current});
      }
      if(url.pathname==="/api/tasks"){
        const op=route.request().postDataJSON(),task=data.tasks[0];tasks.push(op);
        if(op.id!==task.id||op.expectedRevision!==task.revision)return route.fulfill({status:409,json:{error:"版本冲突"}});
        task.done=op.action==="set"?op.done:false;task.revision++;
        return reply({tasks:data.tasks,undo:op.action==="set"?{action:"undo",id:task.id,expectedRevision:task.revision}:undefined});
      }
      const file=path.resolve(staticRoot,url.pathname==="/"?"index.html":decodeURIComponent(url.pathname.slice(1)));
      if(!file.startsWith(staticRoot+path.sep)||!fs.existsSync(file))return route.abort();
      return route.fulfill({path:file});
    });
    const page=await browser.newPage();
    page.on("pageerror",error=>errors.push(error.message));
    page.setDefaultTimeout(5000);
    await page.clock.setFixedTime(new Date(data.checked));
    await page.goto(origin);
    const hero=page.locator(".today-hero"),memo=page.locator("#courseMemo"),escape=()=>page.keyboard.press("Escape");
    assert.equal(await hero.getAttribute("data-view-id"),"event-a");
    const day=page.locator(".today-week button").nth(5);
    await day.click();assert.match(await hero.textContent(),/合成复习/);
    await day.press("ArrowLeft");assert.equal(await hero.getAttribute("data-view-id"),"event-a");
    await hero.click();await memo.fill("A 课草稿");
    await memo.evaluate(el=>{window.kept=el;el.setSelectionRange(1,3);});
    data.events[1].place="E401";
    await page.evaluate(()=>Work.reload());
    assert.match(await page.locator(".course-summary").textContent(),/E401/);
    assert.deepEqual(await memo.evaluate(el=>[el===window.kept,el.selectionStart,el.selectionEnd]),[true,1,3]);
    await escape();await page.click('.today-row[data-view-id="event-b"]');
    assert.equal(await memo.inputValue(),"");await escape();await hero.click();
    assert.equal(await memo.inputValue(),"A 课草稿");
    await memo.dispatchEvent("compositionstart");await page.locator(".course-note").evaluate(f=>f.requestSubmit());
    assert.equal(notes.length,0);
    await memo.dispatchEvent("compositionend");
    await page.locator(".course-note").evaluate(f=>{f.requestSubmit();f.requestSubmit();});
    await started;await memo.fill("新输入");finish();
    await page.locator(".course-notes p").waitFor();
    assert.equal(notes.length,1);assert.equal(await memo.inputValue(),"新输入");
    const linked=JSON.parse(notes[0].text);
    assert.deepEqual([linked.itemDomain,linked.itemId,linked.focusDay,linked.title],["events","event-a",today,"A 课草稿"]);
    await page.click("[data-view-action=locate]");
    await page.waitForFunction(()=>document.activeElement.dataset.recordId==="events/event-a");
    await page.goBack();await page.click(".today-checks input");
    await page.click("#toast button");
    await page.waitForFunction(()=>document.querySelector(".today-checks input")?.dataset.revision==="3");
    assert.deepEqual(tasks.map(r=>[r.action,r.id,r.expectedRevision]),[["set","task-a",1],["undo","task-a",2]]);
    assert.ok(tasks[0].opId&&tasks[1].opId&&tasks[0].opId!==tasks[1].opId);
    assert.equal(await page.isChecked(".today-checks input"),false);

    // Neither an Escape nor reopening from the header may lose unsubmitted edits.
    await page.click(".today-add");await page.fill("#taskTitle","待办草稿");await escape();
    await page.click(".today-add");assert.equal(await page.inputValue("#taskTitle"),"待办草稿");
    await page.click('#taskFilters [data-filter="done"]');
    assert.equal(await page.locator("[data-tasks] input").count(),0);
    await page.click('#taskFilters [data-filter="open"]');
    assert.equal(await page.locator("[data-tasks] input").count(),1);
    assert.equal(await page.inputValue("#taskTitle"),"待办草稿");await escape();
    await page.click("#quick");await page.fill("#shared-note input","快记草稿");
    const edit=page.locator('#shared-list [aria-label="记录内容"]');
    await edit.fill("关联记录草稿");await escape();await page.click("#quick");
    assert.equal(await page.inputValue("#shared-note input"),"快记草稿");
    assert.equal(await edit.inputValue(),"关联记录草稿");await escape();

    await page.emulateMedia({reducedMotion:"reduce"});
    for(const width of [320,390,768,901,1100,1180,1366,1600]){
      await page.setViewportSize({width,height:830});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),"Overflow at "+width);
    }
    assert.deepEqual(errors,[]);
  }finally{finish?.();await browser.close();}
});
