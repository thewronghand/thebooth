# Windows 설치·확인 핸드오버

Windows x64 데스크탑에서 thebooth를 처음 설치해 보고 동작을 확인하기 위한 문서다.
지금까지 앱은 macOS arm64에서만 실제로 돌려 봤다. Windows용 설치 파일은 맥에서 크로스 빌드만 해 봤고, 설치·실행은 한 번도 확인하지 않았다.

기준 커밋: `main` `6ea9ace` 이후(모델 메모리 해제 포함).

## 0. Claude 세션이 지킬 것

이 레포에는 프로젝트 규칙 파일(`CLAUDE.md`)이 들어 있지 않다(비공개 하네스 레포에서 따로 관리). Windows에서 이 문서로 작업하는 Claude 세션은 아래를 따른다.

- **언어**: 사용자에게 보이는 글은 모두 한국어 존댓말로 쓴다. 코드 주석·커밋 메시지도 한국어다. 질문은 선택형 질문 도구 대신 텍스트로 한다(도구 화면에서 한글이 깨진 적이 있다).
- **승인**: 커밋·머지·푸시는 사용자가 승인한 뒤에만 한다. 작업 브랜치 커밋도 마찬가지다.
- **브랜치**: `main`에서 직접 작업하지 않는다. `origin/main`에서 `chore/windows-check` 같은 브랜치를 따서 작업한다.
- **커밋 메시지**: 한국어 제목 한 줄만 쓴다. 본문과 `Co-Authored-By` 같은 트레일러는 넣지 않는다.
- **음원·가사**: 음원·결과물(mp3·mp4·wav 등)은 커밋하지 않는다(`.gitignore`에도 막혀 있다). 사용자 음원·가사의 내용(가사 문장, 곡 제목, 파일 이름)은 코드·테스트·로그·보고에 옮기지 않는다. 처리는 이 PC 안에서만 한다.
- **검증**: 명령 성공 여부는 종료 코드로 판단한다(PowerShell `cmd; "EXIT=$LASTEXITCODE"`). 출력이 비었거나 마지막 줄만 보고 통과로 판단하지 않는다.
- **고칠 때**: 확인하다 막혀 코드를 고쳐야 하면, 원인과 수정안을 먼저 사용자에게 설명하고 동의를 받는다. Windows 전용 문제를 고치다가 macOS 동작을 바꾸지 않는다(바뀌면 before/after를 그대로 알린다).
- **결과 남기기**: 6절 보고 내용을 작업 브랜치의 `docs/windows-results.md`에 쓴다. 사용자 승인을 받아 그 브랜치를 푸시하면 맥 쪽 세션이 읽어 이어 간다. 원격 `main`에는 직접 머지하지 않는다.

## 1. 준비물

- Windows 10(1803 이상) 또는 11, x64. 디스크 여유 20GB 이상(실행 환경 수 GB + 모델 약 6GB + 캐시).
- [Git](https://git-scm.com/download/win)
- [Node.js](https://nodejs.org/) 24 LTS. pnpm은 Node에 들어 있는 corepack으로 켠다(레포가 `pnpm@10.33.0`을 고정).
- (CLI로 진단할 때만) [uv](https://docs.astral.sh/uv/getting-started/installation/): PowerShell에서 `powershell -ExecutionPolicy ByPass -c "irm https://astral.sh/uv/install.ps1 | iex"`
- (선택) NVIDIA GPU. 드라이버가 CUDA 13.2 이상을 지원하면(`nvidia-smi` 오른쪽 위 `CUDA Version`) 앱이 CUDA 빌드 torch(`cu132`)를 받고, 아니면 CPU 빌드를 받는다.

레포는 비공개(`thewronghand/thebooth`)다. 이 PC에서 GitHub에 로그인돼 있어야 clone할 수 있다(`gh auth login` 또는 SSH 키).

## 2. 설치 파일 만들기

PowerShell에서:

```powershell
git clone https://github.com/thewronghand/thebooth.git
cd thebooth\app
corepack enable
pnpm install
pnpm dist:win
```

- `dist:win`은 Windows용 uv 0.13.7을 받아 SHA-256을 확인한 뒤 함께 넣는다(압축 해제에 Windows 내장 `tar`를 쓴다).
- 결과물: `app\dist\thebooth-0.1.0-win-x64.exe`(NSIS 설치 파일, 사용자 단위 설치라 관리자 권한 불필요).
- 서명하지 않은 설치 파일이라 SmartScreen이 막으면 "추가 정보 → 실행"을 누른다.

## 3. 설치와 첫 실행

1. `thebooth-0.1.0-win-x64.exe`를 실행해 설치한다.
2. 앱을 열면 **준비** 화면에서 실행 환경을 자동으로 구성한다(Python 3.12와 패키지를 `%LOCALAPPDATA%\thebooth\runtime`에 설치). CPU 빌드는 수백 MB~1GB, CUDA 빌드는 수 GB를 받는다. 3분 넘게 진행이 없으면 정지 안내가 뜨고, 취소 후 다시 시도할 수 있다.
3. 준비 화면에서 모델을 받는다. 확인에 필요한 것:
   - `melband-roformer`(913MB) — 분리
   - `whisper-large-v3`(3.09GB) — 가사 정렬
   - `ffmpeg-windows-x64`(115MB) — 영상
   - 필요하면 `htdemucs`(84MB), `rmvpe`(181MB), `melband-roformer-karaoke`(1.7GB)
4. 곡 목록에서 **추가**로 음원을 넣고 편집기 만들기 창에서 가사를 넣어 만든다. 목록 또는 편집기의 내보내기 아이콘에서 영상(MP4)을 선택하고 가사 포함으로 내보낸다.

### 저장 위치 (Windows)

| 용도 | 경로 |
|------|------|
| 모델 | `%LOCALAPPDATA%\thebooth\models` |
| 곡 보관함 | `%LOCALAPPDATA%\thebooth\songs` |
| 캐시(분리 결과 등, 지워도 됨) | `%LOCALAPPDATA%\thebooth\Cache` |
| 가사 정렬 기록 | `%LOCALAPPDATA%\thebooth\Logs\align` |
| 앱 실행 환경 | `%LOCALAPPDATA%\thebooth\runtime` |

## 4. 확인할 것

음원·가사는 저작권이 있으니 결과 보고에 파일을 붙이지 말고, 곡 길이 정도만 적는다.

### 4-1. 설치·실행 환경
- [ ] 설치 파일이 설치되고 시작 메뉴에서 열린다.
- [ ] 실행 환경 구성이 끝까지 간다. 어떤 빌드가 골라졌는지(`cpu`/`cu132`) 기록한다.
- [ ] 처리 엔진이 '준비'가 되고 모델 목록이 보인다. 앱 화면(`app://`)이 로컬 사이드카(`http://127.0.0.1`)에 막히지 않는다.
- [ ] 모델 받기가 끝난다(특히 `ffmpeg-windows-x64`).

### 4-2. 처리
- [ ] 만들기가 끝까지 간다: 분리 → 음높이(FCPE) → 가사 정렬. 걸린 시간을 적는다.
  - 알려진 위험: torchfcpe가 끌어오는 torchaudio(2.11.1, PyPI)와 torch(2.15.0)가 다른 빌드라 음높이 단계에서 네이티브 모듈 로드가 실패할 수 있다. 실패하면 오류 문구를 그대로 적는다.
- [ ] 가사 영상 MP4가 나오고 자막이 보인다(Windows ffmpeg + libass). 한국어·일본어 자막 글꼴(Malgun Gothic·Yu Gothic)이 깨지지 않는지, 자막 뒤 박스 폭이 글자와 맞는지 본다(박스 폭은 macOS 기준 추정값).
- [ ] MP3도 내보내진다.
- [ ] 작업 취소가 된다(분리 중에 취소 → 현재 단계가 끝나면 멈춤).
- [ ] 앱을 닫으면 `python.exe`가 남지 않는다(작업 관리자 → 세부 정보).
- [ ] (CUDA일 때) 만들기 중 `nvidia-smi`에 GPU 사용이 보인다.

### 4-3. 메모리 (이번 수정 확인)
macOS에서 만들기를 연달아 하면 메모리가 작업마다 쌓여 18GB까지 갔다. `6ea9ace`에서 단계가 끝날 때 모델 메모리를 돌려주도록 고쳤다(macOS 실측: 두 번째 만들기 최대 18.0GB → 9.6GB, 끝난 뒤 15.8GB → 1.2GB). Windows에서 같은 효과가 나는지 본다.

1. 작업 관리자 → 세부 정보 탭에서 열 머리글 우클릭 → 열 선택 → **커밋 크기**·**메모리(활성 개인 작업 집합)**를 켠다.
2. 앱의 처리 엔진 `python.exe`(경로가 `%LOCALAPPDATA%\thebooth\runtime\venv\...`인 것)를 찾는다.
3. 서로 다른 곡 두 개(또는 같은 곡을 다른 파일로)로 만들기를 **연달아** 돌리고, 각 만들기 중 최대값과 끝난 뒤 값을 적는다.
4. 기대: 두 번째 최대가 첫 번째와 비슷하고, 끝나면 1~2GB 안쪽으로 내려온다. 두 번째가 첫 번째보다 수 GB 높거나 끝난 뒤에도 10GB 가까이 남으면 수정이 Windows에서 안 먹는 것이다.
5. CUDA면 GPU 메모리도 본다: 만들기가 끝난 뒤 `nvidia-smi`의 해당 프로세스 사용량이 내려오는지.

## 5. CLI로 진단할 때 (앱이 실패하면)

앱이 실행 환경 구성이나 만들기에서 실패하면, 같은 레포 루트에서 CLI로 단계를 나눠 확인한다. CLI 개발 환경은 PyPI 기본 torch(CPU)를 쓴다.

```powershell
cd thebooth
uv sync
uv run python -c "import torchfcpe"          # 음높이 모듈 로드 확인
uv run thebooth models list
uv run thebooth models pull ffmpeg-windows-x64
uv run thebooth make 곡.mp3 -o 반주.mp3 --guide  # 짧은 곡으로
uv run thebooth make 곡.mp3 -m melband-roformer -o 반주.mp3 --guide --lyrics 가사.txt --lyrics-lang ko --video 연습.mp4
```

게이트(개발 환경 확인용): `uv run pytest -q`, `cd app; pnpm test`.

## 6. 결과 보고

아래를 `docs/windows-results.md`에 적는다(0절의 결과 남기기 참고).

- Windows 버전, CPU, RAM, GPU와 드라이버(`nvidia-smi` 첫 줄), 고른 빌드(`cpu`/`cu132`)
- 4-1·4-2 항목별 통과/실패. 실패는 화면 문구 그대로 + 어느 단계였는지
- 4-3 메모리: 1번째·2번째 만들기 최대와 끝난 뒤 값(커밋 크기, 활성 개인 작업 집합), CUDA면 GPU 메모리
- 만들기 걸린 시간(곡 길이와 함께)
- 가사 정렬이 실패했다면 `%LOCALAPPDATA%\thebooth\Logs\align\`의 해당 기록 파일(가사 단어·제목은 들어 있지 않다)
