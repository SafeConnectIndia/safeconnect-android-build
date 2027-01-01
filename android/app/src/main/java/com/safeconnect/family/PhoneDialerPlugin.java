package com.safeconnect.family;

import android.content.Intent;
import android.net.Uri;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "PhoneDialer")
public class PhoneDialerPlugin extends Plugin {
    @PluginMethod
    public void call(PluginCall call) {
        String number = call.getString("number", "").trim();
        if (number.isEmpty()) {
            call.reject("Enter a phone number.");
            return;
        }
        try {
            Intent intent = new Intent(Intent.ACTION_CALL, Uri.fromParts("tel", number, null));
            getContext().startActivity(intent);
            call.resolve();
        } catch (SecurityException error) {
            call.reject("Allow Phone permission and set SafeConnect as the default phone app.", error);
        } catch (Exception error) {
            call.reject("Could not start the SIM call.", error);
        }
    }
}
