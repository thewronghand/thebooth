export function timeout(callback: () => void, ms: number, signal?: AbortSignal): () => void {
  if (signal?.aborted) return () => {}
  const stop = () => { clearTimeout(timer); signal?.removeEventListener('abort', stop) }
  const timer = setTimeout(() => { stop(); callback() }, ms)
  signal?.addEventListener('abort', stop)
  return stop
}

export function interval(callback: () => void, ms: number, signal?: AbortSignal): () => void {
  if (signal?.aborted) return () => {}
  const stop = () => { clearInterval(timer); signal?.removeEventListener('abort', stop) }
  const timer = setInterval(callback, ms)
  signal?.addEventListener('abort', stop)
  return stop
}

export function nextFrame(callback: () => void, signal?: AbortSignal): () => void {
  if (signal?.aborted) return () => {}
  const stop = () => { window.cancelAnimationFrame(frame); signal?.removeEventListener('abort', stop) }
  const frame = window.requestAnimationFrame(() => { stop(); callback() })
  signal?.addEventListener('abort', stop)
  return stop
}

export function frameLoop(tick: () => void, signal?: AbortSignal): () => void {
  if (signal?.aborted) return () => {}
  let frame = 0
  let stopped = false
  const run = () => { tick(); if (!stopped && !document.hidden) frame = window.requestAnimationFrame(run) }
  const visibility = () => { window.cancelAnimationFrame(frame); if (!document.hidden) frame = window.requestAnimationFrame(run) }
  const stop = () => {
    stopped = true
    window.cancelAnimationFrame(frame)
    document.removeEventListener('visibilitychange', visibility)
    signal?.removeEventListener('abort', stop)
  }
  if (!document.hidden) frame = window.requestAnimationFrame(run)
  document.addEventListener('visibilitychange', visibility)
  signal?.addEventListener('abort', stop)
  return stop
}
