package local.zhixing.station;

import org.json.JSONObject;
import java.time.*;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;

/** A dated occurrence shared by the timetable widget and offline reminders. */
final class TimetableSlot {
    static final ZoneId CHINA=ZoneId.of("Asia/Shanghai");
    private static final Set<String> CANCELLED=new HashSet<>(Arrays.asList("已取消","取消","已撤销","已停课","停课"));
    private static final Set<String> COURSES=new HashSet<>(Arrays.asList("理论课","课程","网课","数电实验","电路实验","实验","实验课","课程实验","实践","实践课","其他教学环节","考试","智慧树网课考试"));

    final JSONObject row;
    final LocalDate day;
    final long start,end;

    private TimetableSlot(JSONObject row,LocalDate day,long start,long end){
        this.row=row;this.day=day;this.start=start;this.end=end;
    }
    static long at(LocalDate day,String clock){
        return day.atTime(LocalTime.parse(clock)).atZone(CHINA).toInstant().toEpochMilli();
    }
    static boolean cancelled(JSONObject row){
        return row.optBoolean("cancelled") || CANCELLED.contains(row.optString("status"));
    }
    static TimetableSlot parse(JSONObject row){
        if(row==null || cancelled(row) || row.optBoolean("archived"))return null;
        try{
            LocalDate day=LocalDate.parse(row.optString("date"));
            long start=at(day,row.optString("start")),end=at(day,row.optString("end"));
            return start<end?new TimetableSlot(row,day,start,end):null;
        }catch(DateTimeException invalid){return null;}
    }
    boolean isCourse(){return COURSES.contains(row.optString("kind"));}
    boolean needsReminder(){
        if(!isCourse() || row.optString("kind").contains("考试") || row.optString("title").trim().isEmpty())return false;
        String status=row.optString("status");
        return !(status.contains("待") && !status.contains("地点待") && !status.contains("教室待"));
    }
}
