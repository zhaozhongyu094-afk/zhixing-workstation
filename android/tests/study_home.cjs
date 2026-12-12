/* Run with Node, Playwright and Edge. An optional HTML argument tests the page extracted from an APK. */
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const assert = require("node:assert/strict");
const { chromium } = require("playwright");

const root = path.resolve(__dirname, "../..");
function sourcePage() {
  const read = name => fs.readFileSync(path.join(root, name), "utf8");
  const wrap = (ext, text) => ext === "css" ? "<style>" + text + "</style>" :
    "<script>" + text.replace(/<\/script/g, "<\\/script") + "</script>";
  return read("android/assets/dashboard.html")
    .replace(/<!-- workstation-material:(css|js) -->/g, (_, ext) =>
      wrap(ext, read("static/workstation." + ext).split("/* Desktop workstation */")[0]))
    .replace(/<!-- shared:([\w./-]+\.(css|js)) -->/g, (_, file, ext) => wrap(ext, read("static/" + file)))
    .replace("<!-- phone:chrome.css -->", () => wrap("css", read("android/ui/chrome.css")))
    .replace(/\/\* phone:([\w-]+\.js) \*\//g, (_, file) => read("android/ui/" + file));
}

async function check() {
  const html = process.argv[2] ? fs.readFileSync(process.argv[2], "utf8") : sourcePage();
  const browser = await chromium.launch({...(process.env.ZHIXING_TEST_BROWSER ? {executablePath:process.env.ZHIXING_TEST_BROWSER} : {channel:"msedge"}), args:["--disable-background-networking"]});
  try {
    const page = await browser.newPage({viewport:{width:390,height:810}, isMobile:true, hasTouch:true});
    const errors = [], pathsRead = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.exposeFunction("recordPath", p => pathsRead.push(p));
    const wikiPath = "wiki/合成依据.md", docName = "合成依据";
    const ref = createHash("sha256").update(wikiPath, "utf8").digest("hex");
    await page.addInitScript(({wikiPath,docName,ref}) => {
      window.testDocs = [{path:wikiPath,title:docName,sourceRef:ref,updated:"2026-12-02",summary:""}];
      window.StationWiki = {catalog:()=>JSON.stringify(window.testDocs), commit:()=>"",
        body:p=>{window.recordPath(p);return "证据样例正文";}, matches:()=>"[]"};
    }, {wikiPath, docName, ref});
    await page.route("**/*", route => route.request().url() === "https://app.invalid/" ?
      route.fulfill({contentType:"text/html; charset=utf-8",body:html}) : route.abort());
    await page.clock.setFixedTime(new Date("2026-12-02T15:59:00Z"));
    await page.goto("https://app.invalid/");
    const main=page.locator("main"), home=page.getByRole("navigation").getByRole("button",{name:"今日",exact:true});
    const has=async s=>assert.ok((await main.innerText()).includes(s),s);
    const lacks=async s=>assert.ok(!(await main.innerText()).includes(s),s);
    await has("尚未收到学习建议快照");await has("暂无成功同步时间记录");
    const card={id:"study:a",origin:"study",title:"合成卡 A",action:"根据样例绘制波形",doneWhen:"标出三个边沿",sourceRef:ref};
    const plan={reviewed:"2026-12-02",reviewStatus:"unchanged",study:[card,{...card,id:"study:b",title:"合成卡 B",sourceRef:"1".repeat(64)}]};
    const packet={captured:"2026-11-30T09:05:00+08:00",semester:"2026-09-07",fromDate:"2026-11-16",events:[],activities:[],projects:[],tasks:[],unscheduled:[],wikiCatalog:[],plan};
    const show=async p=>page.evaluate(p=>window.showData(JSON.stringify(p)),p);
    await show(packet);
    await has("今日学习建议");await has("根据样例绘制波形");await has("完成标准 · 标出三个边沿");
    await has("内容核对日 · 2026-12-02");await has("没有新的学习事实");await lacks("上次成功同步快照");
    const time=Date.parse("2026-12-02T15:54:11Z");
    const sync=async(network,failed,access="active")=>page.evaluate(([t,n,f,a])=>window.showSyncInfo(t,n,f,a),[time,network,failed,access]);
    await sync("",false);await has("上次成功同步快照 · 2026-12-02 23:54:11");
    await sync("offline",true);await has("离线 · 显示本机缓存");await has("23:54:11");
    await sync("",true);await has("本次同步未成功");await lacks("离线 · 显示本机缓存");
    await sync("",false,"revoked");await has("设备授权已撤销");
    await sync("",false);
    const openSource=()=>page.getByRole("button",{name:"查看依据 · 合成依据",exact:true}).first().click();
    await openSource();await has("证据样例正文");
    await page.getByRole("button",{name:"‹ 返回学习建议",exact:true}).click();
    await has("今日学习建议");
    await page.getByRole("button",{name:"查看全部 2 条学习建议"}).click();
    await has("合成卡 B");await has("依据文档尚未保存在手机上");
    await openSource();
    await page.evaluate(()=>window.stationWikiBack());await has("合成卡 B");
    assert.deepEqual(pathsRead,[wikiPath,wikiPath]);
    await home.click();
    await page.clock.setFixedTime(new Date("2026-12-02T16:01:00Z"));
    await page.evaluate(()=>document.dispatchEvent(new Event("visibilitychange")));
    await has("最近核对的学习建议");await has("手机尚未收到今天的核对记录");
    for(const [reviewStatus,expect] of [["first","首次记录"],["changed","学习建议有变化"],["cached","沿用上次有效核对"]]){
      await show({...packet,plan:{...plan,reviewStatus}});await has(expect);
    }
    await show({...packet,plan:{reviewStatus:"unavailable",study:[]}});await has("尚无有效学习核对记录");await lacks("合成卡");
    await show({...packet,plan:{reviewed:plan.reviewed,study:[{...card,sourceRef:undefined}]}});
    await has("当前快照未提供可定位的依据文档");await lacks("新的学习事实");
    await show({...packet,plan:{...plan,study:[{...card,sourceRef:"X:/fixture/wiki-note.md"}]}});
    assert.equal(await page.getByRole("button",{name:/查看依据/}).count(),0);await lacks("X:/fixture/");
    // Same name, separate records. Navigation, reading and focus never write a review.
    const subject={term:"2026-2027-1",title:"数学基础",origin:"finals",action:"复做错题",sourceRef:ref,reviewDate:"2026-12-03"};
    const finals=[{...subject,id:"b",examDate:"2026-12-19"},{...subject,id:"a",examDate:null,scope:["只给甲的范围"]}];
    const fixture={...packet,features:{workspace:true},plan:{...plan,finals}};
    await page.evaluate(()=>{
      window.changes36=[];window.rows36=[];
      window.StationWorkspace={read:()=>JSON.stringify({entries:rows36}),save:(id,text,rev)=>{
        changes36.push([id,text,rev]);rows36=[...rows36.filter(r=>r.id!==id),{id,text,rev:rev+1}];return true;
      }};
    });
    const linkedCourse={id:"course",date:"2026-12-03",kind:"理论课",title:"基础课",start:"09:00",end:"09:45",place:"A室"};
    await show({...fixture,events:[linkedCourse],plan:{...fixture.plan,weekly:[{...card,eventId:linkedCourse.id}]}});
    await main.locator(".hero-record").click();
    await page.getByText("学习依据",{exact:true}).click();
    await has("证据样例正文");
    await main.getByText("‹ 返回课程",{exact:true}).click();
    await page.locator("dialog[open]").getByText("A室",{exact:true}).waitFor();
    await page.evaluate(()=>closeStationSheet(false));
    await show(fixture);
    await page.locator("#lookup").click();
    await page.locator("dialog[open] input").first().fill("数学基础");
    await page.locator('[data-hit="review/2026-2027-1/a"]').click();
    await has("只给甲的范围");
    await main.locator(".review-link").click();
    await has("证据样例正文");
    await page.evaluate(()=>window.stationWikiBack());
    await has("只给甲的范围");
    await page.evaluate(()=>window.stationWikiBack());
    await page.locator('dialog[open] [data-hit="review/2026-2027-1/a"]').waitFor();
    await page.evaluate(()=>closeStationSheet(false));
    await main.locator(".review-shortcut").click();
    const pick=id=>main.locator('[data-subject-key="2026-2027-1/'+id+'"]');
    await pick("a").click();await has("只给甲的范围");
    const detail=main.locator(".review-detail");
    assert.match(await detail.innerText(),/考核日期待核/);
    assert.match(await detail.innerText(),/2026-12-03/);
    await detail.getByText("查看依据",{exact:true}).click();
    await has("证据样例正文");
    await main.getByText("‹ 返回期末复习",{exact:true}).click();
    await has("只给甲的范围");
    await main.locator(".review-filters button").nth(1).click();
    await main.locator(".review-start").click();
    await main.getByText(/回到复习/).click();
    assert.equal(await main.locator(".review-filters button").nth(1).getAttribute("aria-pressed"),"true");
    await has("只给甲的范围");
    assert.deepEqual(await page.evaluate(()=>changes36),[]);
    await detail.getByText("标记已复习").click();
    await main.locator(".review-filters button").last().click();
    assert.equal(await main.locator(".review-subject").count(),1);
    await detail.getByText("已复习 · 撤销").click();
    await has("还没有标记已复习的科目");
    assert.deepEqual(await page.evaluate(()=>changes36),[["review:2026-2027-1/a","true",0],["review:2026-2027-1/a","false",1]]);
    await main.getByText("查看全部",{exact:true}).click();
    await pick("b").click();
    await show({...fixture,plan:{...plan,finals:[{...finals[0],examDate:"2026-12-22"}]}});
    await detail.getByText(/2026-12-22/).waitFor();
    await page.evaluate(()=>{
      window.rows36=["a","b"].map(id=>({id:"review:2026-2027-1/"+id,text:"true",rev:3}));
      stationWorkspaceUpdated();
    });
    await home.click();
    await has("已全部复习");
    await main.locator(".review-shortcut").click();
    await show({...fixture,features:{}});
    await has("只读");await lacks("标记已复习");
    await show({...packet,plan:{items:[{title:"期末 · 兼容科目",reason:"旧版说明"}]}});
    await has("旧版说明");await lacks("标记已复习");
    await show(fixture);
    await main.locator(".review-start").click();
    await sync("",false,"revoked");await lacks("数学基础");
    await sync("",false);
    await home.click();
    await show(packet);
    await page.evaluate(()=>{window.testDocs=[];window.onWikiSynced();});
    await has("依据文档尚未保存在手机上");assert.equal(await page.getByRole("button",{name:/查看依据/}).count(),0);
    // Background refresh must not replace a text editor, including during IME composition.
    await home.click();
    await page.getByText("搜索已同步内容",{exact:true}).click();
    const homeSearch=page.getByRole("searchbox",{name:"搜索已同步内容"});
    await homeSearch.fill("电路");
    await page.evaluate(()=>window.onWikiSynced());
    assert.deepEqual(await homeSearch.evaluate(e=>[e.value,e===document.activeElement,e.closest("details").open]),["电路",true,true]);
    await homeSearch.blur();

    const nav=page.getByRole("navigation");
    await page.evaluate(()=>{testDocs=[{path:"wiki/example.md",title:"例题",summary:"中文",updated:"2026-11-30"}];window.onWikiSynced();});
    await page.getByRole("button",{name:"Wiki 搜索",exact:true}).click();
    const wikiBox=page.getByRole("searchbox",{name:"搜索离线笔记"});
    await wikiBox.focus();
    assert.deepEqual(await wikiBox.evaluate(e=>{
      const calls=[];StationWiki.matches=q=>{calls.push(q);return "[]";};
      e.dispatchEvent(new CompositionEvent("compositionstart"));
      e.value="dian";e.dispatchEvent(new InputEvent("input",{isComposing:true}));
      window.onWikiSynced();
      e.value="电路";e.setSelectionRange(1,1);
      e.dispatchEvent(new CompositionEvent("compositionend"));
      e.dispatchEvent(new InputEvent("input"));
      return [calls,e===document.activeElement,e.selectionStart];
    }),[["电路"],true,1]);

    const course={id:"lab-a",date:"2026-12-03",start:"09:00",end:"09:45",kind:"电路实验",title:"合成电路实验",place:"A101"};
    const calendar={...packet,events:[course],periodTimes:[["08:00","08:45"],["09:00","09:45"]]};
    await show(calendar);
    await nav.getByRole("button",{name:"课表",exact:true}).click();
    const filter=page.locator(".lab-toggle");
    const x=await page.locator(".tt-scroll").evaluate(s=>{s.scrollLeft=55;return s.scrollLeft;});
    await filter.focus();await page.keyboard.press("Enter");
    assert.ok(await filter.evaluate(e=>e===document.activeElement));
    assert.equal(await page.locator(".tt-scroll").evaluate(s=>s.scrollLeft),x);
    const courseCard=page.locator(".tt-card").first();
    await courseCard.focus();await page.keyboard.press("Enter");
    const memo=page.getByRole("textbox",{name:"事项备注"});
    await memo.fill("合成备注草稿");
    await show({...calendar,events:[{...course,place:"B205"}]});
    assert.ok((await page.locator("#itemSheet").innerText()).includes("B205"));
    assert.deepEqual(await memo.evaluate(e=>[e.value,e===document.activeElement]),["合成备注草稿",true]);
    await page.keyboard.press("Escape");
    assert.ok(await courseCard.evaluate(e=>e===document.activeElement));
    await nav.getByRole("button",{name:"记录",exact:true}).click();
    await page.evaluate(()=>{
      window.testDiaryOps=[];
      window.StationDiary={
        show:d=>JSON.stringify({cards:[],entries:[{id:"entry-a",rev:1,text:"合成记录"}]}),
        apply:raw=>{testDiaryOps.push(JSON.parse(raw));return JSON.stringify({status:"applied"});}
      };
    });
    const diary=page.getByRole("button",{name:"今日日记",exact:true});
    await diary.click();
    const composer=page.getByLabel("新增补记");
    await composer.fill("临时草稿");
    await page.getByRole("button",{name:"专注计时",exact:true}).click();
    await diary.click();
    assert.equal(await composer.inputValue(),"临时草稿");
    await composer.fill("");
    await page.evaluate(()=>{
      window.StationDiary.show=d=>new Promise(resolve=>{window.testReadDone=resolve;});
      window.confirm=()=>true;
    });
    await page.getByLabel("日记日期").fill("2026-12-01");
    assert.equal(await page.getByRole("button",{name:"删除补记"}).count(),0);
    assert.equal(await composer.count(),0);
    await page.evaluate(()=>testReadDone(JSON.stringify({error:"暂时无法读取"})));
    await page.getByText("暂时无法读取",{exact:true}).waitFor();
    assert.equal(await page.getByRole("button",{name:"保存补记"}).count(),0);
    assert.deepEqual(await page.evaluate(()=>testDiaryOps),[]);
    // Resolve two dates in reverse order, then submit twice while one write is pending.
    const dateField=page.getByLabel("日记日期");
    await page.evaluate(()=>{
      window.reads=new Map();
      StationDiary.show=d=>new Promise(resolve=>reads.set(d,resolve));
    });
    await dateField.fill("2026-11-29");
    await dateField.fill("2026-11-30");
    await page.evaluate(()=>{
      reads.get("2026-11-30")(JSON.stringify({cards:[],entries:[{id:"x",text:"第二天",rev:1}]}));
      reads.get("2026-11-29")(JSON.stringify({cards:[],entries:[{id:"y",text:"第一天",rev:1}]}));
      StationDiary.apply=raw=>{testDiaryOps.push(JSON.parse(raw));return new Promise(resolve=>{window.finishWrite=()=>resolve('{"status":"applied"}');});};
    });
    await page.getByText("第二天",{exact:true}).waitFor();
    assert.equal(await page.getByText("第一天",{exact:true}).count(),0);
    await composer.fill("第二天补记");
    await page.getByRole("button",{name:"保存补记"}).evaluate(b=>{b.click();b.click();});
    assert.deepEqual(await page.evaluate(()=>testDiaryOps.map(o=>[o.date,o.text])),[["2026-11-30","第二天补记"]]);
    await dateField.fill("2026-11-28");
    await page.evaluate(()=>reads.get("2026-11-28")(JSON.stringify({cards:[],entries:[]})));
    await composer.fill("另外一天的草稿");
    await page.evaluate(()=>finishWrite());
    assert.equal(await composer.inputValue(),"另外一天的草稿");
    assert.deepEqual(errors,[]);
    console.log("Android study home passed: review filters, search returns, course references, manual progress, permissions, sync, legacy cache, midnight and catalog removal.");
  } finally {
    await browser.close();
  }
}
check().catch(e=>{console.error(e);process.exitCode=1;});
