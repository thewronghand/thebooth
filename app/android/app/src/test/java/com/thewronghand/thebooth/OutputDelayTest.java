package com.thewronghand.thebooth;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import java.util.ArrayList;
import java.util.List;

import org.junit.Test;

public class OutputDelayTest {

    /** 받아 간 프레임보다 delayFrames만큼 늦게 소리가 나는 가짜 트랙. */
    private static class FakeTrack implements OutputDelay.Track {
        final long start = System.nanoTime();
        final long delayFrames;
        long growthPerSecond = 0;
        final RuntimeException failure;
        boolean released = false;

        FakeTrack(long delayFrames, RuntimeException failure) {
            this.delayFrames = delayFrames;
            this.failure = failure;
        }

        private long consumedAt(long nanos) { return (nanos - start) * OutputDelay.RATE / 1_000_000_000L; }
        @Override public void play() { if (failure != null) throw failure; }
        @Override public void write(short[] block) {}
        @Override public boolean stamp(long[] frameAndNanos) {
            long now = System.nanoTime();
            frameAndNanos[0] = Math.max(0, consumedAt(now) - delayFrames - growthPerSecond * (now - start) / 1_000_000_000L);
            frameAndNanos[1] = now;
            return true;
        }
        @Override public long consumed() { return consumedAt(System.nanoTime()); }
        @Override public void release() { released = true; }
    }

    @Test
    public void 받아_간_때부터_소리가_나는_때까지를_잰다() throws InterruptedException {
        FakeTrack track = new FakeTrack(OutputDelay.RATE / 4, null);
        assertEquals(0.25, OutputDelay.measure(() -> track), 0.005);
        assertTrue(track.released);
    }

    @Test
    public void 트랙을_열지_못하면_모른다고_한다() throws InterruptedException {
        assertNull(OutputDelay.measure(() -> { throw new UnsupportedOperationException("열 수 없음"); }));
    }

    @Test
    public void 틀다가_실패하면_트랙을_놓고_모른다고_한다() throws InterruptedException {
        FakeTrack track = new FakeTrack(0, new IllegalStateException("틀 수 없음"));
        assertNull(OutputDelay.measure(() -> track));
        assertTrue(track.released);
    }

    @Test
    public void 멈추라고_하면_트랙을_놓고_멈춘다() {
        FakeTrack track = new FakeTrack(0, null);
        Thread.currentThread().interrupt();
        assertThrows(InterruptedException.class, () -> OutputDelay.measure(() -> track));
        assertTrue(track.released);
    }

    @Test
    public void 계속_틀면서_정해진_간격마다_알리고_벌어지는_지연을_따라간다() throws InterruptedException {
        FakeTrack track = new FakeTrack(OutputDelay.RATE / 10, null);
        track.growthPerSecond = OutputDelay.RATE / 10;
        List<Double> reports = new ArrayList<>();
        assertTrue(OutputDelay.watch(() -> track, 200, 300, (seconds) -> { reports.add(seconds); return reports.size() < 3; }, OutputDelay.ENDLESS_MS));
        assertEquals(3, reports.size());
        assertEquals(0.1 + 0.1 * 0.35, reports.get(0), 0.02);
        assertEquals(0.1 + 0.1 * 0.95, reports.get(2), 0.02);
        assertTrue(track.released);
    }

    @Test
    public void 계속_재다가_트랙이_실패하면_실패했다고_알린다() throws InterruptedException {
        FakeTrack track = new FakeTrack(0, new IllegalStateException("틀 수 없음"));
        assertFalse(OutputDelay.watch(() -> track, 10, 10, (seconds) -> true, OutputDelay.ENDLESS_MS));
        assertTrue(track.released);
    }
}
