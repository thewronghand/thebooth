package com.thewronghand.thebooth;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class OutputDelayTest {

    /** 받아 간 프레임보다 delayFrames만큼 늦게 소리가 나는 가짜 트랙. */
    private static class FakeTrack implements OutputDelay.Track {
        final long start = System.nanoTime();
        final long delayFrames;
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
            frameAndNanos[0] = Math.max(0, consumedAt(now) - delayFrames);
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
}
