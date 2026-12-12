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
    const picker=page.getByLabel("选择日程日期");
    await picker.fill("2026-12-14");
    assert.equal(await picker.inputValue(),"2026-12-14");
    assert.equal(await page.locator('.today-week [aria-pressed=true]').getAttribute("data-view-id"),"2026-12-14");
    await page.getByRole("button",{name:"回今天",exact:true}).click();
    assert.equal(await picker.inputValue(),today);
    const day=page.locator(".today-week button").nth(5);
    await day.click();assert.match(await hero.textContent(),/合成复习/);
    await day.press("ArrowLeft");assert.equal(await hero.getAttribute("data-view-id"),"event-a");
    await hero.click();await memo.fill("A 课草稿");
    const dialog=page.locator("#dialog");
    assert.equal(await dialog.evaluate(d=>d.matches(":modal")),false);
    await memo.evaluate(el=>{window.resizeMemo=el;el.setSelectionRange(1,3);});
    await page.setViewportSize({width:800,height:820});
    await page.waitForFunction(()=>document.querySelector("#dialog").matches(":modal"));
    await page.setViewportSize({width:1366,height:768});
    await page.waitForFunction(()=>!document.querySelector("#dialog").matches(":modal"));
    assert.deepEqual(await memo.evaluate(el=>[el===window.resizeMemo,el===document.activeElement,el.selectionStart,el.selectionEnd]),[true,true,1,3]);
    await memo.evaluate(el=>{window.kept=el;el.setSelectionRange(1,3);});
    data.events[1].place="E401";
    await page.evaluate(()=>Work.reload());
    assert.match(await page.locator(".course-summary").textContent(),/E401/);
    assert.deepEqual(await memo.evaluate(el=>[el===window.kept,el.selectionStart,el.selectionEnd]),[true,1,3]);
    const lessonB=page.locator('.today-row[data-view-id="event-b"]');
    await lessonB.click();
    assert.equal(await memo.inputValue(),"");
    await page.evaluate(()=>Work.reload());await escape();
    assert.equal(await lessonB.evaluate(b=>b===document.activeElement),true);
    await hero.click();
    assert.equal(await memo.inputValue(),"A 课草稿");
    await memo.dispatchEvent("compositionstart");await page.locator(".course-note").evaluate(f=>f.requestSubmit());
    assert.equal(notes.length,0);
    await memo.dispatchEvent("compositionend");
    await page.locator(".course-note").evaluate(f=>{f.requestSubmit();f.requestSubmit();});
    await started;await memo.fill("A 课草稿 ");finish();
    await page.locator(".course-notes p").waitFor();
    assert.equal(notes.length,1);assert.equal(await memo.inputValue(),"A 课草稿 ");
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

    // Interrupt the real course panel at both sampled positions. Focus the new
    // opener exactly as a pointer activation does before switching course.
    const cdp=await browser.newCDPSession(page);
    await cdp.send("Emulation.setEmulatedMedia",{features:[
      {name:"prefers-reduced-transparency",value:"no-preference"},
      {name:"prefers-reduced-motion",value:"no-preference"},
      {name:"prefers-contrast",value:"no-preference"}
    ]});
    await page.waitForFunction(()=>stationGlass.motion());
    for(const phase of [.3,.7]){
      const gaps=await page.evaluate(phase=>{
        const dlg=document.querySelector("#dialog"),a=document.querySelector(".today-hero"),b=document.querySelector('.today-row[data-view-id="event-b"]');
        a.dispatchEvent(new PointerEvent("pointerdown",{bubbles:true}));a.focus();a.click();
        const motion=()=>dlg.getAnimations().find(x=>x instanceof Animation && !(x instanceof CSSAnimation) && x.effect.target===dlg);
        const progress=()=>{const m=motion();m.pause();m.currentTime=m.effect.getTiming().duration*phase;return dlg.getBoundingClientRect().x;};
        const opening=progress();dlg.querySelector(".dialogClose").click();
        const closeGap=Math.abs(dlg.getBoundingClientRect().x-opening);
        const closing=progress();b.focus();b.click();
        const openGap=Math.abs(dlg.getBoundingClientRect().x-closing);
        return [closeGap,openGap];
      },phase);
      assert.ok(gaps.every(x=>x<=1),gaps.join(","));
      await escape();
    }
    await page.emulateMedia({reducedMotion:"reduce"});
    for(const width of [320,390,768,901,1100,1180,1366,1600]){
      await page.setViewportSize({width,height:830});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),"Overflow at "+width);
    }
    // A committed checkbox with a lost response reuses its receipt. Undo cannot overwrite a later revision.
    const task=data.tasks[0],attempts=[],receipts=new Map();
    await page.route("**/api/tasks",async r=>{
      const op=r.request().postDataJSON();attempts.push(op);
      if(receipts.has(op.opId))return r.fulfill({json:receipts.get(op.opId)});
      if(op.expectedRevision!==task.revision)return r.fulfill({status:409,json:{error:"版本冲突"}});
      task.done=op.done;task.revision++;receipts.set(op.opId,{undo:{action:"undo",id:task.id,expectedRevision:task.revision}});
      await r.abort("failed");
    });
    await page.click('.today-tasks input[data-task-id="task-a"]');await page.getByRole("button",{name:"重试",exact:true}).click();
    await page.getByRole("button",{name:"撤销",exact:true}).waitFor();assert.equal(attempts.length,2);assert.deepEqual(attempts[0],attempts[1]);
    task.revision++;const newer=task.revision;
    await page.getByRole("button",{name:"撤销",exact:true}).click();await page.getByText(/版本冲突.*当前待办已完成/).waitFor();
    assert.equal(task.revision,newer);assert.equal(task.done,true);

    // A member deadline is a direct link even without personal tasks; candidate dates and internal plans stay out.
    const member={id:"member",title:"正式收件",category:"成员提交截止",date:today,time:"12:00",status:"截止已明确",source:"club-source",revision:1,editToken:"old",next:"原下一步"};
    data.desktopDaily.activities=[{...member,id:"plan",time:"10:00",category:"内部计划"},{...member,id:"gone",time:"09:00",archived:true},
      {...member,id:"unsure",time:"09:30",status:"日期待核"},{...member,id:"expired",time:"07:00"},member];
    data.tasks=[];await page.evaluate(()=>Work.reload());
    assert.equal(await page.locator('.today-tasks [data-domain="activities"]').getAttribute('data-view-id'),'member');
    data.events=[];await page.evaluate(()=>Work.reload());assert.equal(await hero.getAttribute('data-view-id'),'member');
    await hero.click();await page.getByRole("heading",{name:"正式收件"}).waitFor();
    await page.getByRole("button",{name:"修订安排"}).click();await page.locator('[name="next"]').fill("我的下一步");
    const changes=[];await page.route("**/api/records",r=>{
      const op=r.request().postDataJSON();changes.push(op);
      if(changes.length===1){
        member.revision=2;member.editToken="new";member.time="16:00";member.next="另一端下一步";
        return r.fulfill({status:409,json:{error:"事项版本冲突"}});
      }
      Object.assign(member,op.changes);member.revision++;return r.fulfill({json:{ok:true}});
    });
    await page.getByRole("button",{name:"保存修订"}).click();await page.getByText(/当前：另一端下一步.*我的：我的下一步/).waitFor();
    await page.getByRole("button",{name:"保留草稿，按当前版本核对"}).click();assert.equal(await page.locator('[name="time"]').inputValue(),"16:00");
    await page.getByRole("button",{name:"保存修订"}).click();
    await page.locator("#dialog .record-edit").waitFor({state:"hidden"});
    await page.getByRole("heading",{name:"正式收件"}).waitFor();
    assert.equal(changes[1].expectedRevision,2);assert.equal(changes[1].expectedView,"new");assert.deepEqual(changes[1].changes,{next:"我的下一步"});await escape();

    // A timer started from a task uses its absolute deadline. Stopping it does not automatically create a record.
    data.tasks=[task];await page.evaluate(()=>Work.reload());
    await page.evaluate(()=>Views.openRecord("tasks",Work.state().tasks[0],Work.state()));
    let clockRow,focusConflict=false;
    const written=[],noteRows=[];
    await page.route("**/api/workspace/show",r=>r.fulfill({json:{entries:[...(clockRow?[clockRow]:[]),...noteRows]}}));
    await page.route("**/api/workspace/apply",r=>{
      const op=r.request().postDataJSON();written.push(op);
      if(op.itemId==="focus"){
        if(focusConflict){focusConflict=false;clockRow={...clockRow,rev:clockRow.rev+1,text:JSON.stringify({...JSON.parse(clockRow.text),until:Date.parse(data.checked)+3600000})};return r.fulfill({json:{status:"conflict",current:clockRow}});}
        clockRow={id:"focus",text:op.text,rev:(clockRow?.rev||0)+1};return r.fulfill({json:{status:"applied",current:clockRow}});
      }
      const current={id:op.itemId,text:op.text,rev:1};noteRows.push(current);return r.fulfill({json:{status:"applied",current}});
    });
    await page.getByRole("button",{name:"进入专注"}).click();await page.getByRole("button",{name:"开始 25 分钟"}).click();
    await page.getByRole("button",{name:"结束专注"}).waitFor();assert.equal(JSON.parse(clockRow.text).until,Date.parse(data.checked)+1500000);
    await page.clock.setFixedTime(new Date(Date.parse(data.checked)+300000));
    await page.keyboard.press("Control+k");await page.waitForTimeout(1150);await escape();await page.getByText(/合成预习记录 · 20:00/).waitFor();
    focusConflict=true;await page.getByRole("button",{name:"结束专注"}).click();
    await page.getByText("专注状态已被另一端修改，请核对当前计时。").waitFor();assert.equal(JSON.parse(clockRow.text).until,Date.parse(data.checked)+3600000);
    await escape();await page.getByRole("button",{name:"进入专注"}).click();await page.getByRole("button",{name:"结束专注"}).click();
    await page.getByRole("button",{name:"保存本轮记录"}).waitFor();assert.equal(noteRows.length,0);
    await page.getByRole("button",{name:"保存本轮记录"}).click();
    await page.waitForSelector("#focus-record",{state:"hidden"});assert.equal(noteRows.length,1);assert.equal(JSON.parse(noteRows[0].text).itemId,undefined);
    await escape();await page.getByRole("button",{name:"进入专注"}).click();assert.equal(await page.locator("#focus-record").isVisible(),false);
    await page.getByRole("button",{name:"开始 25 分钟"}).click();await page.getByRole("button",{name:"结束专注"}).click();
    await page.getByRole("button",{name:"保存本轮记录"}).click();await page.waitForSelector("#focus-record",{state:"hidden"});
    const attached=JSON.parse(noteRows[1].text);assert.equal(attached.itemId,task.id);assert.equal(attached.itemDomain,"tasks");
    const row=page.locator('[data-entry-id="'+noteRows[1].id+'"]');
    const remote={...noteRows[1],rev:2,text:JSON.stringify({...attached,title:"另一端笔记"})};
    const edits=[];await page.route("**/api/workspace/apply",r=>{
      const op=r.request().postDataJSON();edits.push(op);
      if(edits.length===1)return r.fulfill({json:{status:"conflict",current:remote}});
      return r.fulfill({json:{status:"applied",current:{id:op.itemId,rev:3,text:op.text}}});
    });
    await row.getByLabel("记录内容").fill("我的笔记");await row.getByRole("button",{name:"保存修改"}).click();
    await page.getByText(/当前版本 另一端笔记/).waitFor();assert.equal(await row.getByLabel("记录内容").inputValue(),"我的笔记");
    await page.getByRole("button",{name:"采用我的修改"}).click();await page.getByText("已存本机。",{exact:true}).waitFor();
    assert.deepEqual(edits.map(e=>e.baseRev),[1,2]);assert.notEqual(edits[0].opId,edits[1].opId);
    await escape();await escape();

    const reviews=[],subject={id:"circuits",title:"电路原理",scope:[],reviewRev:0,reviewed:false};
    data.finalsReview={term:"2026-2027-1",subjects:[subject]};await page.evaluate(()=>{Work.go("study");return Work.reload();});
    await page.route("**/api/finals/review",r=>{
      const op=r.request().postDataJSON();reviews.push(op);
      if(reviews.length===1)return r.abort("failed");
      subject.reviewRev=1;subject.reviewed=true;return r.fulfill({json:{ok:true}});
    });
    const review=page.locator('[data-view-action="finalReview"]');await review.click();await page.waitForFunction(()=>!document.querySelector('[data-view-action="finalReview"]').disabled);
    await review.click();await page.getByRole("button",{name:"已复习 · 撤销"}).waitFor();
    assert.equal(reviews.length,2);assert.ok(reviews[0].opId);assert.deepEqual(reviews[0],reviews[1]);
    const peer={...subject,id:"other",reviewed:false,action:"复做错题",examDate:"2026-12-20",reviewDate:"2026-12-17",reviewRev:0};
    data.finalsReview.subjects.push(peer);
    await page.evaluate(()=>Work.reload());
    await page.keyboard.press("Control+k");
    await page.locator("#commandField").fill("复做错题");
    await page.locator('[data-result-key="review:2026-2027-1/other"]').click();
    await page.locator('[data-finals-subject="other"]').waitFor();
    await page.locator(".review-start").click();
    await page.locator(".review-session #shared-timer").waitFor();
    await escape();
    assert.equal(reviews.length,2);
    await page.locator(".review-filters button").last().click();
    assert.equal(await page.locator(".review-subject").count(),1);
    assert.equal(await page.locator(".review-detail").getAttribute("data-finals-subject"),"circuits");
    await page.locator(".review-filters button").first().click();
    await page.evaluate(()=>Work.go("home"));
    await page.locator(".review-shortcut").click();
    await page.locator('[data-finals-subject="other"]').waitFor();

    const devices=[{id:"aaaa1111",name:"同名手机",state:"active"},{id:"bbbb2222",name:"同名手机",state:"active"}],revoke=[];
    await page.route("**/api/devices",r=>{const op=r.request().postDataJSON();if(op.action==="revoke"){revoke.push(op.id);devices.find(d=>d.id===op.id).state="revoked";}
      return r.fulfill({json:{devices,publisher:"合成发布端"}});});
    await page.click("#devices");const device=page.locator('[data-act="device-confirm"][data-id="bbbb2222"]');
    await device.click();await page.getByRole("button",{name:"取消",exact:true}).click();assert.equal(revoke.length,0);
    await device.click();await page.getByRole("button",{name:"确认撤销"}).evaluate(b=>{b.click();b.click();});
    await page.getByRole("heading",{name:"已撤销"}).waitFor();assert.deepEqual(revoke,["bbbb2222"]);await escape();
    assert.deepEqual(errors,[]);
  }finally{finish?.();await browser.close();}
});
