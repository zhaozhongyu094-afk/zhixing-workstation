const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");

test("session drafts, operation retries and late project results", async t => {
  let playwright;
  try { playwright = require("playwright"); }
  catch (err) {
    if (err.code !== "MODULE_NOT_FOUND") throw err;
    t.skip("Requires Playwright.");
    return;
  }
  const browser = await playwright.chromium.launch(process.env.ZHIXING_TEST_BROWSER
    ? {executablePath:process.env.ZHIXING_TEST_BROWSER} : {channel:"msedge"});
  t.after(()=>browser.close());
  const page = await browser.newPage();
  const errors=[];
  page.setDefaultTimeout(3500);
  page.on("pageerror",e=>errors.push(e.message));
  await page.route("**/*",route=>route.fulfill({contentType:"text/html",body:"<main></main>"}));
  await page.goto("https://workstation.test/");
  for(const file of ["diary.js","projects.js"]){
    await page.addScriptTag({path:path.join(__dirname,"static",file)});
  }
  await page.evaluate(()=>{
    window.calls=[];
    window.api={
      show:async()=>({cards:[],entries:[]}),
      apply:async op=>{
        calls.push(op);
        if(calls.length===1)throw Error("offline");
        if(calls.length===2)return new Promise(r=>window.ack=()=>r({status:"applied"}));
        return {status:"applied"};
      }
    };
    stationDiary.mount(document.querySelector("main"),api);
  });
  const date=page.getByLabel("日记日期"), text=page.getByLabel("新增补记");
  const save=page.getByRole("button",{name:"保存补记"});
  await date.fill("2024-01-02");
  await text.fill("甲");
  await date.fill("2024-01-03");
  assert.equal(await text.inputValue(),"");
  await text.fill("乙");
  await date.fill("2024-01-02");
  assert.equal(await text.inputValue(),"甲");
  await text.dispatchEvent("compositionstart");
  assert.equal(await save.isDisabled(),true);
  await text.dispatchEvent("compositionend");
  await save.click();
  await page.getByText("操作未完成，输入仍保留。").waitFor();
  await text.press("Control+Enter");
  await page.waitForFunction(()=>window.ack);
  assert.equal(await page.evaluate(()=>calls[0].opId===calls[1].opId),true);
  await date.fill("2024-01-03");
  await page.evaluate(()=>ack());
  assert.equal(await text.inputValue(),"乙");
  await date.fill("2024-01-02");
  assert.equal(await text.inputValue(),"");
  await page.evaluate(()=>{
    document.querySelector("main").replaceChildren();
    stationDiary.mount(document.querySelector("main"),api);
  });
  await date.fill("2024-01-03");
  assert.equal(await text.inputValue(),"乙");
  assert.equal(await page.evaluate(()=>localStorage.length+sessionStorage.length),0);
  assert.equal(await page.evaluate(()=>stationDiary.hasDrafts()),true);
  await page.evaluate(()=>{
    api.show=async day=>({date:day,cards:[{id:"step",title:day+" 建议",action:"合成建议",doneWhen:"合成验收",rev:0,done:false}],entries:[]});
  });
  await page.clock.setFixedTime(new Date("2026-12-11T15:59:00Z"));
  await date.fill("2026-12-10");
  await text.fill("十号草稿");
  await page.clock.setFixedTime(new Date("2026-12-11T16:01:00Z"));
  await page.evaluate(()=>stationDiaryUpdated());
  assert.equal(await date.inputValue(),"2026-12-10");
  assert.equal(await text.inputValue(),"十号草稿");
  await page.getByRole("button",{name:"回到今天"}).click();
  assert.equal(await date.inputValue(),"2026-12-12");
  await page.getByText("2026-12-12 建议",{exact:true}).waitFor();
  assert.equal(await page.getByText("2026-12-10 建议",{exact:true}).count(),0);
  assert.equal(await text.inputValue(),"");
  await date.fill("2026-12-10");
  assert.equal(await text.inputValue(),"十号草稿");
  await page.evaluate(()=>{
    api.apply=async()=>({status:"conflict",current:{text:"另一端原文"},currentRev:3});
    Object.defineProperty(navigator,"clipboard",{configurable:true,value:{writeText:async text=>window.copied=text}});
  });
  await save.click();
  await page.getByText("当前版本 · 另一端原文").waitFor();
  await page.getByRole("button",{name:"复制草稿"}).click();
  assert.equal(await page.evaluate(()=>window.copied),"十号草稿");
  assert.equal(await text.inputValue(),"十号草稿");

  await page.evaluate(()=>{
    const projects=["a","b"].map(id=>({id,name:id,path:id,git:{ref:"local",sha:"ab",remoteKey:"r"},chats:[]}));
    window.messages=[];
    window.Work={state:()=>({projects}),esc:s=>s,toast:t=>messages.push(t),
      modal:(_,html)=>document.querySelector("main").innerHTML=html,render:()=>{},
      api:async path=>{
        if(path==="/api/remote")return new Promise(r=>window.finish=()=>r({state:"old",local:"ab",remoteKey:"r"}));
        if(path.startsWith("/api/candidates"))return [];
        throw Error(path);
      }};
    return Projects.manage("a");
  });
  await page.locator('[data-mode="paste"]').click();
  await page.locator('[name="link"]').fill("synthetic-id");
  await page.evaluate(()=>Projects.manage("b"));
  assert.equal(await page.locator('[name="link"]').inputValue(),"");
  await page.evaluate(()=>Projects.manage("a"));
  assert.equal(await page.locator('[name="link"]').inputValue(),"synthetic-id");
  await page.evaluate(()=>Projects.open("a"));
  await page.locator('[data-pj="check"]').click();
  await page.evaluate(()=>{Projects.open("b");finish();});
  assert.equal(await page.locator("[data-project-detail]").getAttribute("data-project-detail"),"b");
  assert.deepEqual(await page.evaluate(()=>messages),[]);
  assert.deepEqual(errors,[]);
});
