"""프록시 취소 순서와 자막 글꼴 캐시의 회귀 검사."""

from __future__ import annotations

import logging
import os
import shutil
import threading
import time
from pathlib import Path
from typing import Any

import pytest
from fontTools.ttLib import TTCollection, TTFont  # type: ignore[import-untyped]

from tests.test_editor_monitor import make_face, ready_song
from tests.test_server import HEADERS, wait_for
from tests.test_song_library import make_library
from thebooth import cache, fonts, preview_video, song_status, song_timing
from thebooth.jobs import JobQueue
from thebooth.progress import NullProgress, Progress


def video_song(tmp_path: Path, song_id: str) -> None:
    lib = make_library(tmp_path)
    song = lib.read(song_id)
    _, alignment = song_timing.timing_alignment(lib, song)
    folder = lib.folder(song_id)
    sound = folder / "source-audio.wav"
    assert song.source is not None
    shutil.copyfile(folder / song.source.filename, sound)
    stat = sound.stat()
    song.source.video = True
    song.source.audio_size = stat.st_size
    song.source.audio_mtime_ns = stat.st_mtime_ns
    song.source.audio_sha256 = cache.file_sha256(sound)
    separation, notes, alignment_key = song_status.result_keys(lib, song)
    assert alignment_key is not None
    song.results.separation, song.results.notes, song.results.alignment = (
        separation,
        notes,
        alignment_key,
    )
    cache.save_alignment_file(
        folder / "alignment.json",
        {
            k: v
            for k, v in alignment_key.items()
            if k not in ("lyrics_file_sha", "lyrics_extra_sha")
        },
        alignment,
    )
    lib.save(song)


@pytest.mark.parametrize("kind", ["prepare", "make", "export"])
def test_queued_proxy_is_cancelled_before_song_jobs(tmp_path: Path, kind: str) -> None:
    song_id, context, client = ready_song(tmp_path)
    video_song(tmp_path, song_id)
    started, release = threading.Event(), threading.Event()

    def blocker(progress: Progress) -> None:
        started.set()
        assert release.wait(5)

    queue = client.app.state.jobs
    queue.submit("blocker", blocker)
    try:
        assert started.wait(5)
        if kind == "export":
            started.clear()
            queue.submit("export", blocker)
            assert started.wait(5)
        base = f"/songs/{song_id}"
        proxy = client.post(f"{base}/preview/video", headers=HEADERS).json()["job_id"]
        assert client.get(f"/jobs/{proxy}", headers=HEADERS).json()["status"] == "queued"
        body = {"formats": ["mp3"], "variants": [{"key": 0}], "output_dir": str(tmp_path)}
        request = client.post(
            f"{base}/{kind}", headers=HEADERS, json=body if kind == "export" else None
        )
        assert request.status_code == 202
        assert client.get(f"/jobs/{proxy}", headers=HEADERS).json()["status"] == "cancelled"
        assert (
            client.get(f"/jobs/{request.json()['job_id']}", headers=HEADERS).json()["status"]
            == "queued"
        )
    finally:
        release.set()
        context.__exit__(None, None, None)


def test_running_proxy_cleans_up_before_new_make(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    song_id, context, client = ready_song(tmp_path)
    video_song(tmp_path, song_id)
    started, cleaning, release = threading.Event(), threading.Event(), threading.Event()
    calls = 0

    def create(_lib: Any, _song: Any, progress: Progress) -> None:
        nonlocal calls
        calls += 1
        if calls != 1:
            return
        started.set()
        try:
            while True:
                if release.wait(0.01):
                    break
                progress.check_cancelled()
        finally:
            cleaning.set()
            assert release.wait(5)

    monkeypatch.setattr(preview_video, "create", create)
    try:
        base = f"/songs/{song_id}"
        proxy = client.post(f"{base}/preview/video", headers=HEADERS).json()["job_id"]
        assert started.wait(5)
        deletion = client.delete(base, headers=HEADERS)
        assert deletion.status_code == 409 and "미리보기 영상" in deletion.json()["error"]
        request = client.post(f"{base}/make", headers=HEADERS)
        assert request.status_code == 202
        assert cleaning.wait(5)
        new_job = request.json()["job_id"]
        assert client.get(f"/jobs/{new_job}", headers=HEADERS).json()["status"] == "queued"
        release.set()
        wait_for(client, proxy, "cancelled")
        wait_for(client, new_job, "done")
    finally:
        release.set()
        context.__exit__(None, None, None)


def test_proxy_does_not_replace_last_export_result(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    song_id, context, client = ready_song(tmp_path)
    try:
        base = f"/songs/{song_id}"
        body = {"formats": ["mp3"], "variants": [{"key": 0}], "output_dir": str(tmp_path)}
        exported = client.post(f"{base}/export", headers=HEADERS, json=body).json()["job_id"]
        wait_for(client, exported, "done")
        video_song(tmp_path, song_id)
        monkeypatch.setattr(preview_video, "create", lambda *_args: None)
        proxy = client.post(f"{base}/preview/video", headers=HEADERS).json()["job_id"]
        wait_for(client, proxy, "done")
        detail = client.get(base, headers=HEADERS).json()
        assert detail["last_job"]["id"] == exported
        assert detail["last_job"]["result"]["variants"][0]["paths"]["mp3"]
        assert detail["last_proxy_job"]["id"] == proxy
    finally:
        context.__exit__(None, None, None)


def test_cancel_make_during_proxy_returns_done_with_warning(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    song_id, context, client = ready_song(tmp_path)
    video_song(tmp_path, song_id)
    started = threading.Event()

    def create(_lib: Any, _song: Any, progress: Progress) -> None:
        started.set()
        assert started.wait(1)
        while True:
            progress.check_cancelled()
            threading.Event().wait(0.01)

    monkeypatch.setattr(preview_video, "create", create)
    try:
        job = client.post(f"/songs/{song_id}/make", headers=HEADERS).json()["job_id"]
        assert started.wait(5)
        assert client.post(f"/jobs/{job}/cancel", headers=HEADERS).status_code == 202
        result = wait_for(client, job, "done")
        assert "편집기" in result["result"]["warning"]
        assert result["result"]["status"]["separation"] == "ready"
    finally:
        context.__exit__(None, None, None)


def test_make_proxy_failure_is_warning_and_logs_only_exception_type(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capfd: pytest.CaptureFixture[str]
) -> None:
    # 실제 ffmpeg 없이 도는 판: 사본 실패는 만들기를 실패시키지 않고, 로그에는 예외 종류만 남긴다.
    song_id, context, client = ready_song(tmp_path)
    video_song(tmp_path, song_id)

    def fail(*_args: object, **_kwargs: object) -> None:
        raise ValueError("synthetic proxy failure")

    monkeypatch.setattr(preview_video, "create", fail)
    try:
        job = client.post(f"/songs/{song_id}/make", headers=HEADERS).json()["job_id"]
        result = wait_for(client, job, "done")
        assert "다시 만들 수 있습니다" in result["result"]["warning"]
        assert result["result"]["status"]["separation"] == "ready"
    finally:
        context.__exit__(None, None, None)
    err = capfd.readouterr().err
    assert "ValueError" in err and "synthetic proxy failure" not in err


def test_cancel_make_before_proxy_still_cancels() -> None:
    queue = JobQueue()
    started = threading.Event()

    def run(progress: Progress) -> dict[str, object]:
        progress.stage("align")
        started.set()
        while True:
            progress.check_cancelled()
            threading.Event().wait(0.01)

    try:
        job = queue.submit("make", run)
        assert started.wait(5)
        assert queue.cancel(job)
        _, finished = queue.wait_events(job, 1000, 5)
        assert finished
        snapshot = queue.get(job)
        assert snapshot is not None and snapshot["status"] == "cancelled"
    finally:
        queue.shutdown()


def test_font_cache_removes_old_faces_and_filters_only_bold_warning(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    source = tmp_path / "faces.ttc"
    collection = TTCollection()
    collection.fonts = [make_face("Synthetic", 400)]
    collection.save(str(source))
    collection.close()
    monkeypatch.setattr(
        fonts, "candidates", lambda: [fonts.FontFace("kr", "Synthetic", 400, (source,))]
    )
    cache_dir = tmp_path / "font-cache"
    first = fonts.face_file("kr", cache_dir)
    assert first is not None and first[0].exists()
    stat = source.stat()
    os.utime(source, ns=(stat.st_atime_ns, stat.st_mtime_ns + 1_000_000))
    old_level = fonts._FONT_LOG.level
    original_save = TTFont.save

    def save(self: Any, *args: Any, **kwargs: Any) -> Any:
        fonts._FONT_LOG.warning(
            "fsSelection bit 5 (bold) and head table macStyle bit 0 (bold) should match"
        )
        fonts._FONT_LOG.warning("another font warning")
        return original_save(self, *args, **kwargs)

    monkeypatch.setattr(TTFont, "save", save)
    with caplog.at_level(logging.WARNING):
        second = fonts.face_file("kr", cache_dir)
    assert second is not None and second[0] != first[0]
    assert not first[0].exists() and second[0].exists()
    assert "another font warning" in caplog.text and "fsSelection bit 5" not in caplog.text
    assert fonts._FONT_LOG.level == old_level


def test_proxy_replace_retries_then_reports_permission_error(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    source = tmp_path / "new.mp4"
    target = tmp_path / "video.mp4"
    source.write_bytes(b"new")
    real_replace = os.replace
    calls = 0

    def transient(src: Path, dst: Path) -> None:
        nonlocal calls
        calls += 1
        if calls < 3:
            raise PermissionError("busy")
        real_replace(src, dst)

    monkeypatch.setattr(os, "replace", transient)
    monkeypatch.setattr(time, "sleep", lambda _seconds: None)
    preview_video._replace(source, target, NullProgress())
    assert calls == 3 and target.read_bytes() == b"new"
    source.write_bytes(b"newer")

    def locked(_src: Path, _dst: Path) -> None:
        raise PermissionError("busy")

    monkeypatch.setattr(os, "replace", locked)
    with pytest.raises(ValueError, match="교체하지 못했습니다"):
        preview_video._replace(source, target, NullProgress())
    assert source.read_bytes() == b"newer" and target.read_bytes() == b"new"


def test_proxy_replace_exhaustion_fails_job(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    song_id, context, client = ready_song(tmp_path)
    video_song(tmp_path, song_id)
    source = tmp_path / "new.mp4"
    source.write_bytes(b"new")
    target = tmp_path / "locked.mp4"
    target.write_bytes(b"old")

    def locked(_src: Path, _dst: Path) -> None:
        raise PermissionError("busy")

    def create(_lib: Any, _song: Any, progress: Progress) -> None:
        preview_video._replace(source, target, progress)

    monkeypatch.setattr(os, "replace", locked)
    monkeypatch.setattr(time, "sleep", lambda _seconds: None)
    monkeypatch.setattr(preview_video, "create", create)
    try:
        response = client.post(f"/songs/{song_id}/preview/video", headers=HEADERS)
        assert response.status_code == 202
        result = wait_for(client, response.json()["job_id"], "failed")
        assert "교체하지 못했습니다" in result["error"]
        assert target.read_bytes() == b"old"
    finally:
        context.__exit__(None, None, None)
