package local.zhixing.station;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;
import org.json.JSONObject;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Executors;
import java.util.concurrent.ExecutorService;
import java.util.function.BooleanSupplier;
import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/** Foreground refresh and scheduled jobs share a single run and one committed baseline. */
final class StationSync {
    interface Listener { void onProgress(boolean finished); }
    interface DashboardRequest { DeviceAccess.Reply get(String query,int limit)throws Exception; }
    private static final ExecutorService WORK = Executors.newSingleThreadExecutor();
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static final List<Listener> listeners=new ArrayList<>();
    private static boolean running;
    static synchronized void request(Context context,Listener listener){
        if(!listeners.contains(listener))listeners.add(listener);
        if(running)return;
        running=true;Context app=context.getApplicationContext();
        WORK.execute(()->{
            long previous=-1;
            boolean blocked=DeviceAccess.restricted(app);
            try{previous=ChangeJournal.open(app).received();run(app);}catch(Exception e){
                String message=e instanceof DeviceAccess.HttpFailure && ((DeviceAccess.HttpFailure)e).code==429?
                    "请稍后再试":"暂时无法连接同步服务";
                store(app).edit().putBoolean("dashboardCheckFailed",true).apply();
                status(app,message);
            }finally{
                boolean restricted=DeviceAccess.restricted(app);
                if(restricted || blocked){
                    // Rebuild system surfaces even if re-approval returned the same (204) snapshot.
                    try{StationWidget.update(app);}catch(RuntimeException ignored){}
                    try{ClassReminder.reconcile(app,null,System.currentTimeMillis());}catch(RuntimeException ignored){}
                }
                try{
                    if(restricted)ChangeNotice.hide(app);
                    else if(previous>=0)ChangeNotice.afterSync(app,previous);
                }catch(RuntimeException ignored){}
                notifyListeners(true);
            }
        });
    }
    static synchronized void cancel(Listener listener){listeners.remove(listener);}
    private static synchronized boolean wanted(){return !listeners.isEmpty();}
    private static void notifyListeners(boolean finished){
        List<Listener> targets;
        synchronized(StationSync.class){
            targets=new ArrayList<>(listeners);if(finished){running=false;listeners.clear();}
        }
        MAIN.post(()->{for(Listener listener:targets)listener.onProgress(finished);});
    }
    private static SharedPreferences store(Context c){return c.getSharedPreferences("phone",Context.MODE_PRIVATE);}
    private static String storedText(SharedPreferences p,String key){
        try{return p.getString(key,"");}catch(ClassCastException damaged){return "";}
    }
    static String savedPayload(Context c){
        return DeviceAccess.restricted(c)?"":storedText(store(c),"snapshot");
    }
    private static String savedHash(String text)throws NoSuchAlgorithmException{
        return DeviceAccess.hex(MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8)));
    }
    private static JSONObject validCache(SharedPreferences p,String saved){
        if(saved.isEmpty())return null;
        try{
            if(p.contains("dashboardHash") && !savedHash(saved).equals(storedText(p,"dashboardHash")))return null;
            JSONObject packet=new JSONObject(saved);validate(packet);return packet;
        }catch(Exception damaged){return null;}
    }
    private static void status(Context c,String message){store(c).edit().putString("syncStatus",message).apply();}
    static String status(Context c){return store(c).getString("syncStatus","");}
    static JSONObject cachedDashboard(Context c){
        return validCache(store(c),savedPayload(c));
    }
    static boolean feature(JSONObject packet,String name){
        JSONObject flags=packet==null?null:packet.optJSONObject("features");
        return flags!=null && Boolean.TRUE.equals(flags.opt(name));
    }
    static JSONObject snapshot(Context c){
        JSONObject packet=cachedDashboard(c);
        if(packet!=null)try{ChangeJournal.open(c).decorate(packet);}catch(Exception unavailable){}
        return packet;
    }
    static boolean readyUpdate(Context c){
        SharedPreferences p=c.getSharedPreferences("software-update",0);
        try{return p.getInt("latestBuild",0)>c.getPackageManager().getPackageInfo(c.getPackageName(),0).versionCode && SoftwareUpdate.apk(c).isFile();}
        catch(Exception unavailable){return false;}
    }
    private static void run(Context context)throws Exception{
        DeviceAccess device=new DeviceAccess(context);byte[] master;
        try{master=device.authorize(context);}
        catch(DeviceAccess.HttpFailure error){if(!authorizationError(context,device,error))throw error;return;}
        if(master==null){status(context,deviceStatus(context));return;}
        if(!wanted())return;
        if(StationProfile.DIARY_STAGE || context.getSharedPreferences("diary-private-v1",0).getBoolean("opened",false)){
            try{
                String day=DiarySync.readingDate;
                DiarySync.round(DiarySync.book(context),device,day.isEmpty()?DiaryBook.today():day);
                if(StationProfile.DIARY_STAGE)status(context,"日记验收通道在线");
            }catch(Exception e){
                if(authorizationError(context,device,e))return;
                if(StationProfile.DIARY_STAGE)status(context,"日记验收通道暂不可用，待发内容保留");
            }
            if(StationProfile.DIARY_STAGE)return;
        }
        String dataStatus;
        boolean confirmed=false;
        try{
            boolean changed=dashboard(context,device::get,master,StationSync::wanted);
            confirmed=true; // Includes a server-confirmed 204 against an intact cache.
            dataStatus=changed?"日程与事项已更新":"日程与事项已是最新";
            if(changed){ClassReminder.refresh(context);StationWidget.update(context);}
        }
        catch(Exception e){
            if(authorizationError(context,device,e))return;
            store(context).edit().putBoolean("dashboardCheckFailed",true).apply();
            dataStatus=e instanceof DeviceAccess.HttpFailure && ((DeviceAccess.HttpFailure)e).code==404?"尚无日程快照":"日程与事项暂未更新";
        }
        JSONObject packet=cachedDashboard(context);
        // A failed refresh leaves the offline copy intact. Only this round's
        // confirmed feature flags can authorize optional network transfers.
        JSONObject grants=confirmed?packet:null;
        try{
            if(packet!=null && packet.has("journalHead"))ChangeJournal.open(context).accept(packet.optJSONArray("changes")==null?
                new org.json.JSONArray():packet.getJSONArray("changes"),packet.getLong("journalHead"));
        }catch(Exception unavailable){}
        if(feature(grants,"workspace") && wanted()){
            try{WorkspaceSync.round(context,device);}catch(Exception e){if(authorizationError(context,device,e))return;dataStatus+=" · 个人记录待同步";}
        }
        status(context,dataStatus);notifyListeners(false);
        if(!wanted())return;
        String wikiStatus;
        try{wikiStatus=CloudWiki.sync(context,device,master,StationSync::wanted)>0?"Wiki 已更新":"Wiki 已是最新";}
        catch(Exception e){if(authorizationError(context,device,e))return;wikiStatus="Wiki 暂未更新";}
        if(feature(grants,"images") && wanted()){
            try{CloudImages.sync(context,device,master,StationSync::wanted);}
            catch(Exception e){if(authorizationError(context,device,e))return;wikiStatus+=" · 配图待更新";}
        }
        String summary=dataStatus+" · "+wikiStatus;
        status(context,summary);notifyListeners(false);
        if(!wanted())return;
        try{
            SoftwareUpdate.sync(context,device);
            store(context).edit().putString("releaseStatus","已检查").apply();
        }catch(Exception e){
            if(authorizationError(context,device,e))return;
            store(context).edit().putString("releaseStatus","软件版本暂未核实").apply();
        }
        if(packet!=null && wanted()){
            try{
                boolean more=ChangeJournal.open(context).recover(device,master,packet,StationSync::wanted);
                store(context).edit().putBoolean("journalCatchingUp",more).apply();
            }catch(Exception e){
                if(authorizationError(context,device,e))return;
                store(context).edit().putBoolean("journalCatchingUp",false).apply();
                status(context,summary+" · 部分变更待补收");
            }
        }
    }
    static String deviceStatus(Context c){
        String state=DeviceAccess.state(c);
        if("revoked".equals(state))return "此设备授权已撤销，本机副本已保留，重新批准后可查看";
        if("pending".equals(state))return "待电脑批准 · "+DeviceAccess.displayCode(c);
        return "正在登记设备";
    }
    private static boolean authorizationError(Context c,DeviceAccess device,Exception e){
        if(!(e instanceof DeviceAccess.HttpFailure))return false;
        int code=((DeviceAccess.HttpFailure)e).code;
        if(code!=401 && code!=403)return false;
        if(code==403){device.state("revoked");status(c,deviceStatus(c));}
        else {
            device.state("pending");
            status(c,"身份验证未通过，请检查系统时间与设备授权");
        }
        return true;
    }
    static boolean dashboard(Context context,DashboardRequest device,byte[] master,BooleanSupplier active)throws Exception{
        SharedPreferences p=store(context);
        String saved=storedText(p,"snapshot"),tag=storedText(p,"dashboardRevision"),hash=storedText(p,"dashboardHash");
        boolean conditional=tag.matches("[a-f0-9]{64}") && validCache(p,saved)!=null;
        DeviceAccess.Reply reply=device.get(conditional?"op=data&known="+tag:"op=data",DeviceAccess.JSON_LIMIT);
        if(!active.getAsBoolean())throw new IOException("同步已取消");
        if(reply.code==204 && conditional){
            if(saved.equals(storedText(p,"snapshot")) && tag.equals(storedText(p,"dashboardRevision")) && hash.equals(storedText(p,"dashboardHash"))){
                SharedPreferences.Editor edit=p.edit();
                if(hash.isEmpty())edit.putString("dashboardHash",savedHash(saved));
                edit.putLong("dashboardCheckedAt",System.currentTimeMillis()).putBoolean("dashboardCheckFailed",false).apply();
                return false;
            }
            reply=device.get("op=data",DeviceAccess.JSON_LIMIT);
        }
        if(reply.code!=200)throw new IOException("未收到完整业务快照");
        JSONObject sealed=reply.json;
        JSONObject packet=unseal(sealed,master,"zhixing-relay-v1");
        validate(packet);
        packet.remove("softwareUpdate");
        if(!active.getAsBoolean())throw new IOException("同步已取消");
        String next=packet.toString();
        if(!p.edit().putString("snapshot",next).putString("dashboardRevision",CloudWiki.token(sealed))
                .putString("dashboardHash",savedHash(next)).commit()){
            // SharedPreferences changes its in-memory values before reporting a disk write failure.
            p.edit().putString("snapshot",saved.isEmpty()?null:saved).putString("dashboardRevision",tag.isEmpty()?null:tag)
                .putString("dashboardHash",hash.isEmpty()?null:hash).apply();
            throw new IOException("数据未保存");
        }
        p.edit().putLong("dashboardCheckedAt",System.currentTimeMillis()).putBoolean("dashboardCheckFailed",false).apply();
        return true;
    }
    static JSONObject unseal(JSONObject sealed,byte[] master,String aad)throws Exception{
        if(sealed==null || !"zhixing-sealed-v1".equals(sealed.getString("format")))throw new IOException("业务快照格式不符");
        byte[] nonce=DeviceAccess.decode(sealed.getString("nonce"));if(nonce.length!=12)throw new IOException("业务快照随机数不符");
        Cipher aes=Cipher.getInstance("AES/GCM/NoPadding");
        aes.init(Cipher.DECRYPT_MODE,new SecretKeySpec(master,"AES"),new GCMParameterSpec(128,nonce));
        aes.updateAAD(aad.getBytes(StandardCharsets.UTF_8));
        return new JSONObject(new String(aes.doFinal(DeviceAccess.decode(sealed.getString("ciphertext"))),StandardCharsets.UTF_8));
    }
    static void validate(JSONObject data)throws Exception{
        int version=data.getInt("version");if(version!=1 && version!=2)throw new IOException("业务快照版本不支持");
        java.time.LocalDate.parse(data.getString("semester"));java.time.LocalDate.parse(data.getString("fromDate"));data.getString("captured");
        org.json.JSONArray events=data.getJSONArray("events");
        for(int i=0;i<events.length();i++){JSONObject e=events.getJSONObject(i);
            java.time.LocalDate.parse(e.getString("date"));java.time.LocalTime.parse(e.getString("start"));java.time.LocalTime.parse(e.getString("end"));
            e.getString("title");e.getString("kind");}
        for(String key:new String[]{"projects","activities","unscheduled","tasks","wikiCatalog"}){
            if((key.equals("tasks")||key.equals("wikiCatalog"))&&!data.has(key))continue;
            org.json.JSONArray rows=data.getJSONArray(key);for(int i=0;i<rows.length();i++)rows.getJSONObject(i);
        }
    }
}
