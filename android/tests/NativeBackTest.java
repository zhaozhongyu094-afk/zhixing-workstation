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
    @Test public void nativeControlsKeepHeightAndIndicatePressedAndDisabledStates(){
        MainActivity activity=Robolectric.buildActivity(MainActivity.class).get();
        android.widget.Button b=ReflectionHelpers.callInstanceMethod(activity,"button",
            ReflectionHelpers.ClassParameter.from(String.class,"测试"));
        int height=Math.round(activity.getResources().getDisplayMetrics().density*48);
        assertTrue(b.getMinHeight()>=height && b.getMinimumHeight()>=height);
        android.graphics.drawable.Drawable bg=b.getBackground();
        android.graphics.drawable.Drawable idle=bg.getCurrent();
        b.setPressed(true);
        assertNotSame(idle,bg.getCurrent());
        b.setPressed(false);
        assertSame(idle,bg.getCurrent());
        int text=b.getCurrentTextColor();
        b.setEnabled(false);
        assertNotSame(idle,bg.getCurrent());
        assertNotEquals(text,b.getCurrentTextColor());
    }
    @Test public void successfulTouchUsesSystemConfirmationOnlyOnActiveWebView(){
        MainActivity activity=Robolectric.buildActivity(MainActivity.class).get();
        final boolean[] foreground={true};
        final int[] pulses={0};
        WebView web=new WebView(activity){
            @Override public boolean hasWindowFocus(){return foreground[0];}
            @Override public boolean performHapticFeedback(int code){
                assertEquals(android.view.HapticFeedbackConstants.CONFIRM,code);
                pulses[0]++;return true;
            }
        };
        ReflectionHelpers.setField(activity,"web",web);
        web.setHapticFeedbackEnabled(true);
        ReflectionHelpers.callInstanceMethod(activity,"confirmAction");
        assertEquals(0,pulses[0]);
        ReflectionHelpers.setField(activity,"ready",true);
        ReflectionHelpers.callInstanceMethod(activity,"confirmAction");
        assertEquals(1,pulses[0]);
        web.setHapticFeedbackEnabled(false);
        ReflectionHelpers.callInstanceMethod(activity,"confirmAction");
        web.setHapticFeedbackEnabled(true);foreground[0]=false;
        ReflectionHelpers.callInstanceMethod(activity,"confirmAction");
        assertEquals(1,pulses[0]);
    }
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
        assertTrue(dialog.getButton(DialogInterface.BUTTON_NEGATIVE).getMinHeight()>=
            Math.round(48*activity.getResources().getDisplayMetrics().density));
        dialog.getButton(DialogInterface.BUTTON_NEGATIVE).performClick();
        Shadows.shadowOf(android.os.Looper.getMainLooper()).idle();
        assertFalse(activity.isFinishing());
        ReflectionHelpers.callInstanceMethod(activity,"handleBack");
        ShadowAlertDialog.getLatestAlertDialog().getButton(DialogInterface.BUTTON_POSITIVE).performClick();
        Shadows.shadowOf(android.os.Looper.getMainLooper()).idle();
        assertTrue(activity.isFinishing());
    }
}
