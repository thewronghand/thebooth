package com.thewronghand.thebooth;

import android.app.Activity;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Logger;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** 파일 고르기·파일 앱에서 열기와 곡 보관. 복사한 파일이 올바른지는 웹 쪽이 PC와 같은 코드로 검사한다. */
@CapacitorPlugin(name = "Songs")
public class SongsPlugin extends Plugin {

    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private SongStore store;

    private interface Work {
        JSObject run() throws Exception;
    }

    @Override
    public void load() {
        store = new SongStore(new File(getContext().getFilesDir(), "songs"), new File(getContext().getCacheDir(), "incoming"));
        worker.execute(store::clean);
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        Uri uri = intent.getData();
        boolean reopened = (intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0;
        if (!Intent.ACTION_VIEW.equals(intent.getAction()) || uri == null || reopened) return;
        notifyListeners("opening", new JSObject(), true);
        worker.execute(() -> notifyListeners("opened", receive(List.of(uri)), true));
    }

    @Override
    protected void handleOnDestroy() {
        worker.shutdown();
    }

    @PluginMethod
    public void pick(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType("*/*")
            .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        startActivityForResult(call, intent, "picked");
    }

    @ActivityCallback
    private void picked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        List<Uri> uris = new ArrayList<>();
        Intent data = result.getData();
        if (result.getResultCode() == Activity.RESULT_OK && data != null) {
            ClipData clip = data.getClipData();
            for (int index = 0; clip != null && index < clip.getItemCount(); index++) uris.add(clip.getItemAt(index).getUri());
            if (clip == null && data.getData() != null) uris.add(data.getData());
        }
        if (!uris.isEmpty()) notifyListeners("opening", new JSObject(), true);
        run(call, () -> receive(uris));
    }

    @PluginMethod
    public void list(PluginCall call) {
        run(call, () -> new JSObject().put("songs", JSArray.from(store.list().toArray())));
    }

    @PluginMethod
    public void save(PluginCall call) {
        run(call, () -> {
            store.save(call.getString("token"), call.getObject("song"));
            return new JSObject();
        });
    }

    @PluginMethod
    public void discard(PluginCall call) {
        run(call, () -> {
            store.discard(call.getString("token"));
            return new JSObject();
        });
    }

    @PluginMethod
    public void remove(PluginCall call) {
        run(call, () -> {
            store.remove(call.getString("id"));
            return new JSObject();
        });
    }

    private void run(PluginCall call, Work work) {
        worker.execute(() -> {
            try {
                call.resolve(work.run());
            } catch (Exception error) {
                call.reject("곡 파일을 처리하지 못했습니다.", error);
            }
        });
    }

    private JSObject receive(List<Uri> uris) {
        JSArray files = new JSArray();
        for (Uri uri : uris) {
            JSObject file = new JSObject().put("name", nameOf(uri));
            try {
                files.put(copy(uri, file));
            } catch (Exception error) {
                Logger.error("연습 파일 복사 실패", error);
                files.put(file);
            }
        }
        return new JSObject().put("files", files);
    }

    private JSObject copy(Uri uri, JSObject file) throws IOException {
        if (!ContentResolver.SCHEME_CONTENT.equals(uri.getScheme())) throw new FileNotFoundException("content 주소가 아닙니다.");
        try (InputStream source = getContext().getContentResolver().openInputStream(uri)) {
            if (source == null) throw new FileNotFoundException("파일을 열 수 없습니다.");
            File copied = store.receive(source);
            return file.put("token", copied.getName()).put("path", copied.getPath());
        }
    }

    private String nameOf(Uri uri) {
        String[] columns = { OpenableColumns.DISPLAY_NAME };
        try (Cursor cursor = getContext().getContentResolver().query(uri, columns, null, null, null)) {
            if (cursor != null && cursor.moveToFirst() && cursor.getString(0) != null) return cursor.getString(0);
        } catch (RuntimeException error) {
            Logger.error("파일 이름을 읽지 못함", error);
        }
        String last = uri.getLastPathSegment();
        return last == null ? "" : last;
    }
}
