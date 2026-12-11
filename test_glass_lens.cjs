// Exercise the shared Canvas and the real element lifecycle without a browser or a GPU.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname,"static/workstation.js"),"utf8");
const start = source.indexOf("// Home lens.");
const end = source.indexOf("// End home lens.");
assert(start >= 0 && end > start);

function fixture({mode="full",motion=true,hasCanvas=true}={}) {
  const window = new EventTarget(), document = new EventTarget(), card = new EventTarget();
  const frames = new Map();
  let calls=[], id=0, now=0, Lens;
  class Element {
    parentElement=card;
    append(canvas) {this.firstChild=canvas;}
    replaceChildren() {this.firstChild=null;}
  }
  card.getBoundingClientRect=()=>{
    calls.push(["layout"]);
    return {left:0,top:0,width:200,height:140};
  };
  window.devicePixelRatio=3;
  window.customElements={define(name,ctor){assert.equal(name,"station-lens");Lens=ctor;}};
  document.createElement=tag=>{
    assert.equal(tag,"canvas");
    const canvas={};
    const gradient={addColorStop(){}};
    const ctx=new Proxy({canvas},{
      get(target,key){
        if(key in target)return target[key];
        return (...args)=>{
          calls.push([key,...args]);
          if(key.endsWith("Gradient"))return gradient;
        };
      }
    });
    canvas.getContext=()=>hasCanvas?ctx:null;
    return canvas;
  };
  vm.runInNewContext(source.slice(start,end),{
    window,document,HTMLElement:Element,customElements:window.customElements,AbortController,
    glassMode:()=>mode,glassMotion:()=>motion && mode!=="static",
    requestAnimationFrame(fn){frames.set(++id,fn);return id;},
    cancelAnimationFrame(key){frames.delete(key);}
  });
  const lens=new Lens();
  lens.connectedCallback();
  return {
    lens,frames,
    calls(name){return calls.filter(a=>a[0]===name);},
    reset(){calls=[];},
    pointer(type,x=190,y=70,isPrimary=true){
      card.dispatchEvent(Object.assign(new Event(type),{isPrimary,clientX:x,clientY:y}));
    },
    frame(){
      const batch=[...frames.values()];frames.clear();
      now+=16;
      for(const fn of batch)fn(now);
    },
    visibility(hidden){document.hidden=hidden;document.dispatchEvent(new Event("visibilitychange"));},
    configure(next,animate=true){mode=next;motion=animate;window.dispatchEvent(new Event("stationglasschange"));},
  };
}

test("home lens coalesces pointer events, moves both light and lens, then sleeps",()=>{
  const f=fixture();
  f.reset();
  f.pointer("pointermove",0,20,false);
  assert.equal(f.frames.size,0);
  for(let i=0;i<=10;i++)f.pointer("pointermove",20*i);
  assert.equal(f.frames.size,1);
  f.frame();
  assert.equal(f.calls("layout").length,1);
  assert.equal(f.calls("drawImage").length,8);
  assert.equal(f.calls("clip").length,7);
  assert.equal(f.calls("ellipse")[0][1],163);
  const light=f.calls("createLinearGradient")[0];
  f.reset();
  f.pointer("pointermove",0);f.frame();
  assert.notDeepEqual(f.calls("createLinearGradient")[0],light);
  f.pointer("pointerup");
  f.frame();
  f.pointer("pointerdown",150);f.frame();
  assert.equal(f.frames.size,0,"new input interrupts the return");
  f.pointer("pointercancel");
  for(let n=0;n<24 && f.frames.size;n++)f.frame();
  assert.equal(f.frames.size,0);
  f.reset();f.frame();
  assert.equal(f.calls("drawImage").length,0);
});

test("home lens tiers, motion setting and backgrounding cancel pending work",()=>{
  const f=fixture();
  assert.equal(f.lens.firstChild.width,720);
  f.pointer("pointermove");f.configure("light");
  assert.equal(f.frames.size,0);
  assert.equal(f.lens.firstChild.width,360);
  f.reset();f.pointer("pointermove");f.frame();
  assert.equal(f.calls("drawImage").length,4);
  assert.equal(f.calls("clip").length,3);
  f.pointer("pointerleave");f.configure("light",false);
  f.pointer("pointermove");
  assert.equal(f.frames.size,0);
  f.configure("full");
  f.pointer("pointermove");f.reset();
  f.visibility(true);f.pointer("pointermove");f.frame();
  assert.equal(f.calls("drawImage").length,0);
  f.visibility(false);
  assert.equal(f.calls("drawImage").length,1);
  f.configure("static");f.reset();
  f.pointer("pointermove");f.frame();
  assert.equal(f.lens.firstChild,null);
  assert.equal(f.calls("drawImage").length,0);
  f.configure("full");f.pointer("pointermove");
  assert.equal(f.frames.size,1);
});

test("home lens releases listeners and reuses a single rest frame on reconnect",()=>{
  const f=fixture();
  f.pointer("pointermove");
  f.lens.disconnectedCallback();
  f.reset();f.configure("full");f.frame();f.pointer("pointermove");
  assert.equal(f.frames.size,0);
  assert.equal(f.calls("drawImage").length,0);
  f.lens.connectedCallback();
  assert.equal(f.calls("drawImage").length,1);
  f.pointer("pointermove");
  assert.equal(f.frames.size,1);
  const flat=fixture({hasCanvas:false});
  flat.pointer("pointerdown");
  assert.equal(flat.frames.size,0);
  assert.ok(!flat.lens.firstChild);
});
