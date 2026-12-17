package com.thewronghand.thebooth;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ActivityInfo;
import android.media.AudioAttributes;
import android.media.AudioDeviceCallback;
import android.media.AudioDeviceInfo;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.view.WindowManager;
import androidx.activity.OnBackPressedCallback;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.List;

/** 부르는 화면에 필요한 폰 기능: 가로 고정, 화면 켜 두기, 소리 우선권, 이어폰 분리, 소리 나는 기기, 뒤로 가기. */
@CapacitorPlugin(name = "Stage")
public class StagePlugin extends Plugin {

    private static final AudioAttributes MUSIC = new AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_MEDIA)
        .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
        .build();
    private static final List<Integer> OUTPUT_ORDER = List.of(
        AudioDeviceInfo.TYPE_BLUETOOTH_A2DP,
        26, // TYPE_BLE_HEADSET (API 31)
        27, // TYPE_BLE_SPEAKER (API 31)
        AudioDeviceInfo.TYPE_USB_HEADSET,
        AudioDeviceInfo.TYPE_USB_DEVICE,
        AudioDeviceInfo.TYPE_WIRED_HEADPHONES,
        AudioDeviceInfo.TYPE_WIRED_HEADSET
    );

    private final Handler main = new Handler(Looper.getMainLooper());
    private AudioManager audio;
    private AudioFocusRequest focus;
    private boolean watchingNoise = false;

    private final BroadcastReceiver noisy = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            notifyListeners("interrupted", new JSObject());
        }
    };
    private final AudioDeviceCallback devices = new AudioDeviceCallback() {
        @Override
        public void onAudioDevicesAdded(AudioDeviceInfo[] added) {
            notifyListeners("output", currentOutput());
        }

        @Override
        public void onAudioDevicesRemoved(AudioDeviceInfo[] removed) {
            notifyListeners("output", currentOutput());
        }
    };

    @Override
    public void load() {
        audio = getContext().getSystemService(AudioManager.class);
        audio.registerAudioDeviceCallback(devices, main);
        focus = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
            .setAudioAttributes(MUSIC)
            .setOnAudioFocusChangeListener(this::focusChanged, main)
            .build();
        getActivity().getOnBackPressedDispatcher().addCallback(getActivity(), new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (hasListeners("back")) notifyListeners("back", new JSObject());
                else getActivity().moveTaskToBack(true);
            }
        });
    }

    @Override
    protected void handleOnDestroy() {
        audio.unregisterAudioDeviceCallback(devices);
        release();
    }

    @PluginMethod
    public void enter(PluginCall call) {
        getBridge().executeOnMainThread(() -> {
            getActivity().setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
            getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            call.resolve();
        });
    }

    @PluginMethod
    public void leave(PluginCall call) {
        getBridge().executeOnMainThread(() -> {
            release();
            getActivity().setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
            getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            call.resolve();
        });
    }

    @PluginMethod
    public void claimSound(PluginCall call) {
        getBridge().executeOnMainThread(() -> {
            if (!watchingNoise) {
                IntentFilter filter = new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY);
                ContextCompat.registerReceiver(getContext(), noisy, filter, ContextCompat.RECEIVER_NOT_EXPORTED);
                watchingNoise = true;
            }
            boolean granted = audio.requestAudioFocus(focus) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
            call.resolve(new JSObject().put("granted", granted));
        });
    }

    @PluginMethod
    public void getOutput(PluginCall call) {
        call.resolve(currentOutput());
    }

    @PluginMethod
    public void goHome(PluginCall call) {
        getBridge().executeOnMainThread(() -> {
            getActivity().moveTaskToBack(true);
            call.resolve();
        });
    }

    private void focusChanged(int change) {
        if (change == AudioManager.AUDIOFOCUS_LOSS || change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) {
            notifyListeners("interrupted", new JSObject());
        }
    }

    private void release() {
        audio.abandonAudioFocusRequest(focus);
        if (!watchingNoise) return;
        getContext().unregisterReceiver(noisy);
        watchingNoise = false;
    }

    private JSObject currentOutput() {
        AudioDeviceInfo device = routed();
        boolean external = device != null && OUTPUT_ORDER.contains(device.getType());
        return new JSObject().put("name", external ? device.getProductName().toString() : "");
    }

    private AudioDeviceInfo routed() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            List<AudioDeviceInfo> found = audio.getAudioDevicesForAttributes(MUSIC);
            if (!found.isEmpty()) return found.get(0);
        }
        AudioDeviceInfo best = null;
        for (AudioDeviceInfo device : audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) {
            int order = OUTPUT_ORDER.indexOf(device.getType());
            if (order >= 0 && (best == null || order < OUTPUT_ORDER.indexOf(best.getType()))) best = device;
        }
        return best;
    }
}
