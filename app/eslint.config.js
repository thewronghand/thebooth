import { builtinModules } from 'node:module'
import js from '@eslint/js'
import reactHooks from 'eslint-plugin-react-hooks'
import tseslint from 'typescript-eslint'

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const nodeBuiltins = builtinModules.filter((name) => !name.startsWith('_')).map(escapeRegex).join('|')

const NODE_REGEX = `^(node:|(${nodeBuiltins})(/|$))`
const ELECTRON_REGEX = '^electron(/|$)'
const MAIN_REGEX = '^(@main/|(\\.\\./)+main(/|$))'
const PRELOAD_REGEX = '^(\\.\\./)+preload(/|$)'
const RENDERER_REGEX = '^(@/|(\\.\\./)+renderer(/|$))'

const restrict = (...patterns) => ({ 'no-restricted-imports': ['error', { patterns }] })

const RENDERER_NODE_MESSAGE = 'renderer는 sandbox·nodeIntegration off라 Node·Electron 모듈이 없어 번들이 깨지거나 실행 시 실패한다. 프로세스 기능은 @/lib/bridge의 bridge()로 IPC를 거쳐 쓴다.'
const RENDERER_MAIN_MESSAGE = 'renderer가 main·preload 코드를 끌어오면 Node 의존이 UI 번들에 섞여 깨진다. 공용 타입·로직은 @shared/로, 프로세스 기능은 @/lib/bridge의 bridge()로 쓴다.'
const BACKEND_RENDERER_MESSAGE = 'main·preload가 renderer 코드를 끌어오면 React·DOM 의존이 Node 프로세스에 섞인다. 양쪽이 쓰는 타입·로직은 @shared/로 옮겨 쓴다.'
const MAIN_PRELOAD_MESSAGE = 'main과 preload는 다른 프로세스·번들이라 서로 import하면 한쪽 코드가 다른 쪽에 복제되어 실행된다. 공용 타입·IPC 정의는 @shared/로 옮겨 쓴다.'
const SHARED_MESSAGE = 'shared는 main·preload·renderer가 함께 쓰므로 특정 프로세스 의존이 섞이면 다른 쪽 번들이 깨진다. 순수 타입·로직만 두고, 프로세스 전용 코드는 해당 프로세스 폴더에 둔다.'
const BRIDGE_MESSAGE = 'window.thebooth를 직접 읽으면 브리지 교체(테스트 stub)·검사 지점이 흩어진다. @/lib/bridge의 bridge()로 접근한다.'

export default tseslint.config(
  { ignores: ['node_modules/**', 'out/**', 'dist/**', 'build/**', 'coverage/**'] },
  { linterOptions: { noInlineConfig: true, reportUnusedDisableDirectives: 'error' } },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['src/renderer/src/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: reactHooks.configs.recommended.rules
  },
  // T3에서 제거할 임시 예외
  {
    files: ['src/renderer/src/App.tsx', 'src/renderer/src/features/prepare/useModelInstalls.tsx', 'src/renderer/src/features/editor/useMixer.ts'],
    rules: { 'react-hooks/set-state-in-effect': 'off' }
  },
  {
    files: ['src/renderer/**/*.{ts,tsx}'],
    rules: restrict(
      { regex: NODE_REGEX, message: RENDERER_NODE_MESSAGE },
      { regex: ELECTRON_REGEX, message: RENDERER_NODE_MESSAGE },
      { regex: MAIN_REGEX, message: RENDERER_MAIN_MESSAGE },
      { regex: PRELOAD_REGEX, message: RENDERER_MAIN_MESSAGE }
    )
  },
  {
    files: ['src/renderer/**/*.{ts,tsx}'],
    ignores: ['src/renderer/src/lib/bridge.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        { selector: "MemberExpression[object.name='window'][property.name='thebooth']", message: BRIDGE_MESSAGE },
        { selector: "MemberExpression[object.name='window'][property.value='thebooth']", message: BRIDGE_MESSAGE },
        { selector: "VariableDeclarator[init.name='window'] > ObjectPattern > Property[key.name='thebooth']", message: BRIDGE_MESSAGE }
      ]
    }
  },
  {
    files: ['src/main/**/*.ts'],
    rules: restrict(
      { regex: RENDERER_REGEX, message: BACKEND_RENDERER_MESSAGE },
      { regex: PRELOAD_REGEX, message: MAIN_PRELOAD_MESSAGE }
    )
  },
  // 파일 이름 정리 정규식이 Windows 파일 이름 금지 문자인 제어 문자(U+0000–U+001F)를 직접 다룬다.
  { files: ['src/main/projectFile.ts'], rules: { 'no-control-regex': 'off' } },
  {
    files: ['src/preload/**/*.ts'],
    rules: restrict(
      { regex: RENDERER_REGEX, message: BACKEND_RENDERER_MESSAGE },
      { regex: MAIN_REGEX, message: MAIN_PRELOAD_MESSAGE }
    )
  },
  {
    files: ['src/shared/**/*.ts'],
    rules: restrict(
      { regex: NODE_REGEX, message: SHARED_MESSAGE },
      { regex: ELECTRON_REGEX, message: SHARED_MESSAGE },
      { regex: MAIN_REGEX, message: SHARED_MESSAGE },
      { regex: PRELOAD_REGEX, message: SHARED_MESSAGE },
      { regex: RENDERER_REGEX, message: SHARED_MESSAGE }
    )
  },
  {
    files: ['**/*.{ts,tsx,js,mjs}'],
    languageOptions: {
      globals: {
        console: 'readonly',
        process: 'readonly',
        setTimeout: 'readonly',
        clearTimeout: 'readonly',
        setInterval: 'readonly',
        clearInterval: 'readonly',
        URL: 'readonly',
        fetch: 'readonly',
        AbortSignal: 'readonly',
        EventSource: 'readonly',
        MessageEvent: 'readonly',
        File: 'readonly',
        window: 'readonly',
        document: 'readonly'
      }
    }
  }
)
