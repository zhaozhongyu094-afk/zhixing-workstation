"""Run Chromium touch regression checks against the offline page extracted from a built APK.

Requires Python Playwright and Pillow, plus a Chromium browser.
"""
import argparse,io,json,zipfile
from statistics import median
from pathlib import Path
from datetime import datetime,timezone,timedelta
from PIL import Image,ImageChops
from playwright.sync_api import sync_playwright

parser=argparse.ArgumentParser(description=__doc__)
parser.add_argument("apk",type=Path)
parser.add_argument("--browser",type=Path,help="Browser executable (defaults to the installed Microsoft Edge channel)")
parser.add_argument("--preview",type=Path,help="Optional original 780 × 1600 PNG of the synthetic touch viewport")
parser.add_argument("--optics-dir",type=Path,help="Save the same badge frame with and without refraction as native PNGs")
parser.add_argument("--compare-scroll",type=Path,metavar="BASE_APK",help="Only benchmark the two offline home pages. Alternate three 20-second runs per build.")
parser.add_argument("--timings",type=Path,help="Save per-frame benchmark samples and compositor observations as JSON.")
args=parser.parse_args()
apk=args.apk
with zipfile.ZipFile(apk) as z: html=z.read('assets/dashboard.html')
fixed=datetime(2026,11,30,0,15,tzinfo=timezone.utc)
events=[]
for i in range(15):
    hour=9+i//2
    events.append(dict(id='test-'+str(i),date='2026-11-30',title='电路实验 · 一阶电路的响应' if i==0 else '数字电路练习 '+str(i),
        start=f'{hour:02}:00',end=f'{hour:02}:45',place='实验楼 B205',kind='电路实验' if i==0 else '理论课',status='已核对',sourceLabel='已确认课表'))
task=dict(id='t',title='整理预习记录',done=False,due='2026-12-01')
snapshot=dict(captured=fixed.isoformat(),fromDate='2026-11-09',semester='2026-09-07',periodTimes=[['08:00','08:45'],['09:00','09:45'],['10:00','10:45']],
    events=events,tasks=[task],activities=[dict(id='notice',title='报名材料提交',category='成员提交截止',date='2026-12-01',group='培训',time='17:00',status='已确认')],projects=[dict(id='p',name='水声项目',phase='进行中',description='信号测量',next='检查样本')],
    changes=[],journalHead=0,journalReceived=0,unscheduled=[],plan={},wikiCatalog=[])
docs=[dict(path='wiki/测试.md',title='电路读书笔记',updated='2026-11-30',summary='实验前复习')]
notes=[dict(id=i+1,title='实验记录 '+str(i),itemId='test-0',itemDomain='events',done=False) for i in range(17)]
bridges='window.StationWiki={catalog:()=>'+json.dumps(json.dumps(docs,ensure_ascii=False),ensure_ascii=False)+',matches:()=>\'[]\',body:()=>("关于电路的实验记录与自测方法。\\n\\n").repeat(170),commit:()=>"12345678"};'
bridges+='window.StationNotebook={read:()=>localStorage.qaBook||'+json.dumps(json.dumps(dict(items=notes)),ensure_ascii=False)+',save:s=>{localStorage.qaBook=s;return true}};'
with sync_playwright() as api:
 browser_args={"executable_path":str(args.browser)} if args.browser else {"channel":"msedge"}
 browser=api.chromium.launch(**browser_args,headless=True,args=['--no-proxy-server'])
 def mobile():
    return browser.new_context(viewport={'width':390,'height':800},device_scale_factor=2,is_mobile=True,has_touch=True)
 def material_media(cdp, motion='no-preference', transparency='no-preference'):
    cdp.send('Emulation.setEmulatedMedia',{'features':[
        {'name':'prefers-reduced-transparency','value':transparency},
        {'name':'prefers-reduced-motion','value':motion},
        {'name':'prefers-contrast','value':'no-preference'},
        {'name':'forced-colors','value':'none'}]})
 if args.compare_scroll:
    # rAF intervals in a simulated viewport are a comparison aid, not phone GPU telemetry.
    with zipfile.ZipFile(args.compare_scroll) as archive:
        baseline=archive.read('assets/dashboard.html')
    measurements=[]
    for run in range(3):
        for label,body in [('base',baseline),('candidate',html)]:
            context=mobile()
            page=context.new_page()
            devtools=context.new_cdp_session(page)
            material_media(devtools)
            paints=[]
            devtools.on('LayerTree.layerPainted',lambda info:paints.append(info['layerId']))
            devtools.send("LayerTree.enable")
            page.add_init_script(bridges)
            page.route('**/*',lambda route:route.fulfill(content_type='text/html; charset=utf-8',body=body)
                       if route.request.url=='https://app.invalid/' else route.abort())
            # Pin only the course date. Keep the native rAF clock and performance timers.
            page.add_init_script(f"Date.now=()=>{int(fixed.timestamp()*1000)}")
            page.goto('https://app.invalid/')
            page.evaluate('(s)=>window.showData(s)',json.dumps(snapshot,ensure_ascii=False))
            page.locator('.hero-record').wait_for()
            page.wait_for_timeout(650)
            paints.clear()
            page.wait_for_timeout(1200)
            idle_paints=len(paints)
            timing=page.evaluate("""async ()=>{
                const travel=Math.min(650,document.documentElement.scrollHeight-innerHeight);
                if(travel<150)throw Error("Home fixture cannot scroll");
                const gaps=[],longTasks=[];
                const observer=new PerformanceObserver(list=>longTasks.push(...list.getEntries().map(e=>e.duration)));
                observer.observe({type:'longtask'});
                let start,previous;
                await new Promise(resolve=>{
                    function frame(t){
                        if(start===undefined)start=t;
                        if(previous!==undefined)gaps.push(t-previous);
                        previous=t;
                        const ms=t-start;
                        scrollTo(0,travel*(1-Math.cos(Math.PI*ms/2000))/2);
                        if(ms<20000)requestAnimationFrame(frame);else resolve();
                    }
                    requestAnimationFrame(frame);
                });
                longTasks.push(...observer.takeRecords().map(e=>e.duration));
                observer.disconnect();
                const sorted=[...gaps].sort((a,b)=>a-b);
                return {travel,mode:document.documentElement.dataset.glass||"original",
                    samples:gaps.length,longTasks_ms:longTasks,intervals:gaps.map(t=>+t.toFixed(2)),p95_ms:+sorted[Math.ceil(gaps.length*.95)-1].toFixed(2),
                    over_25ms:gaps.filter(x=>x>25).length};
            }""")
            if label=="candidate":assert timing["mode"]=="full",timing
            timing.update(run=run+1,build=label,idlePaintsIn1200ms=idle_paints)
            measurements.append(timing)
            print({key:value for key,value in timing.items() if key not in ('intervals','longTasks_ms')},
                  'longTasks',len(timing['longTasks_ms']),flush=True)
            context.close()
    if args.timings:
        args.timings.write_text(json.dumps(measurements),encoding='utf8')
    medians={name:median(row['p95_ms'] for row in measurements if row['build']==name)
             for name in ('base','candidate')}
    print("Median P95 milliseconds",medians,flush=True)
    browser.close()
    raise SystemExit(0)
 context=mobile()
 page=context.new_page();page.set_default_timeout(4200)
 errors=[];page.on("pageerror",lambda error:errors.append(str(error)))
 page.add_init_script(bridges)
 page.route('https://app.invalid/**',lambda route:route.fulfill(status=200,content_type='text/html; charset=utf-8',body=html))
 page.clock.set_fixed_time(fixed)
 page.goto('https://app.invalid/');page.evaluate('(s)=>window.showData(s)',json.dumps(snapshot,ensure_ascii=False))
 cdp=context.new_cdp_session(page)
 material_media(cdp,transparency="reduce")
 page.wait_for_selector('html[data-glass="static"]',state="attached")
 material_media(cdp)
 page.wait_for_selector('html[data-glass="full"]',state="attached")
 def until(script):
    for _ in range(70):
        if page.evaluate(script):return
        page.wait_for_timeout(40)
    raise AssertionError(script)
 def css(sel,prop): return page.locator(sel).first.evaluate('(e,p)=>getComputedStyle(e).getPropertyValue(p)',prop)
 def tapxy(x,y):
    cdp.send('Input.dispatchTouchEvent',{'type':'touchStart','touchPoints':[{'x':x,'y':y}]})
    cdp.send('Input.dispatchTouchEvent',{'type':'touchEnd','touchPoints':[]})
 def frames():page.evaluate('()=>new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok)))')
 def scroll(y):page.evaluate('y=>window.scrollTo(0,y)',y);frames()
 def state(name):return page.locator('html').evaluate('(e,n)=>e.classList.contains(n)',name)
 def showbar():
    scroll(0)
    until("getComputedStyle(document.querySelector('nav')).visibility==='visible'")
 def tab(name):
    showbar();page.get_by_role("navigation").get_by_role("button",name=name,exact=True).tap()
 def open_fixture_note():
    root=page.locator('.wiki-list [data-folder="wiki"]')
    if root.count():root.tap()
    page.locator('.wiki-list [data-path]').first.tap()
    page.locator('.noteReader p').first.wait_for(state='visible')
 def colors():
    return page.evaluate("""()=>Array.from(new Set(Array.from(document.querySelectorAll('button,a[href],summary,input,textarea,nav,select,dialog')).map(e=>getComputedStyle(e).webkitTapHighlightColor)))""")
 print('APK',apk.name,'hero default tap color:',css('.hero-record','-webkit-tap-highlight-color'),'all colors:',colors(),flush=True)
 assert colors()==['rgba(0, 0, 0, 0)']
 page.evaluate("window.stationChrome.nativeState('日程与事项已是最新 · Wiki 已是最新','',false,false)")
 # Sample identical flat pixels across the first rendered modal and its settled state.
 # Padding pixels from the sheet and backdrop detect a flash independent of text anti-aliasing.
 def picture():return Image.open(io.BytesIO(page.screenshot(scale='device',type='png'))).convert('RGB')
 def compare_sheet():
    a=picture();page.wait_for_timeout(210);b=picture()
    box=page.locator('.sheet-panel').bounding_box();ratio=page.evaluate('devicePixelRatio')
    assert a.size==b.size==(780,1600)
    # These points stay inside the panel's side padding during its short entrance.
    # The backdrop deliberately fades; probe it separately after it settles.
    for x,y in [(7,box['y']+60),(10,box['y']+85),(381,box['y']+64)]:
        pt=(round(x*ratio),round(y*ratio))
        assert max(abs(u-v) for u,v in zip(a.getpixel(pt),b.getpixel(pt)))<=3,(pt,a.getpixel(pt),b.getpixel(pt))
    page.wait_for_timeout(100);settled=picture()
    pt=(round(20*ratio),round(max(3,box['y']-22)*ratio))
    assert max(abs(u-v) for u,v in zip(settled.getpixel(pt),b.getpixel(pt)))<=3
 # Freeze the glyphs at the same phase. Compare real rendered pixels inside the lens.
 page.evaluate("stationChrome.nativeState('已同步','',true,false)")
 badge=page.get_by_role('button',name='有新版',exact=True)
 badge.wait_for()
 until("document.querySelector('#chrome-notice').classList.contains('optical-badge')")
 assert css('.glass-join','pointer-events')=='none' and css('.glass-join','display')=='block'
 track=badge.locator('.badge-track')
 track.evaluate("e=>{const a=e.getAnimations()[0];a.pause();a.currentTime=650;}")
 frames()
 lens_png=badge.screenshot(type='png',scale='device')
 badge.evaluate("e=>e.classList.remove('optical-badge')")
 frames()
 flat_png=badge.screenshot(type='png',scale='device')
 badge.evaluate("e=>e.classList.add('optical-badge')")
 lens,flat=[Image.open(io.BytesIO(raw)).convert('RGB') for raw in (lens_png,flat_png)]
 box=badge.bounding_box();ratio=page.evaluate('devicePixelRatio')
 assert lens.size==flat.size and abs(lens.width-box['width']*ratio)<=2 and abs(lens.height-box['height']*ratio)<=2,(lens.size,flat.size,box)
 print('Badge original px:',lens.size,flush=True)
 diff=ImageChops.difference(lens,flat)
 def changed_pixels(box):
    crop=diff.crop(box)
    return sum(max(pixel)>12 for pixel in (crop.getpixel((x,y)) for x in range(crop.width) for y in range(crop.height)))
 edges=changed_pixels((0,18,26,70))+changed_pixels((118,18,144,70))
 center=changed_pixels((52,32,92,56))
 assert edges>8 and center<=2,(edges,center)
 print('Badge refraction: edge and center changed pixels',edges,center,flush=True)
 if args.optics_dir:
    args.optics_dir.mkdir(parents=True,exist_ok=True)
    for name,raw in [('徽标折射开启.png',lens_png),('徽标折射关闭.png',flat_png)]:
        (args.optics_dir/name).write_bytes(raw)
 material_media(cdp,motion='reduce')
 assert track.evaluate("e=>getComputedStyle(e).animationName==='none'")
 material_media(cdp)
 page.evaluate("stationChrome.nativeState('已同步','',false,false)")
 # A sharp, synthetic underlay makes distortion of the actual content measurable.
 dock=page.locator('nav')
 until("document.querySelector('nav').classList.contains('optical-dock')")
 page.evaluate("""()=>{const stripes=document.createElement('div');stripes.id='qa-optical-underlay';
   stripes.style.cssText='position:fixed;bottom:0;left:0;right:0;height:90px;z-index:2;pointer-events:none;background:repeating-linear-gradient(50deg,#183e59 0px 4px,#c3ebe0 4px 9px)';
   document.body.append(stripes)}""")
 frames()
 def crop_dock():
    return Image.open(io.BytesIO(page.locator('.dock-lens').screenshot(type='png',scale='device'))).convert('RGB')
 active=crop_dock()
 dock.evaluate("e=>e.classList.remove('optical-dock')");frames()
 plain=crop_dock()
 delta=ImageChops.difference(active,plain)
 peak=max(channel[1] for channel in delta.getextrema())
 assert peak>12,peak
 print('Dock optical A/B, peak RGB difference:',peak,flush=True)
 dock.evaluate("e=>e.classList.add('optical-dock')")
 page.evaluate("document.getElementById('qa-optical-underlay').remove()")
 # The button itself must own both the painted card and the entire click target.
 assert page.locator('button.feature.hero-record').count()==1
 assert page.locator('nav .glass-face,nav .glass-cursor,[data-glass-nav]').count()==0
 def inside(button,fx,fy):
    b=button.bounding_box()
    x,y=b['x']+fx*b['width'],b['y']+fy*b['height']
    assert button.evaluate("(e,xy)=>e.contains(document.elementFromPoint(xy[0],xy[1]))",[x,y])
    return x,y
 def dismiss():page.get_by_role('button',name='关闭',exact=True).tap();until("!document.querySelector('dialog').open")
 hero=page.locator('.hero-record')
 for fx,fy in [(.012,.5),(.988,.5),(.5,.024),(.5,.976)]:
    tapxy(*inside(hero,fx,fy));until("document.querySelector('dialog').open");dismiss()
 bounds=hero.bounding_box();tapxy(bounds['x']-3,bounds['y']+bounds['height']/2)
 assert not page.locator('dialog').is_visible()
 homebtn=page.get_by_role('navigation').get_by_role('button',name='今日',exact=True)
 other=page.get_by_role('navigation').get_by_role('button',name='课表',exact=True)
 b1=homebtn.bounding_box();b2=other.bounding_box();midY=b1['y']+b1['height']/2
 tapxy((b1['x']+b1['width']+b2['x'])/2,midY)
 assert homebtn.get_attribute('aria-pressed')=='true'
 def finger(kind,x=None,y=None):
    points=[] if x is None else [{'x':x,'y':y}]
    cdp.send('Input.dispatchTouchEvent',{'type':kind,'touchPoints':points})
 def active():
    return dock.locator('button[aria-pressed=true]').inner_text()
 def swipe(start,end,finish='touchEnd',reverse=False,outside=False):
    a=start.bounding_box();b=end.bounding_box()
    x=a['x']+a['width']/2;target=b['x']+b['width']/2;y=a['y']+a['height']/2
    finger('touchStart',x,y)
    for fraction in [.25,.55,.8,1]:finger('touchMove',x+(target-x)*fraction,y)
    if reverse:finger('touchMove',x,y)
    if outside:finger('touchMove',target,a['y']-18)
    finger(finish)
 start=b1['x']+12
 finger('touchStart',start,midY)
 for fraction in [.3,.6,.9,1.]:
    x=start+(b2['x']-b1['x'])*fraction
    finger('touchMove',x,midY);frames()
    actual=page.locator('.dock-lens').evaluate("e=>new DOMMatrix(getComputedStyle(e).transform).m41")
    assert abs(actual-(x-start))<1.1,(actual,x-start)
    assert active()=='今日','Preview must not navigate until release'
 finger('touchEnd')
 assert active()=='课表'
 page.wait_for_timeout(240)
 swipe(other,homebtn,reverse=True);assert active()=='课表'
 swipe(other,homebtn,finish='touchCancel');assert active()=='课表'
 swipe(other,homebtn,outside=True);assert active()=='课表'
 for mode in ['static','light','full']:
    page.evaluate("mode=>{const s=document.querySelector('#glassPreference');s.value=mode;s.dispatchEvent(new Event('change'))}",mode)
    swipe(other,homebtn);assert active()=='今日',mode
    swipe(homebtn,other);assert active()=='课表',mode
 material_media(cdp,motion='reduce')
 swipe(other,homebtn);assert active()=='今日'
 material_media(cdp)
 # A vertical start belongs to the document, even if the finger then crosses another tab.
 finger('touchStart',start,midY);finger('touchMove',start,midY-14)
 finger('touchMove',b2['x']+12,midY-16);finger('touchEnd')
 assert active()=='今日'
 assert page.locator('.chrome-context h1').inner_text()=='今日'
 other.focus();page.keyboard.press('Enter');assert active()=='课表'
 assert page.locator('.chrome-context h1').inner_text()=='周课表'
 print('Dock: 1:1 tracking, single release selection, reversal, cancellation, outside, vertical, three tiers, reduced motion and keyboard passed',flush=True)
 for location,selector in [('今日','.hero-record'),('课表','.tt-card')]:
    tab(location)
    for i in range(24):
        b=page.locator(selector).first;b.evaluate("e=>e.scrollIntoView({block:'center',inline:'nearest'})");frames();before=page.evaluate('window.scrollY')
        tapxy(*inside(b,.08 if i%2==0 else .92,.5))
        assert page.locator('dialog').is_visible() and state('sheet-open')
        assert css('nav','visibility')=='hidden'
        assert page.evaluate("""()=>{let s=document.querySelector('.sheet-panel'),r=s.getBoundingClientRect();return s.contains(document.elementFromPoint(r.left+r.width/2,r.top+30))}""")
        if i<2:compare_sheet()
        if i%3==0:
            # Tap outside the entire entrance path, including the following frame.
            box=page.locator('.sheet-panel').bounding_box();tapxy(11,max(2,box['y']-40))
        elif i%3==1:page.get_by_role('button',name='关闭',exact=True).tap()
        else:page.keyboard.press('Escape')
        until("!document.querySelector('dialog').open && !document.documentElement.classList.contains('sheet-open')")
        assert abs(page.evaluate('window.scrollY')-before)<3
    print(location,'24 touch open/close cycles; sheet hit-test, flat pixel probes, scroll/focus restoration passed',flush=True)
 # Touch the trailing edge early in each direction. A moving row must not
 # slide away between pointerdown and pointerup, even on a short human tap.
 for _ in range(6):
    for domain,selector,side,title in [('事项','.task',.97,'整理预习记录'),('今日','.entry',.03,'电路实验 · 一阶电路的响应')]:
        tab(domain)
        row=page.locator(selector).first
        row.evaluate("e=>e.scrollIntoView({block:'center'})");frames()
        x,y=inside(row,side,.56)
        finger('touchStart',x,y);page.wait_for_timeout(55);finger('touchEnd')
        until("document.querySelector('dialog').open")
        assert page.locator('#sheetTitle').inner_text()==title
        page.evaluate("closeStationSheet(false)")
 print('12 mid-transition edge taps reached their intended rows in both directions',flush=True)
 # Both sides of single-action rows and the border inside the real modal panel.
 for domain,selector,title in [('今日','.entry','电路实验 · 一阶电路的响应'),('事项','.task','整理预习记录'),('事项','.activity','报名材料提交')]:
    tab(domain);row=page.locator(selector).first;row.evaluate("e=>e.scrollIntoView({block:'center'})");frames()
    for frac in [.03,.97]:
        tapxy(*inside(row,frac,.56));until("document.querySelector('dialog').open")
        assert page.locator('#sheetTitle').inner_text()==title
        panel=page.locator('.sheet-panel').bounding_box()
        tapxy(panel['x']+3,panel['y']+panel['height']*.4);assert page.locator('dialog').is_visible()
        dismiss()
 print('Course/time/room row, task, notice and sheet interior all hit the correct object',flush=True)
 # Links/lists/pills across the remaining pages also inherit transparent tap paint.
 for name in ['学习','事项','记录','课表','今日']:
    tab(name);assert colors()==['rgba(0, 0, 0, 0)'],name
 tab('今日');scroll(24);assert not state('chrome-away');scroll(110);assert state('chrome-away')
 scroll(100);assert state('chrome-away');scroll(86);assert not state('chrome-away')
 showbar();page.get_by_role('button',name='Wiki 搜索').tap();open_fixture_note()
 scroll(16);assert not state('chrome-away');scroll(40);assert state('chrome-away')
 page.keyboard.press('Tab');assert not state('chrome-away')
 # Native inset callback with a resized WebView; do not conflate this with a physical keyboard test.
 tab('记录');field=page.locator('#notebook textarea');field.tap()
 assert state('editing') and css('nav','visibility')=='hidden'
 page.evaluate("window.stationChrome.nativeState('已同步','',false,true)")
 page.set_viewport_size({'width':390,'height':490})
 field.fill('键盘避让回归');assert css('nav','visibility')=='hidden' and float(css('main','padding-bottom').removesuffix('px'))<=16
 page.set_viewport_size({'width':390,'height':800});page.evaluate("window.stationChrome.nativeState('已同步','',false,false)")
 until("!document.documentElement.classList.contains('editing')")
 assert field.input_value()=='键盘避让回归'
 tab('今日');page.locator('.hero-record').tap();field=page.locator('dialog textarea');field.tap()
 page.evaluate("window.stationChrome.nativeState('已同步','',false,true)")
 field.fill('弹窗备注');assert field.input_value()=='弹窗备注' and state('sheet-open')
 page.evaluate("window.stationChrome.nativeState('已同步','',false,false)")
 page.get_by_role('button',name='关闭',exact=True).tap()
 until("!document.querySelector('dialog').open")
 page.get_by_label('更多操作').tap()
 page.get_by_text('设备与同步',exact=True).wait_for(state='visible')
 assert page.locator('#chrome-more').evaluate('e=>e.open')
 preference=page.locator('#glassPreference')
 for tier in ['static','light','full']:
    preference.select_option(tier)
    frames()
    assert page.locator('html').get_attribute('data-glass')==tier
    assert page.locator('nav.optical-dock').count()==int(tier=='full')
    assert page.locator('.hero-record station-lens canvas').count()==int(tier!='static')
    if tier=='static':
        assert css('.chrome-menu','backdrop-filter')=='none'
        assert css('.dock-lens','transition-duration')=='0s'
 assert page.locator('#dock-rim').count()==1
 print('Menu, dock, course card and non-interactive joined glass passed',flush=True)
 page.keyboard.press('Escape')
 page.evaluate("window.stationChrome.nativeState('待电脑批准','待批准',true,false)")
 page.locator('#chrome-notice').tap();page.locator('#chrome-update').wait_for(state='visible');page.keyboard.press('Escape')
 page.evaluate("window.stationChrome.nativeState('已同步','',false,false)")
 # Keyboard opens by Enter, returns to the trigger, and keeps a visible focus ring.
 page.locator('.hero-record').focus();page.keyboard.press('Enter')
 assert page.locator('dialog').is_visible()
 assert page.locator('.sheet-panel').evaluate('e=>e.getAnimations().length===0')
 page.keyboard.press('Escape')
 until("document.activeElement.matches('.hero-record:focus-visible')")
 assert css('.hero-record','outline-style')=='solid'
 tab('课表');wrap=page.locator('.tt-scroll')
 if wrap.evaluate('e=>e.scrollWidth>e.clientWidth'):
    wrap.evaluate('e=>e.scrollLeft=80');frames();assert not state('chrome-away')
 tab('今日');page.get_by_role('button',name='Wiki 搜索').tap();open_fixture_note()
 para=page.locator('.noteReader p').nth(5);para.evaluate("e=>e.scrollIntoView({block:'center'})");page.wait_for_timeout(190)
 pos=para.evaluate("""e=>{const r=document.createRange();r.setStart(e.firstChild,3);r.setEnd(e.firstChild,4);const b=r.getBoundingClientRect();return {x:b.left+b.width/2,y:b.top+b.height/2}}""")
 assert page.evaluate("p=>!!document.elementFromPoint(p.x,p.y).closest('.noteReader')",pos)
 page.evaluate("""window.qaLongTouch=[]; for(const type of ['touchstart','touchend']) document.addEventListener(type,e=>window.qaLongTouch.push({type,prevented:e.defaultPrevented,target:!!e.target.closest('.noteReader')}),{passive:true,once:true});""")
 page.evaluate("window.qaContext=false;document.addEventListener('contextmenu',e=>{window.qaContext=!e.defaultPrevented},{once:true})")
 cdp.send('Input.dispatchTouchEvent',{'type':'touchStart','touchPoints':[pos]});page.wait_for_timeout(900)
 cdp.send('Input.dispatchTouchEvent',{'type':'touchEnd','touchPoints':[]})
 n=page.evaluate("window.getSelection().toString().length");print('long press selected',n,'characters',flush=True)
 print('context menu reached document:',page.evaluate('window.qaContext'),flush=True)
 trace=page.evaluate("window.qaLongTouch")
 assert len(trace)==2 and all(v["target"] and not v["prevented"] for v in trace),trace
 assert para.evaluate("e=>getComputedStyle(e).userSelect!=='none'")
 # Begin away from the insertion handle left under the long-press point.
 page.mouse.move(pos['x']+42,pos['y']);page.mouse.down();page.mouse.move(pos['x']+104,pos['y'],steps=8);page.mouse.up()
 assert page.evaluate("getSelection().toString().length>0"),"ordinary user drag could not select prose"
 assert page.evaluate("""()=>{let t=document.querySelector('.noteReader p').firstChild,r=document.createRange();r.setStart(t,1);r.setEnd(t,5);getSelection().removeAllRanges();getSelection().addRange(r);return getSelection().toString().length===4 && getComputedStyle(t.parentElement,'::selection').backgroundColor==='rgb(215, 212, 205)'}""")
 tab('今日');page.set_viewport_size({'width':320,'height':650});frames()
 assert page.evaluate('document.documentElement.scrollWidth===innerWidth')
 page.set_viewport_size({'width':390,'height':800});showbar()
 # Horizontal swipe across an overflowing week grid should not tuck the controls.
 tab('课表');scroller=page.locator('.tt-scroll');box=scroller.bounding_box();y=min(box['y']+100,450)
 if scroller.evaluate('e=>e.scrollWidth>e.clientWidth'):
    cdp.send('Input.dispatchTouchEvent',{'type':'touchStart','touchPoints':[{'x':330,'y':y}]})
    for x in [290,250,210,170,130,90]:cdp.send('Input.dispatchTouchEvent',{'type':'touchMove','touchPoints':[{'x':x,'y':y}]})
    cdp.send('Input.dispatchTouchEvent',{'type':'touchEnd','touchPoints':[]})
    frames();assert scroller.evaluate('e=>e.scrollLeft>0') and not state('chrome-away')
 # Notebook and timer now occupy independent views. A saved note and a draft
 # must survive a view change, and importing the next snapshot must retain the note.
 tab('今日');page.get_by_label('写随手记').tap();field=page.get_by_label('随手记内容')
 assert field.evaluate('e=>e===document.activeElement')
 field.fill('准备下一次实验');field.blur()
 page.get_by_text('日期与重点',exact=True).tap();page.get_by_label('可选截止日期').fill('2026-12-03')
 page.get_by_text('设为今日重点',exact=True).tap()
 page.evaluate("stationOpenTarget('focus','')");assert page.locator('#focus-clock').is_visible()
 assert not page.locator('#notebook').count()
 tab('今日');tab('记录');assert page.locator('#focus-clock').is_visible()
 page.get_by_role('button',name='笔记',exact=True).tap()
 assert field.input_value()=='准备下一次实验' and page.get_by_label('可选截止日期').input_value()=='2026-12-03'
 page.get_by_role('button',name='保存',exact=True).tap();assert field.input_value()==''
 tab('今日');assert '准备下一次实验' in page.locator('.priority-choice').inner_text()
 page.reload();page.evaluate('s=>showData(s)',json.dumps(dict(snapshot,captured='2026-12-01')))
 tab('记录');assert page.locator('.local-item').filter(has_text='准备下一次实验').is_visible()
 # A quick reverse transition must keep the new sheet open and continue from its current pose.
 tab('今日')
 assert page.evaluate("""()=>{
    document.querySelector('.hero-record').click();const panel=document.querySelector('.sheet-panel');
    let entered=panel.getAnimations().some(a=>a.playState==='running');
    window.closeStationSheet();window.closeStationSheet();
    return entered&&document.querySelector('dialog').open&&document.querySelector('dialog').classList.contains('is-leaving');
 }""")
 assert page.evaluate("""()=>{
    const panel=document.querySelector('.sheet-panel');
    const transform=getComputedStyle(panel).transform;
    window.stationOpenTarget('calendar','test-0');
    const animation=panel.getAnimations().find(a=>a.effect.target===panel);
    const first=animation?.effect.getKeyframes()[0];
    return first?.transform===transform && getComputedStyle(panel).opacity==='1';
 }""")
 page.wait_for_timeout(270);assert page.locator('dialog').is_visible()
 dismiss()
 material_media(cdp,motion='reduce')
 assert page.evaluate("""()=>{
    document.querySelector('.tt-card').click();
    const quiet=!document.querySelector('.sheet-panel').getAnimations().some(a=>a.playState==='running');
    window.closeStationSheet();return quiet&&!document.querySelector('dialog').open;
 }""")
 material_media(cdp)
 # Inspect the packaged UI at its virtual physical resolution, with just fixture data.
 tab('今日');showbar();page.wait_for_timeout(250)
 if args.preview:
    page.screenshot(path=args.preview,type='png',scale='device')
    with Image.open(args.preview) as im:assert im.format=='PNG' and im.size==(780,1600)
 assert not errors,errors
 print('5 tabs, 2 scroll thresholds, reverse reveal, modal, 2 IME flows, More, keyboard focus, selection, horizontal scroll, 320px layout passed',flush=True)
 browser.close()
