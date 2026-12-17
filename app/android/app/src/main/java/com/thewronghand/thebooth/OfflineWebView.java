package com.thewronghand.thebooth;

import android.webkit.WebView;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import java.util.Set;

/** 인터넷 권한은 QR로 받을 때 네이티브에서만 쓴다. 화면(웹뷰)은 앱에 든 파일만 읽고 밖으로 나갈 수 없다. */
final class OfflineWebView {

    /** 웹뷰의 네트워크 차단과 CSP connect-src는 WebRTC의 STUN·TURN 연결을 막지 않는다(WebView 145에서 확인). 그래서 아예 없앤다. */
    private static final String REMOVE_WEBRTC =
        "for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection']) delete globalThis[name]";

    private OfflineWebView() {}

    /** 첫 문서가 열리기 전에 불러야 한다. */
    static void seal(WebView view) {
        view.getSettings().setBlockNetworkLoads(true);
        if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            WebViewCompat.addDocumentStartJavaScript(view, REMOVE_WEBRTC, Set.of("*"));
        }
    }
}
