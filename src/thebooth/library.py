"""사용자의 곡과 재사용 가능한 처리 결과를 보관한다.

곡 폴더를 만들고 읽고 지우는 일과 곡 잠금을 맡고, 처리는 song_*·export_* 모듈에 넘긴다.
"""

from __future__ import annotations

import os
import secrets
import shutil
import threading
import uuid
from collections.abc import Callable
from contextlib import AbstractContextManager
from datetime import UTC, datetime
from pathlib import Path
from typing import TYPE_CHECKING, Any, Unpack

from thebooth import (
    atomic_file,
    audio,
    export_prepare,
    lyrics,
    lyrics_editor,
    pipeline,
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
    video_options,
)
from thebooth.export_files import (
    EXPORT_WORK_NO_SPACE,
    ExportResult,
    ExportWorkFailed,
    safe_title,
)
from thebooth.export_plan import KEY_UNITS
from thebooth.prepared_job import PreparedJob
from thebooth.progress import NullProgress, Progress
from thebooth.song import (
    ID_RE,
    MIXER_FIELDS,
    PROJECT_ID_RE,
    UNTITLED,
    Background,
    Countdown,
    ExportRequest,
    ExportSettings,
    MakeSettings,
    NoSource,
    ProjectLink,
    ResultKeys,
    ScreenSettings,
    Song,
    SongNotFound,
    StrictModel,
    TitleCard,
    UnreadableSong,
    Variant,
    require_source,
)
from thebooth.song_background import PreparedBackground
from thebooth.song_export import VISUALIZER_NEEDS_APP
from thebooth.song_make import ALIGN_VOCALS_MODEL, KARAOKE_MODEL
from thebooth.song_notes import NOTE_EDITS, VocalNotes
from thebooth.song_shade import choose_shade as _shade
from thebooth.song_sweep import sweep_source_temp, sweep_visualizer_previews
from thebooth.tone import ToneChoice
from thebooth.video_options import Resolution
from thebooth.visualizer.common import SquareView, WideView

if TYPE_CHECKING:
    from thebooth.align import Alignment
    from thebooth.note import Note

# 다른 모듈은 곡에 관한 이름을 library에서 가져다 쓴다.
__all__ = [
    "ALIGN_VOCALS_MODEL",
    "EXPORT_WORK_NO_SPACE",
    "ID_RE",
    "KARAOKE_MODEL",
    "KEY_UNITS",
    "MIXER_FIELDS",
    "NOTE_EDITS",
    "PROJECT_ID_RE",
    "UNTITLED",
    "VISUALIZER_NEEDS_APP",
    "Background",
    "Countdown",
    "ExportRequest",
    "ExportResult",
    "ExportSettings",
    "ExportWorkFailed",
    "Library",
    "NoSource",
    "PreparedJob",
    "ProjectLink",
    "ResultKeys",
    "ScreenSettings",
    "Song",
    "SongNotFound",
    "StrictModel",
    "TitleCard",
    "UnreadableSong",
    "Variant",
    "VocalNotes",
    "_shade",
    "require_source",
    "safe_title",
    "sweep_source_temp",
    "sweep_visualizer_previews",
]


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
                    model_id=pipeline.DEFAULT_MODEL_ID, pitch_extractor="fcpe", lyrics_lang="ko"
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
        settings: dict[str, Any] | None = None,
        screen: dict[str, Any] | None = None,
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

    def editor(self, song_id: str) -> dict[str, Any]:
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

    def _timing_alignment(
        self, song: Song, *, check_notes: bool = True
    ) -> tuple[list[lyrics.LyricUnit], Alignment]:
        return song_timing.timing_alignment(self, song, check_notes=check_notes)

    def timing_blocks(
        self, song_id: str, *, allow_unplaceable: bool = False, check_notes: bool = True
    ) -> list[dict[str, Any]]:
        return song_timing.timing_blocks(
            self, song_id, allow_unplaceable=allow_unplaceable, check_notes=check_notes
        )

    def save_timing_blocks(
        self, song_id: str, updates: list[dict[str, Any]]
    ) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
        return song_timing.save_timing_blocks(self, song_id, updates)

    def notes_file(self, song: Song) -> tuple[Path, list[Note] | None]:
        return song_notes.notes_file(self, song)

    def vocal_notes(self, song_id: str) -> VocalNotes:
        return song_notes.vocal_notes(self, song_id)

    def save_notes(self, song_id: str, notes: list[Note] | None) -> VocalNotes:
        return song_notes.save_notes(self, song_id, notes)

    def preview_subtitles(
        self,
        song_id: str,
        resolution: Resolution,
        box: bool,
        box_opacity: int,
        draft: list[dict[str, Any]],
        **options: Unpack[song_preview.PreviewOptions],
    ) -> tuple[str, int, list[dict[str, Any]]]:
        screen = song_preview.PreviewScreen(resolution, box, box_opacity, **options)
        return song_preview.preview_subtitles(self, song_id, screen, draft)

    def visualizer_scene(
        self,
        song_id: str,
        *,
        square_view: SquareView | None = None,
        wide_view: WideView | None = None,
        box_tone: ToneChoice | None = None,
        background: video_options.Background | None = None,
    ) -> dict[str, Any]:
        return song_preview.visualizer_scene(
            self,
            song_id,
            square_view=square_view,
            wide_view=wide_view,
            box_tone=box_tone,
            background=background,
        )

    @staticmethod
    def _separation_input_sha(song: Song) -> str:
        return song_status.separation_input_sha(song)

    def _keys(
        self, song: Song
    ) -> tuple[song_status.ResultKey, song_status.ResultKey, song_status.ResultKey | None]:
        return song_status.result_keys(self, song)

    def status(
        self, song: Song, *, check_audio: bool = True, check_notes: bool = True
    ) -> dict[str, str]:
        return song_status.status(self, song, check_audio=check_audio, check_notes=check_notes)

    def detail(self, song: Song, *, summary: bool = False) -> dict[str, Any]:
        return song_status.detail(self, song, summary=summary)

    def recheck(self, prepared: PreparedJob) -> None:
        prepared_job.recheck(self, prepared)

    def prepare_make(
        self,
        song_id: str,
        *,
        separator_factory: song_make.SeparatorFactory | None = None,
        pitch_factory: song_make.PitchFactory | None = None,
        aligner_factory: song_make.AlignerFactory | None = None,
    ) -> PreparedJob:
        factories = song_make.Factories(separator_factory, pitch_factory, aligner_factory)
        return song_make.prepare_make(self, song_id, factories)

    def make(
        self,
        song_id: str,
        prepared: PreparedJob,
        *,
        progress: Progress | None = None,
        separator_factory: song_make.SeparatorFactory | None = None,
        pitch_factory: song_make.PitchFactory | None = None,
        aligner_factory: song_make.AlignerFactory | None = None,
    ) -> dict[str, Any]:
        factories = song_make.Factories(separator_factory, pitch_factory, aligner_factory)
        return song_make.make(self, song_id, prepared, factories, progress or NullProgress())

    def prepare_export(
        self,
        song_id: str,
        options: ExportSettings,
        *,
        video_renderer: export_prepare.VideoRenderer | None = None,
    ) -> PreparedJob:
        return export_prepare.prepare_export(self, song_id, options, video_renderer)

    def export(
        self,
        song_id: str,
        options: ExportSettings,
        prepared: PreparedJob,
        *,
        progress: Progress | None = None,
        guide_revision: int | None = None,
        **drawing: Unpack[song_export.DrawingOptions],
    ) -> ExportResult:
        return song_export.export(
            self,
            song_id,
            options,
            prepared,
            song_export.Drawing(**drawing),
            progress or NullProgress(),
            guide_revision,
        )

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
