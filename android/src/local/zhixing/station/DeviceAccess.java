package local.zhixing.station;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import org.json.JSONObject;
import java.io.*;
import java.net.Proxy;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.security.spec.MGF1ParameterSpec;
import java.util.Base64;
import java.util.Locale;
import javax.crypto.Cipher;
import javax.crypto.Mac;
import javax.crypto.spec.OAEPParameterSpec;
import javax.crypto.spec.PSource;
import javax.crypto.spec.SecretKeySpec;
import javax.net.ssl.HttpsURLConnection;

/** All private network requests are bound to this service and the non-exportable device key. */
final class DeviceAccess implements DiarySync.Link {
    static final String ORIGIN = StationProfile.DIARY_STAGE?StationProfile.STAGE_ORIGIN:"https://sync.nolansage.online";
    static final String PATH = "/api/device";
    static final String ALIAS = "zhixing-device-2";
    static final int JSON_LIMIT = 4*1024*1024;
    private final SharedPreferences prefs;
    private final KeyPair keys;
    private final String id;
    static final class Reply {
        final int code;
        final JSONObject json;
        Reply(int code,JSONObject json){this.code=code;this.json=json;}
    }
    static final class HttpFailure extends IOException {
        final int code;
        HttpFailure(int code){super("HTTP "+code);this.code=code;}
    }
    static String hex(byte[] bytes){
        char[] digits="0123456789abcdef".toCharArray(),out=new char[bytes.length*2];
        for(int i=0;i<bytes.length;i++){out[i*2]=digits[(bytes[i]&255)>>>4];out[i*2+1]=digits[bytes[i]&15];}
        return new String(out);
    }
    static String encode(byte[] bytes){return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);}
    static byte[] decode(String text){return Base64.getUrlDecoder().decode(text);}
    private static byte[] utf8(String s){return s.getBytes(StandardCharsets.UTF_8);}
    static String read(InputStream in,int limit)throws IOException{
        ByteArrayOutputStream out=new ByteArrayOutputStream();byte[] buf=new byte[16384];int n;
        while((n=in.read(buf))!=-1){
            if(out.size()+n>limit)throw new IOException("数据超出读取上限");
            out.write(buf,0,n);
        }
        return new String(out.toByteArray(),StandardCharsets.UTF_8);
    }
    DeviceAccess(Context context)throws Exception{
        prefs=context.getSharedPreferences("station-device",Context.MODE_PRIVATE);
        KeyStore store=KeyStore.getInstance("AndroidKeyStore");store.load(null);
        if(prefs.getBoolean("requestNewIdentity",false) && "revoked".equals(prefs.getString("state",""))){
            // An explicitly re-enrolled phone requires a new desktop approval.
            context.getSharedPreferences("phone",0).edit().remove("connection").commit();
            if(store.containsAlias(ALIAS))store.deleteEntry(ALIAS);
        }
        if(!store.containsAlias(ALIAS)){
            KeyPairGenerator generator=KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_RSA,"AndroidKeyStore");
            generator.initialize(new KeyGenParameterSpec.Builder(ALIAS,KeyProperties.PURPOSE_SIGN|KeyProperties.PURPOSE_DECRYPT)
                .setKeySize(2048).setDigests(KeyProperties.DIGEST_SHA256,KeyProperties.DIGEST_SHA1)
                .setSignaturePaddings(KeyProperties.SIGNATURE_PADDING_RSA_PKCS1)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_RSA_OAEP).build());
            keys=generator.generateKeyPair();
        }else{
            keys=new KeyPair(store.getCertificate(ALIAS).getPublicKey(),(PrivateKey)store.getKey(ALIAS,null));
        }
        id=hex(MessageDigest.getInstance("SHA-256").digest(keys.getPublic().getEncoded()));
        if(!id.equals(prefs.getString("id","")))prefs.edit().clear().putString("id",id).commit();
    }
    static SharedPreferences prefs(Context c){return c.getSharedPreferences("station-device",Context.MODE_PRIVATE);}
    static String displayCode(Context c){
        String id=prefs(c).getString("id","");
        if(id.length()<12)return "";
        return (id.substring(0,4)+" "+id.substring(4,8)+" "+id.substring(8,12)).toUpperCase(Locale.ROOT);
    }
    static boolean requestNewIdentity(Context c){
        SharedPreferences device=prefs(c);
        return "revoked".equals(device.getString("state","")) && device.edit().putBoolean("requestNewIdentity",true).commit();
    }
    static String state(Context c){
        SharedPreferences p=prefs(c);
        // A newly generated replacement identity has not been approved yet.
        try{
            if(!p.contains("state"))return p.contains("id")?"pending":"new";
            String value=p.getString("state","");
            return "active".equals(value)||"revoked".equals(value)?value:"pending";
        }catch(ClassCastException invalid){return "pending";}
    }
    static boolean restricted(Context c){
        String value=state(c);
        return "pending".equals(value) || "revoked".equals(value);
    }
    private static HttpsURLConnection connect(String path)throws Exception{
        HttpsURLConnection c=(HttpsURLConnection)new URL(ORIGIN+path).openConnection(Proxy.NO_PROXY);
        c.setInstanceFollowRedirects(false);c.setUseCaches(false);c.setConnectTimeout(5000);c.setReadTimeout(15000);
        c.setRequestProperty("Accept","application/json");return c;
    }
    private static Reply response(HttpsURLConnection c,int limit)throws Exception{
        int status=c.getResponseCode();
        if(status==204 || status==304)return new Reply(status,null);
        if(status!=200 && status!=201 && status!=202)throw new HttpFailure(status);
        try(InputStream in=c.getInputStream()){return new Reply(status,new JSONObject(read(in,limit)));}
    }
    Reply get(String query,int limit)throws Exception{
        String path=PATH+"?"+query,now=Long.toString(System.currentTimeMillis()/1000);
        Signature sign=Signature.getInstance("SHA256withRSA");sign.initSign(keys.getPrivate());
        sign.update(utf8("ZX2\nGET\n"+path+"\n"+id+"\n"+now));
        HttpsURLConnection c=connect(path);
        try{
            c.setRequestProperty("X-ZX-Device",id);c.setRequestProperty("X-ZX-Time",now);c.setRequestProperty("X-ZX-Signature",encode(sign.sign()));
            return response(c,limit);
        }finally{c.disconnect();}
    }
    public String identity(){return id;}
    public Reply exchange(String method,String query,JSONObject body)throws Exception{
        String path="/api/diary?"+query;
        return signedDiaryRequest(connect(path),keys.getPrivate(),id,path,method,body);
    }
    static Reply signedDiaryRequest(HttpsURLConnection c,PrivateKey key,String id,String path,String method,JSONObject body)throws Exception{
        String stamp=Long.toString(System.currentTimeMillis()/1000);
        String canonical=String.join("\n","ZX-DIARY-1",method,path,id,stamp,DiarySync.digest(body));
        Signature sign=Signature.getInstance("SHA256withRSA");sign.initSign(key);sign.update(utf8(canonical));
        try{
            c.setRequestMethod(method);c.setRequestProperty("X-ZX-Device",id);c.setRequestProperty("X-ZX-Time",stamp);
            c.setRequestProperty("X-ZX-Signature",encode(sign.sign()));
            if(body!=null){c.setRequestProperty("Content-Type","application/json");c.setDoOutput(true);
                try(OutputStream out=c.getOutputStream()){out.write(utf8(body.toString()));}}
            if(c.getResponseCode()==404)return new Reply(404,null);
            return response(c,JSON_LIMIT);
        }finally{c.disconnect();}
    }
    private String migrationProof(Context c){
        try{
            JSONObject previous=new JSONObject(c.getSharedPreferences("phone",0).getString("connection",""));
            if(!"zhixing-relay-v1".equals(previous.optString("format")) ||
                !(ORIGIN+"/api/zhixing").equals(previous.optString("url")))return "";
            String token=previous.getString("token");if(!token.matches("[A-Za-z0-9_-]{43}"))return "";
            byte[] key=decode(previous.getString("key"));if(key.length!=32)return "";
            Mac mac=Mac.getInstance("HmacSHA256");mac.init(new SecretKeySpec(key,"HmacSHA256"));
            return hex(mac.doFinal(utf8("zhixing-migrate-v2\n"+id+"\n"+token)));
        }catch(Exception invalid){return "";}
    }
    private String register(Context context)throws Exception{
        JSONObject payload=new JSONObject().put("action","register").put("publicKey",encode(keys.getPublic().getEncoded()))
            .put("name",(Build.MANUFACTURER+" "+Build.MODEL).trim());
        String proof=migrationProof(context);if(!proof.isEmpty())payload.put("migrationProof",proof);
        HttpsURLConnection c=connect(PATH);
        try{
            c.setRequestMethod("POST");c.setDoOutput(true);c.setRequestProperty("Content-Type","application/json");
            try(OutputStream out=c.getOutputStream()){out.write(utf8(payload.toString()));}
            JSONObject result=response(c,8192).json;
            if(!id.equals(result.getString("id"))||!id.startsWith(result.getString("code"))||result.getString("code").length()!=12)
                throw new IOException("登记编号不符");
            return result.getString("state");
        }finally{c.disconnect();}
    }
    void state(String state){
        SharedPreferences.Editor e=prefs.edit().putString("state",state);
        if(!"active".equals(state))e.remove("wrappedKey");e.commit();
    }
    public byte[] unwrap(String encrypted)throws Exception{return unwrap(keys.getPrivate(),encrypted);}
    static byte[] unwrap(PrivateKey key,String encrypted)throws Exception{
        Cipher cipher=Cipher.getInstance("RSA/ECB/OAEPPadding");
        cipher.init(Cipher.DECRYPT_MODE,key,new OAEPParameterSpec("SHA-256","MGF1",MGF1ParameterSpec.SHA1,PSource.PSpecified.DEFAULT));
        byte[] raw=cipher.doFinal(decode(encrypted));if(raw.length!=32)throw new IOException("授权密钥长度无效");return raw;
    }
    byte[] authorize(Context c)throws Exception{
        String wrapped=prefs.getString("wrappedKey","");
        if("active".equals(prefs.getString("state","")) && !wrapped.isEmpty())return unwrap(wrapped);
        if(!prefs.contains("state") || "new".equals(prefs.getString("state",""))){
            String result=register(c);state(result);if(!"active".equals(result))return null;
        }
        Reply status;
        try{status=get("op=status",8192);}
        catch(HttpFailure error){
            if(error.code!=404)throw error;
            String registered=register(c);state(registered);if(!"active".equals(registered))return null;
            status=get("op=status",8192);
        }
        String value=status.json.getString("state");
        if(!"active".equals(value)){
            if(!"pending".equals(value)&&!"revoked".equals(value))throw new IOException("设备状态无效");
            state(value);return null;
        }
        String encrypted=status.json.getString("wrappedKey");byte[] master=unwrap(encrypted);
        if(!prefs.edit().putString("wrappedKey",encrypted).putString("state","active").commit())throw new IOException("设备授权保存失败");
        SharedPreferences phone=c.getSharedPreferences("phone",0);
        phone.edit().remove("connection").remove("updateSource").remove("document").apply();
        return master;
    }
}
