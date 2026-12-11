const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");
const browser=vm.createContext({document:{compatMode:"CSS1Compat",addEventListener(){}}});
browser.window=browser;
for(const script of ["reader-vendor/markdown-it.min.js","reader-vendor/temml.min.js","notereader.js"]){
  vm.runInContext(fs.readFileSync(path.join(__dirname,"static",script),"utf8"),browser);
}
const reader=browser.stationNotes;
const docs=["wiki/concepts/响应.md","raw/40-Learning/电路/第02课.md","raw/40-Learning/电路/第10课.md",
  "raw/10-Projects/水声/样本/响应.md"].map(path=>({path,title:path.split("/").pop().slice(0,-3)}));
test("catalog preserves source folders, same-name notes and numeric lesson order",()=>{
  const tree=reader.index(docs).folders;
  assert.equal(tree.get("").count,4);
  assert.equal(tree.get("raw/10-Projects/水声/样本").parent,"raw/10-Projects/水声");
  const html=reader.folderView(docs,"raw/40-Learning/电路");
  assert.ok(html.indexOf("第02课")<html.indexOf("第10课"));
  assert.ok(reader.folderView(docs,"raw/10-Projects/水声/移除").includes('aria-current="location">水声'));
});
test("headings, links, table aliases, math and literal code survive offline rendering",()=>{
  const body=["---","title: 示例","---","# 示例","## 电阻","$u=Ri$","","> 引用","","- [x] 已记录","  1. 复核","",
    "| 原文 |","| -- |","| [[wiki/concepts/响应\\|响应]] |","","[本节](#电阻)","### 推导","$$","\\frac{u}{i}","$$",
    "~~~text","$这里保留原文$","~~~"].join("\n");
  const html=reader.render(body,docs,docs[1].path,true,"示例");
  assert.ok(!html.includes("title: 示例") && !html.includes("<h1"));
  for(const fragment of ['<math','<mfrac','<blockquote>','<ol>','☑','<tbody>',
    'data-path="wiki/concepts/响应.md"','data-fragment="电阻"','note-outline','<code class="language-text">$这里保留原文$']){
    assert.ok(html.includes(fragment),fragment);
  }
});
test("missing phone images offer the import path and local images retain their vault-relative paths",()=>{
  const body="![[raw/90-Attachments/课件/图.png|300]]";
  const pc=reader.render(body,docs,docs[0].path,true);
  assert.ok(pc.includes("/api/wiki-image?path="+encodeURIComponent("raw/90-Attachments/课件/图.png")));
  assert.ok(reader.render(body,docs,docs[0].path,false).includes('href="zhixing://wiki-images"'));
});
