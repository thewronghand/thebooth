import decodeQR from 'qr/decode.js'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { QrCode } from '@/components/QrCode'
import { isPhoneTicket, writePhoneTicket } from '@shared/phoneSend'
import phoneTicket from './fixtures/phoneTicket.json'

const SCALE = 4

function photograph(text: string) {
  const html = renderToStaticMarkup(<QrCode text={text} label="QR" />)
  const modules = Number(/viewBox="0 0 (\d+) /.exec(html)?.[1])
  const size = modules * SCALE
  const data = new Uint8ClampedArray(size * size * 4).fill(255)
  for (const [, x, y] of html.matchAll(/M(\d+) (\d+)h1v1h-1z/g)) {
    for (let row = 0; row < SCALE; row += 1) {
      for (let column = 0; column < SCALE; column += 1) data.fill(0, ((Number(y) * SCALE + row) * size + Number(x) * SCALE + column) * 4, ((Number(y) * SCALE + row) * size + Number(x) * SCALE + column) * 4 + 3)
    }
  }
  return { width: size, height: size, data }
}

it('화면에 그린 QR을 폰이 쓰는 인식 라이브러리로 읽으면 같은 내용이 나온다', () => {
  for (let count = 1; count <= 6; count += 1) {
    const hosts = Array.from({ length: count }, (_, index) => `192.168.100.${200 + index}:6${index}999`)
    const ticket = writePhoneTicket({ size: 1024 ** 3, sha256: 'A-_9'.repeat(11).slice(0, 43), token: 'zY-_'.repeat(8), hosts })
    expect(decodeQR(photograph(ticket))).toBe(ticket)
    expect(isPhoneTicket(ticket)).toBe(true)
  }
  expect(isPhoneTicket('https://example.com/theboothsend/1')).toBe(false)
})

it('폰 앱(Java)이 읽는 것과 같은 형식으로 적는다', () => {
  expect(writePhoneTicket(phoneTicket)).toBe(phoneTicket.text)
})
