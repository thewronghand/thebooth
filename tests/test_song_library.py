"""곡 보관함과 내보내기는 임시 폴더와 주입 모델만 사용한다."""

import json
import os
import shutil
import subprocess
import threading
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from pathlib import Path
from typing import Any

import numpy as np
import pytest
from fastapi.testclient import TestClient

from tests.fake_ffmpeg import FakeProcess
from tests.flat_options import make_options
from tests.test_guide_pipeline import FakePitch
from tests.test_lyrics_pipeline import FakeAligner
from tests.test_pipeline import FakeSeparator, _song
from tests.test_server import HEADERS, TOKEN, wait_for
from thebooth import (
    audio,
    cache,
    export_files,
    failures,
    library,
    models,
    pipeline,
    server,
    song_background,
    tools,
)
from thebooth.export_files import safe_title
from thebooth.export_plan import KEY_UNITS
from thebooth.make_options import Separator
from thebooth.progress import JobCancelled, NullProgress
from thebooth.song import ID_RE, SongStatus
from thebooth.song_export import Drawing
from thebooth.song_make import MakeResult
from thebooth.song_preview import PreviewScreen
from thebooth.stems import Stems
from thebooth.visualizer.common import VisualizerStyle


def make_library(tmp_path: Path) -> library.Library:
    return library.Library(tmp_path / "songs", tmp_path / "cache", tmp_path / "models")


def lyric_file(tmp_path: Path, value: int = 65) -> Path:
    path = tmp_path / "input-lyrics.txt"
    path.write_text(chr(value), encoding="utf-8")
    return path


def make_song(
    lib: library.Library, song_id: str, sep: FakeSeparator, pit: FakePitch, ali: FakeAligner
) -> MakeResult:
    prepared = lib.prepare_make(
        song_id,
        separator_factory=sep.factory,
        pitch_factory=pit.factory,
        aligner_factory=ali.factory,
    )
    return lib.make(
        song_id,
        prepared,
        separator_factory=sep.factory,
        pitch_factory=pit.factory,
        aligner_factory=ali.factory,
    )


def options(tmp_path: Path, **values: Any) -> library.ExportSettings:
    return library.ExportSettings.model_validate(
        {
            "formats": ["mp3"],
            "variants": [{"key": 0}],
            "output_dir": tmp_path,
            **values,
        }
    )


def renderer(ass: Path | None, sound: Path, output: Path) -> None:
    assert ass is not None and ass.is_file() and sound.is_file()
    output.write_bytes(b"video")


def test_create_list_corruption_and_delete(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    lib = make_library(tmp_path)
    source = _song(tmp_path).rename(tmp_path / "Original.WAV")
    song = lib.create(source)
    assert ID_RE.fullmatch(song.id)
    folder = lib.folder(song.id)
    assert song.source is not None
    assert song.title == "Original" and song.source.filename == "source.wav"
    assert (folder / "source.wav").read_bytes() == source.read_bytes()
    assert song.source.sha256 == cache.file_sha256(source)
    assert lib.list()[0]["status"] == {"separation": "none", "notes": "none", "alignment": "none"}
    with pytest.raises(library.SongNotFound):
        lib.folder("../x")
    bad = lib.root / "20260101-abcdef"
    bad.mkdir()
    (bad / "song.json").write_text("{}", encoding="utf-8")
    (lib.root / ".hidden").mkdir()
    items = lib.list()
    assert len(items) == 2 and next(i for i in items if i["id"] == bad.name)["unreadable"]
    moved = lib.delete(bad.name)
    assert moved == lib.root / ".deleted" / bad.name and len(lib.list()) == 1
    moved = lib.delete(song.id)
    assert moved.is_dir() and not lib.list()

    def fail_copy(_source: Path, _target: Path) -> None:
        raise OSError("copy failed")

    monkeypatch.setattr(shutil, "copyfile", fail_copy)
    with pytest.raises(OSError):
        lib.create(source)
    assert not [p for p in lib.root.iterdir() if not p.name.startswith(".")]


@pytest.mark.parametrize("extension", ["MP3", "m4a", "Wav", "flac", "ogg", "webm", "mp4"])
def test_create_accepts_supported_extensions_case_insensitively(
    tmp_path: Path, extension: str
) -> None:
    source = tmp_path / f"input.{extension}"
    source.write_bytes(b"data")
    song = make_library(tmp_path).create(source)
    assert song.source is not None
    assert song.source.filename == f"source.{extension.lower()}"


@pytest.mark.parametrize("extension", ["", ".txt", ".가"])
def test_create_rejects_unsupported_extensions_with_korean_error(
    tmp_path: Path, extension: str
) -> None:
    source = tmp_path / f"input{extension}"
    source.write_bytes(b"data")
    with song_client(tmp_path) as client:
        response = client.post("/songs", headers=HEADERS, json={"source_path": str(source)})
        assert response.status_code == 400
        assert "지원하지 않는 원곡 확장자" in response.json()["error"]
        assert client.get("/songs", headers=HEADERS).json() == []


def test_freshness_and_only_stale_steps_run(tmp_path: Path) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    lyric = lyric_file(tmp_path)
    lib.set_lyrics(song.id, lyric, None, "ja")
    sep, pit, ali = FakeSeparator(), FakePitch(), FakeAligner()
    make_song(lib, song.id, sep, pit, ali)
    assert lib.status(lib.read(song.id)) == dict.fromkeys(
        ("separation", "notes", "alignment"), "ready"
    )
    make_song(lib, song.id, sep, pit, ali)
    assert (sep.calls, pit.calls, ali.calls) == (1, 1, 1)
    lib.update(song.id, settings={"pitch_extractor": "rmvpe"})
    assert lib.status(lib.read(song.id)) == {
        "separation": "ready",
        "notes": "stale",
        "alignment": "ready",
    }
    make_song(lib, song.id, sep, pit, ali)
    assert (sep.calls, pit.calls, ali.calls) == (1, 2, 1)
    lyric_file(tmp_path, 66)
    lib.set_lyrics(song.id, lyric, None, "ja")
    assert lib.status(lib.read(song.id))["alignment"] == "stale"
    make_song(lib, song.id, sep, pit, ali)
    assert (sep.calls, pit.calls, ali.calls) == (1, 2, 2)
    lib.update(song.id, settings={"model_id": "melband-roformer-karaoke"})
    assert lib.status(lib.read(song.id)) == dict.fromkeys(
        ("separation", "notes", "alignment"), "stale"
    )
    make_song(lib, song.id, sep, pit, ali)
    assert (sep.calls, pit.calls, ali.calls) == (2, 3, 3)
    lib.delete_lyrics(song.id)
    assert not lib.read(song.id).has_lyrics
    assert lib.status(lib.read(song.id))["alignment"] == "none"
    assert not lib.cache_root.exists()


def test_copy_existing_caches_without_writing_new_cache(tmp_path: Path) -> None:
    lib = make_library(tmp_path)
    source, lyric = _song(tmp_path), lyric_file(tmp_path)
    sep, pit, ali = FakeSeparator(), FakePitch(), FakeAligner()
    pipeline.make(
        source,
        tmp_path / "warm.mp3",
        0,
        make_options(
            separator_factory=sep.factory,
            guide=True,
            pitch_factory=pit.factory,
            lyrics=lyric,
            video_output=tmp_path / "warm.mp4",
            aligner_factory=ali.factory,
            video_renderer=renderer,
        ),
        models_root=lib.models_root,
        cache_root=lib.cache_root,
    )
    song = lib.create(source)
    lib.set_lyrics(song.id, lyric, None, "ja")
    before = {
        p.relative_to(lib.cache_root): p.read_bytes()
        for p in lib.cache_root.rglob("*")
        if p.is_file()
    }
    result = make_song(lib, song.id, sep, pit, ali)
    assert result["cache_hit"] == {"separation": True, "notes": True, "alignment": True}
    assert (sep.calls, pit.calls, ali.calls) == (1, 1, 1)
    assert before == {
        p.relative_to(lib.cache_root): p.read_bytes()
        for p in lib.cache_root.rglob("*")
        if p.is_file()
    }
    assert (lib.folder(song.id) / "notes.json").is_file()
    assert (lib.folder(song.id) / "alignment.json").is_file()
    assert np.load(lib.folder(song.id) / "stems" / "vocals.npy").dtype == np.float32


def test_names_multi_export_and_preconditions(tmp_path: Path) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path), "CON")
    sep, pit, ali = FakeSeparator(), FakePitch(), FakeAligner()
    with pytest.raises(ValueError, match="먼저 만들기"):
        lib.prepare_export(song.id, options(tmp_path))
    make_song(lib, song.id, sep, pit, ali)
    mp4 = options(tmp_path, formats=["mp4"])
    with pytest.raises(ValueError, match="MP4"):
        lib.prepare_export(song.id, mp4, video_renderer=renderer)
    lib.set_lyrics(song.id, lyric_file(tmp_path), None, "ja")
    make_song(lib, song.id, sep, pit, ali)
    (tmp_path / "_CON - 원키.ass").write_bytes(b"existing")
    settings = options(
        tmp_path,
        formats=["mp3", "mp4"],
        save_vocals=True,
        guide=True,
        variants=[{"key": 0}, {"gender": "f2m", "key": 0}, {"gender": "m2f", "key": -1}],
    )
    prepared = lib.prepare_export(song.id, settings, video_renderer=renderer)
    result = lib.export(song.id, settings, prepared, Drawing(video_renderer=renderer))
    first, second, third = result.variants
    assert first["label"] == "원키" and first["paths"]["mp3"].name == "_CON - 원키 (2).mp3"
    assert {path.stem for key, path in first["paths"].items() if key != "vocals"} == {
        "_CON - 원키 (2)"
    }
    assert first["paths"]["vocals"].name == "_CON - 원키 (2) 보컬.mp3"
    assert second["label"] == "여→남 -5" and third["label"] == "남→여 +5 키 -1"
    assert all(path.is_file() for item in result.variants for path in item["paths"].values())
    assert (tmp_path / "_CON - 원키.ass").read_bytes() == b"existing"
    assert not list(tmp_path.glob("*.bak*"))
    assert lib.read(song.id).export_defaults == settings
    assert len(safe_title("😀" * 150).encode("utf-8")) <= 120
    assert safe_title('bad<>:"/\\|?* .').endswith("_")
    assert safe_title("COM¹.txt") == "_COM¹.txt"
    with pytest.raises(ValueError):
        options(tmp_path, variants=[{"key": 0}, {"key": 0}])
    with pytest.raises(ValueError):
        options(tmp_path, variants=[{"gender": "m2f", "key": 8}])


def test_export_file_name_replaces_title_and_is_not_saved(tmp_path: Path) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path), "곡 제목")
    make_song(lib, song.id, FakeSeparator(), FakePitch(), FakeAligner())
    settings = options(tmp_path, file_name="  연습/버전  ", variants=[{"key": 0}, {"key": 2}])
    assert settings.file_name == "연습/버전"
    prepared = lib.prepare_export(song.id, settings)
    result = lib.export(song.id, settings, prepared)
    names = [item["paths"]["mp3"].name for item in result.variants]
    assert names == ["연습_버전 - 원키.mp3", "연습_버전 - 키 +2.mp3"]
    saved = lib.read(song.id).export_defaults
    assert isinstance(saved, library.ExportSettings) and saved.file_name is None
    assert options(tmp_path, file_name="   ").file_name is None
    blank = options(tmp_path, file_name=" ")
    result = lib.export(song.id, blank, lib.prepare_export(song.id, blank))
    assert result.variants[0]["paths"]["mp3"].name == "곡 제목 - 원키.mp3"


def test_later_export_fields_are_absent_by_default_and_kept_when_set(tmp_path: Path) -> None:
    default = options(tmp_path).model_dump(mode="json")
    later = {"output_dir_picked", "file_name", "pitch_bars", "square_view", "wide_view"}
    assert not later & default.keys()
    changed = options(
        tmp_path,
        output_dir_picked=True,
        file_name="연습",
        pitch_bars=True,
        square_view="off",
        wide_view="heat",
    )
    dumped = changed.model_dump(mode="json")
    assert dumped["output_dir_picked"] is True
    assert dumped["file_name"] == "연습"
    assert dumped["pitch_bars"] is True
    assert (dumped["square_view"], dumped["wide_view"]) == ("off", "heat")
    assert library.ExportSettings.model_validate(dumped) == changed


@pytest.mark.parametrize("style", ["smooth", "dots", "led"])
def test_song_that_kept_a_visualizer_style_opens_without_it(tmp_path: Path, style: str) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path), "곡")
    record = lib.folder(song.id) / "song.json"
    stored = json.loads(record.read_text(encoding="utf-8"))
    stored["export_defaults"] = {
        **options(tmp_path, square_view="graph").model_dump(mode="json"),
        "visualizer_style": style,
    }
    record.write_text(json.dumps(stored), encoding="utf-8")
    assert lib.read(song.id).export_defaults == options(tmp_path, square_view="graph")
    lib.save(lib.read(song.id))
    assert "visualizer_style" not in record.read_text(encoding="utf-8")


@pytest.mark.parametrize("style", ["smooth", "dots", "rpg"])
def test_export_request_takes_the_theme_style_but_does_not_keep_it(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, style: str
) -> None:
    seen: list[Any] = []
    export = library.Library.export

    def spy(
        self: library.Library, song_id: str, body: Any, prepared: Any, drawing: Drawing, **rest: Any
    ) -> library.ExportResult:
        seen.append(drawing.visualizer_style)
        return export(self, song_id, body, prepared, drawing, **rest)

    monkeypatch.setattr(library.Library, "export", spy)
    with song_client(
        tmp_path, separator_factory=FakeSeparator().factory, pitch_factory=FakePitch().factory
    ) as client:
        song = client.post(
            "/songs", headers=HEADERS, json={"source_path": str(_song(tmp_path))}
        ).json()
        url = f"/songs/{song['id']}"
        made = client.post(f"{url}/make", headers=HEADERS)
        assert made.status_code == 202
        wait_for(client, made.json()["job_id"], "done")
        body = {**options(tmp_path).model_dump(mode="json"), "visualizer_style": style}
        job = client.post(f"{url}/export", headers=HEADERS, json=body)
        assert job.status_code == 202
        wait_for(client, job.json()["job_id"], "done")
        assert seen == [style]
        saved = client.get(url, headers=HEADERS).json()["export_defaults"]
        assert saved["formats"] == ["mp3"] and "visualizer_style" not in saved
        wrong = client.post(
            f"{url}/export", headers=HEADERS, json={**body, "visualizer_style": "led"}
        )
        assert wrong.status_code == 400


def test_export_long_file_name_is_cut_like_title(tmp_path: Path) -> None:
    lib = make_library(tmp_path)
    long_title = "가" * 250
    song = lib.create(_song(tmp_path), long_title)
    make_song(lib, song.id, FakeSeparator(), FakePitch(), FakeAligner())
    settings = options(tmp_path, file_name=long_title)
    result = lib.export(song.id, settings, lib.prepare_export(song.id, settings))
    assert result.variants[0]["paths"]["mp3"].name == f"{'가' * 40} - 원키.mp3"


def test_export_progress_cancel_partial_and_real_render_wrapper(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    lib.set_lyrics(song.id, lyric_file(tmp_path), None, "ja")
    make_song(lib, song.id, FakeSeparator(), FakePitch(), FakeAligner())
    fake_bin = tmp_path / "ffmpeg"
    fake_bin.write_bytes(b"tool")
    monkeypatch.setattr(tools, "ffmpeg_path", lambda _root: fake_bin)
    monkeypatch.setattr(tools, "check_ass", lambda _path: None)
    monkeypatch.setattr(
        subprocess,
        "Popen",
        lambda command, **kw: FakeProcess(
            command, stderr=kw["stderr"], progress="out_time_us=100000\nout_time_us=200000\n"
        ),
    )

    class Progress(NullProgress):
        def __init__(self) -> None:
            self.stages: list[tuple[str, int | None]] = []
            self.advances: list[int] = []
            self.messages: list[str] = []
            self.files: dict[str, Path] = {}
            self.cancel = False

        def stage(self, name: str, total: int | None = None) -> None:
            self.stages.append((name, total))

        def advance(self, done: int) -> None:
            self.advances.append(done)
            self.cancel = done >= KEY_UNITS

        def message(self, text: str) -> None:
            self.messages.append(text)

        def saved(self, name: str, path: Path) -> None:
            self.files[name] = path

        def check_cancelled(self) -> None:
            if self.cancel:
                raise JobCancelled()

    settings = options(tmp_path, formats=["mp3", "mp4"], variants=[{"key": 0}, {"key": 1}])
    prepared = lib.prepare_export(song.id, settings)
    progress = Progress()
    with pytest.raises(JobCancelled):
        lib.export(song.id, settings, prepared, progress=progress)
    assert set(progress.files) == {"export_1_mp3", "export_1_ass", "export_1_mp4"}
    assert all(p.is_file() for p in progress.files.values())
    assert progress.stages == [("export", 2 * KEY_UNITS)]
    assert progress.advances[-1] == KEY_UNITS
    assert progress.advances == sorted(set(progress.advances))
    assert any("MP4 렌더 중" in msg for msg in progress.messages)
    assert not list(tmp_path.glob(".thebooth-export-*"))
    assert not list((tmp_path / "cache" / "exports").glob(".thebooth-export-*"))
    assert not (tmp_path / "song - 키 +1.mp3").exists()


@contextmanager
def song_client(tmp_path: Path, **kwargs: Any) -> Iterator[TestClient]:
    app = server.create_app(
        TOKEN,
        roots=server.Roots(
            models=tmp_path / "models", cache=tmp_path / "cache", songs=tmp_path / "songs"
        ),
        **kwargs,
    )
    with TestClient(app) as client:
        yield client


def test_api_auth_validation_jobs_409_and_delete(tmp_path: Path) -> None:
    source = _song(tmp_path)
    started, release = threading.Event(), threading.Event()
    separator, extractor = FakeSeparator(), FakePitch()

    def slow_factory() -> tuple[Separator, str]:
        inner, device = separator.factory()

        def run(mix: audio.Audio) -> Any:
            started.set()
            assert release.wait(5)
            return inner(mix)

        return run, device

    with song_client(
        tmp_path,
        separator_factory=slow_factory,
        pitch_factory=extractor.factory,
        origins=["app://thebooth"],
    ) as client:
        assert client.get("/songs").status_code == 401
        preflight = client.options(
            "/songs", headers={"Origin": "app://thebooth", "Access-Control-Request-Method": "PATCH"}
        )
        assert all(
            method in preflight.headers["access-control-allow-methods"]
            for method in ("PATCH", "PUT", "DELETE")
        )
        assert (
            client.post("/songs", headers=HEADERS, json={"source_path": "relative"}).status_code
            == 400
        )
        assert (
            client.post(
                "/songs", headers=HEADERS, json={"source_path": str(source), "other": 1}
            ).status_code
            == 400
        )
        response = client.post("/songs", headers=HEADERS, json={"source_path": str(source)})
        assert response.status_code == 201
        song_id = response.json()["id"]
        assert client.get(f"/songs/{song_id}", headers=HEADERS).json()["job"] is None
        payload = {"formats": ["mp3"], "variants": [{"key": 0}], "output_dir": str(tmp_path)}
        assert (
            client.post(f"/songs/{song_id}/export", headers=HEADERS, json=payload).status_code
            == 400
        )
        job = client.post(f"/songs/{song_id}/make", headers=HEADERS).json()["job_id"]
        try:
            assert started.wait(5)
            assert client.get(f"/songs/{song_id}", headers=HEADERS).json()["job"] == {
                "job_id": job,
                "kind": "make",
                "status": "running",
            }
            assert client.post(f"/songs/{song_id}/make", headers=HEADERS).status_code == 409
            assert (
                client.post(f"/songs/{song_id}/export", headers=HEADERS, json=payload).status_code
                == 409
            )
            assert client.delete(f"/songs/{song_id}", headers=HEADERS).status_code == 409
            assert (
                client.patch(
                    f"/songs/{song_id}",
                    headers=HEADERS,
                    json={"make_settings": {"pitch_extractor": "rmvpe"}},
                ).status_code
                == 409
            )
            assert (
                client.put(
                    f"/songs/{song_id}/lyrics",
                    headers=HEADERS,
                    json={"lyrics_path": str(lyric_file(tmp_path)), "lyrics_lang": "ja"},
                ).status_code
                == 409
            )
            assert (
                client.patch(
                    f"/songs/{song_id}", headers=HEADERS, json={"title": "new"}
                ).status_code
                == 200
            )
        finally:
            release.set()
        wait_for(client, job, "done")
        assert client.get(f"/songs/{song_id}", headers=HEADERS).json()["title"] == "new"
        assert (
            client.post(
                f"/songs/{song_id}/export",
                headers=HEADERS,
                json={**payload, "variants": [{"key": 0}, {"key": 0}]},
            ).status_code
            == 400
        )
        assert (
            client.patch(
                f"/songs/{song_id}", headers=HEADERS, json={"make_settings": {"bad": 1}}
            ).status_code
            == 400
        )
        export = client.post(f"/songs/{song_id}/export", headers=HEADERS, json=payload)
        assert export.status_code == 202
        assert wait_for(client, export.json()["job_id"], "done")["result"]["variants"][0]["paths"][
            "mp3"
        ]
        removed = client.delete(f"/songs/{song_id}", headers=HEADERS)
        assert removed.status_code == 200 and Path(removed.json()["deleted_path"]).is_dir()
        assert client.get(f"/songs/{song_id}", headers=HEADERS).status_code == 404
        assert client.get("/songs/..%2Foutside", headers=HEADERS).status_code in (400, 404)
        assert client.get("/songs", headers=HEADERS).json() == []


def test_lyrics_extra_language_and_corrupt_results(tmp_path: Path) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    lyric = lyric_file(tmp_path)
    extra = tmp_path / "extra.txt"
    extra.write_text(chr(65) + "\n" + chr(65), encoding="utf-8")
    lib.set_lyrics(song.id, lyric, extra, "ja")
    sep, pit, ali = FakeSeparator(), FakePitch(), FakeAligner()
    make_song(lib, song.id, sep, pit, ali)
    extra.write_text(chr(65) + "\n" + chr(66), encoding="utf-8")
    lib.set_lyrics(song.id, lyric, extra, "ja")
    assert lib.status(lib.read(song.id))["alignment"] == "stale"
    make_song(lib, song.id, sep, pit, ali)
    assert ali.calls == 2
    lib.update(song.id, settings={"lyrics_lang": "en"})
    assert lib.status(lib.read(song.id))["alignment"] == "stale"
    make_song(lib, song.id, sep, pit, ali)
    assert ali.calls == 3
    before = (lib.folder(song.id) / "lyrics" / "lyrics-extra.txt").read_bytes()
    extra.write_text(chr(66), encoding="utf-8")
    with pytest.raises(ValueError):
        lib.set_lyrics(song.id, lyric, extra, "en")
    assert (lib.folder(song.id) / "lyrics" / "lyrics-extra.txt").read_bytes() == before
    (lib.folder(song.id) / "notes.json").write_text("{}", encoding="utf-8")
    assert lib.status(lib.read(song.id)) == {
        "separation": "ready",
        "notes": "stale",
        "alignment": "ready",
    }
    with pytest.raises(ValueError, match="먼저 만들기"):
        lib.prepare_export(song.id, options(tmp_path, guide=True))
    lib.prepare_export(song.id, options(tmp_path, guide=False))
    lib.delete_lyrics(song.id)
    assert not (lib.folder(song.id) / "alignment.json").exists()


def test_list_records_where_a_bug_hid_a_song(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    monkeypatch.setenv("THEBOOTH_ERROR_LINES", "1")

    def broken(_song: library.Song, **_checks: bool) -> None:
        raise KeyError("비공개 내용")

    def reports() -> list[tuple[str, str]]:
        lines = capsys.readouterr().err.splitlines()
        assert "비공개" not in "\n".join(lines)
        found = [
            json.loads(line.removeprefix(failures.ERROR_PREFIX))
            for line in lines
            if line.startswith(failures.ERROR_PREFIX)
        ]
        return [(item["level"], item["frames"][0]["call"]) for item in found]

    capsys.readouterr()
    for _ in range(2):
        with monkeypatch.context() as patch:
            patch.setattr(lib, "status", broken)
            assert lib.list()[0]["unreadable"]
            assert reports() == [("error", "broken")]
            lib.list()
            assert reports() == []
        assert lib.list()[0]["id"] == song.id
        assert reports() == []  # 다시 읽힌 뒤 또 실패하면 새로 기록한다


def test_list_treats_a_broken_recovery_record_as_damage(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    monkeypatch.setenv("THEBOOTH_ERROR_LINES", "1")
    (lib.folder(song.id) / ".lyrics-transaction.json").write_text("{", encoding="utf-8")
    capsys.readouterr()
    assert lib.list()[0]["unreadable"]
    (line,) = [
        line
        for line in capsys.readouterr().err.splitlines()
        if line.startswith(failures.ERROR_PREFIX)
    ]
    assert json.loads(line.removeprefix(failures.ERROR_PREFIX))["level"] == "warning"


def test_metadata_requires_version_fields_and_atomic_update(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    path = lib.folder(song.id) / "song.json"
    original = path.read_bytes()
    payload = json.loads(original)
    del payload["version"]
    payload["title"] = "비공개 제목"
    path.write_text(json.dumps(payload), encoding="utf-8")
    capsys.readouterr()
    assert lib.list()[0]["title"] == "읽을 수 없는 곡"
    logged = capsys.readouterr().err
    assert song.id in logged and "ValidationError" in logged and "library.py" in logged
    assert "비공개" not in logged
    lib.list()
    assert capsys.readouterr().err == ""
    path.write_bytes(original)
    payload = json.loads(original)
    payload["version"] = 2
    path.write_text(json.dumps(payload), encoding="utf-8")
    assert lib.list()[0]["unreadable"] is True
    path.write_bytes(original)

    def failed_replace(_source: Path, _destination: Path) -> None:
        raise OSError("replace failed")

    monkeypatch.setattr(os, "replace", failed_replace)
    with pytest.raises(OSError):
        lib.update(song.id, title="updated")
    assert path.read_bytes() == original
    assert not list(path.parent.glob("*.tmp"))


def test_queued_job_collision_and_cancellation(tmp_path: Path) -> None:
    source = _song(tmp_path)
    with song_client(
        tmp_path, separator_factory=FakeSeparator().factory, pitch_factory=FakePitch().factory
    ) as client:
        created = client.post("/songs", headers=HEADERS, json={"source_path": str(source)})
        song_id = created.json()["id"]
        make_id = client.post(f"/songs/{song_id}/make", headers=HEADERS).json()["job_id"]
        wait_for(client, make_id, "done")
        started, release = threading.Event(), threading.Event()
        queue = client.app.state.jobs  # type: ignore[attr-defined]

        def block(_progress: Any) -> None:
            started.set()
            assert release.wait(5)

        blocker = queue.submit("pull", block)
        assert started.wait(5)
        payload = {"formats": ["mp3"], "variants": [{"key": 0}], "output_dir": str(tmp_path)}
        try:
            queued = client.post(f"/songs/{song_id}/export", headers=HEADERS, json=payload)
            assert queued.status_code == 202
            job_id = queued.json()["job_id"]
            assert (
                client.get(f"/songs/{song_id}", headers=HEADERS).json()["job"]["status"] == "queued"
            )
            assert client.delete(f"/songs/{song_id}", headers=HEADERS).status_code == 409
            (tmp_path / "song - 원키.ass").write_bytes(b"reserved")
        finally:
            release.set()
        wait_for(client, blocker, "done")
        finished = wait_for(client, job_id, "done")
        assert Path(finished["result"]["variants"][0]["paths"]["mp3"]).name == "song - 원키 (2).mp3"
        started.clear()
        release.clear()
        blocker = queue.submit("pull", block)
        assert started.wait(5)
        try:
            pending = client.post(f"/songs/{song_id}/make", headers=HEADERS).json()["job_id"]
            assert client.post(f"/jobs/{pending}/cancel", headers=HEADERS).status_code == 202
            assert client.get(f"/songs/{song_id}", headers=HEADERS).json()["job"] is None
            assert client.delete(f"/songs/{song_id}", headers=HEADERS).status_code == 200
        finally:
            release.set()
        wait_for(client, blocker, "done")


def test_api_cancel_during_render_keeps_only_completed_outputs(tmp_path: Path) -> None:
    source, lyric = _song(tmp_path), lyric_file(tmp_path)
    started, release = threading.Event(), threading.Event()

    def slow_render(_ass: Path, _sound: Path, output: Path) -> None:
        output.write_bytes(b"incomplete")
        started.set()
        assert release.wait(5)

    with song_client(
        tmp_path,
        separator_factory=FakeSeparator().factory,
        pitch_factory=FakePitch().factory,
        aligner_factory=FakeAligner().factory,
        video_renderer=slow_render,
    ) as client:
        song_id = client.post("/songs", headers=HEADERS, json={"source_path": str(source)}).json()[
            "id"
        ]
        assert (
            client.put(
                f"/songs/{song_id}/lyrics",
                headers=HEADERS,
                json={"lyrics_path": str(lyric), "lyrics_lang": "ja"},
            ).status_code
            == 200
        )
        job = client.post(f"/songs/{song_id}/make", headers=HEADERS).json()["job_id"]
        wait_for(client, job, "done")
        payload = {"formats": ["mp3", "mp4"], "variants": [{"key": 0}], "output_dir": str(tmp_path)}
        job = client.post(f"/songs/{song_id}/export", headers=HEADERS, json=payload).json()[
            "job_id"
        ]
        try:
            assert started.wait(5)
            assert client.post(f"/jobs/{job}/cancel", headers=HEADERS).status_code == 202
        finally:
            release.set()
        snapshot = wait_for(client, job, "cancelled")
        partial = snapshot["partial"]
        assert set(partial) == {"export_1_mp3", "export_1_ass"}
        assert all(Path(path).is_file() for path in partial.values())
        assert not (tmp_path / "song - 원키.mp4").exists()
        assert not list(tmp_path.glob(".thebooth-export-*"))
        assert not list((tmp_path / "cache" / "exports").glob(".thebooth-export-*"))


def test_api_failed_second_render_preserves_completed_outputs(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    fake_bin = tmp_path / "ffmpeg"
    fake_bin.write_bytes(b"tool")
    monkeypatch.setattr(tools, "ffmpeg_path", lambda _root: fake_bin)
    monkeypatch.setattr(tools, "check_ass", lambda _path: None)
    calls = 0

    def fake_ffmpeg(command: list[str], **kwargs: Any) -> FakeProcess:
        nonlocal calls
        calls += 1
        return FakeProcess(
            command,
            stderr=kwargs["stderr"],
            error="렌더 실패" if calls == 2 else "",
            returncode=1 if calls == 2 else 0,
        )

    with song_client(
        tmp_path,
        separator_factory=FakeSeparator().factory,
        pitch_factory=FakePitch().factory,
        aligner_factory=FakeAligner().factory,
    ) as client:
        song_id = client.post(
            "/songs", headers=HEADERS, json={"source_path": str(_song(tmp_path))}
        ).json()["id"]
        assert (
            client.put(
                f"/songs/{song_id}/lyrics",
                headers=HEADERS,
                json={"lyrics_path": str(lyric_file(tmp_path)), "lyrics_lang": "ja"},
            ).status_code
            == 200
        )
        job = client.post(f"/songs/{song_id}/make", headers=HEADERS).json()["job_id"]
        wait_for(client, job, "done")
        monkeypatch.setattr(subprocess, "Popen", fake_ffmpeg)
        payload = {
            "formats": ["mp3", "mp4"],
            "variants": [{"key": 0}, {"key": 1}],
            "output_dir": str(tmp_path),
        }
        response = client.post(f"/songs/{song_id}/export", headers=HEADERS, json=payload)
        assert response.status_code == 202
        snapshot = wait_for(client, response.json()["job_id"], "failed")
        assert calls == 2 and "ffmpeg 렌더 실패" in snapshot["error"]
        partial = snapshot["partial"]
        assert {"export_1_mp3", "export_1_ass", "export_1_mp4"} <= set(partial)
        assert {"export_2_mp3", "export_2_ass"} <= set(partial)
        assert "export_2_mp4" not in partial
        assert all(Path(path).is_file() for path in partial.values())
        assert not list(tmp_path.glob(".thebooth-export-*"))
        assert not list((tmp_path / "cache" / "exports").glob(".thebooth-export-*"))


def test_export_file_created_by_another_process_has_korean_error(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    original = export_files.available_paths
    collided: list[Path] = []

    def create_collision(
        folder: Path, title: str, variant: library.Variant, *, upright: bool
    ) -> dict[str, Path]:
        paths = original(folder, title, variant, upright=upright)
        paths["mp3"].write_bytes(b"existing")
        collided.append(paths["mp3"])
        return paths

    with song_client(
        tmp_path, separator_factory=FakeSeparator().factory, pitch_factory=FakePitch().factory
    ) as client:
        song_id = client.post(
            "/songs", headers=HEADERS, json={"source_path": str(_song(tmp_path))}
        ).json()["id"]
        job = client.post(f"/songs/{song_id}/make", headers=HEADERS).json()["job_id"]
        wait_for(client, job, "done")
        monkeypatch.setattr(export_files, "available_paths", create_collision)
        response = client.post(
            f"/songs/{song_id}/export",
            headers=HEADERS,
            json={"formats": ["mp3"], "variants": [{"key": 0}], "output_dir": str(tmp_path)},
        )
        snapshot = wait_for(client, response.json()["job_id"], "failed")
        assert "같은 이름의 파일이 생겼습니다" in snapshot["error"]
        assert collided[0].read_bytes() == b"existing"


def test_recheck_and_deleted_folder_symlink_are_safe(tmp_path: Path) -> None:
    lib = make_library(tmp_path)
    source = _song(tmp_path)
    song = lib.create(source)
    sep, pit = FakeSeparator(), FakePitch()
    prepared = lib.prepare_make(song.id, separator_factory=sep.factory, pitch_factory=pit.factory)
    assert song.source is not None
    copied = lib.folder(song.id) / song.source.filename
    with copied.open("ab") as fp:
        fp.write(b"x")
    with pytest.raises(ValueError, match="크기가 바뀌었습니다"):
        lib.make(song.id, prepared, separator_factory=sep.factory, pitch_factory=pit.factory)
    shutil.copyfile(source, copied)
    outside = tmp_path / "outside"
    outside.mkdir()
    try:
        (lib.root / ".deleted").symlink_to(outside, target_is_directory=True)
    except (OSError, NotImplementedError):
        pytest.skip("이 환경에서 심볼릭 링크를 만들 수 없습니다.")
    with pytest.raises(ValueError, match="경로"):
        lib.delete(song.id)
    assert lib.folder(song.id).is_dir() and not list(outside.iterdir())


def test_mp4_only_uses_internal_audio_and_ffmpeg_is_checked(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    lib.set_lyrics(song.id, lyric_file(tmp_path), None, "ja")
    make_song(lib, song.id, FakeSeparator(), FakePitch(), FakeAligner())
    settings = options(tmp_path, formats=["mp4"])

    def missing(_root: Path) -> Path:
        raise ValueError("ffmpeg 없음")

    monkeypatch.setattr(tools, "ffmpeg_path", missing)
    with pytest.raises(ValueError, match="ffmpeg"):
        lib.prepare_export(song.id, settings)
    prepared = lib.prepare_export(song.id, settings, video_renderer=renderer)
    result = lib.export(song.id, settings, prepared, Drawing(video_renderer=renderer))
    assert set(result.variants[0]["paths"]) == {"mp4", "ass"}
    assert not (tmp_path / "song - 원키.mp3").exists()


def test_id_retries_existing_symlink_and_deleted_id(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import secrets
    from datetime import UTC, datetime

    lib = make_library(tmp_path)
    lib.root.mkdir()
    day = datetime.now(UTC).strftime("%Y%m%d-")
    outside = tmp_path / "outside"
    outside.mkdir()
    try:
        (lib.root / (day + "ffffff")).symlink_to(outside, target_is_directory=True)
    except (OSError, NotImplementedError):
        pytest.skip("이 환경에서 심볼릭 링크를 만들 수 없습니다.")
    (lib.root / ".deleted" / (day + "fffffe")).mkdir(parents=True)
    values = iter(("ffffff", "fffffe", "fffffd"))
    monkeypatch.setattr(secrets, "token_hex", lambda _count: next(values))
    song = lib.create(_song(tmp_path))
    assert song.id == day + "fffffd"
    assert not list(outside.iterdir())


def test_interrupted_stems_write_cannot_reuse_old_record(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    sep, pit, ali = FakeSeparator(), FakePitch(), FakeAligner()
    make_song(lib, song.id, sep, pit, ali)
    lib.update(song.id, settings={"model_id": "melband-roformer-karaoke"})

    def interrupted(folder: Path, _stems: Any) -> None:
        (folder / "vocals.npy").write_bytes(b"incomplete")
        raise OSError("interrupted")

    monkeypatch.setattr(cache, "save_stems", interrupted)
    with pytest.raises(OSError, match="interrupted"):
        make_song(lib, song.id, sep, pit, ali)
    lib.update(song.id, settings={"model_id": "htdemucs"})
    assert lib.status(lib.read(song.id))["separation"] == "none"


@pytest.mark.parametrize("content", [b"", b"\x93NUMPY\x01\x00\xff\xff"])
def test_corrupt_stem_list_detail_and_make_recovery(tmp_path: Path, content: bytes) -> None:
    separator, extractor = FakeSeparator(), FakePitch()
    with song_client(
        tmp_path, separator_factory=separator.factory, pitch_factory=extractor.factory
    ) as client:
        song_id = client.post(
            "/songs", headers=HEADERS, json={"source_path": str(_song(tmp_path))}
        ).json()["id"]
        job = client.post(f"/songs/{song_id}/make", headers=HEADERS).json()["job_id"]
        wait_for(client, job, "done")
        (tmp_path / "songs" / song_id / "stems" / "vocals.npy").write_bytes(content)
        assert cache.load_stems(tmp_path / "songs" / song_id / "stems") is None
        listing = client.get("/songs", headers=HEADERS)
        assert listing.status_code == 200 and listing.json()[0]["status"]["separation"] == "stale"
        assert listing.json()[0]["unreadable"] is False
        assert (
            client.get(f"/songs/{song_id}", headers=HEADERS).json()["status"]["separation"]
            == "stale"
        )
        response = client.post(f"/songs/{song_id}/make", headers=HEADERS)
        assert response.status_code == 202
        wait_for(client, response.json()["job_id"], "done")
        assert separator.calls == 2


def test_stem_with_intact_header_but_truncated_data_is_stale(tmp_path: Path) -> None:
    # 목록은 헤더만 읽으므로(Windows 파일 잠금 회피) 데이터가 잘린 파일은 크기로 걸러야 한다
    separator, extractor = FakeSeparator(), FakePitch()
    with song_client(
        tmp_path, separator_factory=separator.factory, pitch_factory=extractor.factory
    ) as client:
        song_id = client.post(
            "/songs", headers=HEADERS, json={"source_path": str(_song(tmp_path))}
        ).json()["id"]
        wait_for(
            client, client.post(f"/songs/{song_id}/make", headers=HEADERS).json()["job_id"], "done"
        )
        stems = tmp_path / "songs" / song_id / "stems"
        assert cache.stem_headers(stems) is not None
        vocals = stems / "vocals.npy"
        vocals.write_bytes(vocals.read_bytes()[:-8])
        assert cache.stem_headers(stems) is None
        listing = client.get("/songs", headers=HEADERS).json()
        assert listing[0]["status"]["separation"] == "stale"


def test_invalid_export_defaults_preserve_song_and_os_error_message(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    with song_client(tmp_path) as client:
        song_id = client.post(
            "/songs", headers=HEADERS, json={"source_path": str(_song(tmp_path))}
        ).json()["id"]
        path = tmp_path / "songs" / song_id / "song.json"
        data = json.loads(path.read_text(encoding="utf-8"))
        data["export_defaults"] = {"variants": "bad"}
        path.write_text(json.dumps(data), encoding="utf-8")
        detail = client.get(f"/songs/{song_id}", headers=HEADERS)
        assert detail.status_code == 200 and detail.json()["export_defaults"] is None
        del data["export_defaults"]
        path.write_text(json.dumps(data), encoding="utf-8")
        assert client.get(f"/songs/{song_id}", headers=HEADERS).json()["export_defaults"] is None

        def inaccessible(*_args: object, **_kwargs: object) -> None:
            raise OSError(13, "접근 거부")

        monkeypatch.setattr(library.Library, "update", inaccessible)
        response = client.patch(f"/songs/{song_id}", headers=HEADERS, json={"title": "new"})
        assert response.status_code == 400 and "접근 거부" in response.json()["error"]


def test_listing_does_not_hash_audio_and_make_revalidates_mtime(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    sep, pit, ali = FakeSeparator(), FakePitch(), FakeAligner()
    make_song(lib, song.id, sep, pit, ali)
    original = cache.file_sha256
    assert song.source is not None
    source = lib.folder(song.id) / song.source.filename

    def no_audio_hash(path: Path) -> str:
        assert path != source
        return original(path)

    with monkeypatch.context() as patch:
        patch.setattr(cache, "file_sha256", no_audio_hash)
        assert lib.list()[0]["status"]["separation"] == "ready"
        lib.prepare_make(song.id, separator_factory=sep.factory, pitch_factory=pit.factory)
    info = source.stat()
    os.utime(source, ns=(info.st_atime_ns, info.st_mtime_ns + 1_000_000))
    assert lib.status(lib.read(song.id))["separation"] == "stale"
    make_song(lib, song.id, sep, pit, ali)
    assert lib.status(lib.read(song.id))["separation"] == "ready" and sep.calls == 1


def test_incoming_is_hidden_and_copy_does_not_hold_lock(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    lib = make_library(tmp_path)
    source = _song(tmp_path)
    entered, release = threading.Event(), threading.Event()
    original = shutil.copyfile
    result: list[library.Song] = []

    def slow_copy(src: Path, dst: Path) -> Path:
        entered.set()
        assert release.wait(5)
        return Path(original(src, dst))

    monkeypatch.setattr(shutil, "copyfile", slow_copy)
    worker = threading.Thread(target=lambda: result.append(lib.create(source)))
    worker.start()
    try:
        assert entered.wait(5)
        assert list(lib.root.glob(".incoming-*"))
        assert lib.list() == []
    finally:
        release.set()
        worker.join(5)
    assert len(result) == 1 and len(lib.list()) == 1
    assert not list(lib.root.glob(".incoming-*"))


def test_export_cleans_only_old_private_temps_and_normalizes_title(tmp_path: Path) -> None:
    import time
    import unicodedata

    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path), ".." + unicodedata.normalize("NFD", chr(0xAC00)))
    make_song(lib, song.id, FakeSeparator(), FakePitch(), FakeAligner())
    old, recent = tmp_path / ".thebooth-export-old", tmp_path / ".thebooth-export-new"
    old.mkdir()
    recent.mkdir()
    os.utime(old, (time.time() - 7200, time.time() - 7200))
    settings = options(tmp_path)
    result = lib.export(song.id, settings, lib.prepare_export(song.id, settings))
    assert not old.exists() and recent.exists()
    assert result.variants[0]["paths"]["mp3"].name.startswith(chr(0xAC00) + " - ")


def test_list_isolates_unexpected_and_disappearing_songs(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    lib = make_library(tmp_path)
    first = lib.create(_song(tmp_path))
    second = lib.create(tmp_path / "song.wav")
    original = lib.read

    def missing(song_id: str) -> library.Song:
        if song_id == first.id:
            raise library.SongNotFound("곡이 사라졌습니다.")
        return original(song_id)

    monkeypatch.setattr(lib, "read", missing)
    items = {item["id"]: item for item in lib.list()}
    assert items[first.id]["unreadable"] is True
    assert items[second.id]["unreadable"] is False


def test_slow_list_status_does_not_hold_global_lock(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    original = library.Library.status
    entered, release, updated = threading.Event(), threading.Event(), threading.Event()
    responses: list[Any] = []
    with song_client(tmp_path) as client:
        source = _song(tmp_path)
        first = client.post("/songs", headers=HEADERS, json={"source_path": str(source)}).json()
        second = client.post("/songs", headers=HEADERS, json={"source_path": str(source)}).json()

        def slow_status(self: library.Library, song: library.Song, **kwargs: Any) -> SongStatus:
            if song.id == first["id"]:
                entered.set()
                assert release.wait(5)
            return original(self, song, **kwargs)

        def list_songs() -> None:
            responses.append(client.get("/songs", headers=HEADERS))

        def update_other_song() -> None:
            responses.append(
                client.patch(f"/songs/{second['id']}", headers=HEADERS, json={"title": "새 제목"})
            )
            updated.set()

        monkeypatch.setattr(library.Library, "status", slow_status)
        listing = threading.Thread(target=list_songs)
        updating = threading.Thread(target=update_other_song)
        listing.start()
        try:
            assert entered.wait(5)
            updating.start()
            assert updated.wait(2), "목록 상태 계산이 다른 곡의 저장을 막았습니다."
        finally:
            release.set()
            listing.join(5)
            if updating.ident is not None:
                updating.join(5)
        assert not listing.is_alive() and not updating.is_alive()
        assert sorted(response.status_code for response in responses) == [200, 200]
        assert client.get(f"/songs/{second['id']}", headers=HEADERS).json()["title"] == "새 제목"


def test_song_and_stems_are_synced_before_replacement(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    lib = make_library(tmp_path)
    calls: list[str] = []
    original_replace = os.replace

    def sync(_fd: int) -> None:
        calls.append("fsync")

    def replace(source: object, target: object) -> None:
        calls.append("replace")
        original_replace(source, target)  # type: ignore[arg-type]

    monkeypatch.setattr(os, "fsync", sync)
    monkeypatch.setattr(os, "replace", replace)
    song = lib.create(_song(tmp_path))
    assert calls[:2] == ["fsync", "replace"]
    calls.clear()
    assert song.source is not None
    samples = audio.load_audio(lib.folder(song.id) / song.source.filename)
    cache.save_stems(lib.folder(song.id) / "stems", Stems(samples, samples))
    assert calls == ["fsync", "replace", "fsync", "replace"]


def test_failed_song_job_remains_available_in_detail(tmp_path: Path) -> None:
    def fail_factory() -> tuple[Separator, str]:
        def fail(_mix: audio.Audio) -> Stems:
            raise ValueError("처리 실패 안내")

        return fail, "fake"

    with song_client(
        tmp_path, separator_factory=fail_factory, pitch_factory=FakePitch().factory
    ) as client:
        response = client.post(
            "/songs", headers=HEADERS, json={"source_path": str(_song(tmp_path))}
        )
        song_id = response.json()["id"]
        job_id = client.post(f"/songs/{song_id}/make", headers=HEADERS).json()["job_id"]
        wait_for(client, job_id, "failed")
        detail = client.get(f"/songs/{song_id}", headers=HEADERS).json()
        assert detail["job"] is None
        assert detail["last_job"]["id"] == job_id
        assert "처리 실패 안내" in detail["last_job"]["error"]
        assert client.post("/jobs/make", headers=HEADERS, json={}).status_code in (404, 405)


def test_stem_archive_and_read_exception_are_stale(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    make_song(lib, song.id, FakeSeparator(), FakePitch(), FakeAligner())
    folder = lib.folder(song.id) / "stems"
    with (folder / "vocals.npy").open("wb") as fp:
        np.savez(fp, sample=np.zeros(2, dtype=np.float32))
    assert cache.load_stems(folder) is None
    assert lib.status(lib.read(song.id))["separation"] == "stale"

    def failed_load(*_args: object, **_kwargs: object) -> None:
        raise RuntimeError("read failure")

    monkeypatch.setattr(np, "load", failed_load)
    assert cache.load_stems(folder) is None
    assert lib.list()[0]["status"]["separation"] == "stale"


def test_older_song_without_mtime_is_revalidated_on_make(tmp_path: Path) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    sep, pit, ali = FakeSeparator(), FakePitch(), FakeAligner()
    make_song(lib, song.id, sep, pit, ali)
    path = lib.folder(song.id) / "song.json"
    data = json.loads(path.read_text(encoding="utf-8"))
    del data["source"]["mtime_ns"]
    path.write_text(json.dumps(data), encoding="utf-8")
    assert lib.list()[0]["status"]["separation"] == "stale"
    make_song(lib, song.id, sep, pit, ali)
    assert lib.status(lib.read(song.id))["separation"] == "ready"
    assert sep.calls == 1


def test_stopping_queue_rejects_song_job(tmp_path: Path) -> None:
    with song_client(
        tmp_path, separator_factory=FakeSeparator().factory, pitch_factory=FakePitch().factory
    ) as client:
        song_id = client.post(
            "/songs", headers=HEADERS, json={"source_path": str(_song(tmp_path))}
        ).json()["id"]
        client.app.state.jobs.request_shutdown()  # type: ignore[attr-defined]
        response = client.post(f"/songs/{song_id}/make", headers=HEADERS)
        assert response.status_code == 503
        assert set(response.json()) == {"error"}


def test_source_changing_during_make_is_rejected(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    sep, pit = FakeSeparator(), FakePitch()
    prepared = lib.prepare_make(song.id, separator_factory=sep.factory, pitch_factory=pit.factory)
    assert song.source is not None
    copied = lib.folder(song.id) / song.source.filename
    original = cache.file_sha256

    def changed_during_hash(path: Path) -> str:
        value = original(path)
        if path == copied:
            stat = path.stat()
            os.utime(path, ns=(stat.st_atime_ns, stat.st_mtime_ns + 1_000_000))
        return value

    monkeypatch.setattr(cache, "file_sha256", changed_during_hash)
    with pytest.raises(ValueError, match="원곡이 변경"):
        lib.make(song.id, prepared, separator_factory=sep.factory, pitch_factory=pit.factory)
    assert sep.calls == 0


def test_background_api_replacement_delete_compatibility_and_failure(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    source = _song(tmp_path)
    first, second, bad = (tmp_path / name for name in ("first.JPG", "second.PNG", "bad.gif"))
    first.write_bytes(b"\xff\xd8\xff" + b"first synthetic image")
    second.write_bytes(b"\x89PNG\r\n\x1a\n" + b"second synthetic image")
    bad.write_bytes(b"synthetic")
    with song_client(tmp_path) as client:
        song = client.post("/songs", headers=HEADERS, json={"source_path": str(source)}).json()
        song_id = song["id"]
        folder = tmp_path / "songs" / song_id
        metadata = folder / "song.json"
        old = json.loads(metadata.read_text(encoding="utf-8"))
        old.pop("background", None)
        metadata.write_text(json.dumps(old), encoding="utf-8")
        assert client.get(f"/songs/{song_id}", headers=HEADERS).json()["background"] is None
        response = client.put(
            f"/songs/{song_id}/background", headers=HEADERS, json={"image_path": str(first)}
        )
        assert response.status_code == 200
        assert response.json()["background"] == {
            "filename": "background.jpg",
            "original_name": "first.JPG",
        }
        assert (folder / "background.jpg").read_bytes() == first.read_bytes()
        response = client.put(
            f"/songs/{song_id}/background", headers=HEADERS, json={"image_path": str(second)}
        )
        assert response.status_code == 200 and not (folder / "background.jpg").exists()
        assert (folder / "background.png").read_bytes() == second.read_bytes()
        for invalid in (bad, tmp_path / "missing.png"):
            response = client.put(
                f"/songs/{song_id}/background", headers=HEADERS, json={"image_path": str(invalid)}
            )
            assert response.status_code == 400 and response.json()["error"]
        assert (
            client.put(
                f"/songs/{song_id}/background", headers=HEADERS, json={"image_path": "relative.png"}
            ).status_code
            == 400
        )
        lib = make_library(tmp_path)
        replacement = tmp_path / "replacement.png"
        replacement.write_bytes(b"\x89PNG\r\n\x1a\n" + b"different")
        original_save = lib.save
        monkeypatch.setattr(lib, "save", lambda _song: (_ for _ in ()).throw(OSError("synthetic")))
        with pytest.raises(OSError):
            lib.set_background(song_id, replacement)
        assert (folder / "background.png").read_bytes() == second.read_bytes()
        background = lib.read(song_id).background
        assert background is not None and background.original_name == second.name
        monkeypatch.setattr(lib, "save", original_save)
        response = client.delete(f"/songs/{song_id}/background", headers=HEADERS)
        assert response.status_code == 200 and response.json()["background"] is None
        assert not (folder / "background.png").exists()


def test_background_is_locked_while_song_job_is_running(tmp_path: Path) -> None:
    started, release = threading.Event(), threading.Event()
    source, image = _song(tmp_path), tmp_path / "test.webp"
    image.write_bytes(b"synthetic")
    separator = FakeSeparator()

    def slow() -> tuple[Separator, str]:
        inner, device = separator.factory()

        def run(mix: audio.Audio) -> Any:
            started.set()
            assert release.wait(5)
            return inner(mix)

        return run, device

    with song_client(tmp_path, separator_factory=slow, pitch_factory=FakePitch().factory) as client:
        song_id = client.post("/songs", headers=HEADERS, json={"source_path": str(source)}).json()[
            "id"
        ]
        job_id = client.post(f"/songs/{song_id}/make", headers=HEADERS).json()["job_id"]
        try:
            assert started.wait(5)
            assert (
                client.put(
                    f"/songs/{song_id}/background", headers=HEADERS, json={"image_path": str(image)}
                ).status_code
                == 409
            )
            assert client.delete(f"/songs/{song_id}/background", headers=HEADERS).status_code == 409
        finally:
            release.set()
        wait_for(client, job_id, "done")


def test_background_validation_does_not_hold_lock_and_rechecks_job(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    source, image = _song(tmp_path), tmp_path / "image.png"
    image.write_bytes(b"\x89PNG\r\n\x1a\nsynthetic")
    validating, finish_validation = threading.Event(), threading.Event()
    making, finish_make = threading.Event(), threading.Event()
    separator = FakeSeparator()

    def validate(staged: Path, _ffmpeg: Path | None) -> None:
        assert staged != image and staged.read_bytes() == image.read_bytes()
        validating.set()
        assert finish_validation.wait(10)

    def slow() -> tuple[Separator, str]:
        inner, device = separator.factory()

        def run(mix: audio.Audio) -> Any:
            making.set()
            assert finish_make.wait(10)
            return inner(mix)

        return run, device

    monkeypatch.setattr(song_background, "validate_image_content", validate)
    with song_client(tmp_path, separator_factory=slow, pitch_factory=FakePitch().factory) as client:
        song_id = client.post("/songs", headers=HEADERS, json={"source_path": str(source)}).json()[
            "id"
        ]
        with ThreadPoolExecutor(max_workers=2) as pool:
            pending = pool.submit(
                client.put,
                f"/songs/{song_id}/background",
                headers=HEADERS,
                json={"image_path": str(image)},
            )
            try:
                assert validating.wait(5)
                current = pool.submit(client.get, f"/songs/{song_id}", headers=HEADERS).result(2)
                assert current.status_code == 200 and current.json()["background"] is None
                request = pool.submit(
                    client.post, f"/songs/{song_id}/make", headers=HEADERS
                ).result(2)
                assert request.status_code == 202 and making.wait(5)
                finish_validation.set()
                assert pending.result(5).status_code == 409
                assert client.get(f"/songs/{song_id}", headers=HEADERS).json()["background"] is None
                assert not list((tmp_path / "songs").glob(".background-*"))
            finally:
                finish_validation.set()
                finish_make.set()
        wait_for(client, request.json()["job_id"], "done")


def test_export_saves_settings_and_automatically_uses_background(tmp_path: Path) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    lib.set_lyrics(song.id, lyric_file(tmp_path), None, "ja")
    make_song(lib, song.id, FakeSeparator(), FakePitch(), FakeAligner())
    image = tmp_path / "test.webp"
    image.write_bytes(b"RIFF\x04\x00\x00\x00WEBPsynthetic")
    lib.set_background(song.id, image)
    settings = options(tmp_path, formats=["mp4"], resolution="1920x1080", box_opacity=75)
    seen: list[str] = []

    def render(ass: Path | None, sound: Path, output: Path) -> None:
        assert ass is not None
        seen.append(ass.read_text(encoding="utf-8"))
        renderer(ass, sound, output)

    prepared = lib.prepare_export(song.id, settings, video_renderer=render)
    lib.export(song.id, settings, prepared, Drawing(video_renderer=render))
    assert "PlayResX: 1920\nPlayResY: 1080" in seen[0]
    assert "Style: BOX," in seen[0] and "&H40000000" in seen[0]
    defaults = lib.read(song.id).export_defaults
    assert defaults and defaults.resolution == "1920x1080" and defaults.box_opacity == 75
    assert defaults.box is None
    settings.box = False
    prepared = lib.prepare_export(song.id, settings, video_renderer=render)
    lib.export(song.id, settings, prepared, Drawing(video_renderer=render))
    assert "Style: BOX," not in seen[-1]
    assert lib.read(song.id).export_defaults == settings


def test_default_library_and_make_video_bytes_match_with_real_ffmpeg(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from tests.conftest import REAL_FFMPEG_OVERRIDE, REAL_MODELS_ROOT

    if REAL_FFMPEG_OVERRIDE is not None:
        monkeypatch.setenv("THEBOOTH_FFMPEG", REAL_FFMPEG_OVERRIDE)
    try:
        ffmpeg = tools.ffmpeg_path(REAL_MODELS_ROOT)
    except models.ModelNotInstalledError:
        pytest.skip("ffmpeg 미설치 — manifest 도구 또는 THEBOOTH_FFMPEG 필요")
    monkeypatch.setenv("THEBOOTH_FFMPEG", str(ffmpeg))
    source, lyric = _song(tmp_path), lyric_file(tmp_path)
    lib = make_library(tmp_path)
    song = lib.create(source)
    lib.set_lyrics(song.id, lyric, None, "ja")
    make_song(lib, song.id, FakeSeparator(), FakePitch(), FakeAligner())
    settings = options(tmp_path, formats=["mp4"])
    exported = lib.export(song.id, settings, lib.prepare_export(song.id, settings))
    result = pipeline.make(
        source,
        tmp_path / "cli.mp3",
        0,
        make_options(
            separator_factory=FakeSeparator().factory,
            lyrics=lyric,
            video_output=tmp_path / "cli.mp4",
            aligner_factory=FakeAligner().factory,
        ),
        models_root=lib.models_root,
        cache_root=lib.cache_root,
    )
    paths = exported.variants[0]["paths"]
    assert result.ass_output is not None and result.video_output is not None
    assert result.ass_output.read_bytes() == paths["ass"].read_bytes()
    assert result.video_output.read_bytes() == paths["mp4"].read_bytes()


def test_background_rejects_invalid_magic_and_preserves_existing(tmp_path: Path) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    valid = tmp_path / "valid.PNG"
    valid.write_bytes(b"\x89PNG\r\n\x1a\nsynthetic")
    lib.set_background(song.id, valid)  # ffmpeg가 없을 때 서명 검사
    for name, payload in (
        ("not-image.png", b"plain text"),
        ("mismatch.jpg", b"\x89PNG\r\n\x1a\nsynthetic"),
        ("broken.webp", b"RIFFbroken"),
    ):
        candidate = tmp_path / name
        candidate.write_bytes(payload)
        with pytest.raises(ValueError, match="이미지"):
            lib.set_background(song.id, candidate)
        assert (lib.folder(song.id) / "background.png").read_bytes() == valid.read_bytes()
    with song_client(tmp_path / "api") as client:
        path = tmp_path / "api-source.wav"
        path.write_bytes(b"synthetic")
        created = client.post("/songs", headers=HEADERS, json={"source_path": str(path)})
        song_id = created.json()["id"]
        response = client.put(
            f"/songs/{song_id}/background",
            headers=HEADERS,
            json={"image_path": str(tmp_path / "not-image.png")},
        )
        assert response.status_code == 400 and "이미지" in response.json()["error"]


def test_background_put_checks_signature_before_copy(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    source, invalid = _song(tmp_path), tmp_path / "bad.png"
    invalid.write_bytes(b"not a png")
    copies: list[bool] = []
    with song_client(tmp_path) as client:
        song_id = client.post("/songs", headers=HEADERS, json={"source_path": str(source)}).json()[
            "id"
        ]
        monkeypatch.setattr(shutil, "copyfileobj", lambda *_args: copies.append(True))
        response = client.put(
            f"/songs/{song_id}/background", headers=HEADERS, json={"image_path": str(invalid)}
        )
        assert response.status_code == 400 and "이미지" in response.json()["error"]
        assert not copies and not list((tmp_path / "songs").glob(".background-*"))


def test_background_ffmpeg_decodes_one_frame_before_replacement(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from tests.conftest import REAL_FFMPEG_OVERRIDE, REAL_MODELS_ROOT

    if REAL_FFMPEG_OVERRIDE is not None:
        monkeypatch.setenv("THEBOOTH_FFMPEG", REAL_FFMPEG_OVERRIDE)
    try:
        ffmpeg = tools.ffmpeg_path(REAL_MODELS_ROOT)
    except models.ModelNotInstalledError:
        pytest.skip("ffmpeg 미설치 — manifest 도구 또는 THEBOOTH_FFMPEG 필요")
    monkeypatch.setenv("THEBOOTH_FFMPEG", str(ffmpeg))
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    valid = tmp_path / "valid%03d.png"
    subprocess.run(
        [
            str(ffmpeg),
            "-loglevel",
            "error",
            "-f",
            "lavfi",
            "-i",
            "color=red:s=16x16",
            "-frames:v",
            "1",
            "-update",
            "1",
            str(valid),
        ],
        check=True,
        capture_output=True,
    )
    lib.set_background(song.id, valid)
    broken = tmp_path / "broken.png"
    broken.write_bytes(b"\x89PNG\r\n\x1a\ninvalid")
    with pytest.raises(ValueError, match="이미지"):
        lib.set_background(song.id, broken)
    assert (lib.folder(song.id) / "background.png").read_bytes() == valid.read_bytes()


@pytest.mark.parametrize(
    ("style", "font"), [("smooth", None), ("dots", "D2Coding"), ("rpg", "Booth Dot")]
)
def test_preview_and_exported_subtitles_follow_the_same_theme(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, style: VisualizerStyle, font: str
) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    lib.set_lyrics(song.id, lyric_file(tmp_path), None, "ja")
    make_song(lib, song.id, FakeSeparator(), FakePitch(), FakeAligner())
    settings = options(tmp_path, formats=["mp4"], box=True, box_opacity=60)
    prepared = lib.prepare_export(song.id, settings, video_renderer=renderer)
    result = lib.export(
        song.id, settings, prepared, Drawing(video_renderer=renderer, visualizer_style=style)
    )
    screen = PreviewScreen("1280x720", True, 60, visualizer_style=style)
    preview, *_ = lib.preview_subtitles(song.id, screen, [])
    exported = result.variants[0]["paths"]["ass"].read_text(encoding="utf-8")
    assert exported == preview
    assert (rf"\fn{font}" in exported) if font else (r"\fn" not in exported)


def test_list_and_detail_carry_the_whole_song_record(tmp_path: Path) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    song.export_defaults = options(tmp_path, square_view="graph")
    lib.save(song)
    record = song.model_dump(mode="json")
    for shown in (lib.list()[0], lib.detail(song)):
        assert {name: value for name, value in shown.items() if name in record} == record
