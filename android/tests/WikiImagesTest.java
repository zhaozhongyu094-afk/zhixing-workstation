package local.zhixing.station;

import android.content.Context;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.zip.*;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.*;
import org.robolectric.annotation.Config;
import static org.junit.Assert.*;

@RunWith(RobolectricTestRunner.class) @Config(sdk={34,36})
public class WikiImagesTest {
    private static void entry(ZipOutputStream out,String name,byte[] data)throws IOException{
        CRC32 crc=new CRC32();crc.update(data);
        ZipEntry e=new ZipEntry(name);e.setMethod(ZipEntry.STORED);e.setSize(data.length);e.setCrc(crc.getValue());
        out.putNextEntry(e);out.write(data);out.closeEntry();
    }
    private static byte[] pack(String path,int count,byte[] data)throws Exception{
        ByteArrayOutputStream bytes=new ByteArrayOutputStream();
        try(ZipOutputStream out=new ZipOutputStream(bytes)){
            entry(out,"manifest.json",("{\"format\":\"zhixing-images-v1\",\"count\":"+count+"}").getBytes(StandardCharsets.UTF_8));
            entry(out,path,data);
        }
        return bytes.toByteArray();
    }
    @Test public void importReadReopenAndPreservePreviousPackOnFailure()throws Exception{
        Context c=RuntimeEnvironment.getApplication();
        WikiImages images=new WikiImages(c);
        String path="raw/90-Attachments/课程笔记/图.png";
        byte[] png=java.util.Base64.getDecoder().decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jHroAAAAASUVORK5CYII=");
        assertEquals(1,images.importPack(new ByteArrayInputStream(pack(path,1,png))));
        for(byte[] invalid:Arrays.asList(pack(path,2,png),pack("raw/90-Attachments/../私有/图.png",1,png))){
            try{images.importPack(new ByteArrayInputStream(invalid));fail();}catch(IOException expected){}
        }
        WikiImages reopened=new WikiImages(c);assertTrue(reopened.has(path));
        android.webkit.WebResourceResponse response=reopened.open(path);assertEquals("image/png",response.getMimeType());
        try(InputStream in=response.getData()){assertArrayEquals(png,in.readAllBytes());}
        assertEquals(404,reopened.open("wiki/missing.png").getStatusCode());
    }
}
