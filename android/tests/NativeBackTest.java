package local.zhixing.station;

import android.app.AlertDialog;
import android.content.DialogInterface;
import android.webkit.ValueCallback;
import android.webkit.WebView;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.*;
import org.robolectric.annotation.Config;
import org.robolectric.shadows.ShadowAlertDialog;
import org.robolectric.util.ReflectionHelpers;
import static org.junit.Assert.*;

@RunWith(RobolectricTestRunner.class) @Config(sdk={34,36},manifest=Config.NONE)
public class NativeBackTest {
    @Test public void imeThenLayerThenDraftConfirmationBeforeExit(){
        MainActivity activity=Robolectric.buildActivity(MainActivity.class).get();
        final String[] reply={"\"layer\""};
        final int[] calls={0};
        WebView web=new WebView(activity){
            @Override public void evaluateJavascript(String script,ValueCallback<String> callback){
                calls[0]++;callback.onReceiveValue(reply[0]);
            }
        };
        activity.setContentView(web);
        ReflectionHelpers.setField(activity,"web",web);
        ReflectionHelpers.setField(activity,"ready",true);
        ReflectionHelpers.setField(activity,"imeVisible",true);
        ReflectionHelpers.callInstanceMethod(activity,"handleBack");
        assertEquals(0,calls[0]);
        ReflectionHelpers.setField(activity,"imeVisible",false);
        ReflectionHelpers.callInstanceMethod(activity,"handleBack");
        assertFalse(activity.isFinishing());
        reply[0]="\"draft\"";
        ReflectionHelpers.callInstanceMethod(activity,"handleBack");
        AlertDialog dialog=ShadowAlertDialog.getLatestAlertDialog();
        assertTrue(dialog.isShowing());
        dialog.getButton(DialogInterface.BUTTON_NEGATIVE).performClick();
        Shadows.shadowOf(android.os.Looper.getMainLooper()).idle();
        assertFalse(activity.isFinishing());
        ReflectionHelpers.callInstanceMethod(activity,"handleBack");
        ShadowAlertDialog.getLatestAlertDialog().getButton(DialogInterface.BUTTON_POSITIVE).performClick();
        Shadows.shadowOf(android.os.Looper.getMainLooper()).idle();
        assertTrue(activity.isFinishing());
    }
}
