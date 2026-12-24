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

const EFFECT_HOOKS = ['useEffect', 'useLayoutEffect', 'useInsertionEffect']
const WRAPPERS = ['useAbortableEffect', 'useApplyEffect', 'useReleaseEffect']
const NOTIFY_WRAPPER = 'CallExpression[callee.name=/^(useAbortableEffect|useApplyEffect)$/]'
const NOTIFY_CALL = "CallExpression:matches([callee.name=/^on[A-Z]/], [callee.object.name='props'][callee.property.name=/^on[A-Z]/], [callee.expression.name=/^on[A-Z]/], [callee.expression.object.name='props'][callee.expression.property.name=/^on[A-Z]/])"
const NOTIFY_RESULT = 'MemberExpression[property.name=/^(then|catch|finally)$/]'

const restrict = (...patterns) => ({ 'no-restricted-imports': ['error', { patterns }] })

const EFFECT_MESSAGE = '에이전트가 베끼는 코드베이스라 판단이 필요한 effect API는 src/renderer/src/hooks/ 래퍼에만 둔다. 파생 값은 렌더 중 계산·useMemo, 사용자 행동은 이벤트 핸들러, prop 따라 초기화는 key나 렌더 중 이전 값 비교, 외부 저장소는 useSyncExternalStore, DOM 준비는 ref 콜백, 진짜 외부 동기화는 hooks/ 래퍼를 쓴다.'
const WRAPPER_IMPORT_MESSAGE = 'effect 래퍼는 이름 그대로 import한다. 별칭·네임스페이스로 부르면 래퍼 콜백 검사(lint-effect-wrappers·exhaustive-deps·부모 알림 규칙)가 그 호출을 보지 못한다.'
const RENDERER_NODE_MESSAGE = 'renderer는 sandbox·nodeIntegration off라 Node·Electron 모듈이 없어 번들이 깨지거나 실행 시 실패한다. 프로세스 기능은 @/lib/bridge의 bridge()로 IPC를 거쳐 쓴다.'
const RENDERER_MAIN_MESSAGE = 'renderer가 main·preload 코드를 끌어오면 Node 의존이 UI 번들에 섞여 깨진다. 공용 타입·로직은 @shared/로, 프로세스 기능은 @/lib/bridge의 bridge()로 쓴다.'
const BACKEND_RENDERER_MESSAGE = 'main·preload가 renderer 코드를 끌어오면 React·DOM 의존이 Node 프로세스에 섞인다. 양쪽이 쓰는 타입·로직은 @shared/로 옮겨 쓴다.'
const MAIN_PRELOAD_MESSAGE = 'main과 preload는 다른 프로세스·번들이라 서로 import하면 한쪽 코드가 다른 쪽에 복제되어 실행된다. 공용 타입·IPC 정의는 @shared/로 옮겨 쓴다.'
const SHARED_MESSAGE = 'shared는 main·preload·renderer가 함께 쓰므로 특정 프로세스 의존이 섞이면 다른 쪽 번들이 깨진다. 순수 타입·로직만 두고, 프로세스 전용 코드는 해당 프로세스 폴더에 둔다.'
const EFFECT_SIGNAL_MESSAGE = 'useAbortableEffect는 signal을 실제로 쓰는 작업(비동기 응답 버리기, 구독·리스너 해제)에만 쓴다. 매개변수 없는 콜백은 이름만 바꾼 useEffect다. 부모에 알리기는 상태를 바꾸는 그 핸들러에서 호출하고, 값에서 나오는 것은 렌더 중에 계산하거나 상태를 끌어올린다.'
const EFFECT_NOTIFY_MESSAGE = 'useApplyEffect·useAbortableEffect 콜백에서 부모 알림(on… prop)을 동기로 부르면 이름만 바꾼 useEffect다. 알림은 상태를 바꾸는 그 핸들러에서 부른다. 외부 작업을 시작하고 결과를 이어 받는 호출(onX().then·catch·finally(…))은 허용한다.'
const BRIDGE_MESSAGE = 'window.thebooth를 직접 읽으면 브리지 교체(테스트 stub)·검사 지점이 흩어진다. @/lib/bridge의 bridge()로 접근한다.'
const TIMER_MESSAGE = '타이머는 정리(abort·stop)가 보장되는 @/lib/scheduler 한 통로로만 쓴다. 렌더 뒤 작업은 렌더 중 계산으로, effect 안 예약은 scheduler에 그 effect의 signal을 넘겨서, 핸들러에서 시작한 예약은 scheduler가 돌려준 stop으로 멈추고, 화면 주기 갱신(경과 시간 등)은 @/hooks/useInterval을 쓴다.'
const COMMENT_MESSAGE = '주석은 강제되지 않고 금방 낡으며, 규칙을 안 지킨 이유를 적는 통로가 된다. 코드·이름·타입·테스트로 말한다. 외부 제약(라이브러리·Electron/Chromium·OS·파일 포맷·프로토콜·라이선스)만 `// 외부 제약:`으로 남긴다. 규칙 우회의 이유를 주석으로 쓰지 않는다.'
const EXTERNAL_CONSTRAINT = '외부 제약:'
const NODE_SHEBANG = /^\/usr\/bin\/env node$/
const commentPolicy = {
  rules: {
    'external-constraint-only': {
      meta: { type: 'problem', schema: [], messages: { comment: COMMENT_MESSAGE } },
      create: (context) => ({
        Program() {
          for (const comment of context.sourceCode.getAllComments()) {
            const allowed = comment.type === 'Shebang' ? NODE_SHEBANG.test(comment.value) : comment.value.trim().startsWith(EXTERNAL_CONSTRAINT)
            if (!allowed) context.report({ loc: comment.loc, messageId: 'comment' })
          }
        }
      })
    }
  }
}
const RENDERER_IMPORTS = [
  { regex: NODE_REGEX, message: RENDERER_NODE_MESSAGE },
  { regex: ELECTRON_REGEX, message: RENDERER_NODE_MESSAGE },
  { regex: MAIN_REGEX, message: RENDERER_MAIN_MESSAGE },
  { regex: PRELOAD_REGEX, message: RENDERER_MAIN_MESSAGE }
]

const RENDERER_FILES = 'src/renderer/**/*.{ts,tsx}'
const HOOKS_FILES = 'src/renderer/src/hooks/**/*.{ts,tsx}'
const SCHEDULER_FILE = 'src/renderer/src/lib/scheduler.ts'
const BRIDGE_FILE = 'src/renderer/src/lib/bridge.ts'
const TIMERS = ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback', 'queueMicrotask']
const EFFECT_IMPORT = { name: 'react', importNames: EFFECT_HOOKS, message: EFFECT_MESSAGE }
const EFFECT_PROPERTIES = EFFECT_HOOKS.map((property) => ({ property, message: EFFECT_MESSAGE }))
const TIMER_GLOBALS = TIMERS.map((name) => ({ name, message: TIMER_MESSAGE }))
const TIMER_OBJECTS = ['window', 'globalThis', 'self', 'top', 'parent', 'frames']
const TIMER_PROPERTIES = TIMER_OBJECTS.flatMap((object) => TIMERS.map((property) => ({ object, property, message: TIMER_MESSAGE })))
const TIMER_NAME = `/^(${TIMERS.join('|')})$/`
const TIMER_OBJECT_NAME = `/^(${TIMER_OBJECTS.join('|')})$/`
const TIMER_SYNTAX = [
  { selector: `MemberExpression[object.type='MemberExpression'][object.property.name=${TIMER_OBJECT_NAME}][property.name=${TIMER_NAME}]`, message: TIMER_MESSAGE },
  { selector: `VariableDeclarator[init.type='MemberExpression'][init.property.name=${TIMER_OBJECT_NAME}] > ObjectPattern > Property[key.name=${TIMER_NAME}]`, message: TIMER_MESSAGE }
]
const BRIDGE_SYNTAX = [
  { selector: "MemberExpression[object.name='window'][property.name='thebooth']", message: BRIDGE_MESSAGE },
  { selector: "MemberExpression[object.name='window'][property.value='thebooth']", message: BRIDGE_MESSAGE },
  { selector: "VariableDeclarator[init.name='window'] > ObjectPattern > Property[key.name='thebooth']", message: BRIDGE_MESSAGE }
]
const WRAPPER_SYNTAX = [
  { selector: "CallExpression[callee.name='useAbortableEffect'] > :function.arguments:first-child[params.length=0]", message: EFFECT_SIGNAL_MESSAGE },
  { selector: `${NOTIFY_WRAPPER} > :function ${NOTIFY_CALL}:not(${NOTIFY_WRAPPER} > :function :function ${NOTIFY_CALL}):not(${NOTIFY_RESULT} > ${NOTIFY_CALL})`, message: EFFECT_NOTIFY_MESSAGE },
  ...WRAPPERS.map((name) => ({ selector: `ImportSpecifier[imported.name='${name}'][local.name!='${name}']`, message: WRAPPER_IMPORT_MESSAGE })),
  { selector: `ImportDeclaration[source.value=/(${WRAPPERS.join('|')})$/] > ImportNamespaceSpecifier`, message: WRAPPER_IMPORT_MESSAGE }
]
const NATIVE_UI = {
  button: 'Button(아이콘만이면 IconAction, 글자 링크면 appearance="link", 모양 없는 조작부면 UnstyledButton)',
  input: 'Input·DecimalInput·Checkbox·Switch·Radio·Slider',
  select: 'Select·MultiSelect',
  option: 'Select의 options',
  optgroup: 'Select의 options',
  datalist: 'Select searchable',
  textarea: 'Textarea',
  progress: 'Progress(@/components/ProgressBar)',
  meter: 'Progress',
  dialog: 'Modal·Drawer·ActionToast',
  details: 'Collapsible + Button',
  summary: 'Collapsible + Button',
  a: 'Button as="a"'
}
const NATIVE_UI_MESSAGE = (tag) => `<${tag}>는 OS·브라우저 기본 모양과 동작이 나와 앱 UI가 섞인다. @thewrong/ui 부품을 쓴다: ${NATIVE_UI[tag]}. 맞는 부품이 없으면 @thewrong/ui에 먼저 추가한다.`
const HEADING_TITLE = ['Modal', 'Drawer', 'PhoneModal', 'PhonePage', 'FrameModal']
const TITLE_MESSAGE = 'title 속성은 OS 기본 툴팁(늦게 뜨고 모양이 다름)을 띄운다. @thewrong/ui Tooltip을 쓴다. 제목으로 쓰는 부품이면 HEADING_TITLE에 넣는다.'
const NATIVE_UI_SYNTAX = [
  ...Object.keys(NATIVE_UI).map((tag) => ({ selector: `JSXOpeningElement[name.name='${tag}']`, message: NATIVE_UI_MESSAGE(tag) })),
  { selector: `JSXOpeningElement[name.name!=/^(${HEADING_TITLE.join('|')})$/] > JSXAttribute[name.name='title']`, message: TITLE_MESSAGE }
]
// 외부 제약: flat config는 같은 규칙을 뒤 설정 객체가 통째로 덮는다.
const rendererRules = (owns = {}) => ({
  'no-restricted-imports': ['error', { patterns: RENDERER_IMPORTS, paths: owns.effects ? [] : [EFFECT_IMPORT] }],
  'no-restricted-properties': ['error', ...(owns.effects ? [] : EFFECT_PROPERTIES), ...(owns.timers ? [] : TIMER_PROPERTIES)],
  'no-restricted-globals': ['error', ...(owns.timers ? [] : TIMER_GLOBALS)],
  'no-restricted-syntax': ['error', ...(owns.bridge ? [] : BRIDGE_SYNTAX), ...(owns.timers ? [] : TIMER_SYNTAX), ...WRAPPER_SYNTAX, ...NATIVE_UI_SYNTAX]
})

export default tseslint.config(
  { ignores: ['node_modules/**', 'out/**', 'dist/**', 'build/**', 'coverage/**', 'android/**'] },
  { linterOptions: { noInlineConfig: true, reportUnusedDisableDirectives: 'error' } },
  { plugins: { policy: commentPolicy }, rules: { 'policy/external-constraint-only': 'error' } },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['src/renderer/src/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-hooks/exhaustive-deps': ['warn', { additionalHooks: '(useAbortableEffect|useReleaseEffect|useApplyEffect)' }]
    }
  },
  // 외부 제약: react-hooks/exhaustive-deps는 배열 리터럴이 아닌 deps를 검사하지 못한다.
  {
    files: ['src/renderer/src/hooks/useAbortableEffect.ts', 'src/renderer/src/hooks/useReleaseEffect.ts', 'src/renderer/src/hooks/useApplyEffect.ts'],
    rules: { 'react-hooks/exhaustive-deps': 'off' }
  },
  { files: [RENDERER_FILES], ignores: [HOOKS_FILES, SCHEDULER_FILE, BRIDGE_FILE], rules: rendererRules() },
  { files: [HOOKS_FILES], rules: rendererRules({ effects: true }) },
  { files: [SCHEDULER_FILE], rules: rendererRules({ timers: true }) },
  { files: [BRIDGE_FILE], rules: rendererRules({ bridge: true }) },
  {
    files: ['src/main/**/*.ts'],
    rules: restrict(
      { regex: RENDERER_REGEX, message: BACKEND_RENDERER_MESSAGE },
      { regex: PRELOAD_REGEX, message: MAIN_PRELOAD_MESSAGE }
    )
  },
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
    files: ['**/*.{ts,tsx,js,jsx,mjs}'],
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
