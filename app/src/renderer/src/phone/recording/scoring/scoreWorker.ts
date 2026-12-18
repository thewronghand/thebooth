import wasmUrl from './echo.wasm?url'
import { buffersIn, loadKernel, runJob, type Job } from './jobs'

const kernel = fetch(wasmUrl).then((response) => response.arrayBuffer()).then(loadKernel)

onmessage = ({ data }: MessageEvent<Job>) => {
  kernel.then((ready) => {
    const output = runJob(data, ready)
    postMessage(output, { transfer: buffersIn(output) })
  }).catch(reportError)
}
