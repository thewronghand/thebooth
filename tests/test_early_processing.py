"""가사를 넣는 동안 먼저 도는 분리·음표 작업(prepare)과 이어 붙는 만들기."""

from __future__ import annotations

import threading
import time
from collections.abc import Callable, Iterator
from pathlib import Path
from typing import Any

import numpy as np
import pytest
from fastapi.testclient import TestClient

from tests.test_guide_pipeline import FakePitch
from tests.test_jobs import wait_for as wait_in_queue
from tests.test_pipeline import FakeSeparator
from tests.test_server import HEADERS, wait_for
from tests.test_song_library import lyric_file, make_library, song_client
from tests.test_timing_editor import _long_song
from thebooth import align, audio, cache, song_status
from thebooth.jobs import JobQueue
from thebooth.make_options import Factories, Separator
from thebooth.progress import NullProgress, Progress
from thebooth.project.file import build_payload
from thebooth.song import ProjectLink
from thebooth.stems import Stems

OTHER_MODEL = "melband-roformer-karaoke"


class HeldSeparator:
    """풀어 줄 때까지 멈추는 가짜 분리기. 몇 번째 호출의 결과인지 보컬 크기로 구분한다."""

    def __init__(self, error: Exception | None = None) -> None:
        self.calls = 0
        self.error = error
        self.started = threading.Semaphore(0)
        self.release = threading.Semaphore(0)

    def factory(self) -> tuple[Separator, str]:
        def run(mix: audio.Audio) -> Stems:
            self.calls += 1
            vocals = np.full_like(mix, 0.1 * self.calls)
            self.started.release()
            assert self.release.acquire(timeout=5)
            if self.error is not None:
                raise self.error
            return Stems(vocals=vocals, accompaniment=vocals)

        return run, "fake"

    def wait(self) -> None:
        assert self.started.acquire(timeout=5)


class LineAligner:
    """정렬한 가사를 기억하는 가짜 정렬기."""

    def __init__(self) -> None:
        self.seen: list[list[str]] = []

    def factory(self) -> tuple[align.Aligner, str]:
        def run(_vocals: audio.Audio, lines: list[str], _language: str) -> align.Alignment:
            self.seen.append(lines)
            # 분리 모델이 바뀌면 정렬 시각도 조금 달라진다.
            at = 0.7 + 0.3 * len(self.seen)
            return [
                [align.Word(text, at + 3 * i, at + 0.8 + 3 * i, 0.9)]
                for i, text in enumerate(lines)
            ]

        return run, "fake"


class Early:
    def __init__(self, tmp_path: Path, client: TestClient, separator: HeldSeparator) -> None:
        self.client = client
        self.separator = separator
        self.lib = make_library(tmp_path)
        self.song_id = self.request("POST", "/songs", 201, source_path=str(_long_song(tmp_path)))[
            "id"
        ]
        self.base = f"/songs/{self.song_id}"

    def request(self, method: str, path: str, status: int, /, **body: object) -> Any:
        response = self.client.request(method, path, headers=HEADERS, json=body or None)
        assert response.status_code == status, response.text
        return response.json()

    def start(self, kind: str) -> str:
        return str(self.request("POST", f"{self.base}/{kind}", 202)["job_id"])

    def settings(self, **values: str) -> None:
        self.request("PATCH", self.base, 200, make_settings=values)

    def lyrics(self, text: str, status: int = 200) -> None:
        self.request(
            "PUT",
            f"{self.base}/lyrics/editor",
            status,
            text=text,
            language="ko",
            ruby=False,
            format="lines",
            blocks=[{"ruby": []}] * len(text.split("\n")),
        )

    def job(self, job_id: str) -> Any:
        return self.request("GET", f"/jobs/{job_id}", 200)

    def finish(self, job_id: str, status: str = "done") -> Any:
        return wait_for(self.client, job_id, status)

    def cancel(self, job_id: str) -> None:
        self.request("POST", f"/jobs/{job_id}/cancel", 202)

    @property
    def status(self) -> Any:
        return self.request("GET", self.base, 200)["status"]


@pytest.fixture
def separator() -> HeldSeparator:
    return HeldSeparator()


@pytest.fixture
def pitch() -> FakePitch:
    return FakePitch()


@pytest.fixture
def aligner() -> LineAligner:
    return LineAligner()


@pytest.fixture
def early(
    tmp_path: Path, separator: HeldSeparator, pitch: FakePitch, aligner: LineAligner
) -> Iterator[Early]:
    factories = {
        "separator_factory": separator.factory,
        "pitch_factory": pitch.factory,
        "aligner_factory": aligner.factory,
    }
    with song_client(tmp_path, **factories) as client:
        yield Early(tmp_path, client, separator)
        separator.release.release(10)


def test_lyrics_saved_while_preparing_are_kept_and_aligned(
    early: Early, separator: HeldSeparator, pitch: FakePitch, aligner: LineAligner
) -> None:
    early.lyrics("처음 가사")
    job = early.start("prepare")
    separator.wait()
    early.lyrics("저장한 가사")
    separator.release.release()
    assert early.finish(job)["kind"] == "prepare"
    assert early.status == {"separation": "ready", "notes": "ready", "alignment": "none"}
    assert early.lib.editor(early.song_id)["text"] == "저장한 가사"
    assert aligner.seen == []

    made = early.start("make")
    assert made != job
    early.finish(made)
    assert early.status["alignment"] == "ready"
    assert aligner.seen == [["저장한 가사"]]
    assert (separator.calls, pitch.calls) == (1, 1)


def test_make_joins_the_running_prepare(
    early: Early, separator: HeldSeparator, pitch: FakePitch, aligner: LineAligner
) -> None:
    job = early.start("prepare")
    separator.wait()
    early.lyrics("가사")
    before = early.job(job)
    assert early.start("make") == job
    snapshot = early.job(job)
    assert (before["kind"], snapshot["kind"]) == ("prepare", "make")
    assert snapshot["created_at"] > before["created_at"]
    assert early.request("GET", early.base, 200)["job"]["kind"] == "make"

    early.lyrics("다른 가사", 409)
    early.request("PATCH", early.base, 409, make_settings={"model_id": OTHER_MODEL})
    early.request("POST", f"{early.base}/make", 409)
    early.request("POST", f"{early.base}/prepare", 409)

    separator.release.release()
    assert early.finish(job)["result"]["status"]["alignment"] == "ready"
    assert aligner.seen == [["가사"]]
    assert (separator.calls, pitch.calls) == (1, 1)


def test_make_joins_a_waiting_prepare(
    early: Early, separator: HeldSeparator, aligner: LineAligner
) -> None:
    queue: JobQueue = early.client.app.state.jobs  # type: ignore[attr-defined]
    gate = threading.Event()
    queue.submit("make", lambda _progress: gate.wait(5))
    job = early.start("prepare")
    early.lyrics("가사")
    assert early.start("make") == job
    assert early.job(job)["status"] == "queued"
    gate.set()
    separator.release.release()
    early.finish(job)
    assert aligner.seen == [["가사"]]


def test_cancelling_a_joined_make_stops_before_alignment(
    early: Early, separator: HeldSeparator, pitch: FakePitch, aligner: LineAligner
) -> None:
    early.lyrics("가사")
    job = early.start("prepare")
    separator.wait()
    early.start("make")
    early.cancel(job)
    # 취소한 작업에는 이어 붙지 않는다.
    early.request("POST", f"{early.base}/make", 409)
    separator.release.release()
    assert early.finish(job, "cancelled")["kind"] == "make"
    assert early.status == dict.fromkeys(("separation", "notes", "alignment"), "none")
    assert (pitch.calls, aligner.seen) == (0, [])


def test_failed_prepare_fails_the_joined_make(
    early: Early, separator: HeldSeparator, aligner: LineAligner
) -> None:
    separator.error = ValueError("분리 실패")
    early.lyrics("가사")
    job = early.start("prepare")
    separator.wait()
    early.start("make")
    separator.release.release()
    failed = early.finish(job, "failed")
    assert (failed["kind"], failed["error"]) == ("make", "실패: 분리 실패")
    assert aligner.seen == []


def test_make_after_cancelling_prepare_is_a_new_job(
    early: Early, separator: HeldSeparator, aligner: LineAligner
) -> None:
    early.lyrics("가사")
    job = early.start("prepare")
    separator.wait()
    early.cancel(job)
    made = early.start("make")
    assert made != job
    separator.release.release(2)
    early.finish(job, "cancelled")
    early.finish(made)
    assert early.job(job)["kind"] == "prepare"
    assert (separator.calls, aligner.seen) == (2, [["가사"]])


def _vocal_level(early: Early) -> float:
    stems = cache.load_stems(early.lib.folder(early.song_id) / "stems")
    assert stems is not None
    return float(stems.vocals[0, 0])


@pytest.mark.parametrize("kind", ["prepare", "make"])
def test_changed_settings_replace_the_running_prepare(
    early: Early, separator: HeldSeparator, kind: str
) -> None:
    old = early.start("prepare")
    separator.wait()
    assert early.start("prepare") == old
    early.settings(model_id=OTHER_MODEL)
    new = early.start(kind)
    assert new != old
    separator.release.release()
    early.finish(old, "cancelled")
    separator.wait()
    assert early.lib.read(early.song_id).results.separation is None
    assert early.status["separation"] == "none"
    separator.release.release()
    early.finish(new)
    assert early.status["separation"] == early.status["notes"] == "ready"
    assert separator.calls == 2 and _vocal_level(early) == pytest.approx(0.2)


def test_a_song_remembers_that_only_the_sound_is_made(
    early: Early, separator: HeldSeparator
) -> None:
    separator.release.release(10)
    record = early.lib.folder(early.song_id) / "song.json"
    early.finish(early.start("prepare"))
    assert early.lib.read(early.song_id).sound_only
    assert early.request("GET", early.base, 200)["sound_only"] is True
    early.finish(early.start("make"))
    assert early.request("GET", early.base, 200)["sound_only"] is False
    assert "sound_only" not in record.read_text(encoding="utf-8")
    early.settings(model_id=OTHER_MODEL)
    early.finish(early.start("prepare"))
    assert not early.lib.read(early.song_id).sound_only


def test_a_prepare_without_results_leaves_no_mark(early: Early, separator: HeldSeparator) -> None:
    job = early.start("prepare")
    separator.wait()
    early.cancel(job)
    separator.release.release()
    early.finish(job, "cancelled")
    assert not early.lib.read(early.song_id).sound_only


def test_a_failed_save_leaves_no_mark(
    early: Early, separator: HeldSeparator, monkeypatch: pytest.MonkeyPatch
) -> None:
    def full(*_args: object) -> None:
        raise OSError(28, "No space left")

    monkeypatch.setattr(cache, "save_stems", full)
    separator.release.release()
    early.finish(early.start("prepare"), "failed")
    assert not early.lib.read(early.song_id).sound_only


def test_a_project_file_does_not_carry_the_mark(early: Early, separator: HeldSeparator) -> None:
    separator.release.release(10)
    early.finish(early.start("prepare"))
    lib = early.lib
    song = lib.read(early.song_id)
    assert song.sound_only
    song.project = ProjectLink(id="a" * 32)
    assert "sound_only" not in str(build_payload(lib, song)["song"])


def test_a_new_source_clears_the_mark(
    early: Early, separator: HeldSeparator, tmp_path: Path
) -> None:
    separator.release.release(10)
    early.finish(early.start("prepare"))
    early.lib.set_source(early.song_id, _long_song(tmp_path))
    assert not early.lib.read(early.song_id).sound_only


def test_settings_changed_without_a_new_request_leave_a_stale_result(
    early: Early, separator: HeldSeparator
) -> None:
    job = early.start("prepare")
    separator.wait()
    early.settings(model_id=OTHER_MODEL)
    separator.release.release()
    early.finish(job)
    assert early.status["separation"] == early.status["notes"] == "stale"
    early.settings(model_id="htdemucs")
    assert early.status["separation"] == early.status["notes"] == "ready"


def test_settings_changed_while_loading_do_not_mix_into_the_result(tmp_path: Path) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_long_song(tmp_path))
    factories = Factories(FakeSeparator().factory, FakePitch().factory)
    prepared = lib.prepare_sound(song.id, factories)
    wanted = song_status.result_keys(lib, song)[0]
    lib.update(song.id, settings={"model_id": OTHER_MODEL})
    lib.make_sound(song.id, prepared, factories, NullProgress())
    made = lib.read(song.id)
    assert made.results.separation == wanted
    assert made.make_settings.model_id == OTHER_MODEL
    assert lib.status(made)["separation"] == "stale"


def test_waiting_prepare_with_old_settings_does_nothing(
    early: Early, separator: HeldSeparator
) -> None:
    queue: JobQueue = early.client.app.state.jobs  # type: ignore[attr-defined]
    gate = threading.Event()
    queue.submit("make", lambda _progress: gate.wait(5))
    job = early.start("prepare")
    early.settings(pitch_extractor="rmvpe")
    gate.set()
    early.finish(job, "cancelled")
    assert separator.calls == 0 and early.status["separation"] == "none"


def test_what_a_running_prepare_allows(
    early: Early, separator: HeldSeparator, tmp_path: Path
) -> None:
    job = early.start("prepare")
    separator.wait()
    base = early.base
    source = str(lyric_file(tmp_path))
    early.lyrics("가사")
    early.request("PUT", f"{base}/lyrics", 200, lyrics_path=source, lyrics_lang="ko")
    early.request("DELETE", f"{base}/lyrics", 200)
    early.settings(model_id=OTHER_MODEL)
    early.settings(model_id="htdemucs")
    assert early.start("prepare") == job

    export = {"formats": ["mp3"], "variants": [{"key": 0}], "output_dir": str(tmp_path)}
    early.request("POST", f"{base}/export", 409, **export)
    early.request("PUT", f"{base}/timing", 409, blocks=[{"index": 0, "span": [1, 2]}])
    early.request("PUT", f"{base}/notes", 409, notes=[[0, 1, 60]])
    early.request("POST", f"{base}/taste", 409, model_id="htdemucs", start=0)
    early.request("PATCH", base, 409, export_defaults={"box_opacity": 50})
    early.request("PUT", f"{base}/background", 409, image_path=source)
    early.request("DELETE", f"{base}/background", 409)
    early.request("PUT", f"{base}/source", 409, path=str(tmp_path / "long.wav"))
    early.request("DELETE", base, 409)
    separator.release.release()
    early.finish(job)


def test_prepare_cancels_waiting_tastes(early: Early) -> None:
    queue: JobQueue = early.client.app.state.jobs  # type: ignore[attr-defined]
    gate = threading.Event()
    queue.submit("make", lambda _progress: gate.wait(5))
    taste = early.request("POST", f"{early.base}/taste", 202, model_id="htdemucs", start=0)
    job = early.start("prepare")
    assert early.job(taste["job_id"])["status"] == "cancelled"
    early.cancel(job)
    gate.set()


def _joined(queue: JobQueue, first: Callable[[Progress], object]) -> tuple[str, threading.Event]:
    started, release = threading.Event(), threading.Event()

    def run(progress: Progress) -> object:
        started.set()
        assert release.wait(5)
        return first(progress)

    job = queue.submit("prepare", run)
    assert started.wait(5)
    return job, release


def test_extending_a_job_reports_its_new_kind() -> None:
    queue = JobQueue()
    try:
        job, release = _joined(queue, lambda _progress: "앞")
        seen = queue.events_after(job, 0)[-1].id
        assert queue.extend(job, "make", lambda _progress: "뒤")
        event = queue.events_after(job, seen)[0]
        assert (event.event, event.data["kind"], event.data["status"]) == (
            "status",
            "make",
            "running",
        )
        assert not queue.extend(job, "make", lambda _progress: "또")
        release.set()
        assert wait_in_queue(queue, job, "done")["result"] == "뒤"
        assert not queue.extend(job, "make", lambda _progress: "늦음")
        assert [item.event for item in queue.events_after(job, seen)] == ["status", "done"]
    finally:
        queue.shutdown()


def test_cancelling_as_the_first_part_returns_skips_the_second() -> None:
    queue = JobQueue()
    ran: list[bool] = []
    try:
        job, release = _joined(queue, lambda _progress: "앞")
        assert queue.extend(job, "make", lambda _progress: ran.append(True))
        assert queue.cancel(job)
        release.set()
        wait_in_queue(queue, job, "cancelled")
        assert ran == []
    finally:
        queue.shutdown()


def test_extending_as_the_job_finishes_never_loses_the_second_part() -> None:
    queue = JobQueue()
    joined = 0
    try:
        for turn in range(300):
            done: list[bool] = []
            job = queue.submit("prepare", lambda _progress: None)
            time.sleep((turn % 10) * 0.00002)
            extended = queue.extend(job, "make", lambda _progress, done=done: done.append(True))  # type: ignore[misc]
            wait_in_queue(queue, job, "done")
            assert done == ([True] if extended else [])
            joined += extended
    finally:
        queue.shutdown()
    assert joined


def test_hand_edits_survive_making_again_with_another_model(tmp_path: Path) -> None:
    sep, pit, ali = FakeSeparator(), FakePitch(), LineAligner()
    factories = {
        "separator_factory": sep.factory,
        "pitch_factory": pit.factory,
        "aligner_factory": ali.factory,
    }
    with song_client(tmp_path, **factories) as client:
        early = Early(tmp_path, client, HeldSeparator())
        early.lyrics("가\n나\n다")
        early.finish(early.start("make"))
        span, chars = [4.2, 5.0], [[4.3, 4.9]]
        edit = {"index": 1, "span": span, "chars": chars}
        early.request("PUT", f"{early.base}/timing", 200, blocks=[edit])
        notes = [[1.0, 1.5, 60], [4.2, 5.0, 62]]
        early.request("PUT", f"{early.base}/notes", 200, notes=notes)
        folder = early.lib.folder(early.song_id)
        saved = [folder / "char_timing.json", folder / "note_edits.json"]
        before = [path.read_bytes() for path in saved]

        early.settings(model_id=OTHER_MODEL)
        early.start("prepare")
        early.finish(early.start("make"))

        assert sep.calls == 2 and len(ali.seen) == 2
        assert [path.read_bytes() for path in saved] == before
        row = early.request("GET", f"{early.base}/timing", 200)["blocks"][1]
        assert row["modified"] and row["span"] == span
        assert [[char["start"], char["end"]] for char in row["chars"]] == chars
        sent = early.request("GET", f"{early.base}/notes", 200)
        assert sent["edited"] is True and [row[:3] for row in sent["notes"]] == notes
