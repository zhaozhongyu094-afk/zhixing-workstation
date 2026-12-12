const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const script=fs.readFileSync(path.join(__dirname,"static","workstation.js"),"utf8")
  .split("/* Desktop workstation */")[0];

function fixture({stored=null,blocked=false,blur=true,svg=true,blink=true}={}){
  const window=new EventTarget(), document=new EventTarget(), select=new EventTarget(), status={};
  const motion=new EventTarget(), opaque=new EventTarget(), contrast=new EventTarget();
  const CSS={supports:(name,value)=>value.startsWith("blur")?blur:svg};
  window.CSS=CSS;
  window.navigator={userAgent:blink?"Android; wv) Chrome/143.0.0.0":"AppleWebKit Safari/605"};
  window.SVGFEDisplacementMapElement=true;
  document.documentElement={dataset:{}};
  document.getElementById=id=>id==="glassPreference"?select:null;
  document.querySelector=()=>status;
  const localStorage={
    getItem(){if(blocked)throw Error("unavailable");return stored;},
    setItem(k,v){if(blocked)throw Error("unavailable");stored=v;}
  };
  const context={window,document,CSS,localStorage,Event,matchMedia:q=>q.includes("motion")?motion:q.includes("contrast")?contrast:opaque};
  vm.runInNewContext(script,context);
  return {window,document,select,opaque,contrast,motion,status,glass:window.stationGlass,
    stored:()=>stored,
    choose(mode){select.value=mode;select.dispatchEvent(new Event("change"));},
    toggle(media,value){media.matches=value;media.dispatchEvent(new Event("change"));}};
}

test("keep the selected tier through accessibility overrides and reload",()=>{
  const f=fixture({stored:"on"});
  assert.equal(f.glass.mode(),"full");
  assert.ok(f.glass.motion());
  f.choose("light");
  assert.equal(f.stored(),"light");
  f.toggle(f.opaque,true);
  assert.equal(f.glass.mode(),"static");
  assert.equal(f.glass.motion(),true);
  assert.match(f.status.textContent,/保留页面动效/);
  f.toggle(f.motion,true);
  assert.equal(f.glass.motion(),false);
  f.toggle(f.motion,false);
  f.toggle(f.contrast,true);
  assert.equal(f.glass.motion(),false);
  f.toggle(f.contrast,false);
  assert.equal(f.glass.motion(),true);
  assert.equal(f.select.value,"light");
  assert.equal(f.status.hidden,false);
  f.toggle(f.opaque,false);
  assert.equal(f.glass.mode(),"light");
  f.toggle(f.motion,true);
  assert.equal(f.glass.motion(),false);
  assert.equal(f.glass.mode(),"light");
  assert.equal(fixture({stored:f.stored()}).glass.mode(),"light");
  f.choose("static");
  f.toggle(f.motion,false);
  assert.equal(f.glass.motion(),false);
  assert.equal(f.document.documentElement.dataset.glassMotion,"off");
});

test("avoid unsupported filters and keep controls functional without storage",()=>{
  assert.equal(fixture({svg:false}).glass.mode(),"light");
  assert.equal(fixture({blink:false}).glass.mode(),"light");
  const plain=fixture({blur:false});
  assert.equal(plain.glass.mode(),"static");
  assert.ok(plain.glass.motion());
  plain.choose("static");
  assert.equal(plain.glass.motion(),false);
  const f=fixture({blocked:true});
  f.choose("light");
  assert.equal(f.glass.mode(),"light");
  assert.match(f.status.textContent,/本次/);
  f.window.dispatchEvent(Object.assign(new Event("storage"),{key:"station-glass-appearance",newValue:"static"}));
  assert.equal(f.select.value,"static");
  assert.equal(f.glass.mode(),"static");
});

test("dock, vertical rail and badge displace different edges without moving the centre",()=>{
  const {document,glass}=fixture();
  document.createElement=tag=>{
    assert.equal(tag,"canvas");
    let pixels;
    return {getContext:()=>({
      createImageData:(w,h)=>({data:new Uint8ClampedArray(4*w*h)}),
      putImageData:map=>{pixels=map.data;}
    }),toDataURL:()=>pixels};
  };
  for(const [w,h] of [[72,44],[96,44],[160,52]]){
    const r=h/2;
    const badge=glass.lensMap(w,h,r);
    const dock=glass.lensMap(w,h,r,1,"dock");
    const rail=glass.lensMap(h,w,r,1,"rail");
    const shift=(data,stride,x,y,k)=>data[(y*stride+x)*4+k]-128;
    const top=data=>shift(data,w,w/2,0,1);
    const left=data=>shift(data,w,0,h/2,0);
    assert.equal(top(badge),113);
    assert.equal(top(dock),28);
    assert.equal(left(dock),left(badge));
    assert.equal(shift(rail,h,h/2,0,1),top(badge));
    assert.equal(shift(rail,h,0,w/2,0),47);
    for(const k of [0,1])assert.equal(shift(dock,w,w/2,h/2,k),0);
    assert.equal(shift(dock,w,w-1,h/2,0),-left(dock));
  }
  assert.equal(glass.lensMap(0,40,20),null);
  assert.equal(glass.lensMap(4096,4096,30),null);
  document.createElement=()=>({getContext:()=>null});
  assert.equal(glass.lensMap(72,44,22),null);
});
