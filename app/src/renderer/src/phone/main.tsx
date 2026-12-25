import { ko, LocaleProvider, ToastProvider } from '@thewrong/ui'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@thewrong/ui/styles.css'
import '@/phone/phone.css'
import '@/themes.css'
import { applyLook, readLook } from '@/features/theme/theme'
import { captureErrors } from '@/lib/errorCapture'
import { recordings } from '@/phone/native'
import { PhoneApp } from '@/phone/PhoneApp'
import { PhoneCrashBoundary } from '@/phone/PhoneCrash'
import { phoneErrors } from '@/phone/phoneErrors'
import { listenBackButton } from '@/phone/useBackButton'
import { reportFailure } from '@shared/reportFailure'

const root = document.getElementById('root')
if (!root) throw new Error('화면을 표시할 수 없습니다.')
applyLook(readLook())
listenBackButton()
const reportCrash = captureErrors(window, 'phone', (report) => { phoneErrors.add(report) })
recordings.clean().catch((reason: unknown) => reportFailure('[recording] 남은 녹음을 지우지 못했습니다.', reason))
createRoot(root, { onCaughtError: reportCrash, onUncaughtError: reportCrash })
  .render(<StrictMode><LocaleProvider messages={ko}><PhoneCrashBoundary><ToastProvider><PhoneApp /></ToastProvider></PhoneCrashBoundary></LocaleProvider></StrictMode>)
