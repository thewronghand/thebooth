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

  it('건너뛰기가 느려도 한 번 어긋난 뒤 건너뛰기를 되풀이하지 않는다', () => {
    const follow = createVideoFollower({ jumpSeconds: 0.25 }); const video = player(10)
    let clock = 10.15
    for (let frame = 0; frame < 600; frame += 1) {
      follow(video, clock, true)
      clock += 1 / 60; video.drift(video.currentTime + video.playbackRate / 60)
    }
    expect(video.seeks).toEqual([])
    expect(Math.abs(video.currentTime - clock)).toBeLessThan(0.03)
  })

  it('재생 위치를 짧게 옮기면 속도로 따라가지 않고 바로 건너뛴다', () => {
    const follow = createVideoFollower({ jumpSeconds: 0.25 }); const video = player(10)
    follow(video, 10, true); follow(video, 10.5, true)
    expect(video.seeks).toEqual([10.5])
    follow(video, 10.1, true)
    expect(video.seeks).toEqual([10.5, 10.1])
  })

  it('건너뛰는 사이에 다시 옮긴 위치도 도착한 뒤 따라가고, 그 거리를 이동 지연으로 배우지 않는다', () => {
    const follow = createVideoFollower({ jumpSeconds: 0.25 }); const video = player(10)
    follow(video, 10, true); follow(video, 20, true)
    video.seeking = true; follow(video, 20.5, true); follow(video, 20.52, true); video.seeking = false
    follow(video, 20.54, true)
    expect(video.seeks).toEqual([20, 20.54])
  })

  it('화면이 잠깐 멎어 시계가 건너뛴 듯 보여도 영상이 맞으면 건너뛰지 않는다', () => {
    const follow = createVideoFollower({ jumpSeconds: 0.25 }); const video = player(10)
    follow(video, 10, true); video.drift(10.5); follow(video, 10.5, true)
    expect(video.seeks).toEqual([]); expect(video.playbackRate).toBe(1)
  })
})
