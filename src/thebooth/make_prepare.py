"""만들기를 줄 세우기 전에 필요한 파일과 모델을 확인한다."""

from __future__ import annotations

from dataclasses import replace
from pathlib import Path
from typing import TYPE_CHECKING

from thebooth import models, pitch
from thebooth.make_options import Factories
from thebooth.prepared_job import PreparedJob
from thebooth.song import Song, SongStatus, require_source
from thebooth.song_settings import validate_settings

if TYPE_CHECKING:
    from thebooth.library import Library


def _sound_needs(lib: Library, song: Song, state: SongStatus, factories: Factories) -> PreparedJob:
    """분리와 음표에 필요한 것. 가사는 보지 않는다."""
    validate_settings(song.make_settings)
    source = lib.folder(song.id) / require_source(song).filename
    if not source.is_file() or source.stat().st_size != require_source(song).size:
        raise ValueError("보관된 원곡이 없거나 변경되었습니다.")
    file_paths: list[Path] = [source]
    model_id = None
    if state["separation"] != "ready" and factories.separator is None:
        models.require_installed(song.make_settings.model_id, lib.models_root)
        model_id = song.make_settings.model_id
    pitch_checkpoint = None
    if state["notes"] != "ready" and factories.pitch is None:
        pitch_checkpoint = pitch.require_ready(song.make_settings.pitch_extractor, lib.models_root)
        file_paths.append(pitch_checkpoint)
    return PreparedJob(_sized(file_paths), model_id, pitch_checkpoint)


def _sized(paths: list[Path]) -> tuple[tuple[Path, int], ...]:
    return tuple((path, path.stat().st_size) for path in paths)


def prepare_sound(lib: Library, song_id: str, factories: Factories) -> PreparedJob:
    with lib.lock:
        song = lib.read(song_id)
        prepared = _sound_needs(lib, song, lib.status(song, check_audio=False), factories)
        return replace(prepared, make_settings=song.make_settings)


def prepare_make(lib: Library, song_id: str, factories: Factories) -> PreparedJob:
    from thebooth import align

    with lib.lock:
        song = lib.read(song_id)
        state = lib.status(song, check_audio=False)
        sound = _sound_needs(lib, song, state, factories)
        if not song.has_lyrics:
            return sound
        lib._load_lyrics(song)
        folder = lib.folder(song_id) / "lyrics"
        file_paths = [folder / "lyrics.txt"]
        if song.has_lyrics_extra:
            file_paths.append(folder / "lyrics-extra.txt")
        align_checkpoint = None
        if state["alignment"] != "ready" and factories.aligner is None:
            align_checkpoint = align.require_ready(lib.models_root)
            file_paths.append(align_checkpoint)
        return replace(
            sound, files=(*sound.files, *_sized(file_paths)), align_checkpoint=align_checkpoint
        )
