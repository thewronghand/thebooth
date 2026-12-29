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

/** 부르는 화면에 필요한 폰 기능: 화면 방향, 화면 켜 두기, 소리 우선권, 이어폰 분리, 소리 나는 기기, 뒤로 가기. */
@CapacitorPlugin(name = "Stage")
public class StagePlugin extends Plugin {

    private static final AudioAttributes MUSIC = new AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_MEDIA)
        .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
        .build();
    private static final List<Integer> OUTPUT_ORDER = List.of(
        AudioDeviceInfo.TYPE_BLUETOOTH_A2DP,
        AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
        26, // TYPE_BLE_HEADSET (API 31)
        27, // TYPE_BLE_SPEAKER (API 31)
        AudioDeviceInfo.TYPE_USB_HEADSET,
        AudioDeviceInfo.TYPE_USB_DEVICE,
        AudioDeviceInfo.TYPE_WIRED_HEADPHONES,
        AudioDeviceInfo.TYPE_WIRED_HEADSET
    );

    // 통화 음질로 바뀌었다고 알린 뒤에도 음악이 나가는 길은 조금 늦게 따라온다.
    private static final long ROUTE_SETTLE_MS = 2000;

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

    private final Runnable tellOutput = () -> notifyListeners("output", currentOutput());
    private AudioManager.OnCommunicationDeviceChangedListener callRoute;
    private Thread measuring;
    private Thread measuringSpeaker;

    @Override
    public void load() {
        audio = getContext().getSystemService(AudioManager.class);
        audio.registerAudioDeviceCallback(devices, main);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            callRoute = (device) -> {
                tellOutput.run();
                main.postDelayed(tellOutput, ROUTE_SETTLE_MS);
            };
            audio.addOnCommunicationDeviceChangedListener(main::post, callRoute);
        }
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
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) audio.removeOnCommunicationDeviceChangedListener(callRoute);
        main.removeCallbacks(tellOutput);
        stopMeasuring();
        release();
    }

    @PluginMethod
    public void enter(PluginCall call) {
        int orientation = Boolean.TRUE.equals(call.getBoolean("upright"))
            ? ActivityInfo.SCREEN_ORIENTATION_SENSOR
            : ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE;
        getBridge().executeOnMainThread(() -> {
            getActivity().setRequestedOrientation(orientation);
            getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            call.resolve();
        });
    }

    @PluginMethod
    public void leave(PluginCall call) {
        stopMeasuring();
        getBridge().executeOnMainThread(() -> {
            release();
            getActivity().setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
            getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            call.resolve();
        });
    }

    /** 부르는 화면 밖에서 계산하거나 다시 듣는 동안만 화면을 켜 둔다. */
    @PluginMethod
    public void keepAwake(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on"));
        getBridge().executeOnMainThread(() -> {
            if (on) getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            else getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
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
    public void releaseSound(PluginCall call) {
        getBridge().executeOnMainThread(() -> {
            release();
            call.resolve();
        });
    }

    @PluginMethod
    public void getOutput(PluginCall call) {
        call.resolve(currentOutput());
    }

    /**
     * 지금 음악이 나가는 경로에 무음을 계속 틀면서 출력 지연(초)을 2초마다 outputDelay로 알린다.
     * 다시 부르면 앞의 것을 멈추고 새로 시작한다. 반주와 섞일 뿐이라 반주를 끊지 않는다.
     */
    @PluginMethod
    public void watchOutputDelay(PluginCall call) {
        Thread work = new Thread(() -> {
            Thread self = Thread.currentThread();
            boolean finished;
            try {
                finished = OutputDelay.watch(OutputDelay.audioTrack(MUSIC, null), OutputDelay.WARM_MS, OutputDelay.REPORT_MS, (seconds) -> {
                    if (!current(self)) return false;
                    AudioDeviceInfo device = routed();
                    boolean onSpeaker = device == null || device.getType() == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER;
                    notifyListeners("outputDelay", new JSObject().put("seconds", seconds).put("speaker", onSpeaker));
                    return true;
                }, OutputDelay.ENDLESS_MS);
            } catch (InterruptedException stopped) {
                return;
            } catch (RuntimeException failed) {
                finished = false;
            }
            if (!finished && current(self)) notifyListeners("outputDelayFailed", new JSObject());
        });
        synchronized (this) {
            if (measuring != null) measuring.interrupt();
            measuring = work;
        }
        work.start();
        call.resolve();
    }

    /** 폰 스피커의 출력 지연(초)을 한 번 잰다. 무음이라 들리지 않는다. */
    @PluginMethod
    public void speakerDelay(PluginCall call) {
        Thread work = new Thread(() -> {
            try {
                Double seconds = OutputDelay.measure(OutputDelay.audioTrack(MUSIC, OutputDelay.speaker(audio)));
                JSObject result = new JSObject();
                if (seconds != null) result.put("seconds", seconds.doubleValue());
                call.resolve(result);
            } catch (InterruptedException stopped) {
                call.reject("폰 스피커 지연을 재다가 멈췄습니다.");
            } catch (RuntimeException failed) {
                call.reject("폰 스피커 지연을 재지 못했습니다.");
            }
        });
        synchronized (this) {
            if (measuringSpeaker != null) measuringSpeaker.interrupt();
            measuringSpeaker = work;
        }
        work.start();
    }

    private synchronized boolean current(Thread watcher) {
        return measuring == watcher;
    }

    @PluginMethod
    public void stopOutputDelay(PluginCall call) {
        stopMeasuring();
        call.resolve();
    }

    private synchronized void stopMeasuring() {
        if (measuring != null) measuring.interrupt();
        if (measuringSpeaker != null) measuringSpeaker.interrupt();
        measuring = null;
        measuringSpeaker = null;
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
        String name = external ? device.getProductName().toString() : "";
        // 같은 이어폰이라도 통화 음질일 때는 소리가 늦는 정도가 달라 따로 기억한다.
        boolean call = external && device.getType() == AudioDeviceInfo.TYPE_BLUETOOTH_SCO;
        return new JSObject().put("name", call ? name + " (통화 음질)" : name);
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
