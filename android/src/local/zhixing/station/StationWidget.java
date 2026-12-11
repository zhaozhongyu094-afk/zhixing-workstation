package local.zhixing.station;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.net.Uri;
import android.util.SizeF;
import android.view.View;
import android.widget.RemoteViews;
import org.json.JSONArray;
import org.json.JSONObject;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.LinkedHashMap;
import java.util.Map;

/** Read-only widget. Only system-managed home-screen hosts receive event details. */
public final class StationWidget extends AppWidgetProvider {
    private static final String TICK="local.zhixing.station.WIDGET_BOUNDARY";
    static final class Entry {
        final String route,id,label,title;
        final long sortTime;
        final int order;
        Entry(String route,JSONObject row,String label,long time,int order){
            this.route=route;this.id=row.optString("id");this.title=row.optString("title");
            this.label=label;this.sortTime=time;this.order=order;
        }
    }
    static final class Agenda {
        TimetableSlot lead;
        long boundary;
        final List<Entry> other=new ArrayList<>();
        Agenda(JSONObject snapshot,long now,LocalDate today){
            boundary=today.plusDays(1).atStartOfDay(TimetableSlot.CHINA).toInstant().toEpochMilli();
            List<TimetableSlot> slots=new ArrayList<>();
            JSONArray events=snapshot.optJSONArray("events");
            for(int i=0;events!=null && i<events.length();i++){
                TimetableSlot slot=TimetableSlot.parse(events.optJSONObject(i));
                if(slot==null || slot.day.isBefore(today))continue;
                if(slot.day.equals(today))slots.add(slot);
                if(slot.end>now && slot.isCourse() && (lead==null || slot.start<lead.start))lead=slot;
                if(slot.start>now)boundary=Math.min(slot.start,boundary);
                if(slot.end>now)boundary=Math.min(slot.end,boundary);
            }
            for(TimetableSlot slot:slots){
                if(slot==lead)continue;
                boolean past=slot.end<=now;
                other.add(new Entry("calendar",slot.row,slot.row.optString("start"),past?-slot.end:slot.start,past?2:0));
            }
            addDated(snapshot.optJSONArray("activities"),"activities","date",today,now);
            addDated(snapshot.optJSONArray("tasks"),"tasks","due",today,now);
            other.sort(Comparator.comparingInt((Entry x)->x.order).thenComparingLong(x->x.sortTime).thenComparing(x->x.title));
        }
        private void addDated(JSONArray rows,String route,String dateKey,LocalDate today,long now){
            for(int i=0;rows!=null && i<rows.length();i++){
                JSONObject row=rows.optJSONObject(i);
                if(row==null || TimetableSlot.cancelled(row) || row.optBoolean("archived") || row.optBoolean("done")
                    || !today.toString().equals(row.optString(dateKey)) || !row.optString("until").isEmpty())continue;
                String time=row.optString("time");
                String category="tasks".equals(route)?"待办":row.optString("category","协会事项");
                if(time.isEmpty()){other.add(new Entry(route,row,category,0,1));continue;}
                try{
                    long stamp=TimetableSlot.at(today,time);
                    if(stamp>=now)boundary=Math.min(boundary,stamp+1000);
                    other.add(new Entry(route,row,time,stamp<now?-stamp:stamp,stamp<now?2:0));
                }catch(Exception ignored){other.add(new Entry(route,row,category,0,1));}
            }
        }
    }
    static int resource(Context c,String kind,String name){return c.getResources().getIdentifier(name,kind,c.getPackageName());}
    static PendingIntent open(Context c,String route,String id){
        Intent i=new Intent(c,MainActivity.class).setData(new Uri.Builder().scheme("station-widget").authority("open").appendPath(route).appendPath(id).build()).putExtra("station.route",route).putExtra("station.id",id)
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP|Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(c,"focus".equals(route)?703:(id.isEmpty()?702:704),i,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
    }
    private static PendingIntent tick(Context c){return PendingIntent.getBroadcast(c,701,new Intent(c,StationWidget.class).setAction(TICK),PendingIntent.FLAG_IMMUTABLE);}
    @Override public void onReceive(Context c,Intent intent){
        String action=intent.getAction();
        if(TICK.equals(action)||Intent.ACTION_TIME_CHANGED.equals(action)||Intent.ACTION_TIMEZONE_CHANGED.equals(action))update(c);
        else super.onReceive(c,intent);
    }
    @Override public void onUpdate(Context c,AppWidgetManager manager,int[] ids){update(c);}
    @Override public void onAppWidgetOptionsChanged(Context c,AppWidgetManager manager,int id,Bundle options){update(c);}
    @Override public void onDisabled(Context c){c.getSystemService(AlarmManager.class).cancel(tick(c));}
    public static synchronized void update(Context context){
        Context c=context.getApplicationContext();
        AppWidgetManager m=AppWidgetManager.getInstance(c);
        int[] ids=m.getAppWidgetIds(new ComponentName(c,StationWidget.class));if(ids.length==0)return;
        long now=System.currentTimeMillis();
        LocalDate today=Instant.ofEpochMilli(now).atZone(TimetableSlot.CHINA).toLocalDate();
        String saved=StationSync.savedPayload(c);
        JSONObject snapshot=new JSONObject();
        try{snapshot=new JSONObject(saved);}catch(Exception ignored){}
        Agenda agenda=new Agenda(snapshot,now,today);
        for(int id:ids){
            Bundle opts=m.getAppWidgetOptions(id);
            boolean privateHost=(opts.getInt(AppWidgetManager.OPTION_APPWIDGET_HOST_CATEGORY,1)&android.appwidget.AppWidgetProviderInfo.WIDGET_CATEGORY_KEYGUARD)!=0;
            List<SizeF> sizes=opts.getParcelableArrayList(AppWidgetManager.OPTION_APPWIDGET_SIZES,SizeF.class);
            RemoteViews view;
            if(sizes!=null && !sizes.isEmpty()){
                Map<SizeF,RemoteViews> layouts=new LinkedHashMap<>();
                layouts.put(new SizeF(100,60),layout(c,agenda,today,now,saved.isEmpty(),privateHost,0));
                layouts.put(new SizeF(220,96),layout(c,agenda,today,now,saved.isEmpty(),privateHost,2));
                layouts.put(new SizeF(220,166),layout(c,agenda,today,now,saved.isEmpty(),privateHost,4));
                view=new RemoteViews(layouts);
            }else{
                int w=opts.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH,250),h=opts.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT,110);
                view=layout(c,agenda,today,now,saved.isEmpty(),privateHost,w<220||h<96?0:h>=166?4:2);
            }
            m.updateAppWidget(id,view);
        }
        c.getSystemService(AlarmManager.class).set(AlarmManager.RTC,agenda.boundary,tick(c));
    }
    private static RemoteViews layout(Context c,Agenda agenda,LocalDate today,long now,boolean empty,boolean privateHost,int limit){
        TimetableSlot lead=privateHost?null:agenda.lead;
        String status="今日课表",clock="",title="暂无已排课程",room="查看周课表",item="";
        if(privateHost){title="知行工作站";room="解锁后查看课表";}
        else if(empty && DeviceAccess.restricted(c)){title="课表访问受限";room="打开工作站查看授权";}
        else if(empty){title="尚无课表缓存";room="打开工作站同步";}
        else if(lead!=null){
            String day=lead.day.equals(today)?"今天":lead.day.equals(today.plusDays(1))?"明天":lead.day.getMonthValue()+"月"+lead.day.getDayOfMonth()+"日";
            status=(lead.start<=now?"进行中":"下一场")+" · "+day;
            clock=lead.row.optString("start")+"–"+lead.row.optString("end");title=lead.row.optString("title","课程或实验");
            room=lead.row.optString("place");if(room.isEmpty())room="地点待核";
            item=lead.row.optString("id");
        }
        RemoteViews v=new RemoteViews(c.getPackageName(),resource(c,"layout","station_widget"));
        v.setTextViewText(resource(c,"id","widget_status"),status);v.setTextViewText(resource(c,"id","widget_clock"),clock);
        v.setViewVisibility(resource(c,"id","widget_clock"),lead==null?View.GONE:View.VISIBLE);
        int titleId=resource(c,"id","widget_title");
        v.setTextViewText(titleId,title);v.setInt(titleId,"setMaxLines",limit==4?2:1);
        v.setTextViewText(resource(c,"id","widget_room"),room);
        v.setContentDescription(resource(c,"id","widget_lead"),status+"，"+clock+" "+title+"，"+room);
        v.setOnClickPendingIntent(resource(c,"id","widget_open"),open(c,"calendar",item));
        v.setOnClickPendingIntent(resource(c,"id","widget_focus"),open(c,"focus",""));
        int container=resource(c,"id","widget_rows");v.removeAllViews(container);
        boolean show=limit>0 && !privateHost && !empty;
        v.setViewVisibility(resource(c,"id","widget_agenda"),show?View.VISIBLE:View.GONE);
        if(show){
            int count=agenda.other.size();
            v.setTextViewText(resource(c,"id","widget_count"),count==0?"今天无其他日程":"今日其他 · "+count+" 项");
            for(int i=0;i<Math.min(count,limit);i++){
                Entry e=agenda.other.get(i);
                RemoteViews row=new RemoteViews(c.getPackageName(),resource(c,"layout","widget_agenda_row"));
                int line=resource(c,"id","widget_line");
                row.setTextViewText(line,e.label+"  "+e.title);
                row.setTextColor(line,e.order==2?0xFFD7E4E1:0xFFFFFFFF);
                row.setContentDescription(line,(e.order==2?"已过，":"")+e.label+"，"+e.title);
                row.setOnClickPendingIntent(line,open(c,e.route,e.id));
                v.addView(container,row);
            }
        }
        return v;
    }
}
