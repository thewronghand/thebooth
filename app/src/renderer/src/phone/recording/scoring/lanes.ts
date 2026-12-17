const LANES = 5

export const indexes = (count: number): number[] => Array.from({ length: Math.ceil(count) }, (_, index) => index)

export async function inLanes<Item, Result>(items: readonly Item[], task: (item: Item) => Promise<Result>): Promise<Result[]> {
  const results: Result[] = []
  const waiting = [...items.entries()]
  const lane = async () => {
    for (let next = waiting.shift(); next; next = waiting.shift()) results[next[0]] = await task(next[1])
  }
  await Promise.all(Array.from({ length: LANES }, lane))
  return results
}
