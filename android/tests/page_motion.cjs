// Evidence comes from actual compositor animations on the live content, not the pressed button.
const assert=require("node:assert/strict");

module.exports=async function pages(p,phone,media,report){
  const client=phone?"Android":"Windows";
  // Wait for the initial layout, fonts and composited surfaces before the first pointer event.
  await p.evaluate(async()=>{await document.fonts.ready;
    for(let i=0;i<6;i++)await new Promise(requestAnimationFrame);
  });
  const tap=selector=>phone?p.locator(selector).first().tap():p.locator(selector).first().click();
  const settled=()=>p.waitForFunction(()=>!document.getAnimations().some(a=>a.id.startsWith("zx-")));
  async function sample(name,type,action){
    await settled();
    await p.evaluate(kind=>{
      const trace=window.motionTrace={frames:[],title:[]};
      let start;
      function read(){
        const animations=document.getAnimations();
        const title=animations.find(a=>a.id==="zx-title");
        if(title)trace.title.push(getComputedStyle(title.effect.target).translate);
        const active=animations.find(a=>a.id==="zx-"+kind && a.effect.target.isConnected);
        if(active){
          const el=active.effect.target,style=getComputedStyle(el),bounds=el.getBoundingClientRect();
          if(bounds.height>0 && bounds.width>0 && bounds.top<innerHeight && bounds.bottom>0){
            const frames=active.effect.getKeyframes();
            trace.element=el.id||el.className||el.tagName;
            trace.start=frames[0].translate||frames[0].transform;
            trace.duration=active.effect.getTiming().duration;
            trace.frames.push([Math.round(active.currentTime),style.translate,style.opacity,style.transform]);
          }
        }else if(trace.frames.length){trace.finished=true;return;}
        if(!start && (active||trace.acted))start=performance.now();
        if(!start || performance.now()-start<1800)requestAnimationFrame(read);
        else trace.finished=true;
      }
      requestAnimationFrame(read);
    },type);
    await action();
    await p.evaluate(()=>{window.motionTrace.acted=true;});
    await p.waitForFunction(()=>window.motionTrace.finished);
    const result=await p.evaluate(()=>window.motionTrace);
    const movement=new Set(result.frames.map(f=>JSON.stringify(f.slice(1)))).size;
    assert.ok(movement>=2,client+" "+name+" needs distinct in-view frames: "+JSON.stringify(result).slice(0,200));
    assert.ok(result.duration>0&&result.duration<=280);
    if(type==="page"){
      assert.ok(new Set(result.title).size>=2,client+" title did not move with "+name);
      if(phone)assert.ok(Math.abs(parseFloat(result.start))<=8,"touch targets must not drift away");
    }
    report.push({client,name,...result});
    return result.start;
  }
  const go=(name,n)=>sample(name,"page",()=>tap(phone?"nav button:nth-of-type("+n+")":'#nav a[href="#'+n+'"]'));
  const select=(name,n)=>sample(name,"reader",()=>tap('.modes button:nth-of-type('+n+')'));
  if(phone){
    await p.evaluate(()=>{
      window.StationWiki={catalog:()=>JSON.stringify([{title:"资料",path:"wiki/test.md",summary:"测试"}]),body:()=>"# 标题\n测试正文",matches:()=>"[]"};
      window.onWikiSynced();
      const rows=new Map();
      StationWorkspace.read=()=>JSON.stringify({entries:[...rows.values()]});
      StationWorkspace.save=(id,text,rev)=>{rows.set(id,{id,text,rev:rev+1});return true;};
    });
    await sample("点击日期","date",()=>tap(".strip button:nth-of-type(4)"));
    await go("底栏进入课表",2);
    await sample("上一周","week",()=>tap('[data-week="prev"]'));
    await sample("返回本周","week",()=>tap('[data-week="current"]'));
    await sample("实验筛选","week",()=>tap('[data-week="labs"]'));
    await go("底栏进入学习",3);
    await select("学习切到复习",2);
    await sample("切换科目","subject",()=>tap('.review-subject[aria-pressed="false"]'));
    await sample("更新进度","progress",()=>tap(".review-actions button[aria-pressed]"));
    await sample("筛选已复习","filter",()=>tap(".review-filters button:last-child"));
    await select("项目列表",4);
    const sizes=await p.evaluate(async()=>{
      const item=document.querySelector("details[data-project]"),summary=item.querySelector("summary");
      const poll=async()=>{
        const samples=[];
        for(let i=0;i<28;i++){
          await new Promise(requestAnimationFrame);
          samples.push(item.getBoundingClientRect().height);
          if(i>3 && !item.getAnimations({subtree:true}).length)break;
        }
        return samples;
      };
      summary.click();const opening=await poll();
      summary.click();return {opening,closing:await poll()};
    });
    assert.ok(new Set(sizes.opening).size>=2&&new Set(sizes.closing).size>=2,JSON.stringify(sizes));
    report.push({client,name:"展开与收起项目",...sizes});
    await select("切到 Wiki",3);
    await sample("进入资料目录","reader",()=>tap('.wiki-list [data-folder="wiki"]'));
    await sample("打开资料","reader",()=>tap(".wiki-list [data-path]"));
    await sample("阅读转原文","reader",()=>tap(".utility-actions button:last-child"));
    assert.match(await sample("返回资料列表","reader",()=>tap("#chrome-back")),/^-/);
    await go("底栏进入事项",4);
    await go("底栏进入记录",5);
    await select("切到日记",2);
    await sample("切换日记日期","date",()=>p.locator(".diary-page input[type=date]").fill("2026-12-10"));
    await select("切到专注",3);
    await sample("开始专注","dial",()=>tap("#focus .utility-actions button"));
    await sample("结束专注","dial",()=>tap("#focus-reset"));
    assert.match(await go("回到首页",1),/^-/);
    await p.evaluate(()=>showData(JSON.stringify(data)));
    assert.equal(await p.evaluate(()=>document.getAnimations().filter(a=>a.id.startsWith("zx-")).length),0);
  }else{
    await sample("今日换日","date",()=>tap('.today-week button:nth-of-type(4)'));
    await go("侧栏进入课表","calendar");
    await sample("上周课表","week",()=>tap('[aria-label="上一周"]'));
    await sample("实验列表","filter",()=>tap('[data-view-id="labs"]'));
    await go("侧栏进入学习","study");
    await sample("切换分组","filter",()=>tap('[data-filter="exam"]'));
    await sample("科目详情","subject",()=>tap('.review-subject[aria-pressed="false"]'));
    for(const [key,label] of [["knowledge","知识库"],["projects","项目"],["club","电科协"],["diary","日记"],["home","今日"]]){
      await go("侧栏进入"+label,key);
    }
  }
  await media(false,true);
  await p.waitForFunction(()=>stationGlass.mode()==="static"&&stationGlass.motion());
  await go("系统减少透明度时切页",phone?2:"calendar");
  await media(true,true);
  await p.waitForFunction(()=>!stationGlass.motion());
  await tap(phone?"nav button:nth-of-type(3)":'#nav a[href="#study"]');
  await p.waitForTimeout(65);
  assert.equal(await p.evaluate(()=>document.getAnimations().filter(a=>a.id.startsWith("zx-")).length),0);
  await media(false);
  await p.waitForFunction(()=>stationGlass.motion());
  await p.locator(phone?"nav button:nth-of-type(1)":'#nav a[href="#home"]').focus();
  await p.keyboard.press("Enter");
  await p.waitForTimeout(65);
  assert.equal(await p.evaluate(()=>document.getAnimations().filter(a=>a.id.startsWith("zx-")).length),0);
};
