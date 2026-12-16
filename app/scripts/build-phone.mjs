import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const VARIANTS = { release: 'assembleRelease', debug: 'assembleDebug' }
const TEST = 'test'
const app = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const variant = process.argv[2] ?? 'release'
if (variant !== TEST && !Object.hasOwn(VARIANTS, variant)) throw new Error('사용법: node scripts/build-phone.mjs [release|debug|test]')

function folder(name, candidates) {
  const found = candidates.find((path) => path && existsSync(path))
  if (!found) throw new Error(`${name}를 찾지 못했습니다. 환경 변수 ${name}를 정해 주세요.`)
  return found
}

const env = {
  ...process.env,
  CAP_TELEMETRY_DISABLED: '1',
  ANDROID_HOME: folder('ANDROID_HOME', [process.env.ANDROID_HOME, join(homedir(), 'Library/Android/sdk')]),
  JAVA_HOME: folder('JAVA_HOME', ['/Applications/Android Studio.app/Contents/jbr/Contents/Home', process.env.JAVA_HOME])
}
const run = (command, args, cwd = app) => execFileSync(command, args, { cwd, env, stdio: 'inherit' })
const tool = (name) => join(app, 'node_modules/.bin', name)

const gradle = (task) => run(join(app, 'android/gradlew'), [task], join(app, 'android'))

function build() {
  run(process.execPath, [join(app, 'scripts/prepare-phone-assets.mjs')])
  run(tool('vite'), ['build', '--config', 'vite.phone.config.ts'])
  run(tool('cap'), ['sync', 'android'])
  gradle(VARIANTS[variant])

  const { version } = JSON.parse(readFileSync(join(app, 'package.json'), 'utf8'))
  const apk = join(app, `dist/phone/thebooth-${version}-android${variant === 'debug' ? '-debug' : ''}.apk`)
  copyFileSync(join(app, `android/app/build/outputs/apk/${variant}/app-${variant}.apk`), apk)
  console.log(`APK: ${apk}`)
}

function test() {
  run(tool('cap'), ['update', 'android'])
  gradle('testDebugUnitTest')
}

if (variant === TEST) test()
else build()
