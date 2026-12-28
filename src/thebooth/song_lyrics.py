"""곡의 가사 파일과 가사 편집기 상태."""

from __future__ import annotations

import json
import os
import shutil
import tempfile
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING, NotRequired, TypedDict

from thebooth import atomic_file, lyrics, lyrics_editor, make_check, timing
from thebooth.song import Song

if TYPE_CHECKING:
    from thebooth.library import Library


class LyricsEditorBlock(TypedDict):
    # 루비 묶음마다 원문에서 뺄 글자 수
    ruby: list[int]


class LyricsEditorState(TypedDict):
    version: NotRequired[int]
    text: str
    language: str
    ruby: bool
    format: lyrics_editor.LyricsFormat
    blocks: list[LyricsEditorBlock]


def recover_lyrics(folder: Path) -> None:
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
    atomic_file.write_text(folder / "song.json", record["song"])
    timing_path = folder / "char_timing.json"
    if record.get("timing") is None:
        timing_path.unlink(missing_ok=True)
    else:
        atomic_file.write_text(timing_path, record["timing"])
    if staged.exists():
        shutil.rmtree(staged)
    journal.unlink()


def set_lyrics(lib: Library, song_id: str, source: Path, extra: Path | None, language: str) -> Song:
    if not source.is_absolute() or (extra is not None and not extra.is_absolute()):
        raise ValueError("가사 경로는 절대 경로여야 합니다.")
    language = make_check.validate_lyrics_language(language)
    with lib.lock:
        song = lib.read(song_id)
        folder = lib.folder(song_id) / "lyrics"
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
        lib.save(song)
        # 에디터 저장과 같은 규칙으로, 블록 구성이 바뀌어 쓸 수 없게 된 타이밍 수정본을 버린다
        timing.prune(lib.folder(song_id) / "char_timing.json", [unit.text for unit in loaded_units])
        return song


def delete_lyrics(lib: Library, song_id: str) -> Song:
    with lib.lock:
        song = lib.read(song_id)
        folder = lib.folder(song_id) / "lyrics"
        (folder / "lyrics.txt").unlink(missing_ok=True)
        (folder / "lyrics-extra.txt").unlink(missing_ok=True)
        (folder / "editor.json").unlink(missing_ok=True)
        (lib.folder(song_id) / "alignment.json").unlink(missing_ok=True)
        song.has_lyrics = song.has_lyrics_extra = False
        song.results.alignment = None
        lib.save(song)
        return song


def _saved_editor(path: Path) -> LyricsEditorState | None:
    """편집기가 저장한 상태. 없거나 읽을 수 없으면 None."""
    if not path.is_file():
        return None
    try:
        saved = json.loads(path.read_text(encoding="utf-8"))
        if (
            saved.get("version") == 1
            and isinstance(saved.get("text"), str)
            and isinstance(saved.get("language"), str)
            and isinstance(saved.get("blocks"), list)
        ):
            if not isinstance(saved.get("ruby"), bool):
                # 루비 옵트인 이전 상태: 고른 루비가 하나라도 있으면 켜져 있던 것
                saved["ruby"] = any(
                    any(row.get("ruby") or []) for row in saved["blocks"] if isinstance(row, dict)
                )
            if saved.get("format") not in ("auto", "three_line", "lines"):
                saved["format"] = "auto"
            parsed = lyrics_editor.parse(
                saved["text"], saved["language"], saved["ruby"], saved["format"]
            )
            if len(saved["blocks"]) != len(parsed["blocks"]):
                saved["blocks"] = []
            return {
                "version": saved["version"],
                "text": saved["text"],
                "language": saved["language"],
                "ruby": saved["ruby"],
                "format": saved["format"],
                "blocks": saved["blocks"],
            }
    except (OSError, ValueError, AttributeError, TypeError):
        pass
    return None


def _editor_from_lines(units: list[lyrics.LyricUnit], language: str) -> LyricsEditorState:
    text = "\n".join(unit.text for unit in units)
    parsed = lyrics_editor.parse(text, language, format="lines")
    return {
        "text": text,
        "language": language,
        "ruby": False,
        "format": "lines",
        "blocks": (
            [{"ruby": []} for _ in parsed["blocks"]] if len(parsed["blocks"]) == len(units) else []
        ),
    }


def _removed_ruby(unit: lyrics.LyricUnit, block: lyrics_editor.LyricsBlock) -> list[int]:
    """보조 파일 원문에서 가사와 맞지 않는 글자를 루비 묶음마다 센다."""
    annotated, owners = lyrics._normalized_with_owners(block["original"])
    positions = lyrics._match(lyrics._squash(unit.text), annotated, right=True)
    matched = set(positions or [])
    removed = {owner for i, owner in enumerate(owners) if i not in matched}
    return [
        sum(i in removed for i in range(group["start"], group["end"])) for group in block["ruby"]
    ]


def _editor_from_extra(
    units: list[lyrics.LyricUnit], path: Path, language: str
) -> LyricsEditorState:
    extra = lyrics._extra_units(path)
    text = "\n\n".join("\n".join(unit) for unit in extra)
    format: lyrics_editor.LyricsFormat = "three_line" if language == "ja" else "auto"
    # 보조 파일 원문이 가사와 다르면(루비가 섞여 있으면) 루비 처리를 켠 상태로 복원한다
    uses_ruby = len(units) == len(extra) and any(
        lyrics._squash(unit.text) != lyrics._squash(row[0])
        for unit, row in zip(units, extra, strict=True)
    )
    parsed = lyrics_editor.parse(text, language, uses_ruby, format)
    blocks: list[LyricsEditorBlock] = []
    # 복원할 수 없으면 텍스트만 돌려준다 — 루비는 추정값으로 다시 시작한다
    if len(extra) == len(units) == len(parsed["blocks"]):
        blocks = [
            {"ruby": _removed_ruby(unit, block)}
            for unit, block in zip(units, parsed["blocks"], strict=True)
        ]
    return {
        "text": text,
        "language": language,
        "ruby": uses_ruby,
        "format": format,
        "blocks": blocks,
    }


def editor(lib: Library, song_id: str) -> LyricsEditorState:
    with lib.lock:
        song = lib.read(song_id)
        folder = lib.folder(song_id) / "lyrics"
        language = song.make_settings.lyrics_lang
        if not song.has_lyrics:
            return {
                "text": "",
                "language": language,
                "ruby": False,
                "format": "auto",
                "blocks": [],
            }
        saved = _saved_editor(folder / "editor.json")
        if saved is not None:
            return saved
        _, units = lib._load_lyrics(song)
        if not song.has_lyrics_extra:
            return _editor_from_lines(units, language)
        return _editor_from_extra(units, folder / "lyrics-extra.txt", language)


@dataclass(frozen=True)
class _EditedLyrics:
    """편집기에서 받은 가사를 파일로 쓸 모양."""

    plain_lines: list[str]
    # 줄마다 글자에 붙을 루비 음절 수
    expected: list[tuple[int, ...]]
    extra_lines: list[str]
    lyrics_only: bool


def _edited_lyrics(
    blocks: list[lyrics_editor.LyricsBlock], decisions: list[list[int]]
) -> _EditedLyrics:
    plain_lines: list[str] = []
    expected: list[tuple[int, ...]] = []
    extra_lines: list[str] = []
    for block, selected in zip(blocks, decisions, strict=True):
        number = block["number"]
        if block["error"]:
            raise ValueError(f"{number}번째 블록: {block['error']}")
        plain, weights = lyrics_editor.plain_and_expected(
            block["original"], block["ruby"], selected
        )
        if not plain.strip():
            raise ValueError(f"{number}번째 블록의 원문이 비어 있습니다.")
        plain_lines.append(plain)
        expected.append(weights)
        lines = [block["original"], block["pronunciation"]]
        if block["translation"] is not None:
            lines.append(block["translation"])
        extra_lines.append("\n".join(lines))
    lyrics_only = all(not block["pronunciation"] for block in blocks)
    return _EditedLyrics(plain_lines, expected, extra_lines, lyrics_only)


def _stage_lyrics(staged: Path, edited: _EditedLyrics) -> None:
    """가사 파일을 쓰고, 다시 읽었을 때 편집기에서 고른 루비 경계와 같은지 확인한다."""
    atomic_file.write_text(staged / "lyrics.txt", "\n".join(edited.plain_lines) + "\n")
    if not edited.lyrics_only:
        atomic_file.write_text(staged / "lyrics-extra.txt", "\n\n".join(edited.extra_lines) + "\n")
    loaded_lines, units = lyrics.load(
        staged / "lyrics.txt", None if edited.lyrics_only else staged / "lyrics-extra.txt"
    )
    if loaded_lines != edited.plain_lines or len(units) != len(edited.expected):
        raise ValueError("가사 블록과 저장할 원문이 맞지 않습니다.")
    # 원문만 있는 가사는 루비가 없어 기존 "가사 파일만" 처리(weights)를 그대로 쓴다
    for index, (unit, wanted) in enumerate(zip(units, edited.expected, strict=True), 1):
        if not edited.lyrics_only and unit.weights != wanted:
            raise ValueError(
                f"{index}번째 블록의 루비 경계를 기존 가사 처리와 "
                "일치시킬 수 없습니다. 경계를 바꿔 주세요."
            )


def _replace_lyrics(lib: Library, song: Song, edited: _EditedLyrics, language: str) -> None:
    """준비한 가사 폴더로 바꾼다. 도중에 끊기면 recover_lyrics가 기록을 보고 되돌린다."""
    folder = lib.folder(song.id)
    staged, backup, current = folder / ".lyrics-new", folder / ".lyrics-old", folder / "lyrics"
    journal = folder / ".lyrics-transaction.json"
    timing_path = folder / "char_timing.json"
    old_timing = timing_path.read_text(encoding="utf-8") if timing_path.exists() else None
    atomic_file.write_text(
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
    song.has_lyrics_extra = not edited.lyrics_only
    song.make_settings.lyrics_lang = language
    lib.save(song)
    timing.prune(timing_path, edited.plain_lines)
    journal.unlink()
    if backup.exists():
        shutil.rmtree(backup)


def save_editor(
    lib: Library,
    song_id: str,
    text: str,
    language: str,
    decisions: list[list[int]],
    ruby: bool = False,
    format: lyrics_editor.LyricsFormat = "auto",
) -> Song:
    with lib.lock:
        song = lib.read(song_id)
        parsed = lyrics_editor.parse(text, language, ruby, format)
        blocks = parsed["blocks"]
        if not blocks and not text.strip() and not decisions:
            return lib.delete_lyrics(song_id)
        if not blocks or len(blocks) != len(decisions):
            raise ValueError("가사 블록과 루비 경계 개수를 확인해 주세요.")
        edited = _edited_lyrics(blocks, decisions)
        folder = lib.folder(song_id)
        staged = folder / ".lyrics-new"
        for path in (staged, folder / ".lyrics-old"):
            if path.exists():
                shutil.rmtree(path)
        staged.mkdir()
        try:
            _stage_lyrics(staged, edited)
            atomic_file.write_text(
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
            _replace_lyrics(lib, song, edited, language)
            return song
        except BaseException:
            if (folder / ".lyrics-transaction.json").exists():
                recover_lyrics(folder)
            elif staged.exists():
                shutil.rmtree(staged)
            raise
