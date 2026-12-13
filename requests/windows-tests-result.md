# 결과: 윈도우 테스트 재실행·두 칸 내보내기 시간 (fix/windows-tests 16db184)

## 요약

| 항목 | 결과 |
|---|---|
| pytest | `892 passed, 22 skipped, 2 warnings in 237.76s` (실패 0) |
| vitest | `Tests  2 failed \| 1318 passed \| 7 skipped (1327)` |
| cp949 디코드 오류 | 없음 |
| 두 칸 내보내기 | 104초대 → 73~75초, 모두 6474프레임 |

## 환경

- Windows 10 Home 19045, Ryzen 7 5800X, 32GB, RTX 4070 Ti, 설치 앱 실행 환경 cu132
- 화면: 주 모니터 2560×1440, 배율 100%(AppliedDPI 96). 보조 모니터 1080×1920(세로).
- 개발자 모드: 꺼짐
- `PYTHONUTF8`, `PYTHONIOENCODING` 없이 실행했다.

## 1. pytest

- 전부 통과했다.
- 참고로 `fonts.advances` 확인 명령의 출력은 `[True, True, True]`이다.
- 경고 2건은 라이브러리 쪽 경고다: stable_whisper의 SyntaxWarning, torch.stft의 window 미지정 UserWarning.

## 2. vitest 실패 2건

### `tests/uiRender.test.ts` > 시작 화면 최근 목록을 그리고 없는 파일은 흐리게 보이며 목록에서 뺄 수 있다

- 오류 첫 줄은 `Error: Command failed: ...\electron.exe ...\tests\fixtures\uiRender.mjs http://127.0.0.1:<port>/tests/fixtures/uiRender.html 720`이다. stdout과 stderr 모두 비어 있다.
  - 임시로 출력을 늘려 보니 `code=4294967295`(-1)였고, 시작 0.5초 안에 끝났다.
  - `ELECTRON_ENABLE_LOGGING=1`을 줘도 아무것도 찍히지 않았다.
- **원인(재현됨)**: 윈도우의 Electron 45.3.1은 URL 모양의 인자(`http://…`, `data:…`) **뒤에** 인자가 하나라도 더 오면, 앱 코드를 실행하기 전에 종료 코드 -1로 조용히 끝난다.
  - 테스트는 `<fixture> <URL> <width>` 순서로 넘긴다.
- 최소 재현은 `import { app } from 'electron'; console.log('start')`만 있는 스크립트로 했다.

  | 넘긴 인자 | 결과 |
  |---|---|
  | `[]`, `['720']`, `['abc','720']` | 정상 |
  | `['http://127.0.0.1:1/x.html']` | 정상 |
  | `['720','http://127.0.0.1:1/x.html']` | 정상 (URL이 마지막) |
  | `['--','http://127.0.0.1:1/x.html','720']` | 정상 |
  | `['http://127.0.0.1:1/x.html','720']` | 약 27ms 만에 code -1, 출력 없음 |
  | `['http://…/a.html','abc']`, `['data:text/html,hi','720']` | 같음 |

- 폭을 URL 앞에 두거나, 환경 변수로 넘기거나, `--` 뒤에 두면 될 것 같다. 이렇게 고친 테스트는 돌려 보지 않았다.

### `tests/editorDom.test.ts` > Electron에서 좁은 창의 배치와 실제 포인터 끌기를 확인한다

- **오류 첫 줄**: 전체 실행에서는 `Command failed`였다. 40970ms가 걸렸으니 40초 제한에 걸린 것으로 보이고, stdout은 비어 있다.
- **단독 실행**(`vitest run tests/editorDom.test.ts`)에서는 15초 만에 아래 오류로 끝났다(`code=1`). 세 번 돌려 세 번 같았다.

  ```text
  Error: 인스펙터 경계 높이를 찾지 못했습니다.
      at file:///H:/code/thebooth/app/tests/fixtures/editorDom.mjs:34:89
  ```

- `화면이 준비되지 않았습니다(창 W×H)` 줄은 나오지 않았다. 그 아래에는 Electron의 `console-message` deprecated 경고, CSP 경고, React DevTools 안내, `src` 빈 문자열 경고만 있었다.
- **임시 로그로 본 것**(커밋하지 않고 되돌림):
  - **창 크기는 요청대로 바뀐다**: `setContentSize` 뒤 `getContentSize()`, `innerWidth×innerHeight`가 매번 요청값과 같았고 `devicePixelRatio`는 1이었다. 창이 화면보다 커서 줄어든 경우는 없다.
  - **1100 폭 탐색**: 624~691에서는 `editorProbe` false, 692에서 true여서 high=692가 나왔다.
  - **1400 폭 탐색**: 700~702 false, 703~730 true였다. 그 뒤 `editorMixerGrow(tight)`를 실행했다.
  - **다시 1100×692로 돌아오면** `editorProbe(692)`가 false다. 693, 694, 696, 700, 708 모두 300ms씩 기다려도 false였다.
  - **그때 화면 상태**: `editor-monitor-stage` 없음, '줄 시작(첫 글자)' 라벨 없음, 열린 dialog 없음. 본문에는 상단 바, 믹서, 타임라인, 블록 목록만 있다. 미리보기와 인스펙터가 없는 좁은 배치에 머문 채, 높이를 708까지 키워도 돌아오지 않는다.
  - 즉 처음 1100 폭 탐색에서는 692에서 미리보기와 인스펙터가 나오는데, 1400 폭과 `editorMixerGrow`를 거친 뒤에는 같은 크기에서 안 나온다. 화면 크기나 배율보다는 이전 배치 상태가 남는 문제로 보인다.

## 3. 링크·skip

- 개발자 모드가 꺼져 있어 skip이 생긴다. pytest는 22건, vitest는 7건 skip됐다.
- 링크 관련 실패는 없다.

## 4. 두 칸 내보내기 시간

이 브랜치로 만든 설치 파일 `thebooth-0.5.0-win-x64.exe`(134.5MB)를 설치해서 쟀다. 곡(215.8초)과 설정은 지난번과 같다: 1920×1080, 원본 영상, 어두운 박스 60%, 루비, 카운트다운.

| 조합 | 시간 | 지난번 | 프레임 | 크기 |
|---|---|---|---|---|
| Radar + Pitch Bars | 74.6초 | 104.4초 | 6474 | 27.5MB |
| Graph + Heatmap | 75.0초 | 104.9초 | 6474 | 33.4MB |
| Melody Trail + Note Highway | 73.0초 | 103.3초 | 6474 | 25.2MB |
| 비주얼라이저 없음 | 42.9초 | 42.4초 | 6474 | 22.5MB |
| Radar만 | 50.2초 | 49.6초 | 6474 | 24.5MB |

- 두 칸 조합은 약 29% 빨라졌다. 한 칸만 켜거나 아무것도 안 켠 경우는 그대로다.
- 다섯 개 모두 길이 215.73초다.
- 두 칸 조합 세 개는 90초 지점 프레임을 떠 봤다. 네모 칸과 아래 칸이 모두 제자리에 그려졌고, 빈 곳을 빼고 보낸 탓에 깨지거나 비는 부분은 없었다.
