package local.zhixing.station;

import android.Manifest;
import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.provider.Settings;
import android.webkit.JavascriptInterface;
import android.widget.RemoteViews;
import org.json.JSONObject;

/** The focus page and System UI render a single on-device session and deadline. */
public final class LiveStatus extends BroadcastReceiver {
    private static final String CHANNEL="station-focus", STOP="local.zhixing.station.FOCUS_STOP", DISMISS="local.zhixing.station.FOCUS_DISMISS";
    private static final int NOTIFICATION=6502, PERMISSION=6512;

    private static int boot(Context c){
        return Settings.Global.getInt(c.getContentResolver(),Settings.Global.BOOT_COUNT,-1);
    }
    private static SharedPreferences store(Context c){
        SharedPreferences p=c.getSharedPreferences("station-focus",Context.MODE_PRIVATE);
        if(p.contains("duration"))return p;
        String legacy=c.getSharedPreferences("notebook",Context.MODE_PRIVATE).getString("tools","");
        if(!legacy.isEmpty())try{
            JSONObject v=new JSONObject(legacy);
            long end=v.optLong("until",0),left=Math.max(0,end-System.currentTimeMillis());
            p.edit().putInt("duration",v.optInt("duration",1500)).putInt("count",v.optInt("focusCount",0))
              .putBoolean("finished",v.optBoolean("finished")).putLong("end",end).putLong("elapsedEnd",SystemClock.elapsedRealtime()+left)
              .putInt("boot",boot(c)).apply();
        }catch(Exception ignored){}
        return p;
    }
    private static long remaining(Context c,SharedPreferences p){
        long end=p.getLong("end",0);
        if(end<=0)return 0;
        int count=boot(c);
        return Math.max(0, count>=0 && p.getInt("boot",-1)==count
          ? p.getLong("elapsedEnd",0)-SystemClock.elapsedRealtime() : end-System.currentTimeMillis());
    }
    private static long settle(Context c,SharedPreferences p){
        long left=remaining(c,p);
        if(left==0 && p.getLong("end",0)>0){
            p.edit().putLong("end",0).putLong("elapsedEnd",0).putBoolean("finished",true).putInt("count",p.getInt("count",0)+1).commit();
            c.getSystemService(NotificationManager.class).cancel(NOTIFICATION);
        }
        return left;
    }
    private static NotificationManager manager(Context c){
        NotificationManager m=c.getSystemService(NotificationManager.class);
        if(m.getNotificationChannel(CHANNEL)!=null)return m;
        NotificationChannel channel=new NotificationChannel(CHANNEL,"专注计时",NotificationManager.IMPORTANCE_LOW);
        channel.setDescription("显示本机正在进行的专注倒计时");
        channel.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);m.createNotificationChannel(channel);
        return m;
    }
    private static boolean allowed(Context c,NotificationManager m){
        return (Build.VERSION.SDK_INT<33||c.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)==PackageManager.PERMISSION_GRANTED)
            && m.areNotificationsEnabled() && m.getNotificationChannel(CHANNEL).getImportance()!=NotificationManager.IMPORTANCE_NONE;
    }
    private static PendingIntent command(Context c,String action,long session){
        // The URI makes stale action buttons independent of a subsequent session.
        Intent i=new Intent(c,LiveStatus.class).setAction(action).setData(android.net.Uri.fromParts("station-focus",Long.toString(session),null)).putExtra("session",session);
        return PendingIntent.getBroadcast(c,0,i,PendingIntent.FLAG_IMMUTABLE);
    }
    public static synchronized void update(Context c){
        SharedPreferences p=store(c);
        long left=settle(c,p),session=p.getLong("end",0);NotificationManager m=manager(c);
        if(left==0 || p.getLong("dismissed",-1)==session || !allowed(c,m)){m.cancel(NOTIFICATION);return;}
        int icon=StationWidget.resource(c,"drawable","focus_clock");
        Notification publicVersion=new Notification.Builder(c,CHANNEL).setSmallIcon(icon).setContentTitle("知行工作站")
            .setContentText("专注计时进行中").setShowWhen(false).setVisibility(Notification.VISIBILITY_PUBLIC).build();
        long deadline=System.currentTimeMillis()+left;
        boolean systemCard=Build.VERSION.SDK_INT>=36 && p.getBoolean("systemCard",false);
        String endTime=android.text.format.DateFormat.getTimeFormat(c).format(new java.util.Date(deadline));
        Notification.Builder b=new Notification.Builder(c,CHANNEL).setSmallIcon(icon).setContentTitle(endTime+" 结束专注")
            .setCategory(Notification.CATEGORY_STOPWATCH).setWhen(deadline).setShowWhen(systemCard)
            .setOngoing(true).setOnlyAlertOnce(true).setTimeoutAfter(left)
            .setVisibility(Notification.VISIBILITY_PRIVATE).setPublicVersion(publicVersion)
            .setContentIntent(StationWidget.open(c,"focus","")).setDeleteIntent(command(c,DISMISS,session))
            .addAction(new Notification.Action.Builder(null,"结束专注",command(c,STOP,session)).build());
        if(systemCard){
            b.setUsesChronometer(true).setChronometerCountDown(true);
            // Public NotificationCompat key, also published as Notification.EXTRA_REQUEST_PROMOTED_ONGOING on API 36.1.
            Bundle requested=new Bundle();requested.putBoolean("android.requestPromotedOngoing",true);b.addExtras(requested);
        }else{
            RemoteViews clock=new RemoteViews(c.getPackageName(),StationWidget.resource(c,"layout","focus_notification"));
            int counter=StationWidget.resource(c,"id","focus_time");
            clock.setChronometerCountDown(counter,true);
            clock.setChronometer(counter,SystemClock.elapsedRealtime()+left,null,true);
            b.setStyle(new Notification.DecoratedCustomViewStyle()).setCustomContentView(clock).setCustomBigContentView(clock);
        }
        try{m.notify(NOTIFICATION,b.build());}catch(SecurityException ignored){/* Permission may change between the checks. */}
    }
    static synchronized String state(Context c){
        SharedPreferences p=store(c);long left=settle(c,p);
        try{
            return new JSONObject().put("until",left>0?p.getLong("end",0):0)
                .put("duration",p.getInt("duration",1500)).put("focusCount",p.getInt("count",0)).put("finished",p.getBoolean("finished",false))
                .put("canUseSystemCard",Build.VERSION.SDK_INT>=36).put("systemCard",p.getBoolean("systemCard",false))
                .put("notifications",allowed(c,manager(c))).toString();
        }catch(Exception e){return "{}";}
    }
    static synchronized void accept(Context c,JSONObject value,int rev)throws Exception{
        SharedPreferences p=store(c);if(p.getInt("remoteRev",0)>=rev)return;
        long end=value.getLong("until"),left=Math.max(0,end-System.currentTimeMillis());
        p.edit().putInt("remoteRev",rev).putInt("duration",value.getInt("duration")).putLong("end",end)
            .putLong("elapsedEnd",SystemClock.elapsedRealtime()+left).putInt("boot",boot(c))
            .putInt("count",value.getInt("focusCount")).putBoolean("finished",value.getBoolean("finished")).commit();
        update(c);
    }
    private static synchronized String begin(Context c,int minutes){
        if(minutes!=15 && minutes!=25 && minutes!=45)return state(c);
        SharedPreferences p=store(c);settle(c,p);
        long ms=minutes*60000L;
        p.edit().putInt("duration",minutes*60).putLong("end",System.currentTimeMillis()+ms)
            .putLong("elapsedEnd",SystemClock.elapsedRealtime()+ms).putInt("boot",boot(c)).putBoolean("finished",false).remove("dismissed").commit();
        update(c);String result=state(c);WorkspaceSync.focusEdit(c,result);return result;
    }
    static synchronized String cancelIf(Context c,long expectedUntil){
        String current=state(c);
        try{
            if(new JSONObject(current).getLong("until")!=expectedUntil)return current;
        }catch(Exception unavailable){return current;}
        return cancel(c);
    }
    private static synchronized String cancel(Context c){
        SharedPreferences p=store(c);settle(c,p);
        p.edit().putLong("end",0).putLong("elapsedEnd",0).putBoolean("finished",false).commit();
        c.getSystemService(NotificationManager.class).cancel(NOTIFICATION);String result=state(c);WorkspaceSync.focusEdit(c,result);return result;
    }
    @Override public void onReceive(Context c,Intent i){
        synchronized(LiveStatus.class){
            String action=i.getAction();
            if(STOP.equals(action)||DISMISS.equals(action)){
                SharedPreferences p=store(c);long session=i.getLongExtra("session",-1);
                if(session<=0 || session!=p.getLong("end",0))return;
                if(STOP.equals(action))cancel(c);
                else p.edit().putLong("dismissed",session).apply();
            }else update(c);
        }
    }
    public static final class Bridge {
        private final Activity activity;
        public Bridge(Activity activity){this.activity=activity;}
        @JavascriptInterface public String read(){return state(activity);}
        @JavascriptInterface public String start(int minutes){
            if(minutes!=15 && minutes!=25 && minutes!=45)return state(activity);
            String result=begin(activity,minutes);
            if(Build.VERSION.SDK_INT>=33 && activity.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED){
                SharedPreferences p=store(activity);if(!p.getBoolean("asked",false)){
                    p.edit().putBoolean("asked",true).apply();
                    activity.runOnUiThread(()->{
                        if(!activity.isFinishing()&&!activity.isDestroyed())activity.requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS},PERMISSION);
                    });
                }
            }
            return result;
        }
        @JavascriptInterface public String systemCard(boolean enabled){
            synchronized(LiveStatus.class){
                store(activity).edit().putBoolean("systemCard",enabled).apply();
                update(activity);return state(activity);
            }
        }
        @JavascriptInterface public String reset(){return cancel(activity);}
        @JavascriptInterface public String resetIf(long expectedUntil){return cancelIf(activity,expectedUntil);}
        @JavascriptInterface public void settings(){
            activity.runOnUiThread(()->activity.startActivity(new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                .putExtra(Settings.EXTRA_APP_PACKAGE,activity.getPackageName())));
        }
    }
}
