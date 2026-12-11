package local.zhixing.station;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import org.json.JSONObject;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.security.MessageDigest;
import java.security.Signature;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.util.Base64;

final class SoftwareUpdate {
    static final String PIN="eeb70017412c96f57113f62f54878af3be68add79c4de7b48377b99c43214a03";
    static File apk(Context c){return new File(c.getFilesDir(),"update-ready.apk");}
    private static String hex(byte[] input){
        StringBuilder s=new StringBuilder();for(byte value:input)s.append(String.format(java.util.Locale.ROOT,"%02x",value&255));return s.toString();
    }
    static JSONObject verify(String raw)throws Exception{
        JSONObject signed=new JSONObject(raw);
        byte[] der=Base64.getDecoder().decode(signed.getString("certificate"));
        if(!PIN.equals(hex(MessageDigest.getInstance("SHA-256").digest(der))))throw new IOException("发布证书不符");
        X509Certificate cert=(X509Certificate)CertificateFactory.getInstance("X509").generateCertificate(new ByteArrayInputStream(der));
        byte[] payload=Base64.getDecoder().decode(signed.getString("payload"));
        Signature sign=Signature.getInstance("SHA256withRSA");sign.initVerify(cert);sign.update(payload);
        if(!sign.verify(Base64.getDecoder().decode(signed.getString("signature"))))throw new IOException("发布签名无效");
        JSONObject release=new JSONObject(new String(payload,StandardCharsets.UTF_8)),entry=release.getJSONObject("android");
        int build=release.getInt("build");
        if(!"zhixing-release-v1".equals(release.getString("format"))||build<1||
           !("android-"+build+".apk").equals(entry.getString("file"))||entry.getLong("size")<=0||
           entry.getLong("size")>128*1024*1024||!entry.getString("sha256").matches("[a-f0-9]{64}"))throw new IOException("更新清单格式不符");
        return release;
    }
    private static void validate(Context context,File f,JSONObject release)throws Exception{
        JSONObject entry=release.getJSONObject("android");
        if(f.length()!=entry.getLong("size"))throw new IOException("更新包大小不符");
        MessageDigest digest=MessageDigest.getInstance("SHA-256");
        try(InputStream in=new FileInputStream(f)){byte[] buf=new byte[16384];int n;while((n=in.read(buf))!=-1)digest.update(buf,0,n);}
        if(!entry.getString("sha256").equals(hex(digest.digest())))throw new IOException("更新包校验不符");
        PackageInfo p=context.getPackageManager().getPackageArchiveInfo(f.getAbsolutePath(),PackageManager.GET_SIGNATURES);
        if(p==null||!context.getPackageName().equals(p.packageName)||p.versionCode!=release.getInt("build")||
           p.signatures==null||p.signatures.length!=1||!PIN.equals(hex(digest.digest(p.signatures[0].toByteArray()))))
            throw new IOException("安卓安装包签名或版本不符");
    }
    static JSONObject ready(Context c)throws Exception{
        String raw=c.getSharedPreferences("software-update",0).getString("manifest","");
        if(raw.isEmpty())return null;
        JSONObject release=verify(raw);
        if(release.getInt("build")<=c.getPackageManager().getPackageInfo(c.getPackageName(),0).versionCode)return null;
        validate(c,apk(c),release);return release;
    }
    static String sync(Context context,DeviceAccess device)throws Exception{
        SharedPreferences prefs=context.getSharedPreferences("software-update",0);
        String known=prefs.getString("revision","");
        if(!known.isEmpty() && prefs.getInt("latestBuild",0)>context.getPackageManager().getPackageInfo(context.getPackageName(),0).versionCode){
            try{if(ready(context)==null)known="";}catch(Exception unavailable){known="";}
        }
        String query="op=release"+(known.matches("[a-f0-9]{64}")?"&known="+known:"");
        DeviceAccess.Reply reply=device.get(query,8*1024*1024);
        if(reply.code==204 && !known.isEmpty())return "已检查";
        JSONObject capsule=reply.json;if(capsule==null)throw new IOException("发布响应无效");
        String raw=capsule.getString("manifest"),revision=capsule.getString("revision");
        if(!revision.matches("[a-f0-9]{64}"))throw new IOException("发布版本标识不符");
        JSONObject release=verify(raw);int build=release.getInt("build");
        if(build>context.getPackageManager().getPackageInfo(context.getPackageName(),0).versionCode){
            try{validate(context,apk(context),release);}catch(Exception missing){
                String encoded=capsule.getString("apk");long size=release.getJSONObject("android").getLong("size");
                if(encoded.length()!=4*((size+2)/3))throw new IOException("安装包大小不符");
                File temp=File.createTempFile("release-", ".apk",context.getFilesDir());
                try{
                    Files.write(temp.toPath(),Base64.getDecoder().decode(encoded));
                    validate(context,temp,release);
                    Files.move(temp.toPath(),apk(context).toPath(),StandardCopyOption.REPLACE_EXISTING,StandardCopyOption.ATOMIC_MOVE);
                }finally{temp.delete();}
            }
        }
        if(!prefs.edit().putString("manifest",raw).putString("revision",revision).putInt("latestBuild",build).commit())throw new IOException("无法保存软件更新");
        return "已检查";
    }
}
