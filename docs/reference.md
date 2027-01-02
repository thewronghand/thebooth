# thebooth 자세한 안내

> 앱 소개와 화면은 [README](../README.md)에 있다. 이 문서는 설치·CLI·모델·패키징·사이드카 계약을 자세히 적는다.

노래방 연습용 로컬 데스크탑 앱. 가지고 있는 음원으로 노래방 반주기 USB 재생('나의 MP3')에 꽂아 부를 MR과 연습용 가사 영상을 만든다.

- **보컬 제거** — Demucs·Mel-Band RoFormer로 보컬을 뺀 MR을 만든다. 리드 보컬만 빼고 코러스를 남기는 가라오케 모델도 고를 수 있다.
- **키 변경** — 반음 단위 조정과 남/여 키 전환.
- **멜로디 가이드** — 분리한 보컬에서 음높이를 읽어 작은 가이드 음을 MR에 더한다.
- **가사 자막 영상** — 직접 준비한 가사를 보컬에 맞춰 글자 단위로 정렬하고, 노래방식 채움 자막 MP4를 만든다. 편집기에서 타이밍을 손으로 고칠 수 있다.

## 원칙과 주의

- **모든 처리는 이 컴퓨터 안에서만 한다.** 음원·가사·결과물을 서버로 보내지 않는다. 인터넷은 처음에 실행 환경과 모델을 받을 때만 쓴다.
- **음원과 가사는 사용자가 직접 준비한다.** 앱은 음원·영상을 내려받거나 가사를 수집하지 않는다.
- **저작권은 사용자 책임이다.** 음원과 가사에는 대부분 저작권이 있다. 이용할 권리가 있는 자료로 개인 연습 용도로만 쓰고, 만든 MR·영상을 다른 사람에게 배포하거나 공개 업로드하지 않는다.
- 레포에는 음원·결과물·모델 가중치를 커밋하지 않는다.

## 지원 환경

- macOS arm64(Apple Silicon), Windows 10/11 x64
- 디스크 여유 20GB 이상 권장(실행 환경 수 GB + 모델 최대 약 6GB + 캐시)
- 선택: NVIDIA GPU(CUDA 13.2 이상 드라이버. GTX 900·10 시리즈 등 구형 카드는 CUDA 12.6 이상) — Windows에서 분리·정렬이 빨라진다

## 시작하기

- **앱**: [Releases](https://github.com/thewronghand/thebooth/releases/latest)에서 macOS(`.dmg`)나 Windows(`.exe`) 설치 파일을 받는다. 소스에서 직접 만들 수도 있다 — 아래 [앱 패키징](#앱-패키징). 설치한 앱을 처음 열면 실행 환경을 자동으로 구성하고, **준비** 화면에서 필요한 모델을 받는다.
  - 서명·공증하지 않은 빌드다. macOS에서 "손상되어 열 수 없습니다"로 차단되면 앱을 응용 프로그램 폴더로 옮긴 뒤 `xattr -cr /Applications/thebooth.app`을 실행한다. Windows SmartScreen이 막으면 **추가 정보** → **실행**을 누른다.
  - 설치한 앱은 켤 때 GitHub 최신 릴리스를 확인해 새 버전이 있으면 알리고, 앱 안에서 받아 설치한 뒤 다시 켠다. 메뉴의 **업데이트 확인…**으로 직접 확인할 수도 있다.
- **CLI**: [uv](https://docs.astral.sh/uv/)로 바로 실행한다 — 아래 [Python CLI 코어](#python-cli-코어).

라이선스는 [GPL-3.0-or-later](../LICENSE), 외부 코드·의존성·모델 고지는 [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md)에 있다.

## Python CLI 코어

지원 플랫폼: macOS arm64, Windows x64 (Python 3.12, [uv](https://docs.astral.sh/uv/)).

```sh
uv sync
uv run thebooth models list            # 모델 목록·설치 여부
uv run thebooth models pull htdemucs   # 보컬 분리 모델 받기 (84MB, 이어받기·sha256 검증)
uv run thebooth make 곡.mp3 --key -2 -o 곡_MR_-2.mp3

# 다른 분리 모델 (옵트인) — 먼저 받아야 한다
uv run thebooth models pull melband-roformer-karaoke          # 1.7GB
uv run thebooth make 곡.mp3 --model melband-roformer-karaoke -o 곡_MR.mp3

# 리드 보컬에서 멜로디 가이드를 만들고 두 반음 낮추기
uv run thebooth make 곡.mp3 -m melband-roformer-karaoke --guide -k -2 -o 곡_가이드_-2.mp3

# RMVPE 추출기를 쓰려면 먼저 모델을 받는다 (기본 FCPE는 별도 다운로드 불필요)
uv run thebooth models pull rmvpe
uv run thebooth make 곡.mp3 -m melband-roformer-karaoke --guide --pitch rmvpe -o 곡_가이드.mp3
```

`make` 옵션

- `--key/-k` 반음 단위 키 변경, -12~12 (기본 0)
- `--gender m2f|f2m` 남/여 키 전환. 남→여 +5, 여→남 -5반음을 `--key`에 더한다 (예: `--gender m2f -k -1` → +4). 합계는 ±12까지.
  전환량 5는 TJ 남녀음정 기능 자료(±5/±7로 엇갈림) 중 현행 값 — 매장 표시값으로 확정 예정
- `--vocals 보컬.mp3` 분리한 보컬도 같은 키로 저장
- `--mr-method stems|subtract` MR 만드는 방식. `stems`(기본)는 모델이 낸 반주 스템, `subtract`는 원곡 − 보컬.
  보컬만 내는 `melband-roformer`는 반주가 원래 원곡 − 보컬이라 두 방식 결과가 같다
- `--model/-m` 분리 모델 (기본 `htdemucs`)
- `--guide/--no-guide` 멜로디 가이드 켜기/끄기 (기본 꺼짐). 깨끗한 리드 보컬 추출을 위해
  가이드는 `-m melband-roformer-karaoke`와 함께 쓰는 것을 권장한다
- `--guide-level` 원래 보컬 대비 가이드 음량(dB), -30~+6 (기본 -6)
  가이드를 더해 피크가 −1dBFS를 넘으면 곡 전체를 같은 비율로 낮추므로, 가이드를 켠 MR이 끈 것보다 조금 작게 들릴 수 있다
- `--pitch fcpe|rmvpe` 가이드 음높이 추출기 (기본 `fcpe`)
- `--lyrics 가사.txt`, `--lyrics-extra 보조.txt` 가사와 선택 발음·번역 파일
- `--lyrics-lang ja` Whisper 정렬 언어 코드 (기본 `ja`, 예: `ko`, `en`)
- `--video 영상.mp4` MP3와 함께 가사 영상·같은 이름의 `.ass` 저장
- `--background 이미지` 배경 이미지(jpg·jpeg·png·webp); 비율을 유지해 화면을 채우고 가운데를 자른다
- `--video-background source|image|solid` 원본 영상, 배경 이미지 또는 단색 배경. 생략하면
  `--background`가 있을 때 이미지, 그 외에는 영상 원본일 때 영상, 아니면 단색이다.
  `source`는 영상 원본에만 쓸 수 있고 `image`에는 `--background`가 필요하다.
  `source`·`solid`와 `--background`는 함께 지정할 수 없다.
- `--box` / `--no-box` 자막 블록 뒤 박스 켜기/끄기. 생략하면 영상·이미지 배경에서 켜진다
- `--box-opacity 10~100` 박스 불투명도(%, 기본 60)
- `--resolution 1280x720|1920x1080` 영상과 ASS 좌표 해상도(기본 1280x720)

### 가사 자막 영상

가사는 사용자가 직접 준비한 UTF-8 텍스트를 쓴다. 빈 줄은 무시하고 나머지 줄을 한 화면의 기본 단위로 정렬한다.
가사 수집, 발음 생성, 번역은 하지 않는다. 보컬 분리와 정렬은 로컬에서만 처리한다.

```sh
# 최초 한 번. Whisper large-v3는 3.09GB다.
uv run thebooth models pull whisper-large-v3
uv run thebooth models pull ffmpeg-macos-arm64  # macOS arm64
uv run thebooth models pull ffmpeg-windows-x64  # Windows x64 (둘 중 이 컴퓨터에 맞는 것만)

# 기본 가사 영상. 영상 옆에 연습.ass도 남는다.
uv run thebooth make 곡.mp3 -o 반주.mp3 --lyrics 가사.txt --video 연습.mp4

# 발음·번역도 표시하고, 깨끗한 리드 보컬 정렬을 위해 가라오케 모델 사용
uv run thebooth make 곡.mp3 -m melband-roformer-karaoke -o 반주.mp3 \
  --lyrics 가사.txt --lyrics-extra 보조.txt --lyrics-lang ja --video 연습.mp4

# 배경 이미지와 1080p를 선택해 생성 (이미지에서는 박스가 기본으로 켜진다)
uv run thebooth make 곡.mp3 -o 반주.mp3 --lyrics 가사.txt --video 연습.mp4 \
  --background 배경.jpg --resolution 1920x1080 --box-opacity 60

# 영상 파일의 소리로 반주를 만들고 원본 영상을 배경으로 사용
uv run thebooth make 원본.mp4 -o 반주.mp3 --lyrics 가사.txt --video 연습.mp4
# 같은 영상 원본에서 검은 화면을 선택
uv run thebooth make 원본.mp4 -o 반주.mp3 --lyrics 가사.txt --video 연습.mp4 \
  --video-background solid

# Aegisub에서 연습.ass를 편집한 뒤, 정렬·분리 없이 다시 렌더
uv run thebooth video --ass 연습.ass --audio 반주.mp3 -o 수정영상.mp4 \
  --background 배경.jpg --resolution 1920x1080

# 같은 원본 영상에서 만든 MR과 편집한 ASS로 영상 배경을 다시 렌더
uv run thebooth video --ass 연습.ass --audio 반주.mp3 -o 수정영상.mp4 \
  --source-video 원본.mp4
```

Aegisub로 고친 뒤에는 `make`가 아닌 `video` 명령으로 다시 렌더한다. `make`를 다시 실행하면
기존 ASS가 새로 생성할 내용과 다를 때 날짜·시간이 붙은 `.ass.bak`으로 백업한 뒤 새 ASS를 만든다.
`video`에도 `--background`, `--source-video`, `--box`/`--no-box`, `--box-opacity`,
`--resolution`을 지정할 수 있다. `--source-video`와 `--background`는 함께 쓸 수 없으며,
MR 오디오는 지정한 원본 영상에서 만든 것이라는 전제로 싱크를 맞춘다. 원본 영상의 오디오·자막
트랙은 출력에 사용하지 않는다. 영상에 이미 가사·자막이 화면에 들어 있으면 새 자막과 겹쳐 보인다.
`--source-video`에는 소리 트랙이 있는 원본 영상이 필요하다.
영상 사전 검사는 전체 디코딩 비용을 피하려 첫 프레임만 확인한다. 영상 중간의 복구 가능한 손상은
렌더를 계속하며, ffmpeg가 실패하면 실패 문구로 안내하고 이미 완성된 MP3와 ASS는 부분 결과에 남는다.
영상과 음원을 다운로드하거나 오디오 원본에 별도의 영상을 붙이는 기능은 제공하지 않는다.
ASS의 `PlayResX/PlayResY`는 선택한 영상 해상도와 같아야 한다. 하나 또는 둘 다 없는 기존 ASS는
호환을 위해 720p 렌더를 허용한다(libass는 둘 다 없으면 384×288 좌표로 읽는다). 박스는 별도의 `BOX` 스타일과
드로잉 이벤트로 저장되며 Aegisub에서 편집·삭제할 수 있다. `video`의 박스 설정은 임시 사본에만
적용해 편집한 원본을 바꾸지 않는다. ASS에 `BOX` 스타일 또는 이벤트가 있으면 `--box`, `--no-box`,
`--box-opacity`를 명시하지 않은 한 편집한 내용을 그대로 사용한다. 둘 다 없으면 영상·이미지 배경일 때
박스를 자동으로 추가한다. 이렇게 새로 넣는 박스는 자막을 만든 테마와 상관없이 늘 검은색이다. 새 박스는 JP 줄을 기준으로 같은 정렬 앵커이고 표시 시간이 겹치며,
720p 좌표 기준 JP보다 위 20px부터 아래 180px 이내인 PRON·TRANS 줄을 묶는다. 위치와 시간이
조금 달라도 한 박스로 감싸고, 표시 시간은 묶인 줄 전체를 포함한다. 서로 다른 JP 묶음의 박스는
합치지 않으며 시간과 영역이 겹치면 겹친 부분이 진해진다고 경고한다. JP·PRON·TRANS 이외의 스타일은
박스 계산에서 제외한다. 위치가 없거나 음수인 줄, 지원하지 않는 앵커 등으로 묶음을 읽을 수 없으면
자동 박스는 해당 묶음만 생략하고 줄 수를 경고하며, `--box`를 명시하면 오류를 낸다. 해상도 정보가
누락된 ASS의 새 박스도 같은 방식으로 생략하거나 오류를 낸다. 박스가 꺼진 상태에서 `--box-opacity`를
지정하면 불투명도는 적용되지 않는다.

정렬은 CUDA가 있으면 CUDA, 없으면 CPU에서 실행한다. Whisper의 MPS sparse 연산 문제로 MPS는 쓰지 않는다.
CPU 정렬은 오래 걸릴 수 있으며 같은 음원·분리 모델·가사·언어의 정렬은 로컬 캐시에서 재사용한다.
정렬하지 못한 줄이 있으면 줄 번호와 기준 시각, 확인할 사항, 정렬 기록 경로를 출력하고 실패한다.
정렬 기록에는 가사 단어, 곡 제목과 원본 파일 이름을 쓰지 않는다.
키 변경은 정렬 타이밍을 바꾸지 않는다. 매장 TJ 반주기에서는 MP4 영상이 재생되지 않았다(2026-12-16 확인).

보조 파일은 **단위 사이에 빈 줄을 넣고**, 각 단위에 원문, 발음, 번역을 차례로 쓴다. 번역을 생략해 두 줄만 써도 된다.
섹션 표시는 `[Verse 1]`처럼 대괄호로 둘러싸인 줄만 제거한다. `Verse 1`처럼 대괄호가 없으면
섹션 표시가 아니라 내용으로 간주하므로 제거하거나 대괄호를 붙여야 한다. 줄 안의 짧은 각주
(`[1]`, `[a]`, `[*A]`, `[주 1]`, `［1］` 등 대괄호 안 10자 이하)는 제거한다.
예를 들어 직접 만든 가사 파일과 보조 파일이 다음과 같으면:

```text
가사.txt                  보조.txt
星が                      [Verse 1]
光る                      星ほしが光ひかる[1]
                          호시가 히카루
                          별이 빛나
```

표시는 가사 파일의 원문을 사용한다. 보조 원문에 끼어든 가나 루비는 원문 글자의 읽기 길이로 사용해
한글 발음 채움 시각을 맞춘다. 가사의 연속 줄을 이어 짝짓고 보조 원문에서 남는 글자는 한자 뒤의
가나 루비, 공백, 문장부호와 기호만 허용한다. 짝짓기에는 반각·전각 차이를 정규화하지만 화면에는 원래 글자를 쓴다.
단, 가사에 없는 장음 기호 `ー`는 한자 뒤 루비 범위에서만 허용한다.
예를 들어 직접 지은 보조 원문 `星あよ`와 가사 `星よ`를 비교하면 빠진 `あ`를 루비로 간주할 수 있다.
한자 바로 뒤에서 빠진 가나는 표기만으로 루비와 구분할 수 없어 검출되지 않을 수 있다. 영상에서 일본어 줄이
빠져 보이면 가사 파일을 확인한다.
짝이 없거나 어느 쪽이 남으면 가사 내용 없이 `보조 파일 2번째 단위와 가사 3번째 줄이 맞지 않음`처럼
위치를 알려준다. 원문에 빠진 글자가 있으면
`보조 파일 2번째 단위에 가사 파일에 없는 글자가 있음(가사 3번째 줄 부근)`처럼 표시한다.
단위 사이의 빈 줄을 빼먹으면 형식 오류가 날 수 있다.

모델 계산은 NVIDIA GPU나 Apple Silicon GPU가 있으면 GPU로 한다. `THEBOOTH_DEVICE=cpu`를 주면
설치를 바꾸지 않고 CPU로만 계산한다(Windows 앱에서는 환경 설정의 「실행 환경」에서 고른다).

ffmpeg는 PATH에서 자동 탐색하지 않는다. macOS arm64 또는 Windows x64에서 위 manifest 도구를
설치한다. 다른 빌드를 직접 지정하려면 `THEBOOTH_FFMPEG`를 쓸 수 있다(PowerShell 예):

```powershell
$env:THEBOOTH_FFMPEG = "C:\tools\ffmpeg\bin\ffmpeg.exe"
uv run thebooth make song.mp3 -o mr.mp3 --lyrics lyrics.txt --video practice.mp4
```

manifest의 macOS ffmpeg는 Martin Riedl 정적 빌드, Windows ffmpeg는 gyan.dev essentials 빌드이며
둘 다 FFmpeg 9.0.2 + libass·libx264가 포함된 **GPLv3 빌드**다. Windows에서는 받기와 영상 원본의 소리 추출까지 확인했고,
가사 영상 MP4 내보내기는 아직 실기에서 확인하지 않았다.
다른 사람에게 배포할 때는 해당 GPLv3의 소스 제공 의무를 지켜야 한다. 지정한 ffmpeg에 `ass` 필터가 없으면
렌더 전에 오류가 난다.

### 모델

| id | 용도 | 크기 | 특징 | 라이선스 |
|----|------|------|------|----------|
| `htdemucs` (기본) | 보컬 분리 | 84MB | 빠름 (3분 곡 약 17초, M4) | MIT |
| `melband-roformer` | 보컬 분리 | 913MB | 간주 구간에 보컬로 새는 소리가 거의 없다 | MIT |
| `melband-roformer-karaoke` | 보컬 분리 | 1.7GB | **가라오케 모델** — 리드 보컬만 빼고 코러스·백보컬은 MR에 남긴다. 느림 | 명시 없음 (아래 참고) |
| `rmvpe` | 음높이 추출 | 181MB | `--pitch rmvpe`로 선택 | MIT |
| `whisper-large-v3` | 가사 정렬 | 3.09GB | CPU 또는 CUDA | MIT |
| `ffmpeg-macos-arm64` | 영상 도구 | 28.4MB | macOS arm64, libass·libx264 | GPLv3 |
| `ffmpeg-windows-x64` | 영상 도구 | 114.8MB | Windows x64, libass·libx264 | GPLv3 |

`melband-roformer-karaoke`는 원 배포처([becruily/mel-band-roformer-karaoke](https://huggingface.co/becruily/mel-band-roformer-karaoke))에
라이선스가 표기되어 있지 않다. 이 레포와 설치 파일은 가중치를 담지 않고, 사용자가 받기를 고를 때 원 배포처에서 직접 받는다.
받기 전에 사용 조건을 직접 판단하고, 확실하지 않으면 MIT인 `melband-roformer`나 `htdemucs`를 쓴다.

RoFormer 모델 코드는 `bs-roformer==0.3.10`(MIT)에 고정돼 있다. 이후 버전은 구조가 바뀌어 이 체크포인트들이 로드되지 않는다.
기본 FCPE 가중치는 공식 pip 배포본 `torchfcpe==0.0.4`에 동봉돼 모델 다운로드 규칙의 예외로 사용한다.
로드 전에 동봉 파일의 sha256을 검사하고 명시적인 경로로 불러온다.

입력은 MP3·WAV·FLAC·OGG (M4A/AAC는 OS 디코더 의존 — Windows 미확인). 출력은 MP3 CBR 320kbps, 44.1kHz 스테레오.
출력 경로가 원곡과 같으면 거부한다(원곡 보호). 다른 기존 파일은 덮어쓴다.

### 저장 위치

| 용도 | macOS | Windows |
|------|-------|---------|
| 모델 | `~/Library/Application Support/thebooth/models` | `%LOCALAPPDATA%\thebooth\models` |
| 곡 보관함 | `~/Library/Application Support/thebooth/songs` | `%LOCALAPPDATA%\thebooth\songs` |
| 분리 결과·음표·정렬 캐시 | `~/Library/Caches/thebooth` | `%LOCALAPPDATA%\thebooth\Cache` |
| 가사 정렬 기록 | `~/Library/Logs/thebooth/align` | `%LOCALAPPDATA%\thebooth\Logs\align` |
| Electron 데이터 | `~/Library/Application Support/thebooth/electron` | `%LOCALAPPDATA%\thebooth\electron` |
| 앱 실행 환경 | `~/Library/Application Support/thebooth/runtime` | `%LOCALAPPDATA%\thebooth\runtime` |
| 앱 uv 캐시 | `~/Library/Caches/thebooth/uv` | `%LOCALAPPDATA%\thebooth\Cache\uv` |

분리 결과는 입력 파일 내용(sha256)과 모델 가중치 기준으로 캐시돼, 같은 곡의 키만 바꿀 때는 재분리하지 않는다.
가이드 음표도 분리 모델과 추출기별로 캐시돼 키나 가이드 음량만 바꿀 때 재추출하지 않는다.
float32 원본 그대로라 4분 곡 하나에 약 170MB를 쓰고 자동 정리는 없다 — 캐시 폴더는 언제 지워도 된다.

### 장치

`cuda → mps → cpu` 순으로 자동 선택.

Windows(`cpu`·`cu132`)에서 torchfcpe 로드와 `make --guide`를 확인했다. torchfcpe가 끌어오는 torchaudio는 `+cpu` 빌드지만 import·음높이 추출에 문제가 없다.
Windows의 Yu Gothic·Malgun Gothic 자막 박스 폭은 macOS 기준 추정이며 아직 실측하지 않았다.

`--pitch`·`--guide-level` 값 검증은 `--guide` 여부와 무관하게 CLI에서 한다(오타를 바로 알리기 위해). `--guide`가 없으면 값이 맞아도 적용되지 않는다.
Windows CLI 개발 환경은 기본 PyPI torch(CPU)를 쓴다. 패키징 앱은 아래 규칙에 따라 CUDA 빌드를 선택할 수 있다.

## 앱 사용

실행 환경이 준비되면 곡 목록이 열린다. **추가** 또는 파일 끌어놓기로 곡을 보관하면
바로 편집기가 열린다. 처음에는 만들기 창에서 분리 모델과 음높이 추출기를 고르고 가사를
선택해 만들기를 시작한다. 가사는 건너뛸 수 있으며, 나중에 편집기의 **가사** 탭에서
붙여넣고 루비를 확인한 뒤 저장하고 정렬할 수 있다. **준비**에서 실행 환경과 모델을 관리한다.

편집기에서 제목을 수정하고 **화면** 탭에서 해상도, 배경, 자막 박스를 설정한다. 곡 목록의
내보내기 아이콘이나 편집기 상단의 내보내기 아이콘에서 영상(MP4) 또는 음성(MP3)을 고르고
여러 키, 멜로디 가이드와 저장 폴더를 정한다. 영상은 가로(16:9)와 세로(9:16) 중에서 고르고
정지 화면으로 미리 볼 수 있다. 소리는 보컬과 MR 중에서 고르고, 둘 다 고르면 더한 소리가 된다.
정렬된 가사는 영상에 늘 들어가고, 같은 키의 MP3를 함께 만들 수 있다. 일부 줄만 정렬하지 못하면 성공한 줄은 유지하고 실패한
줄을 임시 타이밍으로 표시한다. 타임라인에서 줄과 글자 경계를 수정해 한 번에 저장한다.
미해결 임시 타이밍이 있는 가사 영상은 내보내기 전에 확인한다.

**폰용 연습 파일**(`.boothplay`)은 MR·보컬·음표·가사 자막·배경을 폰 연습 앱에서 열 수 있게
묶은 파일이다. 키마다 만들지 않고 곡마다 하나를 만든다. 영상 배경을 쓰는 곡에 미리보기 영상이
없으면 저장하면서 만든다. 자막은 폰 앱에 넣을 공개 글꼴의 폭으로 따로 배치하고, 이 파일에는 글꼴
이름과 버전만 적는다.
폰에서 고른 테마대로 보이도록 「Default」·「TUI」·「RPG」 자막을 모두 담는다(`screen.theme_subtitles`). 글꼴이 기본과
같은 테마(Synth·Dither·Akira·Jelly·Riso)의 자막은 담지 않고, 폰 앱이 기본 자막의 색을 바꿔 쓴다. Dither는
도트를 따로 정하지 않았으면 칸 테두리 굵기가 기본과 달라 함께 담는다.
곡에서 화면 테마나 도트를 정했으면 `screen.theme`과 `screen.dots`에 적고, 폰에서도 폰 테마보다 이 값을 먼저 쓴다.
0.16.0까지의 폰 앱은 모르는 `screen.theme`이 적힌 파일을 열지 못하므로, 위 다섯 테마는 `screen.new_theme`에 적고
`screen.theme`은 `default`로 둔다. 새 폰 앱은 `new_theme`을 먼저 읽고, 모르는 값이면 `theme`을 쓴다.

저장한 연습 파일은 USB로 옮기거나, 같은 Wi-Fi에서 QR로 폰에 바로 보낸다(만들어진 파일의 QR 아이콘,
또는 시작 화면의 「폰으로 보내기…」). QR 창이 떠 있는 동안만 이 컴퓨터의 사설 주소에 그 파일
하나를 내주는 서버를 열고, 폰이 다 받았다고 알리거나 창을 닫거나 5분이 지나면 닫는다(보내던 전송은
끝까지 보낸다). 전송은 암호화하지
않으므로 믿을 수 있는 Wi-Fi에서 쓴다. 받은 파일이 보낸 파일과 같은지는 QR에 적힌 sha256으로
확인한다. 처음 보낼 때 운영체제 방화벽이 연결을 허용할지 물을 수 있다.

**연습 모드**에서 마이크를 켜고 부르면 노래를 녹음한다. 노래가 끝나거나 「끝내기」를 누르면 녹음 전체로
최종 점수와 줄별 결과를 내고, 반주에 맞춰 다시 들려준다. 「내보내기」는 부른 범위의 MR과 목소리를 합쳐
MP3(256kbps) 하나로 저장한다(가이드와 원곡 목소리는 넣지 않는다). 녹음은 이 컴퓨터의 앱 캐시에만 두고
버리거나 편집으로 나가거나 앱을 끄면 지우며, 내보내기를 눌렀을 때만 파일로 남는다. 스피커로 부르면 앱이
튼 소리를 빼고 재는데, 나누지 못했거나 원곡 목소리를 스피커로 켠 곳은 점수를 내지 않는다. 이어폰이 가장
정확하다.

만들기와 내보내기의 진행 상황은 각 창과 목록에서 확인할 수 있다. 내보내기 창을 닫아도
작업은 계속되고, 아이콘을 다시 누르면 진행 상황이나 최근 결과를 확인한다. 곡 목록의 삭제
아이콘을 누르면 확인 후 OS 휴지통으로 보낸다. 휴지통으로 보내지 못하면 삭제 보관함에 남는다.

### 개발

```sh
uv run pytest            # 사용자 자료를 건드리지 않도록 임시 데이터 경로 사용
uv run ruff check . && uv run ruff format --check .
uv run mypy
```

## 앱 패키징

Node.js 24와 pnpm(`corepack enable`, 레포가 `pnpm@10.33.0` 고정)을 준비한 뒤 `app/`에서 실행한다.

```sh
pnpm install
pnpm dist:mac  # arm64 DMG와 .app
pnpm dist:win  # Windows x64 NSIS 설치 파일
```

산출물은 `app/dist/`에 만들어진다. 빌드 스크립트는 대상 플랫폼의 uv 0.13.7을 받아
고정된 SHA-256을 검증하고 포함한다. Windows NSIS는 macOS에서 Wine 없이 크로스 빌드할 수도 있고 Windows에서 직접 만들 수도 있다.
Windows 설치·확인 절차는 [`docs/windows-handover.md`](windows-handover.md), 확인 결과는 [`docs/windows-results.md`](windows-results.md)에 있다.
서명과 공증은 하지 않는다. macOS에서 처음 열 때 우클릭 → 열기가 필요할 수 있다. 다른 맥으로
옮겼을 때 격리 속성 때문에 "손상됨"으로 차단되면 신뢰하는 빌드인지 확인한 후
`xattr -cr thebooth.app`으로 격리 속성을 지울 수 있다.

앱은 첫 실행 때 동봉 uv로 Python 3.12와 잠긴 패키지를 사용자 폴더에 구성한다. 처음에는 수백 MB
이상, Windows NVIDIA 환경은 수 GB를 받을 수 있다. `runtime/venv`가 가상환경이고
`runtime/python`에 uv가 관리하는 Python, `runtime/project`에 앱 Python 소스 복사본,
`runtime/state.json`에 설치 완료 기록을 둔다. 앱 번들은 수정하지 않는다. 환경 구성은 준비
화면에서 취소하고 다시 시작할 수 있으며 받은 파일은 위 uv 캐시에 남는다. 설치 중 3분 동안
uv 출력이나 관련 볼륨의 여유 공간 감소가 없으면 정지 가능성을 안내하고, 취소 후 다시 시도할
수 있다. 여유 공간은 10초마다 확인하며 1MiB 이상 감소하면 진행으로 본다. 다른 프로그램이
같은 볼륨에 쓰면 정지를 놓칠 수 있어 이 안내는 참고용이다.

동봉 uv의 HTTP 읽기 제한 30초, 연결 제한 10초, 재시도 3회는 uv 0.13.7의 기본값으로 고정한다.
외부 `HTTP_TIMEOUT` 설정을 차단하며 이 환경은 사이드카 Python에도 적용된다. 이 값의 명시는
이미 기본값에서 발생한 정지의 재발 방지를 보장하지 않는다.
처리 엔진이 실패하거나 예기치 않게 종료되면 "실행 환경 다시 구성"으로 `runtime/venv`와
`runtime/python`을 지우고 다시 설치할 수 있다. uv 캐시는 유지한다. 진행 중인 재구성의 원인은
`runtime/.runtime-update.json`에 기록해 취소·실패·앱 재시작 후에도 이어간다.

Windows에서 CPU를 고른 기록이 있으면 카드를 조회하지 않고 CPU torch를 쓴다. 기록이 없거나 NVIDIA GPU를 골랐으면
`nvidia-smi`로 카드의 연산 버전(compute capability)과 드라이버의 CUDA 지원 버전을 읽어(각각 5초 안에) 고른다.
카드가 여러 장이면 연산 버전이 가장 높은 카드로 정한다. 규칙은 `app/src/main/windowsVariant.ts`에 있다.

- **7.5 이상(최신 카드)**: 드라이버가 CUDA 13.2 이상이면 CUDA 13.2 torch(`cu132`), 그 미만이면 CPU torch. NVIDIA GPU를
  고른 기록이 있으면 드라이버를 보지 않고 `cu132`를 쓴다. 드라이버 버전을 읽지 못하면 마지막으로 구성한 변형을 유지하고, 없으면 CPU를 쓴다.
- **5.0 이상 7.5 미만(GTX 900·10 시리즈 등 구형 카드)**: 드라이버가 CUDA 12.6 이상이면 CUDA 12.6 torch(`cu126`).
  그 미만이면 CPU torch로 준비하고 준비 화면에 드라이버를 업데이트하라고 알린다. 드라이버를 올리고 앱을 켜면 `cu126`으로
  바꾼다. 드라이버 버전을 읽지 못하면 전에 `cu126`이었거나 NVIDIA GPU를 고른 기록이 있을 때만 `cu126`, 아니면 CPU를 쓴다.
- **5.0 미만**: CPU torch로 준비하고 이유를 알린다. 이미 받은 GPU용 torch가 지금 앱의 `uv.lock`과 맞으면 다시 받지 않고
  계산 장치만 CPU로 바꾼 뒤 한 번 알린다(앱 업데이트에 맞춰 다시 구성하다 실패했으면 CPU torch로 준비한다).
- **읽지 못함**: 최신 카드와 같다. 전에 `cu126`이었으면 `nvidia-smi`가 없을 때만 CPU로 바꾸고 그 밖에는 `cu126`을 유지한다.
  NVIDIA GPU를 고른 기록이 있으면 `nvidia-smi`가 없어도 유지한다.

계산 장치만 CPU로 바꿔 둔 PC는 CPU로 계산하는 상태를 유지한다. 구형 카드에 `cu132`가 깔려 있고 업데이트로 다시 맞춰야 하면
CPU torch를 설치하고, 끝나면 CPU를 고른 것으로 기록한다. 깔린 GPU용이 카드와 맞지 않을 때 환경 설정에서 NVIDIA GPU를 고르면
장치만 바꾸지 않고 확인을 받아 다시 구성한다. 연산 버전이 5.0보다 낮거나 구형 카드의 드라이버가 CUDA 12.6보다 낮으면
환경 설정에서 NVIDIA GPU로 바꾸는 요청을 이유와 함께 거부한다.

`cu126`은 2.14.1이 마지막이라 `pyproject.toml`의 torch 버전을 올려도 `cu126`은 그대로 둔다. 그래서 torch나 의존성을 올릴 때는
torch 2.14.1로도 Python 테스트를 돌린다. 이때 연산 버전 7.5 기준(`app/src/main/gpuSupport.ts`)도 다시 확인한다.
macOS는 기본 PyPI torch를 사용한다.
Windows 실기에서 설치, 실행 환경 구성(`cpu`·`cu132`), CUDA 인식, 모델 받기, 분리·음표 만들기를 확인했다.
가사 영상 MP4 내보내기와 Windows 글꼴의 자막 박스 폭은 아직 확인하지 않았다.

### 안드로이드 앱

폰용 연습 파일(`.boothplay`)을 등록해 부르는 앱이다(Capacitor, 안드로이드 8.0 이상).
마이크를 켜고 부르면 PC 연습 모드처럼 최종 점수와 줄별 결과를 내고, 반주에 맞춰 다시 들려준다.
마이크를 끄면 점수 없이 부르기만 한다.

Android Studio와 SDK Platform 36이 있는 컴퓨터에서 만든다.

```sh
cd app
pnpm dist:android        # app/dist/phone/thebooth-<버전>-android.apk
pnpm test:android        # 곡·녹음 보관 코드(Java) 시험. 폰이나 에뮬레이터가 없어도 된다
```

글꼴은 `src/thebooth/phone_fonts.json`에 적힌 곳에서 받아 sha256을 확인한 뒤 앱에 넣는다.
이 컴퓨터의 디버그 키(`~/.android/debug.keystore`)로 서명한다. 키가 다르면 설치된 앱을 덮어쓸 수
없으므로 같은 컴퓨터에서 만들고, 키가 없으면 새로 만들지 않고 멈춘다. 앱은 안드로이드 자동
백업·기기 이전에서 빠진다.

릴리스 워크플로는 같은 키를 GitHub 비밀값(`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`,
`ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`)으로 받아 `THEBOOTH_KEYSTORE`·`THEBOOTH_KEYSTORE_PASSWORD`·
`THEBOOTH_KEY_ALIAS`·`THEBOOTH_KEY_PASSWORD` 환경 변수로 넘기고, 만든 APK를 릴리스에
`thebooth-<버전>-android.apk`로 올린다. 올리기 전에 APK 서명 지문을 비밀값 `ANDROID_CERT_SHA256`과
비교해 다르면 멈춘다(지문은 SHA-256 16진수로, `keytool -list -v`나 `apksigner verify --print-certs`
출력을 그대로 넣으면 된다. 대소문자·콜론은 무시한다). 안드로이드 잡이 실패해도 PC 설치 파일 릴리스는 올라가고
APK만 빠진다. 태그 없이 APK만 만들어 보려면 Actions에서 이 워크플로를 `target: android`로 돌린다(릴리스는
만들지 않고 아티팩트만 남긴다). 이 환경 변수가 없으면 이 컴퓨터의 디버그 키로 서명한다.

PC 앱 시작 화면의 **폰 앱 받기**는 PC 앱과 같은 버전의 릴리스에서 APK를 받아 sha256(릴리스 파일
digest)을 확인한 뒤 캐시 폴더(`phone-app`)에 두고, 같은 Wi-Fi 주소로 내주는 QR을 띄운다. 폰 기본
카메라로 찍으면 브라우저가 APK를 내려받는다. 릴리스를 확인하지 못하면 전에 확인해 둔 APK를 내준다.
QR 주소는 토큰이 든 경로 하나만 열고, 5분이 지나면 닫는다. 가상 어댑터가 아닌 사설 주소가 여럿이면 창에서
주소를 골라 QR을 바꿀 수 있다.

인터넷·네트워크 상태·카메라 권한은 QR로 받을 때만 쓴다. QR은 폰 안에서 읽고, 네이티브 코드
(`TicketDownload.java`)가 QR에 적힌 사설 IPv4 주소에서만 받는다. QR은 `thebooth://send/…` 링크라 폰
기본 카메라로 찍어도 앱이 열리고, 이렇게 밖에서 연 링크는 받기 전에 한 번 묻는다. 화면(웹뷰)은 앱에 든 파일만 읽고
밖으로 나가는 요청이 막혀 있다(`OfflineWebView.java`, `capacitor.config.json`, `phone/index.html`의 CSP).

마이크 권한은 녹음할 때만 쓴다. 채점은 모두 폰 안에서 하고, 음높이는 모델 없이 읽는다(`phone/recording/scoring`).
기본은 폰 마이크다. 블루투스 이어폰 마이크를 고르면 이어폰 소리가 통화 음질로 떨어진다. 녹음은 앱 캐시에만
두고 버리거나 새로 부르거나 앱을 다시 열면 지우며, 내보내기를 눌렀을 때만 폰의 `음악/thebooth`에 MP3로 저장한다
(안드로이드 10 이상). 채점 결과가 PC와 맞는지는 `app/tests/phoneScore.test.ts`가 같은 합성음으로 지킨다.
기준값을 바꿀 때는 `uv run python -m tests.phone_score_scenes`를, `echo.c`를 고치면 안드로이드 NDK가 있는
컴퓨터에서 `node app/scripts/build-echo.mjs`를 다시 돌린다.

버전을 올리지 않고 APK를 다시 나눠 줄 때는 `app/android/app/build.gradle`의 `phoneBuild`를 올린다.

화면 코드는 `app/src/renderer/src/phone`, 안드로이드 코드는 `app/android`에 있다. 연습 엔진·자막·
비주얼라이저·연습 파일 읽기는 PC 앱과 같은 코드를 쓴다.

### PR 검사

PR을 열거나 고칠 때와 main에 합칠 때 GitHub Actions(`.github/workflows/check.yml`)가 Python
(ruff·mypy·pytest), 앱(typecheck·lint·test), 안드로이드 단위 테스트를 돌린다. 러너에는 ffmpeg만
받고 모델은 받지 않으므로, 모델을 따로 받아야 하는 테스트는 건너뛴다. ffmpeg가 필요한 테스트를
건너뛰면 검사가 실패한다.

크기 검사는 아래 경로의 파일 줄 수, 함수 줄 수, 매개변수 수를 본다. 테스트·스크립트·안드로이드
Java 코드는 보지 않는다. Python 매개변수에는 `self`가 들어가고 `*args`·`**kwargs`는 빠진다.

| 코드 | 파일 | 함수 | 매개변수 | 검사 | 상한 |
| --- | --- | --- | --- | --- | --- |
| `src/thebooth` | 500줄 | 80줄 | 8개 | `uv run python scripts/lint_size.py` | `scripts/size-caps.json` |
| `app/src` | 400줄 | 150줄 | 6개 | `pnpm lint` | `app/scripts/size-caps.json` |

한도를 정할 때 이미 넘어 있던 곳은 그때 크기를 상한 파일에 적어 더 커지지 못하게 했다. 코드를 나눠
작아지면 검사가 상한을 낮추라고 실패하며, 두 스크립트의 `--lower`가 상한을 낮춘다(올리거나 새로 넣지는
않는다). 상한 파일이 비면 예외가 끝난다.

### 릴리스

`v*.*.*` 태그를 push하면 GitHub Actions(`.github/workflows/release.yml`)가 macOS arm64 DMG와
Windows x64 설치 파일을 각 플랫폼 러너에서 만들어 GitHub Release에 올린다. 태그는
`app/package.json`의 `version`과 같아야 한다(다르면 빌드가 실패한다). 릴리스 본문의 설치 안내는
`.github/release-notes.md`이고, 그 아래에 변경 목록이 자동으로 붙는다. Actions 탭에서 수동 실행하면
릴리스 없이 설치 파일만 워크플로 아티팩트로 만든다.

```sh
# app/package.json의 version을 올려 커밋한 뒤
git tag v0.1.0
git push origin v0.1.0
```

## 앱용 사이드카

JSON 응답의 모양은 `src/thebooth/server/contract/`에 적는다. 앱의 응답 타입
(`app/src/renderer/src/lib/apiTypes.ts`)은 여기서 만들고 직접 고치지 않는다. 응답을 바꾸면 contract를
고치고 `uv run python scripts/api_types.py`를 실행한다. pytest는 테스트가 받은 모든 JSON 응답과
경로 목록, 앱 타입 파일을 contract와 비교한다.

`serve`는 Electron 앱이 자식 프로세스로 실행하는 로컬 HTTP 서버다. 서버는 `127.0.0.1`에만
바인딩하며 포트 0을 지정하면 운영체제가 빈 포트를 고른다. 실행 전에 앱이 매번 무작위 토큰을
만들어 환경변수로 전달한다.

```sh
export THEBOOTH_TOKEN="0123456789abcdef0123456789abcdef"  # 예시 — 앱은 무작위로 생성
export THEBOOTH_ALLOWED_ORIGINS="http://localhost:5173"
uv run thebooth serve --port 0
```

`THEBOOTH_TOKEN`이 없거나 32자 미만이면 종료 코드 2로 시작을 거부한다. 서버가 준비되면 stdout
첫 줄에 `{"event": "ready", "port": 12345, "version": "0.1.0"}` 형식의 JSON을 내고 flush한다.
이후 메시지와 서버 로그는 stderr로 보낸다. `THEBOOTH_ALLOWED_ORIGINS`는 정확히 허용할 출처를
쉼표로 구분하며 기본값은 빈 목록이다. `*`와 `null`은 허용하지 않는다.
패키징 앱은 고정 출처 `app://thebooth`를 전달한다. Windows에서는 앱이 정한 LocalAppData의
부모를 `WIN_PD_OVERRIDE_LOCAL_APPDATA`로 하위 프로세스에 전달해 Python과 앱의 데이터·캐시
경로가 같도록 한다.

실제 요청에는 `Authorization: Bearer <토큰>`이 필요하다. Electron 렌더러는 `fetch`로 직접 요청하고,
SSE는 `EventSource`에 헤더를 설정할 수 없어 이벤트 경로에 한해 `?token=<토큰>`으로 연결한다.
토큰이 없거나 틀리면 `/health`를 포함해 401이다. 허용 출처의 CORS 사전 요청은
`Origin`과 `Access-Control-Request-Method`가 있으면 토큰 없이 204로 응답하며 `Authorization`
헤더를 허용한다. 그 밖의 `OPTIONS`는 401이다.

| 메서드·경로 | 용도 |
|---|---|
| `GET /health` | 서버 상태와 패키지 버전 |
| `GET /models` | manifest 모델의 id, arch, purpose, description, license, size(바이트), installed, supported |
| `POST /models/{id}/pull` | 모델 다운로드 작업 생성 (202, `job_id`) |
| `GET /songs` | 곡 목록 (최신 추가 순) |
| `POST /songs` | 원곡을 복사해 곡 추가 (201) |
| `GET /songs/{id}` | 곡 정보, 단계별 상태와 진행 중 작업 |
| `PATCH /songs/{id}` | 제목·만들기 설정·화면 설정 부분 변경 |
| `PUT /songs/{id}/lyrics`, `DELETE /songs/{id}/lyrics` | 가사·선택 보조 파일 설정 또는 삭제 |
| `POST /lyrics/parse` | 붙여넣은 가사의 형식과 루비 경계 미리보기 |
| `POST /lyrics/read` | 가사 텍스트 파일(UTF-8)의 글자 읽기 |
| `GET /songs/{id}/lyrics/editor`, `PUT /songs/{id}/lyrics/editor` | 가사 에디터 상태 조회·저장 |
| `GET /songs/{id}/timing`, `PUT /songs/{id}/timing` | 타이밍 조회와 여러 블록 일괄 저장·되돌리기 |
| `GET /songs/{id}/notes` | 보컬 음표(`[시작, 끝, MIDI 번호]` 목록) 조회 |
| `PUT /songs/{id}/background`, `DELETE /songs/{id}/background` | 곡의 배경 이미지 설정 또는 삭제 |
| `POST /songs/{id}/prepare` | 가사를 넣는 동안 분리·음표만 먼저 하는 작업 생성 (202, `job_id`). 같은 설정으로 도는 중이면 그 작업, 설정이 다르면 이전 작업을 취소하고 새 작업 |
| `POST /songs/{id}/make` | 분리·음표·가사 정렬 작업 생성 (202, `job_id`) |
| `POST /songs/{id}/export` | 여러 키의 MP3·MP4 내보내기 작업 생성 (202, `job_id`) |
| `POST /songs/{id}/export/estimate` | 같은 본문으로 내보낼 때 걸릴 시간 어림 (`seconds`) |
| `POST /songs/{id}/recordings/{rec}/analyze` | 연습 녹음에서 목소리·음높이·반주를 뽑는 작업 생성 (202, `job_id`) |
| `GET /songs/{id}/recordings/{rec}/pitch` | 녹음의 10ms 간격 음높이 |
| `GET /songs/{id}/recordings/{rec}/sound` | 다시 듣기용 16비트 PCM 한 구간 (`kind`, `frame`, `frames`) |
| `POST /songs/{id}/recordings/{rec}/export` | 반주와 목소리를 합친 MP3 저장 작업 생성 (202, `job_id`) |
| `DELETE /songs/{id}` | 곡을 삭제 보관함으로 이동 (`deleted_path`) |
| `GET /jobs` | 최근 작업 50개와 그보다 먼저 만든 끝나지 않은 작업, 최신순 |
| `GET /jobs/{id}` | 작업 상태 스냅샷 |
| `GET /jobs/{id}/events` | 작업 이벤트 SSE |
| `POST /jobs/{id}/cancel` | 대기·실행 중 작업 취소 (202, 종료된 작업은 409) |
| `POST /shutdown` | 서버와 작업자 정상 종료 |

요청 경로는 로컬 절대 경로다. 대기열에 넣기 전에 옵션, 가사 짝짓기와 필요한 모델·ffmpeg의
준비 상태를 검사한다. 오류 응답은 `{"error":"한 줄 메시지"}`다.

곡 보관함은 사용자 데이터의 `songs/<곡 id>/`에 `song.json`, 원곡 복사본 `source.<확장자>`,
`stems/vocals.npy`, `stems/accompaniment.npy`, `notes.json`, `lyrics/lyrics.txt`, 선택적인
`lyrics/lyrics-extra.txt`, `alignment.json`, 선택적인 `background.<확장자>`를 둔다. 곡 id는
`YYYYMMDD-`와 소문자 16진수 6자리다.
`alignment.json`의 `report`에는 실패 블록, 무음 구간에 따른 확인 권장 블록과 가사 단어 없는
분석 요약을 저장한다. `report`가 없는 기존 파일은 문제 없는 정렬로 읽는다. `char_timing.json`
버전 2는 글자 수정과 선택적인 `span: [시작, 끝]`을 저장하며 버전 1도 읽는다. 마지막 기록 링크는
`last_alignment_log.json`에 둔다.
지운 곡은 `songs/.deleted/<곡 id>`로 옮기며 목록에서 제외하고, 앱이 곡 id로 해당 폴더를 OS
휴지통에 보낸다. 읽을 수 없는 `song.json`은 목록의 `읽을 수 없는 곡`으로 표시한다.

곡 추가는 `{"source_path":"/절대/원곡.wav","title":"제목"}`을 받는다. 제목은 생략할 수 있고
원곡 확장자는 mp3·m4a·wav·flac·ogg·webm·mp4·mov·m4v·mkv 중 하나여야 한다(대소문자 무관).
영상 트랙(앨범 아트 제외)이 있는 mp4·webm·mov·m4v·mkv는 영상 원본이다. 곡 추가 시
ffmpeg로 첫 소리 트랙을 44.1kHz 스테레오 부동소수점 WAV `source-audio.wav`로 추출해
곡 폴더에 보관한다. 이후 분리·재생은 이 WAV를 사용하며 처리 결과 신선도와 분리 캐시는
추출 WAV 해시를 입력으로 쓴다(CLI 영상 입력도 같다).
동작 변경: 영상 트랙이 있는 mp4·webm은 CLI와 앱에서 ffmpeg로 소리를 추출하므로 기존과 MR 바이트, 캐시, 기본 배경이 달라질 수 있다.
상세의 `source.video`에 영상 원본 여부가 들어가고 이전 곡은 `false`로 읽는다. 추출 WAV가
없거나 크기·수정 시각이 달라지면 처리 결과를 오래된 상태로 표시한다. 만들기·내보내기에서
소리를 읽기 직전에 추출 WAV의 해시를 확인하고, 수정 시각만 바뀌었으면 갱신한다. 파일이 없거나
내용이 달라졌으면 보관된 원본 영상을 확인한 뒤 소리를 다시 추출해 복구한다. 다시 추출한 소리가
이전과 다르면(예: ffmpeg 교체) 처리 결과가 오래된 상태가 되고, 내보내기는 만들기를 다시 하라는 오류로 멈춘다. 영상 검사에는 ffmpeg가 필요하며,
설치되지 않은 상태의 mp4·webm은 기존처럼 오디오 원본으로 처리한다. mov·m4v·mkv를 쓰려면
환경 설정에서 ffmpeg를 먼저 받아야 한다. 기존에 보관한 mp4 곡은 다시 판정하지 않는다.
상세의 `status`에는 `separation`, `notes`, `alignment`별로 `none`, `ready`, `stale`이 들어가고,
`has_lyrics`, `has_lyrics_extra`, `make_settings`, `export_defaults`, `unreadable`, `job`도 제공한다. `job`은
없으면 `null`, 있으면 `{"job_id":"...","kind":"make|export","status":"queued|running"}`이다.
제목과 만들기 설정은 예를 들어 `{"title":"새 제목","make_settings":{"model_id":"htdemucs",
"pitch_extractor":"fcpe","lyrics_lang":"ja"}}`로 변경한다. 만들기 설정의 개별 필드는 생략할 수
있다. 가사 설정은 `{"lyrics_path":"/절대/가사.txt","lyrics_extra_path":null,"lyrics_lang":"ja"}`을
받으며 보조 파일은 생략할 수 있다. 만들기 중에는 설정과 가사를 변경할 수 없고, 같은 곡의 대기·실행 중
작업이 있으면 새 작업과 곡 삭제를 거부한다.

가사 파일 읽기 `POST /lyrics/read`는 `{"path":"/절대/가사.txt"}`를 받아 BOM을 뺀 `{"text":"..."}`를
돌려주고, UTF-8이 아니거나 읽을 수 없는 파일은 400으로 거부한다.
가사 미리보기 `POST /lyrics/parse`는 `{"text":"...","language":"ja","ruby":false,"format":"auto"}`를
받고, 가사 에디터 저장 `PUT /songs/{id}/lyrics/editor`는 같은 항목에 블록별
`"blocks":[{"ruby":[...]}]`를 더해 받는다. `format`은 `auto`(기본 자동 판별),
`three_line`(원문·발음·선택 번역), `lines`(한 줄이 한 블록)다. 일본어에서만 형식을
선택하며 다른 언어는 요청값에 관계없이 한 줄이 한 블록이다. 미리보기 응답의 `format`은
실제로 적용된 `three_line` 또는 `lines`이고, 에디터 조회는 저장된 선택값을 반환한다.
루비는 일본어 세 줄 형식에서만 처리한다. 기존 에디터 파일에 선택값이 없으면 `auto`로 복원한다.
타이밍 블록 저장은 `{"chars":[[시작,끝],...]}` 또는 `{"span":[시작,끝]}`을 받는다. 구간은
현재 앞뒤 블록 사이에서 글자당 최소 20ms여야 하며 DELETE는 두 종류의 수정을 모두 지운다.
배경 설정은 `{"image_path":"/절대/배경.jpg"}`를 받는다. jpg·jpeg·png·webp 확장자만
대소문자 구분 없이 허용하고 곡 폴더에 소문자 확장자로 복사한다. 상세의 `background`에는 보관된
`filename`과 `original_name`이 들어가며 없으면 `null`이다. 대기·실행 중인 작업이 있으면 배경 변경과
삭제는 409다. 저장 전 파일 서명을 확인하고 ffmpeg가 준비된 경우 한 프레임을 디코딩한다. ffmpeg가
없으면 파일 서명만 검사한다. 이미지의 밝기·색은 변경하지 않는다.

상세의 `last_job`은 서버 메모리에 남아 있는 가장 최근 곡 작업 스냅샷이며, 화면을 떠났다가
돌아왔을 때 진행 상황과 마지막 오류를 확인하는 데 쓴다. 서버를 다시 시작하거나 작업 기록이
정리되면 사라진다.

만들기는 분리와 음표를 항상 준비하고 가사가 있으면 정렬한다. 원곡·모델·추출기·가사·언어 등으로
결과의 신선도를 판별해 없거나 낡은 단계만 실행한다. 기존 CLI 캐시가 있으면 해당 결과를 곡 폴더에
복사하며 새로 만든 결과는 캐시에 쓰지 않는다. 완료 작업의 `result.cache_hit`에 단계별 캐시 재사용
여부가 나온다.
정렬 입력 줄의 단어가 모두 길이 0이거나 절반 이상이 자른 보컬 끝에 길이 0으로 놓이면 실패로 표시한다.
곡 중간의 길이 0 단어가 절반 이상인 줄은 확인 권장으로 표시한다. 실패 블록이 전체의
절반 이하이면 앱은 부분 결과를 보관하고, 절반 초과이거나 나머지 단어의 10% 넘게 20ms 미만이면
실패한다. CLI는 부분 결과도 실패한다. 실패 줄이 있는 결과는 공유 정렬 캐시에 저장하지 않는다.
캐시 재사용을 제외한 정렬 실행마다 기록을 쓰며, 기록에는 실행 조건·줄 번호·시각·상태만 담는다.
새 기록을 만들 때 30일 지난 기록과 최신 50개를 넘는 기록을 정리한다. 기록 쓰기에 실패해도
정렬 결과는 유지한다. `XDG_DATA_HOME`으로 데이터 폴더를 지정하면 기록도 그 폴더의
`thebooth/Logs/align`에 둔다.
곡 정보의 `last_alignment_result`는 현재 가사와 설정에서 마지막으로 실행한 정렬의 결과이며,
`lyrics_revision`은 가사·추가 정보의 해시와 언어로 만든 변경 감지 값이다. 가사나 설정이 바뀌면
이전 실패를 현재 상태의 실패로 표시하지 않는다.
이전 형식의 곡에 원곡 수정 시각이 없거나 원곡의 크기·시각이 바뀌면 상태를 다시 확인해야 한다.
만들기 작업에서 원곡 해시를 확인해 내용이 같으면 기존 결과를 재사용한다.

내보내기 요청 예시는 다음과 같다. 키와 남녀 전환의 합계는 ±12 이내여야 하며 변형은 1~12개이고
같은 `(gender, key)`를 중복할 수 없다. 분리 결과가 필요하고, 가이드를 켜면 음표 결과가 필요하다.
MP4에는 ffmpeg가 필요하다. `lyrics`가 `null`(기본값)이거나 `true`면 가사와 정렬 결과가 필요하고,
`false`면 가사 없이 영상을 만든다. MP3에는 영향을 주지 않는다. `orientation`이 `portrait`면 MP4를
세로(9:16)로 만들고, 없으면 `landscape`(가로)다. 곡에 저장하지 않고 다른 형식에도 영향을 주지 않는다.

```json
{
  "formats": ["mp3", "mp4"],
  "variants": [{"key": 0, "gender": null}, {"key": -1, "gender": "m2f"}],
  "guide": true,
  "guide_level_db": -6,
  "tracks": ["mr"],
  "output_dir": "/absolute/output/folder",
  "resolution": "1920x1080",
  "background": "source",
  "box": true,
  "box_opacity": 60,
  "lyrics": true
}
```

`tracks`는 MP3와 MP4에 넣을 소리로, `mr`(기본)과 `vocals` 중 하나 이상이다. 둘 다면 더한 소리를
키 변경한 파일 하나를 만든다. 폰용 연습 파일에는 늘 둘 다 들어간다. 예전 설정의 `mr_method`와
`save_vocals`는 받아서 보관만 하고 소리에는 쓰지 않는다. MR은 늘 모델이 낸 반주다.

`POST /songs/{id}/export/estimate`는 작업을 만들거나 설정을 저장하지 않는다. 곡 길이에 단계마다
걸리는 비율(준비, 소리: 키 변경 없음·있음·만들어 둔 키 재사용, 영상: 해상도·방향·비주얼라이저를
그리는 칸 수·움직이는 배경, 연습 파일)을 곱해 더한다. 준비는 키 수와 상관없이 한 번만 더한다. 내보내기가 성공하면 이 기기에서 잰 비율을 곡 보관함 옆
`export-rates.json`에 적어 다음에 쓰고, 취소·실패는 적지 않는다. 아직 재지 않은 단계는 기본값에
비슷한 단계에서 잰 이 기기의 빠르기를 곱한다. 파일이 없거나 깨졌으면 기본값을 쓴다. 곡 이름이나 경로는 적지 않는다.

결과는 변형별 `key`, `gender`, `label`, `paths` 목록이며 마지막 설정은 곡 정보의
`export_defaults`에 저장된다. `resolution` 기본값은 `1280x720`, `box_opacity` 기본값은 60이며
10~100 정수다. `background`는 `source`(원본 영상), `image`(배경 이미지), `solid`(단색) 또는
`null`(자동)이다. 자동은 영상 원본이면 원본 영상, 아니면 이미지가 있으면 이미지, 없으면 단색이다.
`source`는 영상 원본만, `image`는 이미지가 있을 때만 선택할 수 있다. `box`를 생략하면 선택한
배경이 단색이 아닐 때 켜진다. `box_tone`은 `dark`(기본), `light` 또는 `auto`이고 `box_opacity`와 함께
자막 박스와 음정 계기판에 쓰인다. `auto`는 어두운 배경에서 밝은 바탕을, 밝은 배경에서 어두운 바탕을
쓰며 원본 영상에서는 장면 밝기를 따라 바꾼다. `pitch_bars`를 켜면 영상 아래 계기판에 만들기에서 찾은 음표를
흐르는 막대로 그리고, 지금 음의 이름·주파수·앞 음과의 차이를 내보내는 키로 보여 준다. 쓸 수 있는
음표가 없으면 계기판 없이 만든다. MP4가 없으면 영상 설정은 렌더에
적용되지 않는다. 파일명은 서버가 `<제목> - <키 표시>.mp3`, `.mp4`, `.ass`로 만든다. 보컬만
고르면 끝에 ` 보컬`, 둘 다 고르면 ` 보컬+MR`이 붙는다. 사용할 수 없는 제목 문자는 바꾼다. 같은 이름이 하나라도
있으면 변형의 모든 파일에 `(2)`, `(3)` 등을 붙이며 작업 실행 시 빈 번호를 고른다. 취소되거나
실패하면 완성된 파일은 작업의 `partial`에 `export_1_mp3` 같은 키로 남는다.

작업 스냅샷에는 `id`, `kind`(`make`, `prepare`, `export`, `pull` 등), `created_at`, `status`, `stage`, `progress`,
`message`, `result`, `error`, `detail`, `cancel_requested`, `partial`이 있다. 정렬 실패의 `detail`은
`kind: "alignment"`와 문제 블록, 구간, 문구, 해결 안내와 기록 경로를 담는다. 부분 성공의 같은 정보는
곡 정보의 `alignment_issues`에서 제공하며 `resolved_blocks`로 수동 수정 여부를 나타낸다. 상태는 `queued → running → done | failed | cancelled`이며
대기 중에도 취소할 수 있다. 완료된 작업 기록은 완료 순서 기준 최근 100개만 유지하며, 삭제된 작업 조회와
SSE 연결은 404다. 단계 식별자는 `load`, `separate`, `pitch`, `align`, `render`, `write`,
`download`, `export`다. 진행률은 0~1 또는 알 수 없을 때 `null`이다. 곡 작업은 FIFO 순서로 하나씩 실행된다.
모델 받기(`pull`)와 내보내기(`export`)는 각각 따로 줄을 서서 하나씩 실행되며 곡 작업과 동시에 돌 수 있다.
녹음 내보내기(`recording_export`)는 곡 작업 줄에 선다.
`prepare`가 대기·실행 중일 때 `make`를 요청하면 새 작업 대신 같은 `job_id`의 `kind`가 `make`로 바뀌고
`status` 이벤트가 나간다. 분리·음표가 끝나면 같은 작업에서 정렬이 이어진다. `created_at`도 `make`를 요청한
시각으로 바뀐다. `prepare`만 하고 아직 `make`를 하지 않은 곡은 곡 정보의 `sound_only`가 `true`다.
영상 작업은 정렬 캐시가 적중해도 `align` 단계를 보고한다.
`message`는 단계가 바뀌면 비워지고, 이후 새 `message` 이벤트로 갱신된다. 취소 요청 안내도
단계가 바뀌면 비워지므로 취소 상태는 `cancel_requested`로 판단한다. 모델 받기의 첫 파일 안내는
`download` 단계 진입 전에 나가 스냅샷에는 남지 않는다(이벤트로는 전달된다).

이벤트 연결 직후 현재 스냅샷과 그 시점의 마지막 이벤트 순번을 함께 얻어 `status` 이벤트로 보낸다.
첫 이벤트의 `id`는 그 순번이며, 이벤트가 없으면 0이다. 이어서 그 순번보다 큰 새 이벤트만 보낸다.
스냅샷이 현재 상태를 담으므로 `Last-Event-ID` 헤더는 무시하고 과거 이벤트를 재생하지 않는다.
종료된 작업은 스냅샷과 종료 이벤트를 보낸 뒤 연결을 닫는다. 연결 유지용 `: ping` 주석은 15초마다 전송한다.

```text
id: 12
event: progress
data: {"id":"0123456789abcdef0123456789abcdef","kind":"make","created_at":"2026-11-12T12:00:00+00:00","status":"running","stage":"separate","progress":0.5,"message":null,"result":null,"error":null,"cancel_requested":false,"partial":null}
```

이벤트 이름은 `status`, `progress`, `message`, `done`, `failed`, `cancelled`다. `data`는 해당
시점의 JSON 스냅샷이다. 실행 중 취소를 요청하면 즉시 `cancel_requested`가 참이 되고 안내
`message` 이벤트를 보낸다. 내보내기에서 이미 완성한 출력은 취소되거나 실패한 작업의 `partial`에
남는다. 다운로드를 취소하면 `.part`를
남겨 이어받는다.

### 앱과의 계약

앱은 사이드카의 **stdin을 반드시 `pipe`로 연결하고 실행 중에는 열어 둔다**. `ignore`(`/dev/null`)로
연결하면 즉시 EOF가 발생해 서버가 종료된다. stdin에 아무것도 쓰지 않는다. EOF만 종료 신호로 의미가
있다. 앱 종료 시 인증된 `POST /shutdown`을 보내거나 stdin 파이프를 닫는다. stdin EOF를 감지하면
실행 중인 작업을 취소하고 서버를 종료한다. 렌더 중이면 ffmpeg도 종료한다. 연결 하나가 대기 스레드를
사용하므로 앱은 화면에 보이는 작업당 SSE 연결을 하나만 연다.

SSE의 첫 이벤트는 현재 스냅샷이며 `id`는 스냅샷 시점의 마지막 순번이다. 화면은 이 스냅샷과 순번을
초기 상태로 쓰고, 이후에는 마지막으로 적용한 순번보다 큰 이벤트만 적용한다. 재연결할 때도 현재
스냅샷부터 시작한다. 종료 이벤트는 스냅샷과 같거나 작은 순번으로 다시 전송될 수 있으므로 순번을 비교한다.

서버는 결과가 없거나 낡은 단계의 모델을 대기열에 넣기 전에 검사한다. 캐시를 재사용할 수 있어도
해당 모델이 설치돼 있어야 한다. 앱은 필요한 모델의 `pull` 작업이 끝난 뒤 `make`를 보낸다.

Demucs 분리·음높이 추출·Whisper 정렬은 내부 취소 지점이 없어 해당 호출이 끝난 뒤 취소된다.
서버 종료 시 작업자를 최대 5초 기다린 뒤 남은 데몬 작업자를 기다리지 않으며, 이 경우 임시 파일이
남을 수 있다. Windows에서 앱이 `TerminateProcess`로 사이드카를 강제 종료하면 정상 종료 절차가
실행되지 않으므로 앱이 ffmpeg를 포함한 **프로세스 트리 전체**를 종료해야 한다.
