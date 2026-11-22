type Options = { canvas: HTMLCanvasElement }
type State = { fail: boolean; canvases: HTMLCanvasElement[]; destroyed: number }
const state = () => (window as unknown as { jassubMock: State }).jassubMock
export default class MockJassub {
  ready: Promise<void>
  _worker = { addEventListener: () => {}, terminate: () => {} }
  renderer = { setTrack: async () => {} }
  constructor(private options: Options) {
    state().canvases.push(options.canvas)
    this.ready = state().fail ? Promise.reject(new Error('synthetic failure')) : Promise.resolve()
  }
  async resize(): Promise<void> {}
  async manualRender(): Promise<void> {}
  async destroy(): Promise<void> { state().destroyed += 1; this.options.canvas.remove() }
}
