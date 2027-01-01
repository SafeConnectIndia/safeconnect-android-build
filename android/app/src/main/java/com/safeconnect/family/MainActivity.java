package com.safeconnect.family;

import android.app.role.RoleManager;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import android.webkit.PermissionRequest;

import androidx.activity.EdgeToEdge;

import com.getcapacitor.BridgeWebChromeClient;
import com.getcapacitor.BridgeActivity;

import java.util.Arrays;

public class MainActivity extends BridgeActivity {
    private static final String TAG = "SafeConnectMedia";
    private static final int REQUEST_DEFAULT_DIALER = 8102;
    private static final String PREFS = "safeconnect_phone_role";
    private static final String KEY_PROMPT_SHOWN = "default_dialer_prompt_shown";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(PhoneDialerPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);

        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().setWebChromeClient(
                new BridgeWebChromeClient(getBridge()) {
                    @Override
                    public void onPermissionRequest(PermissionRequest request) {
                        Log.i(TAG, "WebView origin: " + request.getOrigin());
                        Log.i(TAG, "Requested resources: " + Arrays.toString(request.getResources()));
                        super.onPermissionRequest(request);
                    }
                }
            );
        }

        if (savedInstanceState == null) {
            getWindow().getDecorView().postDelayed(() -> { requestDefaultDialerOnce(); forwardDialIntent(getIntent()); }, 700);
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        forwardDialIntent(intent);
    }

    private void forwardDialIntent(Intent intent) {
        if (intent == null || !Intent.ACTION_DIAL.equals(intent.getAction())) return;
        Uri data = intent.getData();
        String number = data == null ? "" : data.getSchemeSpecificPart();
        if (number == null) number = "";
        final String safeNumber = org.json.JSONObject.quote(number);
        getWindow().getDecorView().postDelayed(() -> {
            if (getBridge() != null && getBridge().getWebView() != null) {
                getBridge().getWebView().evaluateJavascript(
                    "window.safeconnectSetDialNumber && window.safeconnectSetDialNumber(" + safeNumber + ")", null);
            }
        }, 900);
    }

    private void requestDefaultDialerOnce() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return;
        RoleManager roleManager = getSystemService(RoleManager.class);
        if (roleManager == null || !roleManager.isRoleAvailable(RoleManager.ROLE_DIALER)) return;
        if (roleManager.isRoleHeld(RoleManager.ROLE_DIALER)) return;

        SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        if (prefs.getBoolean(KEY_PROMPT_SHOWN, false)) return;

        // Do not repeatedly interrupt users who decline the system dialog.
        prefs.edit().putBoolean(KEY_PROMPT_SHOWN, true).apply();
        try {
            Intent requestRole = roleManager.createRequestRoleIntent(RoleManager.ROLE_DIALER);
            startActivityForResult(requestRole, REQUEST_DEFAULT_DIALER);
        } catch (Exception error) {
            Log.e(TAG, "Unable to request default dialer role", error);
        }
    }
}
