"""영상 출력 설정의 공통 검증과 좌표 변환."""

import re
import subprocess
from dataclasses import dataclass
from pathlib import Path
from typing import ClassVar, Literal

from thebooth import tool_process

Resolution = Literal["1280x720", "1920x1080"]
DEFAULT_RESOLUTION: Resolution = "1280x720"
IMAGE_EXTENSIONS = frozenset({".jpg", ".jpeg", ".png", ".webp"})
# 프로젝트 파일에 담을 수 있는 그림의 크기
MAX_IMAGE_BYTES = 32 * 1024 * 1024
VIDEO_EXTENSIONS = frozenset({".mp4", ".m4v", ".mov", ".mkv", ".webm"})
VIDEO_FORMAT_WHITELIST = "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm"
# 칸에만 넣는다. 곡의 원본 영상이나 배경 이미지로는 받지 않는다.
GIF_EXTENSION = ".gif"
GIF_FORMAT_WHITELIST = "gif"
VIDEO_UNREADABLE = "영상 파일을 읽을 수 없습니다. 올바른 영상 파일을 선택해 주세요."
VIDEO_NO_AUDIO = "영상에 소리 트랙이 없습니다. 소리가 있는 영상을 선택해 주세요."
VIDEO_FFMPEG_MISSING = "영상 파일을 쓰려면 먼저 환경 설정에서 ffmpeg를 받으세요."
Background = Literal["source", "image", "solid"]
# MP4의 방향
Orientation = Literal["landscape", "portrait"]


@dataclass(frozen=True)
class Closeup:
    """같은 배경을 한 번 더, 칸에 꽉 채운 뒤 `zoom`배로 키워 일부만 보이는 두 번째 칸(720p 기준).

    `focus`는 키울 때 움직이지 않는 점(칸 폭과 높이에 대한 비율)이고
    CSS의 `transform-origin`과 같다.
    """

    box: tuple[float, float, float, float]
    zoom: float
    focus: tuple[float, float]


@dataclass(frozen=True)
class Inset:
    """배경을 화면 대신 단색 바탕 위의 칸에 채울 때의 자리(720p 기준)와 바탕 색(#RRGGBB).

    `gray_contrast`가 있으면 흑백으로 바꾸고 이 배율로 대비를 키운다.
    """

    box: tuple[float, float, float, float]
    canvas: str
    closeup: Closeup | None = None
    gray_contrast: float | None = None


@dataclass(frozen=True)
class SlotLayer:
    """칸에 까는 사진이나 되풀이하는 영상. 이미 칸 크기로 잘라 둔 파일이다(`video_slots`).

    `ticks`는 한 바퀴의 길이이고 사진은 0이다. `mask`가 있으면 `size` 안에서 그 식이 1인 곳만
    보인다.
    """

    TICKS: ClassVar = 90_000  # 1초의 눈금 수
    FRAME: ClassVar = TICKS // 30

    path: Path
    offset: tuple[int, int]
    size: tuple[int, int]
    frames: int = 0
    ticks: int = 0
    mask: str = ""

    @property
    def seconds(self) -> float:
        return self.ticks / self.TICKS


@dataclass(frozen=True)
class Backdrop:
    """영상 화면의 크기와 배경. 이미지도 원본 영상도 없으면 단색이다."""

    resolution: Resolution = DEFAULT_RESOLUTION
    image: Path | None = None
    source_video: Path | None = None
    inset: Inset | None = None
    luma_only: bool = False
    # 배경 위, 비주얼라이저 레이어 아래에 놓는다. 가로 화면에서는 레이어가 있을 때만 쓴다.
    slots: tuple[SlotLayer, ...] = ()
    # 폰을 세운 화면의 바탕색. 있으면 다 그린 뒤 9:16 영상으로 맞춘다
    upright: str | None = None


DEFAULT_BACKDROP = Backdrop()


def _first_frame(
    path: Path,
    ffmpeg: Path,
    stream: str,
    level: str = "error",
    filters: str = "null",
    formats: str = VIDEO_FORMAT_WHITELIST,
) -> subprocess.CompletedProcess[bytes]:
    """전체 디코딩 비용을 피하려 첫 프레임만 읽는다."""
    kind = "v" if stream == "V" else "a"
    try:
        return subprocess.run(
            [
                str(ffmpeg),
                "-nostdin",
                "-hide_banner",
                "-nostats",
                "-loglevel",
                level,
                "-xerror",
                "-format_whitelist",
                formats,
                "-protocol_whitelist",
                "file,pipe",
                "-i",
                str(path),
                "-map",
                f"0:{stream}:0",
                f"-filter:{kind}",
                filters if kind == "v" else "anull",
                f"-frames:{kind}",
                "1",
                "-abort_on",
                "empty_output",
                "-f",
                "null",
                "-",
            ],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
            env=tool_process.environment(),
            timeout=30,
            check=False,
            creationflags=tool_process.creation_flags(),
        )
    except OSError as exc:
        raise ValueError(VIDEO_FFMPEG_MISSING) from exc
    except subprocess.TimeoutExpired as exc:
        raise ValueError(VIDEO_UNREADABLE) from exc


def _video_probe(
    path: Path, ffmpeg: Path, stream: str, formats: str = VIDEO_FORMAT_WHITELIST
) -> bool:
    """렌더는 복구 가능한 손상을 허용한다."""
    result = _first_frame(path, ffmpeg, stream, formats=formats)
    if result.returncode == 0:
        return True
    if b"matches no streams" in result.stderr:
        return False
    raise ValueError(VIDEO_UNREADABLE)


def has_picture(path: Path, ffmpeg: Path, formats: str = VIDEO_FORMAT_WHITELIST) -> bool:
    """앨범 아트를 제외한 영상 트랙이 있는지. 소리는 없어도 된다."""
    return _video_probe(path, ffmpeg, "V", formats)


def is_hdr(path: Path, ffmpeg: Path) -> bool:
    """HDR10(PQ)이나 HLG로 찍은 영상인지."""
    seen = _first_frame(path, ffmpeg, "V", "info", "showinfo").stderr
    return re.search(rb"color_trc:(?:smpte2084|arib-std-b67)", seen) is not None


def validate_video(path: Path, ffmpeg: Path) -> bool:
    """앨범 아트를 제외한 영상 및 소리 트랙의 첫 프레임을 확인한다."""
    if path.suffix.lower() not in VIDEO_EXTENSIONS:
        return False
    if not _video_probe(path, ffmpeg, "V"):
        return False
    if not _video_probe(path, ffmpeg, "a"):
        raise ValueError(VIDEO_NO_AUDIO)
    return True


def names_color_matrix(path: Path, ffmpeg: Path) -> bool:
    """영상이 YUV를 RGB로 바꾸는 방식(BT.601·BT.709 등)을 적어 두었는지."""
    seen = _first_frame(path, ffmpeg, "V", "info", "showinfo").stderr
    found = re.search(rb"color_space:(\w+)", seen)
    return found is not None and found[1] != b"unknown"


def needs_missing_ffmpeg(path: Path, models_root: Path) -> bool:
    """영상 확장자인데 아직 ffmpeg가 없어 영상으로 넣을 수 없는지."""
    if path.suffix.lower() not in VIDEO_EXTENSIONS:
        return False
    from thebooth import models, tools

    try:
        tools.ffmpeg_path(models_root)
    except models.ModelNotInstalledError:
        return True
    return False


def detect_video(path: Path, models_root: Path) -> tuple[bool, Path | None]:
    """기존 오디오 확장자는 ffmpeg가 없으면 기존 디코더에 맡긴다."""
    if path.suffix.lower() not in VIDEO_EXTENSIONS:
        return False, None
    from thebooth import models, tools

    try:
        ffmpeg = tools.ffmpeg_path(models_root)
    except models.ModelNotInstalledError as exc:
        if path.suffix.lower() in {".mp4", ".webm"}:
            return False, None
        raise ValueError(VIDEO_FFMPEG_MISSING) from exc
    try:
        return validate_video(path, ffmpeg), ffmpeg
    except ValueError as exc:
        if str(exc) == VIDEO_FFMPEG_MISSING and path.suffix.lower() in {".mp4", ".webm"}:
            return False, None
        raise


def extract_video_audio(path: Path, target: Path, ffmpeg: Path) -> None:
    """첫 소리 트랙의 시작 시각을 무음으로 보존해 44.1kHz 스테레오 PCM으로 추출한다."""
    try:
        result = subprocess.run(
            [
                str(ffmpeg),
                "-nostdin",
                "-hide_banner",
                "-loglevel",
                "error",
                "-xerror",
                "-y",
                "-format_whitelist",
                VIDEO_FORMAT_WHITELIST,
                "-protocol_whitelist",
                "file,pipe",
                "-i",
                str(path),
                "-map",
                "0:a:0",
                "-vn",
                "-ac",
                "2",
                "-ar",
                "44100",
                "-af",
                "aresample=async=1:first_pts=0",
                "-c:a",
                "pcm_f32le",
                # 헤더의 원본 태그·ffmpeg 버전 문자열로 sha가 달라지는 것을 막는다.
                # 샘플은 여전히 ffmpeg 디코더에 좌우된다(manifest로 버전 고정).
                "-map_metadata",
                "-1",
                "-fflags",
                "+bitexact",
                "-flags:a",
                "+bitexact",
                str(target),
            ],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            env=tool_process.environment(),
            timeout=2 * 60 * 60,
            check=False,
            creationflags=tool_process.creation_flags(),
        )
    except OSError as exc:
        target.unlink(missing_ok=True)
        raise ValueError(VIDEO_FFMPEG_MISSING) from exc
    except subprocess.TimeoutExpired as exc:
        target.unlink(missing_ok=True)
        raise ValueError(VIDEO_UNREADABLE) from exc
    if result.returncode:
        target.unlink(missing_ok=True)
        raise ValueError(VIDEO_UNREADABLE)


def selected_background(choice: Background | None, video: bool, image: bool) -> Background:
    selected: Background = choice or ("source" if video else "image" if image else "solid")
    if selected == "source" and not video:
        raise ValueError("원본 영상 배경은 영상 원본 곡에서만 선택할 수 있습니다.")
    if selected == "image" and not image:
        raise ValueError("배경 이미지를 먼저 선택해 주세요.")
    return selected


def dimensions(resolution: Resolution) -> tuple[int, int]:
    if resolution == "1280x720":
        return 1280, 720
    if resolution == "1920x1080":
        return 1920, 1080
    raise ValueError("해상도는 1280x720 또는 1920x1080이어야 합니다.")


def scale(resolution: Resolution) -> float:
    return dimensions(resolution)[1] / 720


def coordinate(value: float, resolution: Resolution) -> int:
    """양수 좌표는 0.5를 올려 정수로 반올림한다."""
    return int(value * scale(resolution) + 0.5)


def validate_background(path: Path) -> None:
    if path.suffix.lower() not in IMAGE_EXTENSIONS:
        raise ValueError("배경 이미지는 jpg, jpeg, png, webp 파일만 지원합니다.")
    if not path.is_file():
        raise ValueError("배경 이미지 파일이 없습니다.")


def validate_image_signature(path: Path) -> None:
    """확장자와 파일 서명이 일치하는지 확인한다."""
    validate_background(path)
    with path.open("rb") as source:
        header = source.read(12)
    suffix = path.suffix.lower()
    valid = (
        (suffix in (".jpg", ".jpeg") and header.startswith(b"\xff\xd8\xff"))
        or (suffix == ".png" and header.startswith(b"\x89PNG\r\n\x1a\n"))
        or (suffix == ".webp" and header[:4] == b"RIFF" and header[8:12] == b"WEBP")
    )
    if not valid:
        raise ValueError("배경 이미지 파일을 읽을 수 없습니다. 올바른 이미지 파일을 선택해 주세요.")


def validate_image_content(path: Path, ffmpeg: Path | None) -> None:
    """확장자에 맞는 서명 확인 후 도구가 있으면 한 프레임을 실제 디코딩한다."""
    validate_image_signature(path)
    if ffmpeg is None:
        return
    try:
        result = subprocess.run(
            [
                str(ffmpeg),
                "-nostdin",
                "-hide_banner",
                "-loglevel",
                "error",
                "-xerror",
                "-protocol_whitelist",
                "file,pipe",
                "-f",
                "image2",
                "-pattern_type",
                "none",
                "-i",
                str(path),
                "-map",
                "0:v:0",
                "-frames:v",
                "1",
                "-f",
                "null",
                "-",
            ],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            env=tool_process.environment(),
            timeout=30,
            check=False,
            creationflags=tool_process.creation_flags(),
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise ValueError("배경 이미지를 확인하지 못했습니다.") from exc
    if result.returncode:
        raise ValueError("배경 이미지 파일을 읽을 수 없습니다. 올바른 이미지 파일을 선택해 주세요.")


def alpha(opacity: int) -> int:
    if type(opacity) is not int or not 10 <= opacity <= 100:
        raise ValueError("박스 불투명도는 10~100 사이의 정수여야 합니다.")
    # ASS 알파는 0이 불투명. 0.5는 올림한다.
    return (255 * (100 - opacity) + 50) // 100


def timestamp(seconds: float) -> str:
    """ASS 이벤트 시각(1/100초)."""
    cs = max(round(seconds * 100), 0)
    hours, cs = divmod(cs, 360000)
    minutes, cs = divmod(cs, 6000)
    secs, cs = divmod(cs, 100)
    return f"{hours}:{minutes:02d}:{secs:02d}.{cs:02d}"
