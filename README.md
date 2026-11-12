# thebooth

노래방 연습용 로컬 앱. 음원에서 보컬을 빼고 키를 바꿔 TJ·금영 반주기 USB 재생('나의 MP3')용 파일을 만든다.

모든 처리는 로컬에서만 이뤄진다. 음원과 결과물은 이 레포에 커밋하지 않는다.

## 1단계: Python CLI 코어

지원 플랫폼: macOS arm64, Windows x64 (Python 3.12, [uv](https://docs.astral.sh/uv/)).

```sh
uv sync
uv run thebooth models list            # 모델 목록·설치 여부
uv run thebooth models pull htdemucs   # 보컬 분리 모델 받기 (84MB, 이어받기·sha256 검증)
uv run thebooth make 곡.mp3 --key -2 -o 곡_MR_-2.mp3
```

`make` 옵션

- `--key/-k` 반음 단위 키 변경, -12~12 (기본 0)
- `--vocals 보컬.mp3` 분리한 보컬도 같은 키로 저장
- `--mr-method subtract|stems` MR 만드는 방식. `subtract`(기본)는 원곡 − 보컬, `stems`는 드럼+베이스+other 합

입력은 MP3·WAV·FLAC·OGG (M4A/AAC는 OS 디코더 의존 — Windows 미확인). 출력은 MP3 CBR 320kbps, 44.1kHz 스테레오.
출력 경로가 원곡과 같으면 거부한다(원곡 보호). 다른 기존 파일은 덮어쓴다.

### 저장 위치

| 용도 | macOS | Windows |
|------|-------|---------|
| 모델 | `~/Library/Application Support/thebooth/models` | `%LOCALAPPDATA%\thebooth\models` |
| 분리 결과 캐시 | `~/Library/Caches/thebooth` | `%LOCALAPPDATA%\thebooth\Cache` |

분리 결과는 입력 파일 내용(sha256)과 모델 가중치 기준으로 캐시돼, 같은 곡의 키만 바꿀 때는 재분리하지 않는다.
float32 원본 그대로라 4분 곡 하나에 약 170MB를 쓰고 자동 정리는 없다 — 캐시 폴더는 언제 지워도 된다.

### 장치

`cuda → mps → cpu` 순으로 자동 선택. Windows에서 PyPI의 torch는 CPU 빌드라 지금은 CPU로 돈다 (CUDA 빌드 선택은 2단계 환경 구성에서).

### 개발

```sh
uv run pytest            # 모델이 설치돼 있으면 실제 분리 테스트(slow)도 돈다
uv run ruff check . && uv run ruff format --check .
uv run mypy
```
