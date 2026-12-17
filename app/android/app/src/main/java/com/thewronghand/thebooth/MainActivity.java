package com.thewronghand.thebooth;

import android.content.Intent;
import android.graphics.Bitmap;
import android.media.AudioManager;
import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(SongsPlugin.class);
        registerPlugin(StagePlugin.class);
        // 되살아난 화면은 처음 시작한 인텐트를 다시 받는다. 그때 연 파일을 또 등록하면 지운 곡이 돌아온다.
        if (savedInstanceState != null) setIntent(new Intent(this, MainActivity.class));
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        // 인터넷 권한은 QR로 받을 때 네이티브에서만 쓴다. 화면(웹뷰)은 앱에 든 파일만 읽는다.
        getBridge().getWebView().getSettings().setBlockNetworkLoads(true);
        // 영상 첫 화면이 나오기 전에 웹뷰가 기본으로 그리는 커다란 재생 그림을 없앤다.
        getBridge().getWebView().setWebChromeClient(new BridgeWebChromeClient(getBridge()) {
            @Override
            public Bitmap getDefaultVideoPoster() {
                return Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888);
            }
        });
        setVolumeControlStream(AudioManager.STREAM_MUSIC);
    }
}
