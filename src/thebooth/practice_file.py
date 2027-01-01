"""폰용 연습 파일(`.boothplay`). 폰 앱이 이 파일 하나와 앱에 든 글꼴만으로 연습 화면을 연다.

zip 묶음이고 맨 뒤에 `manifest.json`이 있다. 자막은 기본 테마(`subtitles`)와 폰에서 고를 수 있는
다른 테마(`theme_subtitles`)를 함께 담는다. 색만 다른 테마는 담지 않고 폰 앱이 기본 자막의 색을
바꾼다. 소리·배경과 칸에 넣은 사진·영상은 이미 압축돼 있어 그대로 담고 글자 자료만 압축한다.
이 컴퓨터의 경로와 원곡 파일, 배경 사진의 위치·기기 정보는 담지 않는다.
읽는 쪽: `app/src/renderer/src/features/practice/file/practiceFile.ts`.
"""

from __future__ import annotations

import hashlib
import json
import wave
import zipfile
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from functools import partial
from pathlib import Path
from typing import IO, TYPE_CHECKING, TypedDict

from thebooth import audio, image_metadata, phone_fonts, video
from thebooth.progress import Progress
from thebooth.screen_layout import SMALL_AREAS, MediaSlot, OutlineArea
from thebooth.slot_media import MediaKind
from thebooth.tone import Tone
from thebooth.tracker_color import TrackerPaint
from thebooth.visualizer.common import (
    SMALL_STYLES,
    LyricWord,
    ScreenTheme,
    SlotSources,
    VisualizerStyle,
)
from thebooth.visualizer.payload import SceneLayout, VisualizerBoxes
from thebooth.visualizer.sound import VisualizerSound

if TYPE_CHECKING:
    from thebooth.melody import Note

FORMAT = "thebooth-practice"
VERSION = 1
# 레이아웃이나 새 비주얼라이저, 외곽선을 끈 칸을 모르는 폰 앱이 잘못 그리지 않게,
# 담았을 때만 올린다.
LAYOUT_VERSION = 2
SUFFIX = ".boothplay"
MANIFEST = "manifest.json"
AUDIO_BITRATE = "192k"
# AAC 인코더가 앞에 붙이는 샘플 수. m4a의 편집 목록을 읽는 디코더는 스스로 빼고, 읽지 않는
# 디코더에서는 읽는 쪽이 이 값과 원래 길이로 알아내 뺀다.
AUDIO_PRIMING = 1024
_CHUNK = 1024 * 1024
# 테마를 고를 수 있는 폰 앱은 폰의 테마로 그리고 이 값을 보지 않는다. 그 전 폰 앱(0.12.0까지)은
# 여기 적힌 값으로 그리고, smooth·dots가 아니면 파일을 열지 않는다.
_PHONE_STYLES: dict[VisualizerStyle, str] = {"dots": "dots", "rpg": "dots"}
# 0.16.0까지의 폰 앱은 `theme`이 이 셋이 아니면 파일을 열지 않는다. 그 뒤에 더한 테마는
# `new_theme`에 적고 `theme`에는 기본 테마를 적는다.
_KNOWN_THEMES: frozenset[ScreenTheme] = frozenset(("default", "terminal", "rpg"))


@dataclass(frozen=True)
class Background:
    kind: str  # solid·image·video
    file: Path | None = None


@dataclass(frozen=True)
class Visualizer:
    square: str | None
    wide: str | None
    style: VisualizerStyle
    opacity: int
    levels: Sequence[float]
    level_rate: int
    shade: Sequence[tuple[float, Tone]]
    boxes: VisualizerBoxes
    second: str | None = None
    small: tuple[str | None, ...] = ()
    sound: VisualizerSound | None = None
    sources: SlotSources = SlotSources()
    words: Sequence[LyricWord] = ()
    outlines_off: Sequence[OutlineArea] = ()
    # 트래커를 그리는 칸에서 고른 색과, 그 뒤에 깐 사진·영상에서 잰 것
    trackers: TrackerPaint = field(default_factory=TrackerPaint)

    @property
    def bare(self) -> list[OutlineArea]:
        """그리는 칸 중 외곽선이 없는 것."""
        drawn = {name for name, style in self.styles.items() if style is not None}
        return [area for area in self.outlines_off if area in drawn]

    @property
    def styles(self) -> dict[str, str | None]:
        names = ("square", "wide", "second", *SMALL_AREAS)
        return dict(zip(names, (self.square, self.wide, self.second, *self.small), strict=False))


@dataclass(frozen=True)
class SlotFile:
    """칸에 비주얼라이저 대신, 또는 트래커 뒤에 넣은 사진이나 영상."""

    kind: MediaKind
    file: Path


@dataclass(frozen=True)
class Portrait:
    """폰을 세웠을 때의 화면. 배경·테마·글꼴은 가로 화면과 함께 쓴다."""

    layout: SceneLayout
    subtitles: dict[VisualizerStyle, str]
    visualizer: Visualizer | None
    # 자리는 `layout`의 `media`에 있다
    media: dict[MediaSlot, SlotFile] = field(default_factory=dict)


@dataclass(frozen=True)
class Content:
    project_id: str
    title: str
    artist: str | None
    semitones: int
    guide: bool
    guide_level_db: float
    resolution: str
    notes: Sequence[Note]
    subtitles: str | None
    theme_subtitles: dict[VisualizerStyle, str]
    background: Background
    visualizer: Visualizer | None
    layout: SceneLayout | None = None
    # 곡에서 정한 화면 테마와 도트 여부. 정하지 않으면 폰의 테마를 따른다.
    theme: ScreenTheme | None = None
    dots: bool | None = None
    portrait: Portrait | None = None
    # 가로 화면의 트래커 뒤에 깐 파일. 자리는 비주얼라이저의 칸과 같다
    media: dict[MediaSlot, SlotFile] = field(default_factory=dict)

    @property
    def version(self) -> int:
        scene = self.visualizer
        added = scene is not None and (scene.square in SMALL_STYLES or bool(scene.bare))
        return LAYOUT_VERSION if self.layout is not None or added else VERSION


@dataclass(frozen=True)
class Track:
    file: Path
    gain: float
    frames: int


def encode(wav: Path, gain: float, output: Path, ffmpeg: Path, progress: Progress) -> Track:
    """연습 화면이 받는 WAV를 AAC로 줄인다. 음량은 `gain`을 곱해야 PC와 같다."""
    with wave.open(str(wav), "rb") as stream:
        frames = stream.getnframes()
    command = [
        *(str(ffmpeg), "-nostdin", "-hide_banner", "-loglevel", "error", "-y"),
        *("-f", "wav", "-protocol_whitelist", "file,pipe", "-i", str(wav.resolve())),
        *("-map", "0:a", "-map_metadata", "-1", "-c:a", "aac", "-b:a", AUDIO_BITRATE),
        *("-movflags", "+faststart", "-progress", "pipe:1", "-f", "ipod", str(output)),
    ]
    video._run_ffmpeg(command, str(output.parent), progress, frames / audio.SAMPLE_RATE)
    return Track(output, gain, frames)


class _FileRecord(TypedDict):
    size: int
    sha256: str


@dataclass
class _Archive:
    bundle: zipfile.ZipFile
    progress: Progress
    files: dict[str, _FileRecord] = field(default_factory=dict)

    def add(self, name: str, path: Path) -> str:
        digest = hashlib.sha256()
        size = 0
        with path.open("rb") as source, self._open(name, zipfile.ZIP_STORED) as target:
            while data := source.read(_CHUNK):
                self.progress.check_cancelled()
                digest.update(data)
                size += len(data)
                target.write(data)
        self.files[name] = {"size": size, "sha256": digest.hexdigest()}
        return name

    def add_picture(self, name: str, path: Path) -> str:
        return self._add_data(name, image_metadata.strip(path.read_bytes()), zipfile.ZIP_STORED)

    def add_text(self, name: str, text: str) -> str:
        return self._add_data(name, text.encode("utf-8"), zipfile.ZIP_DEFLATED)

    def add_stored_text(self, name: str, text: str) -> str:
        """0.13.0까지의 폰 앱은 모르는 파일이 압축돼 있으면 연습 파일을 열지 않는다."""
        return self._add_data(name, text.encode("utf-8"), zipfile.ZIP_STORED)

    def _add_data(self, name: str, data: bytes, method: int) -> str:
        with self._open(name, method) as target:
            target.write(data)
        self.files[name] = {"size": len(data), "sha256": hashlib.sha256(data).hexdigest()}
        return name

    def _open(self, name: str, method: int) -> IO[bytes]:
        # ZipInfo의 기본 시각(1980년)을 그대로 써서 같은 내용이면 같은 파일이 된다.
        info = zipfile.ZipInfo(name)
        info.compress_type = method
        return self.bundle.open(info, "w")


def _json(value: object) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False)


def _visualizer(scene: Visualizer, add: Callable[[str], str]) -> dict[str, object]:
    """`add`는 그릴 자료를 파일로 담고 그 이름을 준다."""
    chosen: dict[str, object] = {
        **{slot: style or "off" for slot, style in scene.styles.items() if slot in scene.boxes},
        "style": _PHONE_STYLES.get(scene.style, "smooth"),
        "opacity": scene.opacity,
    }
    if scene.bare:
        chosen["outlines_off"] = scene.bare
    drawn: dict[str, object] = {
        "levels": list(scene.levels),
        "level_rate": scene.level_rate,
        "shade": [list(change) for change in scene.shade],
        "boxes": scene.boxes,
    }
    if scene.sound:
        drawn["sound"] = scene.sound
        chosen["sources"] = scene.sources._asdict()
    if scene.trackers.colors:
        chosen["tracker_colors"] = scene.trackers.colors
    if scene.trackers.backdrops:
        drawn["backdrops"] = scene.trackers.backdrops
    if scene.words:
        drawn["words"] = [list(word) for word in scene.words]
    chosen["file"] = add(_json(drawn))
    return chosen


def _theme(theme: ScreenTheme | None) -> dict[str, str]:
    if theme is None:
        return {}
    return {"theme": theme} if theme in _KNOWN_THEMES else {"theme": "default", "new_theme": theme}


def _slot_file(name: str, media: SlotFile, archive: _Archive) -> dict[str, object]:
    name += media.file.suffix.lower()
    if media.kind == "video":
        return {"kind": media.kind, "file": archive.add(name, media.file)}
    try:
        return {"kind": media.kind, "file": archive.add_picture(name, media.file)}
    except ValueError as exc:
        raise ValueError("칸에 넣은 사진을 읽을 수 없습니다. 다른 사진을 골라 주세요.") from exc


def _slot_files(
    screen: str, files: dict[MediaSlot, SlotFile], archive: _Archive
) -> dict[str, object]:
    media = {slot: _slot_file(f"{screen}-{slot}", item, archive) for slot, item in files.items()}
    return {"media": media} if media else {}


def _portrait(screen: Portrait, archive: _Archive) -> dict[str, object]:
    """세로 화면을 모르는 폰 앱도 파일을 열 수 있게 압축하지 않고 담는다."""
    return {
        "layout": screen.layout,
        **_slot_files("portrait", screen.media, archive),
        "subtitles": {
            theme: archive.add_stored_text(f"portrait-{theme}.ass", text)
            for theme, text in screen.subtitles.items()
        },
        "visualizer": _visualizer(
            screen.visualizer, partial(archive.add_stored_text, "portrait-visualizer.json")
        )
        if screen.visualizer is not None
        else None,
    }


def write(output: Path, content: Content, mr: Track, vocals: Track, progress: Progress) -> None:
    if mr.frames != vocals.frames:
        raise ValueError("MR과 보컬의 길이가 다릅니다.")
    with zipfile.ZipFile(output, "w") as bundle:
        archive = _Archive(bundle, progress)
        tracks = {
            name: {"file": archive.add(f"audio/{name}.m4a", track.file), "gain": track.gain}
            for name, track in (("mr", mr), ("vocals", vocals))
        }
        background: dict[str, str] = {"kind": content.background.kind}
        if content.background.file is not None:
            source = content.background.file
            add = archive.add_picture if content.background.kind == "image" else archive.add
            background["file"] = add(f"background{source.suffix.lower()}", source)
        notes = [[note.start, note.end, note.midi] for note in content.notes]
        visualizer = None
        if content.visualizer is not None:
            visualizer = _visualizer(
                content.visualizer, partial(archive.add_text, "visualizer.json")
            )
        portrait = _portrait(content.portrait, archive) if content.portrait is not None else None
        manifest = {
            "format": FORMAT,
            "version": content.version,
            "project_id": content.project_id,
            "title": content.title,
            "artist": content.artist,
            "duration": mr.frames / audio.SAMPLE_RATE,
            "practice": {
                "semitones": content.semitones,
                "guide": content.guide,
                "guide_level_db": content.guide_level_db,
            },
            "audio": {
                "sample_rate": audio.SAMPLE_RATE,
                "frames": mr.frames,
                "priming": AUDIO_PRIMING,
                **tracks,
            },
            "notes": archive.add_text("notes.json", _json(notes)),
            "screen": {
                "resolution": content.resolution,
                "subtitles": archive.add_text("subtitles.ass", content.subtitles)
                if content.subtitles is not None
                else None,
                "theme_subtitles": {
                    theme: archive.add_stored_text(f"subtitles-{theme}.ass", text)
                    for theme, text in content.theme_subtitles.items()
                },
                "background": background,
                "visualizer": visualizer,
                **_slot_files("landscape", content.media, archive),
                **({"layout": content.layout} if content.layout is not None else {}),
                **_theme(content.theme),
                **({"dots": content.dots} if content.dots is not None else {}),
                **({"portrait": portrait} if portrait is not None else {}),
            },
            "fonts": phone_fonts.required(
                subtitles=content.subtitles is not None or portrait is not None,
                visualizer=visualizer is not None
                or (portrait is not None and portrait["visualizer"] is not None),
            ),
            "files": archive.files,
        }
        progress.check_cancelled()
        with archive._open(MANIFEST, zipfile.ZIP_DEFLATED) as target:
            target.write(_json(manifest).encode("utf-8"))
