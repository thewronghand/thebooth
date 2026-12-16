import { expect, it } from 'vitest'
import { allowsPermission } from '@main/permissions'

const APP = 'app://thebooth/index.html'
it('앱 화면의 마이크만 허용하고 카메라·화면 공유·다른 화면은 막는다', () => {
  expect(allowsPermission('media', APP, APP, ['audio'])).toBe(true)
  for (const media of [['video'], ['audio', 'video'], ['unknown'], [undefined], []]) expect(allowsPermission('media', APP, APP, media), String(media)).toBe(false)
  expect(allowsPermission('media', APP, APP)).toBe(false)
  expect(allowsPermission('display-capture', APP, APP, ['audio'])).toBe(false)
  expect(allowsPermission('media', 'https://example.com/', APP, ['audio'])).toBe(false)
  expect(allowsPermission('media', APP, undefined, ['audio'])).toBe(false)
})
