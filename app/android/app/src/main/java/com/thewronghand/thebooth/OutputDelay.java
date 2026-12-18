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
import java.util.function.Supplier;

/**
 * 무음 트랙을 잠깐 틀어, 시스템이 프레임을 받아 간 때부터 실제로 소리가 나는 때까지의 지연을 잰다.
 * 웹뷰가 블루투스에서 이 지연을 빼먹어서, 지금 경로와 폰 스피커의 차이만큼 보정한다.
 */
final class OutputDelay {

    static final int RATE = 48000;
    private static final long PLAY_MS = 1500;
    private static final long SETTLE_MS = 800;
    private static final long SAMPLE_MS = 20;
    private static final int BLOCK = 960;

    /** 재는 데 쓰는 트랙. 시험에서는 가짜로 바꾼다. */
    interface Track {
        void play();
        void write(short[] block);
        /** 타임스탬프를 얻으면 [프레임 위치, 나노초]를 채우고 true. */
        boolean stamp(long[] frameAndNanos);
        long consumed();
        void release();
    }

    private OutputDelay() {}

    /** 지연(초). 트랙을 열거나 틀지 못했거나 타임스탬프를 얻지 못하면 null. 멈추라고 하면 트랙을 놓고 InterruptedException. */
    static Double measure(Supplier<Track> open) throws InterruptedException {
        Track track = null;
        try {
            track = open.get();
            short[] silence = new short[BLOCK * 2];
            long[] stamp = new long[2];
            List<Double> delays = new ArrayList<>();
            track.play();
            long start = System.nanoTime();
            long next = start + SETTLE_MS * 1_000_000L;
            while (System.nanoTime() - start < PLAY_MS * 1_000_000L) {
                track.write(silence);
                if (System.nanoTime() < next) { Thread.sleep(5); continue; }
                next += SAMPLE_MS * 1_000_000L;
                if (!track.stamp(stamp)) continue;
                long consumed = track.consumed();
                long now = System.nanoTime();
                delays.add((stamp[1] - now) / 1e9 + (consumed - stamp[0]) / (double) RATE);
            }
            if (delays.isEmpty()) return null;
            Collections.sort(delays);
            return delays.get(delays.size() / 2);
        } catch (RuntimeException failed) {
            return null;
        } finally {
            if (track != null) track.release();
        }
    }

    static Supplier<Track> audioTrack(AudioAttributes attributes, AudioDeviceInfo preferred) {
        return () -> {
            AudioTrack track = new AudioTrack.Builder()
                .setAudioAttributes(attributes)
                .setAudioFormat(new AudioFormat.Builder().setSampleRate(RATE).setEncoding(AudioFormat.ENCODING_PCM_16BIT).setChannelMask(AudioFormat.CHANNEL_OUT_STEREO).build())
                .setBufferSizeInBytes(AudioTrack.getMinBufferSize(RATE, AudioFormat.CHANNEL_OUT_STEREO, AudioFormat.ENCODING_PCM_16BIT) * 2)
                .setTransferMode(AudioTrack.MODE_STREAM)
                .build();
            try {
                if (preferred != null) track.setPreferredDevice(preferred);
                track.setVolume(0f);
            } catch (RuntimeException failed) {
                track.release();
                throw failed;
            }
            AudioTimestamp timestamp = new AudioTimestamp();
            return new Track() {
                @Override public void play() { track.play(); }
                @Override public void write(short[] block) { track.write(block, 0, block.length, AudioTrack.WRITE_NON_BLOCKING); }
                @Override public boolean stamp(long[] frameAndNanos) {
                    if (!track.getTimestamp(timestamp)) return false;
                    frameAndNanos[0] = timestamp.framePosition;
                    frameAndNanos[1] = timestamp.nanoTime;
                    return true;
                }
                @Override public long consumed() { return track.getPlaybackHeadPosition() & 0xffffffffL; }
                @Override public void release() { track.release(); }
            };
        };
    }

    static AudioDeviceInfo speaker(AudioManager audio) {
        for (AudioDeviceInfo device : audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) {
            if (device.getType() == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER) return device;
        }
        return null;
    }
}
