/* Shared by the desktop browser and the APK's offline page. */
(() => {
  "use strict";
  const svgNS = "http://www.w3.org/2000/svg";
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const opaque = matchMedia("(prefers-reduced-transparency: reduce), (forced-colors: active)");
  const svg = (name, attrs) => {
    const element = document.createElementNS(svgNS, name);
    Object.entries(attrs).forEach(([key, value]) => element.setAttribute(key, value));
    return element;
  };

  // Encode the normal of a rounded glass rim. Neutral pixels in the centre
  // leave the backdrop alone. Rebuild only when the physical shape changes.
  function lensMap(width, height, radius, density=1) {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    const map = ctx.createImageData(width, height);
    const rim = Math.min(11*density, radius * .49);
    for (let y = 0; y < height; y++) {
      const ny = y + .5 - Math.max(radius, Math.min(height - radius, y + .5));
      for (let x = 0; x < width; x++) {
        const nx = x + .5 - Math.max(radius, Math.min(width - radius, x + .5));
        const distance = Math.hypot(nx, ny);
        const depth = (radius - distance) / rim;
        const bend = depth >= 0 && depth < 1 && distance ? 122 * Math.pow(1 - depth, 1.6) / distance : 0;
        const p = 4 * (y * width + x);
        map.data[p] = 128 - nx * bend;
        map.data[p + 1] = 128 - ny * bend;
        map.data[p + 2] = 128;
        map.data[p + 3] = 255;
      }
    }
    ctx.putImageData(map, 0, 0);
    return canvas.toDataURL();
  }

  function mount(nav) {
    if (nav.querySelector(".glass-face")) return;
    const vertical = nav.dataset.glassNav === "vertical";
    const panel = document.createElement("span");
    panel.className = "glass-face";
    panel.setAttribute("aria-hidden", "true");
    const cursor = panel.cloneNode(false);
    cursor.className = "glass-cursor";
    nav.prepend(panel);
    const buttons = () => Array.from(nav.querySelectorAll("button,a"));
    const selected = () => nav.querySelector('[aria-current="page"], [aria-pressed="true"]');
    const controls = buttons();
    if (!controls.length) return;
    const filter = svg("filter", {id:"station-glass-rim", x:"0", y:"0", width:"100%", height:"100%", "color-interpolation-filters":"sRGB"});
    const image = svg("feImage", {x:"0", y:"0", width:"100%", height:"100%", preserveAspectRatio:"none", result:"normals"});
    filter.append(image, svg("feDisplacementMap", {in:"SourceGraphic", in2:"normals", scale:"20", xChannelSelector:"R", yChannelSelector:"G"}));
    const defs = svg("svg", {width:"0", height:"0", "aria-hidden":"true", focusable:"false", class:"glass-defs"});
    defs.appendChild(filter);
    document.body.appendChild(defs);
    let previousShape = "", resizing = 0;
    let drag = null, ignoreClick = false;

    let slide, requestedControl=null;
    document.addEventListener("click",event=>{
      const target=event.target.closest?.("button,a");
      requestedControl=event.detail>0 && nav.contains(target) && target!==selected() ? target : null;
    },true);
    function snap(){
      requestedControl=null;
      slide?.cancel();
      slide=null;
    }
    document.addEventListener("keydown",snap,true);
    reducedMotion.addEventListener("change",snap);
    function follow(control) {
      if(!control || cursor.parentNode===control)return;
      const animate=control===requestedControl && !reducedMotion.matches && cursor.animate;
      const previous=animate && cursor.isConnected && cursor.getBoundingClientRect();
      requestedControl=null;
      slide?.cancel();
      control.prepend(cursor);
      if(!previous?.width)return;
      const next=cursor.getBoundingClientRect();
      if(next.width && next.height)slide=cursor.animate([
        {transformOrigin:"top left",transform:"translate("+(previous.left-next.left)+"px,"+(previous.top-next.top)+"px) scale("+(previous.width/next.width)+","+(previous.height/next.height)+")"},
        {transformOrigin:"top left",transform:"none"}
      ],{duration:210,easing:"cubic-bezier(.22,.88,.27,1)"});
    }
    function position(){if(!drag || !drag.tracking)follow(selected());}
    function nearestAt(x){
      return controls.reduce((best,c)=>{
        const box=c.getBoundingClientRect(), distance=Math.abs(x-box.left-box.width/2);
        return distance<best.distance?{control:c,distance}:best;
      },{control:null,distance:Infinity}).control;
    }
    function size() {
      resizing = 0;
      position();
      const w = panel.offsetWidth, h = panel.offsetHeight;
      if (!w || !h) return;
      const radius = Math.min(w/2, h/2, parseFloat(getComputedStyle(nav).borderTopLeftRadius));
      const shape = [w,h,radius].join("/");
      const override = document.documentElement.classList.contains("glass-on");
      if ((opaque.matches && !override) || !window.SVGFEDisplacementMapElement || !CSS.supports("backdrop-filter","url(#station-glass-rim)")) {
        panel.classList.remove("refracts");
        return;
      }
      if (shape !== previousShape) {
        const map = lensMap(w,h,radius);
        if (!map) return;
        image.setAttribute("href",map);
        previousShape = shape;
      }
      panel.classList.add("refracts");
    }
    function schedule() { if (!resizing) resizing = requestAnimationFrame(size); }
    nav.addEventListener("pointerdown", event => {
      if (!event.isPrimary || event.button !== 0) return;
      ignoreClick = false;
      if (!vertical && event.target.closest("button"))
        drag = {id:event.pointerId, start:event.clientX, y:event.clientY, tracking:false};
    });
    nav.addEventListener("pointermove", event => {
      if (!event.isPrimary) return;
      if (!drag || drag.id !== event.pointerId) return;
      const dx = Math.abs(event.clientX - drag.start);
      if (!drag.tracking && Math.abs(event.clientY-drag.y)>dx && dx<7) { drag=null; return; }
      if (!drag.tracking && dx<7) return;
      if (!drag.tracking) { drag.tracking=true; nav.setPointerCapture(event.pointerId); }
      follow(nearestAt(event.clientX));
    });
    function release(event) {
      if (!drag || drag.id !== event.pointerId) return;
      const tracking = drag.tracking;
      drag = null;
      if (tracking && event.type === "pointerup") {
        nearestAt(event.clientX).click();
        ignoreClick=true;
      }
      position();
    }
    nav.addEventListener("pointerup",release);
    nav.addEventListener("pointercancel",release);
    nav.addEventListener("lostpointercapture",release);
    nav.addEventListener("click",event=>{
      if (ignoreClick && event.detail) { event.preventDefault(); event.stopImmediatePropagation(); ignoreClick=false; }
    },true);
    new MutationObserver(position).observe(nav,{subtree:true,attributes:true,attributeFilter:["aria-current","aria-pressed"]});
    if (window.ResizeObserver) new ResizeObserver(schedule).observe(nav);
    window.addEventListener("resize",schedule);
    if(opaque.addEventListener)opaque.addEventListener("change",schedule);
    else if(opaque.addListener)opaque.addListener(schedule);
    const preference = document.getElementById("glassPreference");
    if (preference) {
      const key = "station-glass-appearance";
      const syncPreference = enabled => {
        document.documentElement.classList.toggle("glass-on",enabled);
        preference.setAttribute("aria-pressed",String(enabled));
        preference.textContent = enabled ? "玻璃效果已开启" : "开启玻璃效果";
        schedule();
      };
      let stored = false;
      try { stored = localStorage.getItem(key) === "on"; } catch (ignored) {}
      syncPreference(stored);
      preference.onclick = () => {
        const enable = preference.getAttribute("aria-pressed") !== "true";
        syncPreference(enable);
        try { localStorage.setItem(key,enable ? "on" : "system"); } catch (ignored) {}
      };
    }
    size();
  }

  // Keep most samples near the bevel, where the rate of magnification changes.
  // The center is almost flat and can be sampled in one pass.
  const refractionZones=[1,.97,.93,.88,.81,.71,.54];
  const lensTextures=new Map();
  function courseLens(density){
    if(lensTextures.has(density))return lensTextures.get(density);
    const width=240,height=154;
    const canvas=document.createElement("canvas");
    canvas.width=width*density;canvas.height=height*density;
    const ctx=canvas.getContext("2d");
    if(!ctx)return null;
    ctx.scale(density,density);
    const sea=ctx.createLinearGradient(0,0,width,height);
    sea.addColorStop(0,"#153a52");sea.addColorStop(.58,"#17586c");sea.addColorStop(1,"#367d83");
    ctx.fillStyle=sea;ctx.fillRect(0,0,width,height);
    for(let line=0;line<43;line++){
      const y=line*3.5-10;
      ctx.beginPath();ctx.moveTo(-8,y+24);
      ctx.bezierCurveTo(76,y+51,97,y-60,161,y-23);
      ctx.bezierCurveTo(196,y-2,221,y+14,254,y-18);
      ctx.strokeStyle=line%6===0?"rgba(182,246,233,.63)":"rgba(170,236,229,.27)";
      ctx.lineWidth=line%6===0?1:.58;ctx.stroke();
    }
    lensTextures.set(density,canvas);
    return canvas;
  }
  function drawCourseLens(canvas,source,dx,dy){
    const width=240,height=154,ctx=canvas.getContext("2d");
    const density=canvas.width/width;
    ctx.setTransform(density,0,0,density,0,0);
    ctx.drawImage(source,0,0,width,height);
    const x=153+dx,y=73+dy,rx=55,ry=45,angle=-.48;
    ctx.save();ctx.translate(x,y);ctx.rotate(angle);ctx.scale(rx,ry);
    ctx.shadowColor="#031c3899";ctx.shadowBlur=12*density;ctx.shadowOffsetY=7*density;
    ctx.fillStyle="#173e54";ctx.beginPath();ctx.arc(0,0,1,0,2*Math.PI);ctx.fill();
    ctx.restore();
    for(const radius of refractionZones){
      const zoom=1.13+.42*Math.pow(radius,5);
      ctx.save();ctx.beginPath();ctx.ellipse(x,y,rx*radius,ry*radius,angle,0,2*Math.PI);ctx.clip();
      ctx.translate(x+4*radius,y-5*radius);ctx.scale(zoom,zoom);
      ctx.drawImage(source,-x,-y,width,height);ctx.restore();
    }
    ctx.save();ctx.translate(x,y);ctx.rotate(angle);ctx.scale(rx,ry);
    const rim=ctx.createRadialGradient(0,0,.01,0,0,1);
    for(const [at,color] of [[0,"#a4ece716"],[.72,"#dafdff19"],[.84,"#32637622"],[.92,"#15374c90"],[.965,"#c0f5f6c9"],[1,"#f5ffffdf"]])rim.addColorStop(at,color);
    ctx.fillStyle=rim;ctx.beginPath();ctx.arc(0,0,1,0,2*Math.PI);ctx.fill();
    ctx.strokeStyle="#ffffffed";ctx.lineWidth=.035;ctx.beginPath();ctx.arc(0,0,.967,3.57,5.19);ctx.stroke();
    ctx.restore();
  }
  if(window.customElements)customElements.define("station-lens",class extends HTMLElement{
    connectedCallback(){
      if(this.firstChild)return;
      const bitmap=courseLens(Math.min(3,Math.max(1,window.devicePixelRatio||1)));
      if(!bitmap)return;
      const copy=document.createElement("canvas");
      copy.width=bitmap.width;copy.height=bitmap.height;
      drawCourseLens(copy,bitmap,0,0);this.append(copy);
      const card=this.parentElement;
      const events=new AbortController();
      this.events=events;
      let x=0,y=0,targetX=0,targetY=0,returning=false,lastFrame=0;
      const paint=time=>{
        this.frame=0;
        const dt=lastFrame?Math.min(time-lastFrame,64):16;
        lastFrame=time;
        const step=returning?1-Math.exp(-dt/34):1;
        x+=(targetX-x)*step;y+=(targetY-y)*step;
        if(Math.abs(x-targetX)+Math.abs(y-targetY)<.08){x=targetX;y=targetY;}
        drawCourseLens(copy,bitmap,x,y);
        if(x!==targetX || y!==targetY)this.frame=requestAnimationFrame(paint);
        else lastFrame=0;
      };
      const queue=(dx,dy,reset)=>{
        targetX=dx;targetY=dy;returning=reset;
        if(!this.frame && (x!==dx || y!==dy))this.frame=requestAnimationFrame(paint);
      };
      const move=e=>{
        if(!e.isPrimary || reducedMotion.matches)return;
        const box=card.getBoundingClientRect();
        if(box.width && box.height)queue(20*((e.clientX-box.left)/box.width-.5),14*((e.clientY-box.top)/box.height-.5),false);
      };
      for(const type of ["pointermove","pointerdown"])card.addEventListener(type,move,{passive:true,signal:events.signal});
      const release=()=>queue(0,0,true);
      for(const type of ["pointerleave","pointercancel","pointerup"])card.addEventListener(type,release,{passive:true,signal:events.signal});
      const center=()=>{
        cancelAnimationFrame(this.frame);this.frame=0;lastFrame=0;
        if(x || y)drawCourseLens(copy,bitmap,0,0);
        x=y=targetX=targetY=0;
      };
      reducedMotion.addEventListener("change",center,{signal:events.signal});
      document.addEventListener("visibilitychange",()=>{if(document.hidden)center();},{signal:events.signal});
    }
    disconnectedCallback(){
      this.events?.abort();cancelAnimationFrame(this.frame);this.frame=0;this.replaceChildren();
    }
  });
  function dockRim(nav){
    if(!window.ResizeObserver || !CSS.supports("backdrop-filter","url(#dock-rim)"))return;
    const tab=nav.querySelector("button");
    if(!tab)return;
    const filter=svg("filter",{id:"dock-rim",x:"0",y:"0",width:"100%",height:"100%","color-interpolation-filters":"sRGB"});
    const image=svg("feImage",{width:"100%",height:"100%",preserveAspectRatio:"none",result:"rim"});
    filter.append(image,svg("feDisplacementMap",{in:"SourceGraphic",in2:"rim",scale:"17",xChannelSelector:"R",yChannelSelector:"G"}));
    const defs=svg("svg",{width:"0",height:"0","aria-hidden":"true",class:"glass-defs"});
    defs.append(filter);document.body.append(defs);
    new ResizeObserver(()=>{
      const w=tab.offsetWidth,h=tab.offsetHeight;
      if(!w || !h)return;
      const map=lensMap(w,h,h/2);
      if(map){image.setAttribute("href",map);nav.classList.add("optical-dock");}
    }).observe(tab);
  }
  window.stationGlass={mount,dockRim,lensMap};
})();

/* Shared presentation of published items. Compatible with the offline Android WebView. */
(function () {
  "use strict";
  const labels={title:"名称",date:"日期",start:"开始",end:"结束",place:"地点",due:"截止日期",until:"可选日期",time:"时间",timing:"时间说明",next:"下一步",status:"状态",done:"完成状态",archived:"归档",kind:"类型",group:"分组",category:"类别",note:"说明",weeks:"周次",slot:"节次",teacher:"教师"};
  const domains={events:"课表",activities:"电科协",tasks:"个人待办",unscheduled:"待定安排"};
  const academic=["理论课","课程","网课","数电实验","电路实验","实验","实验课","课程实验","实践","实践课","其他教学环节","考试","智慧树网课考试"];
  function source(s, row){
    const original=s&&s.sources&&s.sources[row.source];
    return row.sourceLabel || (original && original.label) || "";
  }
  function lookup(s,domain,id){
    return s && Array.isArray(s[domain]) && s[domain].find(row=>row.id===id) || null;
  }
  const validClock=/^(?:[01]\d|2[0-3]):[0-5]\d$/;
  function upcoming(s,day,clock){
    return ((s && s.events)||[]).filter(e=>academic.indexOf(e.kind)>=0 &&
      ["已取消","取消","已撤销","已停课","停课"].indexOf(e.status)<0 && !e.cancelled &&
      e.date && validClock.test(e.start) && validClock.test(e.end) && e.start<e.end && (e.date>day || (e.date===day && e.end>clock))
    ).sort((a,b)=>(a.date+a.start).localeCompare(b.date+b.start));
  }
  function next(s,day,clock){return upcoming(s,day,clock)[0];}
  function display(value,key){
    if(value==null || value==="")return "待定";
    if(key==="done")return value?"已完成":"未完成";
    if(key==="archived")return value?"已归档":"未归档";
    if(Array.isArray(value))return value.join("、");
    return String(value);
  }
  function changes(s){
    return (s && Array.isArray(s.changes)?s.changes:[]).filter(c=>c && domains[c.domain] && c.id);
  }
  function lines(c){
    return (c.fields||[]).map(f=>(labels[f.key]||f.key)+" · "+display(f.before,f.key)+" → "+display(f.after,f.key));
  }
  function summary(c){
    const fields=lines(c);
    return c.action==="removed"?"已移出当前安排":c.action==="added"?"新登记":fields[0]||"内容已修订";
  }
  function when(c){
    return [domains[c.domain],c.at&&c.at.slice(5,16).replace("T"," ")].filter(Boolean).join(" · ");
  }
  // Each installation establishes its baseline on the first snapshot containing a 2.0 feed.
  function changeInbox(read,write){
    let cursor=null;
    function remember(value){cursor=value;try{write(value);}catch(ignored){}}
    function restore(){
      try{
        const saved=read();
        if(saved && Number.isSafeInteger(saved.through) && saved.through>=0 && Array.isArray(saved.opened)){
          if(!cursor || saved.through>cursor.through)cursor={through:saved.through,opened:saved.opened};
          else if(saved.through===cursor.through)cursor.opened=Array.from(new Set(cursor.opened.concat(saved.opened)));
        }
      }catch(ignored){}
    }
    function observe(s){
      if(!s || !Array.isArray(s.changes))return;
      restore();
      if(!cursor)remember({through:changes(s).reduce((n,c)=>Math.max(n,Number(c.seq)||0),Number(s.journalHead)||0),opened:[]});
    }
    function attention(s,c){
      if(!cursor||!Number.isSafeInteger(c.seq)||c.seq<=cursor.through||cursor.opened.indexOf(c.seq)>=0)return false;
      const r=lookup(s,c.domain,c.id),today=new Date(Date.now()+8*3600000).toISOString().slice(0,10);
      if(r && ((c.domain==='events'&&r.date&&r.date<today)||(c.domain==='activities'&&(r.archived||((r.until||r.date)&&(r.until||r.date)<today)))||
         (c.domain==='tasks'&&r.done)))return false;
      if(c.action==='removed' || c.action==='added')return true;
      return (c.fields||[]).some(f=>['place','date','due','start','end','time','until','timing','weeks','title','category','kind','next','status','done','note'].indexOf(f.key)>=0);
    }
    function readOne(s,c){
      observe(s);
      if(!attention(s,c))return;
      const opened=new Set(cursor.opened);opened.add(c.seq);
      let through=cursor.through;
      while(opened.delete(through+1))through++;
      remember({through,opened:Array.from(opened).sort((a,b)=>a-b)});
    }
    function readAll(s){
      observe(s);
      if(cursor)remember({through:changes(s).reduce((n,c)=>Math.max(n,Number(c.seq)||0),cursor.through),opened:[]});
    }
    return {observe,attention,readOne,readAll};
  }
  window.stationItems={next,upcoming,lookup,source,changes,lines,summary,when,domains,changeInbox};
})();

/* Desktop workstation */
(() => {
  'use strict';
  const pages = {
    home: ['今日','home'], diary:['今日日记','book'], study: ['学习中心','book'], projects: ['项目中心','folder'],
    club: ['电科协工作台','users'], calendar: ['课表与实验','calendar'], knowledge: ['知识库与同步','layers']
  };
  const labels = {home:'今日',diary:'日记',study:'学习',projects:'项目',club:'电科协',calendar:'课表',knowledge:'知识库'};
  const paths = {
    home:'<path d="m2.5 10 9.5-8 9.5 8v11H15v-7H9v7H2.5Z"/>',
    book:'<path d="M3 5q4-1.5 9 1 5-2.5 9-1v14q-5-1.5-9 1-5-2.5-9-1zM12 6v14"/>',
    folder:'<path d="M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    users:'<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20v-2a6.5 6.5 0 0 1 13 0v2m0-15.5a3.5 3.5 0 0 1 0 7M18 14a5 5 0 0 1 3.5 5v1"/>',
    calendar:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7.5 3v4m9-4v4M3 10h18m-13 4h2m4 0h2"/>',
    layers:'<path d="m12 3 9 5-9 5-9-5zM3 12l9 5 9-5M3 16l9 5 9-5"/>',
    refresh:'<path d="M20 7v5h-5M4 17v-5h5"/><path d="M5.3 8a7.3 7.3 0 0 1 12-3L20 9m-1.3 7a7.3 7.3 0 0 1-12 3L4 15"/>',
    clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.6 2.5"/>',
    pin:'<path d="M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0z"/><circle cx="12" cy="10" r="2"/>',
    chat:'<path d="M21 15a3 3 0 0 1-3 3H9l-6 3V6a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3z"/><path d="M7 9h10m-10 4h6"/>',
    arrow:'<path d="M4 12h15m-6-6 6 6-6 6"/>',chevron:'<path d="m9 5 7 7-7 7"/>',
    external:'<path d="M14 4h6v6m0-6-10 10M10 6H5a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-5"/>',
    file:'<path d="M6 3h9l4 4v14H6zM14 3v5h5M9 12h7m-7 4h7"/>',
    branch:'<circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="7" r="2"/><path d="M6 7v10m0-4q12 0 12-4"/>',
    wave:'<path d="M2 12h3l3-7 4 14 4-11 2 4h4"/>',chip:'<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 3v3m6-3v3M9 18v3m6-3v3M3 9h3m-3 6h3m12-6h3m-3 6h3"/>',
    check:'<path d="m4 12 5 5L20 6"/>',alert:'<path d="m12 3 10 17H2zM12 9v5m0 3v.2"/>',
    search:'<circle cx="10" cy="10" r="6.5"/><path d="m15 15 6 6"/>', plus:'<path d="M12 4v16M4 12h16"/>',
    list:'<path d="M8 6h13M8 12h13M8 18h13M3 6h.1M3 12h.1M3 18h.1"/>',
    link:'<path d="m10 14 4-4m-5 1 3-3 3-3a4 4 0 0 1 6 6l-3 3M6 10l-3 3a4 4 0 0 0 6 6l4-4"/>',
    menu:'<path d="M3 6h18M3 12h18M3 18h18"/>'
  };
  const icon = (name) => '<svg aria-hidden="true" class="wi" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">'+(paths[name]||paths.file)+'</svg>';
  const esc = (str) => String(str ?? '').replace(/[&<>"']/g, ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const el = id=>document.getElementById(id);
  const page = ()=> Object.hasOwn(pages,location.hash.slice(1)) ? location.hash.slice(1) : 'home';
  let state=null, reloadSerial=0, toastTimer, modalSerial=0;
  const feedKey='station.desktop.change-inbox.v2';
  const inbox=stationItems.changeInbox(()=>JSON.parse(localStorage.getItem(feedKey)),v=>localStorage.setItem(feedKey,JSON.stringify(v)));
  const time = iso => String(iso||'').slice(11,16);

  async function api(path, data) {
    const response=await fetch(path, data===undefined ? {cache:'no-store'} : {
      method:'POST', headers:{'Content-Type':'application/json'},body:JSON.stringify(data),cache:'no-store'
    });
    let value;
    try {value=await response.json();} catch {throw Error('本机服务没有返回有效数据，请重试。');}
    if (!response.ok) throw Error(value.error || '本机服务读取失败。');
    return value;
  }
  function toast(message) {
    const notice=el('toast');
    notice.textContent=message;
    notice.classList.add('on');
    if (typeof notice.showPopover==='function') {
      notice.setAttribute('popover','manual');
      if (!notice.matches(':popover-open')) notice.showPopover();
    }
    clearTimeout(toastTimer);
    toastTimer=setTimeout(()=>{
      notice.classList.remove('on');
      if (notice.hasAttribute('popover') && notice.matches(':popover-open')) notice.hidePopover();
    },5500);
  }
  function modal(title,html) {
    modalSerial++;
    const dlg=el('dialog');
    const body=el('dialogBody');
    const refocus=dlg.open && body.contains(document.activeElement);
    body.innerHTML='<h2 id="dialogTitle">'+esc(title)+'</h2>'+html;
    if (!dlg.open) dlg.showModal();
    else if(refocus)dlg.querySelector('.dialogClose').focus({preventScroll:true});
    dlg.scrollTop=0;
  }
  function close() {
    modalSerial++;
    const dlg=el('dialog');
    if(dlg.open)dlg.close();
    el('dialogBody').replaceChildren();
  }
  function modalRequest(){
    const serial=++modalSerial;
    return ()=>serial===modalSerial;
  }
  function render() {
    const key=page();
    document.title=pages[key][0]+' · 知行工作站';
    el('crumb').textContent=pages[key][0];
    el('sectionIcon').innerHTML=key==='home' ? '<span class="pen">&#xE70F;</span>' : icon(pages[key][1]);
    const nav=el('nav');
    if(!nav.querySelector('a')){
      nav.innerHTML=Object.entries(pages).map(([id,[name,symbol]])=>
        '<a aria-label="'+name+'" href="#'+id+'">'+icon(id==='projects'?'layers':symbol)+'<span>'+labels[id]+'</span></a>'
      ).join('');
      stationGlass.mount(nav);
    }
    for(const link of nav.querySelectorAll('a')){
      const active=link.hash==='#'+key;
      link.classList.toggle('active',active);
      if(active)link.setAttribute('aria-current','page'); else link.removeAttribute('aria-current');
    }
    if (!state) return;
    el('last').textContent='更新于 '+time(state.checked);
    if(key==='diary' && el('main').querySelector('.diary-page')){window.stationDiaryUpdated?.();return;}
    const main=el('main'),focused=document.activeElement;
    const same=main.dataset.page===key;
    // Keep the live input node through refresh, including any unfinished IME composition.
    if(same && key==='knowledge' && focused.id==='viewSearch'){
      window.Views.refreshSearch();
      return;
    }
    const oldControl=same && main.contains(focused) ? focused.closest('[data-view-action],[data-act]') : null;
    const opened=same ? new Set([...main.querySelectorAll('details[open]>summary')].map(s=>s.textContent)) : new Set();
    const scroll=same?main.querySelector('.tt-scroll')?.scrollLeft:0;
    main.dataset.page=key;
    main.innerHTML=key==='projects' ? window.Projects.page(state) : window.Views[key](state);
    if(key==='knowledge' && !same)window.Views.resumeSearch();
    if(key==='calendar')window.Views.mountCalendar(state);
    for(const summary of main.querySelectorAll('details>summary')){
      if(opened.has(summary.textContent))summary.parentElement.open=true;
    }
    if(scroll && main.querySelector('.tt-scroll'))main.querySelector('.tt-scroll').scrollLeft=scroll;
    if(oldControl){
      const attrs=oldControl.getAttributeNames().filter(k=>k.startsWith('data-'));
      const selector=attrs.map(k=>'['+k+'="'+CSS.escape(oldControl.getAttribute(k))+'"]').join('');
      const label=oldControl.getAttribute('aria-label');
      const target=(label && main.querySelector('[aria-label="'+CSS.escape(label)+'"]')) || main.querySelector(selector);
      if(target?.disabled && oldControl.dataset.viewAction==='week')main.querySelector('.v-week-nav .v-link')?.focus({preventScroll:true});
      else target?.focus({preventScroll:true});
    }
    if(key==='diary')window.stationDiary.mount(el('main'),state.diaryAvailable?{preview:state.diaryPreview,show:date=>api('/api/diary/show',{date}),apply:op=>api('/api/diary/apply',op)}:null);
  }
  function go(key) {
    if (!Object.hasOwn(pages,key)) return;
    close();
    document.body.classList.remove('nav-open');
    el('menu').setAttribute('aria-expanded','false');
    if (key===page()) render(); else location.hash=key;
  }
  async function reload(force=false) {
    const serial=++reloadSerial;
    const next=await api(force?'/api/refresh':'/api/state',force?{}:undefined);
    if (serial===reloadSerial) {
      // Use the desktop projection for every screen. The publisher consumes its own snapshot.
      state=next.desktopDaily ? {...next,projects:next.desktopDaily.projects,activities:next.desktopDaily.activities} : next;
      inbox.observe(state);
      render();
    }
    return state;
  }

  async function doc(path,fragment) {
    const active=el("dialogBody").querySelector("article[data-note-path]");
    if(el("dialog").open && active?.dataset.notePath===path && fragment){stationNotes.jump(active,fragment);return;}
    const serial=++modalSerial;
    let result;
    try {result=await api('/api/document?path='+encodeURIComponent(path));}
    catch(error){if(serial!==modalSerial)return;throw error;}
    if (serial!==modalSerial) return;
    modal(result.title,'<div class="note-tools"><span>'+icon('file')+esc(result.path)+'</span><a class="base-button" href="'+esc(result.obsidian)+'">'+icon('external')+'在 Obsidian 打开</a></div><article class="noteReader" data-note-path="'+esc(result.path)+'">'+stationNotes.render(result.body,state.docs,result.path,true,result.title)+'</article>');
    if(fragment)stationNotes.jump(el("dialogBody").querySelector(".noteReader"),fragment);
  }
  function source(id) {
    const ref=state.sources[id];
    if(!ref){toast('未找到已登记的来源。');return;}
    const action=ref.path ? '<button class="base-button solid" data-act="open-source" data-id="'+esc(id)+'">'+icon('external')+'打开本机原件</button>'
      :'<a class="base-button" href="/api/import-original?id='+encodeURIComponent(id)+'" target="_blank" rel="noopener">查看导入原文</a>';
    modal(ref.label,'<dl class="sourceInfo"><dt>核对状态</dt><dd>'+esc(ref.status)+'</dd><dt>核对日期</dt><dd>'+esc(ref.reviewed)+'</dd><dt>位置</dt><dd>'+esc(ref.locator)+'</dd>'+(ref.path?'<dt>原始文件</dt><dd><code>'+esc(ref.path)+'</code></dd>':'')+'</dl>'+action);
  }
  function navigate() {
    document.body.classList.remove('nav-open');
    el('menu').setAttribute('aria-expanded','false');
    close();
    render();
    el('main').focus({preventScroll:true});window.scrollTo(0,0);
  }
  function dailyStamp(s,status=s.desktopDaily?.reviewStatus){
    const d=s.desktopDaily||{};
    let label;
    if(!d.reviewedOn || status==="unavailable"){
      label="暂无有效日报缓存";
    }else if(d.issue || status==="cached"){
      label="沿用上次有效日报 · 核对日期 "+d.reviewedOn;
    }else{
      const result={first:"首次有效核对",changed:"此次核对有更新",unchanged:"此次核对无新事实"};
      label=[d.reviewedOn===s.today?"今天已核对":"上次核对",d.reviewedOn,result[status]].filter(Boolean).join(" · ");
    }
    return '<p class="v-note">'+esc([label,d.issue].filter(Boolean).join(" · "))+'</p>';
  }
  function dailySource(w){
    const path=w?.source||"";
    const registered=state?.docs?.find(note=>note.path===path);
    const available=path && (w?.sourceAvailable ?? Boolean(registered));
    const title=registered?.title || path.split("/").pop().replace(/\.md$/i,"");
    const link=available?'<button class="v-link" data-act="doc" data-path="'+esc(path)+'">查看来源 · '+esc(title)+'</button>':
      '<small>本机来源暂不可用'+(title?' · '+esc(title):'')+'</small>';
    return '<div class="daily-source">'+(w?.updatedOn?'<small>依据更新于 '+esc(w.updatedOn)+'</small>':'')+link+'</div>';
  }
  window.Work={esc,icon,dailyStamp,dailySource,modal,modalRequest,close,doc,source,go,render,api,reload,toast,inbox,state:()=>state,project:id=>window.Projects.open(id)};
  let deviceRequest=0;
  function deviceShell(body){
    return '<div class="device-settings"><p class="device-guide">在手机「设备」中申请授权，再在此核对两端的验证码。</p>'+body+
      '<div class="device-tools"><button class="base-button" data-act="phone">刷新设备列表</button><a class="base-button" href="/api/android.apk" download="知行工作站.apk">下载安卓安装包</a></div></div>';
  }
  function deviceRows(state){
    const rows=Array.isArray(state.devices)?state.devices:[];
    const groups=[['pending','等待确认'],['active','已授权'],['revoked','已撤销']];
    const last=state.lastPublished?String(state.lastPublished).slice(0,16).replace('T',' '):'尚无发布成功记录';
    return '<p class="device-publisher">发布端 · '+esc(state.publisher||'此电脑')+'</p><p class="device-publisher">上次成功上传 · '+esc(last)+'</p>'+
      (state.publishError?'<p role="status" class="edit-status">'+esc(state.publishError)+'</p>':'')+groups.map(([key,title])=>{
      const list=rows.filter(d=>d.state===key);
      if(!list.length)return '';
      return '<section><h3>'+title+'</h3>'+list.map(d=>{
        const button=key==='pending'?'<button type="button" class="base-button solid" data-act="device-confirm" data-id="'+esc(d.id)+'">核对并授权</button>'
          :key==='active'?'<button type="button" class="base-button" data-act="device-confirm" data-id="'+esc(d.id)+'">撤销授权</button>':'';
        return '<article class="device-row"><div><strong>'+esc(d.name||'安卓设备')+'</strong>'+
          (key==='pending'?'<p>验证码 <b class="device-code">'+esc(d.code)+'</b></p>':'')+
          (d.created?'<small>'+esc(String(d.created).slice(0,16).replace('T',' '))+'</small>':'')+'</div>'+button+'</article>';
      }).join('')+'</section>';
    }).join('')+(rows.length?'':'<p class="desk-empty">尚无设备。申请授权后，可在这里看到手机名称和验证码。</p>');
  }
  let deviceState=null;
  async function phonePanel(){
    const nonce=++deviceRequest;
    modal('设备与同步',deviceShell('<p role="status">正在读取设备列表…</p>'));
    const serial=modalSerial;
    try{
      const result=await api('/api/devices',{action:'list'});
      if(nonce!==deviceRequest || serial!==modalSerial || !el('dialog').open)return;
      deviceState=result;modal('设备与同步',deviceShell(deviceRows(result)));
    }catch(e){
      if(nonce===deviceRequest && serial===modalSerial && el('dialog').open)modal('设备与同步',deviceShell('<p role="status">设备列表暂不可用。'+esc(e.message)+'</p>'));
    }
  }
  function confirmDevice(button){
    const d=(deviceState?.devices||[]).find(x=>x.id===button.dataset.id);if(!d)return;
    const approve=d.state==='pending';
    modal(approve?'核对设备验证码':'撤销设备授权','<div class="device-settings"><h3>'+esc(d.name||'安卓设备')+'</h3>'+
      (approve?'<p>确认下面的验证码与这部手机屏幕上的一致。</p><p class="device-code strong">'+esc(d.code)+'</p>':'<p>这部手机将停止取得新的工作站资料，已下载的离线内容仍可阅读。</p>')+
      '<div class="device-tools"><button class="base-button" data-act="phone">返回</button><button class="base-button solid" data-act="device-apply" data-op="'+(approve?'approve':'revoke')+'" data-id="'+esc(d.id)+'">'+(approve?'验证码一致，授权':'确认撤销')+'</button></div></div>');
  }
  const actions={
    phone:phonePanel,
    'device-confirm':confirmDevice,
    'device-apply':async button=>{
      button.disabled=true;
      try{await api('/api/devices',{action:button.dataset.op,id:button.dataset.id});if(button.isConnected)await phonePanel();}
      finally{button.disabled=false;}
    },
    close,doc:b=>doc(b.dataset.path,b.dataset.fragment),source:b=>source(b.dataset.id),go:b=>go(b.dataset.page),
    project:b=>window.Projects.open(b.dataset.id),continue:b=>window.Projects.continue(b.dataset.id),
    manage:b=>window.Projects.manage(b.dataset.id),start:b=>window.Projects.start(b.dataset.id),
    'open-source':b=>api('/api/open',{target:b.dataset.id}).then(()=>toast('已请求打开本机原件。'))
  };
  document.addEventListener('click',async e=>{
    const b=e.target.closest('[data-act]');
    if(!b||!Object.hasOwn(actions,b.dataset.act)) return;
    e.preventDefault();
    try {await actions[b.dataset.act](b);} catch(err){toast(err.message);}
  });
  document.addEventListener('DOMContentLoaded',async ()=>{
    el('menu').innerHTML=icon('menu');
    const menu=el('menu');
    function closeMenu(restore){
      if(!document.body.classList.contains('nav-open'))return;
      document.body.classList.remove('nav-open');menu.setAttribute('aria-expanded','false');
      if(restore)menu.focus();
    }
    menu.onclick=()=>{
      if(document.body.classList.contains('nav-open')){closeMenu(true);return;}
      document.body.classList.add('nav-open');menu.setAttribute('aria-expanded','true');
      const link=el('nav').querySelector('[aria-current]');if(link)link.focus();
    };
    document.addEventListener('keydown',e=>{
      if(e.key==='Escape'&&!el('dialog').open){close();closeMenu(true);}
    });
    document.addEventListener('pointerdown',e=>{if(!e.target.closest('#rail,#menu'))closeMenu(false);});
    document.querySelector('.skip').onclick=e=>{
      e.preventDefault();const main=el('main');main.focus();main.scrollIntoView();
    };
    el('nav').addEventListener('click',e=>{if(e.target.closest('a'))closeMenu(false);});
    const updateButton=el('appUpdate');
    async function checkUpdate(manual){
      const current=manual?modalRequest():null;
      try{
        const info=await api('/api/software-update');
        updateButton.textContent=info.ready?'安装新版 '+info.latest:'软件更新';
        if(!current?.())return;
        const message=info.error|| (info.ready?'新版已获取并通过签名校验。':'当前已是最新版本。');
        modal('软件更新','<p>当前 Windows 版本 '+esc(info.installed)+'</p><p>'+esc(message)+'</p>'+
          (info.ready?'<button class="base-button solid" id="installVersion">重启并安装 '+esc(info.latest)+'</button>':''));
        const install=el('installVersion');
        if(install)install.onclick=async()=>{
          install.disabled=true;
          try{
            await api('/api/install-update',{});
            toast('正在切换到新版工作站。');
            for(let i=0;i<60;i++){
              await new Promise(resolve=>setTimeout(resolve,1000));
              try{const current=await api('/api/software-update');if(current.installedBuild>=info.build){location.reload();return;}}catch(ignored){}
            }
            toast('请重新打开工作站核对安装结果。');
          }catch(e){toast(e.message);install.disabled=false;}
        };
      }catch(e){if(current?.())toast(e.message);}
    }
    updateButton.onclick=()=>checkUpdate(true);checkUpdate(false);
    setInterval(()=>{if(!document.hidden)checkUpdate(false);},300000);
    el('refresh').innerHTML=icon('refresh')+'<span>刷新数据</span>';
    el('refresh').onclick=async ()=>{
      const btn=el('refresh'),label=btn.querySelector('span');
      btn.disabled=true;btn.setAttribute('aria-busy','true');label.textContent='正在刷新';
      try {
        const prev=stationItems.changes(state)[0];await reload(true);
        const changes=stationItems.changes(state),count=changes.filter(c=>c.seq>(prev?prev.seq:0) && inbox.attention(state,c)).length;
        toast(count?'已刷新 · '+count+' 条事项变化':'已刷新，事项没有新变化。');
      } catch(err){toast(err.message);} finally{btn.disabled=false;btn.removeAttribute('aria-busy');label.textContent='刷新数据';}
    };
    const dlg=el('dialog');
    dlg.addEventListener('cancel',e=>{e.preventDefault();close();});
    dlg.addEventListener('click',e=>{if(e.target===dlg){const r=dlg.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)close();}});
    window.addEventListener('hashchange',navigate);
    render();
    try{await reload();}catch(err){el('main').innerHTML='<p>暂时无法读取工作站。'+esc(err.message)+' 请点击上方的刷新数据。</p>';}
    document.addEventListener('visibilitychange',()=>{
      if(!document.hidden&&!el('dialog').open&&state&&Date.now()-Date.parse(state.checked)>120000) reload().catch(err=>toast(err.message));
    });
    setInterval(()=>{
      if (document.hidden || el('dialog').open || !state) return;
      const stamp=new Date(Date.now()+8*3600000).toISOString(),day=stamp.slice(0,10),clock=stamp.slice(11,16);
      if(state.today!==day){reload().catch(err=>toast(err.message));return;}
      if(page()==='home'){
        const next=stationItems.next(state,day,clock),key=next?(next.date+next.start+Number(next.date===day&&next.start<=clock)):'';
        if(el('main').querySelector('.desk-lead')?.dataset.next!==key)render();
      }
    },60000);
  });
})();
