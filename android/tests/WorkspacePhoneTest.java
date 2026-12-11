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
