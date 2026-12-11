package local.zhixing.station;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import org.json.JSONArray;
import org.json.JSONObject;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.HashMap;
import java.util.Map;

/** Notify about actionable, newly committed changes using the same local journal as the inbox. */
final class ChangeNotice {
    private static final String CHANNEL = "study-changes";
    private static final int ID = 7022;

    static void afterSync(Context context, long previous) {
        if (previous < 0 || MainActivity.isForeground() ||
            context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return;
        try {
            ChangeJournal journal = ChangeJournal.open(context);
            if (journal.received() <= previous) return;
            JSONObject packet = StationSync.snapshot(context);
            if (packet == null) return;
            Map<String,JSONObject> events = index(packet.optJSONArray("events"));
            Map<String,JSONObject> activities = index(packet.optJSONArray("activities"));
            LocalDate today = LocalDate.now(ZoneId.of("Asia/Shanghai"));
            long before = 0;
            while (true) {
                JSONArray rows = new JSONArray(journal.history(before, 64));
                if (rows.length() == 0) return;
                for (int i = 0; i < rows.length(); i++) {
                    JSONObject change = rows.getJSONObject(i);
                    before = change.getLong("seq");
                    if (before <= previous) return;
                    String domain = change.optString("domain");
                    String id = change.optString("id");
                    boolean event = domain.equals("events");
                    JSONObject item = event ? events.get(id) : activities.get(id);
                    if ((!event && !domain.equals("activities")) || item == null ||
                        !isActionable(event, item, change, today)) continue;
                    publish(context, event, id, item.optString("title"));
                    return;
                }
            }
        } catch (Exception ignored) {
            // System notifications are optional. The committed item is still available in the inbox.
        }
    }
    private static Map<String,JSONObject> index(JSONArray rows) throws Exception {
        Map<String,JSONObject> result = new HashMap<>();
        if (rows != null) for (int i=0; i<rows.length(); i++) {
            JSONObject row = rows.getJSONObject(i);
            result.put(row.optString("id"),row);
        }
        return result;
    }
    private static boolean isActionable(boolean event, JSONObject item, JSONObject change, LocalDate today) {
        if (item.optBoolean("archived")) return false;
        if (!event && item.optString("category").equals("正式通知") && change.optString("action").equals("added")) return true;
        try {
            LocalDate date = LocalDate.parse(item.optString("date"));
            if (date.isBefore(today) || date.isAfter(today.plusDays(1))) return false;
        } catch (java.time.DateTimeException unknownDate) { return false; }
        if (change.optString("action").equals("added")) return true;
        JSONArray fields = change.optJSONArray("fields");
        if (fields == null) return false;
        for (int i=0; i<fields.length(); i++) {
            JSONObject field=fields.optJSONObject(i);
            if (field==null) continue;
            switch (field.optString("key")) {
                case "date": case "start": case "end": case "place": case "time": case "until": case "status": return true;
                default: break;
            }
        }
        return false;
    }
    private static void publish(Context c, boolean event, String id, String title) {
        NotificationManager manager=c.getSystemService(NotificationManager.class);
        if (manager==null || !manager.areNotificationsEnabled()) return;
        manager.createNotificationChannel(new NotificationChannel(CHANNEL,"课务与截止变更",NotificationManager.IMPORTANCE_DEFAULT));
        Intent open=new Intent(c,MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP|Intent.FLAG_ACTIVITY_SINGLE_TOP);
        if (event) open.putExtra("station.route","calendar").putExtra("station.id",id);
        PendingIntent tap=PendingIntent.getActivity(c,ID,open,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
        Notification hidden=new Notification.Builder(c,CHANNEL)
            .setSmallIcon(android.R.drawable.ic_dialog_info).setContentTitle("知行工作站").setContentText("学习安排有变化").build();
        Notification notification=new Notification.Builder(c,CHANNEL)
            .setSmallIcon(android.R.drawable.ic_dialog_info).setContentTitle(event?"临近课程安排有变化":"协会事项有变化")
            .setContentText(title).setVisibility(Notification.VISIBILITY_PRIVATE).setPublicVersion(hidden)
            .setContentIntent(tap).setAutoCancel(true).build();
        manager.notify(ID,notification);
    }
}
