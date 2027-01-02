"""곡 폴더의 song.json에 저장하는 자료와 그 규칙."""

from __future__ import annotations

import re
from datetime import datetime
from typing import Literal, TypedDict

from pydantic import Field, field_validator, model_validator

from thebooth.export_settings import (
    Countdown,
    ExportSettings,
    ScreenSettings,
    TitleCard,
    without_legacy_style,
)
from thebooth.slot_media import LandscapeFiles, PortraitFiles
from thebooth.strict_model import StrictModel
from thebooth.subtitle_look import SubtitleExtras
from thebooth.video_options import IMAGE_EXTENSIONS

ID_RE = re.compile(r"^[0-9]{8}-[0-9a-f]{6}$", re.ASCII)
SHA_RE = re.compile(r"^[0-9a-f]{64}$", re.ASCII)
PROJECT_ID_RE = re.compile(r"^[0-9a-f]{32}$", re.ASCII)
NO_SOURCE = "음원을 먼저 넣어 주세요."
UNTITLED = "제목 없음"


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
    # 세로 화면의 칸에 넣은 사진과 영상, 가로 화면의 트래커 뒤에 깐 것. 없으면 직렬화하지 않는다.
    slot_media: PortraitFiles = Field(default_factory=dict, exclude_if=lambda files: not files)
    landscape_media: LandscapeFiles = Field(
        default_factory=dict, exclude_if=lambda files: not files
    )
    make_settings: MakeSettings
    has_lyrics: bool
    has_lyrics_extra: bool
    results: ResultKeys
    # 가사를 넣는 동안 분리와 음표만 만들고 만들기는 아직 하지 않은 곡. 아니면 직렬화하지 않는다.
    sound_only: bool = Field(default=False, exclude_if=lambda value: not value)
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


type StageStatus = Literal["none", "ready", "stale"]


class SongStatus(TypedDict):
    """처리 단계마다 결과가 지금 곡과 맞는지."""

    separation: StageStatus
    notes: StageStatus
    alignment: StageStatus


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


def subtitle_extras(
    song: Song, ruby: bool | None, title_card: TitleCard | None, countdown: Countdown | None
) -> SubtitleExtras:
    return SubtitleExtras(
        ruby=bool(ruby),
        title=song.title,
        artist=song.artist,
        title_card=title_card.seconds if title_card else None,
        countdown=countdown.min_gap if countdown else None,
    )
