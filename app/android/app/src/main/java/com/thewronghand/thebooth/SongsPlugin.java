package com.thewronghand.thebooth;

import android.app.Activity;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.os.SystemClock;
import android.provider.OpenableColumns;
import android.view.WindowManager;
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
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** 파일 고르기·파일 앱에서 열기·PC에서 바로 받기와 곡 보관. 복사한 파일이 올바른지는 웹 쪽이 PC와 같은 코드로 검사한다. */
@CapacitorPlugin(name = "Songs")
public class SongsPlugin extends Plugin {

    // 소리 192kbps 두 개는 10분에 29MB이고, 나머지 995MB면 배경 영상(720p)이 평균 13Mbps여도 10분이 들어간다.
    private static final long MAX_FILE_BYTES = 1024L * 1024 * 1024;
    // 화면이 다시 만들어지면 플러그인도 새로 생긴다. 앞 플러그인의 저장과 새 플러그인의 정리가 겹치지 않게 함께 쓴다.
    private static final ExecutorService worker = Executors.newSingleThreadExecutor();
    private static final ExecutorService downloads = Executors.newSingleThreadExecutor();
    private static final long PROGRESS_INTERVAL_MS = 100;

    private SongStore store;
    private TicketDownload download;
    private long reportedAt = 0;

    private interface Work {
        JSObject run() throws Exception;
    }

    @Override
    public void load() {
        // 플러그인은 첫 문서가 열리기 전에 준비된다.
        OfflineWebView.seal(getBridge().getWebView());
        store = new SongStore(new File(getContext().getFilesDir(), "songs"), new File(getContext().getCacheDir(), "incoming"), MAX_FILE_BYTES);
        worker.execute(this::clean);
    }

    @Override
    protected void handleOnDestroy() {
        stopDownload(null);
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        Uri uri = intent.getData();
        boolean reopened = (intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0;
        if (!Intent.ACTION_VIEW.equals(intent.getAction()) || uri == null || reopened) return;
        if (PhoneTicket.SCHEME.equals(uri.getScheme())) {
            notifyListeners("linked", linked(uri.toString()), true);
            return;
        }
        notifyListeners("opening", new JSObject(), true);
        worker.execute(() -> notifyListeners("opened", receive(List.of(uri)), true));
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
    public void download(PluginCall call) {
        TicketDownload next;
        try {
            PhoneTicket ticket = PhoneTicket.parse(call.getString("ticket"), MAX_FILE_BYTES);
            next = new TicketDownload(ticket, this::socketTo, (received) -> reportProgress(received, ticket.size));
        } catch (IOException error) {
            call.resolve(problem(error));
            return;
        }
        stopDownload(next);
        // 앱이 켜질 때의 정리가 끝난 뒤에 받아야 받던 파일이 지워지지 않는다. 받는 동안 곡 목록은 막지 않는다.
        worker.execute(() -> downloads.execute(() -> {
            JSObject result = run(next);
            call.resolve(result);
            // 등록이 PC의 답을 기다리지 않게 결과를 먼저 돌려준다.
            if (result.has("token")) next.confirm();
        }));
    }

    /** 웹페이지나 다른 앱도 이 링크를 열 수 있다. 여기서는 받지 않고 화면에 넘겨 사용자에게 묻는다. */
    private static JSObject linked(String link) {
        try {
            PhoneTicket ticket = PhoneTicket.parse(link, MAX_FILE_BYTES);
            JSArray hosts = new JSArray();
            for (InetSocketAddress host : ticket.hosts) hosts.put(host.getAddress().getHostAddress());
            return new JSObject().put("ticket", link).put("size", ticket.size).put("hosts", hosts);
        } catch (IOException error) {
            return problem(error);
        }
    }

    @PluginMethod
    public void cancelDownload(PluginCall call) {
        stopDownload(null);
        call.resolve();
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

    private synchronized void stopDownload(TicketDownload next) {
        if (download != null) download.cancel();
        download = next;
    }

    private JSObject run(TicketDownload next) {
        keepScreenOn(true);
        try {
            return describe(new JSObject(), next.run(store));
        } catch (IOException | RuntimeException error) {
            return problem(error);
        } finally {
            keepScreenOn(false);
        }
    }

    private static JSObject describe(JSObject file, File received) {
        return file.put("token", received.getName()).put("path", received.getPath());
    }

    private static JSObject problem(Exception error) {
        if (error instanceof SongStore.Rejected rejected) return new JSObject().put("problem", rejected.problem);
        Logger.error("연습 파일 받기 실패", error);
        return new JSObject();
    }

    private void reportProgress(long received, long total) {
        long now = SystemClock.elapsedRealtime();
        if (received < total && now - reportedAt < PROGRESS_INTERVAL_MS) return;
        reportedAt = now;
        notifyListeners("downloading", new JSObject().put("received", received).put("total", total));
    }

    private void keepScreenOn(boolean on) {
        getActivity().runOnUiThread(() -> {
            if (on) getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            else getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        });
    }

    /**
     * 인터넷이 없는 Wi-Fi면 안드로이드가 모바일 데이터를 기본으로 쓴다. 그 주소와 같은 망이 있으면 그쪽으로 내보낸다.
     * 모바일망은 주소가 겹쳐도 PC가 있을 수 없고, VPN이 켜져 있으면 망을 고르는 것이 거부될 수 있어 그때는 기본 경로로 간다.
     */
    private Socket socketTo(InetAddress address) {
        ConnectivityManager networks = getContext().getSystemService(ConnectivityManager.class);
        for (Network network : networks.getAllNetworks()) {
            NetworkCapabilities kind = networks.getNetworkCapabilities(network);
            if (kind == null || kind.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)) continue;
            if (!reaches(networks.getLinkProperties(network), address)) continue;
            Socket socket = new Socket();
            try {
                network.bindSocket(socket);
                return socket;
            } catch (IOException error) {
                Logger.warn("망을 고르지 못해 기본 경로로 연결합니다: " + error.getMessage());
            }
        }
        return new Socket();
    }

    private static boolean reaches(LinkProperties link, InetAddress address) {
        if (link == null) return false;
        for (LinkAddress own : link.getLinkAddresses()) {
            if (PhoneTicket.sameSubnet(own.getAddress(), own.getPrefixLength(), address)) return true;
        }
        return false;
    }

    private void clean() {
        try {
            store.clean();
        } catch (IOException error) {
            Logger.error("곡 폴더를 정리하지 못함", error);
        }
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
            } catch (SongStore.Rejected error) {
                files.put(file.put("problem", error.problem));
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
            return describe(file, store.receive(source, sizeOf(uri)));
        }
    }

    private String nameOf(Uri uri) {
        String name = describe(uri, OpenableColumns.DISPLAY_NAME);
        String last = uri.getLastPathSegment();
        return name != null ? name : last == null ? "" : last;
    }

    private long sizeOf(Uri uri) {
        String size = describe(uri, OpenableColumns.SIZE);
        try {
            return size == null ? 0 : Long.parseLong(size);
        } catch (NumberFormatException error) {
            return 0;
        }
    }

    private String describe(Uri uri, String column) {
        try (Cursor cursor = getContext().getContentResolver().query(uri, new String[] { column }, null, null, null)) {
            return cursor != null && cursor.moveToFirst() ? cursor.getString(0) : null;
        } catch (RuntimeException error) {
            Logger.error("파일 정보를 읽지 못함", error);
            return null;
        }
    }
}
