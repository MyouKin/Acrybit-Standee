package studio.acrybit.standee;

import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.hardware.usb.UsbDevice;
import android.hardware.usb.UsbDeviceConnection;
import android.hardware.usb.UsbManager;
import android.os.SystemClock;
import android.util.Base64;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.hoho.android.usbserial.driver.UsbSerialDriver;
import com.hoho.android.usbserial.driver.UsbSerialPort;
import com.hoho.android.usbserial.driver.UsbSerialProber;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.regex.Pattern;

/** USB host for the Waveshare UART. No automatic enumeration, flashing or arbitrary serial calls. */
@CapacitorPlugin(name = "P4Display")
public final class P4Display extends Plugin {
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private final AtomicBoolean sending = new AtomicBoolean();
    private final byte[] buffer = new byte[2048];
    private volatile int epoch;
    private boolean tiles;
    private UsbSerialPort port; // Used only on io.
    private BroadcastReceiver receiver;
    private PluginCall pending;

    private synchronized void resetReceiver() {
        if (receiver != null) getContext().unregisterReceiver(receiver);
        receiver = null;
        pending = null;
    }

    @PluginMethod
    public synchronized void connect(PluginCall call) {
        if (pending != null) {
            call.reject("请先处理 USB 授权");
            return;
        }
        UsbManager manager = (UsbManager) getContext().getSystemService(Context.USB_SERVICE);
        if (manager == null) {
            call.reject("手机不支持 USB 主机模式");
            return;
        }
        UsbDevice selected = null;
        for (UsbDevice device : manager.getDeviceList().values()) {
            if (device.getVendorId() != 0x1a86) continue;
            if (selected != null) {
                call.reject("请只连接一块微雪 P4 的 UART 口");
                return;
            }
            selected = device;
        }
        if (selected == null) {
            call.reject("未发现 WCH 串口，请检查 OTG 和微雪 P4 的 UART 数据线");
            return;
        }
        final UsbDevice device = selected;
        final int id = ++epoch;
        if (manager.hasPermission(device)) {
            open(call, manager, device, id);
            return;
        }
        String action = getContext().getPackageName() + ".USB_PERMISSION." + id;
        pending = call;
        receiver = new BroadcastReceiver() {
            @Override public void onReceive(Context context, Intent intent) {
                synchronized (P4Display.this) {
                    if (id != epoch || !action.equals(intent.getAction()) || pending != call) return;
                    resetReceiver();
                    // Check actual platform permission, never trust broadcast extras.
                    if (manager.hasPermission(device)) open(call, manager, device, id);
                    else call.reject("未授权 USB 连接");
                }
            }
        };
        try {
            ContextCompat.registerReceiver(getContext(), receiver, new IntentFilter(action), ContextCompat.RECEIVER_NOT_EXPORTED);
            Intent intent = new Intent(action).setPackage(getContext().getPackageName());
            PendingIntent grant = PendingIntent.getBroadcast(getContext(), id, intent,
                    PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_ONE_SHOT);
            manager.requestPermission(device, grant);
        } catch (RuntimeException e) {
            try { resetReceiver(); } catch (IllegalArgumentException ignored) { receiver = null; pending = null; }
            call.reject("无法申请 USB 权限");
        }
    }

    private void open(PluginCall call, UsbManager manager, UsbDevice device, int id) {
        io.execute(() -> {
            closePort();
            try {
                if (id != epoch) throw new IOException();
                UsbSerialDriver driver = UsbSerialProber.getDefaultProber().probeDevice(device);
                if (driver == null || driver.getPorts().size() != 1) {
                    call.reject("不支持此串口芯片，请通过电脑端送屏");
                    return;
                }
                port = driver.getPorts().get(0);
                UsbDeviceConnection connection = manager.openDevice(device);
                if (connection == null) throw new IOException();
                try { port.open(connection); }
                catch (Exception e) { connection.close(); throw e; }
                port.setParameters(6000000, UsbSerialPort.DATABITS_8, UsbSerialPort.STOPBITS_1, UsbSerialPort.PARITY_NONE);
                await(P4Frame.READY, id, 3600);
                port.write("ACRPCAP\n".getBytes(StandardCharsets.US_ASCII), 500);
                String reply = await(P4Frame.CAPABILITIES, id, 1800);
                tiles = !P4Frame.READY.matcher(reply).matches();
                JSObject result = new JSObject();
                result.put("tiles", tiles);
                call.resolve(result);
            } catch (Exception e) {
                closePort();
                call.reject("无法在 6 Mbaud 收到 Acrybit P4 就绪信息");
            }
        });
    }

    private String await(Pattern expected, int id, int timeout) throws IOException {
        long deadline = SystemClock.elapsedRealtime() + timeout;
        StringBuilder line = new StringBuilder();
        while (epoch == id && SystemClock.elapsedRealtime() < deadline) {
            int n = port.read(buffer, 150);
            for (int i = 0; i < n; i++) {
                int c = buffer[i] & 255;
                if (c == 10) {
                    if (expected.matcher(line).matches()) return line.toString();
                    if ("P4 ERR".contentEquals(line) || "P4 BOOT".contentEquals(line)) throw new IOException();
                    line.setLength(0);
                } else if (line.length() < 320) line.append((char)c);
            }
        }
        throw new IOException();
    }

    @PluginMethod
    public void present(PluginCall call) {
        String data = call.getString("data");
        if (data == null || data.length() > 4 * ((P4Frame.MAX_BYTES + 2) / 3) || !sending.compareAndSet(false, true)) {
            call.reject("P4 发送忙或数据过大");
            return;
        }
        int id = epoch;
        io.execute(() -> {
            boolean ok = false;
            try {
                if (id != epoch || port == null) throw new IOException();
                byte[] frame = Base64.decode(data, Base64.NO_WRAP);
                Pattern ack = P4Frame.expectedReply(frame, tiles);
                port.write(frame, 1200);
                await(ack, id, 1600);
                ok = true;
            } catch (Exception e) {
                closePort();
            } finally {
                sending.set(false);
            }
            if (ok) call.resolve();
            else call.reject("P4 未确认画面，请检查连接");
        });
    }

    private void closePort() {
        if (port == null) return;
        try { port.close(); } catch (IOException ignored) {}
        port = null;
    }

    private synchronized void release() {
        epoch++;
        if (pending != null) pending.reject("已取消 USB 连接");
        resetReceiver();
        if (!io.isShutdown()) io.execute(this::closePort);
    }

    @PluginMethod public void disconnect(PluginCall call) { release(); call.resolve(); }
    @Override protected void handleOnStop() { release(); }
    @Override protected void handleOnDestroy() { release(); io.shutdown(); }
}
