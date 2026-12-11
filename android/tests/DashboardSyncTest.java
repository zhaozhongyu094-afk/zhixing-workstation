package local.zhixing.station;

import android.content.Context;
import android.content.ContextWrapper;
import android.content.SharedPreferences;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.lang.reflect.Proxy;
import java.util.Base64;
import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;
import static org.junit.Assert.*;

@RunWith(RobolectricTestRunner.class) @Config(sdk={34,36},manifest=Config.NONE)
public class DashboardSyncTest {
    private Context context;
    private SharedPreferences store;
    private final byte[] key=new byte[32];
    private static final String TAG="a".repeat(64);
    private final JSONObject packet=new JSONObject();

    @Before public void reset()throws Exception{
        context=RuntimeEnvironment.getApplication();
        store=context.getSharedPreferences("phone",0);
        store.edit().clear().commit();
        packet.put("version",1).put("semester","2026-09-07").put("fromDate","2026-11-16")
              .put("captured","2026-11-30T09:05:00+08:00");
        for(String field:new String[]{"events","projects","activities","unscheduled"})packet.put(field,new JSONArray());
    }
    private DeviceAccess.Reply sealed(JSONObject data)throws Exception{
        Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE,new SecretKeySpec(key,"AES"));
        cipher.updateAAD("zhixing-relay-v1".getBytes(StandardCharsets.UTF_8));
        Base64.Encoder b64=Base64.getUrlEncoder().withoutPadding();
        JSONObject envelope=new JSONObject().put("format","zhixing-sealed-v1").put("nonce",b64.encodeToString(cipher.getIV()))
            .put("ciphertext",b64.encodeToString(cipher.doFinal(data.toString().getBytes(StandardCharsets.UTF_8))));
        return new DeviceAccess.Reply(200,envelope);
    }
    @Test public void damagedCacheWithOldTagRequestsFullAndRepairsItself()throws Exception{
        for(String corrupt:new String[]{"{","{}","null"}){
            store.edit().putString("snapshot",corrupt).putString("dashboardRevision",TAG).remove("dashboardCheckedAt").commit();
            assertNull(StationSync.snapshot(context));
            assertTrue(StationSync.dashboard(context,(query,limit)->{
                assertEquals("op=data",query);
                return sealed(packet);
            },key,()->true));
            assertNotNull(StationSync.snapshot(context));
            assertEquals(packet.getString("captured"),new JSONObject(store.getString("snapshot","")).getString("captured"));
            assertTrue(store.getLong("dashboardCheckedAt",0)>0);
        }
    }
    @Test public void wellFormedButDamagedNewCacheAlsoRequestsFull()throws Exception{
        StationSync.dashboard(context,(q,n)->sealed(packet),key,()->true);
        store.edit().putString("snapshot",new JSONObject(packet.toString()).put("captured","wrong").toString()).commit();
        assertNull(StationSync.snapshot(context));
        assertTrue(StationSync.dashboard(context,(q,n)->{
            assertEquals("op=data",q);return sealed(packet);
        },key,()->true));
    }
    @Test public void oldValidCacheOnlyGainsTimestampAfterConditionalConfirmation()throws Exception{
        store.edit().putString("snapshot",packet.toString()).putString("dashboardRevision",TAG).commit();
        assertFalse(store.contains("dashboardCheckedAt"));
        assertFalse(StationSync.dashboard(context,(query,limit)->{
            assertEquals("op=data&known="+TAG,query);
            return new DeviceAccess.Reply(204,null);
        },key,()->true));
        assertTrue(store.getLong("dashboardCheckedAt",0)>0);
        assertEquals(packet.toString(),store.getString("snapshot",""));
    }
    @Test public void baselineLostDuringConditionalCheckRetriesUnconditionally()throws Exception{
        store.edit().putString("snapshot",packet.toString()).putString("dashboardRevision",TAG).commit();
        java.util.List<String> requests=new java.util.ArrayList<>();
        assertTrue(StationSync.dashboard(context,(q,n)->{
            requests.add(q);
            if(requests.size()==1){
                store.edit().remove("snapshot").commit();
                return new DeviceAccess.Reply(204,null);
            }
            assertFalse(store.contains("dashboardCheckedAt"));return sealed(packet);
        },key,()->true));
        assertEquals(java.util.Arrays.asList("op=data&known="+TAG,"op=data"),requests);
        assertNotNull(StationSync.snapshot(context));
    }
    @Test public void failuresNeverAdvanceSuccessOrReplacePreviouslyUsableCache()throws Exception{
        store.edit().putString("snapshot",packet.toString()).putString("dashboardRevision",TAG).putLong("dashboardCheckedAt",1234L).commit();
        StationSync.DashboardRequest[] failures={
            (q,n)->{throw new IOException("simulated offline");},
            (q,n)->new DeviceAccess.Reply(200,new JSONObject()),
            (q,n)->sealed(new JSONObject()),
        };
        for(StationSync.DashboardRequest failure:failures){
            assertThrows(Exception.class,()->StationSync.dashboard(context,failure,key,()->true));
            assertEquals(1234L,store.getLong("dashboardCheckedAt",0));
            assertEquals(packet.toString(),store.getString("snapshot",""));
            assertEquals(TAG,store.getString("dashboardRevision",""));
        }
        store.edit().putString("snapshot","{").commit();
        assertThrows(Exception.class,()->StationSync.dashboard(context,(q,n)->new DeviceAccess.Reply(204,null),key,()->true));
        assertEquals(1234L,store.getLong("dashboardCheckedAt",0));
    }
    @Test public void failedDiskCommitDoesNotAdvanceSuccessOrLoseBaseline()throws Exception{
        store.edit().putString("snapshot",packet.toString()).putString("dashboardRevision",TAG).putLong("dashboardCheckedAt",1234L).commit();
        // Android applies editor values in memory before commit() reports a disk error.
        ClassLoader loader=getClass().getClassLoader();
        SharedPreferences failing=(SharedPreferences)Proxy.newProxyInstance(loader,new Class<?>[]{SharedPreferences.class},(self,method,args)->{
            if(!method.getName().equals("edit"))return method.invoke(store,args);
            SharedPreferences.Editor editor=store.edit();
            return Proxy.newProxyInstance(loader,new Class<?>[]{SharedPreferences.Editor.class},(proxy,edit,params)->{
                Object result=edit.invoke(editor,params);
                if(edit.getName().equals("commit"))return false;
                return result==editor?proxy:result;
            });
        });
        Context wrapped=new ContextWrapper(context){
            @Override public SharedPreferences getSharedPreferences(String name,int mode){return failing;}
        };
        JSONObject newer=new JSONObject(packet.toString()).put("captured","2026-12-02T01:20:00+08:00");
        assertThrows(IOException.class,()->StationSync.dashboard(wrapped,(q,n)->sealed(newer),key,()->true));
        assertEquals(1234L,store.getLong("dashboardCheckedAt",0));
        assertEquals(packet.toString(),store.getString("snapshot",""));
        assertEquals(TAG,store.getString("dashboardRevision",""));
    }
    @Test public void referenceIsComputedFromTheLocalCatalogPath()throws Exception{
        String path="wiki/合成依据.md";
        JSONObject row=new JSONObject().put("path",path).put("title","合成依据").put("updated","2026-12-02")
            .put("summary","").put("body","依据正文");
        JSONObject pack=new JSONObject().put("format","zhixing-wiki-v1").put("count",1).put("documents",new JSONArray().put(row));
        OfflineWiki wiki=OfflineWiki.open(context);
        wiki.importFile(new ByteArrayInputStream(pack.toString().getBytes(StandardCharsets.UTF_8)));
        JSONObject entry=new JSONArray(wiki.catalog()).getJSONObject(0);
        assertEquals("5d5577f223573713d7b62f6888e10e0c39e9deb3793c0bc458febced86f06c79",entry.getString("sourceRef"));
        assertEquals("依据正文",wiki.body(entry.getString("path")));
    }
}
