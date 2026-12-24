import { bridge } from '@/lib/bridge'
import type { Theme } from './theme'
import { reportFailure } from '@shared/reportFailure'

export function syncAppIcon(theme: Theme): void {
  bridge().setAppIcon(theme).catch((error: unknown) => reportFailure('[app] 앱 아이콘을 바꾸지 못했습니다.', error))
}
