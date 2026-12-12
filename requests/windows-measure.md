# Windows 측정 요청: 비주얼라이저 실시간 그리기(레이더) 미리보기·내보내기

브랜치 `feat/visualizer-live-export`는 비주얼라이저 **Radar**를 Python(skia)이 아니라 앱 화면(TS Canvas)에서 그린다.

- **편집기 미리보기**: 미리 만든 영상을 틀지 않고 재생 시각에 맞춰 화면에서 바로 그린다.
- **MP4 내보내기**: 처리 엔진이 프레임을 요청하면 앱이 백그라운드 Worker에서 같은 그리기 코드로 프레임을 그려 보낸다. 처리 엔진은 받은 프레임을 최종 ffmpeg에 바로 넣는다. 레이어 영상을 따로 만들지 않는다.
- **적용 조건**: 화면 탭에서 고른 칸이 모두 앱에서 그릴 수 있는 스타일일 때만 이 경로를 쓴다. 지금은 **정사각형 칸 Radar + 넓은 칸 끔** 조합 하나다. 다른 조합(예: Radar + 막대)은 예전처럼 Python이 그린다.

맥에서는 확인을 마쳤다. Windows에서 아래 네 가지를 재 주면 된다. 통과 기준은 맨 아래에 있다.

음원·결과물(mp3·mp4·wav 등)은 커밋하지 않는다. 결과에는 곡 제목·가사·파일 이름을 적지 말고 곡 길이만 적는다.

## 1. 준비

[`docs/windows-handover.md`](../docs/windows-handover.md)의 1절 준비물(Git, Node.js 24, corepack, uv)과 3절 모델이 이미 있다고 본다. 측정에는 `ffmpeg-windows-x64` 모델과 만들기를 마친 곡 하나(2~4분, 가사 정렬까지 끝난 곡)가 필요하다.

비교가 공정하도록 **두 브랜치 모두 개발 모드(`pnpm dev`)로 실행**한다. 개발 모드에서만 메뉴 **보기 → 개발자 도구**가 열린다.

PowerShell에서 레포를 받고 브랜치로 바꾼다.

```powershell
git clone https://github.com/thewronghand/thebooth.git
cd thebooth
git fetch origin
git switch feat/visualizer-live-export
```

이미 받아 둔 레포라면 `git fetch origin` 뒤에 `git switch feat/visualizer-live-export`와 `git pull --ff-only`를 한다.

실행할 때마다(브랜치를 바꾼 뒤에도) 레포 루트에서 아래를 차례로 실행한다.

```powershell
uv sync --frozen
cd app
corepack enable
pnpm install --frozen-lockfile
pnpm dev
```

창을 닫으면 앱과 처리 엔진이 함께 끝난다. 다른 브랜치로 바꿀 때는 창을 닫고 `git switch <브랜치>` 뒤에 위 명령을 다시 실행한다.

## 2. 측정 항목

모든 측정에서 화면 탭 설정은 같게 둔다.

- 해상도 1920×1080
- 배경·자막 박스는 평소 값 그대로(두 브랜치에서 같게)
- 정사각형 칸 **Radar**, 넓은 칸 **끔** → **적용**

### (1) 편집기 미리보기가 끊기지 않는지 — 이 브랜치

1. 곡을 열고 화면 탭에서 위 설정을 적용한다. 모니터 왼쪽 아래에 레이더가 보여야 한다.
2. **보기 → 개발자 도구**를 열고 Console 탭에 아래 코드를 붙여 넣어 실행한다. 30초 동안 측정한 뒤 결과 표를 출력한다.

   ```js
   (() => {
     const draws = []; const gaps = []; let last = performance.now(); let running = true
     const original = HTMLCanvasElement.prototype.getContext
     HTMLCanvasElement.prototype.getContext = function (...args) {
       if (this.dataset.testid === 'editor-monitor-visualizer') {
         const start = performance.now()
         queueMicrotask(() => draws.push(performance.now() - start))
       }
       return original.apply(this, args)
     }
     const tick = (now) => { gaps.push(now - last); last = now; if (running) requestAnimationFrame(tick) }
     requestAnimationFrame(tick)
     setTimeout(() => {
       running = false
       HTMLCanvasElement.prototype.getContext = original
       const pick = (list, q) => { const s = [...list].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))].toFixed(2) : '-' }
       console.table({
         '그리기(ms)': { 표본: draws.length, p50: pick(draws, 0.5), p99: pick(draws, 0.99), 최대: pick(draws, 1) },
         '화면 프레임 간격(ms)': { 표본: gaps.length, p50: pick(gaps, 0.5), p99: pick(gaps, 0.99), 최대: pick(gaps, 1), '50ms 넘은 횟수': gaps.filter((g) => g > 50).length }
       })
     }, 30000)
     console.log('30초 측정 시작')
   })()
   ```

3. 실행 직후 30초 동안 이렇게 한다.
   - 재생(스페이스)한다.
   - 타임라인이나 재생 위치 막대로 앞뒤로 3~4번 크게 탐색한다(재생 중에 탐색).
   - 한 번은 일시 정지한 상태로 탐색한다.
4. 결과 표 두 줄을 그대로 옮겨 적는다. `그리기(ms)`는 레이더 캔버스를 그리기 시작한 때부터 그 화면 프레임의 작업이 끝날 때까지라서, 같은 프레임의 다른 작업이 섞인 **상한값**이다. 기준(4ms)을 넘으면 Performance 탭 기록으로 실제 그리기 몫을 확인해 주면 좋다.
5. 눈으로 본 것도 적는다: 레이더 바늘·글자가 소리와 맞는지, 탐색 직후 빈 화면이나 멈춤이 있는지.
6. 가능하면 전체 화면(모니터 위에 마우스를 올리면 나오는 전체 화면 버튼)에서도 한 번 더 잰다.

### (2) 1080p MP4 내보내기 시간 — 이 브랜치와 main 비교

같은 곡·같은 설정으로 세 가지를 잰다. A와 B가 핵심 비교다. C는 이 브랜치에서도 Python 경로가 그대로인지 보는 대조군이다.

| 기호 | 브랜치 | 화면 탭 조합 | 그리는 곳 |
|------|--------|--------------|-----------|
| A | `main` | Radar + 끔 | Python(예전 경로) |
| B | `feat/visualizer-live-export` | Radar + 끔 | 앱 화면(새 경로) |
| C | `feat/visualizer-live-export` | Radar + 막대(아무 넓은 칸 스타일) | Python |

각 조합의 측정 방법:

1. 화면 탭에서 조합을 적용한다.
2. 편집기 위쪽 내보내기 아이콘을 누르고 아래처럼 고른다.
   - 영상(MP4)만, 가사 포함, 키 1개(원키)
   - 멜로디 가이드 끔, MR 방식 스템
3. **내보내기**를 누르고 창을 열어 둔 채 기다린다.
4. 완료되면 창에 보이는 **요청 후 경과 시간**을 적는다. 창을 닫았으면 끝날 때 스톱워치로 잰다.
5. 조합마다 2번 잰다. 첫 번째는 분리 결과 캐시를 데우는 몫이 섞일 수 있으니 두 번째 값을 기준으로 한다.
   - 같은 이름 파일이 있으면 뒤에 번호가 붙으니 지우지 않아도 된다.

A를 잴 때는 `git switch main` 뒤에 1절 실행 명령을 다시 실행한다. B·C는 이 브랜치로 돌아와서 잰다.

### (3) 취소·편집기 떠나기 — 이 브랜치, Radar + 끔

1. **취소**: 내보내기를 시작하고 진행률이 10~30%일 때 진행 창의 취소(X) 버튼을 누른다.
   - 몇 초 안에 "취소됨" 상태가 되는지 본다.
   - 작업 관리자(세부 정보 탭)에 `ffmpeg.exe`가 남지 않는지 본다.
   - `%LOCALAPPDATA%\thebooth\Cache\exports` 안에 `.thebooth-export-`로 시작하는 폴더가 남지 않는지 본다.
   - 저장 폴더에 mp4가 생기지 않았는지 본다. `.ass`는 취소 전에 완성되어 남는 것이 기존 동작이다.
2. **떠나기**: 내보내기를 시작하고 진행률이 10~30%일 때 **파일 → 닫기**(Ctrl+W)로 시작 화면으로 나간다.
   - 저장 확인이 뜨면 저장하지 않음을 고른다.
   - 1분쯤 기다린 뒤 같은 곡을 다시 연다.
   - 내보내기 아이콘을 눌러 "내보내기 완료"인지 보고, 저장 폴더에 mp4가 있는지 본다.
3. **창 닫기**: 내보내기 도중에 앱 창 자체를 닫는다.
   - 다시 켰을 때 `ffmpeg.exe`와 임시 폴더가 남지 않았는지 본다.
   - 이때는 내보내기가 실패나 취소로 끝나는 것이 정상이다.

4. **내보내기 중 편집기 반응**: B를 내보내는 동안(진행 창을 닫고) 편집기에서 재생·탐색·블록 선택·가사 탭 전환을 해 본다.
   - 눈에 띄게 굼뜨거나 멈추는 조작이 있으면 적는다.
   - 가능하면 이 상태에서 (1)의 콘솔 측정을 한 번 더 돌려 결과 표를 적는다.

### (4) 결과 영상 — B와 A 비교

(2)에서 만든 A와 B의 mp4를 플레이어로 열어 본다.

- 레이더가 예전(A)과 같은 자리·크기로 보이는지
- 시작·끝에서 나타나고 사라지는 시점이 같은지
- 바늘이 노래와 맞는지
- 자막이 레이더 위에 그려지는지
- 영상 길이가 둘이 같은지(파일 속성 → 자세히 → 길이)

같은 시점(예: 30초, 1분 30초) 화면을 캡처해 비교해 보면 좋다. 캡처는 커밋하지 않는다.

### (5) 권장: 설치본에서 한 번

개발 모드와 설치본은 화면 주소(`app://`)가 다르다. 시간이 되면 이 브랜치로 `pnpm dist:win` 설치 파일을 만들어 설치한 뒤, Radar + 끔 1080p 내보내기가 끝까지 되는지만 확인한다. 맥에서는 패키징한 앱으로 확인했다.

## 3. 통과 기준

| 항목 | 기준 |
|------|------|
| (1) 미리보기 | 재생·탐색 중 끊김 없음, **그리기 p99 4ms 미만** |
| (2) 내보내기 | B가 **약 50초보다 느리지 않음**(참고로 A와 C도 적는다) |
| (3) 취소·떠나기·반응 | 취소 후 고아 `ffmpeg.exe`·임시 폴더 없음, 편집기를 떠나도 내보내기가 끝까지 감, 내보내기 중 편집기 조작이 멈추지 않음 |
| (4) 결과 영상 | 레이더 자리·크기·시점이 A와 같고 길이가 같음 |

## 4. 결과 전달

결과는 `requests/windows-measure-result.md`로 이 브랜치(`feat/visualizer-live-export`)에 커밋하고 push해 주세요. push 권한이 없으면 파일을 그대로 전달해 주세요.

결과 파일에 적을 것:

- 환경: Windows 버전, CPU, GPU, 메모리, 실행 환경 빌드(`cpu`/`cu132`), 곡 길이
- 각 브랜치의 기준 커밋(`git log -1 --format=%h`)
- (1) 콘솔 결과 표 두 줄(창 크기·전체 화면 각각), 눈으로 본 것
- (2) A·B·C 각 2회 시간
- (3)·(4) 항목별 결과(된다/안 된다와 상황)
- 실패나 오류가 있으면 화면 문구를 그대로 옮기고, 처리 엔진 오류는 개발 모드 PowerShell 창에 찍힌 줄도 붙인다(경로 속 사용자 이름은 지운다).
