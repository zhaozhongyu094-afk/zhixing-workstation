/* Shared by the desktop browser and the APK's offline page. */
(() => {
  "use strict";
  const svgNS = "http://www.w3.org/2000/svg";
  // User preference and effective rendering are separate. A temporary system
  // override never erases the chosen tier. Both hosts load this code locally.
  const reducedMotion=matchMedia("(prefers-reduced-motion: reduce)");
  const opaque=matchMedia("(prefers-reduced-transparency: reduce)");
  const contrast=matchMedia("(prefers-contrast: more), (forced-colors: active)");
  const appearanceKey="station-glass-appearance";
  let effective="static", animateGlass=false;
  const glassMode=()=>effective;
  const glassMotion=()=>animateGlass;
  function resolveGlass(preference,restrict,blur,lens){
    if(restrict || !blur || preference==="static")return "static";
    return preference==="light" || !lens ? "light" : "full";
  }
  function setupMaterial(){
    const root=document.documentElement;
    const select=document.getElementById("glassPreference");
    const status=document.querySelector("[data-glass-status]");
    const normalise=value=>["light","static"].includes(value)?value:"full";
    let preference="full",temporary=false;
    try{preference=normalise(localStorage.getItem(appearanceKey));}catch{temporary=true;}
    const blur=!!window.CSS?.supports("backdrop-filter","blur(1px)");
    // Some engines parse url() without painting it. Older Android WebViews
    // expose the Chrome token but omit UA Client Hints.
    const ua=window.navigator;
    const blink=ua?.userAgentData?.brands?.some(item=>item.brand==="Chromium") ||
      /(?:Chrome|Chromium)\//.test(ua?.userAgent||"");
    const lens=blur && blink && !!window.SVGFEDisplacementMapElement &&
      CSS.supports("backdrop-filter","url(#dock-rim)");
    function update(){
      const mode=resolveGlass(preference,opaque.matches||contrast.matches,blur,lens);
      // An opaque surface (by request or without filter support) does not
      // imply a motion restriction. Respect an explicit static tier separately.
      const motion=preference!=="static" && !contrast.matches && !reducedMotion.matches;
      const changed=effective!==mode || animateGlass!==motion;
      effective=mode;animateGlass=motion;
      root.dataset.glass=mode;
      root.dataset.glassMotion=motion?"on":"off";
      if(select)select.value=preference;
      if(status){
        const messages=[];
        if(mode!==preference){
          if(mode==="light")messages.push("当前环境使用轻量效果");
          else if(motion)messages.push(opaque.matches?"已按系统设置降低透明度，保留页面动效":"当前环境使用实色，保留页面动效");
          else messages.push("当前使用静态效果");
        }
        else if(!motion && mode!=="static")messages.push("已按系统设置减少动态效果");
        if(temporary)messages.push("仅本次生效");
        status.textContent=messages.join(" · ");
        status.hidden=!messages.length;
      }
      if(changed)window.dispatchEvent(new Event("stationglasschange"));
    }
    select?.addEventListener("change",()=>{
      preference=normalise(select.value);
      try{localStorage.setItem(appearanceKey,preference);temporary=false;}catch{temporary=true;}
      update();
    });
    window.addEventListener("storage",event=>{
      if(event.key===appearanceKey || event.key===null){
        preference=normalise(event.newValue);update();
      }
    });
    for(const media of [opaque,contrast,reducedMotion])media.addEventListener("change",update);
    update();
  }

  // Paint only the last pointer sample of a frame. Never capture a gesture,
  // request a screenshot, or keep a loop running when the pointer rests.
  function trackLight(){
    let target=null, frame=0, x=0, y=0;
    function reset(){
      if(frame)cancelAnimationFrame(frame);
      frame=0;
      if(target){
        target.style.removeProperty("--glass-x");
        target.style.removeProperty("--glass-y");
        target=null;
      }
    }
    function paint(){
      frame=0;
      if(!target?.isConnected || document.hidden)return reset();
      const rect=target.getBoundingClientRect();
      if(!rect.width || !rect.height)return reset();
      const percent=v=>Math.round(Math.max(0,Math.min(1,v))*100)+"%";
      target.style.setProperty("--glass-x",percent((x-rect.left)/rect.width));
      target.style.setProperty("--glass-y",percent((y-rect.top)/rect.height));
    }
    function point(event){
      if(!event.isPrimary || !glassMotion() || glassMode()!=="full" || document.hidden)return;
      const next=event.target.closest?.("[data-glass-light],.top-tools") || null;
      if(target!==next)reset();
      if(!next)return;
      target=next;x=event.clientX;y=event.clientY;
      if(!frame)frame=requestAnimationFrame(paint);
    }
    const watch={capture:true,passive:true};
    for(const type of ["pointerdown","pointermove"])document.addEventListener(type,point,watch);
    document.addEventListener("pointerout",e=>{
      if(target && !target.contains(e.relatedTarget))reset();
    },watch);
    for(const type of ["pointercancel","pointerup","keydown","visibilitychange"])
      document.addEventListener(type,reset,watch);
    window.addEventListener("blur",reset);
    window.addEventListener("stationglasschange",reset);
  }

  const svg = (name, attrs) => {
    const element = document.createElementNS(svgNS, name);
    Object.entries(attrs).forEach(([key, value]) => element.setAttribute(key, value));
    return element;
  };

  // Encode the normal of a rounded glass rim. Neutral pixels in the centre
  // leave the backdrop alone. Rebuild only when the physical shape changes.
  function lensMap(width, height, radius, density=1, profile="badge") {
    if(!Number.isFinite(width+height+radius+density) || width<=0 || height<=0 ||
       radius<=0 || density<=0 || width*height>2000000)return null;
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
        // Preserve the rounded ends and relax the straight runs. Use the
        // long axis of the control, leaving the separate text lens intact.
        if(bend && profile!=="badge"){
          const long=profile==="dock"?nx:ny;
          const along=long*long/(distance*distance);
          const flat=profile==="dock" ? .25 : .42;
          const weight=flat+(1-flat)*along;
          map.data[p]=128+(map.data[p]-128)*weight;
          map.data[p+1]=128+(map.data[p+1]-128)*weight;
        }
        map.data[p + 2] = 128;
        map.data[p + 3] = 255;
      }
    }
    ctx.putImageData(map, 0, 0);
    return canvas.toDataURL();
  }

  // Bind a single filter to a stable surface. Sliding the cursor never
  // regenerates its texture. Suspend the filter in both cheaper modes.
  function installRim(surface,reference,id,profile,className,strength){
    let image,shape="",pending=0;
    function refresh(){
      pending=0;
      if(glassMode()!=="full"){
        surface.classList.remove(className);
        return;
      }
      const w=reference.offsetWidth,h=reference.offsetHeight;
      if(!w || !h)return;
      const r=profile==="dock" ? Math.min(w,h)/2 :
        Math.min(w/2,h/2,parseFloat(getComputedStyle(surface).borderTopLeftRadius)||0);
      const next=[w,h,r].join("/");
      if(next!==shape){
        const map=lensMap(w,h,r,1,profile);
        if(!map){surface.classList.remove(className);return;}
        if(!image){
          const filter=svg("filter",{id,x:"0",y:"0",width:"100%",height:"100%","color-interpolation-filters":"sRGB"});
          image=svg("feImage",{preserveAspectRatio:"none",result:"normals"});
          filter.append(image,svg("feDisplacementMap",{in:"SourceGraphic",in2:"normals",
            scale:strength,xChannelSelector:"R",yChannelSelector:"G"}));
          const defs=svg("svg",{width:"0",height:"0","aria-hidden":"true",focusable:"false",class:"glass-defs"});
          defs.append(filter);document.body.appendChild(defs);
        }
        // Zero-sized SVG definitions need explicit CSS dimensions for feImage.
        image.setAttribute("width",w);
        image.setAttribute("height",h);
        image.setAttribute("href",map);
        shape=next;
      }
      surface.classList.add(className);
    }
    function schedule(){
      if(!pending)pending=requestAnimationFrame(refresh);
    }
    if(window.ResizeObserver)new ResizeObserver(schedule).observe(reference);
    else window.addEventListener("resize",schedule);
    window.addEventListener("stationglasschange",schedule);
    refresh();
  }

  // Home lens. Keep one scene (source and resting frame) across page rebuilds.
  const lensWidth=240, lensHeight=154;
  const fullZones=[1,.97,.93,.88,.81,.71,.54], lightZones=[1,.91,.72];
  let cachedLens=null;
  function courseScene(mode,density){
    if(cachedLens?.mode===mode && cachedLens.density===density)return cachedLens;
    const source=document.createElement("canvas"),rest=document.createElement("canvas");
    source.width=rest.width=lensWidth*density;
    source.height=rest.height=lensHeight*density;
    const ctx=source.getContext("2d"),still=rest.getContext("2d");
    if(!ctx || !still)return null;
    ctx.scale(density,density);
    const charcoal=ctx.createLinearGradient(0,0,lensWidth,lensHeight);
    charcoal.addColorStop(0,"#2b2926");charcoal.addColorStop(1,"#1b1917");
    ctx.fillStyle=charcoal;ctx.fillRect(0,0,lensWidth,lensHeight);
    // One cached set of interference contours. Typography is a separate HTML layer.
    for(let line=0;line<=78;line++){
      const t=line/78;
      ctx.beginPath();
      ctx.moveTo(-4,93+32*t);
      ctx.bezierCurveTo(58,78+38*t,69+19*t,12+117*t,111+42*t,10+94*t);
      ctx.bezierCurveTo(169+25*t,5+68*t,185,168-91*t,253,126-15*t);
      ctx.strokeStyle="rgba(240,236,227,"+(.13+.44*Math.pow(Math.cos(t*6.4),6))+")";
      ctx.lineWidth=.61;ctx.stroke();
    }
    const scene={source,rest,mode,density};
    drawCourseLens(still,scene,0,0);
    cachedLens=scene;
    return scene;
  }
  function drawCourseLens(ctx,{source,mode,density},dx,dy){
    const full=mode==="full";
    const x=153+dx,y=73+dy,rx=55,ry=45,angle=-.48;
    ctx.setTransform(density,0,0,density,0,0);
    ctx.drawImage(source,0,0,lensWidth,lensHeight);
    ctx.save();ctx.translate(x,y);ctx.rotate(angle);ctx.scale(rx,ry);
    ctx.shadowColor="#14120f42";ctx.shadowBlur=(full?11:5)*density;
    ctx.shadowOffsetX=-dx*.28*density;ctx.shadowOffsetY=(7-dy*.24)*density;
    ctx.fillStyle="#23211f";ctx.beginPath();ctx.arc(0,0,1,0,2*Math.PI);ctx.fill();
    ctx.restore();
    // Keep the central sample stable and concentrate extra samples at the bevel.
    for(const radius of full?fullZones:lightZones){
      const zoom=1.012+.07*Math.pow(radius,5);
      ctx.save();ctx.beginPath();ctx.ellipse(x,y,rx*radius,ry*radius,angle,0,2*Math.PI);ctx.clip();
      ctx.translate(x+4*radius,y-5*radius);ctx.scale(zoom,zoom);
      ctx.drawImage(source,-x,-y,lensWidth,lensHeight);ctx.restore();
    }
    ctx.save();ctx.translate(x,y);ctx.rotate(angle);ctx.scale(rx,ry);
    const rim=ctx.createRadialGradient(0,0,0,0,0,1);
    rim.addColorStop(0,"#e6e3d905");rim.addColorStop(.71,"#fffdf909");
    rim.addColorStop(.87,"#48454020");rim.addColorStop(.925,"#1e1d1b2e");
    rim.addColorStop(.968,"#d1ccc51c");rim.addColorStop(1,"#fffefc22");
    ctx.fillStyle=rim;ctx.beginPath();ctx.arc(0,0,1,0,2*Math.PI);ctx.fill();
    // The key light and the opposing reflected edge move over the surface, independently
    // of the refracted waves. Neither needs a second texture or an extra clip.
    const phase=4.32+dx*.043+dy*.028;
    const lx=Math.cos(phase),ly=Math.sin(phase);
    if(full){
      const sheen=ctx.createRadialGradient(lx*.75,ly*.75,0,lx*.75,ly*.75,.74);
      sheen.addColorStop(0,"#fcfaf415");sheen.addColorStop(.42,"#f9f5ee18");
      sheen.addColorStop(1,"#f5f1ea00");ctx.fillStyle=sheen;ctx.fill();
    }
    const edge=ctx.createLinearGradient(-lx,-ly,lx,ly);
    edge.addColorStop(0,"#fbf8f01d");edge.addColorStop(.2,"#f8f5ef00");
    edge.addColorStop(.65,"#ffffff00");edge.addColorStop(1,"#fffffe32");
    ctx.strokeStyle=edge;ctx.lineWidth=.041;ctx.beginPath();ctx.arc(0,0,.967,0,2*Math.PI);ctx.stroke();
    ctx.restore();
  }
  if(window.customElements)customElements.define("station-lens",class extends HTMLElement{
    connectedCallback(){
      if(this.events || !this.parentElement)return;
      const card=this.parentElement;
      this.events=new AbortController();
      const options={passive:true,signal:this.events.signal};
      let ctx=null,scene=null,x=0,y=0,point=null,lastFrame=0;
      const stop=()=>{
        cancelAnimationFrame(this.frame);this.frame=0;
        point=null;lastFrame=0;
      };
      const center=()=>{
        stop();
        if(ctx && (x || y) && !document.hidden)ctx.drawImage(scene.rest,0,0,lensWidth,lensHeight);
        x=y=0;
      };
      const sync=()=>{
        stop();x=y=0;
        const mode=glassMode();
        if(mode==="static"){
          cachedLens=ctx=scene=null;
          this.replaceChildren();
          return;
        }
        if(document.hidden)return;
        const max=mode==="full"?3:1.5;
        const density=Math.min(max,Math.max(1,Math.round((window.devicePixelRatio||1)*2)/2));
        const next=courseScene(mode,density);
        if(!next)return;
        if(!ctx){
          const canvas=document.createElement("canvas");
          ctx=canvas.getContext("2d");
          if(!ctx)return;
          this.append(canvas);
        }
        if(scene!==next){
          scene=next;
          ctx.canvas.width=scene.rest.width;ctx.canvas.height=scene.rest.height;
          ctx.setTransform(density,0,0,density,0,0);
        }
        ctx.drawImage(scene.rest,0,0,lensWidth,lensHeight);
      };
      const paint=time=>{
        this.frame=0;
        if(!ctx || document.hidden || !glassMotion())return;
        const oldX=x,oldY=y;
        if(point){
          const rect=card.getBoundingClientRect();
          if(!rect.width || !rect.height){center();return;}
          const relative=(v,min,size)=>Math.max(-.5,Math.min(.5,(v-min)/size-.5));
          x=20*relative(point.x,rect.left,rect.width);
          y=14*relative(point.y,rect.top,rect.height);
          point=null;
        }else{
          const dt=lastFrame?Math.min(time-lastFrame,64):16;
          const decay=Math.exp(-dt/34);
          x*=decay;y*=decay;
          if(Math.abs(x)+Math.abs(y)<.08){center();return;}
          this.frame=requestAnimationFrame(paint);
        }
        lastFrame=time;
        if(x!==oldX || y!==oldY)drawCourseLens(ctx,scene,x,y);
      };
      const move=e=>{
        if(!ctx || !e.isPrimary || document.hidden || !glassMotion())return;
        point={x:e.clientX,y:e.clientY};
        if(!this.frame)this.frame=requestAnimationFrame(paint);
      };
      const release=e=>{
        if(!ctx || !e.isPrimary || document.hidden || !glassMotion())return;
        point=null;lastFrame=0;
        if(!x && !y){stop();return;}
        if(!this.frame)this.frame=requestAnimationFrame(paint);
      };
      for(const type of ["pointermove","pointerdown"])card.addEventListener(type,move,options);
      for(const type of ["pointerleave","pointercancel","pointerup"])card.addEventListener(type,release,options);
      window.addEventListener("blur",center,options);
      window.addEventListener("stationglasschange",sync,options);
      document.addEventListener("visibilitychange",sync,options);
      sync();
    }
    disconnectedCallback(){
      this.events?.abort();this.events=null;
      cancelAnimationFrame(this.frame);this.frame=0;
      this.replaceChildren();
    }
  });
  // End home lens.

  function dockRim(nav){
    const tab=nav.querySelector("button");
    if(tab)installRim(nav,tab,"dock-rim","dock","optical-dock",17);
  }
  const railRim=panel=>installRim(panel,panel,"station-glass-rim","rail","refracts",20);
  window.stationGlass={railRim,dockRim,lensMap,mode:glassMode,motion:glassMotion};
  if(typeof document!=="undefined"){
    setupMaterial();
    trackLight();
  }
})();

/* Shared presentation of published items. Compatible with the offline Android WebView. */
(function () {
  "use strict";
  const labels={title:"名称",date:"日期",start:"开始",end:"结束",place:"地点",due:"截止日期",until:"可选日期",time:"时间",timing:"时间说明",next:"下一步",status:"状态",done:"完成状态",archived:"归档",kind:"类型",group:"分组",category:"类别",note:"说明",weeks:"周次",slot:"节次",teacher:"教师"};
  const domains={events:"课表",activities:"电科协",tasks:"个人待办",unscheduled:"待定安排"};
  function source(s, row){
    const original=s&&s.sources&&s.sources[row.source];
    return row.sourceLabel || (original && original.label) || "";
  }
  function lookup(s,domain,id){
    return s && Array.isArray(s[domain]) && s[domain].find(row=>row.id===id) || null;
  }
  const upcoming=(s,day,clock)=>window.stationAgenda.upcoming(s,day,clock);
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
  function mountRail(nav) {
    if (nav.querySelector(".glass-face")) return;
    const panel = document.createElement("span");
    panel.className = "glass-face";
    panel.setAttribute("aria-hidden", "true");
    const cursor = panel.cloneNode(false);
    cursor.className = "glass-cursor";
    nav.prepend(panel);
    const selected=()=>nav.querySelector('[aria-current="page"]');
    stationGlass.railRim(panel);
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
    window.addEventListener("stationglasschange",snap);
    window.addEventListener("blur",snap);
    function follow(control) {
      if(!control || cursor.parentNode===control)return;
      const animate=control===requestedControl && stationMotion.enabled() && cursor.animate;
      const previous=animate && cursor.isConnected && cursor.getBoundingClientRect();
      requestedControl=null;
      slide?.cancel();
      control.prepend(cursor);
      if(!previous?.width)return;
      const next=cursor.getBoundingClientRect();
      if(!next.width || !next.height)return;
      const dx=previous.left-next.left,dy=previous.top-next.top;
      const frames=[{transformOrigin:"top left",
        transform:"translate("+dx+"px,"+dy+"px) scale("+(previous.width/next.width)+","+(previous.height/next.height)+")"},
        {transformOrigin:"top left",transform:"none"}];
      slide=cursor.animate(frames,{duration:stationGlass.mode()==="full"?220:160,easing:"cubic-bezier(.23,1,.32,1)"});
    }
    const position=()=>follow(selected());
    new MutationObserver(position).observe(nav,{subtree:true,attributes:true,attributeFilter:["aria-current"]});
    position();
  }
  const pages = {
    home:['今日','home'],calendar:['课表与实验','calendar'],study:['学习中心','book'],
    knowledge:['知识库与同步','layers'],projects:['项目中心','folder'],club:['电科协工作台','users'],diary:['今日日记','pencil']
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
    moon:'<path d="M20.7 14.1A9 9 0 0 1 9.9 3.3 9 9 0 1 0 20.7 14.1Z"/>',
    sun:'<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',
    pencil:'<path d="M14 4H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-9M10 14l1-4 8-8 3 3-8 8Z"/>',
    side:'<rect x="2" y="3" width="20" height="18" rx="4"/><path d="M9 3v18"/>',
    devices:'<rect x="2" y="4" width="13" height="12" rx="2"/><path d="M5 20h7m-4-4v4"/><rect x="15" y="9" width="7" height="12" rx="2"/>',
    plus:'<path d="M5 12h14M12 5v14"/>',back:'<path d="M10 5l-7 7 7 7M3 12h18"/>',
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
    if (!response.ok) throw Object.assign(Error(value.error || '本机服务读取失败。'),{status:response.status});
    return value;
  }
  let toastSerial=0;
  function toast(message, option) {
    const notice=el('toast'),id=++toastSerial;
    notice.inert=false;
    function finish(){
      if(id!==toastSerial)return;
      clearTimeout(toastTimer);
      notice.classList.remove('on');notice.inert=true;
      const animations=notice.getAnimations?.()||[];
      Promise.allSettled(animations.map(a=>a.finished)).then(()=>{
        if(id!==toastSerial)return;
        if(notice.hasAttribute('popover') && notice.matches(':popover-open'))notice.hidePopover();
        notice.replaceChildren();
      });
    }
    function resume(){
      clearTimeout(toastTimer);
      if(!notice.inert)toastTimer=setTimeout(finish,option?8000:5500);
    }
    notice.onpointerenter=option?e=>{if(e.pointerType==="mouse")clearTimeout(toastTimer);}:null;
    notice.onfocusin=option?()=>clearTimeout(toastTimer):null;
    notice.onfocusout=notice.onpointerleave=option?resume:null;
    notice.textContent=message;
    const dlg=el('dialog');
    // Popovers outside an open modal are inert. Keep the undo button in its focus scope.
    const host=dlg.open?dlg:document.body;
    if(notice.parentNode!==host)host.append(notice);
    if(option?.action){
      const button=document.createElement('button');
      button.type='button';button.textContent=option.label;
      button.onclick=async ()=>{
        button.disabled=true;
        try{await option.action();if(button.isConnected)finish();}
        catch(error){toast(error.message)}
      };
      notice.append(button);
    }
    notice.classList.add('on');
    if (typeof notice.showPopover==='function') {
      notice.setAttribute('popover','manual');
      if (!notice.matches(':popover-open')) notice.showPopover();
    }
    resume();
  }
  // Keep the original, inert DOM nodes only for the life of a reading/search drill-down.
  // This preserves selection, query ordering and scroll without adding private text to URLs.
  const trail=[];
  let origin, originOffset, originNeighbors=[], dialogFocus, lastReading, keyboard=false;
  document.addEventListener('keydown',e=>{
    keyboard=true;
    if(exitingCourse){
      close();
      if(e.key==='Escape')e.preventDefault();
    }else stopCourseMotion();
  },true);
  document.addEventListener('pointerdown',()=>keyboard=false,true);
  document.addEventListener('focusin',e=>{if(el('dialogBody').contains(e.target))dialogFocus=e.target;});
  const focusItem=node=>node?.isConnected && node.focus({preventScroll:true});
  const wideCourse=matchMedia('(min-width:1180px)');
  let courseMotion=null, exitingCourse=false, composingCourse=false;
  function stopCourseMotion(){
    if(courseMotion)courseMotion.cancel();
    courseMotion=null;exitingCourse=false;
    el("dialogBody").inert=false;
  }
  function movingCourse(dlg,opening,from,onEnd){
    stopCourseMotion();
    const narrow=matchMedia('(max-width:620px)').matches;
    const away=narrow?'translateY('+(dlg.offsetHeight+20)+'px)':'translateX('+(dlg.offsetWidth+20)+'px)';
    const animation=dlg.animate([{transform:from||(opening?away:'none')},{transform:opening?'none':away}],
      {duration:opening?260:200,easing:'cubic-bezier(.32,.72,0,1)',fill:'both'});
    courseMotion=animation;exitingCourse=!opening;
    el("dialogBody").inert=!opening;
    animation.finished.then(()=>{
      if(courseMotion!==animation)return;
      stopCourseMotion();if(onEnd)onEnd();
    },()=>{});
  }
  function syncDialogMode(){
    const dlg=el('dialog');
    const docked=wideCourse.matches && Boolean(dlg.querySelector('.course-detail'));
    if(dlg.open && dlg.matches(':modal')!==docked)return;
    const focused=dlg.contains(document.activeElement)?document.activeElement:null;
    const top=dlg.scrollTop;
    if(dlg.open)dlg.close();
    if(docked)dlg.show();else dlg.showModal();
    focusItem(focused);dlg.scrollTop=top;
  }
  function reconcileCourseMode(){
    const dlg=el('dialog');
    if(!dlg.open || !dlg.querySelector('.course-detail') || composingCourse)return;
    if(exitingCourse){close();return;}
    stopCourseMotion();syncDialogMode();
  }
  wideCourse.addEventListener('change',reconcileCourseMode);
  window.addEventListener('stationglasschange',()=>{
    if(exitingCourse)close();
    else if(!stationGlass.motion())stopCourseMotion();
  });
  document.addEventListener('compositionstart',e=>{if(e.target.id==='courseMemo')composingCourse=true;});
  document.addEventListener('compositionend',()=>{
    if(composingCourse){composingCourse=false;queueMicrotask(reconcileCourseMode);}
  });
  const catalogHas=path=>state?.docs?.some(d=>d.path===path);
  const reading=()=>el('dialogBody').querySelector('article[data-note-path]');
  function readingPoint(article,preferred){
    const dlg=el('dialog'),edge=dlg.getBoundingClientRect().top;
    const blocks=[...article.children].filter(n=>!n.matches('details'));
    const direct=preferred&&article.contains(preferred)&&preferred.closest('.inline-link');
    const block=direct?blocks.find(n=>n.contains(direct)):blocks.find(n=>n.getBoundingClientRect().bottom>edge);
    if(!block)return {path:article.dataset.notePath,top:dlg.scrollTop};
    const index=blocks.indexOf(block);
    let heading=index;
    while(heading>=0&&!blocks[heading].hasAttribute('data-heading'))heading--;
    const label=blocks[heading]?.dataset.heading;
    const links=[...article.querySelectorAll('.inline-link')];
    return {path:article.dataset.notePath,heading:label,occurrence:label?blocks.slice(0,heading).filter(n=>n.dataset.heading===label).length:0,
      index:index-heading-1,top:dlg.scrollTop,offset:block.getBoundingClientRect().top-edge,
      link:direct?{path:direct.dataset.path,fragment:direct.dataset.fragment,
        occurrence:links.slice(0,links.indexOf(direct)).filter(n=>n.dataset.path===direct.dataset.path&&n.dataset.fragment===direct.dataset.fragment).length,
        offset:direct.getBoundingClientRect().top-edge}:null};
  }
  function rememberReading(preferred){
    const article=reading();
    if(!article||!catalogHas(article.dataset.notePath))return null;
    const point=readingPoint(article,preferred);
    lastReading=point;
    return point;
  }
  function restoreReading(article,point){
    const dlg=el('dialog');
    dlg.scrollTop=point.top;
    if(point.index==null)return;
    const blocks=[...article.children].filter(n=>!n.matches('details'));
    const heading=point.heading?blocks.filter(n=>n.dataset.heading===point.heading)[point.occurrence]:null;
    if(point.heading&&!heading)return;
    const link=point.link&&[...article.querySelectorAll('.inline-link')].filter(n=>n.dataset.path===point.link.path&&n.dataset.fragment===point.link.fragment)[point.link.occurrence];
    const node=link||blocks[blocks.indexOf(heading)+1+point.index]||heading;
    if(node)dlg.scrollTop+=node.getBoundingClientRect().top-dlg.getBoundingClientRect().top-(link?point.link.offset:point.offset);
    return link||heading;
  }
  function controlKey(node){
    const data=node.dataset;
    if(data.recordId)return '[data-record-id="'+CSS.escape(data.recordId)+'"]';
    if(data.path)return '[data-path="'+CSS.escape(data.path)+'"]';
    if(node.id)return '#'+CSS.escape(node.id);
    if(data.viewAction&&data.viewId!=null)return '[data-view-action="'+CSS.escape(data.viewAction)+'"][data-view-id="'+CSS.escape(data.viewId)+'"]';
    if(data.act&&data.id)return '[data-act="'+CSS.escape(data.act)+'"][data-id="'+CSS.escape(data.id)+'"]';
    return '';
  }
  function originControl(){
    if(!origin || origin.isConnected)return origin;
    const main=el('main'),selector=controlKey(origin);
    if(selector){
      const found=[...main.querySelectorAll(selector)];
      if(found.length)return found.find(b=>b.className===origin.className)||found[0];
      for(const key of originNeighbors){const neighbor=main.querySelector(key);if(neighbor)return neighbor;}
    }
    return main;
  }
  let dialogEntryTop=0;
  function revealDialogBody(direction){
    dialogEntryTop=el('dialog').scrollTop;
    stationMotion.scene(el('dialogBody'),direction,"reader");
  }
  function modal(title,html,{push=false}={}) {
    modalSerial++;
    const dlg=el('dialog'),body=el('dialogBody'),wasOpen=dlg.open;
    const wasCourse=Boolean(body.querySelector('.course-detail')),reversing=wasCourse && exitingCourse;
    const from=reversing?getComputedStyle(dlg).transform:null;
    const mainTrigger=el('main').contains(document.activeElement);
    const readerPoint=wasOpen?rememberReading(document.activeElement):null;
    if(!wasOpen || (wasCourse && mainTrigger && !push)){
      trail.length=0;origin=document.activeElement;
      originOffset=el('main').contains(origin)?origin.getBoundingClientRect().top:null;
      originNeighbors=[];
      if(originOffset!=null&&controlKey(origin)){
        const peers=[...el('main').querySelectorAll('button,a')].filter(n=>n.className===origin.className&&controlKey(n));
        const i=peers.indexOf(origin);
        if(i>=0)originNeighbors=[peers[i+1],peers[i-1]].filter(Boolean).map(controlKey);
      }
      dlg.toggleAttribute('data-animate',!keyboard);
    }else{
      if(push || body.querySelector('#commandField,.desk-changes,.change-detail')){
        trail.push({nodes:readerPoint?null:Array.from(body.childNodes),top:dlg.scrollTop,focus:readerPoint?null:body.contains(document.activeElement)?document.activeElement:dialogFocus,
          point:readerPoint,
          list:el('commandList')?.scrollTop||0});
        if(trail.length>16)trail.shift();
      }
    }
    el('dialogBack').hidden=trail.length===0;
    dialogFocus=null;
    body.innerHTML='<h2 id="dialogTitle">'+esc(title)+'</h2>'+html;
    if(el('dialogSearch'))el('dialogSearch').hidden=!!el('commandField');
    const course=Boolean(body.querySelector('.course-detail'));
    // A quick switch between courses keeps the current drawer and its in-flight position.
    if(!course || !wasCourse || reversing)stopCourseMotion();
    syncDialogMode();
    if(wasOpen)focusItem(dlg.querySelector('.dialogClose'));
    stationMotion.stopWithin(body);
    if(course && (!wasCourse || reversing) && !keyboard && stationGlass.motion() && dlg.animate){
      movingCourse(dlg,true,from);
    }else if(!wasOpen && !course && !el('commandField') && !keyboard && stationGlass.motion() && dlg.animate){
      const entry=dlg.animate([{transform:'translateY(8px)',opacity:.78},{transform:'none',opacity:1}],
        {duration:200,easing:'cubic-bezier(.23,1,.32,1)'});
      courseMotion=entry;
      entry.finished.then(()=>{if(courseMotion===entry)stopCourseMotion();},()=>{});
    }
    dlg.scrollTop=0;
    if(wasOpen && !courseMotion && !el("commandField"))revealDialogBody(push?1:0);
  }
  async function back(){
    if(!trail.length){close();return;}
    rememberReading();
    const serial=++modalSerial,previous=trail.pop(),body=el('dialogBody');
    stopCourseMotion();
    if(previous.point){
      try{
        const result=await readDocument(previous.point.path);
        if(serial!==modalSerial)return;
        body.innerHTML='<h2 id="dialogTitle">'+esc(result.title)+'</h2>'+readerBody(result);
      }catch{
        if(serial!==modalSerial)return;
        await back();toast('这份资料已不可用。');return;
      }
    }else body.replaceChildren(...previous.nodes);
    syncDialogMode();
    dialogFocus=null;
    el('dialogBack').hidden=trail.length===0;
    if(el('dialogSearch'))el('dialogSearch').hidden=!!el('commandField');
    el('dialog').scrollTop=previous.top;
    const anchor=previous.point&&restoreReading(reading(),previous.point);
    if(el('commandList'))el('commandList').scrollTop=previous.list;
    window.Views?.refreshCourse?.(state);
    focusItem(anchor|| (previous.focus?.isConnected?previous.focus:el('dialog').querySelector('.dialogClose')));
    if(el('commandField'))el('commandField').dispatchEvent(new Event('resume'));
    el('shared-note')?.dispatchEvent(new Event('resume'));
    body.querySelector('.course-note')?.dispatchEvent(new Event('resume'));
    if(!el('commandField'))revealDialogBody(-1);
  }
  function dismissDialog(){
    if(trail.length){back();return;}
    const dlg=el('dialog');
    if(!dlg.open || el("commandField") || keyboard || !stationGlass.motion() || !dlg.animate){close();return;}
    if(exitingCourse)return;
    modalSerial++;
    if(dlg.querySelector(".course-detail")){
      movingCourse(dlg,false,getComputedStyle(dlg).transform,close);
      return;
    }
    const style=getComputedStyle(dlg),first={transform:style.transform,opacity:style.opacity};
    stopCourseMotion();exitingCourse=true;el("dialogBody").inert=true;
    const exit=courseMotion=dlg.animate([first,{transform:"translateY(12px) scale(.98)",opacity:0}],
      {duration:160,easing:"cubic-bezier(.23,1,.32,1)",fill:"both"});
    exit.finished.then(()=>{if(courseMotion===exit)close();},()=>{});
  }
  function close() {
    rememberReading();
    stationMotion.stopWithin(el('dialog'));
    stopCourseMotion();composingCourse=false;
    modalSerial++;
    const dlg=el('dialog');
    trail.length=0;
    if(dlg.open){
      if(dlg.contains(el('toast'))){
        const notice=el('toast'),showing=typeof notice.showPopover==='function' && notice.matches(':popover-open');
        document.body.append(notice);
        if(showing && !notice.matches(':popover-open'))notice.showPopover();
      }
      dlg.close();
      if(page()==='home'&&lastReading)window.Views.refreshReading?.(state);
      const target=originControl();
      if(originOffset!=null&&target&&target!==el('main'))window.scrollBy(0,target.getBoundingClientRect().top-originOffset);
      focusItem(target);origin=null;dialogFocus=null;
    }
    el('dialogBody').replaceChildren();el('dialogBack').hidden=true;
  }
  function modalRequest(){
    const serial=++modalSerial;
    return ()=>serial===modalSerial;
  }
  const facets=new Map();
  function mountFilters(key,main){
    if(!['projects','study','club'].includes(key))return;
    const rows=[...main.querySelectorAll('[data-scope]')];
    const ids=[...new Set(rows.map(row=>row.dataset.scope))];
    if(ids.length<2)return;
    const labels={week:'近期安排',exam:'期末复习',work:'进度与记录',active:'当前项目',past:key==='club'?'历史通知':'历史项目'};
    const group=document.createElement('div');
    group.className='section-filters';group.setAttribute('role','group');group.setAttribute('aria-label','筛选'+pages[key][0]);
    const title=key==="study" && main.querySelector(".v-page-title h1");
    const original=title?.textContent;
    function select(id){
      facets.set(key,id);
      if(title){
        title.textContent=labels[id]||original;
        const sub=title.parentElement.querySelector("p");
        if(sub)sub.hidden=id==="exam";
      }
      for(const item of group.children)item.setAttribute('aria-pressed',String(item.dataset.filter===id));
      for(const row of rows){
        row.hidden=!!id&&row.dataset.scope!==id;
        if(id==='past'&&!row.hidden)row.open=true;
      }
    }
    for(const id of ['',...ids]){
      const b=document.createElement('button');
      b.textContent=id?(Object.hasOwn(labels,id)?labels[id]:id):'全部';
      b.dataset.filter=id;
      b.onclick=()=>{
        const old=facets.get(key);
        if(old===id)return;
        const order=["",...ids];
        const interrupted=stationMotion.frame(main,"filter");
        stationMotion.switchGroup(group,()=>select(id));
        stationMotion.scene(rows.filter(r=>!r.hidden),order.indexOf(id)-order.indexOf(old),"filter",false,interrupted);
      };
      group.append(b);
    }
    main.querySelector('.v-page-title,.pj-pagehead')?.after(group);
    select(ids.includes(facets.get(key))?facets.get(key):'');
  }
  function render() {
    const key=page();
    document.title=pages[key][0]+' · 知行工作站';
    el('crumb').textContent=pages[key][0];
    el('sectionIcon').innerHTML=icon(pages[key][1]);
    const nav=el('nav');
    if(!nav.querySelector('a')){
      nav.innerHTML=Object.entries(pages).map(([id,[name,symbol]])=>
        '<a title="'+name+'" aria-label="'+name+'" href="#'+id+'">'+icon(symbol)+'<span>'+labels[id]+'</span></a>'
      ).join('');
      mountRail(nav);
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
    const mark=same && !el('dialog').open && ['home','knowledge','projects','club','study'].includes(key)
      ? stationPosition.capture(main,64) : null;
    const oldControl=same && main.contains(focused) ? focused.closest('[data-view-action],[data-act],[data-filter]') : null;
    const opened=same ? new Set([...main.querySelectorAll('details[open]>summary')].map(s=>s.textContent)) : new Set();
    const scroll=same?main.querySelector('.tt-scroll')?.scrollLeft:0;
    main.dataset.page=key;
    main.innerHTML=key==='projects' ? window.Projects.page(state) : window.Views[key](state);
    if(searchVisit?.to===key){
      const link=document.createElement("button");
      link.type="button";link.className="v-link";link.id="backToSearch";
      link.textContent="‹ 返回搜索结果";link.onclick=resumeResults;
      main.firstElementChild.prepend(link);
    }
    mountFilters(key,main);
    window.Views.mountReviews(state,main);
    if(key==='knowledge' && !same)window.Views.resumeSearch();
    if(key==='calendar')window.Views.mountCalendar(state);
    for(const summary of main.querySelectorAll('details>summary')){
      if(opened.has(summary.textContent))summary.parentElement.open=true;
    }
    if(scroll && main.querySelector('.tt-scroll'))main.querySelector('.tt-scroll').scrollLeft=scroll;
    if(mark)restoreList(main,mark);
    if(oldControl){
      const attrs=oldControl.getAttributeNames().filter(k=>k.startsWith('data-') && k!=='data-revision');
      const selector=attrs.map(k=>'['+k+'="'+CSS.escape(oldControl.getAttribute(k))+'"]').join('');
      const label=oldControl.getAttribute('aria-label');
      const target=(label && main.querySelector('[aria-label="'+CSS.escape(label)+'"]')) || main.querySelector(selector);
      if(target?.disabled && oldControl.dataset.viewAction==='week')main.querySelector('.v-week-nav .v-link')?.focus({preventScroll:true});
      else target?.focus({preventScroll:true});
    }
    if(key==='diary')window.stationDiary.mount(el('main'),state.diaryAvailable?{preview:state.diaryPreview,show:date=>api('/api/diary/show',{date}),apply:op=>api('/api/diary/apply',op)}:null);
  }
  let searchVisit=null;
  function restoreVisit(visit){
    visit.resume();
    if(!el("commandField")||!visit.parents.length)return;
    // Editors remain attached to their original session. Reading entries only
    // contain positions, and are fetched again after checking the catalog.
    trail.push(...visit.parents.filter(entry=>!entry.point||catalogHas(entry.point.path)));
    if(trail.length){
      origin=visit.origin;originOffset=visit.offset;originNeighbors=visit.neighbors;
      el("dialogBack").hidden=false;
    }
  }
  function resumeResults(){
    if(!searchVisit||searchVisit.to!==page())return;
    if(searchVisit.from===page()){
      const visit=searchVisit;searchVisit=null;
      el("backToSearch")?.remove();restoreVisit(visit);
    }else location.hash=searchVisit.from;
  }
  function go(key,returnSearch) {
    if (!Object.hasOwn(pages,key)) return;
    searchVisit=typeof returnSearch==="function"?{
      from:page(),to:key,resume:returnSearch,parents:trail.splice(0),
      origin,offset:originOffset,neighbors:originNeighbors
    }:null;
    close();
    document.body.classList.remove('nav-open');
    el('menu').setAttribute('aria-expanded','false');
    if (key===page()) render(); else location.hash=key;
  }
  async function reconcileCatalog(){
    if(lastReading&&!catalogHas(lastReading.path))lastReading=null;
    for(const stack of [trail,searchVisit?.parents||[]]){
      for(let i=stack.length-1;i>=0;i--)if(stack[i].point&&!catalogHas(stack[i].point.path))stack.splice(i,1);
    }
    render();
    if(reading()&&!catalogHas(reading().dataset.notePath)){
      el('dialogBody').replaceChildren();
      await back();toast('这份资料已不可用。');
    }
    if(el('dialog').open)el('dialogBack').hidden=trail.length===0;
    el('commandField')?.dispatchEvent(new Event('catalogchange'));
  }
  let loadFailed=false;
  async function reload(force=false) {
    const serial=++reloadSerial;
    const next=await api(force?'/api/refresh':'/api/state',force?{}:undefined);
    if (serial===reloadSerial) {
      // Use the desktop projection for every screen. The publisher consumes its own snapshot.
      state=next.desktopDaily ? {...next,projects:next.desktopDaily.projects,activities:next.desktopDaily.activities} : next;
      loadFailed=false;
      inbox.observe(state);
      await reconcileCatalog();
      window.Views?.refreshCourse?.(state);
    }
    return state;
  }

  async function readDocument(path){
    if(!catalogHas(path))throw Error('这份资料已不可用，请返回目录重新定位。');
    const catalog=state.docs;
    let result;
    try{result=await api('/api/document?path='+encodeURIComponent(path));}
    catch(error){
      if(catalog===state.docs&&[400,403,404,410].includes(error.status)){
        state.docs=state.docs.filter(d=>d.path!==path);
        await reconcileCatalog();
        throw Error('这份资料已不可用，请返回目录重新定位。');
      }
      throw error;
    }
    if(result.path!==path||!catalogHas(path))throw Error('这份资料已不可用，请返回目录重新定位。');
    return result;
  }
  function readerBody(result){
    return '<div class="note-tools"><span>'+icon('file')+esc(result.path)+'</span><a class="base-button" href="'+esc(result.obsidian)+'">'+icon('external')+'在 Obsidian 打开</a></div><article class="noteReader" data-note-path="'+esc(result.path)+'">'+stationNotes.render(result.body,state.docs,result.path,true,result.title)+'</article>';
  }
  async function doc(path,fragment,resume=false) {
    path=String(path??'').replaceAll('\\','/').replace(/^\.\//,'');
    const active=el("dialogBody").querySelector("article[data-note-path]");
    if(el("dialog").open && active?.dataset.notePath===path && fragment){stationNotes.jump(active,fragment);return;}
    const serial=++modalSerial;
    let result;
    try {result=await readDocument(path);}
    catch(error){if(serial!==modalSerial)return;throw error;}
    if (serial!==modalSerial) return;
    const bookmark=resume&&lastReading?.path===path?lastReading:null;
    modal(result.title,readerBody(result),{push:true});
    if(fragment)stationNotes.jump(el("dialogBody").querySelector(".noteReader"),fragment);
    else if(bookmark)restoreReading(reading(),bookmark);
  }
  function source(id) {
    const ref=state.sources[id];
    if(!ref){toast('未找到已登记的来源。');return;}
    const action=ref.path ? '<button class="base-button solid" data-act="open-source" data-id="'+esc(id)+'">'+icon('external')+'打开本机原件</button>'
      :'<a class="base-button" href="/api/import-original?id='+encodeURIComponent(id)+'" target="_blank" rel="noopener">查看导入原文</a>';
    modal(ref.label,'<dl class="sourceInfo"><dt>核对状态</dt><dd>'+esc(ref.status)+'</dd><dt>核对日期</dt><dd>'+esc(ref.reviewed)+'</dd><dt>位置</dt><dd>'+esc(ref.locator)+'</dd>'+(ref.path?'<dt>原始文件</dt><dd><code>'+esc(ref.path)+'</code></dd>':'')+'</dl>'+action);
  }
  function restoreList(main,mark){
    stationPosition.restore(main,mark,row=>toast(row?'原条目已变化，已定位到相邻条目。':'原条目已移出当前列表。'));
  }
  const positions=new Map();
  if('scrollRestoration' in history)history.scrollRestoration='manual';
  function navigate() {
    const main=el('main'),key=page(),previous=main.dataset.page;
    const interrupted=stationMotion.frame(main,"page");
    stationMotion.stopWithin(main);
    if(previous)positions.set(previous,{mark:stationPosition.capture(main,64),x:main.querySelector('.tt-scroll')?.scrollLeft||0,
      open:[...main.querySelectorAll('details[open]>summary')].map(x=>x.textContent)});
    document.body.classList.remove('nav-open');el('menu').setAttribute('aria-expanded','false');
    close();render();
    const pos=positions.get(key);
    if(pos){
      for(const s of main.querySelectorAll('details>summary'))if(pos.open.includes(s.textContent))s.parentElement.open=true;
      const table=main.querySelector('.tt-scroll');if(table)table.scrollLeft=pos.x;
    }
    if(!main.contains(document.activeElement))main.focus({preventScroll:true});
    restoreList(main,pos?.mark);
    if(searchVisit && key!==searchVisit.to){
      const visit=searchVisit;searchVisit=null;
      if(previous===visit.to && key===visit.from){restoreVisit(visit);return;}
    }
    if(previous && previous!==key){
      const order=Object.keys(pages),direction=order.indexOf(key)-order.indexOf(previous);
      stationMotion.scene(el("crumb"),direction,"title",true);
      stationMotion.scene(main.firstElementChild,direction,"page",true,interrupted);
    }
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
  // The desktop host receives a Boolean only. Draft text stays in this window.
  function hasDrafts(){
    return Boolean(window.Views?.hasDrafts?.()||window.Projects?.hasDrafts?.()||window.stationDiary?.hasDrafts?.());
  }
  window.addEventListener("beforeunload",event=>{
    if(!hasDrafts())return;
    event.preventDefault();event.returnValue=true;
  });
  window.Work={hasDrafts,loadFailed:()=>loadFailed,esc,icon,dailyStamp,dailySource,modal,modalRequest,close,back,doc,source,go,render,api,reload,toast,inbox,state:()=>state,readingPath:()=>lastReading?.path,project:id=>window.Projects.open(id)};
  let deviceRequest=0;
  function deviceShell(body){
    return '<div class="device-settings"><p class="device-guide">在手机「设备」中申请授权，再在此核对两端的验证码。</p>'+body+
      '<div class="device-tools"><button class="base-button" data-act="phone">刷新设备列表</button><a class="base-button" href="/api/android.apk" download="知行工作站.apk">下载安卓安装包</a></div></div>';
  }
  function deviceRows(state){
    const rows=Array.isArray(state.devices)?state.devices:[];
    const groups=[['pending','等待确认'],['active','已授权'],['revoked','已撤销']];
    const last=state.lastPublished?String(state.lastPublished).slice(0,16).replace('T',' '):'尚无发布成功记录';
    return '<p class="device-publisher">发布端 · '+esc(state.publisher||'此电脑')+'</p><p class="device-publisher">上次成功上传 · '+esc(last)+'</p><p>已授权设备可读取电脑发布的共享资料。手机接收时间暂无回执。</p>'+
      (state.publishError?'<p role="status" class="edit-status">'+esc(state.publishError)+'</p>':'')+groups.map(([key,title])=>{
      const list=rows.filter(d=>d.state===key);
      if(!list.length)return '';
      return '<section><h3>'+title+'</h3>'+list.map(d=>{
        const button=key==='pending'?'<button type="button" class="base-button solid" data-act="device-confirm" data-id="'+esc(d.id)+'">核对并授权</button>'
          :key==='active'?'<button type="button" class="base-button" data-act="device-confirm" data-id="'+esc(d.id)+'">撤销授权</button>':'';
        return '<article class="device-row"><div><strong>'+esc(d.name||'安卓设备')+'</strong><small>设备编号尾号 · '+esc(d.id.slice(-8))+'</small>'+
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
    const d=(deviceState?.devices||[]).find(x=>x.id===button.dataset.id);if(!d||!['pending','active'].includes(d.state))return;
    const approve=d.state==='pending';
    modal(approve?'核对设备验证码':'撤销设备授权','<div class="device-settings"><h3>'+esc(d.name||'安卓设备')+'</h3><p>设备编号尾号 · '+esc(d.id.slice(-8))+'</p>'+
      (approve?'<p>确认下面的验证码与这部手机屏幕上的一致。</p><p class="device-code strong">'+esc(d.code)+'</p>':'<p>同步服务将拒绝新请求。新版手机收到撤销状态后会隐藏受限资料。离线文件仍留在设备上，个人本地记录保留。</p>')+
      '<div class="device-tools"><button class="base-button" data-act="back">取消</button><button class="base-button solid" data-act="device-apply" data-op="'+(approve?'approve':'revoke')+'" data-id="'+esc(d.id)+'">'+(approve?'验证码一致，授权':'确认撤销')+'</button></div></div>',{push:true});
  }
  const actions={
    phone:phonePanel,
    'device-confirm':confirmDevice,
    'device-apply':async button=>{
      if(button.disabled)return;
      button.disabled=true;
      try{
        const state=await api('/api/devices',{action:button.dataset.op,id:button.dataset.id});
        if(!button.isConnected)return;
        await back();deviceState=state;
        modal('设备与同步',deviceShell(deviceRows(state)));
      }
      finally{button.disabled=false;}
    },
    close:dismissDialog,back,doc:b=>doc(b.dataset.path,b.dataset.fragment,b.hasAttribute('data-resume')),source:b=>source(b.dataset.id),go:b=>go(b.dataset.page),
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
      if(e.key!=='Escape'||e.defaultPrevented||e.isComposing||e.keyCode===229)return;
      // Repeated Escape can trigger a non-cancelable native CloseWatcher request.
      // Resolve one layer per physical key press before the browser dismisses the dialog.
      if(el('dialog').open){
        e.preventDefault();
        if(!e.repeat)back();
      }else if(document.body.classList.contains("nav-open")){
        e.preventDefault();closeMenu(true);
      }else if(searchVisit && !e.repeat && !e.target.closest("input,textarea,select,[contenteditable]")){
        e.preventDefault();resumeResults();
      }else close();
    });
    document.addEventListener('pointerdown',e=>{if(!e.target.closest('#rail,#menu'))closeMenu(false);});
    document.querySelector('.skip').onclick=e=>{
      e.preventDefault();const main=el('main');main.focus();main.scrollIntoView();
    };
    el('nav').addEventListener('click',e=>{
      const a=e.target.closest('a');if(!a)return;
      if(a.hash!=='#'+page()&&!e.metaKey&&!e.ctrlKey)searchVisit=null;
      closeMenu(false);
      if(a.hash==='#'+page()&&!e.metaKey&&!e.ctrlKey){e.preventDefault();window.scrollTo(0,0);}
    });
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
    el('dialogBack').onclick=back;
    // Keep restored anchors still when reading starts before a transition ends.
    dlg.addEventListener('scroll',()=>{
      if(dlg.scrollTop!==dialogEntryTop && reading())stationMotion.stopWithin(el("dialogBody"));
    },{passive:true});
    dlg.addEventListener('cancel',e=>{if(e.cancelable){e.preventDefault();back();}else close();});
    dlg.addEventListener('click',e=>{if(e.target===dlg){const r=dlg.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dismissDialog();}});
    window.addEventListener('hashchange',navigate);
    render();
    try{await reload();}catch(err){
      el('main').innerHTML='<p>暂时无法读取工作站。'+esc(err.message)+' 请在侧栏选择刷新数据。</p>';
      loadFailed=true;
      el('commandField')?.dispatchEvent(new Event('catalogerror'));
    }
    document.addEventListener('visibilitychange',()=>{
      if(!document.hidden&&!el('dialog').open&&state&&Date.now()-Date.parse(state.checked)>120000) reload().catch(err=>toast(err.message));
    });
    setInterval(()=>{
      if (document.hidden || el('dialog').open || !state) return;
      const stamp=new Date(Date.now()+8*3600000).toISOString(),day=stamp.slice(0,10),clock=stamp.slice(11,16);
      if(state.today!==day){reload().catch(err=>toast(err.message));return;}
      if(page()==='home'){
        const key=stationAgenda.timeKey(state,day,clock);
        if(el('main').querySelector('.desk-lead')?.dataset.next!==key)render();
      }
    },60000);
  });
})();
