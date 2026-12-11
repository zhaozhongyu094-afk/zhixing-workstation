const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const today = "2026-12-02";
const previous = "2026-12-01";
const source = "wiki/summaries/练习 & 核对.md";
const card = {id:"study:synthetic", title:"合成练习 <A>", next:"写下两个步骤", doneWhen:"能解释第二步",
  source, updatedOn:previous, sourceAvailable:true};

function snapshot(daily) {
  return {
    today, checked:today+"T13:00:00+08:00", semester:"2026-09-01",
    events:[], subjects:[], tasks:[], changes:[], projects:[], activities:[],
    docs:[{path:source,title:"合成来源",updated:previous}],inbox:[],unscheduled:[],periodTimes:[],sources:{},
    desktopDaily:{projects:[],activities:[],study:[card],reviewedOn:today,issue:"", ...daily},
    plan:{fromDay:today,throughDay:"2026-12-08"}
  };
}

test("desktop daily learning cards and note navigation in an isolated browser", async t => {
  let playwright;
  try { playwright = require("playwright"); }
  catch (error) {
    if (error.code !== "MODULE_NOT_FOUND") throw error;
    t.skip("Browser integration requires Playwright on NODE_PATH.");
    return;
  }
  const temp = fs.mkdtempSync(path.join(__dirname, ".desktop-learning-test-"));
  const previousTemp = {TEMP:process.env.TEMP, TMP:process.env.TMP};
  process.env.TEMP = process.env.TMP = temp;
  t.after(() => {
    for (const [key,value] of Object.entries(previousTemp)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    assert.equal(path.dirname(fs.realpathSync(temp)),fs.realpathSync(__dirname));
    assert.ok(path.basename(temp).startsWith(".desktop-learning-test-"));
    fs.rmSync(temp,{recursive:true,force:true,maxRetries:6,retryDelay:150});
  });
  const browser = await playwright.chromium.launchPersistentContext(path.join(temp,"profile"),{
    ...(process.env.ZHIXING_TEST_BROWSER ? {executablePath:process.env.ZHIXING_TEST_BROWSER} : {channel:"msedge"}),headless:true,viewport:{width:1280,height:800},
    env:{...process.env,LOCALAPPDATA:temp},args:["--disable-background-networking","--no-proxy-server"]
  });
  try {
    let data = snapshot({reviewStatus:"first"});
    const origin = "https://workstation.test";
    const errors = [], requestedDocs = [];
    let documentGate;
    const staticRoot = path.join(__dirname,"static");
    await browser.route("**/*", async route => {
      const url = new URL(route.request().url());
      if(url.origin !== origin) return route.abort();
      if(url.pathname === "/api/software-update") return route.fulfill({json:{ready:false}});
      if(["/api/state","/api/refresh"].includes(url.pathname)) return route.fulfill({json:data});
      if(url.pathname === "/api/document"){
        requestedDocs.push(url.searchParams.get("path"));
        if(documentGate)await documentGate;
        return route.fulfill({json:{path:source,title:"合成来源",body:"# 合成来源\n\n公式练习原文",obsidian:"about:blank"}});
      }
      const relative = url.pathname === "/" ? "index.html" : decodeURIComponent(url.pathname.slice(1));
      const file = path.resolve(staticRoot,relative);
      if (!file.startsWith(staticRoot+path.sep) || !fs.existsSync(file)) return route.abort();
      return route.fulfill({path:file});
    });
    const page = await browser.newPage();
    page.setDefaultTimeout(5000);
    page.on("pageerror",error=>errors.push(error.message));
    const cdp=await browser.newCDPSession(page);
    const materialMedia=(transparency="no-preference", motion="no-preference", colors="none")=>
      cdp.send("Emulation.setEmulatedMedia",{features:[
        {name:"prefers-reduced-transparency",value:transparency},
        {name:"prefers-reduced-motion",value:motion},
        {name:"prefers-contrast",value:"no-preference"},
        {name:"forced-colors",value:colors}
      ]});
    await materialMedia("reduce");
    await page.goto(origin);
    await page.waitForFunction(()=>document.documentElement.dataset.glass==="static");
    await materialMedia();
    const appearance=page.locator("#glassPreference");
    const rail=page.locator("#nav .glass-face");
    await page.waitForSelector("#nav .glass-face.refracts",{state:"attached"});
    await appearance.selectOption("light");
    await page.waitForFunction(()=>!document.querySelector("#nav .refracts"));
    assert.equal(await page.locator("html").getAttribute("data-glass"),"light");
    await appearance.selectOption("static");
    await page.reload();
    await rail.waitFor({state:"attached"});
    assert.equal(await appearance.inputValue(),"static");
    assert.equal(await rail.evaluate(el=>getComputedStyle(el).backdropFilter),"none");
    await appearance.selectOption("full");
    await materialMedia("no-preference","reduce");
    await page.waitForFunction(()=>document.documentElement.dataset.glassMotion==="off");
    await materialMedia("no-preference","reduce","active");
    await page.waitForFunction(()=>document.documentElement.dataset.glass==="static");
    assert.equal(await appearance.inputValue(),"full");
    assert.match(await page.locator("#glassStatus").innerText(),/静态/);
    await materialMedia();
    await page.waitForSelector("#nav .glass-face.refracts",{state:"attached"});
    assert.equal(await page.locator("#station-glass-rim").count(),1);
    await page.evaluate(()=>window.scrollTo(0,0));
    const section = page.locator(".daily-learning");
    const article = section.locator("[data-daily-study]");
    const link = article.getByRole("button",{name:"查看来源 · 合成来源"});
    for(const place of ["首页","学习中心"]){
      if(place==="学习中心") await section.getByRole("button",{name:"学习中心"}).click();
      await section.getByRole("heading",{name:"今日学习建议"}).waitFor();
      const text = await article.innerText();
      for(const value of [card.title,card.next,card.doneWhen,"依据更新于 "+previous]) assert.ok(text.includes(value));
      assert.match(await section.innerText(),/今天已核对 · 2026-12-02 · 首次有效核对/);
      await link.click();
      await page.locator("#dialog[open] article").getByText("公式练习原文").waitFor();
      await page.getByRole("button",{name:"关闭",exact:true}).click();
    }
    assert.deepEqual(requestedDocs,[source,source]);

    // An async note opened from an existing dialog must stay dismissed after Escape.
    let releaseDocument;
    documentGate = new Promise(resolve=>{releaseDocument=resolve;});
    const pendingNote = page.evaluate(async note=>{
      window.Work.modal("正在阅读", "<p>待切换来源</p>");
      await window.Work.doc(note);
    }, source);
    await page.getByRole("dialog",{name:"正在阅读"}).waitFor();
    await page.keyboard.press("Escape");
    releaseDocument();
    await pendingNote;
    documentGate = null;
    assert.equal(await page.locator("#dialog[open]").count(),0);

    await page.locator('#nav a[href="#home"]').focus();
    await page.keyboard.press("Enter");
    await page.waitForFunction(()=>document.querySelector('#nav [aria-current="page"]').hash==="#home");
    assert.deepEqual(await page.evaluate(()=>[document.getElementById("crumb").textContent,
      ...document.getAnimations().map(a=>a.effect?.target?.className)]),["今日"]);

    for(const [fields,heading,expected,absent] of [
      [{reviewStatus:"changed"},"今日学习建议","此次核对有更新","无新事实"],
      [{reviewStatus:"unchanged"},"今日学习建议","此次核对无新事实","沿用上次有效日报"],
      [{reviewStatus:"changed",studyReviewStatus:"unchanged"},"今日学习建议","此次核对无新事实","此次核对有更新"],
      [{reviewStatus:"unchanged",reviewedOn:previous},"上次核对的学习建议","上次核对 · "+previous,"今天已核对"],
      [{reviewStatus:"cached",issue:"包校验失败"},"上次核对的学习建议","沿用上次有效日报 · 核对日期 "+today,"无新事实"],
      [{reviewStatus:"unavailable",reviewedOn:"",study:[],issue:"未找到本地日报"},"学习建议","暂无有效日报缓存","今日学习建议"],
      [{reviewedOn:previous},"上次核对的学习建议","上次核对 · "+previous,"无新事实"]
    ]){
      data = snapshot(fields);
      for(const hash of ["home","study"]){
        await page.goto(origin+"/#"+hash);
        await page.evaluate(()=>window.Work.reload());
        await section.getByRole("heading",{name:heading,exact:true}).waitFor();
        const text = await section.innerText();
        assert.ok(text.includes(expected));
        assert.ok(!text.includes(absent));
        assert.equal(await article.count(),fields.reviewStatus==="unavailable"?0:1);
      }
    }
    const legacy = {...card};
    delete legacy.sourceAvailable;
    for(const [row,hasLink] of [[legacy,true],[{...card,sourceAvailable:false},false],[{...legacy,source:"wiki/未登记.md"},false]]){
      data = snapshot({study:[row]});
      await page.evaluate(()=>window.Work.reload());
      assert.equal(await article.locator("[data-act=doc]").count(),Number(hasLink));
      if(!hasLink) assert.match(await article.innerText(),/本机来源暂不可用/);
    }
    // Refresh while a Chinese IME owns the search input. Keeping the element also
    // keeps selection and the browser's in-progress composition.
    await page.route("**/api/wiki-search?*",route=>route.fulfill({json:[]}));
    await page.goto(origin+"/#knowledge");
    const search=page.locator("#viewSearch");
    await search.fill("合成来源");
    await search.evaluate(e=>{
      e.focus();e.setSelectionRange(1,3);window.searchBefore=e;
      e.dispatchEvent(new CompositionEvent("compositionstart",{bubbles:true}));
    });
    await page.evaluate(()=>Work.reload());
    assert.deepEqual(await search.evaluate(e=>[e===window.searchBefore,e===document.activeElement,e.value,e.selectionStart,e.selectionEnd]),[true,true,"合成来源",1,3]);
    await search.dispatchEvent("compositionend");

    // A second Enter before the save response must not allocate another note.
    // Edits in another row survive successful saving of the first.
    await page.goto(origin+"/#home");
    const row={id:"note:existing",rev:1,text:JSON.stringify({title:"原值",done:false})};
    await page.route("**/api/workspace/show",route=>route.fulfill({json:{entries:[row]}}));
    let saveRequest,releaseSave;
    const saveStarted=new Promise(resolve=>{saveRequest=resolve;});
    const gate=new Promise(resolve=>{releaseSave=resolve;});
    const saves=[];
    await page.route("**/api/workspace/apply",async route=>{
      const op=route.request().postDataJSON();saves.push(op);saveRequest();await gate;
      return route.fulfill({json:{status:"applied",current:{id:op.itemId,rev:1,text:op.text}}});
    });
    await page.locator('[data-view-action="sharedNotebook"]').click();
    const add=page.locator("#shared-note input");
    await add.fill("新笔记");
    await add.press("Enter");await saveStarted;
    await add.evaluate(e=>e.form.requestSubmit());
    await page.getByRole("textbox",{name:"记录内容"}).fill("另一条仍在编辑");
    releaseSave();
    await page.waitForFunction(()=>document.querySelector("#shared-list").children.length===2);
    assert.equal(saves.length,1);
    assert.equal(await page.getByRole("textbox",{name:"记录内容"}).last().inputValue(),"另一条仍在编辑");
    assert.equal(await add.inputValue(),"");
    await page.keyboard.press("Escape");
    let startOpen,finishOpen;
    const openStarted=new Promise(resolve=>{startOpen=resolve;}),openGate=new Promise(resolve=>{finishOpen=resolve;});
    await page.route("**/api/workspace/show",async route=>{
      startOpen();await openGate;return route.fulfill({json:{entries:[row]}});
    });
    await page.locator('[data-view-action="sharedNotebook"]').click();await openStarted;
    await page.keyboard.press("Escape");
    const receivedOpen=page.waitForResponse(r=>r.url().endsWith("/api/workspace/show"));
    finishOpen();await receivedOpen;
    await page.evaluate(()=>new Promise(requestAnimationFrame));
    assert.equal(await page.locator("#dialog[open]").count(),0);

    // The last selected file wins even when the first preview finishes later.
    await page.goto(origin+"/#calendar");
    await page.locator('[data-view-action="import"]').click();
    let startA,finishA;
    const startedA=new Promise(resolve=>{startA=resolve;}),waitingA=new Promise(resolve=>{finishA=resolve;});
    await page.route("**/api/import-preview",async route=>{
      const {name}=route.request().postDataJSON();
      if(name==="a.csv"){startA();await waitingA;}
      return route.fulfill({json:[{date:today,title:name,confirmation:name}]});
    });
    const csv=name=>({name,mimeType:"text/csv",buffer:Buffer.from("日期,事项")});
    await page.locator("#viewImport").setInputFiles(csv("a.csv"));await startedA;
    await page.locator("#viewImport").setInputFiles(csv("b.csv"));
    await page.locator("#dialogBody p").filter({hasText:"b.csv"}).waitFor();
    const receivedA=page.waitForResponse(r=>r.url().endsWith("/api/import-preview"));finishA();await receivedA;
    await page.evaluate(()=>new Promise(requestAnimationFrame));
    assert.ok((await page.locator("#dialogBody p").innerText()).includes("b.csv"));
    await page.keyboard.press("Escape");
    assert.equal(await page.locator("#dialog[open]").count(),0);
    // Closing a preview invalidates its reservation. Reopening B and confirming twice applies exactly one payload.
    let finishImport,beginImport;
    const imported=[],startedImport=new Promise(resolve=>{beginImport=resolve;}),importGate=new Promise(resolve=>{finishImport=resolve;});
    await page.route("**/api/import",async route=>{
      imported.push(route.request().postDataJSON());beginImport();await importGate;
      return route.fulfill({json:{added:1,updated:0}});
    });
    await page.locator('[data-view-action="import"]').click();await page.locator("#viewImport").setInputFiles(csv("b.csv"));
    await page.getByRole("button",{name:"确认导入"}).evaluate(b=>{b.click();b.click();});
    await startedImport;finishImport();await page.waitForSelector("#dialog[open]",{state:"hidden"});
    assert.equal(imported.length,1);assert.equal(imported[0].name,"b.csv");assert.equal(imported[0].confirmation,"b.csv");
    const bells=page.locator('[data-view-action="bellTimes"]');
    await bells.click();
    await page.getByText("暂无已登记的节次作息。").waitFor();
    assert.equal(await page.locator("#dialog [data-act=source]").count(),0);
    await page.keyboard.press("Escape");
    assert.equal(await bells.evaluate(button=>button===document.activeElement),true);
    assert.deepEqual(errors,[]);
  } finally {
    await browser.close();
  }
});
