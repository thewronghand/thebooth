# thebooth

노래방 연습용 로컬 앱. 음원에서 보컬을 빼고 키를 바꾸고 멜로디 가이드를 더해 TJ·금영 반주기 USB 재생('나의 MP3')용 파일을 만든다.

모든 처리는 로컬에서만 이뤄진다. 음원과 결과물은 이 레포에 커밋하지 않는다.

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

### 모델

| id | 용도 | 크기 | 특징 | 라이선스 |
|----|------|------|------|----------|
| `htdemucs` (기본) | 보컬 분리 | 84MB | 빠름 (3분 곡 약 17초, M4) | MIT |
| `melband-roformer` | 보컬 분리 | 913MB | 간주 구간에 보컬로 새는 소리가 거의 없다 | MIT |
| `melband-roformer-karaoke` | 보컬 분리 | 1.7GB | **가라오케 모드** — 리드 보컬만 빼고 코러스·백보컬은 MR에 남긴다. 느림 | 명시 없음 (개인 사용 기준) |
| `rmvpe` | 음높이 추출 | 181MB | `--pitch rmvpe`로 선택 | MIT |

RoFormer 모델 코드는 `bs-roformer==0.3.10`(MIT)에 고정돼 있다. 이후 버전은 구조가 바뀌어 이 체크포인트들이 로드되지 않는다.
기본 FCPE 가중치는 공식 pip 배포본 `torchfcpe==0.0.4`에 동봉돼 모델 다운로드 규칙의 예외로 사용한다.
로드 전에 동봉 파일의 sha256을 검사하고 명시적인 경로로 불러온다.

입력은 MP3·WAV·FLAC·OGG (M4A/AAC는 OS 디코더 의존 — Windows 미확인). 출력은 MP3 CBR 320kbps, 44.1kHz 스테레오.
출력 경로가 원곡과 같으면 거부한다(원곡 보호). 다른 기존 파일은 덮어쓴다.

### 저장 위치

| 용도 | macOS | Windows |
|------|-------|---------|
| 모델 | `~/Library/Application Support/thebooth/models` | `%LOCALAPPDATA%\thebooth\models` |
| 분리 결과·음표 캐시 | `~/Library/Caches/thebooth` | `%LOCALAPPDATA%\thebooth\Cache` |

분리 결과는 입력 파일 내용(sha256)과 모델 가중치 기준으로 캐시돼, 같은 곡의 키만 바꿀 때는 재분리하지 않는다.
가이드 음표도 분리 모델과 추출기별로 캐시돼 키나 가이드 음량만 바꿀 때 재추출하지 않는다.
float32 원본 그대로라 4분 곡 하나에 약 170MB를 쓰고 자동 정리는 없다 — 캐시 폴더는 언제 지워도 된다.

### 장치

`cuda → mps → cpu` 순으로 자동 선택.

Windows 첫 확인(미검증 항목): `uv run python -c "import torchfcpe"` — torchfcpe가 끌어오는 torchaudio(2.11)가 torch(2.15)와 다른 빌드라 네이티브 모듈 로드가 실패할 수 있다(macOS는 정상). 이어서 짧은 곡으로 `make --guide`.

`--pitch`·`--guide-level` 값 검증은 `--guide` 여부와 무관하게 CLI에서 한다(오타를 바로 알리기 위해). `--guide`가 없으면 값이 맞아도 적용되지 않는다.
 Windows에서 PyPI의 torch는 CPU 빌드라 지금은 CPU로 돈다 (CUDA 빌드 선택은 2단계 환경 구성에서).

### 개발

```sh
uv run pytest            # 모델이 설치돼 있으면 실제 분리 테스트(slow)도 돈다
uv run ruff check . && uv run ruff format --check .
uv run mypy
```
