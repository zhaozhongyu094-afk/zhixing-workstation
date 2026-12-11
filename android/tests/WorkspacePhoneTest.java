package local.zhixing.station;
import android.content.Context;
import org.json.*;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.*;
import org.robolectric.annotation.Config;
import static org.junit.Assert.*;
@RunWith(RobolectricTestRunner.class) @Config(sdk={34,36})
public class WorkspacePhoneTest {
 @Test public void replayAfterLostResponseUsesOneQueueEntryEvenAfterAcknowledgement()throws Exception{
    final String[] saved={null};
    DiaryBook.Storage storage=new DiaryBook.Storage(){
        public String read(){return saved[0];}
        public void save(String value){saved[0]=value;}
    };
    DiaryBook book=new DiaryBook(storage,true);
    String id="note:42",op=java.util.UUID.randomUUID().toString();
    String text=new JSONObject().put("title","合成课程备注").put("done",false).toString();
    WorkspaceSync.enqueue(book,id,text,0,op);
    WorkspaceSync.enqueue(book,id,text,0,op);
    assertEquals(1,book.heads().length());
    JSONObject row=new JSONObject().put("id",id).put("text",text).put("rev",1);
    book.receipt(op,new JSONObject().put("opId",op).put("status","applied").put("rev",1).put("current",row));
    DiaryBook reopened=new DiaryBook(storage,true);
    WorkspaceSync.enqueue(reopened,id,text,0,op);
    assertEquals(0,reopened.heads().length());
    assertEquals(1,reopened.view("workspace").getJSONArray("entries").length());
    assertThrows(IllegalArgumentException.class,()->WorkspaceSync.enqueue(reopened,id,"different",0,op));
 }
 @Test public void diaryReplayAfterAcknowledgementKeepsRowsBoundToTheirDate()throws Exception{
    final String[] saved={null};
    DiaryBook.Storage storage=new DiaryBook.Storage(){
        public String read(){return saved[0];}
        public void save(String value){saved[0]=value;}
    };
    DiaryBook diary=new DiaryBook(storage);
    String date="2024-01-02",id=java.util.UUID.randomUUID().toString(),opId=java.util.UUID.randomUUID().toString();
    JSONObject op=new JSONObject().put("schemaVersion",1).put("type","entry.set").put("date",date)
        .put("opId",opId).put("itemId",id).put("baseRev",0).put("text","仅供验收");
    assertEquals("pending",diary.enqueue(op).getString("status"));
    JSONObject row=new JSONObject().put("id",id).put("rev",1).put("text","仅供验收");
    diary.receipt(opId,new JSONObject().put("opId",opId).put("rev",1).put("current",row).put("status","applied"));
    DiaryBook reopened=new DiaryBook(storage);
    assertEquals("duplicate",reopened.enqueue(op).getString("status"));
    assertEquals(0,reopened.heads().length());
    assertEquals(1,reopened.view(date).getJSONArray("entries").length());
    assertEquals(0,reopened.view("2024-01-03").getJSONArray("entries").length());
    assertThrows(IllegalArgumentException.class,()->reopened.enqueue(op.put("text","改变的内容")));
 }
 @Test public void oldConfirmationCannotEndANewerSession()throws Exception{
    Context c=RuntimeEnvironment.getApplication();long first=System.currentTimeMillis()+1500000,second=first+900000;
    JSONObject focus=new JSONObject().put("until",first).put("duration",1500).put("focusCount",0).put("finished",false);
    LiveStatus.accept(c,focus,1);
    LiveStatus.accept(c,focus.put("until",second),2);
    assertEquals(second,new JSONObject(LiveStatus.cancelIf(c,first)).getLong("until"));
    assertEquals(0,new JSONObject(LiveStatus.cancelIf(c,second)).getLong("until"));
 }
 @Test public void deadlineIsAbsoluteAndOldRevisionIsIgnored()throws Exception{
    Context c=RuntimeEnvironment.getApplication();long until=System.currentTimeMillis()+1500000;
    JSONObject session=new JSONObject().put("until",until).put("duration",1500).put("focusCount",2).put("finished",false);
    LiveStatus.accept(c,session,4);
    assertEquals(until,new JSONObject(LiveStatus.state(c)).getLong("until"));
    LiveStatus.accept(c,session.put("until",until+55000),3);
    assertEquals(until,new JSONObject(LiveStatus.state(c)).getLong("until"));
    LiveStatus.accept(c,session.put("until",System.currentTimeMillis()-1),5);
    assertEquals(3,new JSONObject(LiveStatus.state(c)).getInt("focusCount"));
    LiveStatus.accept(c,session,5);assertEquals(3,new JSONObject(LiveStatus.state(c)).getInt("focusCount"));
 }
}
