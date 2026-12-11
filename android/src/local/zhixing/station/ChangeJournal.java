package local.zhixing.station;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;
import android.webkit.JavascriptInterface;
import java.io.IOException;
import java.util.TreeMap;
import org.json.JSONArray;
import org.json.JSONObject;

/** Reception is contiguous. A personal reading position is kept by the UI independently. */
final class ChangeJournal extends SQLiteOpenHelper {
    private static ChangeJournal instance;
    static synchronized ChangeJournal open(Context context){
        if(instance==null)instance=new ChangeJournal(context.getApplicationContext());
        return instance;
    }
    private final Context context;
    private ChangeJournal(Context c){super(c,"received-changes.sqlite3",null,1);context=c;}
    @Override public void onCreate(SQLiteDatabase db){
        db.execSQL("CREATE TABLE changes(seq INTEGER PRIMARY KEY, entry TEXT NOT NULL)");
        db.execSQL("CREATE TABLE stream(current INTEGER NOT NULL)");
    }
    @Override public void onUpgrade(SQLiteDatabase db,int from,int to){throw new IllegalStateException("未知的消息库版本");}
    synchronized long received(){
        try(Cursor c=getReadableDatabase().rawQuery("SELECT current FROM stream",null)){return c.moveToFirst()?c.getLong(0):-1;}
    }
    private static TreeMap<Long,JSONObject> order(JSONArray items,long head)throws Exception{
        TreeMap<Long,JSONObject> ordered=new TreeMap<>();
        for(int i=0;i<items.length();i++){
            JSONObject item=items.getJSONObject(i);long seq=item.getLong("seq");
            if(seq<1 || item.optString("id").isEmpty() || item.optString("domain").isEmpty())throw new IOException("变更消息格式无效");
            if(seq<=head && ordered.put(seq,item)!=null)throw new IOException("变更序号重复");
        }
        return ordered;
    }
    private static void write(SQLiteDatabase db,long seq,JSONObject item)throws Exception{
        ContentValues values=new ContentValues();values.put("seq",seq);values.put("entry",item.toString());
        if(db.insertWithOnConflict("changes",null,values,SQLiteDatabase.CONFLICT_IGNORE)<0){
            try(Cursor c=db.rawQuery("SELECT entry FROM changes WHERE seq=?",new String[]{Long.toString(seq)})){
                if(!c.moveToFirst() || !c.getString(0).equals(item.toString()))throw new IOException("变更序号冲突");
            }
        }
    }
    synchronized long accept(JSONArray items,long head)throws Exception{
        if(head<0)throw new IOException("变更版本无效");
        TreeMap<Long,JSONObject> ordered=order(items,head);
        SQLiteDatabase db=getWritableDatabase();db.beginTransaction();
        try{
            long at=received();
            if(at<0){
                // The initial snapshot establishes the baseline. Its recent history remains browsable.
                for(Long seq:ordered.keySet())write(db,seq,ordered.get(seq));
                db.execSQL("INSERT INTO stream(current) VALUES (?)",new Object[]{head});at=head;
            }else{
                long prior=at;
                while(ordered.containsKey(at+1)){at++;write(db,at,ordered.get(at));}
                if(prior!=at)db.execSQL("UPDATE stream SET current=?",new Object[]{at});
            }
            db.setTransactionSuccessful();return at;
        }finally{db.endTransaction();}
    }
    private JSONArray rows(long before,int limit){
        JSONArray out=new JSONArray();
        String query=before>0?"SELECT entry FROM changes WHERE seq<? ORDER BY seq DESC LIMIT ?":"SELECT entry FROM changes ORDER BY seq DESC LIMIT ?";
        String n=Integer.toString(Math.max(1,Math.min(limit,100)));
        String[] args=before>0?new String[]{Long.toString(before),n}:new String[]{n};
        try(Cursor c=getReadableDatabase().rawQuery(query,args)){
            while(c.moveToNext())out.put(new JSONObject(c.getString(0)));
        }catch(org.json.JSONException bad){throw new IllegalStateException(bad);}
        return out;
    }
    @JavascriptInterface public String history(long beforeSeq,int limit){return DeviceAccess.restricted(context)?"[]":rows(beforeSeq,limit).toString();}
    void decorate(JSONObject snapshot)throws Exception{
        if(!snapshot.has("journalHead"))return;
        long at=received(),head=snapshot.getLong("journalHead");
        snapshot.put("journalReceived",Math.max(0,at)).put("journalPending",at<0?0:Math.max(0,head-at));
        if(at>=0)snapshot.put("changes",rows(0,60));
    }
    boolean recover(DeviceAccess device,byte[] key,JSONObject packet,java.util.function.BooleanSupplier wanted)throws Exception{
        if(!packet.has("journalHead"))return false;
        long head=packet.getLong("journalHead");JSONArray recent=packet.optJSONArray("changes");if(recent==null)recent=new JSONArray();
        long current=accept(recent,head);
        for(int i=0;i<4 && current<head && wanted.getAsBoolean();i++){
            long page=current/16;
            DeviceAccess.Reply response=device.get("op=history&page="+page,DeviceAccess.JSON_LIMIT);
            JSONObject data=StationSync.unseal(response.json,key,"zhixing-feed-v2/"+page);
            if(data.getLong("page")!=page || data.getJSONArray("items").length()>16)throw new IOException("变更分页不符");
            long next=accept(data.getJSONArray("items"),head);
            if(next<=current)throw new IOException("变更分页尚未到齐");
            current=accept(recent,head);
        }
        return current<head;
    }
}
