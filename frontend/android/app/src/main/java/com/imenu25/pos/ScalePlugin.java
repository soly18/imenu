package com.imenu25.pos;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;

/**
 * The built-in scale of a scale terminal (e.g. Wintec: /dev/ttySAC4). The scale module talks over a serial port;
 * this plugin sets the baud rate (toybox "stty"), reads the bytes and hands them to the web app as "data" events
 * (raw bytes as hex + as text). The web app finds the weight in them, so a different scale protocol only changes the web code.
 */
@CapacitorPlugin(name = "Scale")
public class ScalePlugin extends Plugin {
    private volatile boolean running = false;
    private Thread reader;
    private InputStream in;
    private OutputStream out;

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

    /** serial ports present on the terminal, with their permissions (to see whether the app may open them) */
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

    @PluginMethod
    public synchronized void open(PluginCall call) {
        close0();
        String port = call.getString("port", "/dev/ttySAC4");
        int baud = call.getInt("baud", 9600);
        String parity = call.getString("parity", "none");           // none | even | odd
        int bits = call.getInt("bits", 8);
        File f = new File(port);
        if (!f.exists()) { call.reject("NO_PORT", "The port " + port + " does not exist on this device"); return; }
        if (!f.canRead()) { call.reject("NO_PERMISSION", "The app is not allowed to read " + port + " (ls: " + run("ls", "-l", port) + ")"); return; }
        // baud, 8N1, raw: the settings stay on the port after stty exits
        String[] stty = { "stty", "-F", port, String.valueOf(baud), "raw", "-echo", "-echoe", "-echok", "-crtscts", "cs" + bits,
            "even".equals(parity) ? "parenb" : "odd".equals(parity) ? "parenb" : "-parenb", "odd".equals(parity) ? "parodd" : "-parodd", "-cstopb" };
        String sttyOut = run(stty);
        try {
            in = new FileInputStream(f);
            try { out = f.canWrite() ? new FileOutputStream(f) : null; } catch (Throwable ignored) { out = null; }
        } catch (Throwable e) { call.reject("OPEN_FAILED", String.valueOf(e.getMessage())); return; }
        running = true;
        reader = new Thread(() -> {
            byte[] buf = new byte[256];
            while (running) {
                try {
                    int n = in.read(buf);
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
        JSObject r = new JSObject(); r.put("stty", sttyOut); r.put("canWrite", out != null); call.resolve(r);
    }

    /** some scales only answer a request: send text (with \r \n escapes) or hex bytes */
    @PluginMethod
    public synchronized void write(PluginCall call) {
        if (out == null) { call.reject("NOT_OPEN", "The port is not open for writing"); return; }
        try {
            String hex = call.getString("hex");
            byte[] b;
            if (hex != null) { String h = hex.replaceAll("[^0-9a-fA-F]", ""); b = new byte[h.length() / 2]; for (int i = 0; i < b.length; i++) b[i] = (byte) Integer.parseInt(h.substring(2 * i, 2 * i + 2), 16); }
            else b = call.getString("text", "").getBytes("ISO-8859-1");
            out.write(b); out.flush(); call.resolve();
        } catch (Throwable e) { call.reject("WRITE_FAILED", String.valueOf(e.getMessage())); }
    }

    @PluginMethod
    public synchronized void close(PluginCall call) { close0(); call.resolve(); }

    private void close0() {
        running = false;
        try { if (in != null) in.close(); } catch (Throwable ignored) { }
        try { if (out != null) out.close(); } catch (Throwable ignored) { }
        in = null; out = null;
    }

    @Override
    protected void handleOnDestroy() { close0(); }
}
