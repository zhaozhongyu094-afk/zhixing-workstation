package local.zhixing.station;

import android.content.Context;
import org.json.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;
import java.util.function.BooleanSupplier;
import java.util.zip.GZIPInputStream;
import javax.crypto.Cipher;
import javax.crypto.Mac;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/** Download authenticated Wiki groups and commit a verified edition for offline reads. */
final class CloudWiki {
    static final int PART=240*1024, MAX=32*1024*1024;
    private static String hex(byte[] bytes){
        StringBuilder out=new StringBuilder();for(byte b:bytes)out.append(String.format(Locale.ROOT,"%02x",b&255));return out.toString();
    }
    static byte[] decrypt(byte[] key,JSONObject sealed,String aad)throws Exception{
        if(!"zhixing-sealed-v1".equals(sealed.getString("format")))throw new IOException("分块格式不符");
        Base64.Decoder dec=Base64.getUrlDecoder();byte[] nonce=dec.decode(sealed.getString("nonce"));
        if(nonce.length!=12)throw new IOException("分块格式不符");
        Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE,new SecretKeySpec(key,"AES"),new GCMParameterSpec(128,nonce));
        cipher.updateAAD(aad.getBytes(StandardCharsets.UTF_8));
        return cipher.doFinal(dec.decode(sealed.getString("ciphertext")));
    }
    static String token(JSONObject sealed)throws Exception{
        return hex(MessageDigest.getInstance("SHA-256").digest(sealed.getString("ciphertext").getBytes(StandardCharsets.US_ASCII)));
    }
    private static final class Response {
        final int code;final String etag;final JSONObject body;
        Response(int code,String etag,JSONObject body){this.code=code;this.etag=etag;this.body=body;}
    }
    private static Response get(DeviceAccess device,String part,String tag)throws Exception{
        String query="op=wiki&part="+part+(tag!=null && tag.matches("[a-f0-9]{64}")?"&known="+tag:"");
        try{
            DeviceAccess.Reply r=device.get(query,1024*1024);
            if(r.code==204 && tag!=null)return new Response(204,"",null);
            if(r.json==null)throw new IOException("Wiki 响应无效");
            return new Response(r.code,part.equals("head")?token(r.json):"",r.json);
        }catch(DeviceAccess.HttpFailure error){if(error.code==404)return new Response(404,"",null);throw error;}
    }
    private static void group(DeviceAccess device,byte[] key,JSONObject g,File dest,BooleanSupplier active)throws Exception{
        int id=g.getInt("id"),parts=g.getInt("parts");String hash=g.getString("hash");
        File compressed=File.createTempFile("wiki-gzip-",".tmp",dest.getParentFile());
        try{
            try(OutputStream out=new FileOutputStream(compressed)){
                for(int i=0;i<parts;i++){
                    if(!active.getAsBoolean())throw new IOException("同步取消");
                    Response r=get(device,id+"-"+g.getString("slot")+"-"+i,null);
                    if(r.code!=200)throw new IOException("数据块未到达");
                    byte[] b=decrypt(key,r.body,"zhixing-wiki-v1/"+id+"/"+hash+"/"+i);
                    if(b.length!=Math.min(PART,g.getInt("packed")-i*PART))throw new IOException("数据块长度不符");
                    out.write(b);
                }
            }
            MessageDigest digest=MessageDigest.getInstance("SHA-256");int length=0;
            try(InputStream in=new GZIPInputStream(new FileInputStream(compressed));OutputStream out=new FileOutputStream(dest)){
                byte[] buf=new byte[16384];int n;while((n=in.read(buf))!=-1){
                    length+=n;if(length>g.getInt("bytes"))throw new IOException("分组解压越界");
                    out.write(buf,0,n);digest.update(buf,0,n);
                }
            }
            if(length!=g.getInt("bytes")||!hex(digest.digest()).equals(hash))throw new IOException("笔记校验失败");
        }finally{compressed.delete();}
    }
    static int sync(Context c,DeviceAccess device,byte[] masterKey,BooleanSupplier active)throws Exception{
        Mac mac=Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(masterKey,"HmacSHA256"));
        byte[] key=mac.doFinal("zhixing-wiki-data-v1".getBytes(StandardCharsets.UTF_8));
        String keyId=hex(MessageDigest.getInstance("SHA-256").digest(key));
        OfflineWiki wiki=OfflineWiki.open(c);Map<Integer,String> state=wiki.syncState();
        Response r=get(device,"head",keyId.equals(state.get(-3))?state.get(-1):null);
        if(r.code==204)return 0;
        if(r.code==404)throw new IOException("云端尚无 Wiki 版本");
        JSONObject head=new JSONObject(new String(decrypt(key,r.body,"zhixing-wiki-v1/head"),StandardCharsets.UTF_8));
        JSONArray groups=head.getJSONArray("groups");String commit=head.getString("commit");
        if(!"zhixing-wiki-sync-v1".equals(head.getString("format"))||groups.length()!=8||
           !commit.matches("[a-f0-9]{40,64}"))throw new IOException("Wiki 清单无效");
        long total=0,bytes=0;int downloads=0;StringBuilder hashes=new StringBuilder();
        for(int i=0;i<8;i++){
            JSONObject g=groups.getJSONObject(i);long packed=g.getLong("packed"),size=g.getLong("bytes"),count=g.getLong("count");
            String hash=g.getString("hash");
            if(g.getInt("id")!=i || !hash.matches("[a-f0-9]{64}") || !g.getString("slot").matches("[ab]") ||
               count<0 || count>10000 || size<2 || size>MAX || packed<1 || packed>144L*PART ||
               (packed+PART-1)/PART!=g.getInt("parts"))throw new IOException("Wiki 分组描述无效");
            bytes+=size;total+=count;hashes.append(hash);
        }
        if(total<1 || total!=head.getInt("count") || total>10000 || bytes>MAX ||
           !hex(MessageDigest.getInstance("SHA-256").digest(hashes.toString().getBytes(StandardCharsets.US_ASCII))).equals(head.getString("revision")))
            throw new IOException("Wiki 清单校验失败");
        File[] files=new File[8];
        try{
            for(int i=0;i<8;i++){
                JSONObject g=groups.getJSONObject(i);
                if(g.getString("hash").equals(state.get(i)) && keyId.equals(state.get(-3)))continue;
                File file=File.createTempFile("wiki-note-",".json",c.getCacheDir());files[i]=file;
                group(device,key,g,file,active);downloads++;
            }
            if(downloads>0 || !commit.equals(state.get(-2)) || !r.etag.equals(state.get(-1)))
                wiki.applyCloud(groups,files,(int)total,r.etag,commit,keyId,active);
            return downloads;
        }finally{for(File f:files)if(f!=null)f.delete();}
    }
}
