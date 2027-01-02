import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@thewrong/ui/styles.css'
import '@/styles.css'
import '@/themes.css'
import { ko, LocaleProvider, ToastProvider } from '@thewrong/ui'
import App from '@/App'
import { CrashBoundary } from '@/features/errors/CrashScreen'
import { ErrorBoundary } from '@/features/errors/ErrorBoundary'
import { AppQuestions } from '@/features/questions/AppQuestions'
import { ModelPullRunner } from '@/features/onboarding/ModelPullRunner'
import { GpuFailureNotice } from '@/features/gpu/GpuFailureNotice'
import { MovedToCpuNotice } from '@/features/gpu/MovedToCpuNotice'
import { bridge } from '@/lib/bridge'
import { captureErrors } from '@/lib/errorCapture'
import { SidecarProvider } from '@/lib/sidecarContext'
import { RuntimeProvider } from '@/lib/runtimeContext'
import { ModelsProvider } from '@/lib/modelsContext'
import { syncAppIcon } from '@/features/theme/appIcon'
import { applyLook, readLook } from '@/features/theme/theme'
import { syncWindowColors } from '@/features/theme/windowColors'
import { TitleBar } from '@/features/titleBar/TitleBar'
import { watchFullScreen } from '@/features/titleBar/fullScreen'
import { watchWindowTitle } from '@/features/titleBar/windowTitle'
import { UpdateBoundary, UpdateDialog } from '@/features/update/UpdateDialog'

const root = document.getElementById('root')
if (!root) throw new Error('화면을 표시할 수 없습니다.')
const look = readLook()
applyLook(look)
syncAppIcon(look)
syncWindowColors()
watchFullScreen()
watchWindowTitle()
const reportCrash = captureErrors(window, 'renderer', (report) => {
  void bridge().reportError(report).catch((reason: unknown) => console.error('[errors] 오류를 기록하지 못했습니다.', reason))
})

createRoot(root, {
  onCaughtError: reportCrash,
  onUncaughtError: reportCrash
}).render(<StrictMode><LocaleProvider messages={ko}><ErrorBoundary fallback={() => null}><TitleBar /></ErrorBoundary><CrashBoundary><ToastProvider><CrashBoundary><RuntimeProvider><SidecarProvider><ModelsProvider><ErrorBoundary fallback={() => null}><ModelPullRunner /></ErrorBoundary><App /><ErrorBoundary fallback={() => null}><GpuFailureNotice /></ErrorBoundary><ErrorBoundary fallback={() => null}><MovedToCpuNotice /></ErrorBoundary><UpdateBoundary><UpdateDialog /></UpdateBoundary></ModelsProvider></SidecarProvider></RuntimeProvider></CrashBoundary><ErrorBoundary fallback={() => null}><AppQuestions /></ErrorBoundary></ToastProvider></CrashBoundary></LocaleProvider></StrictMode>)
