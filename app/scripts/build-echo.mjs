import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const folder = resolve(dirname(fileURLToPath(import.meta.url)), '../src/renderer/src/phone/recording/scoring')
const versions = join(process.env.ANDROID_HOME ?? join(homedir(), 'Library/Android/sdk'), 'ndk')
const latest = existsSync(versions) ? readdirSync(versions).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).at(-1) : undefined
if (!latest) throw new Error('안드로이드 NDK의 clang이 필요합니다. SDK에 NDK를 설치해 주세요.')
const tools = join(versions, latest, 'toolchains/llvm/prebuilt')
const clang = join(tools, readdirSync(tools)[0], 'bin/clang')
execFileSync(clang, ['--target=wasm32', '-O3', '-ffast-math', '-msimd128', '-fno-builtin-memcpy', '-fno-builtin-memset', '-nostdlib', '-fvisibility=hidden', '-Wl,--no-entry', '-Wl,--export-dynamic', '-Wl,--strip-all', '-o', join(folder, 'echo.wasm'), join(folder, 'echo.c')], { stdio: 'inherit' })
