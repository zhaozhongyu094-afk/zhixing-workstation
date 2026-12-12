package local.zhixing.station;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.*;
import android.net.*;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.CalendarContract;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.StateListDrawable;
import android.webkit.*;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.io.InputStream;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONObject;

public class MainActivity extends Activity {
    private final Handler handler=new Handler(Looper.getMainLooper());
    private final ExecutorService worker=Executors.newSingleThreadExecutor();
    private SharedPreferences store;
    private WebView web;
    private WikiImages wikiImages;
    private StatusLine fallbackStatus;
    private String statusMessage="",lastChrome="";
    private boolean imeVisible,updateReady,backPending;
    private LinearLayout root,fallback;
    private JSONObject snapshot;
    private boolean ready,active;
    private static volatile boolean foreground;
    static boolean isForeground(){return foreground;}
    private String payload="",wikiCommit="";
    private long received=-2;
    private ConnectivityManager connectivity;
    private boolean watchingNetwork;
    private final StationSync.Listener listener=finished->{
        if(!active || isDestroyed())return;
        refreshLocal();
        if(finished){
            scheduleNext();
            if(ready && web!=null)web.evaluateJavascript("window.stationDiaryUpdated?.();window.stationWorkspaceUpdated?.()",null);
        }
    };
    private final ConnectivityManager.NetworkCallback network=new ConnectivityManager.NetworkCallback(){
        @Override public void onAvailable(Network n){handler.post(()->{if(active)requestSync();});}
        @Override public void onLost(Network n){handler.post(()->{if(active)sendChromeState();});}
        @Override public void onCapabilitiesChanged(Network n,NetworkCapabilities capabilities){handler.post(()->{if(active)sendChromeState();});}
    };
    private void requestSync(){
        if(active)StationSync.request(this,listener);
    }
    private final Runnable timer=this::requestSync;
    private void scheduleNext(){
        handler.removeCallbacks(timer);
        if(active)handler.postDelayed(timer,DeviceAccess.prefs(this).getBoolean("requestNewIdentity",false)?300:"pending".equals(DeviceAccess.state(this))?8000:store.getBoolean("journalCatchingUp",false)?3000:StationProfile.DIARY_STAGE?6000:30000);
    }
    private int dp(int n) { return Math.round(n * getResources().getDisplayMetrics().density); }
    private Button button(String label) {
        Button b = new Button(this, null, android.R.attr.borderlessButtonStyle);
        b.setText(label); b.setTextSize(14); b.setAllCaps(false);
        b.setTextColor(new android.content.res.ColorStateList(
            new int[][]{{-android.R.attr.state_enabled},{}},new int[]{0xff6d6963,0xff242321}));
        applyButtonFeedback(b,true);
        b.setMinimumWidth(dp(54)); b.setMinWidth(dp(54)); return b;
    }
    private void applyButtonFeedback(Button b,boolean filled){
        int left=b.getPaddingLeft(),top=b.getPaddingTop(),right=b.getPaddingRight(),bottom=b.getPaddingBottom();
        StateListDrawable background=new StateListDrawable();
        background.addState(new int[]{-android.R.attr.state_enabled},buttonFace(0xfff7f6f3,0xffe4e1db));
        background.addState(new int[]{android.R.attr.state_pressed},buttonFace(0xffeae8e3,0xffc4c0ba));
        background.addState(new int[]{android.R.attr.state_focused},buttonFace(0xfffffefc,0xff242321));
        background.addState(new int[]{},buttonFace(filled?0xfffffefc:0,filled?0xffe4e1db:0));
        b.setMinHeight(dp(48));
        b.setMinimumHeight(dp(48));
        b.setBackground(background);
        b.setPadding(left,top,right,bottom);
    }
    private GradientDrawable buttonFace(int fill,int border) {
        GradientDrawable shape=new GradientDrawable();
        shape.setCornerRadius(dp(20));shape.setColor(fill);shape.setStroke(dp(1),border);
        return shape;
    }
    @Override public void onCreate(Bundle saved){
        super.onCreate(saved);
        getWindow().setDecorFitsSystemWindows(false);
        getOnBackInvokedDispatcher().registerOnBackInvokedCallback(android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT,this::handleBack);
        store=getSharedPreferences("phone",MODE_PRIVATE);
        snapshot=StationSync.snapshot(this);
        payload=StationSync.savedPayload(this);
        connectivity=(ConnectivityManager)getSystemService(CONNECTIVITY_SERVICE);
        root = new LinearLayout(this);
        root.setOnApplyWindowInsetsListener((view,insets)->{
            android.graphics.Insets safe=insets.getInsets(android.view.WindowInsets.Type.systemBars()|
                android.view.WindowInsets.Type.displayCutout()|android.view.WindowInsets.Type.ime());
            boolean nextIme=insets.isVisible(android.view.WindowInsets.Type.ime());
            if(imeVisible!=nextIme){imeVisible=nextIme;sendChromeState();}
            view.setPadding(safe.left,safe.top,safe.right,safe.bottom);
            return android.view.WindowInsets.CONSUMED;
        });
        root.setOrientation(LinearLayout.VERTICAL); root.setBackgroundColor(0xfff7f6f3);
        setContentView(root);
        root.post(()->applyTheme(store.getBoolean("warmDark",false)));
        queueRoute(getIntent());openDashboard();
        refreshLocal();SyncJob.schedule(this);StationWidget.update(this);
    }
    private void applyTheme(boolean dark){
        if(isDestroyed() || web==null)return;
        int color=dark?0xff1d1c1a:0xfff7f6f3;
        root.setBackgroundColor(color);
        web.setBackgroundColor(color);
        android.view.WindowInsetsController bars=root.getWindowInsetsController();
        if(bars!=null){
            int light=android.view.WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS|
                    android.view.WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            bars.setSystemBarsAppearance(dark?0:light,light);
        }
    }
    private void confirmAction(){
        if(!ready || isFinishing() || isDestroyed() || web==null || !web.hasWindowFocus()
            || !web.isHapticFeedbackEnabled() || web.getVisibility()!=android.view.View.VISIBLE)return;
        // No override flags: the platform and the user's settings decide whether to play it.
        web.performHapticFeedback(android.view.HapticFeedbackConstants.CONFIRM);
    }
    // Presentation only: appearance and a fixed, parameter-free confirmation.
    private final class Theme {
        @android.webkit.JavascriptInterface public void confirmAction(){
            runOnUiThread(MainActivity.this::confirmAction);
        }
        @android.webkit.JavascriptInterface public void setDark(boolean dark){
            runOnUiThread(()->{
                if(isDestroyed() || web==null)return;
                if(store.getBoolean("warmDark",false)!=dark)
                    store.edit().putBoolean("warmDark",dark).apply();
                applyTheme(dark);
            });
        }
    }
    private void refreshLocal(){
        String current=StationSync.savedPayload(this);
        long nextSeq=ChangeJournal.open(this).received();
        if(!current.equals(payload) || nextSeq!=received){snapshot=StationSync.snapshot(this);payload=current;received=nextSeq;render();}
        if(ready && web!=null){
            String next=OfflineWiki.open(this).commit();
            if(!wikiCommit.equals(next)){wikiCommit=next;web.evaluateJavascript("window.onWikiSynced()",null);}
        }
        String message=StationSync.status(this);
        if(message.isEmpty())message=snapshot==null?"正在登记此设备…":cached();
        updateReady=StationSync.readyUpdate(this);
        setStatus(message);
    }
    private void setStatus(String message){
        statusMessage=message;
        if(fallbackStatus!=null)fallbackStatus.setText(message);
        sendChromeState();
    }
    private void sendChromeState(){
        if(!ready || web==null)return;
        String state=DeviceAccess.state(this);
        String badge="revoked".equals(state)?"已撤销":"pending".equals(state)?"待批准":"";
        if(badge.isEmpty() && (statusMessage.contains("暂未") || statusMessage.contains("无法") ||
            statusMessage.contains("失败") || statusMessage.contains("未通过") || statusMessage.contains("未完成") ||
            statusMessage.contains("未能") || statusMessage.contains("待补收") || statusMessage.contains("需要重新核对") ||
            statusMessage.contains("没有可接收")))badge="同步提示";
        String args=JSONObject.quote(statusMessage)+","+JSONObject.quote(badge)+","+updateReady+","+imeVisible+","+JSONObject.quote(reminderStatus);
        String networkState="";
        if(connectivity!=null){
            try{
                Network activeNetwork=connectivity.getActiveNetwork();
                if(activeNetwork==null)networkState="offline";
                else{
                    NetworkCapabilities caps=connectivity.getNetworkCapabilities(activeNetwork);
                    if(caps!=null && !caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED))networkState="unverified";
                }
            }catch(RuntimeException unavailable){}
        }
        String syncArgs=store.getLong("dashboardCheckedAt",0)+","+JSONObject.quote(networkState)+","+
            store.getBoolean("dashboardCheckFailed",false)+","+JSONObject.quote(state);
        String viewState=args+"|"+syncArgs;
        if(viewState.equals(lastChrome))return;
        lastChrome=viewState;
        web.evaluateJavascript("window.stationChrome && window.stationChrome.nativeState("+args+");window.showSyncInfo("+syncArgs+")",null);
    }
    private void deviceOptions(){
        String state=DeviceAccess.state(this),code=DeviceAccess.displayCode(this);
        boolean approved="active".equals(state);
        String message=approved?"本机已获授权，将自动接收工作站和 Wiki 更新。":
            "revoked".equals(state)?"此设备的授权已撤销。重新申请会生成新的识别码，由电脑重新批准。受限资料已隐藏，设备上的离线文件和个人本地记录仍会保留。":
            "请在电脑工作站的设备管理中核对下方识别码，批准这台手机。";
        if(!code.isEmpty())message+="\n\n设备识别码  "+code;
        message+="\n\n同步服务  "+DeviceAccess.ORIGIN;
        String release=store.getString("releaseStatus","");
        if(!release.isEmpty())message+="\n软件更新  "+release;
        LinearLayout panel=new LinearLayout(this);panel.setOrientation(LinearLayout.VERTICAL);
        panel.setPadding(dp(24),dp(12),dp(24),0);
        TextView info=new TextView(this);info.setText(message);info.setTextSize(15);info.setTextColor(0xff242321);panel.addView(info);
        Button notify=button("消息通知");notify.setOnClickListener(v->notificationSettings());panel.addView(notify);
        android.widget.ScrollView scroll=new android.widget.ScrollView(this);
        scroll.addView(panel);
        AlertDialog.Builder box=new AlertDialog.Builder(this).setTitle("本机设备").setView(scroll)
            .setNegativeButton("关闭",null).setPositiveButton(approved?"立即检查":"revoked".equals(state)?"重新申请":"检查授权",(d,b)->{
                if("revoked".equals(state) && DeviceAccess.requestNewIdentity(this))setStatus("正在为本机生成新识别码…");
                requestSync();
            });
        if(approved)box.setNeutralButton("离线导入 Wiki",(d,b)->pickWiki());
        showOptions(box.create());
    }
    private void showOptions(AlertDialog dialog){
        dialog.show();
        for(int which:new int[]{AlertDialog.BUTTON_POSITIVE,AlertDialog.BUTTON_NEGATIVE,AlertDialog.BUTTON_NEUTRAL}){
            Button action=dialog.getButton(which);
            if(action!=null)applyButtonFeedback(action,false);
        }
    }
    private String reminderStatus="";
    private Runnable updateReminderOptions;
    private void refreshReminderOptions(){
        reminderStatus=ClassReminder.status(this);
        if(updateReminderOptions!=null)updateReminderOptions.run();
        sendChromeState();
    }
    private void classReminderOptions(){
        LinearLayout panel=new LinearLayout(this);panel.setOrientation(LinearLayout.VERTICAL);
        panel.setPadding(dp(24),dp(8),dp(24),0);
        android.widget.Switch enabled=new android.widget.Switch(this);
        enabled.setText("上课前 20 分钟");enabled.setMinHeight(dp(48));enabled.setChecked(ClassReminder.enabled(this));panel.addView(enabled);
        TextView info=new TextView(this);info.setPadding(0,dp(8),0,dp(8));panel.addView(info);
        Button alerts=button("通知与锁屏设置");panel.addView(alerts);
        Button timing=button("允许准点提醒");panel.addView(timing);
        Button live=button("实时通知设置");panel.addView(live);
        Button test=button("1 分钟后测试后台显示");panel.addView(test);
        android.widget.ScrollView scroll=new android.widget.ScrollView(this);scroll.addView(panel);
        AlertDialog dialog=new AlertDialog.Builder(this).setTitle("课前提醒").setView(scroll).setPositiveButton("完成",null).create();
        updateReminderOptions=()->{
            boolean on=ClassReminder.enabled(this);
            info.setText(on?ClassReminder.details(this): "已关闭这台手机的课前提醒。");
            live.setVisibility(on && android.os.Build.VERSION.SDK_INT>=36?android.view.View.VISIBLE:android.view.View.GONE);
            test.setEnabled(on && getSystemService(android.app.NotificationManager.class).areNotificationsEnabled()
                && ClassReminder.channel(this).getImportance()!=android.app.NotificationManager.IMPORTANCE_NONE);
            alerts.setEnabled(on);
            alerts.setText(getSystemService(android.app.NotificationManager.class).areNotificationsEnabled()?"横幅与锁屏设置":"允许通知");
            timing.setVisibility(on && !getSystemService(android.app.AlarmManager.class).canScheduleExactAlarms()?android.view.View.VISIBLE:android.view.View.GONE);
        };
        enabled.setOnCheckedChangeListener((button,on)->{ClassReminder.enable(this,on);refreshReminderOptions();});
        alerts.setOnClickListener(v->{
            if(!getSystemService(android.app.NotificationManager.class).areNotificationsEnabled()){notificationSettings();return;}
            ClassReminder.channel(this);
            openReminderSetting(new Intent(android.provider.Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
                .putExtra(android.provider.Settings.EXTRA_APP_PACKAGE,getPackageName())
                .putExtra(android.provider.Settings.EXTRA_CHANNEL_ID,ClassReminder.CHANNEL));
        });
        live.setOnClickListener(v->openReminderSetting(new Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_PROMOTION_SETTINGS)
            .putExtra(android.provider.Settings.EXTRA_APP_PACKAGE,getPackageName())));
        test.setOnClickListener(v->{
            ClassReminder.scheduleTest(this);
            android.widget.Toast.makeText(this,"已安排测试，现在可返回桌面或锁屏",android.widget.Toast.LENGTH_LONG).show();
            dialog.dismiss();
        });
        timing.setOnClickListener(v->openReminderSetting(new Intent(android.provider.Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,
            Uri.parse("package:"+getPackageName()))));
        dialog.setOnDismissListener(d->updateReminderOptions=null);
        refreshReminderOptions();showOptions(dialog);
    }
    private void openReminderSetting(Intent target){
        try{startActivity(target);}
        catch(ActivityNotFoundException | SecurityException missing){
            startActivity(new Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,Uri.parse("package:"+getPackageName())));
        }
    }
    private void notificationSettings(){
        String permission=android.Manifest.permission.POST_NOTIFICATIONS;
        boolean asked=store.getBoolean("notificationPermissionAsked",false);
        if(checkSelfPermission(permission)!=android.content.pm.PackageManager.PERMISSION_GRANTED &&
            (!asked||shouldShowRequestPermissionRationale(permission))){
            store.edit().putBoolean("notificationPermissionAsked",true).apply();
            requestPermissions(new String[]{permission},7010);
            return;
        }
        startActivity(new Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS)
            .putExtra(android.provider.Settings.EXTRA_APP_PACKAGE,getPackageName()));
    }
    private void handleBack(){
        if(imeVisible){
            android.view.WindowInsetsController insets=getWindow().getInsetsController();
            if(insets!=null)insets.hide(android.view.WindowInsets.Type.ime());
            return;
        }
        if(backPending || isFinishing() || isDestroyed())return;
        if(!ready || web==null){finishAfterTransition();return;}
        backPending=true;
        web.evaluateJavascript("(window.stationChrome?.closeMenu() || window.closeStationSheet?.() || window.stationWikiBack?.())"
            +" ? 'layer' : ((window.stationHasDrafts?.() || window.stationDiary?.hasDrafts?.()) ? 'draft' : 'exit')",result->{
            if(isFinishing() || isDestroyed())return;
            if("\"draft\"".equals(result)){
                AlertDialog dialog=new AlertDialog.Builder(this).setTitle("还有未保存的草稿")
                    .setMessage("继续编辑可保留草稿。放弃并退出将丢失本次未保存的文字。")
                    .setNegativeButton("继续编辑",null)
                    .setPositiveButton("放弃并退出",(d,which)->finishAfterTransition()).create();
                dialog.setOnDismissListener(d->backPending=false);
                showOptions(dialog);
            }else{
                backPending=false;
                if("\"exit\"".equals(result))finishAfterTransition();
            }
        });
    }
    private void openDashboard(){
        if(fallback!=null){root.removeView(fallback);fallback=null;fallbackStatus=null;}
        ready=false;lastChrome="";
        try{web=new WebView(this);}catch(RuntimeException | LinkageError error){web=null;showFallback();return;}
        web.setBackgroundColor(0xfff7f6f3);
        web.getSettings().setJavaScriptEnabled(true); web.getSettings().setDomStorageEnabled(true); web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(false); web.getSettings().setBlockNetworkLoads(true);
        if(wikiImages==null)wikiImages=new WikiImages(this);
        web.addJavascriptInterface(wikiImages,"StationImages");
        web.addJavascriptInterface(new DiarySync.Bridge(this,()->handler.post(this::requestSync)),"StationDiary");
        web.addJavascriptInterface(new WorkspaceSync.Bridge(this,()->handler.post(this::requestSync)),"StationWorkspace");
        web.addJavascriptInterface(new Theme(),"StationTheme");
        web.addJavascriptInterface(new LocalNotebook(this),"StationNotebook");
        web.addJavascriptInterface(new LiveStatus.Bridge(this),"StationFocus");
        web.addJavascriptInterface(OfflineWiki.open(this),"StationWiki");
        web.addJavascriptInterface(ChangeJournal.open(this),"StationFeed");
        web.setWebViewClient(new WebViewClient(){
            @Override public WebResourceResponse shouldInterceptRequest(WebView view,WebResourceRequest request){
                Uri u=request.getUrl();
                if("https".equals(u.getScheme()) && "app.invalid".equals(u.getAuthority()) && "/wiki-image".equals(u.getPath()))
                    return wikiImages.open(u.getQueryParameter("path"));
                return null;
            }
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                Uri u=r.getUrl();
                if(r.isForMainFrame() && r.hasGesture() && "https".equals(u.getScheme()) && u.getHost()!=null && u.getUserInfo()==null && !"app.invalid".equals(u.getHost())){
                    try{startActivity(new Intent(Intent.ACTION_VIEW,u));}catch(android.content.ActivityNotFoundException ignored){}
                    return true;
                }
                if(r.isForMainFrame() && r.hasGesture() && "zhixing".equals(u.getScheme()) && "wiki-import".equals(u.getHost())){
                    pickWiki();return true;
                }
                if(r.isForMainFrame() && r.hasGesture() && "zhixing".equals(u.getScheme())){
                    if("calendar".equals(u.getHost()))openCalendar(u);
                    else if("device".equals(u.getHost()))deviceOptions();
                    else if("wiki-images".equals(u.getHost()))pickWiki(5);
                    else if("class-reminders".equals(u.getHost()))classReminderOptions();
                    else if("refresh".equals(u.getHost())){setStatus("正在检查更新…");requestSync();}
                    else if("update".equals(u.getHost()))installUpdate();
                }
                return true;
            }
            @Override public void onPageFinished(WebView v,String u){if(v==web){ready=true;lastChrome="";sendChromeState();render();route();}}
            @Override public boolean onRenderProcessGone(WebView v,android.webkit.RenderProcessGoneDetail detail){
                if(v==web){ready=false;web=null;root.removeView(v);v.destroy();showFallback();}
                return true;
            }
        });
        root.addView(web,new LinearLayout.LayoutParams(-1,0,1));
        try(InputStream in=getAssets().open("dashboard.html")) {
            web.loadDataWithBaseURL("https://app.invalid/",DeviceAccess.read(in,DeviceAccess.JSON_LIMIT),"text/html","UTF-8",null);
        } catch(Exception e) {
            WebView failed=web;web=null;ready=false;
            root.removeView(failed);failed.destroy();
            setStatus("应用页面读取失败");showFallback();
        }
    }
    private void showFallback(){
        fallback=new LinearLayout(this);fallback.setOrientation(LinearLayout.VERTICAL);
        fallback.setPadding(dp(18),dp(18),dp(18),dp(18));
        TextView text=new TextView(this);text.setText("页面显示已中断。"+cached());fallback.addView(text);
        fallbackStatus=new StatusLine(this);fallback.addView(fallbackStatus);fallbackStatus.setText(statusMessage);
        Button devices=button("设备与同步");devices.setOnClickListener(v->deviceOptions());fallback.addView(devices);
        Button reload=button("重新打开页面");reload.setOnClickListener(v->openDashboard());fallback.addView(reload);root.addView(fallback);
    }
    private void pickWiki(){pickWiki(4);}
    private void pickWiki(int request){
        Intent pick=new Intent(Intent.ACTION_OPEN_DOCUMENT);pick.addCategory(Intent.CATEGORY_OPENABLE);pick.setType("*/*");
        pick.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION|Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        try{startActivityForResult(pick,request);}catch(ActivityNotFoundException e){setStatus("系统文件选择器不可用。");}
    }
    private void importWiki(Uri selected){
        setStatus("正在导入本机 Wiki…");
        worker.execute(()->{
            try(InputStream in=getContentResolver().openInputStream(selected)){
                int count=OfflineWiki.open(this).importFile(in);
                handler.post(()->{
                    if(isDestroyed())return;
                    setStatus("已导入 "+count+" 篇离线笔记");
                    if(ready && web!=null)web.evaluateJavascript("window.onWikiImported()",null);
                });
            }catch(Exception e){handler.post(()->{if(!isDestroyed())setStatus("导入未完成，原笔记仍可读。请选择电脑导出的完整 .zxwiki 文件。");});}
        });
    }
    private void installUpdate(){
        try{
            if(SoftwareUpdate.ready(this)==null){setStatus("暂无可安装的新版");return;}
            if(!getPackageManager().canRequestPackageInstalls()){
                setStatus("允许知行工作站安装应用后，返回点「安装新版」");
                startActivity(new Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,Uri.parse("package:"+getPackageName())));return;
            }
            Intent install=new Intent(Intent.ACTION_VIEW).setDataAndType(InstallFile.URI,"application/vnd.android.package-archive");
            install.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);startActivity(install);
        }catch(Exception e){setStatus("未能打开安装器，请重新检查更新。");}
    }
    private void openCalendar(Uri uri){
        try{
            int index=Integer.parseInt(uri.getLastPathSegment());JSONObject event=snapshot.getJSONArray("events").getJSONObject(index);
            if(!event.getString("date").equals(uri.getQueryParameter("date")) || !event.getString("title").equals(uri.getQueryParameter("title")))return;
            ZoneId zone=ZoneId.of("Asia/Shanghai");
            long start=LocalDateTime.parse(event.getString("date")+"T"+event.getString("start")).atZone(zone).toInstant().toEpochMilli();
            long end=LocalDateTime.parse(event.getString("date")+"T"+event.getString("end")).atZone(zone).toInstant().toEpochMilli();
            Intent i=new Intent(Intent.ACTION_INSERT,CalendarContract.Events.CONTENT_URI);
            i.putExtra(CalendarContract.Events.TITLE,event.getString("title"));i.putExtra(CalendarContract.Events.EVENT_LOCATION,event.optString("place"));
            i.putExtra(CalendarContract.EXTRA_EVENT_BEGIN_TIME,start);i.putExtra(CalendarContract.EXTRA_EVENT_END_TIME,end);
            i.putExtra(CalendarContract.Events.EVENT_TIMEZONE,"Asia/Shanghai");startActivity(i);
        }catch(ActivityNotFoundException e){setStatus("手机上没有可接收日程的日历应用。");}
         catch(Exception e){setStatus("该安排的时间需要重新核对。");}
    }
    private String cached() {
        return snapshot==null?"尚无已保存的数据":"已保存 · "+snapshot.optString("captured").replace('T',' ').replace("+08:00","");
    }
    @Override protected void onActivityResult(int request,int result,Intent data){
        super.onActivityResult(request,result,data);
        if(result!=RESULT_OK||data==null||data.getData()==null)return;
        Uri selected=data.getData();
        if(request==4)importWiki(selected);
        if(request==5)worker.execute(()->{
            try(InputStream in=getContentResolver().openInputStream(selected)){
                int count=wikiImages.importPack(in);handler.post(()->{
                    if(isDestroyed())return;
                    android.widget.Toast.makeText(this,"已导入 "+count+" 张配图",android.widget.Toast.LENGTH_SHORT).show();
                    if(ready&&web!=null)web.evaluateJavascript("window.onImagesImported()",null);
                });
            }catch(Exception e){handler.post(()->{if(!isDestroyed())android.widget.Toast.makeText(this,"无法导入，请选择电脑导出的 Wiki 配图 ZIP。",android.widget.Toast.LENGTH_LONG).show();});}
        });
    }
    private String routeName="",routeId="";
    private void queueRoute(Intent intent){
        if(intent==null)return;
        String route=intent.getStringExtra("station.route");
        if(!"calendar".equals(route) && !"focus".equals(route) && !"tasks".equals(route) && !"activities".equals(route))return;
        routeName=route;String id=intent.getStringExtra("station.id");routeId=id==null||id.length()>200?"":id;
        intent.removeExtra("station.route");intent.removeExtra("station.id");
    }
    private void route(){
        if(!ready || web==null || routeName.isEmpty())return;
        String js="window.stationOpenTarget && window.stationOpenTarget("+JSONObject.quote(routeName)+","+JSONObject.quote(routeId)+")";
        routeName="";routeId="";web.evaluateJavascript(js,null);
    }
    @Override protected void onNewIntent(Intent intent){super.onNewIntent(intent);setIntent(intent);queueRoute(intent);route();}
    @Override public void onWindowFocusChanged(boolean hasFocus){
        super.onWindowFocusChanged(hasFocus);
        if(hasFocus && ready && web!=null)web.evaluateJavascript("window.refreshStationFocus && window.refreshStationFocus()",null);
    }
    @Override public void onRequestPermissionsResult(int code,String[] permissions,int[] results){
        super.onRequestPermissionsResult(code,permissions,results);LiveStatus.update(this);refreshReminderOptions();ClassReminder.refresh(this);
    }
    private void render(){
        if(ready && web!=null && snapshot!=null)web.evaluateJavascript("window.showData("+JSONObject.quote(snapshot.toString()).replace("\u2028","\\u2028").replace("\u2029","\\u2029")+")",null);
    }
    @Override protected void onResume(){
        super.onResume();active=true;foreground=true;refreshReminderOptions();ClassReminder.onAppOpened(this);refreshLocal();LiveStatus.update(this);requestSync();
        if(connectivity!=null && !watchingNetwork){
            try{connectivity.registerDefaultNetworkCallback(network);watchingNetwork=true;}catch(RuntimeException ignored){}
        }
    }
    @Override protected void onPause(){
        active=false;foreground=false;handler.removeCallbacks(timer);StationSync.cancel(listener);
        if(watchingNetwork){connectivity.unregisterNetworkCallback(network);watchingNetwork=false;}
        super.onPause();
    }
    @Override protected void onDestroy(){
        worker.shutdown();if(web!=null){root.removeView(web);web.destroy();web=null;}super.onDestroy();
    }
}
