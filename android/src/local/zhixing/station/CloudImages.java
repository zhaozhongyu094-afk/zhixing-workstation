package local.zhixing.station;

import android.content.Context;
import android.content.SharedPreferences;
import org.json.*;
import java.io.*;
import java.security.MessageDigest;
import java.nio.charset.StandardCharsets;
import java.util.function.BooleanSupplier;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/** Resume verified chunks and swap the offline archive only after full validation. */
final class CloudImages {
    static void sync(Context c,DeviceAccess device,byte[] master,BooleanSupplier active)throws Exception{
        SharedPreferences state=c.getSharedPreferences("cloud-images",0);
        String tag=state.getString("tag","");
        DeviceAccess.Reply reply=device.get("op=images&part=head"+(tag.matches("[0-9a-f]{64}")?"&known="+tag:""),512*1024);
        if(reply.code==204 && new File(c.getFilesDir(),"synced-wiki-images.zip").isFile())return;
        if(reply.code==204)reply=device.get("op=images&part=head",512*1024);
        Mac mac=Mac.getInstance("HmacSHA256");mac.init(new SecretKeySpec(master,"HmacSHA256"));
        byte[] key=mac.doFinal("zhixing-images-key-v1".getBytes(StandardCharsets.UTF_8));
        JSONObject head=new JSONObject(new String(CloudWiki.decrypt(key,reply.json,"zx-images/head"),StandardCharsets.UTF_8));
        String rev=head.getString("revision"),slot=head.getString("slot");
        long size=head.getLong("size");JSONArray chunks=head.getJSONArray("chunks");
        if(head.getInt("schema")!=1||!rev.matches("[0-9a-f]{64}")||!slot.matches("[ab]")||size<1||size>128L*1024*1024||chunks.length()!=(size+CloudWiki.PART-1)/CloudWiki.PART)throw new IOException("图片清单无效");
        File stage=new File(c.getCacheDir(),"wiki-images.partial");
        MessageDigest all=MessageDigest.getInstance("SHA-256");
        try(RandomAccessFile file=new RandomAccessFile(stage,"rw")){
            for(int i=0;i<chunks.length();i++){
                if(!active.getAsBoolean())return;
                String hash=chunks.getString(i);if(!hash.matches("[0-9a-f]{64}"))throw new IOException();
                long pos=(long)i*CloudWiki.PART;int count=(int)Math.min(CloudWiki.PART,size-pos);
                byte[] block=new byte[count];file.seek(pos);
                boolean cached=false;
                if(file.length()>=pos+count){file.readFully(block);cached=hash.equals(DeviceAccess.hex(MessageDigest.getInstance("SHA-256").digest(block)));}
                if(!cached){
                    DeviceAccess.Reply part=device.get("op=images&part="+slot+"-"+i,512*1024);
                    block=CloudWiki.decrypt(key,part.json,"zx-images/"+hash);
                    if(block.length!=count||!hash.equals(DeviceAccess.hex(MessageDigest.getInstance("SHA-256").digest(block))))throw new IOException("图片块校验失败");
                    file.seek(pos);file.write(block);
                }
                all.update(block);
            }
            file.setLength(size);
        }
        if(!rev.equals(DeviceAccess.hex(all.digest())))throw new IOException("图片包校验失败");
        try(InputStream in=new FileInputStream(stage)){WikiImages.cloud(c).importPack(in);}
        state.edit().putString("tag",CloudWiki.token(reply.json)).commit();
        stage.delete();
    }
}
