"""처리 결과가 지금 원곡·설정·가사와 맞는지 판정하고 곡 화면의 자료를 만든다."""

from __future__ import annotations

import json
import re
from contextlib import suppress
from pathlib import Path
from typing import TYPE_CHECKING, Literal, TypedDict

import numpy as np

from thebooth import (
    atomic_file,
    cache,
    lyric_alignment,
    lyrics,
    melody,
    pipeline,
    pitch,
    preview_video,
    song_notes,
    timing,
    waveform,
)
from thebooth.song import Song, SongStatus, StageStatus, require_source

if TYPE_CHECKING:
    from thebooth.library import Library

type ResultKey = dict[str, str | int]
type AlignmentResult = Literal["success", "partial", "failure"]


class ActiveJob(TypedDict):
    """곡에 걸린 대기·실행 중인 작업."""

    job_id: str
    kind: str
    status: str


class LyricsFacts(TypedDict):
    timing_modified_blocks: int
    lyrics_block_count: int
    has_ruby: bool
    lyrics_revision: str | None
    alignment_issues: dict[str, object] | None


class SongSummary(LyricsFacts):
    """곡 목록의 한 줄. 곡 기록(`song.json`)에 판정 결과를 더한다."""

    version: int
    id: str
    title: str
    artist: str | None
    added_at: str
    source: dict[str, object] | None
    project: dict[str, object] | None
    background: dict[str, object] | None
    slot_media: dict[str, dict[str, object]]
    landscape_media: dict[str, dict[str, object]]
    make_settings: dict[str, object]
    has_lyrics: bool
    has_lyrics_extra: bool
    results: dict[str, object]
    sound_only: bool
    export_defaults: dict[str, object] | None
    status: SongStatus
    job: ActiveJob | None
    unreadable: Literal[False]
    last_alignment_log: str | None
    last_alignment_result: AlignmentResult | None
    preview_video: str | None


class SongDetail(SongSummary):
    note_count: int
    playback_revision: str | None
    guide_playback_revision: str | None


def separation_input_sha(song: Song) -> str:
    """분리 입력의 sha. 영상 곡은 실제 분리에 들어가는 추출 음원 기준이라,
    다른 ffmpeg로 다시 추출해 소리가 달라지면 이전 처리 결과가 낡은 것으로 판정된다."""
    source = require_source(song)
    if source.video:
        assert source.audio_sha256 is not None
        return source.audio_sha256
    return source.sha256


def result_keys(lib: Library, song: Song) -> tuple[ResultKey, ResultKey, ResultKey | None]:
    model_key = pipeline._cache_key(
        song.make_settings.model_id, video_source=require_source(song).video
    )
    source_sha = separation_input_sha(song)
    separation: ResultKey = {"input_sha": source_sha, "model_key": model_key}
    note_key = pitch.extractor_key(song.make_settings.pitch_extractor)
    notes = {**separation, "extractor_key": note_key, "version": melody.MELODY_CACHE_VERSION}
    alignment = None
    if song.has_lyrics:
        folder = lib.folder(song.id) / "lyrics"
        main = folder / "lyrics.txt"
        extra = folder / "lyrics-extra.txt" if song.has_lyrics_extra else None
        try:
            lines, _ = lyrics.load(main, extra)
            alignment = lyric_alignment.alignment_key(
                source_sha, model_key, lines, song.make_settings.lyrics_lang
            )
            alignment["lyrics_file_sha"] = cache.file_sha256(main)
            alignment["lyrics_extra_sha"] = cache.file_sha256(extra) if extra is not None else ""
        except (OSError, ValueError):
            alignment = None
    return separation, notes, alignment


def align_cache_key(key: ResultKey) -> ResultKey:
    """곡 기록의 정렬 키에서 정렬 캐시가 쓰지 않는 가사 파일 해시를 뺀다."""
    return {k: v for k, v in key.items() if k not in ("lyrics_file_sha", "lyrics_extra_sha")}


def status(
    lib: Library, song: Song, *, check_audio: bool = True, check_notes: bool = True
) -> SongStatus:
    folder = lib.folder(song.id)
    records = song.results

    def recorded(record: ResultKey | None) -> StageStatus:
        return "none" if record is None else "stale"

    status: SongStatus = {
        "separation": recorded(records.separation),
        "notes": recorded(records.notes),
        "alignment": recorded(records.alignment),
    }
    if song.source is None:
        return status
    try:
        source = folder / require_source(song).filename
        source_stat = source.stat()
        if check_audio:
            lib.source_audio_path(song)
        if (
            source_stat.st_size != require_source(song).size
            or source_stat.st_mtime_ns != require_source(song).mtime_ns
        ):
            return status
        separation, notes, alignment = result_keys(lib, song)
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
            align_key = align_cache_key(alignment)
            lines, _ = lib._load_lyrics(song)
            if (
                cache.load_alignment_file(folder / "alignment.json", align_key, len(lines))
                is not None
            ):
                status["alignment"] = "ready"
    except (OSError, ValueError, KeyError):
        pass
    return status


def remember_alignment_log(
    lib: Library, song_id: str, path: str | None, result: str, key: ResultKey
) -> None:
    # 기록 링크 실패로 정렬 결과를 버리지 않는다.
    with suppress(OSError):
        atomic_file.write_text(
            lib.folder(song_id) / "last_alignment_log.json",
            json.dumps({"path": path, "result": result, "key": key}),
        )


def _latest_alignment_result(lib: Library, song: Song) -> AlignmentResult | None:
    try:
        data = json.loads(
            (lib.folder(song.id) / "last_alignment_log.json").read_text(encoding="utf-8")
        )
        if not isinstance(data, dict) or data.get("key") != result_keys(lib, song)[2]:
            return None
        result = data.get("result")
        return result if result in {"success", "partial", "failure"} else None
    except (OSError, ValueError, TypeError, KeyError):
        return None


def _latest_alignment_log(lib: Library, song_id: str) -> str | None:
    from thebooth import paths

    try:
        data = json.loads(
            (lib.folder(song_id) / "last_alignment_log.json").read_text(encoding="utf-8")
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


def _modified_blocks(lib: Library, song: Song, units: list[lyrics.LyricUnit]) -> int:
    counts: dict[str, int] = {}
    for unit in units:
        key = timing.text_key(unit.text)
        counts[key] = counts.get(key, 0) + 1
    data = timing.read_edits(lib.folder(song.id) / "char_timing.json")
    return sum(
        1
        for key, entries in data.items()
        if key in counts
        for item in entries
        if 0 <= item["occurrence"] < counts[key]
    )


def _alignment_issues(lib: Library, song: Song, *, check_notes: bool) -> dict[str, object] | None:
    try:
        raw = json.loads((lib.folder(song.id) / "alignment.json").read_text(encoding="utf-8"))
        report = raw.get("report") if isinstance(raw, dict) else None
        if isinstance(report, dict):
            rows = lib.timing_blocks(song.id, check_notes=check_notes)
            return {
                **report,
                "resolved_blocks": [row["index"] + 1 for row in rows if row["modified"]],
            }
    except (OSError, ValueError, TypeError):
        pass
    return None


def _lyrics_facts(lib: Library, song: Song, *, aligned: bool, check_notes: bool) -> LyricsFacts:
    """가사에서 나오는 값. 중간에 파일을 읽지 못하면 그때까지 구한 값만 담는다."""
    facts: LyricsFacts = {
        "timing_modified_blocks": 0,
        "lyrics_block_count": 0,
        "has_ruby": False,
        "lyrics_revision": None,
        "alignment_issues": None,
    }
    if not song.has_lyrics:
        return facts
    try:
        _, units = lib._load_lyrics(song)
        facts["has_ruby"] = any(unit.ruby for unit in units)
        facts["lyrics_block_count"] = len(units)
        alignment_key = result_keys(lib, song)[2]
        if alignment_key is not None:
            facts["lyrics_revision"] = ":".join(
                str(alignment_key[name])
                for name in ("lyrics_file_sha", "lyrics_extra_sha", "language")
            )
        facts["timing_modified_blocks"] = _modified_blocks(lib, song, units)
        if aligned:
            facts["alignment_issues"] = _alignment_issues(lib, song, check_notes=check_notes)
    except (OSError, ValueError):
        pass
    return facts


def summary(lib: Library, song: Song, *, check_notes: bool = False) -> SongSummary:
    status = lib.status(song, check_notes=check_notes)
    return {
        "version": song.version,
        "id": song.id,
        "title": song.title,
        "artist": song.artist,
        "added_at": song.added_at,
        "source": song.source.model_dump(mode="json") if song.source else None,
        "project": song.project.model_dump(mode="json") if song.project else None,
        "background": song.background.model_dump(mode="json") if song.background else None,
        "slot_media": {
            slot: media.model_dump(mode="json") for slot, media in song.slot_media.items()
        },
        "landscape_media": {
            slot: media.model_dump(mode="json") for slot, media in song.landscape_media.items()
        },
        "make_settings": song.make_settings.model_dump(mode="json"),
        "has_lyrics": song.has_lyrics,
        "has_lyrics_extra": song.has_lyrics_extra,
        "results": song.results.model_dump(mode="json"),
        "sound_only": song.sound_only,
        "export_defaults": (
            song.export_defaults.model_dump(mode="json") if song.export_defaults else None
        ),
        "status": status,
        "job": None,
        "unreadable": False,
        **_lyrics_facts(lib, song, aligned=status["alignment"] == "ready", check_notes=check_notes),
        "last_alignment_log": _latest_alignment_log(lib, song.id),
        "last_alignment_result": _latest_alignment_result(lib, song),
        "preview_video": preview_video.status(lib.folder(song.id), song),
    }


def detail(lib: Library, song: Song) -> SongDetail:
    basics = summary(lib, song, check_notes=True)
    status = basics["status"]
    note_count = 0
    notes_path: Path | None = None
    if status["notes"] == "ready" and song.results.notes is not None:
        notes_path, notes = song_notes.notes_file(lib, song)
        note_count = len(notes) if notes is not None else 0
    revision: str | None = None
    guide_revision: str | None = None
    if status["separation"] == "ready":
        folder = lib.folder(song.id)
        parts = [
            waveform.stem_key(folder / "stems" / f"{name}.npy", song.results.separation)
            for name in ("vocals", "accompaniment")
        ]
        revision = ":".join(parts)
        if notes_path is not None and note_count:
            guide_revision = waveform.stem_key(notes_path, song.results.notes)
    return {
        **basics,
        "note_count": note_count,
        "playback_revision": revision,
        "guide_playback_revision": guide_revision,
    }
