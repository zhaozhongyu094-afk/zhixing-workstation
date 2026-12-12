// Run with a signed APK's extracted page. No network, real data, or physical device.
const {chromium}=require("playwright"),assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path");
const {surface,today}=require("./fixtures.cjs");
const html=fs.readFileSync(process.argv[2],"utf8");
const root=path.resolve(process.argv[4]||path.join(__dirname,"../../static"));
const report=[];
async function check(browser,phone,name,run){
  if(process.env.ZX_ONLY && !new RegExp(process.env.ZX_ONLY).test(name))return;
  const verdict={client:phone?"Android":"Windows",name};
  let env;
  try{
    env=await surface(browser,phone,html,root);
    const {p}=env;
    const tap=selector=>p.locator(selector).first()[phone?"tap":"click"]();
    const button=title=>p.getByRole("button",{name:title,exact:true}).first()[phone?"tap":"click"]();
    const tab=i=>tap("nav button:nth-of-type("+i+")");
    const mode=i=>tap(".modes button:nth-of-type("+i+")");
    const back=()=>p.evaluate(()=>stationChrome.closeMenu()||closeStationSheet(false)||stationWikiBack());
    const search=async term=>{await tap("#lookup");await p.locator("#itemSheet input[type=search]").fill(term);};
    const witness=await run({...env,tab,mode,button,tap,back,search});
    assert.deepEqual(env.errors,[]);
    verdict.ok=true;
    if(witness!==undefined)verdict.detail=witness;
  }catch(err){
    verdict.ok=false;verdict.issue=err.message.slice(0,240);
    if(env?.errors?.length)verdict.pageErrors=env.errors;
  }finally{await env?.p.close();}
  report.push(verdict);
  console.log(verdict.ok?"PASS":"FAIL",name,JSON.stringify(verdict.detail??verdict.issue??""),verdict.pageErrors||"");
}
async function mobile(browser){
  const test=(name,fn)=>check(browser,true,name,fn);
  await test("保存后直接完成并撤销",async({p,tab,tap,button})=>{
    await tab(5);
    const text=p.locator("#notebook textarea");
    await text.fill("核对测量结果");await tap("#notebook button[type=submit]");
    const check=p.locator(".note-list input[type=checkbox]").first();
    assert.ok(await check.isEnabled(),"queued note is disabled");
    assert.match(await p.locator(".local-item").first().innerText(),/待|回执/);
    await check.check();await button("撤销");
    assert.equal(await check.isChecked(),false);
    assert.equal(await p.locator(".local-item").count(),1);
    const rows=await p.evaluate(()=>testBook.ops.map(o=>[o.id,o.rev]));
    assert.deepEqual(rows.map(r=>r[1]),[0,1,2]);assert.equal(new Set(rows.map(r=>r[0])).size,1);
  });
  await test("历史变化逐层返回",async({p,button,tab,tap,back})=>{
    await tab(4);await button("全部变化");await tap("#itemSheet .change-button");
    await button("查看当前事项");await p.locator("#itemSheet textarea").fill("还没写完");
    const state=()=>p.evaluate(()=>detailState?.type);
    await back();assert.equal(await state(),"change");
    await back();assert.equal(await state(),"changes");
    assert.ok(await p.locator("#itemSheet .change-button").first().evaluate(b=>b===document.activeElement));
    await tap("#itemSheet .change-button");await button("查看当前事项");
    assert.equal(await p.locator("#itemSheet textarea").inputValue(),"还没写完");
    await p.evaluate(()=>showSyncInfo(0,"offline",false,"revoked"));
    assert.equal(await p.locator("dialog[open]").count(),0);
    assert.equal(await p.locator("#itemSheet").textContent(),"");
  });
  await test("复习依据重按当前标签",async({p,tab,mode,tap,back})=>{
    await tab(3);await mode(2);await tap(".review-link");await mode(3);
    await back();
    assert.ok(await p.locator(".review-detail").isVisible(),"lost the review origin");
  });
  await test("搜索进入正文的返回标签",async({p,search,tap,back})=>{
    await search("电路笔记");await tap('[data-hit="wiki/wiki/0.md"]');
    const label=await p.locator(".utility-actions button").first().innerText();
    assert.match(label,/搜索/);
    await tap(".noteReader [data-path]");await back();
    assert.ok(await p.locator('[data-source-path="wiki/0.md"]').isVisible());
    await back();assert.equal(await p.locator("#itemSheet input[type=search]").inputValue(),"电路笔记");
    assert.ok(await p.locator('[data-hit="wiki/wiki/0.md"]').evaluate(b=>b===document.activeElement));
  });
  await test("课程定位后回原周与搜索",async({p,tab,search,tap,button,back})=>{
    await tab(2);await tap('[data-week="prev"]');await tap('[data-week="labs"]');
    const before=await p.evaluate(()=>[week,labsOnly]);
    await search("电路实验");await tap('[data-hit="events/e0"]');await button("定位课表");
    assert.equal(await p.locator("dialog[open]").count(),0);
    assert.ok(await p.locator('[data-record-id="events/e0"].located').isVisible());
    await back();
    assert.equal(await p.locator("#itemSheet input[type=search]").inputValue(),"电路实验");
    await back();assert.deepEqual(await p.evaluate(()=>[week,labsOnly]),before);
  });
  await test("搜索中文组词与正文查询次数",async({p,search,tap})=>{
    await search("");
    const f=p.locator("#itemSheet input[type=search]");
    await f.evaluate(e=>{
      e.dispatchEvent(new CompositionEvent("compositionstart"));
      for(const text of ["d","dian","电路"]){e.value=text;e.dispatchEvent(new InputEvent("input",{bubbles:true,isComposing:true}));}
      e.dispatchEvent(new CompositionEvent("compositionend"));
      e.dispatchEvent(new InputEvent("input",{bubbles:true}));
    });
    await p.waitForFunction(()=>testBook.queries.length>0);
    await tap('[data-hit="events/e0"]');
    const queries=await p.evaluate(()=>testBook.queries);
    assert.deepEqual(queries,["电路"]);return queries.length;
  });
  await test("复习写入失败可重试",async({p,tab,mode,tap})=>{
    await tab(3);await mode(2);
    const select=".review-actions button[aria-pressed]";
    await p.evaluate(()=>{const old=StationWorkspace.save;StationWorkspace.save=(...a)=>{StationWorkspace.save=old;return false;};});
    await tap(select);
    assert.ok(await p.locator(select).isEnabled(),"failed bridge locked review control");
    assert.match(await p.locator(".review-detail").innerText(),/未保存|重试|重新/);
    await tap(select);assert.equal(await p.locator(select).getAttribute("aria-pressed"),"true");
  });
  await test("日记从历史回到今天",async({p,tab,mode,button})=>{
    await tab(5);await mode(2);
    await p.locator(".diary-page input[type=date]").fill("2026-12-10");
    await button("回到今天");await p.locator(".diary-compose").first().waitFor();
    assert.doesNotMatch(await p.locator(".diary-status").innerText(),/正在读取/);
  });
  await test("补记删除有可取消的确认",async({p,tab,mode,button})=>{
    await p.evaluate(()=>testBook.days[testBook.snapshot.today]={cards:[],entries:[{id:"old",text:"保留样例",rev:2}]});
    await tab(5);await mode(2);await button("删除补记");
    assert.equal(await p.evaluate(()=>testBook.ops.length),0);
    assert.ok(await p.getByRole("button",{name:"确认删除"}).isVisible());
    await button("取消");assert.equal(await p.evaluate(()=>testBook.ops.length),0);
    await button("删除补记");await button("确认删除");
    assert.deepEqual(await p.evaluate(()=>testBook.ops.map(o=>[o.itemId,o.baseRev,o.text])),[["old",2,null]]);
  });
  await test("远端移除补记后仍可取回草稿",async({p,tab,mode,button})=>{
    await p.evaluate(()=>testBook.days[testBook.snapshot.today]={cards:[],entries:[{id:"old",text:"原文",rev:1}]});
    await tab(5);await mode(2);await button("编辑补记");
    await p.getByRole("textbox",{name:"编辑补记"}).fill("独立草稿");
    await tab(1);await p.evaluate(()=>testBook.days[testBook.snapshot.today].entries=[]);await tab(5);
    await p.locator(".diary-compose").first().waitFor();
    assert.ok((await p.locator(".diary-page textarea").evaluateAll(els=>els.map(e=>e.value))).includes("独立草稿"),"draft unreachable");
    assert.equal(await p.evaluate(()=>testBook.ops.length),0);
  });
  await test("往返原文保留阅读位置",async({p,search,tap})=>{
    await search("电路笔记");await tap('[data-hit="wiki/wiki/0.md"]');
    await p.locator(".noteReader p").nth(30).evaluate(e=>e.scrollIntoView());
    // Reveal the top controls with a short reverse scroll. The inline
    // toolbar at the top would require abandoning the paragraph first.
    await p.waitForTimeout(90);await p.evaluate(()=>scrollBy(0,-38));
    const from=await p.evaluate(()=>scrollY);assert.ok(from>500);
    for(let i=0;i<2;i++){
      await tap("#chrome-more summary");await tap("#reader-mode");
      await p.waitForSelector(i?".noteReader":".wiki-raw");
    }
    const offset=await p.evaluate(()=>scrollY);
    assert.ok(Math.abs(offset-from)<4,"reading offset moved: "+from+" to "+offset);
  });
}

function defer(){
  let resolve;
  const pending=new Promise(done=>{resolve=done;});
  return {pending,resolve};
}

async function desktop(browser){
  const test=(name,fn)=>check(browser,false,name,fn);
  await test("正文返回时仍在组词",async({p,hooks,tap})=>{
    const start=defer(),finish=defer();
    hooks.document=async()=>{start.resolve();await finish.pending;return {path:"wiki/0.md",title:"电路笔记",body:"## 标题\n\n正文"};};
    await tap("#globalSearch");
    const input=p.locator("#commandField");
    await input.fill("电路");await tap('[data-result-key="docs:wiki/0.md"]');await start.pending;
    await input.evaluate(e=>{e.dispatchEvent(new CompositionEvent("compositionstart",{bubbles:true}));e.value="xinhao";});
    const reply=p.waitForResponse(r=>r.url().includes("/api/document"));finish.resolve();await (await reply).finished();
    await p.waitForTimeout(110);
    assert.ok(await input.isVisible(),"late document took over active composition");
    assert.equal(await input.inputValue(),"xinhao");
    await input.evaluate(e=>{e.value="信号";e.dispatchEvent(new CompositionEvent("compositionend",{bubbles:true}));});
    await tap('[data-result-key="events:e1"]');
    assert.ok(await p.locator(".course-detail").isVisible());
  });
  await test("课程备注回执经过搜索",async({p,hooks,entries,tap})=>{
    const start=defer(),finish=defer();
    hooks["workspace/apply"]=async req=>{
      const op=req.postDataJSON();start.resolve();await finish.pending;
      const current={id:op.itemId,rev:1,text:op.text};entries.push(current);
      return {status:"applied",current};
    };
    await tap(".today-hero");await p.locator("#courseMemo").fill("确认时间常数");
    await p.locator(".course-note").evaluate(f=>f.requestSubmit());await start.pending;
    await p.keyboard.press("Control+k");await p.waitForSelector("#commandField");
    const response=p.waitForResponse(r=>r.url().includes("/api/workspace/apply"));
    finish.resolve();await (await response).finished();await p.waitForTimeout(55);
    assert.ok(await p.locator("#commandField").isVisible());
    await p.keyboard.press("Escape");await p.waitForSelector("#courseMemo");
    const status=await p.locator(".course-note [role=status]").innerText();
    assert.doesNotMatch(status,/正在保存/);
    assert.equal(await p.locator("#courseMemo").inputValue(),"");
    await p.waitForSelector(".course-notes p");
    assert.equal(await p.locator(".course-notes p").count(),1);
    assert.equal(entries.length,1);
  });
  await test("后台刷新保留专注来源",async({p,entries,tap})=>{
    await tap('#nav a[href="#study"]');
    await p.waitForSelector(".review-start");
    await p.evaluate(()=>{
      const original=window.setInterval;
      window.setInterval=(fn,ms,...args)=>{
        if(ms===1000)window.pollNotebook=fn;
        return original(fn,ms,...args);
      };
    });
    await tap(".review-start");await p.waitForSelector(".review-session");
    const subject=await p.locator(".review-session h3").last().innerText();
    await p.evaluate(()=>{document.activeElement.blur();window.notebookForm=document.querySelector("#shared-note");});
    entries.push({id:"note:external",text:JSON.stringify({title:"其他端随手记",done:false}),rev:1});
    await p.evaluate(async()=>{for(let i=0;i<15;i++)await pollNotebook();});
    assert.ok(await p.locator(".review-session").isVisible(),"poll removed the selected subject");
    assert.equal(await p.locator(".review-session h3").last().innerText(),subject);
    assert.ok(await p.evaluate(()=>notebookForm.isConnected));
    assert.ok(await p.locator('[data-entry-id="note:external"]').isVisible());
    await p.keyboard.press("Escape");
    assert.equal(await p.locator("dialog[open]").count(),0,"poll added an extra layer");
  });
  await test("搜索打开复习后可返回原结果",async({p,tap})=>{
    await tap("#globalSearch");await p.locator("#commandField").fill("模拟电子");
    const hit='[data-result-key="review:2026-2027-1/s0"]';
    await tap(hit);await p.waitForSelector(".review-detail");
    assert.match(await p.locator(".review-detail h3").innerText(),/模拟电子/);
    await p.keyboard.press("Escape");
    // Hash navigation schedules rendering in the next browser task.
    await p.waitForSelector('#main[data-page="home"]');
    await p.waitForSelector("#commandField");
    assert.ok(await p.locator("#commandField").isVisible(),"review discarded previous query");
    assert.equal(await p.locator("#commandField").inputValue(),"模拟电子");
    assert.equal(await p.locator(hit).getAttribute("aria-selected"),"true");
  });
  await test("笔记冲突确认只作用于核对过的草稿",async({p,tap,button,hooks,entries})=>{
    const row={id:"note:example",rev:1,text:JSON.stringify({title:"原文",done:false})};
    entries.push(row);let writes=0;
    hooks["workspace/apply"]=req=>{
      const op=req.postDataJSON();writes++;
      if(writes===1){row.rev++;row.text=JSON.stringify({title:"来自另一端",done:false});return {status:"conflict",current:row};}
      row.text=op.text;row.rev++;return {status:"applied",current:row};
    };
    await tap("#quick");const field=p.getByRole("textbox",{name:"记录内容"});
    await field.fill("第一次修改");await button("保存修改");
    await p.getByRole("button",{name:"放弃草稿，保留当前版本"}).waitFor();
    await field.fill("第二次修改");const stale=p.getByRole("button",{name:"放弃草稿，保留当前版本"});
    if(await stale.isEnabled({timeout:300}).catch(()=>false))await stale.click();
    await p.waitForTimeout(80);
    assert.equal(await field.inputValue(),"第二次修改");
    assert.equal(writes,1);
  });
}

async function interruptions(browser){
  for(const phone of [true,false])await check(browser,phone,"快速改选与反向",async({p,media})=>{
    const values=await p.evaluate(async phone=>{
      const frames=()=>new Promise(requestAnimationFrame);
      async function go(key){
        if(phone)document.querySelectorAll("nav button")[key].click();
        else{
          const name=["home","calendar","study"][key];
          document.querySelector('#nav a[href="#'+name+'"]').click();
          for(let i=0;i<6&&document.querySelector("#main").dataset.page!==name;i++)await frames();
        }
      }
      const records=[];
      for(const fraction of [.3,.7]){
        await go(1);
        const freeze=()=>document.getAnimations().filter(a=>a.id==="zx-page"||a.id==="zx-title");
        const before={};
        for(const animation of freeze()){
          animation.pause();animation.currentTime=animation.effect.getTiming().duration*fraction;
          const css=getComputedStyle(animation.effect.target);
          before[animation.id]=[css.opacity,css.translate];
        }
        await go(fraction===.3?0:2);
        const after={};
        for(const animation of freeze()){
          const first=animation.effect.getKeyframes()[0];
          after[animation.id]=[first.opacity,first.translate];
        }
        records.push({fraction,before,after});
        await Promise.allSettled(document.getAnimations().filter(a=>a.id.startsWith("zx-")).map(a=>a.finished));
      }
      return records;
    },phone);
    for(const {before,after} of values)for(const k of ["zx-page","zx-title"]){
      assert.ok(before[k]&&after[k],"missing "+k);
      const vec=s=>s.split(" ").map(parseFloat);
      const [x,y=0]=vec(before[k][1]),[u,v=0]=vec(after[k][1]);
      assert.ok(Math.abs(before[k][0]-after[k][0])<.03&&Math.hypot(x-u,y-v)<1,JSON.stringify({k,before:before[k],after:after[k]}));
    }
    await media(true);
    await p.waitForFunction(()=>!stationGlass.motion());
    await p.locator(phone?"nav button:first-of-type":'#nav a[href="#home"]').click();
    await p.waitForTimeout(55);
    assert.equal(await p.evaluate(()=>document.getAnimations().filter(a=>a.id.startsWith("zx-")).length),0);
    return values;
  });
}


async function morePaths(browser){
  const phone=(name,fn)=>check(browser,true,name,fn);
  await phone("通知切入不继承旧抽屉",async({p,tab,button,tap,back})=>{
    await tab(4);await button("全部变化");await tap("#itemSheet .change-button");await button("查看当前事项");
    await p.locator("#itemSheet textarea").fill("旧课程的草稿");
    await p.evaluate(()=>stationOpenTarget("calendar","e1"));
    assert.equal(await p.locator("#sheetTitle").innerText(),"信号与系统");
    assert.equal(await p.locator("#itemSheet textarea").inputValue(),"");
    await back();assert.equal(await p.locator("dialog[open]").count(),0);
    assert.equal(await p.locator("nav button[aria-pressed=true]").innerText(),"课表");
    await p.evaluate(()=>stationOpenTarget("calendar","e0"));
    assert.equal(await p.locator("#itemSheet textarea").inputValue(),"旧课程的草稿");
  });
  await phone("从搜索回到原科目与筛选",async({p,tap,back,tab,mode,search})=>{
    await tab(3);await mode(2);
    await tap(".review-filters button:nth-child(2)");
    await p.locator(".review-subject").filter({hasText:"数字电路"}).tap();
    await search("模拟电子");await tap('[data-hit^="review/"]');
    assert.equal(await p.locator(".review-detail h3").innerText(),"模拟电子");
    await back();await back();
    assert.equal(await p.locator(".review-detail h3").innerText(),"数字电路");
    assert.match(await p.locator(".review-filters [aria-pressed=true]").innerText(),/待复习/);
  });
  await phone("输入过程中只检索最终正文",async({p,search})=>{
    await search("");
    await p.locator("#itemSheet input[type=search]").evaluate(e=>{
      for(const text of ["R","RC","RC1","RC10"]){
        e.value=text;e.dispatchEvent(new InputEvent("input",{bubbles:true}));
      }
    });
    await p.waitForTimeout(260);
    assert.deepEqual(await p.evaluate(()=>testBook.queries),["rc10"]);
  });
  await phone("清空搜索后旧结果不回流",async({p,search})=>{
    await search("信号");
    await p.locator("#itemSheet input[type=search]").fill("");
    await p.waitForTimeout(260);
    assert.equal(await p.locator('#itemSheet [data-hit^="events/"]').count(),0);
    assert.ok(await p.locator('#itemSheet [data-hit="new-note"]').isVisible());
  });
  await phone("日记找回另存不覆盖",async({p,tab,mode,button})=>{
    await p.evaluate(()=>testBook.days[testBook.snapshot.today]={cards:[],entries:[{id:"old",text:"原文",rev:1}]});
    await tab(5);await mode(2);await button("编辑补记");await p.getByLabel("编辑补记").fill("找回这份");
    await tab(1);await p.evaluate(()=>testBook.days[testBook.snapshot.today].entries=[{id:"old",text:null,rev:2}]);
    await tab(5);await button("另存为新补记");
    assert.deepEqual(await p.evaluate(()=>testBook.ops.map(o=>[o.itemId==="old",o.baseRev,o.text])),[[false,0,"找回这份"]]);
    assert.equal(await p.evaluate(()=>stationDiary.hasDrafts()),false);
  });
  await check(browser,false,"搜索改选原文以最后一次为准",async({p,tap,hooks})=>{
    const start=defer(),finish=defer();
    hooks.document=async(r,u)=>{
      const path=u.searchParams.get("path");if(path==="wiki/0.md"){start.resolve();await finish.pending;}
      return {path,title:path,body:"## "+path};
    };
    hooks["wiki-search"]=()=>["wiki/0.md","wiki/1.md"];
    await tap("#globalSearch");await p.locator("#commandField").fill("正文");
    await tap('[data-result-key="docs:wiki/0.md"]');await start.pending;
    await tap('[data-result-key="docs:wiki/1.md"]');finish.resolve();
    await p.locator(".noteReader").waitFor();await p.waitForTimeout(60);
    assert.equal(await p.locator(".noteReader").getAttribute("data-note-path"),"wiki/1.md");
  });
  await check(browser,false,"专注刷新不打断其他草稿",async({p,entries,tap})=>{
    await p.evaluate(()=>{
      const original=window.setInterval;
      window.setInterval=(fn,ms,...args)=>{if(ms===1000)window.pollNotebook=fn;return original(fn,ms,...args);};
    });
    entries.push({id:"note:first",text:JSON.stringify({title:"初始标题",done:false}),rev:1});
    await tap("#quick");
    const field=p.locator('[data-entry-id="note:first"] input[aria-label="记录内容"]');
    await field.fill("我还在输入");await field.evaluate(e=>e.setSelectionRange(1,4,"backward"));
    entries.push({id:"note:second",text:JSON.stringify({title:"另一条",done:false}),rev:1});
    await p.evaluate(async()=>{for(let i=0;i<15;i++)await pollNotebook();});
    assert.ok(await p.locator('[data-entry-id="note:second"]').isVisible());
    assert.deepEqual(await field.evaluate(e=>[e===document.activeElement,e.value,e.selectionStart,e.selectionEnd,e.selectionDirection]),[true,"我还在输入",1,4,"backward"]);
  });
}
async function feedback(browser){
  const test=(name,fn)=>check(browser,true,name,fn);
  await test("只在确认写入后反馈一次",async({p,tab,tap,media})=>{
    await p.evaluate(()=>{
      window.pulses=0;window.StationTheme={confirmAction:()=>pulses++};
      const original=StationWorkspace.saveOnce;
      StationWorkspace.saveOnce=(...args)=>{StationWorkspace.saveOnce=original;return false};
    });
    await tab(5);await p.locator("#notebook textarea").fill("写入一次");
    await tap("#notebook button[type=submit]");
    assert.equal(await p.evaluate(()=>pulses),0);
    assert.equal(await p.locator("#notebook textarea").inputValue(),"写入一次");
    await tap("#notebook button[type=submit]");
    assert.equal(await p.evaluate(()=>pulses),1);
    assert.ok(await p.locator("#notebook .saved-check").isVisible());
    await p.evaluate(()=>stationWorkspaceUpdated());
    assert.equal(await p.evaluate(()=>pulses),1);
    await media(true);await p.waitForFunction(()=>!stationGlass.motion());
    await p.locator("#notebook textarea").fill("无动态模式");
    await tap("#notebook button[type=submit]");
    assert.equal(await p.evaluate(()=>pulses),1);
    assert.match(await p.locator(".note-feedback").innerText(),/已存本机/);
    assert.equal(await p.evaluate(()=>testBook.rows.length),2);
  });
  await test("长列表和事项的就地撤销",async({p,tab,tap,button})=>{
    await p.evaluate(()=>{
      testBook.rows=Array.from({length:70},(_,i)=>({id:"note:n"+i,rev:1,
        text:JSON.stringify({title:"练习记录 "+i,done:false,due:"",focusDay:testBook.snapshot.today})}));
      stationWorkspaceUpdated();
    });
    for(const i of [5,4]){
      await tab(i);
      const sel='[data-note="n52"] '+(i===5?'input[type=checkbox]':'button[aria-pressed]');
      const field=p.locator(sel);await field.evaluate(e=>e.scrollIntoView({block:"center"}));
      await field.tap();
      const undo=p.getByRole("button",{name:"撤销",exact:true});
      await undo.waitFor({state:"visible"});
      const box=await undo.boundingBox();
      assert.ok(box.y>0 && box.y+box.height < p.viewportSize().height-80,JSON.stringify(box));
      assert.ok(await undo.evaluate(e=>{
        const r=e.getBoundingClientRect();return e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
      }));
      await button("撤销");
      assert.ok(await field.isVisible());
      assert.equal(await p.evaluate(()=>JSON.parse(testBook.rows.find(r=>r.id==="note:n52").text).done),false);
      await p.evaluate(()=>{scrollTo(0,0);stationChrome.resetTravel();});
      await p.waitForTimeout(160);
    }
  });
  await test("未提交文字和权限变化隔离",async({p,tab,search,tap})=>{
    await tab(5);await p.locator("#notebook textarea").fill("本机未提交草稿");
    await search("电路笔记");await tap('[data-hit="wiki/wiki/0.md"]');
    await p.evaluate(()=>showSyncInfo(0,"offline",false,"revoked"));
    assert.equal(await p.locator(".noteReader,.wiki-raw,[data-return-search],#reader-mode:visible").count(),0);
    assert.equal(await p.evaluate(()=>stationWikiBack()),false);
    await tab(5);assert.equal(await p.locator("#notebook textarea").inputValue(),"本机未提交草稿");
    assert.equal(await p.evaluate(()=>testBook.ops.length),0);
  });
  await test("取消日记删除后不写入",async({p,tab,mode,button,back})=>{
    await p.evaluate(()=>testBook.days[testBook.snapshot.today]={cards:[],entries:[{id:"old",text:"未删除",rev:3}]});
    await tab(5);await mode(2);await button("删除补记");
    assert.ok(await back());
    assert.equal(await p.getByRole("button",{name:"确认删除"}).count(),0);
    assert.equal(await p.evaluate(()=>testBook.ops.length),0);
    await button("删除补记");await p.keyboard.press("Escape");
    assert.equal(await p.getByRole("button",{name:"确认删除"}).count(),0);
    assert.equal(await p.evaluate(()=>testBook.ops.length),0);
  });
}

async function draftCases(browser){
  const test=(name,fn)=>check(browser,false,name,fn);
  await test("换页后退出检查保留草稿且无正文外传",async({p,tap})=>{
    const guard=()=>p.evaluate(()=>{
      const event=new Event("beforeunload",{cancelable:true});
      window.dispatchEvent(event);
      return [Work.hasDrafts(),event.defaultPrevented];
    });
    assert.deepEqual(await guard(),[false,false]);
    await tap(".today-hero");await p.locator("#courseMemo").fill("临时课堂笔记");
    await p.keyboard.press("Escape");await tap('#nav a[href="#calendar"]');
    assert.deepEqual(await guard(),[true,true]);
    await tap('#nav a[href="#home"]');await tap(".today-hero");assert.equal(await p.locator("#courseMemo").inputValue(),"临时课堂笔记");
    await p.locator("#courseMemo").fill("");await p.keyboard.press("Escape");
    assert.deepEqual(await guard(),[false,false]);
    await tap("#quick");await p.locator("#shared-note input").fill("快记内容");
    await p.keyboard.press("Escape");assert.deepEqual(await guard(),[true,true]);
    await tap("#quick");await p.locator("#shared-note input").fill("");await p.keyboard.press("Escape");
    assert.deepEqual(await guard(),[false,false]);
    await tap('#nav a[href="#diary"]');await p.getByLabel("新增补记").fill("合成日记");
    await tap('#nav a[href="#home"]');assert.deepEqual(await guard(),[true,true]);
    assert.ok(await p.evaluate(()=>![JSON.stringify(localStorage),JSON.stringify(sessionStorage),location.href].some(text=>/笔记|合成日记|快记内容/.test(text))));
  });
  await test("其他端删除快记后仍可取回编辑",async({p,tap,entries,hooks,button})=>{
    const original="note:lost";
    entries.push({id:original,rev:3,text:JSON.stringify({title:"原文",done:false})});
    await tap("#quick");await p.getByLabel("记录内容").fill("草稿仍然在");
    await p.keyboard.press("Escape");entries[0]={id:original,rev:4,text:null};
    await tap("#quick");await p.waitForSelector("#shared-note");
    assert.ok(await p.evaluate(()=>Work.hasDrafts()));
    const recovered=await p.locator("#shared-list input").evaluateAll(items=>items.map(e=>e.value));
    assert.ok(recovered.includes("草稿仍然在"),"deleted synced note hid local edit");
    let operation;
    hooks["workspace/apply"]=req=>{
      operation=req.postDataJSON();
      const current={id:operation.itemId,text:operation.text,rev:1};entries.push(current);
      return {status:"applied",current};
    };
    await button("另存为新随手记");await p.waitForFunction(()=>!Work.hasDrafts());
    assert.notEqual(operation.itemId,original);
    assert.equal(operation.baseRev,0);assert.equal(JSON.parse(operation.text).title,"草稿仍然在");
    assert.equal(entries[0].text,null);
  });
  await test("从课程跨页搜索后回到同一编辑位置",async({p,tap})=>{
    await tap(".today-hero");
    const field=p.locator("#courseMemo");
    await field.fill("暂存讲义与实验备注");
    await field.evaluate(e=>e.setSelectionRange(1,5,"backward"));
    await p.keyboard.press("Control+k");
    await p.locator("#commandField").fill("模拟电子");
    await tap('[data-result-key="review:2026-2027-1/s0"]');
    await p.waitForSelector(".review-detail");
    await p.keyboard.press("Escape");
    await p.waitForSelector("#commandField");
    await p.keyboard.press("Escape");
    assert.ok(await field.isVisible(),"parent course was discarded");
    assert.deepEqual(await field.evaluate(e=>[e.value,e.selectionStart,e.selectionEnd,e.selectionDirection,e===document.activeElement]),
      ["暂存讲义与实验备注",1,5,"backward",true]);
  });
  await test("桌面变更列表与当前事项逐层返回",async({p,tap,button})=>{
    await p.evaluate(()=>{
      const s=Work.state();
      s.changes=Array.from({length:10},(_,i)=>({...s.changes[i%2],seq:10-i,at:s.checked}));
      s.journalHead=s.journalReceived=10;Work.render();
    });
    await tap('[data-view-action="allChanges"]');
    const row='#dialog .desk-change[data-view-id="3"]';
    await tap(row);await button("查看当前事项");await p.waitForSelector("#courseMemo");
    await p.keyboard.press("Escape");
    assert.ok(await p.getByRole("button",{name:"查看当前事项"}).isVisible(),"history detail was skipped");
    await p.keyboard.press("Escape");await p.waitForSelector(row);
    assert.ok(await p.locator(row).evaluate(el=>el===document.activeElement));
    await p.keyboard.press("Escape");assert.equal(await p.locator("dialog[open]").count(),0);
  });
  await test("修改安排草稿保留原版本",async({p,tap,data,hooks,button})=>{
    const open=async()=>{
      await tap(".today-hero");await tap("#dialog .course-detail summary");
      await tap('[data-view-action="editRecord"]');
    };
    await open();const place=p.locator('.record-edit input[name="place"]');
    await place.fill("A301");await p.keyboard.press("Escape");
    assert.ok(await p.evaluate(()=>Work.hasDrafts()));
    data.events[0].revision=2;data.events[0].place="新地点";await p.evaluate(()=>Work.reload());
    await open();assert.equal(await place.inputValue(),"A301");
    let sent;
    hooks.records=r=>{sent=r.postDataJSON();return {ok:true};};
    await button("保存修订");await p.waitForFunction(()=>!document.querySelector(".record-edit"));
    assert.equal(sent.expectedRevision,1);assert.equal(sent.changes.place,"A301");
    assert.equal(await p.evaluate(()=>Work.hasDrafts()),false);
  });
}

(async()=>{
  const browser=await chromium.launch({channel:"msedge",headless:true});
  try{
    await mobile(browser);
    await desktop(browser);
    await interruptions(browser);
    await morePaths(browser);
    await feedback(browser);
    await draftCases(browser);
  }finally{
    await browser.close();
    fs.writeFileSync(process.argv[3],JSON.stringify(report,null,2));
    console.log("Passed "+report.filter(r=>r.ok).length+" / "+report.length);
  }
  if(!report.length||report.some(r=>!r.ok))process.exitCode=1;
})().catch(e=>{console.error(e);process.exitCode=1;});
