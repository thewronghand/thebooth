import decodeQR from 'qr/decode.js'
import { useRef, useState } from 'react'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useLatestRef } from '@/hooks/useLatestRef'
import { interval } from '@/lib/scheduler'

export type CameraProblem = 'denied' | 'unavailable'

const BACK_CAMERA: MediaStreamConstraints = { audio: false, video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } } }
const READ_INTERVAL_MS = 150
const READ_SIZE = 720

function readQr(video: HTMLVideoElement, canvas: HTMLCanvasElement): string | null {
  const side = Math.min(video.videoWidth, video.videoHeight)
  if (!side) return null
  canvas.width = canvas.height = Math.min(side, READ_SIZE)
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) return null
  context.drawImage(video, (video.videoWidth - side) / 2, (video.videoHeight - side) / 2, side, side, 0, 0, canvas.width, canvas.height)
  try { return decodeQR(context.getImageData(0, 0, canvas.width, canvas.height)) } catch { return null }
}

export function QrCamera({ onText, onProblem }: { onText: (text: string) => void; onProblem: (problem: CameraProblem) => void }) {
  const video = useRef<HTMLVideoElement>(null)
  const [attempt, setAttempt] = useState(0)
  const latest = useLatestRef({ onText, onProblem })
  useAbortableEffect((signal) => {
    void navigator.mediaDevices.getUserMedia(BACK_CAMERA).then((stream) => {
      const stop = () => { for (const track of stream.getTracks()) track.stop() }
      const screen = video.current
      if (signal.aborted || !screen) { stop(); return }
      signal.addEventListener('abort', stop)
      screen.srcObject = stream
      const canvas = document.createElement('canvas')
      interval(() => {
        const text = document.hidden ? null : readQr(screen, canvas)
        if (text !== null) latest.current.onText(text)
      }, READ_INTERVAL_MS, signal)
      document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); else setAttempt((value) => value + 1) }, { signal })
    }).catch((error: unknown) => {
      if (!signal.aborted) latest.current.onProblem(error instanceof DOMException && error.name === 'NotAllowedError' ? 'denied' : 'unavailable')
    })
  }, [attempt, latest])
  return <video ref={video} autoPlay muted playsInline aria-label="카메라 화면" className="absolute inset-0 size-full object-cover" />
}
