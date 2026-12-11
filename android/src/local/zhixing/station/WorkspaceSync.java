package local.zhixing.station;

import android.content.Context;
import android.content.SharedPreferences;
import android.webkit.JavascriptInterface;
import org.json.*;
import java.util.*;

final class WorkspaceSync {
    static final String SPACE="workspace";
    static final class Bridge {
        private final DiaryBook book;private final Runnable wake;private final Context context;
        Bridge(Context c,Runnable wake){this(c,DiarySync.workspace(c),wake);}
        Bridge(Context c,DiaryBook book,Runnable wake){context=c;this.book=book;this.wake=wake;}
        @JavascriptInterface public String read(){
            try{return (enabled(context)?book.view(SPACE):DiaryBook.empty(SPACE)).toString();}catch(Exception e){return "{}";}
        }
        @JavascriptInterface public String uuid(){return UUID.randomUUID().toString();}
        @JavascriptInterface public boolean save(String id,String text,int rev){
            return saveOnce(id,text,rev,UUID.randomUUID().toString());
        }
        @JavascriptInterface public boolean saveOnce(String id,String text,int rev,String opId){
            if(!enabled(context))return false;
            try{enqueue(book,id,text,rev,opId);wake.run();return true;}catch(Exception e){return false;}
        }
        @JavascriptInterface public boolean resolve(String id,boolean keep,int rev){
            if(!enabled(context))return false;
            try{book.resolve(SPACE,"work.set",id,keep,rev);if(id.equals("focus"))context.getSharedPreferences("work-focus-outbox",0).edit().remove("pending").commit();wake.run();return true;}catch(Exception e){return false;}
        }
    }
    static void enqueue(DiaryBook book,String id,String text,int rev)throws Exception{
        enqueue(book,id,text,rev,UUID.randomUUID().toString());
    }
    static void enqueue(DiaryBook book,String id,String text,int rev,String opId)throws Exception{
        book.enqueue(new JSONObject().put("schemaVersion",1).put("date",SPACE).put("type","work.set")
            .put("opId",opId).put("itemId",id).put("baseRev",rev)
            .put("text",text==null||text.equals("null")?JSONObject.NULL:text));
    }
    static void round(Context c,DeviceAccess device)throws Exception{
        recoverFocus(c);
        SharedPreferences prefs=c.getSharedPreferences("workspace-pages",0);
        Set<String> next=DiarySync.workRound(DiarySync.workspace(c),device,prefs.getStringSet("known",Collections.emptySet()));
        prefs.edit().putStringSet("known",next).commit();
        reconcileFocus(c);
    }
    static void reconcileFocus(Context c)throws Exception{
        JSONObject row=DiaryBook.find(DiarySync.workspace(c).view(SPACE).getJSONArray("entries"),"focus");
        if(row!=null && !row.has("syncState") && !row.isNull("text"))LiveStatus.accept(c,new JSONObject(row.getString("text")),row.getInt("rev"));
    }
    static void focusEdit(Context c,String value){
        if(!enabled(c))return;
        android.content.SharedPreferences prefs=c.getSharedPreferences("work-focus-outbox",0);
        try{
            JSONObject source=new JSONObject(value),out=new JSONObject();
            for(String k:new String[]{"duration","until","finished","focusCount"})out.put(k,source.get(k));
            // Keep a durable intent if the local encrypted store is temporarily unavailable.
            prefs.edit().putString("pending",out.toString()).commit();
            recoverFocus(c);
        }catch(Exception ignored){}
    }
    private static synchronized void recoverFocus(Context c)throws Exception{
        SharedPreferences prefs=c.getSharedPreferences("work-focus-outbox",0);
        DiaryBook book=DiarySync.workspace(c);
        String raw=prefs.getString("pending",null);
        JSONObject row=DiaryBook.find(book.view(SPACE).getJSONArray("entries"),"focus");
        if(row!=null && row.has("problem"))return;
        if(raw==null && !prefs.getBoolean("migrated",false)){
            JSONObject old=new JSONObject(LiveStatus.state(c));
            if(old.optLong("until")>0 || old.optInt("focusCount")>0 || old.optBoolean("finished")){
                JSONObject out=new JSONObject();
                for(String k:new String[]{"duration","until","finished","focusCount"})out.put(k,old.get(k));
                raw=out.toString();
            }
        }
        if(raw!=null && (row==null || !raw.equals(row.optString("text"))))
            enqueue(book,"focus",raw,row==null?0:row.getInt("rev"));
        prefs.edit().remove("pending").putBoolean("migrated",true).commit();
    }
    static boolean enabled(Context c){
        return StationSync.feature(StationSync.cachedDashboard(c),"workspace");
    }
}
