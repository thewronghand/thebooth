type Sizes = Record<string, number>

export function measure(name: string, text: string): Sizes
export function compare(over: Sizes, caps: Sizes): string[]
export function lower(over: Sizes, caps: Sizes): Sizes
