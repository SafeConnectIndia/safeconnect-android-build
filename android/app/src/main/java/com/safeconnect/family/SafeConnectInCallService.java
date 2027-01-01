package com.safeconnect.family;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.telecom.Call;
import android.telecom.InCallService;
import android.util.Log;

public class SafeConnectInCallService extends InCallService {
    private static final String TAG = "SafeConnectInCall";
    private static final String CHANNEL_ID = "safeconnect_calls";
    private static final int NOTIFICATION_ID = 7301;
    static volatile Call currentCall;

    private final Call.Callback callback = new Call.Callback() {
        @Override public void onStateChanged(Call call, int state) {
            refreshCallNotification(call);
            InCallActivity.refreshIfVisible();
        }
        @Override public void onDetailsChanged(Call call, Call.Details details) {
            refreshCallNotification(call);
            InCallActivity.refreshIfVisible();
        }
    };

    @Override public void onCallAdded(Call call) {
        super.onCallAdded(call);
        currentCall = call;
        call.registerCallback(callback);
        createNotificationChannel();
        refreshCallNotification(call);
        try {
            Intent screen = new Intent(this, InCallActivity.class);
            screen.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            startActivity(screen);
        } catch (Exception error) {
            Log.e(TAG, "Could not open in-call screen", error);
        }
    }

    @Override public void onCallRemoved(Call call) {
        call.unregisterCallback(callback);
        if (currentCall == call) currentCall = null;
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager != null) manager.cancel(NOTIFICATION_ID);
        InCallActivity.refreshIfVisible();
        super.onCallRemoved(call);
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID, "Phone calls", NotificationManager.IMPORTANCE_HIGH);
            channel.setDescription("Incoming and ongoing SIM calls");
            channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (manager != null) manager.createNotificationChannel(channel);
        }
    }

    private void refreshCallNotification(Call call) {
        if (call.getState() == Call.STATE_DISCONNECTED) return;
        String number = "Phone call";
        Uri handle = call.getDetails() == null ? null : call.getDetails().getHandle();
        if (handle != null && handle.getSchemeSpecificPart() != null) {
            number = handle.getSchemeSpecificPart();
        }
        Intent open = new Intent(this, InCallActivity.class);
        open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent content = PendingIntent.getActivity(this, 7301, open,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            ? new Notification.Builder(this, CHANNEL_ID)
            : new Notification.Builder(this);
        builder.setSmallIcon(android.R.drawable.sym_action_call)
            .setContentTitle(call.getState() == Call.STATE_RINGING ? "Incoming call" : "Call in progress")
            .setContentText(number)
            .setCategory(Notification.CATEGORY_CALL)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setOngoing(call.getState() != Call.STATE_DISCONNECTED)
            .setContentIntent(content)
            .setFullScreenIntent(content, call.getState() == Call.STATE_RINGING);
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager != null) manager.notify(NOTIFICATION_ID, builder.build());
    }
}
