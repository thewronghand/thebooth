# Windows 실기 확인 결과 (1차)

기준: `chore/windows-check`(`origin/main` `b105934`에서 분기). 확인일 2026-11-18.
가사 영상(MP4) 내보내기와 메모리 측정은 아직 진행 전이다. 이어서 확인하면 이 문서에 덧붙인다.

## 환경

| 항목 | 값 |
|---|---|
| OS | Windows 10 Home 22H2 (10.0.19045), x64 |
| CPU / RAM | AMD Ryzen 7 5800X 8코어 / 32GB |
| GPU | NVIDIA GeForce RTX 4070 Ti 12GB |
| 드라이버 | 처음 581.42(CUDA 13.0) → 확인 중 621.24(CUDA UMD 13.5)로 업데이트 |
| 고른 빌드 | 처음 `cpu`(드라이버 13.0 < 13.2) → 수정 후 `cu132` |
| 도구 | Node 24.22(corepack 없음 → `npx pnpm@10.33.0` 사용), Git 2.38 |
| 사용자 폴더 | 한글 이름(비ASCII) — 경로 문제 없음 |

## 4-1. 설치·실행 환경

- [x] `pnpm install` / `pnpm dist:win`이 Windows에서 바로 성공. NSIS 설치 파일 생성·설치 정상.
- [x] 시작 메뉴 바로가기 생성, 실행 정상.
- [x] 실행 환경 구성 완료. `cpu` 약 40초, `cu132`로 재구성 약 3분 45초.
- [x] 처리 엔진 '준비됨', 모델 목록 표시. `app://` → `127.0.0.1` 사이드카 통신 정상.
- [x] 모델 받기 전부 완료: `htdemucs`, `rmvpe`, `melband-roformer`, `melband-roformer-karaoke`, `whisper-large-v3`, `ffmpeg-windows-x64`.
  - `ffmpeg-windows-x64` 첫 시도는 `CERTIFICATE_VERIFY_FAILED: unable to get issuer certificate`로 실패, 몇 분 뒤 재시도에서 성공(아래 발견 2).
- [x] `cu132`에서 `torch 2.15.0+cu132`, `cuda.is_available() == True`, 4070 Ti 연산 확인.
- [x] torchfcpe 로드 정상(`cpu`·`cu132` 모두). torchaudio는 두 빌드 모두 `2.11.1+cpu`지만 import·음높이 추출에 문제 없음.

## 4-2. 처리

- [x] CLI 만들기(`make --guide -k -2`, htdemucs, FCPE, `cpu`): mkv 영상 원본, 약 3분 50초 곡 → **128초**, 종료 코드 0.
  ffmpeg 소리 추출 → 분리 → 음표 615개 → MP3. 출력 320kbps·44.1kHz·스테레오, 피크 −1.0dBFS.
- [ ] 앱 만들기(분리·음표·정렬) — 분리·음표는 앱에서 완료 확인, 가사 정렬은 진행 전.
- [ ] 가사 영상 MP4·자막 글꼴·박스 폭 — 진행 전.
- [ ] 작업 취소 — 진행 전.
- [x] 앱 창을 닫으면 사이드카 `thebooth.exe`·`python.exe`가 남지 않음.
- [ ] (CUDA) 만들기 중 GPU 사용 — 진행 전.

## 4-3. 메모리

진행 전.

## 발견

### 1. [버그·수정함] 새 nvidia-smi 표기를 못 읽어 CUDA 빌드로 전환되지 않음

드라이버 621.24의 `nvidia-smi` 머리글이 바뀌었다.

```text
이전: | NVIDIA-SMI 581.42   Driver Version: 581.42   CUDA Version: 13.0     |
이후: | NVIDIA-SMI 621.24   KMD Version: 621.24      CUDA UMD Version: 13.5 |
```

`windowsVariant()`의 `/CUDA Version:\s*(\d+)\.(\d+)/`가 새 표기와 맞지 않아 판독 실패 → 이전 변형(`cpu`) 유지.
최신 드라이버 사용자는 CUDA 13.2 이상이어도 계속 CPU로 남는다.

- 수정: `app/src/main/runtimeConfig.ts` 정규식을 `/CUDA (?:UMD )?Version:\s*(\d+)\.(\d+)/i`로. 이전 표기도 그대로 읽는다. Windows 전용 경로라 macOS 동작 변화 없음.
- 테스트: `app/tests/runtimeConfig.test.ts`에 621.24 실제 머리글로 13.5 → `cu132`, 13.1 → `cpu` 추가.
- 실기: 재빌드·재설치 후 앱이 `uv sync --extra cu132`로 재구성하고 GPU 인식까지 확인.

### 2. [관찰] Python 다운로드의 SSL 실패 가능성

`models pull`은 `urllib`(OpenSSL)로 받는다. Windows에서 Python의 기본 신뢰 저장소는 OS 루트 저장소를 읽지만,
Windows는 루트 인증서를 처음 필요할 때 자동으로 받아오는(AutoRoot) 방식이라 아직 받아오지 않은 루트는 OpenSSL에서 검증 실패한다.
GitHub 릴리스 자산(`release-assets.githubusercontent.com`) 첫 요청에서 실패했고, 몇 분 뒤 같은 요청은 성공했다.
다른 PC에서도 첫 실행 때 재현될 수 있다. 대응 후보: `truststore`로 OS 검증(SChannel)을 쓰거나, 실패 문구에 "다시 시도"를 안내.
미수정.

### 3. [테스트 환경] `songBackground.test.ts` 1건 실패

`EPERM: operation not permitted, symlink` — Windows는 개발자 모드 또는 관리자 권한이 없으면 심볼릭 링크를 만들 수 없다.
제품 동작이 아니라 테스트 픽스처 문제. 그 외 `pnpm test` 257/258 통과, `typecheck`·`lint` 통과.
첫 전체 실행에서 `uiRender` 등 2건이 더 실패했으나 재실행에서 통과(부하에 따른 시간 초과로 보임).
대응 후보: Windows에서 symlink 생성 실패 시 해당 단계를 `skip`.

### 4. [참고] Claude 데스크탑(MSIX)에서 띄우면 AppData가 가상화됨

Windows용 Claude 데스크탑 앱 안에서 실행한 프로세스는 `%LOCALAPPDATA%` 쓰기가 `Packages\Claude_*\LocalCache`로 리디렉트된다.
이 상태에서 앱을 실행하면 uv가 만든 Python 정션이 실제 경로를 가리켜
`Missing expected target directory for Python minor version link`로 실행 환경 구성이 실패하고, 시작 메뉴 바로가기도 가상화 쪽에 생긴다.
**thebooth 버그 아님.** 탐색기(`explorer.exe`)로 설치 파일·앱을 실행하면 정상.

## 개선 제안 (사용 중 나온 것)

1. **곡 상세에서 가사 넣는 곳이 안 보임.** 상세에는 "가사 없음"만 있고, 가사는 내보내기 → 영상(MP4) → 가사 넣기 → 가사 편집에서만 넣을 수 있다.
   "가사 없음" 옆에 가사 편집으로 가는 버튼이나 안내가 있으면 좋겠다.
2. **자막 박스 미리보기.** 원본 영상(또는 배경 이미지)에서 프레임 하나를 따서 그 위에 실제 해상도·글꼴·박스 불투명도로 자막 블록을 얹어 보여준다.
   박스 폭이 macOS 기준 추정값이라 Windows 글꼴에서 렌더 전에 확인할 수단이 특히 필요하다.
3. **멜로디 가이드 음량 미리듣기.** 가이드 음량(dB)을 바꾸며 MR+가이드 몇 초 구간을 들어보고, 원곡(또는 가이드 없는 MR)과 번갈아 비교한다.
   가이드를 켜면 피크 정규화로 곡 전체가 작아지므로 비교 기준이 함께 있어야 한다.
4. (선택) MR 방식 '스템/빼기'에 한 줄 설명. 사용자 입장에서 '스템'이 무엇인지 바로 알기 어렵다.
5. **루비 확인 단계의 확정 UI** (`RubyPreview.tsx`, `LyricsEditor.tsx`). 지금은 블록마다 `appearance="link"` 작은 글씨
   "이 블록의 추정 확인 (n곳)"만 있어 버튼으로 보이지 않고, 블록이 많으면 하나씩 눌러야 한다.
   - 블록 카드 **우하단에 아이콘이 있는 '확정' 버튼**을 크게 둔다. 남은 추정 개수 같은 정보성 텍스트는 버튼 밖으로 뺀다.
   - 카드 **좌상단 체크박스**로 블록을 선택한다.
   - 목록 상단에 **"n개 선택됨"**, **전체 선택**, **선택한 블록 확정** 버튼.
   - **"추정대로 전부 확정"** 버튼(남은 추정이 있을 때만). 기존 "확인 필요만 보기" 필터와 함께 쓰면, 확인 필요한 것만 훑어본 뒤 한 번에 확정할 수 있다.
6. **분리 모델 맛보기.** 만들기 설정에서 곡의 n초 구간(예: 후렴 근처 15~20초, 구간 선택 가능)을 고른 모델로 분리해
   앱 안에서 MR(필요하면 보컬도) 재생한다. 여러 모델 결과를 같은 구간에서 번갈아 들으며 고를 수 있게 한다.
   - 설치되지 않은 모델은 맛보기 전에 받아야 하므로, 크기·예상 시간을 함께 보여준다.
   - 맛보기 결과는 본 만들기 캐시와 섞이지 않게 별도로 두거나, 같은 구간 결과로 재사용 여부를 정한다.
7. **모델 설명 보강.** 지금 설명(manifest `description`)은 구조명·제작자 위주라 고를 때 판단 근거가 부족하다.
   모델마다 다음을 사용자 말로 적는다.
   - 무엇을 남기고 무엇을 빼는지(예: karaoke는 코러스·백보컬을 MR에 남김)
   - 장단점(누설·잔향·음질 손실 경향)과 어울리는 곡 유형
   - 상대 속도(CPU/GPU 기준 대략)와 크기
   - 가이드·가사 정렬과의 궁합(예: 정렬에는 리드 보컬이 깨끗한 karaoke 권장)
   - htdemucs 설명이 영어 원문 그대로인 점도 정리.
