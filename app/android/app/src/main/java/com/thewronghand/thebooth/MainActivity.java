package com.thewronghand.thebooth;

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
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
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
