"""사용자의 곡과 재사용 가능한 처리 결과를 보관한다.

곡 폴더를 만들고 읽고 지우는 일과 곡 잠금을 맡고, 처리는 song_*·export_* 모듈에 넘긴다.
"""

from __future__ import annotations

import json
import os
import secrets
import shutil
import sys
import threading
import uuid
from collections.abc import Callable
from contextlib import AbstractContextManager
from datetime import UTC, datetime
from pathlib import Path
from typing import TYPE_CHECKING, Literal, TypedDict

from thebooth import (
    atomic_file,
    audio,
    export_prepare,
    failures,
    lyrics,
    lyrics_editor,
    make_options,
    make_prepare,
    prepared_job,
    song_background,
    song_export,
    song_lyrics,
    song_make,
    song_notes,
    song_preview,
    song_settings,
    song_source,
    song_status,
    song_timing,
)
from thebooth.export_files import (
    ExportResult,
)
from thebooth.export_settings import (
    MIXER_FIELDS,
    Countdown,
    ExportRequest,
    ExportSettings,
    LyricScale,
    ScreenSettings,
    TitleCard,
    Variant,
)
from thebooth.prepared_job import PreparedJob
from thebooth.progress import NullProgress, Progress
from thebooth.song import (
    ID_RE,
    UNTITLED,
    MakeSettings,
    ProjectLink,
    ResultKeys,
    Song,
    SongNotFound,
    SongStatus,
    UnreadableSong,
    require_source,
)
from thebooth.song_background import PreparedBackground
from thebooth.song_lyrics import LyricsEditorState
from thebooth.song_make import MakeResult
from thebooth.song_notes import NOTE_EDITS, VocalNotes
from thebooth.song_status import ActiveJob, SongDetail, SongSummary
from thebooth.song_sweep import sweep_source_temp, sweep_visualizer_previews
from thebooth.song_timing import TimingBlock
from thebooth.strict_model import StrictModel
from thebooth.timing_batch import TimingProblem, TimingUpdate
from thebooth.video_options import Orientation
from thebooth.visualizer.payload import VisualizerScene
from thebooth.visualizer.sound import Measured, SoundNeed

if TYPE_CHECKING:
    from thebooth.note import Note
    from thebooth.note_ranges import Flattening

# 다른 모듈은 곡에 관한 이름을 library에서 가져다 쓴다.
__all__ = [
    "MIXER_FIELDS",
    "NOTE_EDITS",
    "Countdown",
    "ExportRequest",
    "ExportResult",
    "ExportSettings",
    "Library",
    "LyricScale",
    "ScreenSettings",
    "Song",
    "SongNotFound",
    "StrictModel",
    "TitleCard",
    "UnreadableSong",
    "Variant",
    "VocalNotes",
    "require_source",
    "sweep_source_temp",
    "sweep_visualizer_previews",
]


class UnreadableSummary(TypedDict):
    """곡 목록에서 읽지 못한 곡의 한 줄."""

    id: str
    title: str
    added_at: None
    status: SongStatus
    has_lyrics: Literal[False]
    job: ActiveJob | None
    unreadable: Literal[True]


class Library:
    def __init__(self, root: Path, cache_root: Path, models_root: Path) -> None:
        self.root = root.absolute()
        self.cache_root = cache_root
        self.models_root = models_root
        # 이 기기에서 내보내기 단계마다 걸린 비율
        self.export_rates_path = self.root.parent / "export-rates.json"
        self.lock = threading.RLock()
        self._guide_revisions: dict[str, int] = {}
        # 곡마다 믹서 값(MIXER_FIELDS)이 마지막으로 바뀐 리비전
        self._mixer_changes: dict[str, dict[str, int]] = {}
        self._sound_cache: dict[str, tuple[object, dict[SoundNeed, Measured]]] = {}
        self._levels_cache: dict[str, tuple[tuple[Path, int, int], tuple[float, ...]]] = {}
        self._audio_recoveries: set[Path] = set()
        # 곡 목록은 자주 다시 읽으므로 같은 곡의 같은 실패는 한 번만 기록한다.
        self._list_failures: dict[str, str] = {}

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
        song_lyrics.recover_lyrics(folder)
        try:
            song = Song.model_validate_json((folder / "song.json").read_text(encoding="utf-8"))
            if song.id != song_id:
                raise ValueError("곡 id가 다릅니다.")
            return song
        except (OSError, UnicodeError, ValueError) as exc:
            raise UnreadableSong("읽을 수 없는 곡입니다.") from exc

    def save(self, song: Song) -> None:
        atomic_file.write_text(self.folder(song.id) / "song.json", song.model_dump_json(indent=2))

    def guide_revision(self, song_id: str) -> int:
        with self.lock:
            return self._guide_revisions.get(song_id, 0)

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
            song_source.check_source_path(source)
        song_id, folder, incoming, deleted = self._allocate()
        try:
            record = (
                song_source.ingest_source(self, source, incoming) if source is not None else None
            )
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
                    model_id=make_options.DEFAULT_MODEL_ID, pitch_extractor="fcpe", lyrics_lang="ko"
                ),
                has_lyrics=False,
                has_lyrics_extra=False,
                results=ResultKeys(separation=None, notes=None, alignment=None),
                export_defaults=ScreenSettings(
                    ruby=True, title_card=TitleCard(seconds=5), countdown=Countdown(min_gap=5)
                ),
            )
            atomic_file.write_text(incoming / "song.json", song.model_dump_json(indent=2))
            self._publish_incoming(incoming, folder, deleted)
            return song
        except BaseException:
            shutil.rmtree(incoming, ignore_errors=True)
            raise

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

    def _load_lyrics(self, song: Song) -> tuple[list[str], list[lyrics.LyricUnit]]:
        folder = self.folder(song.id) / "lyrics"
        return lyrics.load(
            folder / "lyrics.txt", folder / "lyrics-extra.txt" if song.has_lyrics_extra else None
        )

    def update(
        self,
        song_id: str,
        *,
        title: str | None = None,
        artist: str | None = None,
        update_artist: bool = False,
        settings: dict[str, object] | None = None,
        screen: dict[str, object] | None = None,
        mixer_key: Variant | None = None,
    ) -> Song:
        return song_settings.update(
            self,
            song_id,
            title=title,
            artist=artist,
            update_artist=update_artist,
            settings=settings,
            screen=screen,
            mixer_key=mixer_key,
        )

    def source_audio_path(self, song: Song) -> Path:
        return song_source.source_audio_path(self, song)

    def ensure_source_audio(self, song: Song) -> Path:
        return song_source.ensure_source_audio(self, song)

    def load_source_audio(self, song: Song) -> audio.Audio:
        return song_source.load_source_audio(self, song)

    def set_source(
        self, song_id: str, source: Path, guard: Callable[[], None] | None = None
    ) -> Song:
        return song_source.set_source(self, song_id, source, guard)

    def prepare_background(self, source: Path) -> AbstractContextManager[PreparedBackground]:
        return song_background.prepare_background(self, source)

    def install_background(self, song_id: str, prepared: PreparedBackground) -> Song:
        return song_background.install_background(self, song_id, prepared)

    def set_background(self, song_id: str, source: Path) -> Song:
        return song_background.set_background(self, song_id, source)

    def delete_background(self, song_id: str) -> Song:
        return song_background.delete_background(self, song_id)

    def set_lyrics(self, song_id: str, source: Path, extra: Path | None, language: str) -> Song:
        return song_lyrics.set_lyrics(self, song_id, source, extra, language)

    def delete_lyrics(self, song_id: str) -> Song:
        return song_lyrics.delete_lyrics(self, song_id)

    def editor(self, song_id: str) -> LyricsEditorState:
        return song_lyrics.editor(self, song_id)

    def save_editor(
        self,
        song_id: str,
        text: str,
        language: str,
        decisions: list[list[int]],
        ruby: bool = False,
        format: lyrics_editor.LyricsFormat = "auto",
    ) -> Song:
        return song_lyrics.save_editor(self, song_id, text, language, decisions, ruby, format)

    def timing_blocks(
        self, song_id: str, *, allow_unplaceable: bool = False, check_notes: bool = True
    ) -> list[TimingBlock]:
        return song_timing.timing_blocks(
            self, song_id, allow_unplaceable=allow_unplaceable, check_notes=check_notes
        )

    def save_timing_blocks(
        self, song_id: str, updates: list[TimingUpdate]
    ) -> tuple[list[TimingBlock], list[TimingProblem]]:
        return song_timing.save_timing_blocks(self, song_id, updates)

    def notes_file(self, song: Song) -> tuple[Path, list[Note] | None]:
        return song_notes.notes_file(self, song)

    def vocal_notes(self, song_id: str) -> VocalNotes:
        return song_notes.vocal_notes(self, song_id)

    def save_notes(self, song_id: str, notes: list[Note] | None) -> VocalNotes:
        return song_notes.save_notes(self, song_id, notes)

    def flatten_notes(self, song_id: str, request: Flattening) -> tuple[list[Note], list[int]]:
        return song_notes.flatten_notes(self, song_id, request)

    def preview_subtitles(
        self,
        song_id: str,
        screen: song_preview.PreviewScreen,
        draft: list[TimingUpdate],
    ) -> song_preview.SubtitlePreview:
        return song_preview.preview_subtitles(self, song_id, screen, draft)

    def visualizer_scene(self, song_id: str, choice: song_preview.SceneChoice) -> VisualizerScene:
        return song_preview.visualizer_scene(self, song_id, choice)

    def status(
        self, song: Song, *, check_audio: bool = True, check_notes: bool = True
    ) -> SongStatus:
        return song_status.status(self, song, check_audio=check_audio, check_notes=check_notes)

    def detail(self, song: Song) -> SongDetail:
        return song_status.detail(self, song)

    def recheck(self, prepared: PreparedJob) -> None:
        prepared_job.recheck(self, prepared)

    def prepare_make(
        self,
        song_id: str,
        *,
        separator_factory: make_options.SeparatorFactory | None = None,
        pitch_factory: make_options.PitchFactory | None = None,
        aligner_factory: make_options.AlignerFactory | None = None,
    ) -> PreparedJob:
        factories = make_options.Factories(separator_factory, pitch_factory, aligner_factory)
        return make_prepare.prepare_make(self, song_id, factories)

    def make(
        self,
        song_id: str,
        prepared: PreparedJob,
        *,
        progress: Progress | None = None,
        separator_factory: make_options.SeparatorFactory | None = None,
        pitch_factory: make_options.PitchFactory | None = None,
        aligner_factory: make_options.AlignerFactory | None = None,
    ) -> MakeResult:
        factories = make_options.Factories(separator_factory, pitch_factory, aligner_factory)
        return song_make.make(self, song_id, prepared, factories, progress or NullProgress())

    def prepare_sound(self, song_id: str, factories: make_options.Factories) -> PreparedJob:
        return make_prepare.prepare_sound(self, song_id, factories)

    def make_sound(
        self,
        song_id: str,
        prepared: PreparedJob,
        factories: make_options.Factories,
        progress: Progress,
    ) -> MakeResult:
        return song_make.make_sound(self, song_id, prepared, factories, progress)

    def prepare_export(
        self,
        song_id: str,
        options: ExportSettings,
        *,
        video_renderer: make_options.VideoRenderer | None = None,
        orientation: Orientation = "landscape",
    ) -> PreparedJob:
        return export_prepare.prepare_export(self, song_id, options, video_renderer, orientation)

    def export(
        self,
        song_id: str,
        options: ExportSettings,
        prepared: PreparedJob,
        drawing: song_export.Drawing = song_export.DEFAULT_DRAWING,
        *,
        progress: Progress | None = None,
        guide_revision: int | None = None,
    ) -> ExportResult:
        return song_export.export(
            self,
            song_id,
            options,
            prepared,
            drawing,
            progress or NullProgress(),
            guide_revision,
        )

    def list(self) -> list[SongSummary | UnreadableSummary]:
        if not self.root.is_dir():
            return []
        items: list[SongSummary | UnreadableSummary] = []
        for folder in self.root.iterdir():
            if folder.name.startswith(".") or not ID_RE.fullmatch(folder.name):
                continue
            try:
                with self.lock:
                    if folder.is_symlink() or not folder.is_dir():
                        continue
                    song = self.read(folder.name)
                items.append(song_status.summary(self, song))
                self._list_failures.pop(folder.name, None)
            except Exception as exc:
                self._record_list_failure(folder.name, exc)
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

    def _record_list_failure(self, song_id: str, exc: Exception) -> None:
        damaged = isinstance(exc, (UnreadableSong, OSError, UnicodeError, json.JSONDecodeError))
        # 읽을 수 없는 곡은 바꾸기 전 예외에 원인이 있다.
        cause = exc.__cause__ if isinstance(exc, UnreadableSong) and exc.__cause__ else exc
        place = failures.locations(cause)[-1:]
        failure = f"{type(cause).__name__} {place}"
        if self._list_failures.get(song_id) == failure:
            return
        self._list_failures[song_id] = failure
        print(f"[songs] 목록에서 읽지 못한 곡: {song_id}", file=sys.stderr)
        failures.log_unexpected(cause, "warning" if damaged else "error")
