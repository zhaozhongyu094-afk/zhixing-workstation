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
    @Test public void offlineWorkspaceSurvivesFailedRefreshButNewDenialWins()throws Exception{
        packet.put("features",new JSONObject().put("workspace",true).put("images",true));
        assertTrue(StationSync.dashboard(context,(q,n)->sealed(packet),key,()->true));
        String previous=StationSync.savedPayload(context);
        assertTrue(WorkspaceSync.enabled(context));
        assertThrows(IOException.class,()->StationSync.dashboard(context,(q,n)->{
            throw new IOException("offline");
        },key,()->true));
        assertTrue(WorkspaceSync.enabled(context));
        assertEquals(previous,StationSync.savedPayload(context));
        assertFalse(StationSync.dashboard(context,(q,n)->{
            assertTrue(q.startsWith("op=data&known="));
            return new DeviceAccess.Reply(204,null);
        },key,()->true));
        assertTrue(StationSync.feature(StationSync.cachedDashboard(context),"images"));
        packet.put("features",new JSONObject().put("workspace",false));
        assertTrue(StationSync.dashboard(context,(q,n)->sealed(packet),key,()->true));
        assertFalse(WorkspaceSync.enabled(context));
        assertFalse(StationSync.feature(StationSync.cachedDashboard(context),"images"));
        assertFalse(StationSync.feature(null,"workspace"));
    }
    @Test public void grantRemovalGatesCachedWorkspaceAndCloudImagesAtUse()throws Exception{
        packet.put("features",new JSONObject().put("workspace",true).put("images",true));
        StationSync.dashboard(context,(q,n)->sealed(packet),key,()->true);
        final String[] stored={null};
        DiaryBook book=new DiaryBook(new DiaryBook.Storage(){
            public String read(){return stored[0];}
            public void save(String value){stored[0]=value;}
        },true);
        WorkspaceSync.Bridge bridge=new WorkspaceSync.Bridge(context,book,()->{});
        String id="note:42",op=java.util.UUID.randomUUID().toString();
        assertTrue(bridge.saveOnce(id,"合成共享笔记",0,op));
        assertTrue(bridge.read().contains("合成共享笔记"));
        String local="wiki/local.png",shared="wiki/shared.png";
        WikiImages images=new WikiImages(context);
        images.importPack(new ByteArrayInputStream(WikiImagesTest.pack(local,1,new byte[]{1})));
        WikiImages.cloud(context).importPack(new ByteArrayInputStream(WikiImagesTest.pack(shared,1,new byte[]{2})));
        assertTrue(images.has(shared));
        String before=stored[0];
        packet.put("features",new JSONObject());
        StationSync.dashboard(context,(q,n)->sealed(packet),key,()->true);
        assertEquals(0,new JSONObject(bridge.read()).getJSONArray("entries").length());
        assertFalse(bridge.save(id,"未授权",1));
        assertFalse(bridge.saveOnce(id,"未授权",1,op));
        assertFalse(bridge.resolve(id,false,1));
        assertEquals(before,stored[0]);
        assertFalse(images.has(shared));
        assertEquals(404,images.open(shared).getStatusCode());
        assertTrue(images.has(local));
        packet.put("features",new JSONObject().put("workspace",true).put("images",true));
        StationSync.dashboard(context,(q,n)->sealed(packet),key,()->true);
        assertTrue(bridge.read().contains("合成共享笔记"));
        assertTrue(images.has(shared));
        DeviceAccess.prefs(context).edit().putString("state","revoked").commit();
        assertEquals(0,new JSONObject(bridge.read()).getJSONArray("entries").length());
        assertFalse(bridge.saveOnce(id,"未授权",1,op));
        assertFalse(images.has(shared));
        assertEquals(before,stored[0]);
    }
    @Test public void damagedOrNonBooleanFeaturesCannotEnableWorkspace()throws Exception{
        packet.put("features",new JSONObject().put("workspace","true"));
        StationSync.dashboard(context,(q,n)->sealed(packet),key,()->true);
        assertFalse(WorkspaceSync.enabled(context));
        packet.put("features",new JSONObject().put("workspace",true));
        store.edit().putString("snapshot",packet.toString()).commit();
        assertFalse(WorkspaceSync.enabled(context));
        assertEquals(packet.toString(),StationSync.savedPayload(context));
    }
    @Test public void pendingAndRevokedHideSavedDataWithoutErasingIt()throws Exception{
        packet.put("features",new JSONObject().put("workspace",true));
        StationSync.dashboard(context,(q,n)->sealed(packet),key,()->true);
        String original=StationSync.savedPayload(context);
        String path="wiki/独立测试.md";
        JSONObject note=new JSONObject().put("path",path).put("title","测试").put("updated","2026-10-01")
            .put("summary","临时").put("body","合成正文");
        JSONObject zip=new JSONObject().put("format","zhixing-wiki-v1").put("count",1)
            .put("documents",new JSONArray().put(note));
        OfflineWiki wiki=OfflineWiki.open(context);
        wiki.importFile(new ByteArrayInputStream(zip.toString().getBytes(StandardCharsets.UTF_8)));
        SharedPreferences device=DeviceAccess.prefs(context);
        for(String state:new String[]{"revoked","pending"}){
            device.edit().putString("state",state).commit();
            assertEquals("",StationSync.savedPayload(context));
            assertNull(StationSync.snapshot(context));
            assertFalse(WorkspaceSync.enabled(context));
            assertEquals("[]",wiki.catalog());
            assertEquals("[]",wiki.matches("合成"));
            assertNull(wiki.body(path));
            assertEquals(original,store.getString("snapshot",""));
        }
        device.edit().putString("id","a".repeat(64)).remove("state").commit();
        assertTrue(DeviceAccess.restricted(context));
        device.edit().putString("state","active").commit();
        assertEquals(original,StationSync.savedPayload(context));
        assertTrue(WorkspaceSync.enabled(context));
        assertEquals("合成正文",wiki.body(path));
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
