package studio.acrybit.standee;

import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.BufferedOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;

/** Chunked, user-initiated exports. No filesystem paths come from the WebView. */
@CapacitorPlugin(name = "PerformanceFiles")
public final class PerformanceFiles extends Plugin {
    private OutputStream output;
    private File shared;
    private boolean picking;
    private int written;
    private static final int MAX_BYTES = 24 * 1024 * 1024;

    private void reset() {
        if (output != null) {
            try { output.close(); } catch (IOException ignored) {}
        }
        output = null;
        written = 0;
        picking = false;
        shared = null;
    }

    @PluginMethod
    public synchronized void begin(PluginCall call) {
        String name = call.getString("name", "");
        if (output != null || picking) {
            call.reject("另一个文件正在保存");
            return;
        }
        if (!name.matches("[^/\\\\\\p{Cntrl}]{1,130}\\.(png|acrymotion|vrma)")) {
            call.reject("无效的文件名");
            return;
        }
        if (call.getBoolean("share", false)) {
            try {
                File dir = new File(getContext().getCacheDir(), "exports");
                if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException();
                File[] files = dir.listFiles();
                if (files != null) {
                    long cutoff = System.currentTimeMillis() - 86400000L;
                    for (File file : files) if (file.lastModified() < cutoff) file.delete();
                }
                shared = File.createTempFile("Acrybit-", name.substring(name.lastIndexOf('.')), dir);
                output = new BufferedOutputStream(new FileOutputStream(shared));
                call.resolve();
            } catch (IOException ex) {
                reset();
                call.reject("无法准备分享");
            }
            return;
        }
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
            .setType(name.endsWith(".png") ? "image/png" : "application/octet-stream")
            .putExtra(Intent.EXTRA_TITLE, name);
        picking = true;
        try {
            startActivityForResult(call, intent, "picked");
        } catch (RuntimeException ex) {
            reset();
            call.reject("无法打开系统文件选择器");
        }
    }

    @ActivityCallback
    private synchronized void picked(PluginCall call, ActivityResult result) {
        picking = false;
        if (call == null) return;
        Uri uri = result.getData() == null ? null : result.getData().getData();
        if (result.getResultCode() != Activity.RESULT_OK || uri == null || !"content".equals(uri.getScheme())) {
            call.reject("未保存文件");
            return;
        }
        try {
            OutputStream stream = getContext().getContentResolver().openOutputStream(uri, "wt");
            if (stream == null) throw new IOException();
            output = new BufferedOutputStream(stream);
            call.resolve();
        } catch (IOException | RuntimeException ex) {
            reset();
            call.reject("无法写入所选位置");
        }
    }

    @PluginMethod
    public synchronized void append(PluginCall call) {
        try {
            String chunk = call.getString("data", "");
            if (output == null || chunk.isEmpty() || chunk.length() > 384 * 1024) throw new IOException();
            byte[] data = Base64.decode(chunk, Base64.NO_WRAP);
            if ((written += data.length) > MAX_BYTES) throw new IOException();
            output.write(data);
            call.resolve();
        } catch (IOException | IllegalArgumentException ex) {
            reset();
            call.reject("写入失败，请检查剩余空间");
        }
    }

    @PluginMethod
    public synchronized void finish(PluginCall call) {
        try {
            if (output == null || written == 0) throw new IOException();
            output.close();
            if (shared != null) {
                Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", shared);
                Intent intent = new Intent(Intent.ACTION_SEND)
                    .setType(shared.getName().endsWith(".png") ? "image/png" : "application/octet-stream")
                    .putExtra(Intent.EXTRA_STREAM, uri)
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                intent.setClipData(ClipData.newRawUri("Acrybit", uri));
                getActivity().startActivity(Intent.createChooser(intent, "分享动作"));
            }
            call.resolve();
        } catch (IOException | RuntimeException ex) {
            call.reject("导出未完成");
        } finally {
            reset();
        }
    }

    @PluginMethod
    public synchronized void cancel(PluginCall call) {
        reset();
        call.resolve();
    }

    @Override
    protected synchronized void handleOnDestroy() {
        reset();
    }
}
