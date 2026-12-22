package com.imenu25.pos;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(DeviceSerialPlugin.class);
        registerPlugin(ScalePlugin.class);
        registerPlugin(PrinterPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
