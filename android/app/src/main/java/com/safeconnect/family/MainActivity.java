package com.safeconnect.family;

import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.util.Log;
import android.webkit.PermissionRequest;

import androidx.activity.EdgeToEdge;

import com.getcapacitor.BridgeWebChromeClient;
import com.getcapacitor.BridgeActivity;

import java.util.Arrays;

public class MainActivity extends BridgeActivity {

    private static final String TAG = "SafeConnectMedia";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);

        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().setWebChromeClient(
                new BridgeWebChromeClient(getBridge()) {
                    @Override
                    public void onPermissionRequest(PermissionRequest request) {
                        Log.i(TAG, "WebView origin: " + request.getOrigin());
                        Log.i(TAG, "Requested resources: "
                            + Arrays.toString(request.getResources()));

                        Log.i(TAG, "CAMERA granted: "
                            + (checkSelfPermission(Manifest.permission.CAMERA)
                            == PackageManager.PERMISSION_GRANTED));

                        Log.i(TAG, "RECORD_AUDIO granted: "
                            + (checkSelfPermission(Manifest.permission.RECORD_AUDIO)
                            == PackageManager.PERMISSION_GRANTED));

                        Log.i(TAG, "MODIFY_AUDIO_SETTINGS granted: "
                            + (checkSelfPermission(Manifest.permission.MODIFY_AUDIO_SETTINGS)
                            == PackageManager.PERMISSION_GRANTED));

                        super.onPermissionRequest(request);
                    }
                }
            );
        }
    }
}
