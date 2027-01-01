import { describe, expect, it } from 'vitest'
import { createVideoFollower } from '@/features/editor/videoFollower'

describe('영상 배경 따라가기', () => {
  function player(currentTime = 0) {
    const seeks: number[] = []
    let time = currentTime
    return { seeks, seeking: false, playbackRate: 1, get currentTime() { return time }, set currentTime(value: number) { seeks.push(value); time = value }, drift(to: number) { time = to } }
  }

  it('재생 중 조금 어긋나면 이동하지 않고 속도로 맞춘다', () => {
    const follow = createVideoFollower(); const video = player(10)
    follow(video, 10.3, true); expect(video.playbackRate).toBeGreaterThan(1)
    video.drift(10.5); follow(video, 10.55, true); expect(video.playbackRate).toBeGreaterThan(1)
    video.drift(10.6); follow(video, 10.61, true); expect(video.playbackRate).toBe(1)
    video.drift(11); follow(video, 10.8, true); expect(video.playbackRate).toBeLessThan(1)
    expect(video.seeks).toEqual([])
  })

  it('이동이 느린 폰에서는 늦은 만큼 앞을 겨냥해 계속 뒤쫓지 않는다', () => {
    const follow = createVideoFollower(); const video = player()
    follow(video, 60, true)
    video.seeking = true; follow(video, 61, true); video.seeking = false
    follow(video, 61.5, true)
    expect(video.seeks).toEqual([60, 63])
    follow(video, 63, true)
    expect(video.seeks).toHaveLength(2)
  })

  it('멈춰 있으면 정확한 위치로 옮긴다', () => {
    const follow = createVideoFollower(); const video = player(10)
    follow(video, 10.5, false)
    expect(video.seeks).toEqual([10.5]); expect(video.playbackRate).toBe(1)
  })

  describe('편집기에서', () => {
    function playback({ at = 10, video = at, delay = 0 }: { at?: number; video?: number; delay?: number } = {}) {
      let now = 0; let clock = at; let place = video; let landsAt: number | null = null
      const seeks: number[] = []
      const state = {
        delay, playing: true, playbackRate: 1,
        get seeking() { return landsAt !== null },
        get currentTime() { return place },
        set currentTime(value: number) { seeks.push(value); place = value; landsAt = state.delay > 0 ? now + state.delay : null }
      }
      const follow = createVideoFollower({ jumpSeconds: 0.08, now: () => now })
      const sync = () => follow(state, clock, state.playing)
      const run = (seconds: number, frame = 1 / 60) => {
        for (let step = Math.round(seconds / frame); step > 0; step -= 1) {
          now += frame
          if (landsAt !== null) { if (now >= landsAt) landsAt = null } else if (state.playing) place += frame * state.playbackRate
          if (state.playing) clock += frame
          sync()
        }
      }
      sync()
      return { state, seeks, run, move: (by: number) => { clock += by; sync() }, gap: () => Math.abs(clock - place) }
    }

    it('건너뛰기가 느려도 한 번 어긋난 뒤 건너뛰기를 되풀이하지 않는다', () => {
      const shown = playback({ video: 9.85, delay: 0.12 })
      shown.run(5)
      expect(shown.seeks).toEqual([]); expect(shown.gap()).toBeLessThan(0.03)
    })

    it.each([0.1, 0.2, 0.5, -0.2])('재생 중 %s초 옮기면 바로 그 위치로 건너뛴다', (by) => {
      const shown = playback()
      shown.run(1); shown.move(by)
      expect(shown.seeks).toHaveLength(1); expect(shown.gap()).toBeLessThan(0.001)
    })

    it('건너뛰는 사이에 다시 옮긴 위치도 도착하자마자 따라간다', () => {
      const shown = playback({ delay: 0.1 })
      shown.run(1); shown.move(10); shown.move(0.5); shown.run(0.3)
      expect(shown.seeks).toHaveLength(2); expect(shown.gap()).toBeLessThan(0.15)
    })

    it('멈춘 채 잘게 끌고 바로 재생해도 마지막 위치로 건너뛴다', () => {
      const shown = playback({ delay: 0.1 })
      shown.state.playing = false
      for (let step = 0; step < 16; step += 1) shown.move(0.05)
      shown.state.playing = true
      shown.run(0.3)
      expect(shown.seeks).toHaveLength(2); expect(shown.gap()).toBeLessThan(0.15)
    })

    it('영상이 어긋난 채 화면이 느리게 그려져도 사용자가 옮긴 것으로 보지 않는다', () => {
      const shown = playback({ video: 9.85, delay: 0.3 })
      shown.run(20, 0.27)
      expect(shown.seeks).toEqual([])
    })

    it('앞서 느렸던 건너뛰기 때문에 옮긴 위치보다 앞으로 가지 않는다', () => {
      const shown = playback({ delay: 0.9 })
      shown.run(1); shown.move(30); shown.run(8)
      shown.state.delay = 0; shown.move(0.5)
      expect(shown.gap()).toBeLessThan(0.001)
    })
  })
})
