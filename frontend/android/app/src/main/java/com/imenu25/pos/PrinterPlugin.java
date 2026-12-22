package com.imenu25.pos;

import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.hardware.usb.UsbConstants;
import android.hardware.usb.UsbDevice;
import android.hardware.usb.UsbDeviceConnection;
import android.hardware.usb.UsbEndpoint;
import android.hardware.usb.UsbInterface;
import android.hardware.usb.UsbManager;
import android.os.Build;
import android.util.Base64;
import android.view.WindowManager;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.util.List;
import java.util.Locale;

/**
 * The printer built into a terminal (e.g. the Wintec scale terminal). Two ways to reach it, whichever the terminal has:
 *  - a serial device file (/dev/ttySAC3, /dev/ttyS1, /dev/usb/lp0 …): baud rate set with toybox "stty", bytes written to the file;
 *  - a USB printer (class 7 or any bulk-out endpoint): USB host, raw bulk transfers.
 * The web app sends ready ESC/POS bytes (base64). diagnose() tells what the terminal has, so the right way can be chosen.
 */
@CapacitorPlugin(name = "Printer")
public class PrinterPlugin extends Plugin {
    private static final String ACTION_USB = "com.imenu25.pos.PRINTER_USB_PERMISSION";
    private OutputStream out;                       // serial / lp device
    private UsbDeviceConnection usbConn; private UsbInterface usbIf; private UsbEndpoint usbOut;
    private String openedAs = "";

    private static String run(String... cmd) {
        try {
            Process p = new ProcessBuilder(cmd).redirectErrorStream(true).start();
            StringBuilder sb = new StringBuilder();
            try (BufferedReader r = new BufferedReader(new InputStreamReader(p.getInputStream()))) { String l; while ((l = r.readLine()) != null) sb.append(l).append('\n'); }
            p.waitFor();
            return sb.toString().trim();
        } catch (Throwable e) { return "ERR " + e.getMessage(); }
    }
    private static String hex4(int v) { return String.format(Locale.US, "%04x", v & 0xffff); }

    /** everything that tells how the terminal's printer is connected */
    @PluginMethod
    public void diagnose(PluginCall call) {
        StringBuilder t = new StringBuilder();
        t.append("model: ").append(Build.MANUFACTURER).append(' ').append(Build.MODEL).append(" / ").append(Build.DEVICE).append(" / android ").append(Build.VERSION.RELEASE).append('\n');
        t.append("build: ").append(Build.DISPLAY).append('\n');
        JSArray ports = new JSArray();
        File[] devs = new File("/dev").listFiles();
        if (devs != null) for (File f : devs) {
            String n = f.getName();
            if (!(n.startsWith("tty") && !n.equals("tty") && !n.matches("tty\\d+")) && !n.startsWith("lp") && !n.contains("print")) continue;
            JSObject o = new JSObject();
            o.put("path", f.getAbsolutePath()); o.put("read", f.canRead()); o.put("write", f.canWrite());
            ports.put(o);
        }
        t.append("\n/dev serial / printer files:\n").append(run("sh", "-c", "ls -l /dev | grep -i 'tty\\|lp\\|print' | head -60")).append('\n');
        File usbDir = new File("/dev/usb");
        if (usbDir.exists()) t.append("\n/dev/usb:\n").append(run("ls", "-l", "/dev/usb")).append('\n');
        JSArray usb = new JSArray();
        try {
            UsbManager m = (UsbManager) getContext().getSystemService(Context.USB_SERVICE);
            t.append("\nUSB devices: ").append(m.getDeviceList().size()).append('\n');
            for (UsbDevice d : m.getDeviceList().values()) {
                JSObject o = new JSObject();
                String id = hex4(d.getVendorId()) + ":" + hex4(d.getProductId());
                String name = null; try { if (Build.VERSION.SDK_INT >= 21) name = d.getProductName(); } catch (Throwable ignored) { }
                boolean printer = false;
                StringBuilder ifs = new StringBuilder();
                for (int i = 0; i < d.getInterfaceCount(); i++) { UsbInterface u = d.getInterface(i); ifs.append(" if").append(i).append("=class").append(u.getInterfaceClass()); if (u.getInterfaceClass() == UsbConstants.USB_CLASS_PRINTER) printer = true; }
                o.put("id", id); o.put("name", name == null ? d.getDeviceName() : name); o.put("printerClass", printer); o.put("permission", m.hasPermission(d));
                usb.put(o);
                t.append("  ").append(id).append(' ').append(name == null ? "" : name).append(ifs).append(printer ? "  <- printer class" : "").append('\n');
            }
        } catch (Throwable e) { t.append("USB: ").append(e.getMessage()).append('\n'); }
        t.append("\napps that look like printer drivers:\n");
        try {
            PackageManager pm = getContext().getPackageManager();
            List<ApplicationInfo> apps = pm.getInstalledApplications(0);
            for (ApplicationInfo a : apps) {
                String n = a.packageName.toLowerCase(Locale.US), l = String.valueOf(pm.getApplicationLabel(a)).toLowerCase(Locale.US);
                if (n.contains("print") || l.contains("print") || n.contains("wintec") || n.contains("sunmi") || n.contains("posdriver") || n.contains("thermal"))
                    t.append("  ").append(a.packageName).append("  (").append(pm.getApplicationLabel(a)).append(")\n");
            }
        } catch (Throwable e) { t.append("  (cannot list apps: ").append(e.getMessage()).append(")\n"); }
        JSObject r = new JSObject(); r.put("text", t.toString()); r.put("ports", ports); r.put("usb", usb); call.resolve(r);
    }

    @PluginMethod
    public synchronized void open(final PluginCall call) {
        close0();
        String kind = call.getString("kind", "serial");
        if ("usb".equals(kind)) { openUsb(call); return; }
        String path = call.getString("path", "");
        int baud = call.getInt("baud", 115200);
        File f = new File(path);
        if (path.isEmpty() || !f.exists()) { call.reject("The port " + path + " does not exist on this device", "NO_PORT"); return; }
        if (!f.canWrite()) { call.reject("The app is not allowed to write to " + path + " (ls: " + run("ls", "-l", path) + ")", "NO_PERMISSION"); return; }
        String sttyOut = "";
        if (path.contains("tty") && baud > 0) sttyOut = run("stty", "-F", path, String.valueOf(baud), "raw", "-echo", "-echoe", "-echok", "-crtscts", "cs8", "-parenb", "-cstopb", "-ixon", "-ixoff", "-opost");
        try { out = new FileOutputStream(f); } catch (Throwable e) { call.reject(String.valueOf(e.getMessage()), "OPEN_FAILED"); return; }
        openedAs = path;
        JSObject r = new JSObject(); r.put("stty", sttyOut); call.resolve(r);
    }

    private void openUsb(final PluginCall call) {
        final UsbManager m = (UsbManager) getContext().getSystemService(Context.USB_SERVICE);
        String id = call.getString("usb", "");
        UsbDevice found = null;
        for (UsbDevice d : m.getDeviceList().values()) {
            if (id.isEmpty() ? hasBulkOut(d) != null : id.equalsIgnoreCase(hex4(d.getVendorId()) + ":" + hex4(d.getProductId()))) { found = d; break; }
        }
        if (found == null) { call.reject("No USB printer " + id + " is plugged in", "NO_USB_DEVICE"); return; }
        final UsbDevice dev = found;
        if (m.hasPermission(dev)) { finishUsb(m, dev, call); return; }
        Context ctx = getContext();
        PendingIntent pi = PendingIntent.getBroadcast(ctx, 0, new Intent(ACTION_USB).setPackage(ctx.getPackageName()), Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
        BroadcastReceiver rc = new BroadcastReceiver() {
            @Override public void onReceive(Context c, Intent i) {
                try { c.unregisterReceiver(this); } catch (Throwable ignored) { }
                if (m.hasPermission(dev)) finishUsb(m, dev, call); else call.reject("USB permission was not given", "NO_PERMISSION");
            }
        };
        IntentFilter fl = new IntentFilter(ACTION_USB);
        if (Build.VERSION.SDK_INT >= 33) ctx.registerReceiver(rc, fl, Context.RECEIVER_NOT_EXPORTED); else ctx.registerReceiver(rc, fl);
        m.requestPermission(dev, pi);
    }

    private static UsbInterface hasBulkOut(UsbDevice d) {
        for (int i = 0; i < d.getInterfaceCount(); i++) {
            UsbInterface u = d.getInterface(i);
            for (int e = 0; e < u.getEndpointCount(); e++) { UsbEndpoint ep = u.getEndpoint(e); if (ep.getType() == UsbConstants.USB_ENDPOINT_XFER_BULK && ep.getDirection() == UsbConstants.USB_DIR_OUT && u.getInterfaceClass() == UsbConstants.USB_CLASS_PRINTER) return u; }
        }
        for (int i = 0; i < d.getInterfaceCount(); i++) {
            UsbInterface u = d.getInterface(i);
            for (int e = 0; e < u.getEndpointCount(); e++) { UsbEndpoint ep = u.getEndpoint(e); if (ep.getType() == UsbConstants.USB_ENDPOINT_XFER_BULK && ep.getDirection() == UsbConstants.USB_DIR_OUT) return u; }
        }
        return null;
    }

    private synchronized void finishUsb(UsbManager m, UsbDevice dev, PluginCall call) {
        UsbInterface u = hasBulkOut(dev);
        if (u == null) { call.reject("This USB device has no bulk-out endpoint", "NO_ENDPOINT"); return; }
        UsbEndpoint ep = null;
        for (int e = 0; e < u.getEndpointCount(); e++) { UsbEndpoint x = u.getEndpoint(e); if (x.getType() == UsbConstants.USB_ENDPOINT_XFER_BULK && x.getDirection() == UsbConstants.USB_DIR_OUT) ep = x; }
        UsbDeviceConnection c = m.openDevice(dev);
        if (c == null || ep == null || !c.claimInterface(u, true)) { call.reject("Could not open the USB printer", "OPEN_FAILED"); return; }
        usbConn = c; usbIf = u; usbOut = ep; openedAs = "usb " + hex4(dev.getVendorId()) + ":" + hex4(dev.getProductId());
        call.resolve(new JSObject());
    }

    @PluginMethod
    public synchronized void write(PluginCall call) {
        String b64 = call.getString("data", "");
        byte[] data;
        try { data = Base64.decode(b64, Base64.DEFAULT); } catch (Throwable e) { call.reject("Bad data", "BAD_DATA"); return; }
        try {
            if (out != null) {
                int chunk = call.getInt("chunk", 1024);
                for (int i = 0; i < data.length; i += chunk) { out.write(data, i, Math.min(chunk, data.length - i)); out.flush(); }
            } else if (usbConn != null && usbOut != null) {
                for (int i = 0; i < data.length; i += 4096) {
                    int n = Math.min(4096, data.length - i);
                    byte[] part = new byte[n]; System.arraycopy(data, i, part, 0, n);
                    int w = usbConn.bulkTransfer(usbOut, part, n, 8000);
                    if (w < 0) { call.reject("USB write failed", "WRITE_FAILED"); return; }
                }
            } else { call.reject("The printer is not open", "NOT_OPEN"); return; }
        } catch (Throwable e) { call.reject(String.valueOf(e.getMessage()), "WRITE_FAILED"); return; }
        JSObject r = new JSObject(); r.put("bytes", data.length); call.resolve(r);
    }

    /** Keeps the screen on while this terminal has to print (a sleeping tablet stops the print agent). */
    @PluginMethod
    public void keepAwake(final PluginCall call) {
        final boolean on = Boolean.TRUE.equals(call.getBoolean("on", true));
        getActivity().runOnUiThread(new Runnable() {
            @Override public void run() {
                if (on) getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                else getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                call.resolve();
            }
        });
    }

    @PluginMethod
    public synchronized void close(PluginCall call) { close0(); call.resolve(); }

    private void close0() {
        try { if (out != null) out.close(); } catch (Throwable ignored) { }
        out = null;
        try { if (usbConn != null) { if (usbIf != null) usbConn.releaseInterface(usbIf); usbConn.close(); } } catch (Throwable ignored) { }
        usbConn = null; usbIf = null; usbOut = null; openedAs = "";
    }
}
