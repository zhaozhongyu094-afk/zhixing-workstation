package local.zhixing.station;

import android.Manifest;
import android.app.*;
import android.content.*;
import android.os.Build;
import org.json.*;
import org.junit.*;
import org.junit.runner.RunWith;
import org.robolectric.*;
import org.robolectric.annotation.Config;
import org.robolectric.shadows.ShadowAlarmManager;
import org.robolectric.shadows.ShadowNotificationManager;
import java.time.LocalDate;
import static org.junit.Assert.*;

@RunWith(RobolectricTestRunner.class)
@Config(sdk={34,35,36})
public class ClassReminderTest {
    private static final LocalDate DAY=LocalDate.of(2026,11,30);
    private Context app;
    private ShadowAlarmManager alarms;
    private ShadowNotificationManager notices;
    private final long start=TimetableSlot.at(DAY,"08:00"),due=start-ClassReminder.ADVANCE;
    @Before public void setup(){
        Application application=RuntimeEnvironment.getApplication();app=application;
        Shadows.shadowOf(application).grantPermissions(Manifest.permission.POST_NOTIFICATIONS);
        alarms=Shadows.shadowOf(app.getSystemService(AlarmManager.class));
        notices=Shadows.shadowOf(app.getSystemService(NotificationManager.class));
        ShadowAlarmManager.setCanScheduleExactAlarms(true);
    }
    private JSONObject lesson(String id,String time)throws Exception{
        return new JSONObject().put("id",id).put("date",DAY.toString()).put("start",time).put("end","10:40")
            .put("kind","理论课").put("title","测试课程").put("place","综合楼 A203");
    }
    private void snapshot(JSONObject... rows)throws Exception{
        JSONArray events=new JSONArray();for(JSONObject row:rows)events.put(row);
        app.getSharedPreferences("phone",0).edit().putString("snapshot",new JSONObject().put("events",events).toString()).commit();
    }
    private void tick(long now){ClassReminder.reconcile(app,null,now);}
    private Notification notice(String id){return notices.getNotification(start+"/"+id,6503);}
    @Test public void scheduledBroadcastPostsWithoutOpeningAnActivity()throws Exception{
        long now=System.currentTimeMillis();
        java.time.ZonedDateTime future=java.time.Instant.ofEpochMilli(now+10*60000).atZone(TimetableSlot.CHINA);
        String time=future.toLocalTime().withSecond(0).withNano(0).toString();
        JSONObject row=lesson("bg",time).put("date",future.toLocalDate().toString()).put("end","23:59:59");
        long course=TimetableSlot.at(future.toLocalDate(),time);
        snapshot(row);
        tick(course-ClassReminder.ADVANCE-1000);
        Intent broadcast=Shadows.shadowOf(alarms.peekNextScheduledAlarm().operation).getSavedIntent();
        new ClassReminder().onReceive(app,broadcast);
        Notification n=notices.getNotification(course+"/bg",6503);
        assertNotNull(n);
        assertEquals(NotificationManager.IMPORTANCE_HIGH,ClassReminder.channel(app).getImportance());
        assertEquals(course,n.when);
        assertEquals(course,n.publicVersion.when);
        assertTrue(n.publicVersion.extras.getBoolean(Notification.EXTRA_CHRONOMETER_COUNT_DOWN));
        assertFalse(n.publicVersion.extras.getString(Notification.EXTRA_TITLE).contains("测试课程"));
        assertTrue(ClassReminder.details(app).contains("系统定时"));
        assertTrue(ClassReminder.details(app).contains("上次系统定时回调"));
        if(Build.VERSION.SDK_INT>=36)assertTrue(n.hasPromotableCharacteristics());
    }
    @Test public void testNotificationRequiresItsOwnSystemCallbackAndExpires()throws Exception{
        ClassReminder.scheduleTest(app);
        Intent test=Shadows.shadowOf(alarms.peekNextScheduledAlarm().operation).getSavedIntent();
        assertNotEquals("local.zhixing.station.CLASS_REMIND",test.getAction());
        app.getSharedPreferences("class-reminder-state",0).edit().putLong("testDue",System.currentTimeMillis()-500).commit();
        ClassReminder.reconcile(app,new Intent(ClassReminder.RESUME),System.currentTimeMillis());
        assertNull(notices.getNotification(6504));
        new ClassReminder().onReceive(app,test);
        Notification preview=notices.getNotification(6504);
        assertNotNull(preview);assertEquals(60000,preview.getTimeoutAfter());
        assertTrue(ClassReminder.details(app).contains("后台显示测试"));
        assertFalse(app.getSharedPreferences("class-reminder-state",0).contains("testDue"));
        assertFalse(app.getSharedPreferences("phone",0).contains("snapshot"));
    }
    @Test public void existingChannelKeepsUserSettings(){
        app.getSystemService(NotificationManager.class).createNotificationChannel(
            new NotificationChannel(ClassReminder.CHANNEL,"旧课前提醒",NotificationManager.IMPORTANCE_LOW));
        assertEquals(NotificationManager.IMPORTANCE_LOW,ClassReminder.channel(app).getImportance());
        assertTrue(ClassReminder.details(app).contains("横幅"));
    }
    @Test public void boundariesAndPresentation()throws Exception{
        snapshot(lesson("a","08:00"),lesson("b","09:00").put("kind","电路实验"));
        tick(due-1);
        assertNull(notice("a"));assertEquals(1,alarms.getScheduledAlarms().size());
        ShadowAlarmManager.ScheduledAlarm timer=alarms.peekNextScheduledAlarm();
        assertEquals(due,timer.getTriggerAtMs());assertEquals(0,timer.getWindowLengthMs());assertTrue(timer.isAllowWhileIdle());
        assertEquals(AlarmManager.RTC_WAKEUP,timer.getType());
        Intent alarm=Shadows.shadowOf(timer.operation).getSavedIntent();
        assertEquals(ClassReminder.class.getName(),alarm.getComponent().getClassName());
        ClassReminder.reconcile(app,alarm,due);Notification n=notice("a");assertNotNull(n);
        assertEquals(start,n.when);assertEquals(20*60000,n.getTimeoutAfter());assertEquals(Notification.CATEGORY_EVENT,n.category);
        assertTrue(n.extras.getBoolean(Notification.EXTRA_CHRONOMETER_COUNT_DOWN));
        assertTrue(n.extras.getBoolean(Notification.EXTRA_SHOW_CHRONOMETER));
        assertEquals(Build.VERSION.SDK_INT>=36,n.extras.getBoolean("android.requestPromotedOngoing"));
        assertEquals(Notification.VISIBILITY_PRIVATE,n.visibility);assertNotNull(n.publicVersion);
        assertFalse(n.publicVersion.extras.getString(Notification.EXTRA_TEXT).contains("A203"));
        assertEquals("a",Shadows.shadowOf(n.contentIntent).getSavedIntent().getStringExtra("station.id"));
        tick(due+60000);assertEquals(n.getTimeoutAfter(),notice("a").getTimeoutAfter());
        assertEquals(TimetableSlot.at(DAY,"08:40"),alarms.peekNextScheduledAlarm().getTriggerAtMs());
        tick(start);assertNull(notice("a"));
    }
    @Test public void editsDismissalAndConcurrentCourses()throws Exception{
        JSONObject a=lesson("a","08:00"),b=lesson("b","08:00");
        snapshot(a,b);tick(due);assertNotNull(notice("a"));assertNotNull(notice("b"));
        a.put("place","新实验室");snapshot(a,b);tick(due+1000);
        assertTrue(notice("a").extras.getString(Notification.EXTRA_TEXT).contains("新实验室"));
        assertTrue((notice("a").flags&Notification.FLAG_ONLY_ALERT_ONCE)!=0);
        Intent hide=Shadows.shadowOf(notice("a").actions[0].actionIntent).getSavedIntent();
        ClassReminder.reconcile(app,hide,due+2000);
        tick(due+3000);assertNull(notice("a"));assertNotNull(notice("b"));
        ClassReminder.reconcile(app,new Intent(Intent.ACTION_BOOT_COMPLETED),due+4000);
        assertNull(notice("a"));assertNotNull(notice("b"));
        a.put("start","09:30");b.put("status","已取消");snapshot(a,b);tick(due+5000);
        assertNull(notice("b"));assertEquals(TimetableSlot.at(DAY,"09:10"),alarms.peekNextScheduledAlarm().getTriggerAtMs());
        snapshot();tick(due+6000);assertTrue(alarms.getScheduledAlarms().isEmpty());
    }
    @Test public void ordinaryAlarmPermissionsAndLateWakeup()throws Exception{
        ShadowAlarmManager.setCanScheduleExactAlarms(false);
        snapshot(lesson("a","08:00"));tick(due-1000);
        assertTrue(alarms.peekNextScheduledAlarm().isAllowWhileIdle());assertNotEquals(0,alarms.peekNextScheduledAlarm().getWindowLengthMs());
        notices.setNotificationsEnabled(false);tick(due);assertNull(notice("a"));assertTrue(alarms.getScheduledAlarms().isEmpty());
        notices.setNotificationsEnabled(true);tick(due+12*60000);assertEquals(8*60000,notice("a").getTimeoutAfter());
        app.getSharedPreferences("class-settings",0).edit().putBoolean("enabled",false).commit();tick(due+13*60000);
        assertNull(notice("a"));assertTrue(alarms.getScheduledAlarms().isEmpty());
        app.getSharedPreferences("class-settings",0).edit().putBoolean("enabled",true).commit();tick(start+1000);assertNull(notice("a"));
    }
    @Test public void rebuildAndMidnight()throws Exception{
        snapshot(lesson("bad-date","08:00").put("date",""),lesson("uncertain","08:00").put("status","周次待核"),
            lesson("cancel","08:00").put("cancelled",true),lesson("task","08:00").put("kind","待办"),
            lesson("late","00:10").put("date",DAY.plusDays(1).toString()).put("status","上课地点待核"));
        for(String action:new String[]{Intent.ACTION_BOOT_COMPLETED,Intent.ACTION_MY_PACKAGE_REPLACED,Intent.ACTION_TIME_CHANGED,
            Intent.ACTION_TIMEZONE_CHANGED,AlarmManager.ACTION_SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED}){
            ClassReminder.reconcile(app,new Intent(action),due-2000);
            assertEquals(1,alarms.getScheduledAlarms().size());assertEquals(TimetableSlot.at(DAY,"23:50"),alarms.peekNextScheduledAlarm().getTriggerAtMs());
        }
    }
}
