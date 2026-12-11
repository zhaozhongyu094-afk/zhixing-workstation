package local.zhixing.station;

import android.content.Context;
import android.content.SharedPreferences;
import org.json.*;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;
import static org.junit.Assert.*;

@RunWith(RobolectricTestRunner.class) @Config(sdk={34,36},manifest=Config.NONE)
public class LocalNotebookTest {
    @Test public void preservesLocalOwnershipAndRetainsAmbiguousLegacyRowsPrivately() throws Exception {
        Context c = RuntimeEnvironment.getApplication();
        SharedPreferences store = c.getSharedPreferences("notebook", Context.MODE_PRIVATE);
        LocalNotebook notebook = new LocalNotebook(c);
        JSONObject mine = new JSONObject().put("id", "own").put("title", "本机随手记");
        JSONObject shared = new JSONObject().put("id", "shared").put("title", "合成共享标题");
        JSONObject book = new JSONObject().put("items", new JSONArray().put(mine));
        store.edit().putString("tools", book.toString()).commit();
        assertTrue(new JSONObject(notebook.read()).getJSONArray("items").getJSONObject(0).getBoolean("owned"));

        mine.put("owned",true);
        book.put("workspaceMigrated",true).getJSONArray("items").put(shared);
        store.edit().putString("tools", book.toString()).commit();
        DeviceAccess.prefs(c).edit().putString("state","revoked").commit();
        JSONObject view = new JSONObject(notebook.read());
        assertEquals(1,view.getJSONArray("items").length());
        assertFalse(view.toString().contains("合成共享标题"));
        view.getJSONArray("items").put(new JSONObject().put("id","another").put("title","新本机记录").put("owned",true));
        assertTrue(notebook.save(view.toString()));
        assertEquals(2,new JSONObject(new LocalNotebook(c).read()).getJSONArray("items").length());
        assertEquals("shared",new JSONArray(store.getString("legacyUnattributed","")).getJSONObject(0).getString("id"));
        assertFalse(notebook.read().contains("合成共享标题"));
    }
}
