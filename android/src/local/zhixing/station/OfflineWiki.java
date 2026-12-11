package local.zhixing.station;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;
import android.webkit.JavascriptInterface;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.InputStreamReader;
import android.util.JsonReader;
import android.util.JsonToken;
import java.util.Map;
import java.util.HashMap;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;

final class OfflineWiki extends SQLiteOpenHelper {
    private static OfflineWiki instance;
    static synchronized OfflineWiki open(Context context){
        if(instance==null)instance=new OfflineWiki(context.getApplicationContext());
        return instance;
    }
    private final Context context;
    private OfflineWiki(Context context){super(context,"offline-wiki.sqlite3",null,2);this.context=context;}
    @Override public void onCreate(SQLiteDatabase db){
        db.execSQL("CREATE TABLE notes(path TEXT PRIMARY KEY,title TEXT NOT NULL,updated TEXT,summary TEXT,body TEXT NOT NULL,bucket INTEGER NOT NULL DEFAULT -1)");
        createSyncState(db);
    }
    @Override public void onUpgrade(SQLiteDatabase db,int oldVersion,int newVersion){
        if(oldVersion==1 && newVersion==2){
            db.execSQL("ALTER TABLE notes ADD COLUMN bucket INTEGER NOT NULL DEFAULT -1");
            createSyncState(db);
        }else throw new IllegalStateException("未知的离线笔记版本");
    }

    private static void createSyncState(SQLiteDatabase db){
        db.execSQL("CREATE TABLE wiki_sync(id INTEGER PRIMARY KEY, value TEXT NOT NULL)");
    }
    Map<Integer,String> syncState(){
        Map<Integer,String> state=new HashMap<>();
        try(Cursor c=getReadableDatabase().rawQuery("SELECT id,value FROM wiki_sync",null)){
            while(c.moveToNext())state.put(c.getInt(0),c.getString(1));
        }
        return state;
    }
    private static void remember(SQLiteDatabase db,int id,String value){
        ContentValues values=new ContentValues();values.put("id",id);values.put("value",value);
        db.insertWithOnConflict("wiki_sync",null,values,SQLiteDatabase.CONFLICT_REPLACE);
    }
    private static void insertNote(SQLiteDatabase db,ContentValues values,int bucket)throws IOException{
        String path=values.getAsString("path");
        if(path==null || !(path.startsWith("wiki/")||path.startsWith("raw/40-Learning/")||path.startsWith("raw/10-Projects/"))||
            !path.endsWith(".md")||path.indexOf(92)>=0||path.contains("/../")||path.contains("/./")||path.contains("//"))
            throw new IOException("笔记路径不符");
        if(values.size()!=5 || values.getAsString("body")==null || values.getAsString("body").getBytes(StandardCharsets.UTF_8).length>1536*1024)
            throw new IOException("笔记字段或长度不符");
        values.put("bucket",bucket);
        db.insertOrThrow("notes",null,values);
    }
    private static int importGroup(SQLiteDatabase db,int bucket,File file)throws Exception{
        int count=0;
        try(JsonReader reader=new JsonReader(new InputStreamReader(new FileInputStream(file),StandardCharsets.UTF_8))){
            reader.beginArray();
            while(reader.hasNext()){
                reader.beginObject();ContentValues values=new ContentValues();
                while(reader.hasNext()){
                    String name=reader.nextName();
                    if(!("path".equals(name)||"title".equals(name)||"body".equals(name)||"summary".equals(name)||"updated".equals(name))||
                       values.containsKey(name)||reader.peek()!=JsonToken.STRING)throw new IOException("笔记字段不符");
                    values.put(name,reader.nextString());
                }
                reader.endObject();insertNote(db,values,bucket);if(++count>10000)throw new IOException("笔记过多");
            }
            reader.endArray();if(reader.peek()!=JsonToken.END_DOCUMENT)throw new IOException("分组内容不完整");
        }
        return count;
    }
    void applyCloud(JSONArray groups,File[] changed,int total,String etag,String commit,String keyId,
                    java.util.function.BooleanSupplier active)throws Exception{
        SQLiteDatabase db=getWritableDatabase();db.beginTransaction();
        try{
            Map<Integer,String> before=syncState();
            db.delete("notes","bucket=-1",null);
            for(int i=0;i<8;i++){
                JSONObject group=groups.getJSONObject(i);String hash=group.getString("hash");
                if(changed[i]==null){
                    if(!hash.equals(before.get(i)))throw new IOException("本地版本已变更，请刷新");
                    continue;
                }
                db.delete("notes","bucket=?",new String[]{Integer.toString(i)});
                if(importGroup(db,i,changed[i])!=group.getInt("count"))throw new IOException("分组篇数不符");
                remember(db,i,hash);
            }
            if(android.database.DatabaseUtils.queryNumEntries(db,"notes")!=total || !active.getAsBoolean())throw new IOException("同步已取消或篇数不符");
            remember(db,-1,etag);remember(db,-2,commit);remember(db,-3,keyId);
            db.setTransactionSuccessful();
        }finally{db.endTransaction();}
    }
    @JavascriptInterface public String commit(){
        if(DeviceAccess.restricted(context))return "";
        String value=syncState().get(-2);return value==null?"":value;
    }

    int importFile(InputStream in) throws IOException,JSONException {
        if(in==null)throw new IOException("无法打开文件");
        ByteArrayOutputStream out=new ByteArrayOutputStream();
        byte[] buf=new byte[8192];int n;
        while((n=in.read(buf))!=-1){
            if(out.size()+n>32*1024*1024)throw new IOException("笔记包超过 32 MiB");
            out.write(buf,0,n);
        }
        JSONObject file=new JSONObject(out.toString("UTF-8"));
        if(!"zhixing-wiki-v1".equals(file.getString("format")))throw new IOException("格式不符");
        JSONArray rows=file.getJSONArray("documents");int count=rows.length();
        if(count==0||count>10000||count!=file.getInt("count"))throw new IOException("篇数不符");
        SQLiteDatabase db=getWritableDatabase();db.beginTransaction();
        try{
            db.delete("notes",null,null);
            db.delete("wiki_sync",null,null);
            for(int i=0;i<count;i++){
                JSONObject row=rows.getJSONObject(i);
                ContentValues values=new ContentValues();
                for(String field:new String[]{"path","title","updated","summary","body"}){
                    Object value=row.get(field);
                    if(!(value instanceof String))throw new IOException("笔记字段不符");
                    values.put(field,(String)value);
                }
                insertNote(db,values,-1);
            }
            db.setTransactionSuccessful();return count;
        }finally{db.endTransaction();}
    }
    @JavascriptInterface public String catalog(){
        if(DeviceAccess.restricted(context))return "[]";
        JSONArray arr=new JSONArray();
        try(Cursor c=getReadableDatabase().rawQuery("SELECT path,title,updated,summary FROM notes ORDER BY updated DESC,title",null)){
            MessageDigest digest=MessageDigest.getInstance("SHA-256");
            while(c.moveToNext()){
                JSONObject row=new JSONObject();
                for(int i=0;i<c.getColumnCount();i++)row.put(c.getColumnName(i),c.getString(i));
                row.put("sourceRef",DeviceAccess.hex(digest.digest(c.getString(0).getBytes(StandardCharsets.UTF_8))));
                arr.put(row);
            }
        }catch(JSONException | NoSuchAlgorithmException e){throw new IllegalStateException(e);}
        return arr.toString();
    }
    @JavascriptInterface public String matches(String q){
        JSONArray result=new JSONArray();
        if(DeviceAccess.restricted(context)||q==null||q.trim().isEmpty())return result.toString();
        try(Cursor c=getReadableDatabase().rawQuery("SELECT path FROM notes WHERE instr(lower(body),lower(?))>0",new String[]{q})){
            while(c.moveToNext())result.put(c.getString(0));
        }
        return result.toString();
    }
    @JavascriptInterface public String body(String path){
        if(DeviceAccess.restricted(context))return null;
        try(Cursor c=getReadableDatabase().rawQuery("SELECT body FROM notes WHERE path=?",new String[]{path})){
            return c.moveToFirst()?c.getString(0):null;
        }
    }
}

