import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, it } from 'vitest'
import phoneTicket from './fixtures/phoneTicket.json'

const read = (file: string): string => readFileSync(resolve(file), 'utf8')
const android = (file: string): string => read(`android/app/src/main/${file}`)

it('인터넷 권한이 있어도 폰 화면(웹뷰)에서는 밖으로 나갈 수 없게 첫 문서 전에 막는다', () => {
  const seal = android('java/com/thewronghand/thebooth/OfflineWebView.java')
  expect(seal).toContain('setBlockNetworkLoads(true)')
  expect(seal).toContain("['RTCPeerConnection', 'webkitRTCPeerConnection']")
  expect(seal).toContain('addDocumentStartJavaScript(view, REMOVE_WEBRTC, Set.of("*"))')
  expect(android('java/com/thewronghand/thebooth/SongsPlugin.java')).toMatch(/public void load\(\) \{[^}]*OfflineWebView\.seal\(getBridge\(\)\.getWebView\(\)\);/)
})

it('화면에서 부를 수 있는 네이티브 HTTP를 끄고, CSP는 앱에 든 것만 허용한다', () => {
  const config = JSON.parse(read('capacitor.config.json')) as { plugins: { CapacitorHttp: object }; server?: unknown }
  expect(config.plugins.CapacitorHttp).toEqual({ disabled: true })
  expect(config.server).toBeUndefined()
  const policy = /Content-Security-Policy" content="([^"]+)"/.exec(read('src/renderer/phone/index.html'))?.[1] ?? ''
  expect(policy).toContain("default-src 'self'"); expect(policy).toContain("connect-src 'self'")
  expect(policy).not.toMatch(/https?:|wss?:|\*/)
})

it('QR 받기와 녹음에 필요한 권한만 쓰고 암호화하지 않은 연결을 앱 전체에 허용하지 않는다', () => {
  const manifest = android('AndroidManifest.xml')
  expect([...manifest.matchAll(/uses-permission android:name="android\.permission\.(\w+)"/g)].map(([, name]) => name)).toEqual(['INTERNET', 'ACCESS_NETWORK_STATE', 'CAMERA', 'RECORD_AUDIO', 'MODIFY_AUDIO_SETTINGS'])
  expect(manifest).not.toMatch(/usesCleartextTraffic|networkSecurityConfig/)
})

it('QR 링크를 찍으면 이 앱이 열리게 등록한다', () => {
  const link = new URL(phoneTicket.text)
  const filter = [...android('AndroidManifest.xml').matchAll(/<intent-filter>[\s\S]*?<\/intent-filter>/g)].map(([text]) => text).find((text) => text.includes(`android:scheme="${link.protocol.slice(0, -1)}" android:host="${link.host}"`))
  for (const part of ['action.VIEW', 'category.DEFAULT', 'category.BROWSABLE']) expect(filter).toContain(`android.intent.${part}`)
})
