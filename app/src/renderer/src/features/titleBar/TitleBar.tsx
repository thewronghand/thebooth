import { IconAction } from '@/features/songs/IconAction'
import { useWindowTitle } from './windowTitle'
import { bridge } from '@/lib/bridge'
import { attachTitleBar } from '@/lib/viewHeight'
import { reportFailure } from '@shared/reportFailure'

const attach = (node: HTMLDivElement | null) => node ? attachTitleBar(node) : undefined

function openMenu(): void {
  bridge().openAppMenu().catch((error: unknown) => reportFailure('[app] 메뉴를 열지 못했습니다.', error))
}

export function TitleBar() {
  const title = useWindowTitle()
  const mac = bridge().platform === 'darwin'
  return <div ref={attach} data-titlebar="" className="sticky top-0 z-90 h-(--titlebar-height) bg-(--color-titlebar) text-(--color-titlebar-text) select-none">
    <div className={`flex items-center gap-1 ${mac ? 'justify-center' : 'px-1'}`}>
      {!mac && <span className="inline-flex shrink-0" onMouseDown={(event) => event.preventDefault()}><IconAction label="메뉴" icon="menu" quiet compact onClick={openMenu} /></span>}
      <span aria-hidden="true" className="min-w-0 truncate text-sm font-semibold">{title}</span>
    </div>
  </div>
}
