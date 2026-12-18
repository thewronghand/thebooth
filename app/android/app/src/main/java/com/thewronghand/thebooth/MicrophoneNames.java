package com.thewronghand.thebooth;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;

/**
 * 마이크를 열지 않고 화면이 장치 이름을 볼 수 있게 한다.
 *
 * 웹뷰는 마이크를 한 번 허용받은 뒤에야 장치 이름을 알려 준다. 그런데 이름을 모른 채 기본 장치를 열면 블루투스
 * 이어폰이 통화 음질로 바뀐다. 그래서 보이지 않는 웹뷰에서 허용만 받고, 장치가 열리기 전에 그 웹뷰를 없앤다.
 * 허용은 앱이 떠 있는 동안 같은 주소의 화면에 남는다.
 */
final class MicrophoneNames {

    private static final String ASK = "<script>navigator.mediaDevices.getUserMedia({ audio: true }).catch(() => {})</script>";
    private static final long WAIT_MS = 5000;
    private static boolean shown = false;

    private final Handler main = new Handler(Looper.getMainLooper());
    private final Runnable ready;
    private WebView hidden;

    private MicrophoneNames(Runnable ready) {
        this.ready = ready;
    }

    /** 메인 스레드에서 부른다. */
    static void show(Context context, String origin, Runnable ready) {
        if (shown) ready.run();
        else new MicrophoneNames(ready).ask(context, origin);
    }

    private void ask(Context context, String origin) {
        hidden = new WebView(context);
        WebSettings settings = hidden.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setBlockNetworkLoads(true);
        hidden.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(PermissionRequest request) {
                request.grant(new String[] { PermissionRequest.RESOURCE_AUDIO_CAPTURE });
                shown = true;
                finish();
            }
        });
        hidden.loadDataWithBaseURL(origin, ASK, "text/html", "utf-8", null);
        main.postDelayed(this::finish, WAIT_MS);
    }

    private void finish() {
        if (hidden == null) return;
        hidden.destroy();
        hidden = null;
        main.removeCallbacksAndMessages(null);
        ready.run();
    }
}
