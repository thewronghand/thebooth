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
    private static final long SAMPLE_MS = 20;
    private static final int BLOCK = 960;
    /** 블루투스가 막 깨어난 뒤에는 타임스탬프가 덜 맞아, 이만큼 튼 뒤부터 잰다. */
    static final long WARM_MS = 2000;
    /** 이 동안 모은 값의 중간값을 한 번에 알린다. */
    static final long REPORT_MS = 2000;
    private static final long ONCE_MS = WARM_MS + 2 * REPORT_MS;
    static final long ENDLESS_MS = Long.MAX_VALUE / 2_000_000L;

    /** 재는 데 쓰는 트랙. 시험에서는 가짜로 바꾼다. */
    interface Track {
        void play();
        void write(short[] block);
        /** 타임스탬프를 얻으면 [프레임 위치, 나노초]를 채우고 true. */
        boolean stamp(long[] frameAndNanos);
        long consumed();
        void release();
    }

    /** 잰 값을 받는다. false를 돌려주면 그만 잰다. */
    interface Report {
        boolean delay(double seconds);
    }

    private OutputDelay() {}

    /** 한 번 재서 지연(초)을 돌려준다. 재지 못하면 null. 멈추라고 하면 트랙을 놓고 InterruptedException. */
    static Double measure(Supplier<Track> open) throws InterruptedException {
        Double[] found = { null };
        watch(open, WARM_MS, REPORT_MS, (seconds) -> { found[0] = seconds; return false; }, ONCE_MS);
        return found[0];
    }

    /**
     * 무음을 계속 틀면서 warmMs 뒤부터 reportMs마다 그동안의 중간값을 알린다.
     * 다 틀었거나 그만 재라고 해서 끝나면 true, 트랙을 열거나 틀지 못해 끝나면 false.
     * 멈추라고 하면 트랙을 놓고 InterruptedException.
     */
    static boolean watch(Supplier<Track> open, long warmMs, long reportMs, Report report, long longestMs) throws InterruptedException {
        Track track = null;
        try {
            track = open.get();
            short[] silence = new short[BLOCK * 2];
            long[] stamp = new long[2];
            List<Double> delays = new ArrayList<>();
            track.play();
            long start = System.nanoTime();
            long sampleAt = start + warmMs * 1_000_000L;
            long reportAt = sampleAt + reportMs * 1_000_000L;
            while (System.nanoTime() - start < longestMs * 1_000_000L) {
                track.write(silence);
                long now = System.nanoTime();
                if (now < sampleAt) { Thread.sleep(5); continue; }
                sampleAt += SAMPLE_MS * 1_000_000L;
                if (track.stamp(stamp)) {
                    long consumed = track.consumed();
                    delays.add((stamp[1] - System.nanoTime()) / 1e9 + (consumed - stamp[0]) / (double) RATE);
                }
                if (now < reportAt) continue;
                reportAt += reportMs * 1_000_000L;
                if (delays.isEmpty()) continue;
                Collections.sort(delays);
                boolean more = report.delay(delays.get(delays.size() / 2));
                delays.clear();
                if (!more) return true;
            }
            return true;
        } catch (RuntimeException failed) {
            return false;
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
