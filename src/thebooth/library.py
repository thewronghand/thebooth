"""사용자의 곡과 재사용 가능한 처리 결과를 보관한다."""

from __future__ import annotations

import builtins
import errno
import json
import math
import os
import re
import secrets
import shutil
import sys
import tempfile
import threading
import time
import unicodedata
import uuid
from collections.abc import Callable, Iterator
from contextlib import AbstractContextManager, contextmanager, nullcontext, suppress
from dataclasses import dataclass, replace
from datetime import UTC, datetime
from pathlib import Path
from typing import TYPE_CHECKING, Any, BinaryIO, Literal, get_args

import numpy as np
from pedalboard.io import AudioFile
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from thebooth import (
    audio,
    cache,
    keys,
    lyrics,
    lyrics_editor,
    melody,
    models,
    phone_fonts,
    pipeline,
    pitch,
    practice_file,
    preview_video,
    subtitles,
    timing,
    video,
    video_options,
    write_access,
)
from thebooth.audio import SAMPLE_RATE, Audio
from thebooth.progress import JobCancelled, NullProgress, Progress, SpanProgress
from thebooth.stems import Stems
from thebooth.tone import (
    BRIGHTNESS_VERSION,
    DARK,
    LIGHT,
    Shade,
    ToneChoice,
    background_levels,
    follow,
)
from thebooth.video_options import (
    IMAGE_EXTENSIONS,
    VIDEO_FFMPEG_MISSING,
    VIDEO_UNREADABLE,
    Resolution,
    detect_video,
    extract_video_audio,
    selected_background,
    validate_background,
    validate_image_content,
    validate_image_signature,
    validate_video,
)
from thebooth.visualizer.common import (
    LEVEL_RATE,
    SQUARE,
    Scene,
    SquareStyle,
    SquareView,
    VisualizerStyle,
    WideStyle,
    WideView,
    needs_levels,
    slots,
    transpose,
    wide_box,
)
from thebooth.visualizer.levels import vocal_levels
from thebooth.visualizer.live import FrameRequest, FrameRequests

if TYPE_CHECKING:
    from thebooth.align import Aligner, Alignment
    from thebooth.alignment_report import AlignmentReport
    from thebooth.note import Note
    from thebooth.pitch import PitchExtractor

ID_RE = re.compile(r"^[0-9]{8}-[0-9a-f]{6}$", re.ASCII)
SHA_RE = re.compile(r"^[0-9a-f]{64}$", re.ASCII)
PROJECT_ID_RE = re.compile(r"^[0-9a-f]{32}$", re.ASCII)
NO_SOURCE = "음원을 먼저 넣어 주세요."
UNTITLED = "제목 없음"
NO_NOTES = "음표 결과가 없습니다. 먼저 만들기를 하세요."
# 음원을 바꾸면 의미가 없어지는 작업 공간 파일(손으로 고친 음표 말고는 다시 처리하면 생긴다)
DERIVED_FROM_SOURCE = (
    "source-audio.wav",
    "stems",
    "notes.json",
    "note_edits.json",
    "alignment.json",
    "last_alignment_log.json",
    "preview",
    "taste",
)
# 음원 바꾸기 임시 폴더 접두사(같은 접두사의 .source-audio-*.wav는 파일이라 구분된다)
_SOURCE_TEMP_PREFIX = ".source-"
# 손으로 고친 음표. 자동 결과(notes.json)와 따로 두어 다시 만들어도 남는다.
NOTE_EDITS = "note_edits.json"
KARAOKE_MODEL = "melband-roformer-karaoke"
ALIGN_VOCALS_MODEL = "htdemucs"
MIN_EDITED_NOTE_SECONDS = 0.05
SOURCE_EXTENSIONS = frozenset(
    {".mp3", ".m4a", ".wav", ".flac", ".ogg", ".webm", ".mp4", ".m4v", ".mov", ".mkv"}
)
_RESERVED = re.compile(
    r"^(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)", re.I
)


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False, strict=True)


class Source(StrictModel):
    filename: str
    original_name: str = Field(min_length=1)
    sha256: str = Field(pattern=SHA_RE.pattern)
    size: int = Field(ge=0)
    mtime_ns: int | None = Field(default=None, ge=0)
    video: bool = False
    audio_size: int | None = Field(default=None, ge=0)
    audio_mtime_ns: int | None = Field(default=None, ge=0)
    audio_sha256: str | None = Field(default=None, pattern=SHA_RE.pattern)
    # 프로젝트 파일이 참조하는 원본 위치(작업 공간 사본이 아닌 사용자가 고른 파일)
    origin_path: str | None = None

    @model_validator(mode="after")
    def check_video_audio(self) -> Source:
        if self.video and None in (self.audio_size, self.audio_mtime_ns, self.audio_sha256):
            raise ValueError("영상 원곡의 추출 음원 정보가 없습니다.")
        return self

    @field_validator("filename")
    @classmethod
    def valid_filename(cls, value: str) -> str:
        suffix = value.removeprefix("source")
        if (
            not value.startswith("source")
            or (suffix and (not suffix.startswith(".") or len(suffix) == 1))
            or suffix != suffix.lower()
            or value.endswith((".", " "))
            or re.search(r'[<>:"/\\|?*\x00-\x1f\x7f-\x9f]', value)
            or len(value.encode("utf-8")) > 240
        ):
            raise ValueError("원곡 파일 이름이 올바르지 않습니다.")
        return value


class Background(StrictModel):
    filename: str
    original_name: str = Field(min_length=1)

    @field_validator("filename")
    @classmethod
    def valid_filename(cls, value: str) -> str:
        if value not in {"background" + suffix for suffix in IMAGE_EXTENSIONS}:
            raise ValueError("배경 파일 이름이 올바르지 않습니다.")
        return value


class MakeSettings(StrictModel):
    model_id: str = Field(min_length=1)
    pitch_extractor: Literal["fcpe", "rmvpe"]
    lyrics_lang: str = Field(min_length=1)


class Variant(StrictModel):
    key: int = Field(ge=-12, le=12, strict=True)
    gender: Literal["m2f", "f2m"] | None = None

    @model_validator(mode="after")
    def check_total(self) -> Variant:
        keys.total_semitones(self.gender, self.key)
        return self


class TitleCard(StrictModel):
    seconds: float = Field(ge=2, le=15)


class Countdown(StrictModel):
    min_gap: float = Field(ge=3, le=60)


class ExportSettings(StrictModel):
    formats: list[Literal["mp3", "mp4", "boothplay"]] = Field(min_length=1, max_length=3)
    variants: list[Variant] = Field(min_length=1, max_length=12)
    guide: bool = False
    guide_level_db: float = Field(
        default=pipeline.GUIDE_LEVEL_DEFAULT_DB,
        ge=pipeline.GUIDE_LEVEL_MIN_DB,
        le=pipeline.GUIDE_LEVEL_MAX_DB,
    )
    mr_method: Literal["stems", "subtract"] = "stems"
    save_vocals: bool = False
    output_dir: Path = Field(strict=False)
    # 이 곡에서 저장 폴더를 직접 골랐는지. 아니면 앱은 환경 설정의 내보내기 폴더를 따른다.
    # 기본값은 직렬화하지 않는다. 이 필드가 없던 때 저장한 프로젝트의 내용 해시가 바뀌지 않게 한다.
    output_dir_picked: bool = Field(default=False, exclude_if=lambda picked: not picked)
    # 내보낼 파일 이름의 앞부분(뒤에 키 이름이 붙는다). 비우면 곡 제목을 쓴다.
    # 기본값을 직렬화하지 않는 이유는 위와 같다.
    file_name: str | None = Field(default=None, exclude_if=lambda name: name is None)
    resolution: Resolution = "1280x720"
    background: video_options.Background | None = None
    box: bool | None = None
    box_opacity: int = Field(default=60, ge=10, le=100, strict=True)
    lyrics: bool | None = None
    ruby: bool | None = None
    title_card: TitleCard | None = None
    countdown: Countdown | None = None
    # 정하지 않은 값은 직렬화하지 않는다(이 필드가 없던 때 저장한 프로젝트의 해시 유지).
    pitch_bars: bool | None = Field(default=None, exclude_if=lambda value: value is None)
    # 비주얼라이저 칸별 스타일. 정하지 않으면 pitch_bars를 따른다(visualizer.common.slots).
    square_view: SquareView | None = Field(default=None, exclude_if=lambda value: value is None)
    wide_view: WideView | None = Field(default=None, exclude_if=lambda value: value is None)
    # 자막 박스와 음정 계기판의 바탕 색. 정하지 않으면 어둡게.
    box_tone: ToneChoice | None = Field(default=None, exclude_if=lambda value: value is None)

    @field_validator("output_dir")
    @classmethod
    def absolute_output_dir(cls, value: Path) -> Path:
        if not value.is_absolute():
            raise ValueError("저장 폴더는 절대 경로여야 합니다.")
        return value

    @field_validator("file_name")
    @classmethod
    def blank_file_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return value.strip() or None

    @model_validator(mode="after")
    def unique_items(self) -> ExportSettings:
        if len(set(self.formats)) != len(self.formats):
            raise ValueError("같은 출력 형식을 중복할 수 없습니다.")
        if len({(v.gender, v.key) for v in self.variants}) != len(self.variants):
            raise ValueError("같은 키 변형을 중복할 수 없습니다.")
        return self


class ScreenSettings(StrictModel):
    """내보내기 이력이 없는 곡에도 저장할 수 있는 화면 설정."""

    resolution: Resolution = "1280x720"
    background: video_options.Background | None = None
    box: bool | None = None
    box_opacity: int = Field(default=60, ge=10, le=100, strict=True)
    ruby: bool | None = None
    title_card: TitleCard | None = None
    countdown: Countdown | None = None
    # 정하지 않은 값은 직렬화하지 않는다(이 필드가 없던 때 저장한 프로젝트의 해시 유지).
    pitch_bars: bool | None = Field(default=None, exclude_if=lambda value: value is None)
    # 비주얼라이저 칸별 스타일. 정하지 않으면 pitch_bars를 따른다(visualizer.common.slots).
    square_view: SquareView | None = Field(default=None, exclude_if=lambda value: value is None)
    wide_view: WideView | None = Field(default=None, exclude_if=lambda value: value is None)
    # 자막 박스와 음정 계기판의 바탕 색. 정하지 않으면 어둡게.
    box_tone: ToneChoice | None = Field(default=None, exclude_if=lambda value: value is None)
    guide_level_db: float = Field(
        default=pipeline.GUIDE_LEVEL_DEFAULT_DB,
        ge=pipeline.GUIDE_LEVEL_MIN_DB,
        le=pipeline.GUIDE_LEVEL_MAX_DB,
    )
    # 편집기 믹서에서 정한 가이드 켜기·키(첫 항목)를 내보내기 기본값으로 쓴다
    guide: bool = False
    variants: list[Variant] | None = Field(default=None, min_length=1, max_length=12)

    @model_validator(mode="after")
    def unique_variants(self) -> ScreenSettings:
        if self.variants is not None and len({(v.gender, v.key) for v in self.variants}) != len(
            self.variants
        ):
            raise ValueError("같은 키 변형을 중복할 수 없습니다.")
        return self


class ExportRequest(ExportSettings):
    """내보내기 요청. 그림체는 앱 테마에서 와서 이 내보내기에만 쓰고 곡에 저장하지 않는다."""

    visualizer_style: VisualizerStyle = "smooth"

    def settings(self) -> ExportSettings:
        return ExportSettings.model_validate(self.model_dump(exclude={"visualizer_style"}))


def without_legacy_style(defaults: dict[str, Any]) -> dict[str, Any]:
    """그림체를 곡마다 고르던 버전이 저장한 `visualizer_style`을 뺀다."""
    return {name: value for name, value in defaults.items() if name != "visualizer_style"}


# 작업 중에도 편집기 믹서에서 바꿀 수 있고, 내보내기가 끝날 때 덮어쓰지 않는 값
MIXER_FIELDS = frozenset({"guide", "guide_level_db", "variants"})


def with_mixer_key(variants: list[Variant] | None, first: Variant) -> list[Variant]:
    """편집기 믹서의 키를 키 목록 첫 항목으로 둔다(뒤쪽의 같은 키는 지운다)."""
    rest = [v for v in (variants or [])[1:] if (v.key, v.gender) != (first.key, first.gender)]
    return [first, *rest]


class ResultKeys(StrictModel):
    separation: dict[str, str | int] | None
    notes: dict[str, str | int] | None
    alignment: dict[str, str | int] | None

    @model_validator(mode="after")
    def check_keys(self) -> ResultKeys:
        fields = {
            "separation": {"input_sha", "model_key"},
            "notes": {"input_sha", "model_key", "extractor_key", "version"},
            "alignment": {
                "input_sha",
                "model_key",
                "lyrics_sha",
                "language",
                "alignment_model_sha",
                "version",
                "lyrics_file_sha",
                "lyrics_extra_sha",
            },
        }
        for name, expected in fields.items():
            value = getattr(self, name)
            if value is None:
                continue
            if set(value) != expected:
                raise ValueError("결과 기록의 필드가 올바르지 않습니다.")
            for key, item in value.items():
                if key == "version":
                    if type(item) is not int or item < 1:
                        raise ValueError("결과 버전이 올바르지 않습니다.")
                elif not isinstance(item, str) or (not item and key != "lyrics_extra_sha"):
                    raise ValueError("결과 기록이 올바르지 않습니다.")
                elif key.endswith("sha") and item and not SHA_RE.fullmatch(item):
                    raise ValueError("결과 해시가 올바르지 않습니다.")
        return self


class ProjectLink(StrictModel):
    """작업 공간이 연결된 프로젝트 파일."""

    id: str = Field(pattern=PROJECT_ID_RE.pattern)
    path: str | None = None
    # 마지막으로 저장(또는 열기)한 시점의 프로젝트 내용 해시.
    # 현재 내용과 다르면 저장 안 된 변경이 있다.
    saved_digest: str | None = Field(default=None, pattern=SHA_RE.pattern)


class Song(StrictModel):
    version: Literal[1]
    id: str = Field(pattern=ID_RE.pattern)
    title: str = Field(min_length=1)
    artist: str | None = Field(default=None, max_length=200)
    added_at: str = Field(min_length=1)
    # 새로 만들기 직후의 작업 공간에는 음원이 없다
    source: Source | None = None
    project: ProjectLink | None = None
    background: Background | None = None
    make_settings: MakeSettings
    has_lyrics: bool
    has_lyrics_extra: bool
    results: ResultKeys
    export_defaults: ExportSettings | ScreenSettings | None = None

    @field_validator("export_defaults", mode="before")
    @classmethod
    def optional_export_defaults(cls, value: object) -> ExportSettings | ScreenSettings | None:
        if value is None:
            return None
        if isinstance(value, dict):
            value = without_legacy_style(value)
        try:
            return ExportSettings.model_validate(value)
        except (ValueError, TypeError):
            try:
                return ScreenSettings.model_validate(value)
            except (ValueError, TypeError):
                return None

    @model_validator(mode="after")
    def check_lyrics(self) -> Song:
        if self.has_lyrics_extra and not self.has_lyrics:
            raise ValueError("가사 보조 파일에 가사가 필요합니다.")
        try:
            timestamp = datetime.fromisoformat(self.added_at)
            if timestamp.tzinfo is None:
                raise ValueError("시간대가 없습니다.")
        except ValueError as exc:
            raise ValueError("추가 시각이 올바르지 않습니다.") from exc
        return self


class SongNotFound(ValueError):
    pass


class NoSource(ValueError):
    pass


def require_source(song: Song) -> Source:
    """음원이 필요한 처리에서 쓴다. 음원이 없는 작업 공간이면 안내 문구로 실패한다."""
    if song.source is None:
        raise NoSource(NO_SOURCE)
    return song.source


class UnreadableSong(ValueError):
    pass


def _write_json(path: Path, value: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp: Path | None = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="w", encoding="utf-8", dir=path.parent, suffix=".tmp", delete=False
        ) as fp:
            tmp = Path(fp.name)
            fp.write(value)
            fp.flush()
            os.fsync(fp.fileno())
        os.replace(tmp, path)
    finally:
        if tmp is not None:
            tmp.unlink(missing_ok=True)


@dataclass(frozen=True)
class VocalNotes:
    notes: list[Note]
    auto: list[Note]

    @property
    def edited(self) -> bool:
        return self.notes != self.auto


def _note_edits_key(song: Song) -> str:
    """음원을 바꾸다 옛 파일이 남아도 새 음원에 쓰이지 않게 원곡에 묶는다."""
    return f"edits-v1-{require_source(song).sha256}"


def _check_edited_notes(notes: list[Note], limit: float) -> None:
    previous = 0.0
    for note in notes:
        if not (math.isfinite(note.start) and math.isfinite(note.end)):
            raise ValueError("음표의 시각이 올바르지 않습니다.")
        if not 1 <= note.midi <= 127:
            raise ValueError("음표의 높이가 올바르지 않습니다.")
        if note.start < 0 or note.end > limit + 0.001:
            raise ValueError("음표가 곡 길이를 벗어났습니다.")
        if note.end - note.start < MIN_EDITED_NOTE_SECONDS - 1e-6:
            raise ValueError("음표가 너무 짧습니다.")
        if note.start < previous:
            raise ValueError("음표가 서로 겹칩니다.")
        previous = note.end


def safe_title(title: str) -> str:
    value = unicodedata.normalize("NFC", title)
    value = re.sub(r'[<>:"/\\|?*\x00-\x1f\x7f-\x9f]', "_", value).strip().strip(". ")
    value = value[:80].rstrip(". ") or "제목 없음"
    while len(value.encode("utf-8")) > 120:
        value = value[:-1]
    value = value.rstrip(". ") or "제목 없음"
    if _RESERVED.match(value):
        value = "_" + value
    return value


def key_label(variant: Variant) -> str:
    gender = variant.gender
    if gender is None:
        return "원키" if variant.key == 0 else f"키 {variant.key:+d}"
    label = "남→여" if gender == "m2f" else "여→남"
    label += f" {keys.gender_shift(gender):+d}"
    if variant.key:
        label += f" 키 {variant.key:+d}"
    return label


def _name_paths(folder: Path, base: str) -> dict[str, Path]:
    return {
        "mp3": folder / f"{base}.mp3",
        "mp4": folder / f"{base}.mp4",
        "ass": folder / f"{base}.ass",
        "vocals": folder / f"{base} 보컬.mp3",
    }


def available_paths(folder: Path, title: str, variant: Variant) -> dict[str, Path]:
    base = f"{safe_title(title)} - {key_label(variant)}"
    number = 1
    while True:
        suffix = "" if number == 1 else f" ({number})"
        paths = _name_paths(folder, base + suffix)
        if not any(path.exists() or path.is_symlink() for path in paths.values()):
            return paths
        number += 1


def _numbered_path(folder: Path, name: str, suffix: str) -> Path:
    """이미 있는 파일을 덮어쓰지 않게 번호를 붙인 경로."""
    number = 1
    while True:
        path = folder / f"{name}{'' if number == 1 else f' ({number})'}{suffix}"
        if not (path.exists() or path.is_symlink()):
            return path
        number += 1


def _publish(source: Path, destination: Path, reporter: Progress) -> None:
    # 내보내기 폴더에 쓰는 유일한 지점. 외부 도구(ffmpeg 등)는 앱 캐시의 작업 폴더에만 쓰고
    # 결과는 여기서 이 프로세스(파이썬)가 복사해 넣는다 — 허용할 실행 파일이 파이썬 하나로 준다.
    # xb는 작업 중 다른 프로세스가 같은 이름을 만들더라도 덮어쓰지 않는다.
    # 작업 파일은 guard 밖에서 먼저 연다 — 원본 열기 실패를 내보내기 폴더 쓰기 실패로 오인하지 않게.
    with source.open("rb") as src, write_access.guard(destination.parent, wrap_other=True):
        _publish_into(src, destination, reporter)


def _publish_into(src: BinaryIO, destination: Path, reporter: Progress) -> None:
    created = False
    try:
        with destination.open("xb") as dst:
            created = True
            while data := src.read(1024 * 1024):
                reporter.check_cancelled()
                dst.write(data)
    except FileExistsError as exc:
        if created:
            destination.unlink(missing_ok=True)
        raise ValueError("내보내는 중 같은 이름의 파일이 생겼습니다. 다시 시도해 주세요.") from exc
    except BaseException:
        if created:
            destination.unlink(missing_ok=True)
        raise


EXPORT_WORK_NO_SPACE = (
    "앱 캐시 드라이브 공간이 부족해 내보내지 못했어요. 공간을 비운 뒤 다시 시도해 주세요."
)


class ExportWorkFailed(ValueError):
    """앱 캐시 작업 폴더에서 난 입출력 실패. 사용자 문구에는 캐시 경로·Errno를 넣지 않는다."""

    def __init__(self, exc: OSError) -> None:
        if exc.errno == errno.ENOSPC:
            text = EXPORT_WORK_NO_SPACE
        else:
            detail = f"({exc.strerror})" if exc.strerror else ""
            text = f"내보내기 작업 파일을 만들지 못했어요{detail}."
        super().__init__(text)


@contextmanager
def _export_work_errors() -> Iterator[None]:
    # 원문(캐시 경로 포함)은 stderr(사이드카 로그)에만 남긴다.
    # 내보내기 폴더 쓰기 실패 기록(write-failures.log)과 섞지 않는다.
    try:
        yield
    except OSError as exc:
        detail = " ".join(f"{type(exc).__name__}: {exc}".splitlines())
        print(f"[export] 앱 캐시 작업 실패: {detail}", file=sys.stderr, flush=True)
        raise ExportWorkFailed(exc) from exc


VISUALIZER_NEEDS_APP = "비주얼라이저는 앱에서 내보낼 때만 그릴 수 있습니다."
KEY_UNITS = 1000  # 내보내기 진행에서 키 하나의 몫
# 키 안 단계의 대략 걸리는 시간 비중. 있는 단계끼리 KEY_UNITS를 나눈다.
EXPORT_WEIGHTS = {"audio": 8, "vocals": 5, "subtitles": 1, "video": 86}


PRACTICE_LABEL = "폰용 연습 파일"
# 폰용 연습 파일 하나의 단계별 몫. 미리보기 영상은 아직 없을 때만 만든다.
PRACTICE_WEIGHTS = {"proxy": 700, "mr": 120, "vocals": 120, "pack": 60}


def _shows_screen(options: ExportSettings) -> bool:
    """가사·배경·비주얼라이저가 있는 화면을 내보내는지."""
    return "mp4" in options.formats or "boothplay" in options.formats


def _has_keys(options: ExportSettings) -> bool:
    """키마다 따로 만드는 파일이 있는지. 폰용 연습 파일은 곡마다 하나다."""
    return options.save_vocals or "mp3" in options.formats or "mp4" in options.formats


def _subtitled(options: ExportSettings) -> bool:
    return options.lyrics is not False or options.title_card is not None


def _key_spans(options: ExportSettings) -> dict[str, tuple[int, int]]:
    """키 하나 안에서 단계마다 차지하는 진행 구간(시작, 끝)."""
    steps = ["audio"]
    if options.save_vocals:
        steps.append("vocals")
    if "mp4" in options.formats:
        if _subtitled(options):
            steps.append("subtitles")
        steps.append("video")
    weight = sum(EXPORT_WEIGHTS[step] for step in steps)
    spans: dict[str, tuple[int, int]] = {}
    start = reached = 0
    for step in steps:
        reached += EXPORT_WEIGHTS[step]
        end = KEY_UNITS * reached // weight
        spans[step] = (start, end)
        start = end
    return spans


_measuring = threading.Lock()


def _saved_levels(background: Path, ffmpeg: Path, *, still: bool) -> tuple[float, ...]:
    """배경 밝기. 긴 영상은 몇 초 걸리므로 곡 폴더에 남겨 한 번만 잰다."""
    record = background.parent / "preview" / f"{background.name}.brightness.json"
    # 편집 중 이어지는 미리보기 요청이 같은 영상을 동시에 재지 않게 한다.
    with _measuring:
        stat = background.stat()
        identity = [BRIGHTNESS_VERSION, stat.st_size, stat.st_mtime_ns]
        with suppress(OSError, ValueError, KeyError, TypeError):
            saved = json.loads(record.read_text(encoding="utf-8"))
            levels = tuple(float(level) for level in saved["levels"])
            if saved["identity"] == identity and levels:
                return levels
        levels = background_levels(background, ffmpeg, still=still)
        with suppress(OSError):
            # 재는 동안 지운 곡의 폴더를 되살리지 않는다.
            record.parent.mkdir(exist_ok=True)
            _write_json(record, json.dumps({"identity": identity, "levels": levels}))
        return levels


def _shade(
    choice: ToneChoice | None, background: Path | None, ffmpeg: Path | None, *, still: bool = False
) -> Shade:
    """자막 박스와 계기판의 바탕. 배경 파일이 없는 단색 배경은 어두워서 밝은 바탕을 쓴다."""
    if choice != "auto":
        return LIGHT if choice == "light" else DARK
    if background is None:
        return LIGHT
    if ffmpeg is None:
        raise ValueError(VIDEO_FFMPEG_MISSING)
    return follow(_saved_levels(background, ffmpeg, still=still))


def _boxed(options: ExportSettings, background: video_options.Background | None) -> bool:
    return options.box if options.box is not None else background != "solid"


@dataclass(frozen=True)
class PreparedJob:
    files: tuple[tuple[Path, int], ...]
    model_id: str | None = None
    pitch_checkpoint: Path | None = None
    align_checkpoint: Path | None = None
    ffmpeg: Path | None = None
    source_snapshot: tuple[Path, int, int] | None = None
    background: video_options.Background | None = None
    background_image: Path | None = None
    background_mtime_ns: int | None = None
    visualizer: tuple[SquareStyle | None, WideStyle | None] | None = None
    shade: Shade = DARK


@dataclass(frozen=True)
class _PracticeScreen:
    units: list[lyrics.LyricUnit]
    aligned: Alignment
    overrides: dict[int, list[tuple[float, float]]]
    scene: Scene | None
    notes: list[Note]


@dataclass(frozen=True)
class ExportResult:
    variants: list[dict[str, Any]]

    def partial_paths(self) -> dict[str, Path]:
        return {
            f"export_{index + 1}_{kind}": path
            for index, item in enumerate(self.variants)
            for kind, path in item["paths"].items()
            if isinstance(path, Path)
        }


@dataclass(frozen=True)
class PreparedBackground:
    staged: Path
    filename: str
    original_name: str


def sweep_source_temp(root: Path, max_age: float, now: float | None = None) -> int:
    """강제 종료로 곡 폴더에 남은 음원 바꾸기 임시 폴더(.source-*)를 지운다.

    다른 사이드카가 쓰는 중일 수 있어 max_age초보다 오래된 것만 지운다. 지운 개수를 돌려준다.
    """
    limit = (time.time() if now is None else now) - max_age
    removed = 0
    try:
        candidates = list(root.glob(f"*/{_SOURCE_TEMP_PREFIX}*"))
    except OSError:
        return 0
    for path in candidates:
        try:
            if (
                ID_RE.fullmatch(path.parent.name)
                and path.is_dir()
                and not path.is_symlink()
                and path.stat().st_mtime < limit
            ):
                shutil.rmtree(path)
                removed += 1
        except OSError:
            continue
    return removed


def sweep_visualizer_previews(root: Path) -> int:
    """예전 버전이 곡 폴더에 남긴 비주얼라이저 미리보기 영상 폴더(preview/visualizer)를 지운다.

    지금은 앱 화면이 비주얼라이저를 직접 그려 이 영상을 쓰지 않는다. 지운 폴더 수를 돌려준다.
    """
    removed = 0
    try:
        candidates = list(root.glob("*/preview/visualizer"))
    except OSError:
        return 0
    for path in candidates:
        try:
            if (
                ID_RE.fullmatch(path.parent.parent.name)
                and path.is_dir()
                and path.resolve().is_relative_to(root.resolve())
                and not path.is_symlink()
            ):
                shutil.rmtree(path)
                removed += 1
        except OSError:
            continue
    return removed


class Library:
    def __init__(self, root: Path, cache_root: Path, models_root: Path) -> None:
        self.root = root.absolute()
        self.cache_root = cache_root
        self.models_root = models_root
        self.lock = threading.RLock()
        self._guide_revisions: dict[str, int] = {}
        # 곡마다 믹서 값(MIXER_FIELDS)이 마지막으로 바뀐 리비전
        self._mixer_changes: dict[str, dict[str, int]] = {}
        self._levels_cache: dict[str, tuple[tuple[Path, int, int], tuple[float, ...]]] = {}
        self._audio_recoveries: set[Path] = set()

    def folder(self, song_id: str) -> Path:
        if not ID_RE.fullmatch(song_id):
            raise SongNotFound("곡을 찾을 수 없습니다.")
        folder = self.root / song_id
        if folder.is_symlink() or folder.resolve().parent != self.root.resolve():
            raise SongNotFound("곡을 찾을 수 없습니다.")
        return folder

    def read(self, song_id: str) -> Song:
        folder = self.folder(song_id)
        if not folder.is_dir():
            raise SongNotFound("곡을 찾을 수 없습니다.")
        self._recover_lyrics(folder)
        try:
            song = Song.model_validate_json((folder / "song.json").read_text(encoding="utf-8"))
            if song.id != song_id:
                raise ValueError("곡 id가 다릅니다.")
            return song
        except (OSError, UnicodeError, ValueError) as exc:
            raise UnreadableSong("읽을 수 없는 곡입니다.") from exc

    def save(self, song: Song) -> None:
        _write_json(self.folder(song.id) / "song.json", song.model_dump_json(indent=2))

    def guide_revision(self, song_id: str) -> int:
        with self.lock:
            return self._guide_revisions.get(song_id, 0)

    def source_audio_path(self, song: Song) -> Path:
        """영상 곡의 추출 파일을 검사하고 모든 음원 사용처에 같은 경로를 제공한다."""
        folder = self.folder(song.id)
        if not require_source(song).video:
            return folder / require_source(song).filename
        path = folder / "source-audio.wav"
        try:
            stat = path.stat()
            if (
                stat.st_size != require_source(song).audio_size
                or stat.st_mtime_ns != require_source(song).audio_mtime_ns
            ):
                raise ValueError("추출 음원이 변경되었습니다.")
        except (OSError, ValueError) as exc:
            raise ValueError("추출 음원이 없거나 변경되었습니다. 만들기를 다시 해주세요.") from exc
        return path

    def ensure_source_audio(self, song: Song) -> Path:
        """추출 음원의 무결성을 확인하고 필요하면 원본 영상에서 복구한다."""
        if not require_source(song).video:
            return self.source_audio_path(song)
        folder = self.folder(song.id)
        path = folder / "source-audio.wav"
        try:
            before = path.stat()
            digest = cache.file_sha256(path)
            after_hash = path.stat()
            if (before.st_size, before.st_mtime_ns) != (
                after_hash.st_size,
                after_hash.st_mtime_ns,
            ):
                raise ValueError("추출 음원을 확인하는 중 파일이 변경되었습니다.")
        except FileNotFoundError:
            before = None
            digest = None
        except OSError as exc:
            raise ValueError(
                "추출 음원을 읽지 못했습니다. 파일이 사용 중인지 확인해 주세요."
            ) from exc
        if before is None or digest != require_source(song).audio_sha256:
            self._restore_source_audio(song, path)
            before = path.stat()
        elif (before.st_size, before.st_mtime_ns) != (
            require_source(song).audio_size,
            require_source(song).audio_mtime_ns,
        ):
            with self.lock:
                current = self.read(song.id)
                stat = path.stat()
                if require_source(current).sha256 != require_source(song).sha256 or (
                    stat.st_size,
                    stat.st_mtime_ns,
                ) != (before.st_size, before.st_mtime_ns):
                    raise ValueError("추출 음원을 확인하는 중 파일이 변경되었습니다.")
                require_source(current).audio_size = stat.st_size
                require_source(current).audio_mtime_ns = stat.st_mtime_ns
                self.save(current)
                song.source = current.source
        return path

    def load_source_audio(self, song: Song) -> audio.Audio:
        """작업 시작 시 추출 음원을 확인하고 필요하면 원본 영상에서 복구한다."""
        path = self.ensure_source_audio(song)
        if not require_source(song).video:
            return audio.load_audio(path)
        before = path.stat()
        mix = audio.load_audio(path)
        after = path.stat()
        if (
            before.st_size != after.st_size
            or before.st_mtime_ns != after.st_mtime_ns
            or after.st_size != require_source(song).audio_size
            or after.st_mtime_ns != require_source(song).audio_mtime_ns
        ):
            raise ValueError("보관된 추출 음원이 변경되었습니다.")
        return mix

    def _restore_source_audio(self, song: Song, target: Path) -> None:
        from thebooth import tools

        with self.lock:
            try:
                for old in target.parent.glob(".source-audio-*.wav"):
                    if old not in self._audio_recoveries and not old.is_symlink() and old.is_file():
                        old.unlink(missing_ok=True)
            except OSError as exc:
                raise ValueError("추출 음원의 임시 파일을 정리하지 못했습니다.") from exc
        original = self.folder(song.id) / require_source(song).filename
        try:
            before = original.stat()
            digest = cache.file_sha256(original)
            after = original.stat()
        except OSError as exc:
            raise ValueError("보관된 원곡이 없거나 변경되었습니다.") from exc
        if digest != require_source(song).sha256 or (before.st_size, before.st_mtime_ns) != (
            after.st_size,
            after.st_mtime_ns,
        ):
            raise ValueError("보관된 원곡이 변경되었습니다.")
        try:
            ffmpeg = tools.ffmpeg_path(self.models_root)
        except models.ModelNotInstalledError as exc:
            raise ValueError(VIDEO_FFMPEG_MISSING) from exc
        if not validate_video(original, ffmpeg):
            raise ValueError(VIDEO_UNREADABLE)
        failed = True
        with self.lock:
            with tempfile.NamedTemporaryFile(
                dir=target.parent, prefix=".source-audio-", suffix=".wav", delete=False
            ) as staged:
                temporary = Path(staged.name)
            self._audio_recoveries.add(temporary)
        try:
            extract_video_audio(original, temporary, ffmpeg)
            audio_sha = cache.file_sha256(temporary)
            with self.lock:
                current = self.read(song.id)
                stat = original.stat()
                if require_source(current).sha256 != require_source(song).sha256 or (
                    stat.st_size,
                    stat.st_mtime_ns,
                ) != (before.st_size, before.st_mtime_ns):
                    raise ValueError("보관된 원곡이 변경되었습니다.")
                try:
                    os.replace(temporary, target)
                except OSError as exc:
                    raise ValueError(
                        "추출 음원을 복구하지 못했습니다. 파일이 사용 중인지 확인해 주세요."
                    ) from exc
                restored = target.stat()
                require_source(current).audio_size = restored.st_size
                require_source(current).audio_mtime_ns = restored.st_mtime_ns
                require_source(current).audio_sha256 = audio_sha
                self.save(current)
                song.source = current.source
            failed = False
        finally:
            with self.lock:
                self._audio_recoveries.discard(temporary)
                try:
                    temporary.unlink(missing_ok=True)
                except OSError as exc:
                    # 이미 실패 중이면 원래 원인을 덮지 않는다.
                    if not failed:
                        raise ValueError("추출 음원의 임시 파일을 정리하지 못했습니다.") from exc

    @staticmethod
    def _recover_lyrics(folder: Path) -> None:
        journal = folder / ".lyrics-transaction.json"
        if not journal.exists():
            return
        record = json.loads(journal.read_text(encoding="utf-8"))
        current, backup, staged = folder / "lyrics", folder / ".lyrics-old", folder / ".lyrics-new"
        if backup.exists():
            if current.exists():
                shutil.rmtree(current)
            os.replace(backup, current)
        elif not record["had_lyrics"] and not staged.exists() and current.exists():
            shutil.rmtree(current)
        _write_json(folder / "song.json", record["song"])
        timing_path = folder / "char_timing.json"
        if record.get("timing") is None:
            timing_path.unlink(missing_ok=True)
        else:
            _write_json(timing_path, record["timing"])
        if staged.exists():
            shutil.rmtree(staged)
        journal.unlink()

    @staticmethod
    def _check_source_path(source: Path) -> str:
        if not source.is_absolute() or not source.is_file():
            raise ValueError("원곡은 존재하는 절대 파일 경로여야 합니다.")
        suffix = source.suffix.lower()
        if suffix not in SOURCE_EXTENSIONS:
            raise ValueError("지원하지 않는 원곡 확장자입니다. 오디오·영상 파일을 선택해 주세요.")
        Source.valid_filename("source" + suffix)
        return suffix

    def _ingest_source(
        self, source: Path, target: Path, *, expected_sha: str | None = None
    ) -> Source:
        """원곡을 target 폴더에 복사하고(영상이면 음원 추출) 기록을 만든다."""
        suffix = self._check_source_path(source)
        filename = "source" + suffix
        copied = target / filename
        shutil.copyfile(source, copied)
        sha = cache.file_sha256(copied)
        if expected_sha is not None and sha != expected_sha:
            raise ValueError("프로젝트에 기록된 원곡과 다른 파일입니다.")
        is_video, ffmpeg = detect_video(copied, self.models_root)
        audio_stat = None
        audio_sha = None
        if is_video:
            assert ffmpeg is not None
            extracted = target / "source-audio.wav"
            extract_video_audio(copied, extracted, ffmpeg)
            audio_stat = extracted.stat()
            try:
                with AudioFile(str(extracted)) as extracted_audio:
                    if extracted_audio.frames <= 0:
                        raise ValueError(VIDEO_UNREADABLE)
            except (OSError, RuntimeError) as exc:
                raise ValueError(VIDEO_UNREADABLE) from exc
            audio_sha = cache.file_sha256(extracted)
        stat = copied.stat()
        return Source(
            filename=filename,
            original_name=source.name,
            sha256=sha,
            size=stat.st_size,
            mtime_ns=stat.st_mtime_ns,
            video=is_video,
            audio_size=audio_stat.st_size if audio_stat is not None else None,
            audio_mtime_ns=audio_stat.st_mtime_ns if audio_stat is not None else None,
            audio_sha256=audio_sha,
            origin_path=str(source),
        )

    def _allocate(self) -> tuple[str, Path, Path, Path]:
        with self.lock:
            self.root.mkdir(parents=True, exist_ok=True)
            while True:
                song_id = datetime.now(UTC).strftime("%Y%m%d-") + secrets.token_hex(3)
                folder = self.root / song_id
                incoming = self.root / f".incoming-{song_id}"
                deleted = self.root / ".deleted" / song_id
                if any(path.exists() or path.is_symlink() for path in (folder, deleted)):
                    continue
                try:
                    incoming.mkdir()
                    return song_id, folder, incoming, deleted
                except FileExistsError:
                    continue

    def _publish_incoming(self, incoming: Path, folder: Path, deleted: Path) -> None:
        with self.lock:
            if folder.exists() or folder.is_symlink() or deleted.exists() or deleted.is_symlink():
                raise FileExistsError("곡 id가 이미 존재합니다.")
            os.rename(incoming, folder)

    def create(
        self,
        source: Path | None,
        title: str | None = None,
        *,
        project_id: str | None = None,
    ) -> Song:
        """작업 공간을 만든다. source가 없으면 음원 없는 빈 작업 공간이다."""
        if title is not None and not title.strip():
            raise ValueError("곡 제목은 비워 둘 수 없습니다.")
        if source is not None:
            self._check_source_path(source)
        song_id, folder, incoming, deleted = self._allocate()
        try:
            record = self._ingest_source(source, incoming) if source is not None else None
            if title is not None:
                name = title.strip()
            elif source is not None:
                name = source.stem or UNTITLED
            else:
                name = UNTITLED
            song = Song(
                version=1,
                id=song_id,
                title=name,
                added_at=datetime.now(UTC).isoformat(),
                source=record,
                project=ProjectLink(id=project_id or uuid.uuid4().hex),
                make_settings=MakeSettings(
                    model_id=pipeline.DEFAULT_MODEL_ID, pitch_extractor="fcpe", lyrics_lang="ko"
                ),
                has_lyrics=False,
                has_lyrics_extra=False,
                results=ResultKeys(separation=None, notes=None, alignment=None),
                export_defaults=ScreenSettings(
                    ruby=True, title_card=TitleCard(seconds=5), countdown=Countdown(min_gap=5)
                ),
            )
            _write_json(incoming / "song.json", song.model_dump_json(indent=2))
            self._publish_incoming(incoming, folder, deleted)
            return song
        except BaseException:
            shutil.rmtree(incoming, ignore_errors=True)
            raise

    def set_source(
        self, song_id: str, source: Path, guard: Callable[[], None] | None = None
    ) -> Song:
        """음원을 넣거나 바꾼다. 이전 음원의 처리 결과는 지우고 가사·타이밍은 남긴다.

        새 원곡을 먼저 넣고 song.json을 저장한 뒤 이전 원곡과 파생 파일(DERIVED_FROM_SOURCE:
        분리 결과·음표·정렬 결과 alignment.json·미리보기·맛보기)을 지운다. 정렬 결과는 원곡에
        맞춘 것이라 함께 지워지므로 새 음원에서는 정렬을 다시 해야 한다. 정리에 실패한 파일은
        남을 수 있지만 song.json은 새 원곡을 가리킨다.
        """
        self._check_source_path(source)
        folder = self.folder(song_id)
        self.read(song_id)
        staged = Path(tempfile.mkdtemp(prefix=_SOURCE_TEMP_PREFIX, dir=folder))
        try:
            record = self._ingest_source(source, staged)
            with self.lock:
                if guard is not None:
                    guard()
                song = self.read(song_id)
                previous = song.source
                os.replace(staged / record.filename, folder / record.filename)
                if record.video:
                    os.replace(staged / "source-audio.wav", folder / "source-audio.wav")
                    # rename은 mtime을 유지하므로 기록한 stat이 그대로 맞는다
                if previous is None and song.title == UNTITLED:
                    song.title = source.stem or UNTITLED
                song.source = record
                song.results = ResultKeys(separation=None, notes=None, alignment=None)
                self.save(song)
                self._remove_derived(folder, previous, record)
                return song
        finally:
            shutil.rmtree(staged, ignore_errors=True)

    @staticmethod
    def _remove_derived(folder: Path, previous: Source | None, record: Source) -> None:
        """음원을 바꾼 뒤 이전 원곡·파생 파일을 지운다. 실패해도 기록은 이미 일관하다."""
        targets = [
            folder / name
            for name in DERIVED_FROM_SOURCE
            # 새 원곡이 영상이면 방금 넣은 추출 음원은 남긴다
            if not (record.video and name == "source-audio.wav")
        ]
        if previous is not None and previous.filename != record.filename:
            targets.append(folder / previous.filename)
        for path in targets:
            try:
                if path.is_dir() and not path.is_symlink():
                    shutil.rmtree(path)
                else:
                    path.unlink(missing_ok=True)
            except OSError as exc:
                print(
                    f"이전 음원 파일 정리 실패: {path.name} ({type(exc).__name__})",
                    file=sys.stderr,
                    flush=True,
                )

    def update(
        self,
        song_id: str,
        *,
        title: str | None = None,
        artist: str | None = None,
        update_artist: bool = False,
        settings: dict[str, Any] | None = None,
        screen: dict[str, Any] | None = None,
        mixer_key: Variant | None = None,
    ) -> Song:
        with self.lock:
            song = self.read(song_id)
            if mixer_key is not None:
                # 목록의 나머지는 서버가 가진 최신 값을 쓴다(앱의 곡 사본이 늦어도 지우지 않게)
                current_variants = song.export_defaults.variants if song.export_defaults else None
                screen = {
                    **(screen or {}),
                    "variants": [
                        v.model_dump() for v in with_mixer_key(current_variants, mixer_key)
                    ],
                }
            if title is None and not update_artist and not settings and not screen:
                return song
            if title is not None:
                if not title.strip():
                    raise ValueError("곡 제목은 비워 둘 수 없습니다.")
                song.title = title.strip()
            if update_artist:
                value = artist.strip() if artist else ""
                if len(value) > 200:
                    raise ValueError("가수 이름은 200자 이하여야 합니다.")
                song.artist = value or None
            if settings is not None:
                values = {**song.make_settings.model_dump(), **settings}
                new = MakeSettings.model_validate(values)
                self._validate_settings(new)
                song.make_settings = new
            if screen:
                current = song.export_defaults
                values = {**(current.model_dump() if current else {}), **screen}
                if isinstance(current, ExportSettings):
                    song.export_defaults = ExportSettings.model_validate(values)
                else:
                    song.export_defaults = ScreenSettings.model_validate(values)
            self.save(song)
            if screen and MIXER_FIELDS & set(screen):
                revision = self._guide_revisions.get(song_id, 0) + 1
                self._guide_revisions[song_id] = revision
                changed = self._mixer_changes.setdefault(song_id, {})
                for name in MIXER_FIELDS & set(screen):
                    changed[name] = revision
            return song

    def _validate_settings(self, settings: MakeSettings) -> None:
        spec = models.get_spec(settings.model_id)
        if spec.purpose != "vocal-separation" or spec.arch not in ("htdemucs", "mel-band-roformer"):
            raise ValueError("보컬 분리 모델을 선택하세요.")
        if not models.supports_platform(spec):
            raise ValueError("이 플랫폼에서 지원하지 않는 모델입니다.")
        settings.lyrics_lang = pipeline.validate_lyrics_language(settings.lyrics_lang)

    @contextmanager
    def prepare_background(self, source: Path) -> Iterator[PreparedBackground]:
        if not source.is_absolute():
            raise ValueError("배경 이미지 경로는 절대 경로여야 합니다.")
        validate_background(source)
        validate_image_signature(source)
        with tempfile.TemporaryDirectory(dir=self.root, prefix=".background-") as work:
            staged = Path(work) / ("new" + source.suffix.lower())
            with source.open("rb") as src, staged.open("wb") as dst:
                shutil.copyfileobj(src, dst)
                dst.flush()
                os.fsync(dst.fileno())
            from thebooth import tools

            try:
                ffmpeg = tools.ffmpeg_path(self.models_root)
            except models.ModelNotInstalledError:
                ffmpeg = None
            validate_image_content(staged, ffmpeg)
            yield PreparedBackground(staged, "background" + source.suffix.lower(), source.name)

    def install_background(self, song_id: str, prepared: PreparedBackground) -> Song:
        """호출자는 작업 충돌 검사부터 파일·메타데이터 교체까지 락을 유지한다."""
        song = self.read(song_id)
        folder = self.folder(song_id)
        destination = folder / prepared.filename
        old = folder / song.background.filename if song.background else None
        backup = prepared.staged.parent / "old"
        if destination.exists():
            try:
                os.link(destination, backup)
            except OSError:
                # 하드 링크가 없는 파일 시스템에서도 실패 시 이전 파일을 복원한다.
                os.replace(destination, backup)
        try:
            os.replace(prepared.staged, destination)
            song.background = Background(
                filename=prepared.filename, original_name=prepared.original_name
            )
            self.save(song)
        except BaseException:
            if backup.exists():
                os.replace(backup, destination)
            else:
                destination.unlink(missing_ok=True)
            raise
        if old is not None and old != destination:
            old.unlink(missing_ok=True)
        return song

    def set_background(self, song_id: str, source: Path) -> Song:
        with self.lock:
            self.read(song_id)
        with self.prepare_background(source) as prepared, self.lock:
            return self.install_background(song_id, prepared)

    def delete_background(self, song_id: str) -> Song:
        with self.lock:
            song = self.read(song_id)
            old = self.folder(song_id) / song.background.filename if song.background else None
            song.background = None
            if song.export_defaults is not None and song.export_defaults.background == "image":
                song.export_defaults.background = None
            self.save(song)
            if old is not None:
                old.unlink(missing_ok=True)
            return song

    def set_lyrics(self, song_id: str, source: Path, extra: Path | None, language: str) -> Song:
        if not source.is_absolute() or (extra is not None and not extra.is_absolute()):
            raise ValueError("가사 경로는 절대 경로여야 합니다.")
        language = pipeline.validate_lyrics_language(language)
        with self.lock:
            song = self.read(song_id)
            folder = self.folder(song_id) / "lyrics"
            folder.mkdir(parents=True, exist_ok=True)
            with tempfile.TemporaryDirectory(dir=folder, prefix=".lyrics-") as work:
                new = Path(work) / "lyrics.txt"
                new_extra = Path(work) / "lyrics-extra.txt" if extra is not None else None
                shutil.copyfile(source, new)
                if extra is not None and new_extra is not None:
                    shutil.copyfile(extra, new_extra)
                _, loaded_units = lyrics.load(new, new_extra)
                os.replace(new, folder / "lyrics.txt")
                if new_extra is not None:
                    os.replace(new_extra, folder / "lyrics-extra.txt")
                else:
                    (folder / "lyrics-extra.txt").unlink(missing_ok=True)
                (folder / "editor.json").unlink(missing_ok=True)
            song.has_lyrics = True
            song.has_lyrics_extra = extra is not None
            song.make_settings.lyrics_lang = language
            self.save(song)
            # 에디터 저장과 같은 규칙으로, 블록 구성이 바뀌어 쓸 수 없게 된 타이밍 수정본을 버린다
            timing.prune(
                self.folder(song_id) / "char_timing.json", [unit.text for unit in loaded_units]
            )
            return song

    def delete_lyrics(self, song_id: str) -> Song:
        with self.lock:
            song = self.read(song_id)
            folder = self.folder(song_id) / "lyrics"
            (folder / "lyrics.txt").unlink(missing_ok=True)
            (folder / "lyrics-extra.txt").unlink(missing_ok=True)
            (folder / "editor.json").unlink(missing_ok=True)
            (self.folder(song_id) / "alignment.json").unlink(missing_ok=True)
            song.has_lyrics = song.has_lyrics_extra = False
            song.results.alignment = None
            self.save(song)
            return song

    def editor(self, song_id: str) -> dict[str, Any]:
        with self.lock:
            song = self.read(song_id)
            folder = self.folder(song_id) / "lyrics"
            if not song.has_lyrics:
                return {
                    "text": "",
                    "language": song.make_settings.lyrics_lang,
                    "ruby": False,
                    "format": "auto",
                    "blocks": [],
                }
            if (folder / "editor.json").is_file():
                try:
                    saved = json.loads((folder / "editor.json").read_text(encoding="utf-8"))
                    if (
                        saved.get("version") == 1
                        and isinstance(saved.get("text"), str)
                        and isinstance(saved.get("language"), str)
                        and isinstance(saved.get("blocks"), list)
                    ):
                        if not isinstance(saved.get("ruby"), bool):
                            # 루비 옵트인 이전 상태: 고른 루비가 하나라도 있으면 켜져 있던 것
                            saved["ruby"] = any(
                                any(row.get("ruby") or [])
                                for row in saved["blocks"]
                                if isinstance(row, dict)
                            )
                        if saved.get("format") not in ("auto", "three_line", "lines"):
                            saved["format"] = "auto"
                        parsed = lyrics_editor.parse(
                            saved["text"], saved["language"], saved["ruby"], saved["format"]
                        )
                        if len(saved["blocks"]) != len(parsed["blocks"]):
                            saved["blocks"] = []
                        return saved  # type: ignore[no-any-return]
                except (OSError, ValueError, AttributeError, TypeError):
                    pass
            _, units = self._load_lyrics(song)
            if not song.has_lyrics_extra:
                text = "\n".join(unit.text for unit in units)
                parsed = lyrics_editor.parse(text, song.make_settings.lyrics_lang, format="lines")
                return {
                    "text": text,
                    "language": song.make_settings.lyrics_lang,
                    "ruby": False,
                    "format": "lines",
                    "blocks": (
                        [{"ruby": []} for _ in parsed["blocks"]]
                        if len(parsed["blocks"]) == len(units)
                        else []
                    ),
                }
            extra = lyrics._extra_units(folder / "lyrics-extra.txt")
            text = "\n\n".join("\n".join(unit) for unit in extra)
            format: lyrics_editor.LyricsFormat = (
                "three_line" if song.make_settings.lyrics_lang == "ja" else "auto"
            )
            # 보조 파일 원문이 가사와 다르면(루비가 섞여 있으면) 루비 처리를 켠 상태로 복원한다
            uses_ruby = len(units) == len(extra) and any(
                lyrics._squash(unit.text) != lyrics._squash(row[0])
                for unit, row in zip(units, extra, strict=True)
            )
            parsed = lyrics_editor.parse(text, song.make_settings.lyrics_lang, uses_ruby, format)
            if len(extra) != len(units) or len(parsed["blocks"]) != len(units):
                # 복원할 수 없으면 텍스트만 돌려준다 — 루비는 추정값으로 다시 시작한다
                return {
                    "text": text,
                    "language": song.make_settings.lyrics_lang,
                    "ruby": uses_ruby,
                    "format": format,
                    "blocks": [],
                }
            decisions = []
            for unit, block in zip(units, parsed["blocks"], strict=True):
                original = block["original"]
                annotated, owners = lyrics._normalized_with_owners(original)
                positions = lyrics._match(lyrics._squash(unit.text), annotated, right=True)
                matched = set(positions or [])
                removed = {owner for i, owner in enumerate(owners) if i not in matched}
                decisions.append(
                    {
                        "ruby": [
                            sum(i in removed for i in range(group["start"], group["end"]))
                            for group in block["ruby"]
                        ]
                    }
                )
            return {
                "text": text,
                "language": song.make_settings.lyrics_lang,
                "ruby": uses_ruby,
                "format": format,
                "blocks": decisions,
            }

    def save_editor(
        self,
        song_id: str,
        text: str,
        language: str,
        decisions: list[list[int]],
        ruby: bool = False,
        format: lyrics_editor.LyricsFormat = "auto",
    ) -> Song:
        with self.lock:
            song = self.read(song_id)
            parsed = lyrics_editor.parse(text, language, ruby, format)
            blocks = parsed["blocks"]
            if not blocks and not text.strip() and not decisions:
                return self.delete_lyrics(song_id)
            if not blocks or len(blocks) != len(decisions):
                raise ValueError("가사 블록과 루비 경계 개수를 확인해 주세요.")
            plain_lines: list[str] = []
            expected: list[tuple[int, ...]] = []
            extra_lines: list[str] = []
            lyrics_only = all(not block["pronunciation"] for block in blocks)
            for block, selected in zip(blocks, decisions, strict=True):
                number = block["number"]
                if block["error"]:
                    raise ValueError(f"{number}번째 블록: {block['error']}")
                groups = [lyrics_editor.RubyGroup(**group) for group in block["ruby"]]
                plain, weights = lyrics_editor.plain_and_expected(
                    block["original"], groups, selected
                )
                if not plain.strip():
                    raise ValueError(f"{number}번째 블록의 원문이 비어 있습니다.")
                plain_lines.append(plain)
                expected.append(weights)
                lines = [block["original"], block["pronunciation"]]
                if block["translation"] is not None:
                    lines.append(block["translation"])
                extra_lines.append("\n".join(lines))
            folder = self.folder(song_id)
            staged, backup, current = (
                folder / ".lyrics-new",
                folder / ".lyrics-old",
                folder / "lyrics",
            )
            for path in (staged, backup):
                if path.exists():
                    shutil.rmtree(path)
            staged.mkdir()
            try:
                _write_json(staged / "lyrics.txt", "\n".join(plain_lines) + "\n")
                if not lyrics_only:
                    _write_json(staged / "lyrics-extra.txt", "\n\n".join(extra_lines) + "\n")
                loaded_lines, units = lyrics.load(
                    staged / "lyrics.txt", None if lyrics_only else staged / "lyrics-extra.txt"
                )
                if loaded_lines != plain_lines or len(units) != len(blocks):
                    raise ValueError("가사 블록과 저장할 원문이 맞지 않습니다.")
                # 원문만 있는 가사는 루비가 없어 기존 "가사 파일만" 처리(weights)를 그대로 쓴다
                for index, (unit, wanted) in enumerate(zip(units, expected, strict=True), 1):
                    if not lyrics_only and unit.weights != wanted:
                        raise ValueError(
                            f"{index}번째 블록의 루비 경계를 기존 가사 처리와 "
                            "일치시킬 수 없습니다. 경계를 바꿔 주세요."
                        )
                _write_json(
                    staged / "editor.json",
                    json.dumps(
                        {
                            "version": 1,
                            "text": text,
                            "language": language,
                            "ruby": parsed["ruby"],
                            "format": format,
                            "blocks": [{"ruby": row} for row in decisions],
                        },
                        ensure_ascii=False,
                    ),
                )
                journal = folder / ".lyrics-transaction.json"
                timing_path = folder / "char_timing.json"
                old_timing = (
                    timing_path.read_text(encoding="utf-8") if timing_path.exists() else None
                )
                _write_json(
                    journal,
                    json.dumps(
                        {
                            "had_lyrics": current.exists(),
                            "song": song.model_dump_json(indent=2),
                            "timing": old_timing,
                        },
                        ensure_ascii=False,
                    ),
                )
                if current.exists():
                    os.replace(current, backup)
                os.replace(staged, current)
                song.has_lyrics = True
                song.has_lyrics_extra = not lyrics_only
                song.make_settings.lyrics_lang = language
                self.save(song)
                timing.prune(timing_path, plain_lines)
                journal.unlink()
                if backup.exists():
                    shutil.rmtree(backup)
                return song
            except BaseException:
                if (folder / ".lyrics-transaction.json").exists():
                    self._recover_lyrics(folder)
                elif staged.exists():
                    shutil.rmtree(staged)
                raise

    def _timing_alignment(
        self, song: Song, *, check_notes: bool = True
    ) -> tuple[list[lyrics.LyricUnit], Alignment]:
        if self.status(song, check_notes=check_notes)["alignment"] != "ready":
            raise ValueError("가사 정렬 결과가 없거나 오래됐습니다. 먼저 만들기를 하세요.")
        lines, units = self._load_lyrics(song)
        key = self._keys(song)[2]
        assert key is not None
        align_key = {
            k: v for k, v in key.items() if k not in ("lyrics_file_sha", "lyrics_extra_sha")
        }
        aligned = cache.load_alignment_file(
            self.folder(song.id) / "alignment.json", align_key, len(lines)
        )
        if aligned is None:
            raise ValueError("가사 정렬 결과를 읽을 수 없습니다.")
        return units, aligned

    def _saved_notes(self, song: Song) -> list[Note] | None:
        """지금 설정과 맞는 만들기 결과의 음표. 없거나 오래됐으면 None."""
        if self.status(song, check_audio=False)["notes"] != "ready":
            return None
        return self.notes_file(song)[1]

    def _auto_notes(self, song: Song) -> list[Note] | None:
        key = song.results.notes
        if key is None:
            return None
        return cache.load_melody_file(
            self.folder(song.id) / "notes.json", f"{key['extractor_key']}-v{key['version']}"
        )

    def notes_file(self, song: Song) -> tuple[Path, list[Note] | None]:
        """곡에 쓰는 음표와 그 파일. 손으로 고친 음표가 있으면 자동 결과 대신 그것이다."""
        folder = self.folder(song.id)
        edited = cache.load_melody_file(folder / NOTE_EDITS, _note_edits_key(song))
        if edited is not None:
            return folder / NOTE_EDITS, edited
        return folder / "notes.json", self._auto_notes(song)

    def _scene(
        self,
        song: Song,
        square: SquareStyle | None,
        wide: WideStyle | None,
        *,
        levels_needed: bool = True,
    ) -> Scene | None:
        """영상에 그릴 비주얼라이저. 음표 결과가 없거나 비었으면 None.

        `levels_needed`가 거짓이면(자막 배치처럼 칸의 자리만 볼 때) 보컬 음량을 재지 않는다.
        """
        notes = self._saved_notes(song)
        if not notes:
            return None
        levels: tuple[float, ...] = ()
        if levels_needed and needs_levels(square, wide):
            levels = self._vocal_levels(song.id)
        return Scene(notes, square, wide, levels)

    def _vocal_levels(self, song_id: str) -> tuple[float, ...]:
        """보컬 스템의 음량. 같은 파일이면 다시 재지 않는다."""
        path = self.folder(song_id) / "stems" / "vocals.npy"
        try:
            stat = path.stat()
        except OSError:
            return ()
        key = (path, stat.st_size, stat.st_mtime_ns)
        cached = self._levels_cache.get(song_id)
        if cached is not None and cached[0] == key:
            return cached[1]
        try:
            vocals = np.load(path, mmap_mode="r")
        except (OSError, ValueError):
            return ()
        levels = vocal_levels(vocals)
        del vocals
        self._levels_cache[song_id] = (key, levels)
        return levels

    def _subtitle_overrides(
        self,
        song_id: str,
        units: list[lyrics.LyricUnit],
        aligned: Alignment,
        draft: list[dict[str, Any]] | None = None,
    ) -> tuple[dict[int, list[tuple[float, float]]], list[dict[str, Any]]]:
        path = self.folder(song_id) / "char_timing.json"
        if draft is None:
            return timing.overrides(timing.blocks(units, aligned, path)), []
        _, rows, problems = timing.prepare_batch(path, units, aligned, draft)
        return timing.overrides(rows), problems

    def _preview_shade(
        self,
        song_id: str,
        choice: ToneChoice | None,
        background: video_options.Background | None,
    ) -> Shade:
        if choice != "auto":
            return _shade(choice, None, None)
        with self.lock:
            song = self.read(song_id)
            origin = require_source(song)
            chosen = selected_background(background, origin.video, song.background is not None)
            folder = self.folder(song_id)
            path = folder / origin.filename if chosen == "source" else None
            if chosen == "image" and song.background is not None:
                path = folder / song.background.filename
        # 처음 재는 영상은 몇 초 걸리므로 잠금 밖에서 잰다.
        if path is None:
            return _shade(choice, None, None)
        from thebooth import tools

        try:
            ffmpeg = tools.ffmpeg_path(self.models_root)
        except models.ModelNotInstalledError as exc:
            raise ValueError(VIDEO_FFMPEG_MISSING) from exc
        return _shade(choice, path, ffmpeg, still=chosen == "image")

    def preview_subtitles(
        self,
        song_id: str,
        resolution: Resolution,
        box: bool,
        box_opacity: int,
        draft: list[dict[str, Any]],
        ruby: bool | None = None,
        title_card: TitleCard | None = None,
        countdown: Countdown | None = None,
        pitch_bars: bool | None = None,
        box_tone: ToneChoice | None = None,
        background: video_options.Background | None = None,
        square_view: SquareView | None = None,
        wide_view: WideView | None = None,
        visualizer_style: VisualizerStyle = "smooth",
    ) -> tuple[str, int, list[dict[str, Any]]]:
        square, wide = slots(square_view, wide_view, pitch_bars)
        drawn = square is not None or wide is not None
        shade = self._preview_shade(song_id, box_tone, background) if box else DARK
        with self.lock:
            song = self.read(song_id)
            units: list[lyrics.LyricUnit]
            aligned: Alignment
            overrides: dict[int, list[tuple[float, float]]]
            problems: list[dict[str, Any]]
            scene = self._scene(song, square, wide, levels_needed=False) if drawn else None
            without_lyrics = title_card is not None or scene is not None
            if not song.has_lyrics:
                if not without_lyrics:
                    raise ValueError("미리보기할 가사가 없습니다.")
                units, aligned, overrides, problems = [], [], {}, []
            elif without_lyrics and self.status(song)["alignment"] != "ready":
                units, aligned, overrides, problems = [], [], {}, []
            else:
                units, aligned = self._timing_alignment(song)
                overrides, problems = self._subtitle_overrides(song_id, units, aligned, draft)
            if any(problem["level"] == "error" for problem in problems):
                return "", 0, problems
            ass, overflow = subtitles.generate_with_warnings(
                units,
                aligned,
                resolution=resolution,
                box=box,
                box_opacity=box_opacity,
                overrides=overrides,
                ruby=bool(ruby),
                title=song.title,
                artist=song.artist,
                title_card=title_card.seconds if title_card else None,
                countdown=countdown.min_gap if countdown else None,
                visualizer=scene,
                shade=shade,
                theme=visualizer_style,
            )
            return ass, overflow, problems

    def visualizer_scene(
        self,
        song_id: str,
        *,
        square_view: SquareView | None = None,
        wide_view: WideView | None = None,
        box_tone: ToneChoice | None = None,
        background: video_options.Background | None = None,
    ) -> dict[str, Any]:
        """앱 화면이 비주얼라이저를 직접 그리는 데 쓰는 자료. 칸 자리는 자막 배치와 같은 값이다."""
        square, wide = slots(square_view, wide_view, None)
        shade = self._preview_shade(song_id, box_tone, background)
        with self.lock:
            song = self.read(song_id)
            notes = self._saved_notes(song)
            if notes is None:
                raise ValueError(NO_NOTES)
        levels = self._vocal_levels(song_id) if needs_levels(square, wide) else ()
        return {
            "notes": [[note.start, note.end, note.midi] for note in notes],
            "levels": list(levels),
            "level_rate": LEVEL_RATE,
            "shade": [list(change) for change in shade.changes],
            "boxes": {"square": list(SQUARE), "wide": list(wide_box(square is not None))},
        }

    def timing_blocks(
        self, song_id: str, *, allow_unplaceable: bool = False, check_notes: bool = True
    ) -> list[dict[str, Any]]:
        with self.lock:
            song = self.read(song_id)
            units, aligned = self._timing_alignment(song, check_notes=check_notes)
            rows = timing.blocks(
                units,
                aligned,
                self.folder(song_id) / "char_timing.json",
                allow_unplaceable=allow_unplaceable,
            )
            return self._decorate_timing_blocks(song_id, rows)

    def vocal_notes(self, song_id: str) -> VocalNotes:
        """편집기가 보이고 고치는 음표. 지금 쓰는 음표와 자동 결과를 함께 준다."""
        with self.lock:
            song = self.read(song_id)
            notes = self._saved_notes(song)
            auto = self._auto_notes(song)
            if notes is None or auto is None:
                raise ValueError(NO_NOTES)
            return VocalNotes(notes, auto)

    def save_notes(self, song_id: str, notes: list[Note] | None) -> VocalNotes:
        """손으로 고친 음표를 저장한다. None이거나 자동 결과와 같으면 고친 것을 지운다."""
        with self.lock:
            saved = self.vocal_notes(song_id)
            auto = saved.auto
            path = self.folder(song_id) / NOTE_EDITS
            if notes is None or notes == auto:
                path.unlink(missing_ok=True)
                return VocalNotes(auto, auto)
            stems = cache.stem_headers(self.folder(song_id) / "stems")
            if stems is None:
                raise ValueError("보컬 분리 결과를 읽을 수 없습니다.")
            # 자동 음표의 끝은 분석 창 때문에 곡 끝을 조금 넘을 수 있다. 자동 결과와 이미
            # 저장한 음표의 끝까지는 받는다.
            ends = [rows[-1].end for rows in (auto, saved.notes) if rows]
            limit = max([stems[0][0][-1] / SAMPLE_RATE, *ends])
            _check_edited_notes(notes, limit)
            cache.save_melody_file(path, _note_edits_key(self.read(song_id)), notes)
            return VocalNotes(notes, auto)

    def _decorate_timing_blocks(
        self, song_id: str, rows: list[dict[str, Any]]
    ) -> list[dict[str, Any]]:
        try:
            raw = json.loads((self.folder(song_id) / "alignment.json").read_text(encoding="utf-8"))
            report = raw.get("report", {}) if isinstance(raw, dict) else {}
            if not isinstance(report, dict):
                report = {}
        except (OSError, ValueError):
            report = {}
        failed = report.get("failed_blocks", [])
        suspects = report.get("suspects", [])
        suspect_numbers = (
            {item.get("block") for item in suspects if isinstance(item, dict)}
            if isinstance(suspects, list)
            else set()
        )
        headers = cache.stem_headers(self.folder(song_id) / "stems")
        duration = (
            headers[0][0][1] / audio.SAMPLE_RATE if headers and headers[0][0][1] > 0 else None
        )
        for index, row in enumerate(rows):
            number = index + 1
            row["issue"] = (
                "failed"
                if isinstance(failed, list) and number in failed
                else "suspect"
                if number in suspect_numbers
                else None
            )
            row["resolved"] = row["issue"] is not None and row["modified"]
            # 자막은 위·아래 두 자리를 번갈아 쓰므로 충돌하는 것은 같은 자리 줄(±2)뿐이다.
            # 바로 앞뒤 줄과의 겹침은 출력에 문제가 없다. 최종 검증은 subtitles._blocks가 한다.
            row["allowed_start"] = (
                rows[index - 2]["chars"][-1]["end"]
                if index >= 2 and rows[index - 2]["chars"]
                else 0.0
            )
            row["allowed_end"] = (
                rows[index + 2]["chars"][0]["start"]
                if index + 2 < len(rows) and rows[index + 2]["chars"]
                else duration
                if duration is not None
                else max(row["hide"], row["chars"][-1]["end"] if row["chars"] else 0.0)
            )
        return rows

    def save_timing_blocks(
        self, song_id: str, updates: list[dict[str, Any]]
    ) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
        with self.lock:
            units, aligned = self._timing_alignment(self.read(song_id))
            path = self.folder(song_id) / "char_timing.json"
            data, rows, problems = timing.prepare_batch(path, units, aligned, updates)
            if any(problem["level"] == "error" for problem in problems):
                return rows, problems
            # 응답에 필요한 모든 조회를 파일 교체 전에 끝내 원자성을 유지한다.
            rows = self._decorate_timing_blocks(song_id, rows)
            timing._write(path, data, timing._counts([unit.text for unit in units]))
            return rows, problems

    def delete(self, song_id: str) -> Path:
        with self.lock:
            folder = self.folder(song_id)
            if not folder.is_dir():
                raise SongNotFound("곡을 찾을 수 없습니다.")
            target = self.root / ".deleted" / song_id
            if target.parent.is_symlink() or target.parent.resolve().parent != self.root.resolve():
                raise ValueError("삭제 보관함 경로가 올바르지 않습니다.")
            target.parent.mkdir(parents=True, exist_ok=True)
            if target.exists() or target.is_symlink():
                raise ValueError("삭제 보관함에 같은 곡 id가 이미 있습니다.")
            os.rename(folder, target)
            return target

    @staticmethod
    def _separation_input_sha(song: Song) -> str:
        """분리 입력의 sha. 영상 곡은 실제 분리에 들어가는 추출 음원 기준이라,
        다른 ffmpeg로 다시 추출해 소리가 달라지면 이전 처리 결과가 낡은 것으로 판정된다."""
        source = require_source(song)
        if source.video:
            assert source.audio_sha256 is not None
            return source.audio_sha256
        return source.sha256

    def _keys(
        self, song: Song
    ) -> tuple[dict[str, str | int], dict[str, str | int], dict[str, str | int] | None]:
        model_key = pipeline._cache_key(
            song.make_settings.model_id, video_source=require_source(song).video
        )
        source_sha = self._separation_input_sha(song)
        separation: dict[str, str | int] = {"input_sha": source_sha, "model_key": model_key}
        note_key = pitch.extractor_key(song.make_settings.pitch_extractor)
        notes = {**separation, "extractor_key": note_key, "version": melody.MELODY_CACHE_VERSION}
        alignment = None
        if song.has_lyrics:
            folder = self.folder(song.id) / "lyrics"
            main = folder / "lyrics.txt"
            extra = folder / "lyrics-extra.txt" if song.has_lyrics_extra else None
            try:
                lines, _ = lyrics.load(main, extra)
                alignment = pipeline.alignment_key(
                    source_sha, model_key, lines, song.make_settings.lyrics_lang
                )
                alignment["lyrics_file_sha"] = cache.file_sha256(main)
                alignment["lyrics_extra_sha"] = (
                    cache.file_sha256(extra) if extra is not None else ""
                )
            except (OSError, ValueError):
                alignment = None
        return separation, notes, alignment

    def status(
        self, song: Song, *, check_audio: bool = True, check_notes: bool = True
    ) -> dict[str, str]:
        folder = self.folder(song.id)
        records = song.results
        status = {
            key: "none" if getattr(records, key) is None else "stale"
            for key in ("separation", "notes", "alignment")
        }
        if song.source is None:
            return status
        try:
            source = folder / require_source(song).filename
            source_stat = source.stat()
            if check_audio:
                self.source_audio_path(song)
            if (
                source_stat.st_size != require_source(song).size
                or source_stat.st_mtime_ns != require_source(song).mtime_ns
            ):
                return status
            separation, notes, alignment = self._keys(song)
            headers = cache.stem_headers(folder / "stems")
            if headers is None:
                return status
            (voc_shape, voc_dtype), (acc_shape, acc_dtype) = headers
            if (
                records.separation == separation
                and voc_dtype == acc_dtype == np.float32
                and len(voc_shape) == 2
                and voc_shape[0] == 2
                and voc_shape[1] > 0
                and voc_shape == acc_shape
            ):
                status["separation"] = "ready"
            melody_key = f"{notes['extractor_key']}-v{notes['version']}"
            if (
                status["separation"] == "ready"
                and records.notes == notes
                and (
                    cache.load_melody_file(folder / "notes.json", melody_key) is not None
                    if check_notes
                    else (folder / "notes.json").is_file()
                )
            ):
                status["notes"] = "ready"
            if (
                alignment is not None
                and status["separation"] == "ready"
                and records.alignment == alignment
            ):
                align_key = {
                    k: v
                    for k, v in alignment.items()
                    if k not in ("lyrics_file_sha", "lyrics_extra_sha")
                }
                lines, _ = self._load_lyrics(song)
                if (
                    cache.load_alignment_file(folder / "alignment.json", align_key, len(lines))
                    is not None
                ):
                    status["alignment"] = "ready"
        except (OSError, ValueError, KeyError):
            pass
        return status

    def _load_lyrics(self, song: Song) -> tuple[list[str], list[lyrics.LyricUnit]]:
        folder = self.folder(song.id) / "lyrics"
        return lyrics.load(
            folder / "lyrics.txt", folder / "lyrics-extra.txt" if song.has_lyrics_extra else None
        )

    def _remember_alignment_log(
        self, song_id: str, path: str | None, result: str, key: dict[str, str | int]
    ) -> None:
        # 기록 링크 실패로 정렬 결과를 버리지 않는다.
        with suppress(OSError):
            _write_json(
                self.folder(song_id) / "last_alignment_log.json",
                json.dumps({"path": path, "result": result, "key": key}),
            )

    def _latest_alignment_result(self, song: Song) -> str | None:
        try:
            data = json.loads(
                (self.folder(song.id) / "last_alignment_log.json").read_text(encoding="utf-8")
            )
            if not isinstance(data, dict) or data.get("key") != self._keys(song)[2]:
                return None
            result = data.get("result")
            return result if result in {"success", "partial", "failure"} else None
        except (OSError, ValueError, TypeError, KeyError):
            return None

    def _latest_alignment_log(self, song_id: str) -> str | None:
        from thebooth import paths

        try:
            data = json.loads(
                (self.folder(song_id) / "last_alignment_log.json").read_text(encoding="utf-8")
            )
            candidate = Path(data["path"])
            folder = paths.align_log_dir().resolve()
            if (
                candidate.is_absolute()
                and candidate.parent.resolve() == folder
                and re.fullmatch(
                    r"align-\d{8}-\d{6}-" + re.escape(song_id) + r"(?:-\d+)?\.log", candidate.name
                )
                and candidate.is_file()
                and not candidate.is_symlink()
            ):
                return str(candidate)
        except (OSError, ValueError, TypeError, KeyError):
            pass
        return None

    def detail(self, song: Song, *, summary: bool = False) -> dict[str, Any]:
        count = 0
        block_count = 0
        lyrics_revision: str | None = None
        issues: dict[str, Any] | None = None
        has_ruby = False
        status = self.status(song, check_notes=not summary)
        note_count = 0
        notes_path: Path | None = None
        if not summary and status["notes"] == "ready" and song.results.notes is not None:
            notes_path, notes = self.notes_file(song)
            note_count = len(notes) if notes is not None else 0
        if song.has_lyrics:
            try:
                _, units = self._load_lyrics(song)
                has_ruby = any(unit.ruby for unit in units)
                block_count = len(units)
                alignment_key = self._keys(song)[2]
                if alignment_key is not None:
                    lyrics_revision = ":".join(
                        str(alignment_key[name])
                        for name in ("lyrics_file_sha", "lyrics_extra_sha", "language")
                    )
                counts: dict[str, int] = {}
                for unit in units:
                    key = timing.text_key(unit.text)
                    counts[key] = counts.get(key, 0) + 1
                data = timing._read(self.folder(song.id) / "char_timing.json")
                count = sum(
                    1
                    for key, entries in data.items()
                    if key in counts and isinstance(entries, list)
                    for item in entries
                    if isinstance(item, dict)
                    and type(item.get("occurrence")) is int
                    and 0 <= item["occurrence"] < counts[key]
                )
                if status["alignment"] == "ready":
                    try:
                        raw = json.loads(
                            (self.folder(song.id) / "alignment.json").read_text(encoding="utf-8")
                        )
                        report = raw.get("report") if isinstance(raw, dict) else None
                        if isinstance(report, dict):
                            rows = self.timing_blocks(song.id, check_notes=not summary)
                            issues = {
                                **report,
                                "resolved_blocks": [
                                    row["index"] + 1 for row in rows if row["modified"]
                                ],
                            }
                    except (OSError, ValueError, TypeError):
                        pass
            except (OSError, ValueError):
                pass
        result = {
            **song.model_dump(mode="json"),
            "status": status,
            "job": None,
            "unreadable": False,
            "timing_modified_blocks": count,
            "lyrics_block_count": block_count,
            "has_ruby": has_ruby,
            "lyrics_revision": lyrics_revision,
            "alignment_issues": issues,
            "last_alignment_log": self._latest_alignment_log(song.id),
            "last_alignment_result": self._latest_alignment_result(song),
            "preview_video": preview_video.status(self.folder(song.id), song),
        }
        if not summary:
            result["note_count"] = note_count
            revision: str | None = None
            guide_revision: str | None = None
            if status["separation"] == "ready":
                folder = self.folder(song.id)
                parts = [
                    timing.stem_key(folder / "stems" / f"{name}.npy", song.results.separation)
                    for name in ("vocals", "accompaniment")
                ]
                revision = ":".join(parts)
                if notes_path is not None and note_count:
                    guide_revision = timing.stem_key(notes_path, song.results.notes)
            result["playback_revision"] = revision
            result["guide_playback_revision"] = guide_revision
        return result

    def list(self) -> list[dict[str, Any]]:
        if not self.root.is_dir():
            return []
        items: list[dict[str, Any]] = []
        for folder in self.root.iterdir():
            if folder.name.startswith(".") or not ID_RE.fullmatch(folder.name):
                continue
            try:
                with self.lock:
                    if folder.is_symlink() or not folder.is_dir():
                        continue
                    song = self.read(folder.name)
                items.append(self.detail(song, summary=True))
            except Exception:
                items.append(
                    {
                        "id": folder.name,
                        "title": "읽을 수 없는 곡",
                        "added_at": None,
                        "status": {"separation": "none", "notes": "none", "alignment": "none"},
                        "has_lyrics": False,
                        "job": None,
                        "unreadable": True,
                    }
                )
        return sorted(items, key=lambda item: (item["added_at"] or "", item["id"]), reverse=True)

    def prepare_make(
        self,
        song_id: str,
        *,
        separator_factory: Callable[[], tuple[pipeline.Separator, str]] | None = None,
        pitch_factory: Callable[[], tuple[PitchExtractor, str]] | None = None,
        aligner_factory: Callable[[], tuple[Aligner, str]] | None = None,
    ) -> PreparedJob:
        from thebooth import align

        with self.lock:
            song = self.read(song_id)
            self._validate_settings(song.make_settings)
            source = self.folder(song_id) / require_source(song).filename
            if not source.is_file() or source.stat().st_size != require_source(song).size:
                raise ValueError("보관된 원곡이 없거나 변경되었습니다.")
            state = self.status(song, check_audio=False)
            file_paths: list[Path] = [source]
            model_id = None
            if state["separation"] != "ready" and separator_factory is None:
                models.require_installed(song.make_settings.model_id, self.models_root)
                model_id = song.make_settings.model_id
            pitch_checkpoint = None
            if state["notes"] != "ready" and pitch_factory is None:
                pitch_checkpoint = pitch.require_ready(
                    song.make_settings.pitch_extractor, self.models_root
                )
                file_paths.append(pitch_checkpoint)
            align_checkpoint = None
            if song.has_lyrics:
                self._load_lyrics(song)
                folder = self.folder(song_id) / "lyrics"
                file_paths.append(folder / "lyrics.txt")
                if song.has_lyrics_extra:
                    file_paths.append(folder / "lyrics-extra.txt")
                if state["alignment"] != "ready" and aligner_factory is None:
                    align_checkpoint = align.require_ready(self.models_root)
                    file_paths.append(align_checkpoint)
            return PreparedJob(
                tuple((p, p.stat().st_size) for p in file_paths),
                model_id,
                pitch_checkpoint,
                align_checkpoint,
            )

    def recheck(self, prepared: PreparedJob) -> None:
        if prepared.model_id is not None:
            models.require_installed(prepared.model_id, self.models_root)
        if prepared.ffmpeg is not None:
            from thebooth import tools

            if tools.ffmpeg_path(self.models_root) != prepared.ffmpeg:
                raise ValueError("준비된 ffmpeg 경로가 바뀌었습니다.")
        for path, size in prepared.files:
            try:
                valid = path.is_file() and path.stat().st_size == size
            except OSError as exc:
                if path == prepared.background_image:
                    raise ValueError("배경 이미지 파일을 확인할 수 없습니다.") from exc
                raise ValueError("준비된 파일을 확인할 수 없습니다. 먼저 만들기를 하세요.") from exc
            if not valid:
                if path == prepared.background_image and not path.is_file():
                    raise ValueError("배경 이미지 파일이 없습니다.")
                raise ValueError(f"준비된 파일이 없거나 크기가 바뀌었습니다: {path}")
        if prepared.source_snapshot is not None:
            path, size, mtime_ns = prepared.source_snapshot
            try:
                stat = path.stat()
            except OSError as exc:
                raise ValueError("준비된 원곡을 확인할 수 없습니다. 먼저 만들기를 하세요.") from exc
            if (stat.st_size, stat.st_mtime_ns) != (size, mtime_ns):
                raise ValueError("준비된 원곡이 변경되었습니다.")
        if prepared.background_image is not None:
            try:
                mtime_ns = prepared.background_image.stat().st_mtime_ns
            except OSError as exc:
                raise ValueError("배경 이미지 파일이 없습니다.") from exc
            if mtime_ns != prepared.background_mtime_ns:
                raise ValueError("준비된 배경 이미지가 변경되었습니다.")

    def _align(
        self,
        song: Song,
        mix: Audio,
        vocals: Audio,
        lyric: tuple[builtins.list[str], builtins.list[lyrics.LyricUnit]],
        reporter: Progress,
        checkpoint: Path | None,
        separator_factory: Callable[[], tuple[pipeline.Separator, str]] | None,
        aligner_factory: Callable[[], tuple[Aligner, str]] | None,
    ) -> tuple[Alignment, AlignmentReport]:
        """가사를 정렬한다. 카라오케 모델 곡이 크게 어긋나면 다른 모델의 보컬로 한 번 더 한다.

        카라오케 모델은 코러스를 반주로 보내서 정렬기가 들을 수 없는 가사가 생긴다.
        다시 뽑은 보컬은 정렬에만 쓰고 곡의 분리 결과는 바꾸지 않는다.
        """
        from thebooth.alignment_report import AlignmentFailed

        lines, units = lyric

        def attempt(sound: Audio) -> tuple[Alignment, AlignmentReport]:
            return pipeline.align_lyrics(
                sound,
                lines,
                song.make_settings.lyrics_lang,
                self.models_root,
                reporter,
                aligner_factory,
                checkpoint,
                units=units,
                source=song.id,
            )

        aligned: Alignment | None = None
        try:
            aligned, report = attempt(vocals)
        except AlignmentFailed as exc:
            # 예외를 보관하면 traceback이 정렬 모델을 붙잡으므로 결과만 남긴다.
            report = exc.report
        if song.make_settings.model_id == KARAOKE_MODEL and pipeline.badly_aligned(report):
            from thebooth.devices import release_memory

            reporter.check_cancelled()
            # 실패한 정렬의 모델은 예외가 사라진 지금에야 풀린다. 다음 모델을 올리기 전에 놓는다.
            release_memory()
            try:
                reporter.message("가사가 크게 어긋나 다른 모델의 보컬로 다시 정렬 중...")
                again, new_report = attempt(
                    self._other_vocals(song, mix, reporter, separator_factory)
                )
            except models.ModelNotInstalledError:
                reporter.message(
                    f"{ALIGN_VOCALS_MODEL} 모델을 받으면 다른 보컬로 다시 정렬할 수 있습니다."
                )
            except JobCancelled:
                raise
            except Exception as exc:
                reporter.message(f"다른 모델의 보컬로 정렬하지 못했습니다 ({type(exc).__name__}).")
            else:
                if pipeline.alignment_grade(new_report) > pipeline.alignment_grade(report):
                    return again, new_report
        if aligned is None:
            raise AlignmentFailed(report)
        return aligned, report

    def _other_vocals(
        self,
        song: Song,
        mix: Audio,
        reporter: Progress,
        separator_factory: Callable[[], tuple[pipeline.Separator, str]] | None,
    ) -> Audio:
        key = pipeline._cache_key(ALIGN_VOCALS_MODEL, video_source=require_source(song).video)
        saved = cache.load(self.cache_root, self._separation_input_sha(song), key)
        if saved is not None and saved.vocals.shape == mix.shape:
            return saved.vocals
        if separator_factory is None:
            models.require_installed(ALIGN_VOCALS_MODEL, self.models_root)
        stems, _ = pipeline.separate_audio(
            mix, ALIGN_VOCALS_MODEL, self.models_root, reporter, separator_factory
        )
        return np.asarray(stems.vocals, dtype=np.float32)

    def make(
        self,
        song_id: str,
        prepared: PreparedJob,
        *,
        progress: Progress | None = None,
        separator_factory: Callable[[], tuple[pipeline.Separator, str]] | None = None,
        pitch_factory: Callable[[], tuple[PitchExtractor, str]] | None = None,
        aligner_factory: Callable[[], tuple[Aligner, str]] | None = None,
    ) -> dict[str, Any]:
        reporter = progress or NullProgress()
        reporter.check_cancelled()
        self.recheck(prepared)
        with self.lock:
            song = self.read(song_id)
            folder = self.folder(song_id)
        reporter.stage("load")
        reporter.check_cancelled()
        source = folder / require_source(song).filename
        source_before = source.stat()
        mix = self.load_source_audio(song)
        if mix.shape[1] == 0:
            raise ValueError("오디오가 비어 있습니다.")
        digest = cache.file_sha256(source)
        source_stat = source.stat()
        if (
            digest != require_source(song).sha256
            or source_before.st_size != source_stat.st_size
            or source_before.st_mtime_ns != source_stat.st_mtime_ns
        ):
            raise ValueError("보관된 원곡이 변경되었습니다.")
        with self.lock:
            song = self.read(song_id)
            if require_source(song).mtime_ns != source_stat.st_mtime_ns:
                require_source(song).mtime_ns = source_stat.st_mtime_ns
                self.save(song)
            state = self.status(song)
            separation_key, note_key, alignment_key = self._keys(song)
        reporter.check_cancelled()
        model_key = str(separation_key["model_key"])
        sha = self._separation_input_sha(song)
        hits = {"separation": False, "notes": False, "alignment": False}
        stems = cache.load_stems(folder / "stems") if state["separation"] == "ready" else None
        if stems is not None and stems.vocals.shape != mix.shape:
            stems = None
        if stems is None:
            stems = cache.load(self.cache_root, sha, model_key)
            if stems is not None and not (
                stems.vocals.shape == stems.accompaniment.shape == mix.shape
                and stems.vocals.dtype == stems.accompaniment.dtype == np.float32
            ):
                stems = None
            if stems is None:
                reporter.stage("separate")
                reporter.check_cancelled()
                stems, _ = pipeline.separate_audio(
                    mix, song.make_settings.model_id, self.models_root, reporter, separator_factory
                )
                if not (stems.vocals.shape == stems.accompaniment.shape == mix.shape):
                    raise ValueError("분리 결과의 오디오 길이가 원곡과 다릅니다.")
                stems = Stems(
                    vocals=np.asarray(stems.vocals, dtype=np.float32),
                    accompaniment=np.asarray(stems.accompaniment, dtype=np.float32),
                )
            else:
                hits["separation"] = True
                reporter.message("분리 캐시 재사용")
            reporter.check_cancelled()
            with self.lock:
                current = self.read(song_id)
                # 두 파일을 교체하는 중 중단되면 옛 기록과 새 파일이 섞여 ready가 되지 않게 한다.
                current.results.separation = None
                self.save(current)
                cache.save_stems(folder / "stems", stems)
                current.results.separation = separation_key
                self.save(current)
        reporter.check_cancelled()
        melody_key = f"{note_key['extractor_key']}-v{note_key['version']}"
        notes = (
            cache.load_melody_file(folder / "notes.json", melody_key)
            if state["notes"] == "ready"
            else None
        )
        if notes is None:
            notes = cache.load_melody(self.cache_root, sha, model_key, melody_key)
            if notes is None:
                reporter.stage("pitch")
                reporter.message(f"음높이 추출 중 ({song.make_settings.pitch_extractor})...")
                reporter.check_cancelled()
                notes = pipeline.extract_notes(
                    stems.vocals,
                    song.make_settings.pitch_extractor,
                    self.models_root,
                    reporter,
                    pitch_factory,
                    prepared.pitch_checkpoint,
                )
            else:
                hits["notes"] = True
                reporter.message("음표 캐시 재사용")
            reporter.check_cancelled()
            with self.lock:
                cache.save_melody_file(folder / "notes.json", melody_key, notes)
                current = self.read(song_id)
                current.results.notes = note_key
                self.save(current)
        reporter.check_cancelled()
        if song.has_lyrics and alignment_key is not None and state["alignment"] != "ready":
            lines, units = self._load_lyrics(song)
            align_key = {
                k: v
                for k, v in alignment_key.items()
                if k not in ("lyrics_file_sha", "lyrics_extra_sha")
            }
            reporter.stage("align")
            aligned = cache.load_alignment(self.cache_root, align_key, len(lines))
            report = None
            if aligned is not None:
                from thebooth import align, alignment_report

                # 이전 버전이 남긴 정렬 캐시도 늘어진 음절 끝을 다시 자른다.
                cached_mono = align._mono16(stems.vocals)
                aligned, trims = alignment_report.tidy(aligned, cached_mono)
                report = alignment_report.analyze(aligned, units, cached_mono)
                alignment_report.review_blocks(report, aligned, units, cached_mono, trims)
                if report.failed_blocks or report.result == "failure":
                    aligned, report = None, None
            if aligned is None:
                reporter.message("가사 강제 정렬 중 (Whisper large-v3)...")
                reporter.check_cancelled()
                from thebooth.alignment_report import AlignmentFailed

                try:
                    aligned, report = self._align(
                        song,
                        mix,
                        stems.vocals,
                        (lines, units),
                        reporter,
                        prepared.align_checkpoint,
                        separator_factory,
                        aligner_factory,
                    )
                except AlignmentFailed as exc:
                    self._remember_alignment_log(
                        song_id, exc.report.log_path, "failure", alignment_key
                    )
                    raise
                except JobCancelled:
                    raise
                except Exception:
                    self._remember_alignment_log(song_id, None, "failure", alignment_key)
                    raise
                self._remember_alignment_log(song_id, report.log_path, report.result, alignment_key)
            else:
                hits["alignment"] = True
                reporter.message("정렬 캐시 재사용")
                self._remember_alignment_log(song_id, None, "success", alignment_key)
            reporter.check_cancelled()
            cache.save_alignment_file(
                folder / "alignment.json",
                align_key,
                aligned,
                report.detail() if report is not None else None,
            )
            with self.lock:
                current = self.read(song_id)
                current.results.alignment = alignment_key
                self.save(current)
        result: dict[str, Any] = {
            "song_id": song_id,
            "cache_hit": hits,
            "status": self.status(self.read(song_id)),
        }
        if require_source(song).video and preview_video.status(folder, song) != "ready":
            reporter.check_cancelled()
            # 이 지점 이후에는 만들기 결과가 이미 저장되어 사본 취소만 경고로 남긴다.
            reporter.stage("proxy")
            try:
                preview_video.create(self, song, reporter)
            except JobCancelled:
                result["warning"] = "미리보기 영상은 편집기를 열 때 다시 만듭니다."
            except Exception as exc:
                # jobs가 library를 가져오므로 순환 import를 피해 여기서 가져온다.
                from thebooth.jobs import log_unexpected

                log_unexpected(exc)
                result["warning"] = (
                    "미리보기 영상을 만들지 못했습니다. 편집기에서 다시 만들 수 있습니다."
                )
        return result

    def prepare_export(
        self,
        song_id: str,
        options: ExportSettings,
        *,
        video_renderer: Callable[[Path | None, Path, Path], None] | None = None,
    ) -> PreparedJob:
        from thebooth import tools

        with self.lock:
            song = self.read(song_id)
            folder = self.folder(song_id)
            chosen_background = (
                selected_background(
                    options.background, require_source(song).video, song.background is not None
                )
                if _shows_screen(options)
                else None
            )
            source = folder / require_source(song).filename
            try:
                source_stat = source.stat()
            except OSError as exc:
                raise ValueError("보관된 원곡이 없습니다. 먼저 만들기를 하세요.") from exc
            image = (
                folder / song.background.filename
                if chosen_background == "image" and song.background is not None
                else None
            )
            state = self.status(song, check_audio=False)
            if state["separation"] != "ready" or (options.guide and state["notes"] != "ready"):
                raise ValueError("먼저 만들기를 하세요. 분리 또는 음표 결과가 없습니다.")
            if not options.output_dir.is_dir():
                raise ValueError("저장 폴더가 없습니다.")
            files = [
                source,
                folder / "stems" / "vocals.npy",
                folder / "stems" / "accompaniment.npy",
            ]
            square, wide = slots(options.square_view, options.wide_view, options.pitch_bars)
            draw_bars = (
                _shows_screen(options)
                and (square is not None or wide is not None)
                and state["notes"] == "ready"
            )
            if (
                options.guide
                or draw_bars
                or ("boothplay" in options.formats and state["notes"] == "ready")
            ):
                files.append(folder / "notes.json")
                if (folder / NOTE_EDITS).is_file():
                    files.append(folder / NOTE_EDITS)
            image_mtime_ns = None
            if _shows_screen(options):
                if options.lyrics is not False:
                    if not song.has_lyrics or state["alignment"] != "ready":
                        subject = "MP4는" if "mp4" in options.formats else f"{PRACTICE_LABEL}은"
                        raise ValueError(f"{subject} 가사를 추가하고 먼저 만들기를 하세요.")
                    try:
                        self._load_lyrics(song)
                    except OSError as exc:
                        raise ValueError(
                            "가사 파일을 확인할 수 없습니다. 먼저 만들기를 하세요."
                        ) from exc
                    files.extend([folder / "lyrics" / "lyrics.txt", folder / "alignment.json"])
                    if song.has_lyrics_extra:
                        files.append(folder / "lyrics" / "lyrics-extra.txt")
                if image is not None:
                    validate_background(image)
                    files.append(image)
                    try:
                        image_mtime_ns = image.stat().st_mtime_ns
                    except OSError as exc:
                        raise ValueError("배경 이미지 파일이 없습니다.") from exc
            try:
                file_sizes = tuple((path, path.stat().st_size) for path in files)
            except OSError as exc:
                raise ValueError("준비된 파일을 확인할 수 없습니다. 먼저 만들기를 하세요.") from exc
            ffmpeg = None
            if chosen_background == "source":
                try:
                    ffmpeg = tools.ffmpeg_path(self.models_root)
                except models.ModelNotInstalledError as exc:
                    raise ValueError(VIDEO_FFMPEG_MISSING) from exc
            renders = "mp4" in options.formats and video_renderer is None
            if renders or "boothplay" in options.formats:
                if ffmpeg is None:
                    ffmpeg = tools.ffmpeg_path(self.models_root)
                try:
                    if renders and (options.lyrics is not False or options.title_card is not None):
                        tools.check_ass(ffmpeg)
                    file_sizes += ((ffmpeg, ffmpeg.stat().st_size),)
                except OSError as exc:
                    raise ValueError("준비된 ffmpeg를 확인할 수 없습니다.") from exc
            prepared = PreparedJob(
                file_sizes,
                ffmpeg=ffmpeg,
                source_snapshot=(source, source_stat.st_size, source_stat.st_mtime_ns),
                background=chosen_background,
                background_image=image,
                background_mtime_ns=image_mtime_ns,
                visualizer=(square, wide) if draw_bars else None,
            )
        if chosen_background == "source":
            assert ffmpeg is not None
            if not validate_video(source, ffmpeg):
                raise ValueError(VIDEO_UNREADABLE)
        boxed = options.lyrics is not False and _boxed(options, chosen_background)
        if _shows_screen(options) and (draw_bars or boxed):
            behind = source if chosen_background == "source" else image
            prepared = replace(
                prepared,
                shade=_shade(options.box_tone, behind, ffmpeg, still=chosen_background == "image"),
            )
        with self.lock:
            current = self.read(song_id)
            if (
                require_source(current).filename != require_source(song).filename
                or require_source(current).sha256 != require_source(song).sha256
            ):
                raise ValueError("준비된 원곡이 변경되었습니다.")
            if image is not None and current.background != song.background:
                raise ValueError("준비된 배경 이미지가 변경되었습니다.")
            self.recheck(prepared)
            if (
                current.results != song.results
                or current.make_settings != song.make_settings
                or current.has_lyrics != song.has_lyrics
                or current.has_lyrics_extra != song.has_lyrics_extra
            ):
                raise ValueError("곡이 변경되었습니다. 먼저 만들기를 하세요.")
            return prepared

    def export(
        self,
        song_id: str,
        options: ExportSettings,
        prepared: PreparedJob,
        *,
        progress: Progress | None = None,
        video_renderer: Callable[[Path | None, Path, Path], None] | None = None,
        guide_revision: int | None = None,
        live_frames: FrameRequests | None = None,
        visualizer_style: VisualizerStyle = "smooth",
    ) -> ExportResult:
        """비주얼라이저 레이어는 앱이 그려 `live_frames`로 보낸 프레임을 받는다(`visualizer.live`).

        비주얼라이저를 고른 MP4는 `live_frames`가 있어야 한다(`video_renderer`가 렌더 전체를
        대신하는 테스트는 예외).
        """
        if (
            prepared.visualizer
            and "mp4" in options.formats
            and live_frames is None
            and video_renderer is None
        ):
            raise ValueError(VISUALIZER_NEEDS_APP)
        reporter = progress or NullProgress()
        reporter.check_cancelled()
        self.recheck(prepared)
        with self.lock:
            song = self.read(song_id)
            source = self.folder(song_id) / require_source(song).filename
        source_before = source.stat()
        if cache.file_sha256(source) != require_source(song).sha256:
            raise ValueError("보관된 원곡이 변경되었습니다.")
        self._cleanup_exports(options.output_dir)
        self._cleanup_exports(self._export_work_root())
        with self.lock:
            song = self.read(song_id)
            state = self.status(song, check_audio=False)
            if (
                state["separation"] != "ready"
                or (options.guide and state["notes"] != "ready")
                or (
                    _shows_screen(options)
                    and options.lyrics is not False
                    and state["alignment"] != "ready"
                )
            ):
                raise ValueError("곡이 변경되었습니다. 먼저 만들기를 하세요.")
            folder = self.folder(song_id)
            _, _, alignment_key = self._keys(song)
            bar_notes = self._saved_notes(song) if prepared.visualizer else None
            if prepared.visualizer and bar_notes is None:
                raise ValueError("곡이 변경되었습니다. 먼저 만들기를 하세요.")
            practice_notes = (
                self._saved_notes(song)
                if "boothplay" in options.formats and state["notes"] == "ready"
                else None
            )
            units: list[lyrics.LyricUnit] = []
            aligned = None
            timing_overrides: dict[int, list[tuple[float, float]]] = {}
            if _shows_screen(options) and options.lyrics is not False:
                lines, units = self._load_lyrics(song)
                assert alignment_key is not None
                align_key = {
                    k: v
                    for k, v in alignment_key.items()
                    if k not in ("lyrics_file_sha", "lyrics_extra_sha")
                }
                aligned = cache.load_alignment_file(
                    folder / "alignment.json", align_key, len(lines)
                )
                if aligned is None:
                    raise ValueError("가사 정렬 결과를 읽을 수 없습니다. 먼저 만들기를 하세요.")
                timing_overrides, _ = self._subtitle_overrides(song_id, units, aligned)
            # 파일 이름은 그때그때 곡 제목에서 다시 채우므로 기본값에 남기지 않는다
            saved_options = options.model_copy(update={"file_name": None})
            if (
                guide_revision is not None
                and self._guide_revisions.get(song_id, 0) != guide_revision
            ):
                # 내보내는 동안 편집기 믹서에서 바꾼 값만 남긴다
                current = song.export_defaults
                changed = self._mixer_changes.get(song_id, {})
                kept = {
                    name: getattr(current, name)
                    for name, revision in changed.items()
                    if revision > guide_revision
                    and current is not None
                    and getattr(current, name) is not None
                }
                if "variants" in kept:
                    # 믹서는 첫 항목만 바꾼다 — 내보낸 나머지 키는 남긴다
                    kept["variants"] = with_mixer_key(options.variants, kept["variants"][0])
                saved_options = saved_options.model_copy(update=kept)
            if not song.has_lyrics or state["alignment"] != "ready":
                previous_lyrics = (
                    song.export_defaults.lyrics
                    if isinstance(song.export_defaults, ExportSettings)
                    else None
                )
                song.export_defaults = saved_options.model_copy(update={"lyrics": previous_lyrics})
            else:
                song.export_defaults = saved_options
            self.save(song)
        audio_sha_before = require_source(song).audio_sha256
        mix = self.load_source_audio(song)
        if require_source(song).audio_sha256 != audio_sha_before:
            raise ValueError(
                "원본 영상에서 추출 음원을 다시 만들었는데 이전과 달라졌습니다. "
                "만들기를 다시 해 주세요."
            )
        source_after = source.stat()
        if (
            source_before.st_size != source_after.st_size
            or source_before.st_mtime_ns != source_after.st_mtime_ns
        ):
            raise ValueError("보관된 원곡이 변경되었습니다.")
        stems = cache.load_stems(folder / "stems")
        if stems is None or not (stems.vocals.shape == stems.accompaniment.shape == mix.shape):
            raise ValueError("분리 결과를 읽을 수 없습니다. 먼저 만들기를 하세요.")
        scene = None
        if bar_notes and prepared.visualizer:
            square, wide = prepared.visualizer
            levels = vocal_levels(stems.vocals) if needs_levels(square, wide) else ()
            scene = Scene(bar_notes, square, wide, levels)
        notes = None
        if options.guide:
            notes = self._saved_notes(song)
            if notes is None:
                raise ValueError("음표 결과를 읽을 수 없습니다. 먼저 만들기를 하세요.")
        from thebooth import playback  # playback이 library를 가져오므로 여기서 가져온다

        completed: list[dict[str, Any]] = []
        partial: dict[str, Path] = {}
        spans = _key_spans(options)
        variants = options.variants if _has_keys(options) else []
        practice = "boothplay" in options.formats
        reporter.stage("export", (len(variants) + practice) * KEY_UNITS)
        try:
            for index, variant in enumerate(variants):
                reporter.check_cancelled()
                base = index * KEY_UNITS
                label = key_label(variant)
                reporter.message(
                    f"{index + 1}/{len(options.variants)} · {label} · 오디오 만드는 중"
                )
                targets = available_paths(
                    options.output_dir, options.file_name or song.title, variant
                )
                item: dict[str, Any] = {
                    "key": variant.key,
                    "gender": variant.gender,
                    "label": label,
                    "paths": {},
                }
                completed.append(item)
                semitones = keys.total_semitones(variant.gender, variant.key)
                # 편집기 믹서에서 이 키로 곡 전체를 들어 봤다면 그 결과를 다시 쓴다
                # (키 변경이 내보내기에서 가장 오래 걸린다)
                reused = (
                    playback.load_cached(self, song, "mr", options.mr_method, semitones)
                    if semitones
                    else None
                )
                shifted = (
                    reused
                    if reused is not None and reused.shape == mix.shape
                    else pipeline.mix_audio(mix, stems, semitones, options.mr_method)
                )
                del reused
                if notes is not None:
                    shifted = pipeline.add_guide(
                        shifted, notes, stems.vocals, semitones, options.guide_level_db
                    )
                # 작업 파일(오디오·자막·ffmpeg 출력)은 보호 폴더(문서 등) 밖인 앱 캐시에서 만든다.
                # 내보내기 폴더에는 _publish만 쓴다. 성공·실패·취소 모두 with를 나가며 지운다.
                # 작업 폴더의 입출력 실패는 줄인 문구로 바꾼다(캐시 경로·원문은 stderr에만).
                with _export_work_errors(), self._export_workspace() as work:
                    tmp = Path(work)
                    mr = tmp / "audio.mp3"
                    audio.write_mp3(mr, shifted)
                    reporter.check_cancelled()
                    if "mp3" in options.formats:
                        _publish(mr, targets["mp3"], reporter)
                        item["paths"]["mp3"] = targets["mp3"]
                        partial[f"export_{index + 1}_mp3"] = targets["mp3"]
                    reporter.advance(base + spans["audio"][1])
                    if options.save_vocals:
                        vocal = tmp / "vocals.mp3"
                        cached_vocals = (
                            playback.load_cached(self, song, "vocals", options.mr_method, semitones)
                            if semitones
                            else None
                        )
                        audio.write_mp3(
                            vocal,
                            cached_vocals
                            if cached_vocals is not None
                            and cached_vocals.shape == stems.vocals.shape
                            else audio.shift_key(stems.vocals, semitones),
                        )
                        del cached_vocals
                        reporter.check_cancelled()
                        _publish(vocal, targets["vocals"], reporter)
                        item["paths"]["vocals"] = targets["vocals"]
                        partial[f"export_{index + 1}_vocals"] = targets["vocals"]
                        reporter.advance(base + spans["vocals"][1])
                    if "mp4" in options.formats:
                        ass = tmp / "subtitles.ass" if _subtitled(options) else None
                        chosen_background = prepared.background
                        background = prepared.background_image
                        if ass is not None:
                            extras: video_options.SubtitleExtras = {}
                            if (
                                options.ruby
                                or options.title_card is not None
                                or options.countdown is not None
                            ):
                                extras = {
                                    "ruby": bool(options.ruby),
                                    "title": song.title,
                                    "artist": song.artist,
                                    "title_card": options.title_card.seconds
                                    if options.title_card
                                    else None,
                                    "countdown": options.countdown.min_gap
                                    if options.countdown
                                    else None,
                                }
                            pipeline.write_subtitles(
                                ass,
                                units,
                                aligned or [],
                                resolution=options.resolution,
                                box=_boxed(options, chosen_background),
                                box_opacity=options.box_opacity,
                                overrides=timing_overrides,
                                visualizer=scene,
                                shade=prepared.shade,
                                theme=visualizer_style,
                                **extras,
                            )
                            reporter.check_cancelled()
                            _publish(ass, targets["ass"], reporter)
                            item["paths"]["ass"] = targets["ass"]
                            partial[f"export_{index + 1}_ass"] = targets["ass"]
                            reporter.advance(base + spans["subtitles"][1])
                        reporter.message(
                            f"{index + 1}/{len(options.variants)} · {label} · MP4 렌더 중"
                        )
                        mp4 = tmp / "video.mp4"
                        start, end = spans["video"]
                        layer = self._live_layer(
                            live_frames,
                            video_renderer,
                            scene,
                            semitones,
                            options,
                            visualizer_style,
                            prepared.shade,
                            mr,
                            reporter,
                        )
                        with layer as live:
                            pipeline.render_video(
                                ass,
                                mr,
                                mp4,
                                prepared.ffmpeg,
                                SpanProgress(reporter, base + start, end - start),
                                video_renderer,
                                background=background,
                                source_video=source if chosen_background == "source" else None,
                                resolution=options.resolution,
                                live=live,
                            )
                        reporter.check_cancelled()
                        _publish(mp4, targets["mp4"], reporter)
                        item["paths"]["mp4"] = targets["mp4"]
                        partial[f"export_{index + 1}_mp4"] = targets["mp4"]
                reporter.advance(base + KEY_UNITS)
                reporter.check_cancelled()
            if practice:
                reporter.message(f"{PRACTICE_LABEL} 만드는 중")
                path = self._export_practice(
                    song,
                    options,
                    prepared,
                    _PracticeScreen(
                        units, aligned or [], timing_overrides, scene, practice_notes or []
                    ),
                    visualizer_style,
                    SpanProgress(reporter, len(variants) * KEY_UNITS, KEY_UNITS),
                )
                completed.append({"label": PRACTICE_LABEL, "paths": {"boothplay": path}})
                partial[f"export_{len(completed)}_boothplay"] = path
                reporter.advance((len(variants) + 1) * KEY_UNITS)
                reporter.check_cancelled()
            return ExportResult(completed)
        except BaseException as exc:
            if isinstance(exc, JobCancelled):
                exc.partial = partial or None
            elif partial:
                exc.__dict__["_thebooth_partial"] = partial.copy()
            raise

    def _export_practice(
        self,
        song: Song,
        options: ExportSettings,
        prepared: PreparedJob,
        screen: _PracticeScreen,
        visualizer_style: VisualizerStyle,
        reporter: Progress,
    ) -> Path:
        from thebooth import playback

        assert prepared.ffmpeg is not None
        folder = self.folder(song.id)
        scene = screen.scene
        steps = dict(PRACTICE_WEIGHTS)
        if (
            prepared.background != "source"
            or preview_video.status(folder, self.read(song.id)) == "ready"
        ):
            del steps["proxy"]
        total = sum(steps.values())
        reporter.stage("practice", total)
        start = 0
        spans: dict[str, SpanProgress] = {}
        for step, weight in steps.items():
            spans[step] = SpanProgress(reporter, start, weight)
            start += weight
        if "proxy" in spans:
            with _export_work_errors():
                preview_video.create(self, song, spans["proxy"])
        background = practice_file.Background("solid")
        if prepared.background == "source":
            background = practice_file.Background("video", folder / "preview" / "video.mp4")
        elif prepared.background_image is not None:
            background = practice_file.Background("image", prepared.background_image)
        texts: dict[VisualizerStyle, str] = {}
        if _subtitled(options):
            for theme in get_args(VisualizerStyle):
                texts[theme], _ = subtitles.generate_with_warnings(
                    screen.units,
                    screen.aligned,
                    resolution=options.resolution,
                    box=_boxed(options, prepared.background),
                    box_opacity=options.box_opacity,
                    overrides=screen.overrides,
                    ruby=bool(options.ruby),
                    title=song.title,
                    artist=song.artist,
                    title_card=options.title_card.seconds if options.title_card else None,
                    countdown=options.countdown.min_gap if options.countdown else None,
                    visualizer=scene,
                    shade=prepared.shade,
                    faces=phone_fonts.faces(),
                    theme=theme,
                )
        first = options.variants[0]
        content = practice_file.Content(
            # 프로젝트 파일이 없는 이전 곡은 곡 번호에서 늘 같은 ID를 만든다.
            project_id=song.project.id
            if song.project is not None
            else uuid.uuid5(uuid.NAMESPACE_OID, f"thebooth:{song.id}").hex,
            title=song.title,
            artist=song.artist,
            semitones=keys.total_semitones(first.gender, first.key),
            guide=options.guide,
            guide_level_db=options.guide_level_db,
            resolution=options.resolution,
            notes=screen.notes,
            subtitles=texts.pop("smooth", None),
            theme_subtitles=texts,
            background=background,
            visualizer=practice_file.Visualizer(
                square=scene.square,
                wide=scene.wide,
                style=visualizer_style,
                opacity=options.box_opacity,
                levels=scene.levels,
                level_rate=LEVEL_RATE,
                shade=prepared.shade.changes,
                boxes={"square": SQUARE, "wide": wide_box(scene.square is not None)},
            )
            if scene is not None
            else None,
        )
        with _export_work_errors(), self._export_workspace() as work:
            tmp = Path(work)
            tracks = {}
            kinds: tuple[Literal["mr", "vocals"], ...] = ("mr", "vocals")
            for kind in kinds:
                reporter.check_cancelled()
                wav, gain = playback.track(self, song, kind, options.mr_method)
                tracks[kind] = practice_file.encode(
                    wav, gain, tmp / f"{kind}.m4a", prepared.ffmpeg, spans[kind]
                )
            bundle = tmp / f"practice{practice_file.SUFFIX}"
            practice_file.write(bundle, content, tracks["mr"], tracks["vocals"], reporter)
            reporter.check_cancelled()
            # 폰용 연습 파일은 키마다 만들지 않으므로 이름에 키를 붙이지 않는다.
            name = safe_title(options.file_name or song.title)
            target = _numbered_path(options.output_dir, name, practice_file.SUFFIX)
            _publish(bundle, target, reporter)
        return target

    @staticmethod
    def _live_layer(
        live_frames: FrameRequests | None,
        video_renderer: Callable[[Path | None, Path, Path], None] | None,
        scene: Scene | None,
        semitones: int,
        options: ExportSettings,
        visualizer_style: VisualizerStyle,
        shade: Shade,
        sound: Path,
        reporter: Progress,
    ) -> AbstractContextManager[FrameRequest | None]:
        """앱이 그려 보낼 레이어 요청. 그릴 레이어가 없거나 렌더를 대신하면 None을 내는 빈 문맥."""
        if live_frames is None or video_renderer is not None or scene is None:
            return nullcontext()
        request = FrameRequest(
            notes=transpose(scene.notes, semitones),
            levels=scene.levels,
            shade=shade,
            square=scene.square,
            wide=scene.wide,
            style=visualizer_style,
            opacity=options.box_opacity,
            resolution=options.resolution,
            duration=video.audio_duration(sound, progress=reporter),
        )
        return live_frames.open(request)

    def _export_work_root(self) -> Path:
        return self.cache_root / "exports"

    def _export_workspace(self) -> tempfile.TemporaryDirectory[str]:
        """내보내기 한 건(키 하나)의 작업 폴더를 앱 캐시 아래에 만든다.

        ffmpeg·mp3 인코딩 같은 외부 도구 출력과 중간 파일을 여기에 두는 이유:
        내보내기 폴더는 보통 문서 폴더라 Windows 랜섬웨어 방지(제어된 폴더 액세스)가
        허용한 실행 파일만 쓸 수 있다. 앱 캐시는 보호 폴더 밖이라 ffmpeg.exe를 허용 목록에
        넣지 않아도 되고, 내보내기 폴더에는 _publish(이 파이썬 프로세스)만 쓴다.
        대신 중간 파일은 앱 캐시가 있는 드라이브의 공간을 쓴다.

        정리 실패(Windows에서 백신·색인이 방금 쓴 파일을 붙잡는 WinError 32 등)는 무시한다.
        이미 결과를 넣은 내보내기를 실패로 바꾸거나 취소를 덮지 않게 하고, 남은 폴더는
        다음 내보내기의 _cleanup_exports(한 시간 지난 것)가 지운다.
        """
        root = self._export_work_root()
        root.mkdir(parents=True, exist_ok=True)
        return tempfile.TemporaryDirectory(
            dir=root, prefix=".thebooth-export-", ignore_cleanup_errors=True
        )

    @staticmethod
    def _cleanup_exports(folder: Path) -> None:
        # 남은 작업 폴더(강제 종료 등)를 정리한다. 내보내기 폴더 쪽은 이전 버전이 남긴 것이다.
        try:
            for path in folder.glob(".thebooth-export-*"):
                try:
                    if (
                        not path.is_symlink()
                        and path.is_dir()
                        and path.stat().st_mtime < time.time() - 3600
                    ):
                        shutil.rmtree(path, ignore_errors=True)
                except OSError:
                    continue
        except OSError:
            pass
