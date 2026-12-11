package local.zhixing.station;

import android.animation.ValueAnimator;
import android.content.Context;
import android.widget.FrameLayout;
import android.widget.TextView;

/** Keep a single baseline while successive connection messages replace each other. */
final class StatusLine extends FrameLayout {
    private final TextView label;
    private String target = "";

    StatusLine(Context context) {
        super(context);
        label = new TextView(context);
        label.setTextSize(12);
        label.setTextColor(0xff67584f);
        label.setMinLines(1);
        addView(label, new LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT));
    }

    void setText(String message) {
        if (message.equals(target)) return;
        target = message;
        label.animate().cancel();
        if (!isLaidOut() || !ValueAnimator.areAnimatorsEnabled() || label.length() == 0) {
            label.setText(message);
            label.setAlpha(1f);
            return;
        }
        label.animate().alpha(.2f).setDuration(70).withEndAction(() -> {
            if (!message.equals(target)) return;
            label.setText(message);
            label.animate().alpha(1f).setDuration(140).start();
        }).start();
    }
}
