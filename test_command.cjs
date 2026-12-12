// Self-contained renderer test using in-memory responses, never a live app or a real Wiki.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),test=require('node:test');

test('global search guards composition, stale queries, nested reading and readonly access', async t=>{
  let chromium;
  try{({chromium}=require('playwright'));}catch(e){if(e.code!=='MODULE_NOT_FOUND')throw e;t.skip('Playwright is not installed');return;}
  const browser=await chromium.launch({...process.env.ZHIXING_TEST_BROWSER?
    {executablePath:process.env.ZHIXING_TEST_BROWSER}:{channel:'msedge'},headless:true});
  t.after(()=>browser.close());
  const p=await browser.newPage({viewport:{width:1366,height:768}});
  p.setDefaultTimeout(3500);
  const errors=[],queries=[],posts=[],root=path.resolve(__dirname,'static');
  p.on('pageerror',e=>errors.push(e.message));
  let readonly=false,finishFirstRead,rejectFirstRead=true;
  const firstRead=new Promise(resolve=>finishFirstRead=resolve);
  const bodies=new Map(),unreadable=new Set();
  const today='2026-12-11';
  const docs=Array.from({length:19},(_,i)=>({path:'wiki/'+i+'/练习.md',title:'练习',updated:today}));
  const data={today,checked:today+'T08:20:00+08:00',semester:'2026-09-07',periodTimes:[],
    events:[{id:'e1',title:'电路实验',date:today,place:'B205',start:'09:00',end:'09:45',kind:'课程'}],
    tasks:[{id:'t1',title:'私人待办项',revision:1,done:false,due:today}],
    docs,unscheduled:[],projects:[],activities:[],subjects:[],inbox:[],changes:[],plan:{},sources:{},
    desktopDaily:{projects:[],activities:[],study:[]}};
  const origin='https://local-workstation.test';
  await p.route('**/*',async r=>{
    const url=new URL(r.request().url());
    if(url.origin!==origin)return r.abort();
    const api=url.pathname,reply=json=>r.fulfill({json});
    if(r.request().method()==='POST')posts.push(api);
    if(api==='/api/software-update')return reply({ready:false});
    if(api==='/api/state'){
      await firstRead;
      if(rejectFirstRead){rejectFirstRead=false;return r.fulfill({status:503,json:{error:'合成读取失败'}});}
      return reply(data);
    }
    if(api==='/api/wiki-search'){
      const q=url.searchParams.get('q');queries.push(q);
      if(q==='旧请求'){await new Promise(resolve=>setTimeout(resolve,480));return reply([docs[2].path]);}
      return reply([]);
    }
    if(api==='/api/workspace/show')return reply({entries:[{id:'note:10',text:JSON.stringify({title:'本机备忘'})}]});
    if(api==='/api/document'){
      const file=url.searchParams.get('path');
      if(unreadable.has(file))return r.fulfill({status:404,json:{error:'文件已不可用。'}});
      return reply({path:file,title:'阅读练习',obsidian:'about:blank',body:bodies.get(file)||'正文 '+file+'\n\n[第二篇](../1/练习.md)'});
    }
    const file=path.resolve(root,api==='/'?'index.html':api.slice(1));
    if(!file.startsWith(root+path.sep)||!fs.existsSync(file))return r.abort();
    if(readonly&&api==='/')return r.fulfill({contentType:'text/html',body:fs.readFileSync(file,'utf8').replace('<html ','<html data-preview="readonly" ')});
    return r.fulfill({path:file});
  });
  await p.clock.setFixedTime(new Date(data.checked));
  await p.goto(origin);
  await p.keyboard.press('Control+k');
  const starting=p.locator('#commandField');
  await starting.fill('电路实验');
  assert.equal(await p.locator('#commandList button').count(),0);
  finishFirstRead();
  await p.getByText('重新读取本机资料',{exact:true}).click();
  await p.waitForSelector('.today-hero');
  await p.waitForSelector('#commandList [data-cmd]');
  assert.equal(await starting.inputValue(),'电路实验');
  await p.waitForFunction(()=>document.getElementById('commandInfo').textContent==='');
  assert.deepEqual(queries,['电路实验']);
  queries.length=0;
  await p.keyboard.press('Escape');
  await p.click('#theme');await p.waitForFunction(()=>document.documentElement.dataset.theme==='dark');
  await p.waitForTimeout(330);await p.reload();
  assert.equal(await p.locator('html').getAttribute('data-theme'),'dark');
  await p.click('#collapse');assert.equal(await p.locator('#collapse').getAttribute('aria-expanded'),'false');
  await p.keyboard.press('Control+k');
  const field=p.locator('#commandField');
  await field.evaluate(e=>{e.dispatchEvent(new CompositionEvent('compositionstart'));e.value='输入';e.dispatchEvent(new InputEvent('input',{isComposing:true}));});
  await p.waitForTimeout(170);assert.deepEqual(queries,[]);
  await field.evaluate(e=>{e.value='旧请求';e.dispatchEvent(new CompositionEvent('compositionend'));});
  await p.waitForRequest(r=>r.url().includes('wiki-search'));
  await field.fill('电路实验');await p.waitForTimeout(620);
  assert.equal(await p.locator('[data-cmd]').count(),1);
  await field.press('Enter');await p.waitForSelector('.course-detail');
  await p.keyboard.press('Escape');assert.equal(await field.inputValue(),'电路实验');
  await field.fill('练习');await p.waitForTimeout(250);
  await p.getByText('显示全部 19 项').click();
  const row=p.locator('[data-cmd="13"]');
  await row.click();await p.waitForSelector('article[data-note-path]');
  assert.equal(await p.locator('article[data-note-path]').getAttribute('data-note-path'),docs[13].path);
  await p.evaluate(()=>window.Work.doc('wiki/1/练习.md'));
  await p.keyboard.press('Escape');
  await p.waitForFunction(path=>document.querySelector('article[data-note-path]')?.dataset.notePath===path,docs[13].path);
  assert.equal(await p.locator('article[data-note-path]').getAttribute('data-note-path'),docs[13].path);
  await p.keyboard.press('Escape');assert.equal(await field.inputValue(),'练习');
  assert.equal(await row.getAttribute('aria-selected'),'true');
  assert.ok(await p.locator('#commandList').evaluate(e=>e.scrollTop>0));
  await p.keyboard.press('Escape');assert.equal(await p.locator('dialog[open]').count(),0);

  // Search is reachable by keyboard in a dock and by pointer in a modal. Both return to the original editing node.
  await p.evaluate(()=>Views.eventDetails(Work.state().events[0]));
  const memo=p.locator('#courseMemo');
  await memo.fill('还在编辑课程草稿');await memo.evaluate(e=>e.setSelectionRange(1,5,'backward'));
  await p.click('#theme');
  await p.waitForFunction(()=>document.documentElement.dataset.theme==='light');
  assert.deepEqual(await memo.evaluate(e=>[e===document.activeElement,e.selectionStart,e.selectionEnd,e.selectionDirection]),[true,1,5,'backward']);
  await p.keyboard.press('Control+k');await field.waitFor();await field.fill('不存在的词');
  await p.keyboard.press('Escape');
  assert.deepEqual(await memo.evaluate(e=>[e.value,e===document.activeElement,e.selectionStart,e.selectionEnd]),['还在编辑课程草稿',true,1,5]);
  await p.setViewportSize({width:1000,height:750});await p.waitForSelector('#dialog:modal');
  await p.click('#dialogSearch');await field.waitFor();await p.click('.dialogClose');
  assert.equal(await p.locator('#courseMemo').inputValue(),'还在编辑课程草稿');
  await p.keyboard.press('Escape');await p.setViewportSize({width:1366,height:768});

  // The ninth result, the original paragraph link and its viewport offset survive article revisions and reflow.
  const ninth=docs[8].path,second=docs[1].path;
  const paragraphs=Array.from({length:28},(_,i)=>'第 '+i+' 段内容。 '.repeat(7)).join('\n\n');
  const article='## 原理\n\n'+paragraphs+'\n\n## 例题\n\n[进入下一篇](../1/练习.md)\n\n'+paragraphs;
  bodies.set(ninth,article);
  await p.click('#globalSearch');await field.fill('练习');
  const result=p.locator('[data-result-key="docs:'+ninth+'"]');
  await result.click();await p.waitForSelector('article[data-note-path]');
  const link=p.getByRole('button',{name:'进入下一篇'});
  await link.evaluate(e=>e.scrollIntoView({block:'center'}));
  const offset=()=>link.evaluate(e=>e.getBoundingClientRect().top-document.querySelector('dialog').getBoundingClientRect().top);
  const before=await offset();await link.click();
  await p.waitForFunction(path=>document.querySelector('article[data-note-path]')?.dataset.notePath===path,second);
  bodies.set(ninth,'## 新增的前言\n\n'+paragraphs+'\n\n'+article);
  await p.setViewportSize({width:950,height:800});await p.keyboard.press('Escape');
  await link.waitFor();
  assert.ok(Math.abs(await offset()-before)<=2);
  assert.equal(await link.evaluate(e=>e===document.activeElement),true);
  assert.equal(await p.locator('article [data-heading="新增的前言"]').count(),1);
  await p.keyboard.press('Escape');assert.equal(await field.inputValue(),'练习');
  assert.equal(await result.getAttribute('aria-selected'),'true');
  await p.keyboard.press('Escape');
  const resume=p.locator('.today-book[data-resume]');
  assert.equal(await resume.getAttribute('data-path'),ninth);
  await resume.click();await link.waitFor();
  assert.ok(await p.locator('dialog').evaluate(e=>e.scrollTop>500));

  // Remove a document during reading, while on its sibling, and only on the file server.
  await link.click();await p.waitForFunction(path=>document.querySelector('article[data-note-path]')?.dataset.notePath===path,second);
  data.docs=docs.filter(d=>d.path!==ninth);
  await p.evaluate(()=>Work.reload());await p.keyboard.press('Escape');
  assert.equal(await p.locator('article[data-note-path]').count(),0);
  await p.click('#globalSearch');await field.fill('练习');assert.equal(await result.count(),0);
  await p.locator('[data-result-key="docs:'+second+'"]').click();
  await p.waitForSelector('article[data-note-path]');
  data.docs=data.docs.filter(d=>d.path!==second);await p.evaluate(()=>Work.reload());
  await field.waitFor();assert.equal(await p.locator('[data-result-key="docs:'+second+'"]').count(),0);
  await p.keyboard.press('Escape');data.docs=docs;await p.evaluate(()=>Work.reload());
  await p.evaluate(path=>Work.doc(path),ninth);await link.click();
  await p.waitForFunction(path=>document.querySelector('article[data-note-path]')?.dataset.notePath===path,second);
  unreadable.add(ninth);await p.keyboard.press('Escape');await p.waitForSelector('dialog[open]',{state:'hidden'});
  assert.equal(await p.locator('article[data-note-path]').count(),0);
  readonly=true;posts.length=0;await p.reload();
  await p.waitForSelector('.today-hero');
  assert.equal(await p.locator('#quick').isVisible(),false);
  await p.click('#globalSearch');await field.fill('私人待办项');await p.getByText('未找到匹配内容。',{exact:true}).waitFor();
  assert.deepEqual(posts,[]);assert.deepEqual(errors,[]);
});
