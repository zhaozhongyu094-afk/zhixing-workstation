package local.zhixing.station;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.webkit.JavascriptInterface;
import org.json.*;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.util.*;
import javax.crypto.*;
import javax.crypto.spec.*;

final class DiarySync {
    interface Link {
        String identity();
        DeviceAccess.Reply exchange(String method,String query,JSONObject body)throws Exception;
        byte[] unwrap(String value)throws Exception;
    }
    private static DiaryBook instance;
    static synchronized DiaryBook book(Context c){
        if(instance==null)instance=new DiaryBook(new Vault(c,"diary-private-v1"));return instance;
    }
    private static DiaryBook work;
    static synchronized DiaryBook workspace(Context c){
        if(work==null)work=new DiaryBook(new Vault(c,"workspace-private-v1"),true);
        return work;
    }
    private static byte[] bytes(String s){return s.getBytes(StandardCharsets.UTF_8);}
    private static final class Vault implements DiaryBook.Storage {
        private final SharedPreferences store;
        private final String alias;
        Vault(Context c,String name){store=c.getSharedPreferences(name,0);alias=name.equals("diary-private-v1")?"zhixing-diary-local-1":"zhixing-workspace-local-1";}
        private SecretKey key(boolean create)throws Exception{
            KeyStore keys=KeyStore.getInstance("AndroidKeyStore");keys.load(null);
            if(keys.containsAlias(alias))return (SecretKey)keys.getKey(alias,null);
            if(!create)throw new IOException("日记缓存密钥不可用");
            KeyGenerator g=KeyGenerator.getInstance("AES","AndroidKeyStore");
            g.init(new KeyGenParameterSpec.Builder(alias,KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setKeySize(256).build());
            return g.generateKey();
        }
        public String read()throws Exception{
            String raw=store.getString("cipher",null);if(raw==null)return null;
            return reveal(key(false),raw);
        }
        public void save(String value)throws Exception{
            String box=protect(key(!store.contains("cipher")),value);
            if(!store.edit().putString("cipher",box).commit())throw new IOException("本机保存失败");
        }
    }
    static String reveal(SecretKey key,String raw)throws Exception{
        JSONObject box=new JSONObject(raw);Cipher c=Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.DECRYPT_MODE,key,new GCMParameterSpec(128,DeviceAccess.decode(box.getString("n"))));
        c.updateAAD(bytes("station-diary-local-v1"));return new String(c.doFinal(DeviceAccess.decode(box.getString("ct"))),StandardCharsets.UTF_8);
    }
    static String protect(SecretKey key,String value)throws Exception{
        Cipher c=Cipher.getInstance("AES/GCM/NoPadding");c.init(Cipher.ENCRYPT_MODE,key);c.updateAAD(bytes("station-diary-local-v1"));
        return new JSONObject().put("n",DeviceAccess.encode(c.getIV())).put("ct",DeviceAccess.encode(c.doFinal(bytes(value)))).toString();
    }
    static JSONObject crypt(byte[] key,String aad,JSONObject value,boolean encrypt)throws Exception{
        Cipher c=Cipher.getInstance("AES/GCM/NoPadding");SecretKeySpec secret=new SecretKeySpec(key,"AES");
        if(encrypt){
            c.init(Cipher.ENCRYPT_MODE,secret);c.updateAAD(bytes(aad));
            return new JSONObject().put("n",DeviceAccess.encode(c.getIV())).put("ct",DeviceAccess.encode(c.doFinal(bytes(value.toString()))));
        }
        c.init(Cipher.DECRYPT_MODE,secret,new GCMParameterSpec(128,DeviceAccess.decode(value.getString("n"))));c.updateAAD(bytes(aad));
        return new JSONObject(new String(c.doFinal(DeviceAccess.decode(value.getString("ct"))),StandardCharsets.UTF_8));
    }
    static String aad(Link l,String kind,String route){return "ZX-DIARY-1\n"+l.identity()+"\n"+kind+"\n"+route;}
    static String digest(JSONObject box)throws Exception{return DeviceAccess.hex(MessageDigest.getInstance("SHA-256").digest(bytes(box==null?"":box.getString("n")+"."+box.getString("ct"))));}
    static void round(DiaryBook book,Link l,String date)throws Exception{
        DeviceAccess.Reply provision=l.exchange("GET","kind=key",null);
        if(provision.code==404)return;
        byte[] key=l.unwrap(provision.json.getString("wrappedKey"));
        try{
            sendPending(book,l,key);
            DeviceAccess.Reply res=l.exchange("GET","kind=day&day="+date,null);
            if(res.code==200)book.acceptDay(date,crypt(key,aad(l,"day",date),res.json,false));
        }finally{Arrays.fill(key,(byte)0);}
    }
    static void sendPending(DiaryBook book,Link l,byte[] key)throws Exception{
            JSONArray heads=book.heads();
            for(int i=0;i<heads.length();i++){
                JSONObject record=heads.getJSONObject(i),op=record.getJSONObject("op");String id=op.getString("opId");
                JSONObject box=record.optJSONObject("box");if(box==null)box=book.freeze(id,crypt(key,aad(l,"op",id),op,true));
                if(box==null)continue;
                DeviceAccess.Reply res=l.exchange("GET","kind=receipt&id="+id,null);
                if(res.code==200){
                    JSONObject ack=crypt(key,aad(l,"receipt",id),res.json,false);
                    if(!digest(box).equals(ack.getString("requestHash")))throw new IOException("回执与待发操作不符");
                    book.receipt(id,ack);
                }else if(res.code==404){
                    if(l.exchange("PUT","kind=op&id="+id,box).code==202)book.waiting(id);
                }
            }
    }
    static Set<String> workRound(DiaryBook book,Link base,Set<String> known)throws Exception{
        DiarySync.Link link=new DiarySync.Link(){
            public String identity(){return base.identity();}
            public DeviceAccess.Reply exchange(String method,String q,JSONObject body)throws Exception{return base.exchange(method,"scope=workspace&"+q,body);}
            public byte[] unwrap(String wrapped)throws Exception{return base.unwrap(wrapped);}
        };
        DeviceAccess.Reply provision=link.exchange("GET","kind=key",null);
        if(provision.code==404)return known;
        byte[] key=link.unwrap(provision.json.getString("wrappedKey"));
        try{
            DiarySync.sendPending(book,link,key);
            DeviceAccess.Reply result=link.exchange("GET","kind=state",null);
            if(result.code==404)return known;
            JSONObject head=DiarySync.crypt(key,DiarySync.aad(link,"state","head"),result.json,false);
            if(head.getInt("schema")!=1)throw new IllegalArgumentException();
            Set<String> next=new HashSet<>();
            JSONArray pages=head.getJSONArray("pages");
            for(int i=0;i<pages.length();i++){
                String tag=pages.getString(i);if(!tag.matches("[a-f0-9]{64}"))throw new IllegalArgumentException();
                if(!known.contains(tag)){
                    DeviceAccess.Reply page=link.exchange("GET","kind=page&id="+tag,null);
                    book.acceptDay("workspace",DiarySync.crypt(key,DiarySync.aad(link,"page",tag),page.json,false));
                }
                next.add(tag);
            }
            return next;
        }finally{Arrays.fill(key,(byte)0);}
    }
    static volatile String readingDate="";
    static final class Bridge {
        private final DiaryBook book;private final Runnable wake;
        private final SharedPreferences prefs;
        Bridge(Context c,Runnable wake){
            this.book=book(c);this.wake=wake;
            this.prefs=c.getSharedPreferences("diary-private-v1",0);
        }
        @JavascriptInterface public boolean isPreview(){return StationProfile.DIARY_STAGE;}
        @JavascriptInterface public String show(String date){
            try{
                DiaryBook.date(date);
                boolean changed=!date.equals(readingDate);
                readingDate=date;
                if(!prefs.getBoolean("opened",false))prefs.edit().putBoolean("opened",true).apply();
                if(changed)wake.run();
                return book.view(date).toString();
            }catch(Exception e){return "{\"error\":\"无法读取本机日记\"}";}
        }
        @JavascriptInterface public String apply(String json){
            try{JSONObject result=book.enqueue(new JSONObject(json));wake.run();return result.toString();}
            catch(Exception e){return "{\"status\":\"rejected\"}";}
        }
        @JavascriptInterface public String resolve(String day,String type,String item,boolean keep,int rev){
            try{book.resolve(day,type,item,keep,rev);wake.run();return "{\"status\":\"pending\"}";}catch(Exception e){return "{\"status\":\"rejected\"}";}
        }
        @JavascriptInterface public void refresh(){wake.run();}
    }
}
