package local.zhixing.station;

import org.json.*;
import java.util.*;
import java.time.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.regex.Pattern;

/** One atomic encrypted document contains the acknowledged copies and ordered local operations. */
final class DiaryBook {
    interface Storage {String read() throws Exception; void save(String value) throws Exception;}
    private final Storage storage;
    private final boolean workspace;
    DiaryBook(Storage storage){this(storage,false);}
    DiaryBook(Storage storage,boolean workspace){this.storage=storage;this.workspace=workspace;}
    private void checkDate(String d){if(workspace){if(!"workspace".equals(d))throw new IllegalArgumentException();}else date(d);}
    static String today(){return LocalDate.now(ZoneId.of("Asia/Shanghai")).toString();}
    static void date(String value){if(!LocalDate.parse(value).toString().equals(value)||value.compareTo(today())>0)throw new IllegalArgumentException();}
    private JSONObject load()throws Exception{
        String raw=storage.read();return raw==null?new JSONObject().put("days",new JSONObject()).put("queue",new JSONArray()):new JSONObject(raw);
    }
    private void save(JSONObject db)throws Exception{storage.save(db.toString());}
    static JSONObject empty(String d)throws JSONException{return new JSONObject().put("schemaVersion",1).put("date",d).put("cards",new JSONArray()).put("entries",new JSONArray());}
    static String group(JSONObject op)throws JSONException{return op.getString("type").equals("check.set")?"cards":"entries";}
    static String key(JSONObject op)throws JSONException{return op.getString("date")+"/"+group(op)+"/"+op.getString("itemId");}
    static JSONObject find(JSONArray rows,String id)throws JSONException{
        for(int i=0;i<rows.length();i++)if(rows.getJSONObject(i).getString("id").equals(id))return rows.getJSONObject(i);
        return null;
    }
    private static JSONObject day(JSONObject db,String d)throws JSONException{
        JSONObject days=db.getJSONObject("days");
        if(!days.has(d))days.put(d,empty(d));
        return days.getJSONObject(d);
    }
    private static void merge(JSONArray rows,JSONObject value)throws JSONException{
        JSONObject old=find(rows,value.getString("id"));
        if(old==null){rows.put(value);return;}
        if(value.getInt("rev")<old.getInt("rev"))return;
        Iterator<String> fields=value.keys();while(fields.hasNext()){String f=fields.next();old.put(f,value.get(f));}
    }
    synchronized void acceptDay(String d,JSONObject value)throws Exception{
        checkDate(d);if(!d.equals(value.getString("date"))||value.getInt("schemaVersion")!=1)throw new IllegalArgumentException();
        JSONObject db=load(),local=day(db,d);
        for(String g:new String[]{"cards","entries"}){
            JSONArray incoming=value.getJSONArray(g);
            for(int i=0;i<incoming.length();i++)merge(local.getJSONArray(g),incoming.getJSONObject(i));
        }
        save(db);
    }
    private static JSONObject view(JSONObject db,String d)throws JSONException{
        JSONObject result=new JSONObject(day(db,d).toString());JSONArray q=db.getJSONArray("queue");
        for(int i=0;i<q.length();i++){
            JSONObject record=q.getJSONObject(i),op=record.getJSONObject("op");if(!d.equals(op.getString("date")))continue;
            JSONArray rows=result.getJSONArray(group(op));String id=op.getString("itemId");JSONObject row=find(rows,id);
            if(row==null){row=new JSONObject().put("id",id);rows.put(row);}
            String field=op.has("done")?"done":"text";
            row.put(field,op.get(field)).put("rev",op.getInt("baseRev")+1);
            if(!row.has("problem"))row.put("syncState",record.optString("state","pending"));
            if(record.has("problem"))row.put("problem",record.getJSONObject("problem")).put("syncState",record.getString("state"));
        }
        return result;
    }
    synchronized JSONObject view(String d)throws Exception{checkDate(d);return view(load(),d);}
    private void validate(JSONObject op)throws Exception{
        checkDate(op.getString("date"));String type=op.getString("type"),id=op.getString("itemId");
        if(!(op.get("schemaVersion") instanceof Integer)||op.getInt("schemaVersion")!=1||op.length()!=7||!(op.get("baseRev") instanceof Integer)||op.getInt("baseRev")<0||!uuid(op.getString("opId")))throw new IllegalArgumentException();
        if(workspace){
            Object value=op.get("text");
            if(!type.equals("work.set") || !id.matches("(?:note:[a-z0-9-]{1,36}|focus|review:[0-9-]{11}/[a-z0-9:_-]{1,80})") ||
               !(value==JSONObject.NULL || value instanceof String && ((String)value).length()<=4000))throw new IllegalArgumentException();
        }else if(type.equals("check.set")){
            if(!id.matches("[a-z0-9][a-z0-9:_-]{0,79}")||!(op.get("done") instanceof Boolean))throw new IllegalArgumentException();
        }else if(type.equals("entry.set")&&uuid(id)&&op.has("text")){
            Object t=op.get("text");if(t!=JSONObject.NULL && (!(t instanceof String)||((String)t).trim().isEmpty()||((String)t).codePointCount(0,((String)t).length())>12000||Pattern.compile("[\\x00-\\x08\\x0b\\x0c\\x0e-\\x1f]").matcher((String)t).find()))throw new IllegalArgumentException();
        }else throw new IllegalArgumentException();
    }
    static boolean uuid(String s){return s.matches("[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}");}
    synchronized JSONObject enqueue(JSONObject op)throws Exception{
        validate(op);JSONObject db=load(),v=view(db,op.getString("date"));JSONObject row=find(v.getJSONArray(group(op)),op.getString("itemId"));
        JSONArray outstanding=db.getJSONArray("queue");int same=index(outstanding,op.getString("opId"));
        if(same>=0){
            JSONObject original=outstanding.getJSONObject(same).getJSONObject("op");
            Iterator<String> fields=op.keys();
            while(fields.hasNext()){String f=fields.next();if(!op.get(f).equals(original.opt(f)))throw new IllegalArgumentException();}
            return new JSONObject().put("status","pending");
        }
        JSONObject receipts=db.optJSONObject(workspace?"workspaceLastAck":"diaryLastAck");
        JSONArray prior=receipts==null?null:receipts.optJSONArray(receiptKey(op));
        if(prior!=null && prior.getString(0).equals(op.getString("opId"))){
            if(!prior.getString(1).equals(payloadDigest(op)))throw new IllegalArgumentException();
            return new JSONObject().put("status","duplicate");
        }
        int rev=row==null?0:row.getInt("rev");
        if(row!=null&&row.has("problem"))throw new IllegalStateException("请先处理冲突");
        JSONObject record=new JSONObject().put("op",op);
        if(rev!=op.getInt("baseRev")){
            if(row!=null&&row.has("syncState"))throw new IllegalStateException("本机内容已变化，请重新核对");
            record.put("state","conflict").put("problem",new JSONObject().put("observedAt",System.currentTimeMillis()).put("currentRev",rev).put("current",row==null?JSONObject.NULL:row));
        }
        db.getJSONArray("queue").put(record);save(db);return new JSONObject().put("status","pending");
    }
    // Preserve the existing workspace key. Diary IDs are scoped to a day and a row type.
    private String receiptKey(JSONObject op)throws JSONException{return workspace?op.getString("itemId"):key(op);}
    private static String payloadDigest(JSONObject op)throws Exception{
        String payload=new JSONArray().put(op.getInt("baseRev")).put(op.get(op.has("done")?"done":"text")).toString();
        return Base64.getEncoder().encodeToString(MessageDigest.getInstance("SHA-256")
            .digest(payload.getBytes(StandardCharsets.UTF_8)));
    }
    synchronized JSONArray heads()throws Exception{
        JSONArray q=load().getJSONArray("queue"),result=new JSONArray();Set<String> seen=new HashSet<>();
        for(int i=0;i<q.length();i++){JSONObject r=q.getJSONObject(i);if(seen.add(key(r.getJSONObject("op")))&&!r.has("problem"))result.put(r);}
        return result;
    }
    private static int index(JSONArray q,String opId)throws JSONException{
        for(int i=0;i<q.length();i++)if(q.getJSONObject(i).getJSONObject("op").getString("opId").equals(opId))return i;
        return -1;
    }
    synchronized JSONObject freeze(String opId,JSONObject box)throws Exception{
        JSONObject db=load();JSONArray q=db.getJSONArray("queue");int i=index(q,opId);if(i<0)return null;
        JSONObject r=q.getJSONObject(i);if(!r.has("box")){r.put("box",box);save(db);}return r.getJSONObject("box");
    }
    synchronized void waiting(String id)throws Exception{
        JSONObject db=load();JSONArray q=db.getJSONArray("queue");int i=index(q,id);if(i>=0 && !"waiting".equals(q.getJSONObject(i).optString("state"))){q.getJSONObject(i).put("state","waiting");save(db);}
    }
    synchronized void receipt(String id,JSONObject ack)throws Exception{
        if(!id.equals(ack.getString("opId")))throw new IllegalArgumentException();
        JSONObject db=load();JSONArray q=db.getJSONArray("queue");int i=index(q,id);if(i<0)return;
        JSONObject r=q.getJSONObject(i),op=r.getJSONObject("op"),value=ack.optJSONObject("current");
        String status=ack.getString("status");
        if(value!=null){
            if(!op.getString("itemId").equals(value.getString("id")))throw new IllegalArgumentException();
            merge(day(db,op.getString("date")).getJSONArray(group(op)),value);
        }
        if(status.equals("applied")||status.equals("duplicate")){
            if(value==null||ack.getInt("rev")!=op.getInt("baseRev")+1||value.getInt("rev")<ack.getInt("rev"))throw new IllegalArgumentException();
            String section=workspace?"workspaceLastAck":"diaryLastAck";
            JSONObject receipts=db.optJSONObject(section);
            if(receipts==null){receipts=new JSONObject();db.put(section,receipts);}
            receipts.put(receiptKey(op),new JSONArray().put(id).put(payloadDigest(op)));
            q.remove(i);
        }else if(status.equals("conflict")||status.equals("rejected"))r.put("problem",new JSONObject(ack.toString()).put("observedAt",System.currentTimeMillis())).put("state",status);
        else throw new IllegalArgumentException();
        save(db);
    }
    synchronized void resolve(String day,String type,String item,boolean keep,int expected)throws Exception{
        JSONObject db=load();JSONArray q=db.getJSONArray("queue");JSONObject last=null,problem=null;
        for(int i=0;i<q.length();i++){
            JSONObject r=q.getJSONObject(i),op=r.getJSONObject("op");
            if(day.equals(op.getString("date"))&&item.equals(op.getString("itemId"))&&type.equals(op.getString("type"))){
                if(r.has("problem"))problem=r.getJSONObject("problem");last=op;q.remove(i--);
            }
        }
        if(problem==null||last==null)throw new IllegalStateException();
        if(keep){
            if(problem.optInt("currentRev",-1)!=expected||expected<0)throw new IllegalStateException();
            last.put("opId",UUID.randomUUID().toString()).put("baseRev",expected);
            q.put(new JSONObject().put("op",last));
        }
        save(db);
    }
}
