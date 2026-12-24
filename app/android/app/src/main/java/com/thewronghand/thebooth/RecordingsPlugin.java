package com.thewronghand.thebooth;

import android.Manifest;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.File;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.file.Files;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** 녹음을 앱 캐시에 쓰고, 내보낼 때만 폰의 음악 폴더에 넣는다. */
@CapacitorPlugin(name = "Recordings", permissions = @Permission(alias = RecordingsPlugin.MICROPHONE, strings = { Manifest.permission.RECORD_AUDIO }))
public class RecordingsPlugin extends Plugin {

    static final String MICROPHONE = "microphone";
    private static final String MP3 = "audio/mpeg";
    private static final String FOLDER = Environment.DIRECTORY_MUSIC + "/thebooth";
    // 화면이 다시 만들어지면 플러그인도 새로 생긴다. 앞 플러그인의 쓰기와 새 플러그인의 정리가 겹치지 않게 함께 쓴다.
    private static final ExecutorService worker = Executors.newSingleThreadExecutor();

    private RecordingStore store;

    private interface Work {
        JSObject run() throws Exception;
    }

    @Override
    public void load() {
        store = new RecordingStore(new File(getContext().getCacheDir(), "recordings"));
    }

    /** 화면이 새로 열리면 앞 화면의 녹음을 가리키는 것이 없다. 새로고침 때는 load가 다시 불리지 않아 화면이 부른다. */
    @PluginMethod
    public void clean(PluginCall call) {
        run(call, () -> {
            store.clean();
            return new JSObject();
        });
    }

    @PluginMethod
    public void askMicrophone(PluginCall call) {
        if (getPermissionState(MICROPHONE) == PermissionState.GRANTED) answerMicrophone(call);
        else requestPermissionForAlias(MICROPHONE, call, "answerMicrophone");
    }

    @PermissionCallback
    private void answerMicrophone(PluginCall call) {
        boolean granted = getPermissionState(MICROPHONE) == PermissionState.GRANTED;
        Runnable answer = () -> call.resolve(new JSObject().put("granted", granted));
        if (granted) getBridge().executeOnMainThread(() -> MicrophoneNames.show(getActivity(), getBridge().getLocalUrl(), answer));
        else answer.run();
    }

    @PluginMethod
    public void start(PluginCall call) {
        run(call, () -> new JSObject().put("id", store.start().getName()));
    }

    @PluginMethod
    public void append(PluginCall call) {
        run(call, () -> {
            byte[] part = Base64.decode(call.getString("data", ""), Base64.DEFAULT);
            return new JSObject().put("path", store.append(call.getString("id"), call.getString("name"), part).getPath());
        });
    }

    @PluginMethod
    public void discard(PluginCall call) {
        run(call, () -> {
            store.discard(call.getString("id"));
            return new JSObject();
        });
    }

    @PluginMethod
    public void remove(PluginCall call) {
        run(call, () -> {
            store.remove(call.getString("id"), call.getString("name"));
            return new JSObject();
        });
    }

    /** 안드로이드 9 이하는 저장소 권한 없이 음악 폴더에 쓸 수 없다. */
    @PluginMethod
    public void canPublish(PluginCall call) {
        call.resolve(new JSObject().put("allowed", Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q));
    }

    /** 같은 이름이 있으면 안드로이드가 번호를 붙인다. */
    @PluginMethod
    public void publish(PluginCall call) {
        run(call, () -> {
            File file = store.file(call.getString("id"), call.getString("name"));
            Uri saved = save(file, call.getString("title"));
            file.delete();
            return new JSObject().put("uri", saved.toString()).put("saved", nameOf(saved));
        });
    }

    @PluginMethod
    public void share(PluginCall call) {
        Uri saved = Uri.parse(call.getString("uri"));
        String name = call.getString("name");
        Intent send = new Intent(Intent.ACTION_SEND)
            .setType(MP3)
            .putExtra(Intent.EXTRA_STREAM, saved)
            .putExtra(Intent.EXTRA_TITLE, name)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        // 공유 창이 파일 이름과 내용을 미리 볼 수 있게 읽기 허용을 함께 넘긴다.
        send.setClipData(ClipData.newRawUri(name, saved));
        getActivity().startActivity(Intent.createChooser(send, null));
        call.resolve();
    }

    private Uri save(File file, String title) throws IOException {
        ContentResolver files = getContext().getContentResolver();
        ContentValues entry = new ContentValues();
        entry.put(MediaStore.MediaColumns.DISPLAY_NAME, title + ".mp3");
        entry.put(MediaStore.MediaColumns.MIME_TYPE, MP3);
        entry.put(MediaStore.MediaColumns.RELATIVE_PATH, FOLDER);
        entry.put(MediaStore.MediaColumns.IS_PENDING, 1);
        Uri target = files.insert(MediaStore.Audio.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY), entry);
        if (target == null) throw new IOException("음악 폴더에 파일을 만들지 못했습니다.");
        try {
            try (OutputStream output = files.openOutputStream(target)) {
                if (output == null) throw new IOException("음악 폴더에 쓰지 못했습니다.");
                Files.copy(file.toPath(), output);
            }
            ContentValues done = new ContentValues();
            done.put(MediaStore.MediaColumns.IS_PENDING, 0);
            files.update(target, done, null, null);
            return target;
        } catch (IOException | RuntimeException error) {
            files.delete(target, null, null);
            throw error;
        }
    }

    private String nameOf(Uri saved) throws IOException {
        try (Cursor found = getContext().getContentResolver().query(saved, new String[] { MediaStore.MediaColumns.DISPLAY_NAME }, null, null, null)) {
            if (found == null || !found.moveToFirst()) throw new IOException("저장한 파일을 찾지 못했습니다.");
            return found.getString(0);
        }
    }

    private void run(PluginCall call, Work work) {
        worker.execute(() -> {
            try {
                call.resolve(work.run());
            } catch (Exception error) {
                call.reject("녹음 파일을 처리하지 못했습니다.", error);
            }
        });
    }
}
