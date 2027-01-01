package com.safeconnect.family;

import android.app.Activity;
import android.graphics.Color;
import android.os.Bundle;
import android.telecom.Call;
import android.view.Gravity;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

public class InCallActivity extends Activity {
    private static InCallActivity visible;
    private TextView status;
    private TextView number;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
            | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
            | WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        visible = this;
        buildScreen();
        refresh();
    }

    @Override protected void onResume() { super.onResume(); visible = this; refresh(); }
    @Override protected void onDestroy() {
        if (visible == this) visible = null;
        super.onDestroy();
    }

    static void refreshIfVisible() {
        if (visible != null) visible.runOnUiThread(visible::refresh);
    }

    private void buildScreen() {
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setGravity(Gravity.CENTER);
        root.setPadding(28, 36, 28, 36);
        root.setBackgroundColor(Color.rgb(5, 8, 13));

        TextView brand = new TextView(this);
        brand.setText("SAFECONNECT");
        brand.setTextColor(Color.rgb(84, 230, 220));
        brand.setTextSize(13);
        brand.setGravity(Gravity.CENTER);
        root.addView(brand);

        number = new TextView(this);
        number.setTextColor(Color.WHITE);
        number.setTextSize(27);
        number.setGravity(Gravity.CENTER);
        number.setPadding(0, 36, 0, 12);
        root.addView(number);

        status = new TextView(this);
        status.setTextColor(Color.LTGRAY);
        status.setTextSize(15);
        status.setGravity(Gravity.CENTER);
        status.setPadding(0, 0, 0, 44);
        root.addView(status);

        LinearLayout actions = new LinearLayout(this);
        actions.setGravity(Gravity.CENTER);
        actions.setOrientation(LinearLayout.HORIZONTAL);

        Button answer = new Button(this);
        answer.setText("Answer");
        answer.setOnClickListener(v -> {
            Call call = SafeConnectInCallService.currentCall;
            if (call != null) call.answer(android.telecom.VideoProfile.STATE_AUDIO_ONLY);
            refresh();
        });
        actions.addView(answer);

        Button reject = new Button(this);
        reject.setText("Decline");
        reject.setOnClickListener(v -> {
            Call call = SafeConnectInCallService.currentCall;
            if (call != null) call.reject(false, null);
            finish();
        });
        actions.addView(reject);

        Button end = new Button(this);
        end.setText("End call");
        end.setOnClickListener(v -> {
            Call call = SafeConnectInCallService.currentCall;
            if (call != null) call.disconnect();
            finish();
        });
        actions.addView(end);

        root.addView(actions);
        setContentView(root);
    }

    private void refresh() {
        Call call = SafeConnectInCallService.currentCall;
        if (call == null) {
            status.setText("Call ended");
            number.setText("SafeConnect Phone");
            finish();
            return;
        }
        CharSequence display = call.getDetails() == null || call.getDetails().getHandle() == null
            ? null : call.getDetails().getHandle().getSchemeSpecificPart();
        number.setText(display == null ? "Phone call" : display);
        switch (call.getState()) {
            case Call.STATE_RINGING: status.setText("Incoming call"); break;
            case Call.STATE_DIALING: status.setText("Calling…"); break;
            case Call.STATE_CONNECTING: status.setText("Connecting…"); break;
            case Call.STATE_ACTIVE: status.setText("Connected"); break;
            case Call.STATE_HOLDING: status.setText("On hold"); break;
            case Call.STATE_DISCONNECTED: status.setText("Call ended"); break;
            default: status.setText("Phone call");
        }
    }
}
