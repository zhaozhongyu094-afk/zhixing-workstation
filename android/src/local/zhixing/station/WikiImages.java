package local.zhixing.station;

import android.content.Context;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceResponse;
import org.json.JSONObject;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.util.*;
import java.util.zip.*;

/** User-imported images live separately from the text index and cloud sync state. */
final class WikiImages {
    private final File archive;
    private Set<String> paths;
    private long observed=-1;
    private final WikiImages cloud;
    private final Context context;
    private WikiImages(Context c,boolean synced){
        context=c.getApplicationContext();
        archive=new File(c.getFilesDir(),synced?"synced-wiki-images.zip":"wiki-images.zip");
        cloud=synced?null:cloud(c);
    }
    WikiImages(Context c){this(c,false);}

    static WikiImages cloud(Context c){return new WikiImages(c,true);}
    private static String mime(String path){
        if(path==null || !(path.startsWith("wiki/") || path.startsWith("raw/90-Attachments/") ||
           path.startsWith("raw/40-Learning/") || path.startsWith("raw/10-Projects/")) ||
           path.contains("\\") || path.contains(":") || path.contains("/../") || path.contains("/./") || path.contains("//"))return null;
        String p=path.toLowerCase(Locale.ROOT);
        if(p.endsWith(".png"))return "image/png";
        if(p.endsWith(".jpg")||p.endsWith(".jpeg"))return "image/jpeg";
        if(p.endsWith(".gif"))return "image/gif";
        return p.endsWith(".webp")?"image/webp":null;
    }
    @JavascriptInterface public synchronized boolean has(String path){
        if(DeviceAccess.restricted(context) || (cloud==null && !StationSync.feature(StationSync.cachedDashboard(context),"images"))){
            paths=null;
            return false;
        }
        if(cloud!=null && cloud.has(path))return true;
        if(paths==null || observed!=archive.lastModified()){
            observed=archive.lastModified();
            paths=new HashSet<>();
            if(archive.isFile())try(ZipFile z=new ZipFile(archive)){
                Enumeration<? extends ZipEntry> entries=z.entries();
                while(entries.hasMoreElements()){String name=entries.nextElement().getName();if(mime(name)!=null)paths.add(name);}
            }catch(IOException ignored){paths.clear();}
        }
        return paths.contains(path);
    }
    synchronized WebResourceResponse open(String path){
        if(DeviceAccess.restricted(context))return missing();
        if(cloud!=null && cloud.has(path))return cloud.open(path);
        if(!has(path))return missing();
        try{
            ZipFile zip=new ZipFile(archive);
            try{
                InputStream stream=zip.getInputStream(zip.getEntry(path));
                return new WebResourceResponse(mime(path),null,new FilterInputStream(stream){
                    @Override public void close()throws IOException{try{super.close();}finally{zip.close();}}
                });
            }catch(Exception e){zip.close();return missing();}
        }catch(IOException missing){return missing();}
    }
    private static WebResourceResponse missing(){
        return new WebResourceResponse("text/plain","UTF-8",404,"Not Found",Collections.emptyMap(),new ByteArrayInputStream(new byte[0]));
    }
    int importPack(InputStream in)throws Exception{
        if(in==null)throw new IOException("无法读取配图包");
        File stage=File.createTempFile("wiki-images-",".zip",archive.getParentFile());
        try{
            byte[] buffer=new byte[32768];long size=0;
            try(OutputStream out=new FileOutputStream(stage)){
                int n;while((n=in.read(buffer))!=-1){
                    size+=n;if(size>128L*1024*1024)throw new IOException("配图包过大");
                    out.write(buffer,0,n);
                }
            }
            Set<String> names=new HashSet<>();
            try(ZipFile zip=new ZipFile(stage)){
                ZipEntry manifest=zip.getEntry("manifest.json");
                if(manifest==null||manifest.getSize()>4096||manifest.getMethod()!=ZipEntry.STORED)throw new IOException("配图包格式不符");
                JSONObject meta;
                try(InputStream entry=zip.getInputStream(manifest)){meta=new JSONObject(new String(entry.readAllBytes(),StandardCharsets.UTF_8));}
                int count=meta.getInt("count");
                if(!"zhixing-images-v1".equals(meta.optString("format"))||count<0||count>3000||zip.size()!=count+1)throw new IOException("配图清单无效");
                Enumeration<? extends ZipEntry> entries=zip.entries();
                while(entries.hasMoreElements()){
                    ZipEntry e=entries.nextElement();String name=e.getName();
                    if(name.equals("manifest.json"))continue;
                    if(mime(name)==null||!names.add(name)||e.getMethod()!=ZipEntry.STORED||e.getSize()<=0||e.getSize()>16L*1024*1024)throw new IOException("图片条目无效");
                    CRC32 crc=new CRC32();
                    try(InputStream entry=zip.getInputStream(e)){
                        int n;while((n=entry.read(buffer))!=-1)crc.update(buffer,0,n);
                    }
                    if(crc.getValue()!=e.getCrc())throw new IOException("图片校验失败");
                }
                if(names.size()!=count)throw new IOException("图片缺失");
            }
            synchronized(this){
                Files.move(stage.toPath(),archive.toPath(),StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING);
                paths=names;
            }
            return names.size();
        }finally{stage.delete();}
    }
}
