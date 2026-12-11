package local.zhixing.station;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** One local alarm for the next reminder boundary. The snapshot remains the source of truth. */
public final class ClassReminder extends BroadcastReceiver {
    static final String CHANNEL="station-classes";
    static final long ADVANCE=20*60_000L;
    private static final int NOTICE=6503;
    private static final String TICK="local.zhixing.station.CLASS_REMIND";
    private static final String DISMISS="local.zhixing.station.CLASS_DISMISS";
    private static final String PROBE="local.zhixing.station.CLASS_DISPLAY_TEST";
    static final String RESUME="local.zhixing.station.CHECK_ON_RESUME";
    private static final int TEST_NOTICE=6504;
    private static final String HIDDEN="dismissed";
    private static final ExecutorService WORK=Executors.newSingleThreadExecutor();

    static boolean enabled(Context c){return c.getSharedPreferences("class-settings",0).getBoolean("enabled",true);}
    static void enable(Context c,boolean value){
        c.getSharedPreferences("class-settings",0).edit().putBoolean("enabled",value).apply();
        if(!value){
            c.getSystemService(AlarmManager.class).cancel(alarm(c,PROBE));
            c.getSystemService(NotificationManager.class).cancel(TEST_NOTICE);
            diagnostics(c).edit().remove("testDue").apply();
        }
        refresh(c);
    }
    static NotificationChannel channel(Context c){
        NotificationManager manager=c.getSystemService(NotificationManager.class);
        NotificationChannel channel=manager.getNotificationChannel(CHANNEL);
        if(channel==null){
            channel=new NotificationChannel(CHANNEL,"上课前 20 分钟",NotificationManager.IMPORTANCE_HIGH);
            channel.setDescription("已排课程和实验的课前倒计时");
            channel.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
            manager.createNotificationChannel(channel);
            channel=manager.getNotificationChannel(CHANNEL);
        }
        return channel;
    }
    static String status(Context c){
        if(!enabled(c))return "已关闭";
        if(!c.getSystemService(NotificationManager.class).areNotificationsEnabled() ||
            channel(c).getImportance()==NotificationManager.IMPORTANCE_NONE)return "需允许通知";
        return c.getSystemService(AlarmManager.class).canScheduleExactAlarms()?"提前 20 分钟":"普通定时，可能延迟";
    }
    static void refresh(Context c){enqueue(c,null,null);}
    static void onAppOpened(Context c){enqueue(c,new Intent(RESUME),null);}

    @Override public void onReceive(Context c,Intent intent){
        String action=intent.getAction();
        if(TICK.equals(action) || PROBE.equals(action)){
            // Finish the local notification work while AlarmManager holds the receiver awake.
            long now=System.currentTimeMillis();
            diagnostics(c).edit().putLong("alarmAt",now).apply();
            if(PROBE.equals(action))showTest(c,now);
            else reconcile(c,intent,now);
            return;
        }
        enqueue(c,intent,goAsync());
    }

    private static SharedPreferences diagnostics(Context c){return c.getSharedPreferences("class-reminder-state",0);}
    private static String clock(long time){
        return java.time.Instant.ofEpochMilli(time).atZone(TimetableSlot.CHINA)
            .format(java.time.format.DateTimeFormatter.ofPattern("MM-dd HH:mm"));
    }
    static String details(Context c){
        SharedPreferences state=diagnostics(c);
        StringBuilder s=new StringBuilder(status(c));
        NotificationManager manager=c.getSystemService(NotificationManager.class);
        if(manager.areNotificationsEnabled()){
            if(channel(c).getImportance()<NotificationManager.IMPORTANCE_HIGH)
                s.append("。请在通知设置中检查横幅和锁屏显示");
            if(Build.VERSION.SDK_INT>=36){
                s.append(manager.canPostPromotedNotifications()?"。系统允许实时通知":"。实时通知权限未开启");
            }
        }
        long next=state.getLong("next",0);
        if(next>0)s.append("\n下次计划提醒（北京时间） ").append(clock(next));
        long alarm=state.getLong("alarmAt",0);
        if(alarm>0)s.append("\n上次系统定时回调 ").append(clock(alarm));
        long posted=state.getLong("postedAt",0);
        if(posted>0)s.append("\n上次发出通知 ").append(clock(posted)).append(" · ").append(state.getString("trigger",""));
        for(android.service.notification.StatusBarNotification active:manager.getActiveNotifications()){
            if((active.getId()==NOTICE || active.getId()==TEST_NOTICE) && Build.VERSION.SDK_INT>=36){
                boolean promoted=(active.getNotification().flags&Notification.FLAG_PROMOTED_ONGOING)!=0;
                s.append(promoted?"\n当前通知已获系统提升":"\n当前通知已发出，系统尚未标为实时显示");break;
            }
        }
        long test=state.getLong("testDue",0);
        if(test>0)s.append("\n后台显示测试 ").append(clock(test)).append(" · 等待系统回调");
        return s.toString();
    }
    private static void enqueue(Context context,Intent intent,PendingResult result){
        Context c=context.getApplicationContext();
        WORK.execute(()->{
            try{reconcile(c,intent,System.currentTimeMillis());}
            catch(RuntimeException failure){Log.w("ClassReminder","Could not refresh class reminders",failure);}
            finally{if(result!=null)result.finish();}
        });
    }
    private static PendingIntent alarm(Context c,String action){
        Intent intent=new Intent(c,ClassReminder.class).setAction(action);
        return PendingIntent.getBroadcast(c,0,intent,PendingIntent.FLAG_IMMUTABLE);
    }
    private static void schedule(Context c,long next,String action){
        AlarmManager manager=c.getSystemService(AlarmManager.class);
        PendingIntent tick=alarm(c,action);
        if(next==Long.MAX_VALUE){manager.cancel(tick);return;}
        if(manager.canScheduleExactAlarms()){
            try{manager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,next,tick);return;}
            catch(SecurityException revoked){/* Permission can change between check and set. */}
        }
        manager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,next,tick);
    }
    static synchronized void reconcile(Context c,Intent intent,long now){
        NotificationManager manager=c.getSystemService(NotificationManager.class);
        SharedPreferences delivered=c.getSharedPreferences("class-delivery",0);
        SharedPreferences.Editor edit=delivered.edit();
        Map<String,?> previous=delivered.getAll();
        String action=intent==null?"":intent.getAction();
        String dismissed=DISMISS.equals(action)?intent.getStringExtra("occurrence"):null;
        boolean restoring=Intent.ACTION_BOOT_COMPLETED.equals(action);
        Set<String> current=new HashSet<>();
        long next=Long.MAX_VALUE;
        if(enabled(c) && manager.areNotificationsEnabled() && channel(c).getImportance()!=NotificationManager.IMPORTANCE_NONE){
            String snapshot=StationSync.savedPayload(c);
            JSONArray events=null;
            if(!snapshot.isEmpty())try{events=new JSONObject(snapshot).optJSONArray("events");}catch(JSONException ignored){}
            for(int i=0;events!=null && i<events.length();i++){
                TimetableSlot slot=TimetableSlot.parse(events.optJSONObject(i));
                if(slot==null || slot.start<=now || !slot.needsReminder())continue;
                long due=slot.start-ADVANCE;
                if(now<due){next=Math.min(next,due);continue;}
                JSONObject row=slot.row;
                String id=row.optString("id");
                String key=slot.start+"/"+(id.isEmpty()?row.optString("kind")+"/"+row.optString("title"):id);
                if(!current.add(key))continue;
                if(key.equals(dismissed)){
                    manager.cancel(key,NOTICE);edit.putString(key,HIDDEN);continue;
                }
                String content=new JSONArray().put(row.optString("title")).put(row.optString("place")).toString();
                Object old=previous.get(key);
                if(HIDDEN.equals(old) || (!restoring && content.equals(old)))continue;
                try{
                    post(c,manager,key,slot,now,restoring && old!=null);
                    if(old==null || restoring){
                        String trigger=TICK.equals(action)?"系统定时":RESUME.equals(action)?"打开应用时补发":restoring?"重启恢复":"课表核对";
                        recordPost(c,now,trigger);
                    }
                    edit.putString(key,content);
                }catch(SecurityException revoked){/* Recheck on the next permission or lifecycle event. */}
            }
        }
        for(String key:previous.keySet())if(!current.contains(key)){manager.cancel(key,NOTICE);edit.remove(key);}
        edit.apply();
        schedule(c,next,TICK);
        diagnostics(c).edit().putLong("next",next==Long.MAX_VALUE?0:next).apply();
    }
    private static void post(Context c,NotificationManager manager,String key,TimetableSlot slot,long now,boolean restoreQuietly){
        JSONObject row=slot.row;
        Intent hide=new Intent(c,ClassReminder.class).setAction(DISMISS)
            .setData(new Uri.Builder().scheme("station-reminder").authority("dismiss").appendPath(key).build()).putExtra("occurrence",key);
        PendingIntent dismiss=PendingIntent.getBroadcast(c,0,hide,PendingIntent.FLAG_IMMUTABLE);
        String place=row.optString("place");
        Notification.Builder card=countdown(c,"即将上课",row.optString("title"),
            row.optString("start")+" 上课 · "+(place.isEmpty()?"地点待核":place),now,slot.start);
        card.setContentIntent(StationWidget.open(c,"calendar",row.optString("id"))).setDeleteIntent(dismiss)
            .addAction(new Notification.Action.Builder(null,"收起本次提醒",dismiss).build());
        if(restoreQuietly)card.setGroup("class-restore").setGroupAlertBehavior(Notification.GROUP_ALERT_SUMMARY);
        manager.notify(key,NOTICE,buildForSystem(card));
    }
    private static void recordPost(Context c,long now,String trigger){
        diagnostics(c).edit().putLong("postedAt",now).putString("trigger",trigger).apply();
    }
    static void scheduleTest(Context c){
        long due=System.currentTimeMillis()+60_000L;
        diagnostics(c).edit().putLong("testDue",due).apply();
        schedule(c,due,PROBE);
    }
    private static void showTest(Context c,long now){
        long due=diagnostics(c).getLong("testDue",0);
        diagnostics(c).edit().remove("testDue").apply();
        NotificationManager manager=c.getSystemService(NotificationManager.class);
        if(due==0 || now<due || now-due>20*60_000L || !enabled(c) || !manager.areNotificationsEnabled() ||
            channel(c).getImportance()==NotificationManager.IMPORTANCE_NONE)return;
        Notification.Builder card=countdown(c,"课前提醒测试","课前提醒测试","后台显示测试 · 1 分钟后收起",now,now+60_000L)
            .setContentIntent(StationWidget.open(c,"calendar",""));
        try{
            manager.notify(TEST_NOTICE,buildForSystem(card));
            recordPost(c,now,"后台显示测试");
        }catch(SecurityException revoked){/* Notification permission changed during the test. */}
    }
    private static Notification buildForSystem(Notification.Builder card){
        Notification standard=card.build();
        if(Build.VERSION.SDK_INT>=36 && !standard.hasPromotableCharacteristics()){
            // Early Android 16 builds require colorization; newer builds qualify the standard card.
            Notification alternative=card.setColorized(true).build();
            if(alternative.hasPromotableCharacteristics())return alternative;
            return card.setColorized(false).build();
        }
        return standard;
    }
    private static Notification.Builder countdown(Context c,String publicTitle,String title,String text,long now,long end){
        int icon=StationWidget.resource(c,"drawable","class_bell");
        Notification publicCopy=new Notification.Builder(c,CHANNEL).setSmallIcon(icon)
            .setContentTitle(publicTitle).setContentText("解锁查看详情").setWhen(end).setShowWhen(true)
            .setUsesChronometer(true).setChronometerCountDown(true).setOngoing(true).build();
        Notification.Builder card=new Notification.Builder(c,CHANNEL).setSmallIcon(icon)
            .setContentTitle(title).setContentText(text)
            .setCategory(Notification.CATEGORY_EVENT).setWhen(end).setShowWhen(true).setUsesChronometer(true)
            .setChronometerCountDown(true).setOngoing(true).setOnlyAlertOnce(true).setTimeoutAfter(end-now)
            .setVisibility(Notification.VISIBILITY_PRIVATE).setPublicVersion(publicCopy);
        if(Build.VERSION.SDK_INT>=36){
            Bundle extras=new Bundle();extras.putBoolean("android.requestPromotedOngoing",true);card.addExtras(extras);
        }
        return card;
    }
}
