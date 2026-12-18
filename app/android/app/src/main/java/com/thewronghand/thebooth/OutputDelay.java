package com.thewronghand.thebooth;

import android.media.AudioAttributes;
import android.media.AudioDeviceInfo;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioTimestamp;
import android.media.AudioTrack;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * 무음 트랙을 잠깐 틀어, 시스템이 프레임을 받아 간 때부터 실제로 소리가 나는 때까지의 지연을 잰다.
 * 웹뷰가 블루투스에서 이 지연을 빼먹어서, 지금 경로와 폰 스피커의 차이만큼 보정한다.
 */
final class OutputDelay {

    private static final int RATE = 48000;
    private static final long PLAY_MS = 1500;
    private static final long SETTLE_MS = 800;
    private static final long SAMPLE_MS = 20;
    private static final int BLOCK = 960;

    private OutputDelay() {}

    /** 지연(초). 타임스탬프를 얻지 못하면 null. */
    static Double measure(AudioAttributes attributes, AudioDeviceInfo preferred) throws InterruptedException {
        AudioTrack track = new AudioTrack.Builder()
            .setAudioAttributes(attributes)
            .setAudioFormat(new AudioFormat.Builder().setSampleRate(RATE).setEncoding(AudioFormat.ENCODING_PCM_16BIT).setChannelMask(AudioFormat.CHANNEL_OUT_STEREO).build())
            .setBufferSizeInBytes(AudioTrack.getMinBufferSize(RATE, AudioFormat.CHANNEL_OUT_STEREO, AudioFormat.ENCODING_PCM_16BIT) * 2)
            .setTransferMode(AudioTrack.MODE_STREAM)
            .build();
        try {
            if (preferred != null) track.setPreferredDevice(preferred);
            track.setVolume(0f);
            short[] silence = new short[BLOCK * 2];
            List<Double> delays = new ArrayList<>();
            AudioTimestamp stamp = new AudioTimestamp();
            track.play();
            long start = System.nanoTime();
            long next = start + SETTLE_MS * 1_000_000L;
            while (System.nanoTime() - start < PLAY_MS * 1_000_000L) {
                track.write(silence, 0, silence.length, AudioTrack.WRITE_NON_BLOCKING);
                if (System.nanoTime() < next) { Thread.sleep(5); continue; }
                next += SAMPLE_MS * 1_000_000L;
                if (!track.getTimestamp(stamp)) continue;
                long consumed = track.getPlaybackHeadPosition() & 0xffffffffL;
                long now = System.nanoTime();
                delays.add((stamp.nanoTime - now) / 1e9 + (consumed - stamp.framePosition) / (double) RATE);
            }
            if (delays.isEmpty()) return null;
            Collections.sort(delays);
            return delays.get(delays.size() / 2);
        } finally {
            track.release();
        }
    }

    static AudioDeviceInfo speaker(AudioManager audio) {
        for (AudioDeviceInfo device : audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) {
            if (device.getType() == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER) return device;
        }
        return null;
    }
}
