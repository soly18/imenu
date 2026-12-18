package com.imenu25.pos;

import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.hardware.usb.UsbDevice;
import android.hardware.usb.UsbDeviceConnection;
import android.hardware.usb.UsbManager;
import android.os.Build;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.hoho.android.usbserial.driver.UsbSerialDriver;
import com.hoho.android.usbserial.driver.UsbSerialPort;
import com.hoho.android.usbserial.driver.UsbSerialProber;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.util.List;
import java.util.Locale;

/**
 * Scales on the Android terminal, two ways:
 *  - the built-in scale of a scale terminal (e.g. Wintec: /dev/ttySAC4): baud rate set with toybox "stty", read from the device file;
 *  - an external scale on a USB port (USB-serial adapters FTDI / CH340 / CP210x / PL2303 / CDC): USB host serial.
 * Both hand the raw bytes to the web app as "data" events (hex + text); the web app finds the weight in them.
 */
@CapacitorPlugin(name = "Scale")
public class ScalePlugin extends Plugin {
    private static final String ACTION_USB = "com.imenu25.pos.USB_PERMISSION";

    private interface Link { int read(byte[] b) throws Exception; void write(byte[] b) throws Exception; void close(); }

    private volatile boolean running = false;
    private Thread reader;
    private Link link;

    private static String run(String... cmd) {
        try {
            Process p = new ProcessBuilder(cmd).redirectErrorStream(true).start();
            StringBuilder sb = new StringBuilder();
            try (BufferedReader r = new BufferedReader(new InputStreamReader(p.getInputStream()))) {
                String l; while ((l = r.readLine()) != null) sb.append(l).append('\n');
            }
            p.waitFor();
            return sb.toString().trim();
        } catch (Throwable e) { return "ERR " + e.getMessage(); }
    }

    private static String hex4(int v) { return String.format(Locale.US, "%04x", v & 0xffff); }

    /** serial ports of the terminal (built-in), with their permissions */
    @PluginMethod
    public void list(PluginCall call) {
        JSArray ports = new JSArray();
        File[] devs = new File("/dev").listFiles();
        if (devs != null) for (File f : devs) {
            String n = f.getName();
            if (!(n.startsWith("ttyS") || n.startsWith("ttyUSB") || n.startsWith("ttyACM") || n.startsWith("ttyAMA") || n.startsWith("ttyHS") || n.startsWith("ttyXR"))) continue;
            JSObject o = new JSObject();
            o.put("path", f.getAbsolutePath()); o.put("read", f.canRead()); o.put("write", f.canWrite());
            ports.put(o);
        }
        JSObject r = new JSObject(); r.put("ports", ports); call.resolve(r);
    }

    /** USB devices that are plugged in (scales, adapters) */
    @PluginMethod
    public void listUsb(PluginCall call) {
        JSArray arr = new JSArray();
        try {
            UsbManager m = (UsbManager) getContext().getSystemService(Context.USB_SERVICE);
            for (UsbDevice d : m.getDeviceList().values()) {
                JSObject o = new JSObject();
                o.put("id", hex4(d.getVendorId()) + ":" + hex4(d.getProductId()));
                String name = null;
                try { if (Build.VERSION.SDK_INT >= 21) name = d.getProductName(); } catch (Throwable ignored) { }
                o.put("name", name == null ? d.getDeviceName() : name);
                o.put("serialDriver", UsbSerialProber.getDefaultProber().probeDevice(d) != null);
                arr.put(o);
            }
        } catch (Throwable ignored) { }
        JSObject r = new JSObject(); r.put("devices", arr); call.resolve(r);
    }

    @PluginMethod
    public synchronized void open(PluginCall call) {
        close0();
        String port = call.getString("port", "/dev/ttySAC4");
        int baud = call.getInt("baud", 9600);
        String parity = call.getString("parity", "none");           // none | even | odd
        int bits = call.getInt("bits", 8);
        int stop = call.getInt("stop", 1);
        File f = new File(port);
        if (!f.exists()) { call.reject("The port " + port + " does not exist on this device", "NO_PORT"); return; }
        if (!f.canRead()) { call.reject("The app is not allowed to read " + port + " (ls: " + run("ls", "-l", port) + ")", "NO_PERMISSION"); return; }
        // baud, data bits, parity, stop bits, raw: the settings stay on the port after stty exits
        String[] stty = { "stty", "-F", port, String.valueOf(baud), "raw", "-echo", "-echoe", "-echok", "-crtscts", "cs" + bits,
            "none".equals(parity) ? "-parenb" : "parenb", "odd".equals(parity) ? "parodd" : "-parodd", stop == 2 ? "cstopb" : "-cstopb" };
        String sttyOut = run(stty);
        try {
            final InputStream in = new FileInputStream(f);
            OutputStream o = null;
            try { o = f.canWrite() ? new FileOutputStream(f) : null; } catch (Throwable ignored) { }
            final OutputStream out = o;
            link = new Link() {
                public int read(byte[] b) throws Exception { return in.read(b); }
                public void write(byte[] b) throws Exception { if (out == null) throw new Exception("The port is not open for writing"); out.write(b); out.flush(); }
                public void close() { try { in.close(); } catch (Throwable ignored) { } try { if (out != null) out.close(); } catch (Throwable ignored) { } }
            };
        } catch (Throwable e) { call.reject(String.valueOf(e.getMessage()), "OPEN_FAILED"); return; }
        startReader();
        JSObject r = new JSObject(); r.put("stty", sttyOut); r.put("canWrite", true); call.resolve(r);
    }

    /** an external scale on USB: id "vvvv:pppp" (from listUsb), or empty = the first USB serial device */
    @PluginMethod
    public synchronized void openUsb(final PluginCall call) {
        close0();
        final UsbManager m = (UsbManager) getContext().getSystemService(Context.USB_SERVICE);
        String id = call.getString("usb", "");
        UsbDevice found = null; UsbSerialDriver driver = null;
        for (UsbDevice d : m.getDeviceList().values()) {
            UsbSerialDriver dr = UsbSerialProber.getDefaultProber().probeDevice(d);
            if (dr == null) continue;
            if (id == null || id.isEmpty() || id.equalsIgnoreCase(hex4(d.getVendorId()) + ":" + hex4(d.getProductId()))) { found = d; driver = dr; break; }
        }
        if (found == null) { call.reject("No USB serial device " + (id == null ? "" : id) + " is plugged in", "NO_USB_DEVICE"); return; }
        final UsbDevice dev = found; final UsbSerialDriver drv = driver;
        if (m.hasPermission(dev)) { finishUsb(call, m, dev, drv); return; }
        // Android asks the person once: "Allow iMenu to access the USB device?"
        BroadcastReceiver rcv = new BroadcastReceiver() {
            @Override public void onReceive(Context c, Intent i) {
                try { getContext().unregisterReceiver(this); } catch (Throwable ignored) { }
                if (m.hasPermission(dev)) finishUsb(call, m, dev, drv); else call.reject("USB permission was not given", "NO_PERMISSION");
            }
        };
        IntentFilter filter = new IntentFilter(ACTION_USB);
        if (Build.VERSION.SDK_INT >= 33) getContext().registerReceiver(rcv, filter, Context.RECEIVER_NOT_EXPORTED); else getContext().registerReceiver(rcv, filter);
        Intent it = new Intent(ACTION_USB); it.setPackage(getContext().getPackageName());
        PendingIntent pi = PendingIntent.getBroadcast(getContext(), 0, it, Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
        m.requestPermission(dev, pi);
    }

    private synchronized void finishUsb(PluginCall call, UsbManager m, UsbDevice dev, UsbSerialDriver drv) {
        try {
            UsbDeviceConnection conn = m.openDevice(dev);
            if (conn == null) { call.reject("Could not open the USB device", "OPEN_FAILED"); return; }
            final UsbSerialPort port = drv.getPorts().get(0);
            port.open(conn);
            String par = call.getString("parity", "none");
            int parity = "even".equals(par) ? UsbSerialPort.PARITY_EVEN : "odd".equals(par) ? UsbSerialPort.PARITY_ODD : UsbSerialPort.PARITY_NONE;
            port.setParameters(call.getInt("baud", 9600), call.getInt("bits", 8), call.getInt("stop", 1) == 2 ? UsbSerialPort.STOPBITS_2 : UsbSerialPort.STOPBITS_1, parity);
            try { port.setDTR(true); port.setRTS(true); } catch (Throwable ignored) { }
            link = new Link() {
                public int read(byte[] b) throws Exception { return port.read(b, 200); }
                public void write(byte[] b) throws Exception { port.write(b, 1000); }
                public void close() { try { port.close(); } catch (Throwable ignored) { } }
            };
            startReader();
            JSObject r = new JSObject(); r.put("stty", ""); r.put("canWrite", true); call.resolve(r);
        } catch (Throwable e) { call.reject(String.valueOf(e.getMessage()), "OPEN_FAILED"); }
    }

    private void startReader() {
        running = true;
        final Link l = link;
        reader = new Thread(() -> {
            byte[] buf = new byte[256];
            while (running) {
                try {
                    int n = l.read(buf);
                    if (n < 0) break;
                    if (n == 0) continue;
                    StringBuilder hex = new StringBuilder(), txt = new StringBuilder();
                    for (int i = 0; i < n; i++) {
                        int b = buf[i] & 0xff;
                        hex.append(String.format("%02x", b));
                        txt.append(b >= 32 && b < 127 ? (char) b : (b == 10 ? '\n' : (b == 13 ? '\r' : '.')));
                    }
                    JSObject d = new JSObject(); d.put("hex", hex.toString()); d.put("text", txt.toString());
                    notifyListeners("data", d);
                } catch (Throwable e) { if (running) { JSObject d = new JSObject(); d.put("message", String.valueOf(e.getMessage())); notifyListeners("error", d); } break; }
            }
        }, "scale-reader");
        reader.setDaemon(true);
        reader.start();
    }

    /** some scales only answer a request: send text or hex bytes */
    @PluginMethod
    public synchronized void write(PluginCall call) {
        if (link == null) { call.reject("The port is not open", "NOT_OPEN"); return; }
        try {
            String hex = call.getString("hex");
            byte[] b;
            if (hex != null) { String h = hex.replaceAll("[^0-9a-fA-F]", ""); b = new byte[h.length() / 2]; for (int i = 0; i < b.length; i++) b[i] = (byte) Integer.parseInt(h.substring(2 * i, 2 * i + 2), 16); }
            else b = call.getString("text", "").getBytes("ISO-8859-1");
            link.write(b); call.resolve();
        } catch (Throwable e) { call.reject(String.valueOf(e.getMessage()), "WRITE_FAILED"); }
    }

    @PluginMethod
    public synchronized void close(PluginCall call) { close0(); call.resolve(); }

    private void close0() {
        running = false;
        if (link != null) { link.close(); link = null; }
    }

    @Override
    protected void handleOnDestroy() { close0(); }
}
