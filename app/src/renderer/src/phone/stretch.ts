import createStretch from 'signalsmith-stretch'
import stretchModuleUrl from 'signalsmith-stretch?url'

// 외부 제약: 앱 CSP(script-src 'self')가 signalsmith-stretch가 기본으로 만드는 blob: 워클릿 주소를 막는다.
createStretch.moduleUrl = stretchModuleUrl

export { createStretch }
