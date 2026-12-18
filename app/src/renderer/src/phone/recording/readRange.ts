export async function readRange(url: string, first: number, count: number): Promise<Uint8Array<ArrayBuffer>> {
  // 외부 제약: Capacitor 로컬 서버는 Range의 시작만 지키고 파일 끝까지 보내므로 필요한 만큼 읽고 끊는다.
  const { status, body } = await fetch(url, { headers: { Range: `bytes=${first}-${first + count - 1}` } })
  const reader = status === 206 ? body?.getReader() : undefined
  if (!reader) throw new Error('파일의 일부를 읽지 못했습니다.')
  const found = new Uint8Array(count)
  let filled = 0
  while (filled < count) {
    const { done, value } = await reader.read()
    if (done) throw new Error('파일이 중간에 끝났습니다.')
    const part = value.subarray(0, count - filled)
    found.set(part, filled)
    filled += part.length
  }
  void reader.cancel()
  return found
}
