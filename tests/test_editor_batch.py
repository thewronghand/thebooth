"""새 편집기의 일괄 저장과 구간 파형은 임시 데이터만 사용한다."""

import json
import threading
from concurrent.futures import ThreadPoolExecutor
from itertools import pairwise
from pathlib import Path
from typing import Any

import numpy as np
import pytest
from fastapi.testclient import TestClient

from tests.test_guide_pipeline import FakePitch
from tests.test_pipeline import FakeSeparator, _song
from tests.test_server import HEADERS, wait_for
from tests.test_song_library import make_library, song_client
from tests.test_timing_editor import _long_song
from thebooth import align, audio, lyrics, song_timing, subtitles, timing, timing_batch, waveform
from thebooth.subtitles.blocks import place_blocks
from thebooth.timing_batch import TimingProblem, TimingUpdate


@pytest.fixture(autouse=True)
def _successful_batch_results_generate_ass(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    original = timing_batch.prepare_batch
    serial = 0

    def checked(
        path: Path,
        units: list[lyrics.LyricUnit],
        alignment: align.Alignment,
        updates: list[TimingUpdate],
    ) -> tuple[timing.Edits, list[timing.TimingRow], list[TimingProblem]]:
        nonlocal serial
        data, rows, problems = original(path, units, alignment, updates)
        if not any(problem["level"] == "error" for problem in problems):
            folder = tmp_path / "batch-export-check"
            folder.mkdir(exist_ok=True)
            serial += 1
            result_path = folder / f"{serial}.json"
            timing._write(result_path, data, timing.count_texts([unit.text for unit in units]))
            exported = timing.blocks(units, alignment, result_path)
            assert subtitles.generate(units, alignment, overrides=timing.overrides(exported))
        return data, rows, problems

    monkeypatch.setattr(timing_batch, "prepare_batch", checked)


def _aligner_factory() -> tuple[align.Aligner, str]:
    def run(_vocals: audio.Audio, lines: list[str], _language: str) -> align.Alignment:
        times = [(10.0, 11.0), (12.0, 13.0), (14.0, 15.0), (16.0, 17.0)]
        return [
            [align.Word(text, start, end, 0.9)]
            for text, (start, end) in zip(lines, times, strict=True)
        ]

    return run, "fake"


def test_batch_end_to_end_and_atomic_validation(tmp_path: Path) -> None:
    with song_client(
        tmp_path,
        separator_factory=FakeSeparator().factory,
        pitch_factory=FakePitch().factory,
        aligner_factory=_aligner_factory,
    ) as client:
        song_id = client.post(
            "/songs", headers=HEADERS, json={"source_path": str(_long_song(tmp_path))}
        ).json()["id"]
        base = f"/songs/{song_id}"
        body = {
            "text": "가\n나\n다\n라",
            "language": "ko",
            "ruby": False,
            "format": "lines",
            "blocks": [{"ruby": []}] * 4,
        }
        assert client.put(f"{base}/lyrics/editor", headers=HEADERS, json=body).status_code == 200
        wait_for(client, client.post(f"{base}/make", headers=HEADERS).json()["job_id"], "done")
        lib = make_library(tmp_path)
        units, aligned = song_timing.timing_alignment(lib, lib.read(song_id))
        path = lib.folder(song_id) / "char_timing.json"
        original = subtitles.generate(units, aligned)
        initial_blocks = client.get(f"{base}/timing", headers=HEADERS).json()["blocks"]
        assert [
            initial_blocks[0][key]
            for key in ("auto_start", "auto_end", "output_start", "output_end")
        ] == [10, 11, 10, 11]
        assert original == subtitles.generate(
            units, aligned, overrides=timing.overrides(lib.timing_blocks(song_id))
        )
        update: list[TimingUpdate] = [{"index": 2, "chars": [[12.5, 13.5]]}]
        _, preview, issues = timing_batch.prepare_batch(path, units, aligned, update)
        assert not issues and not path.exists()
        assert preview[2]["chars"][0]["start"] == 12.5
        saved = client.put(f"{base}/timing", headers=HEADERS, json={"blocks": update})
        assert saved.status_code == 200
        assert saved.json()["blocks"][2]["chars"][0]["start"] == 12.5
        saved_block = saved.json()["blocks"][2]
        assert [
            saved_block[key] for key in ("auto_start", "auto_end", "output_start", "output_end")
        ] == [14, 15, 12.5, 13.5]
        reread = client.get(f"{base}/timing", headers=HEADERS).json()["blocks"][2]
        assert [
            reread[key] for key in ("auto_start", "auto_end", "output_start", "output_end")
        ] == [14, 15, 12.5, 13.5]
        v2 = timing._load(path)
        assert json.loads(path.read_text(encoding="utf-8"))["version"] == 2 and v2.counts
        entry = v2.blocks[timing.text_key("다")][0]
        assert entry == {"occurrence": 0, "span": [12.5, 13.5], "chars": [[12.5, 13.5]]}
        exported = subtitles.generate(
            units, aligned, overrides=timing.overrides(lib.timing_blocks(song_id))
        )
        assert exported != original and "Dialogue: 0,0:00:11.60," in exported
        assert lib.timing_blocks(song_id)[2]["modified"]  # 기존 v2 로더를 그대로 사용한다

        before = path.read_bytes()
        bad = client.put(
            f"{base}/timing",
            headers=HEADERS,
            json={"blocks": [{"index": 1, "span": [9, 9.5]}, {"index": 2, "span": [10.2, 10.8]}]},
        )
        assert bad.status_code == 400
        assert bad.json()["problems"][0]["index"] == 2
        assert bad.json()["problems"][0]["code"] == "unplaceable"
        assert path.read_bytes() == before
        duplicate = client.put(
            f"{base}/timing", headers=HEADERS, json={"blocks": [{"index": 0}, {"index": 0}]}
        )
        assert (
            duplicate.status_code == 400
            and duplicate.json()["problems"][0]["code"] == "duplicate_index"
        )
        assert path.read_bytes() == before
        invalid = client.put(
            f"{base}/timing",
            headers=HEADERS,
            json={"blocks": [{"index": 2, "span": [12, 13], "chars": [[11.9, 12.2]]}]},
        )
        assert invalid.status_code == 400 and invalid.json()["problems"][0]["index"] == 2
        assert path.read_bytes() == before

        for chars in ([], [[12, 12.01]], [[12, 12.2], [12.2, 12.4]]):
            invalid_chars = client.put(
                f"{base}/timing", headers=HEADERS, json={"blocks": [{"index": 2, "chars": chars}]}
            )
            assert invalid_chars.status_code == 400
            assert invalid_chars.json()["problems"][0]["code"] == "invalid_timing"
            assert path.read_bytes() == before

        reset = client.put(f"{base}/timing", headers=HEADERS, json={"blocks": [{"index": 2}]})
        assert reset.status_code == 200 and not reset.json()["blocks"][2]["modified"]
        assert (
            subtitles.generate(
                units, aligned, overrides=timing.overrides(lib.timing_blocks(song_id))
            )
            == original
        )
        inverted = client.put(
            f"{base}/timing", headers=HEADERS, json={"blocks": [{"index": 1, "span": [9, 9.5]}]}
        )
        assert inverted.status_code == 200
        assert any(
            p["code"] == "out_of_order" and p["index"] == 1 for p in inverted.json()["problems"]
        )
        shortened = client.put(
            f"{base}/timing",
            headers=HEADERS,
            json={"blocks": [{"index": 1}, {"index": 2, "span": [11.4, 12.0]}]},
        )
        assert shortened.status_code == 200
        warning = next(p for p in shortened.json()["problems"] if p["code"] == "hide_shortened")
        assert warning["index"] == 0 and warning["seconds"] == pytest.approx(0.4)


def test_range_waveform_uses_whole_song_peak_without_writing_cache(tmp_path: Path) -> None:
    path = tmp_path / "vocals.npy"
    cache = tmp_path / "waveform.json"
    values = np.linspace(-0.2, 0.2, 4000, dtype=np.float32)
    values[-1] = 0.8
    np.save(path, np.stack([values, -values]))
    full = waveform.waveform(path, cache, "key", 40)
    before = cache.read_bytes()
    result = waveform.waveform_range(path, "key", 0, 1000 / audio.SAMPLE_RATE, 10)
    assert np.asarray(result["values"]) == pytest.approx(np.asarray(full["values"][:10]))
    assert max(abs(value) for pair in result["values"] for value in pair) < 0.3
    assert cache.read_bytes() == before
    assert waveform.waveform_range(path, "key", 0, 999, 10)["end"] == full["duration"]
    for start, end in [(-1.0, 1.0), (0.0, 0.0), (1.0, 2.0)]:
        with pytest.raises(ValueError):
            waveform.waveform_range(path, "key", start, end, 10)
    with pytest.raises(ValueError):
        waveform.waveform_range(path, "key", 0, 1, 10001)


def test_error_uses_exact_block_number_for_double_digit_lyric_lines(tmp_path: Path) -> None:
    source = tmp_path / "lyrics.txt"
    texts = list("가나다라마바사아자차카타파")
    source.write_text("\n".join(texts), encoding="utf-8")
    _, units = lyrics.load(source)
    aligned = [
        [align.Word(text, index * 2 + 1.0, index * 2 + 2.0, 0.9)]
        for index, text in enumerate(texts)
    ]
    path = tmp_path / "char_timing.json"
    _, _, problems = timing_batch.prepare_batch(
        path, units, aligned, [{"index": 12, "span": [21.2, 21.4]}]
    )
    assert problems[0]["code"] == "unplaceable"
    assert problems[0]["index"] == 12
    assert not path.exists()


def test_batch_rejects_character_order_in_dry_run(tmp_path: Path) -> None:
    source = tmp_path / "lyrics.txt"
    source.write_text("가나", encoding="utf-8")
    _, units = lyrics.load(source)
    aligned = [[align.Word("가나", 1, 2, 0.9)]]
    path = tmp_path / "char_timing.json"
    _, _, problems = timing_batch.prepare_batch(
        path, units, aligned, [{"index": 0, "chars": [[1.0, 1.5], [1.4, 1.8]]}]
    )
    assert problems[0]["code"] == "invalid_timing"
    assert not path.exists()


def test_batch_returns_conflict_while_song_is_busy(tmp_path: Path) -> None:
    started, release = threading.Event(), threading.Event()
    separator = FakeSeparator()

    def factory() -> tuple[Any, str]:
        run, device = separator.factory()

        def slow(mix: audio.Audio) -> Any:
            started.set()
            assert release.wait(5)
            return run(mix)

        return slow, device

    with song_client(
        tmp_path, separator_factory=factory, pitch_factory=FakePitch().factory
    ) as client:
        song_id = client.post(
            "/songs", headers=HEADERS, json={"source_path": str(_long_song(tmp_path))}
        ).json()["id"]
        job = client.post(f"/songs/{song_id}/make", headers=HEADERS).json()["job_id"]
        try:
            assert started.wait(5)
            response = client.put(
                f"/songs/{song_id}/timing", headers=HEADERS, json={"blocks": [{"index": 0}]}
            )
            assert response.status_code == 409
        finally:
            release.set()
        wait_for(client, job, "done")


def test_range_waveform_http_and_cache_preservation(tmp_path: Path) -> None:
    with song_client(
        tmp_path, separator_factory=FakeSeparator().factory, pitch_factory=FakePitch().factory
    ) as client:
        song_id = client.post(
            "/songs", headers=HEADERS, json={"source_path": str(_long_song(tmp_path))}
        ).json()["id"]
        wait_for(
            client, client.post(f"/songs/{song_id}/make", headers=HEADERS).json()["job_id"], "done"
        )
        base = f"/songs/{song_id}/waveform"
        full = client.get(f"{base}?points=40", headers=HEADERS).json()
        path = tmp_path / "songs" / song_id / "waveform.json"
        before = path.read_bytes()
        result = client.get(f"{base}?start=0&end=5&points=10", headers=HEADERS)
        assert result.status_code == 200
        assert result.json()["values"] == full["values"][:10]
        assert (result.json()["start"], result.json()["end"]) == (0, 5)
        assert path.read_bytes() == before
        for query in ("start=-1&end=2", "start=3&end=2", "start=0", "start=0&end=1&points=0"):
            assert client.get(f"{base}?{query}", headers=HEADERS).status_code == 400


def _made_song(client: TestClient, tmp_path: Path) -> str:
    song_id = client.post(
        "/songs", headers=HEADERS, json={"source_path": str(_song(tmp_path))}
    ).json()["id"]
    job = client.post(f"/songs/{song_id}/make", headers=HEADERS).json()["job_id"]
    wait_for(client, job, "done")
    return str(song_id)


def _shape(samples: audio.Audio, points: int) -> list[list[float]]:
    edges = [i * samples.shape[1] // points for i in range(points + 1)]
    chunks = [samples[:, left:right] for left, right in pairwise(edges)]
    peak = float(np.abs(samples).max())
    return [[float(c.min()) / peak, float(c.max()) / peak] for c in chunks]


def test_waveform_kind_draws_mr_and_original_with_their_own_cache(tmp_path: Path) -> None:
    with song_client(
        tmp_path, separator_factory=FakeSeparator().factory, pitch_factory=FakePitch().factory
    ) as client:
        song_id = _made_song(client, tmp_path)
        folder = tmp_path / "songs" / song_id
        lib = make_library(tmp_path)
        mix = audio.load_audio(lib.source_audio_path(lib.read(song_id)))
        # 종류를 잘못 고르면 드러나도록 세 소리의 모양을 서로 다르게 만든다.
        ramp = np.linspace(0, 1, mix.shape[1], dtype=np.float32)
        np.save(folder / "stems" / "vocals.npy", mix * ramp)
        np.save(folder / "stems" / "accompaniment.npy", mix * ramp[::-1])
        base = f"/songs/{song_id}/waveform?points=40"
        got = {
            kind: client.get(f"{base}&kind={kind}", headers=HEADERS).json()
            for kind in ("vocals", "mr", "original")
        }
        assert client.get(base, headers=HEADERS).json() == got["vocals"]
        np.testing.assert_allclose(got["vocals"]["values"], _shape(mix * ramp, 40), atol=1e-6)
        np.testing.assert_allclose(got["mr"]["values"], _shape(mix * ramp[::-1], 40), atol=1e-6)
        np.testing.assert_allclose(got["original"]["values"], _shape(mix, 40), atol=1e-6)
        assert {wave["duration"] for wave in got.values()} == {mix.shape[1] / audio.SAMPLE_RATE}
        files = {path: path.read_bytes() for path in folder.glob("waveform*.json")}
        assert {path.name for path in files} == {
            "waveform.json",
            "waveform-mr.json",
            "waveform-original.json",
        }
        np.save(folder / "stems" / "accompaniment.npy", mix * ramp)
        again = client.get(f"{base}&kind=mr", headers=HEADERS).json()
        np.testing.assert_allclose(again["values"], _shape(mix * ramp, 40), atol=1e-6)
        assert (folder / "waveform.json").read_bytes() == files[folder / "waveform.json"]
        for query in ("kind=mr&start=0&end=1", "kind=original&start=0&end=1"):
            assert client.get(f"{base}&{query}", headers=HEADERS).status_code == 400
        assert client.get(f"{base}&kind=original&points=0", headers=HEADERS).status_code == 400


def test_original_waveform_decodes_once_without_blocking_the_library(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    entered, release = threading.Event(), threading.Event()
    with song_client(
        tmp_path, separator_factory=FakeSeparator().factory, pitch_factory=FakePitch().factory
    ) as client:
        song_id = _made_song(client, tmp_path)
        real_load = audio.load_audio
        loads = 0

        def slow(path: Path) -> audio.Audio:
            nonlocal loads
            loads += 1
            entered.set()
            assert release.wait(5)
            return real_load(path)

        monkeypatch.setattr(audio, "load_audio", slow)
        url = f"/songs/{song_id}/waveform?points=40&kind=original"
        with ThreadPoolExecutor(max_workers=1) as pool:
            pending = pool.submit(client.get, url, headers=HEADERS)
            try:
                assert entered.wait(5)
                notes = client.get(f"/songs/{song_id}/waveform?points=40", headers=HEADERS)
                assert notes.status_code == 200 and not pending.done()
            finally:
                release.set()
            first = pending.result(timeout=5)
        assert first.status_code == 200
        assert client.get(url, headers=HEADERS).json() == first.json()
        assert loads == 1


def test_unrequested_legacy_override_drop_is_rejected_atomically(tmp_path: Path) -> None:
    def aligner_factory() -> tuple[align.Aligner, str]:
        def run(_vocals: audio.Audio, lines: list[str], _language: str) -> align.Alignment:
            times = [(10.0, 11.0), (12.0, 13.0), (14.0, 17.0)]
            return [
                [align.Word(text, start, end, 0.9)]
                for text, (start, end) in zip(lines, times, strict=True)
            ]

        return run, "fake"

    with song_client(
        tmp_path,
        separator_factory=FakeSeparator().factory,
        pitch_factory=FakePitch().factory,
        aligner_factory=aligner_factory,
    ) as client:
        song_id = client.post(
            "/songs", headers=HEADERS, json={"source_path": str(_long_song(tmp_path))}
        ).json()["id"]
        base = f"/songs/{song_id}"
        assert (
            client.put(
                f"{base}/lyrics/editor",
                headers=HEADERS,
                json={
                    "text": "가\n나\n다",
                    "language": "ko",
                    "ruby": False,
                    "format": "lines",
                    "blocks": [{"ruby": []}] * 3,
                },
            ).status_code
            == 200
        )
        wait_for(client, client.post(f"{base}/make", headers=HEADERS).json()["job_id"], "done")
        path = tmp_path / "songs" / song_id / "char_timing.json"
        timing._write(
            path,
            {timing.text_key("다"): [{"occurrence": 0, "chars": [[13.5, 14.0]]}]},
            timing.count_texts(["가", "나", "다"]),
        )
        before = path.read_bytes()
        old = client.get(f"{base}/timing", headers=HEADERS).json()["blocks"][2]
        assert old["modified"] and old["span"] is None
        result = client.put(
            f"{base}/timing", headers=HEADERS, json={"blocks": [{"index": 0, "span": [15.0, 15.5]}]}
        )
        assert result.status_code == 400
        assert any(
            p["index"] == 2 and p["code"] == "override_dropped" for p in result.json()["problems"]
        )
        assert "옮기거나 되돌린 뒤 저장" in next(
            p["message"] for p in result.json()["problems"] if p["code"] == "override_dropped"
        )
        assert path.read_bytes() == before
        restored = client.get(f"{base}/timing", headers=HEADERS).json()["blocks"][2]
        assert restored["modified"] and restored["chars"] == old["chars"]
        valid = client.put(
            f"{base}/timing", headers=HEADERS, json={"blocks": [{"index": 1, "span": [12.1, 13.1]}]}
        )
        assert valid.status_code == 200
        kept = valid.json()["blocks"][2]
        assert kept["modified"] and kept["chars"] == old["chars"]


def test_shared_same_slot_cases_match_output_rules(tmp_path: Path) -> None:
    import json

    cases_path = Path(__file__).parent.parent / "app/tests/fixtures/sameSlotCases.json"
    cases = json.loads(cases_path.read_text(encoding="utf-8"))
    source = tmp_path / "lyrics.txt"
    for case in cases:
        normalized = case.get("kind") == "normalized"
        source.write_text("가나다\n나\n다" if normalized else "가\n나\n다", encoding="utf-8")
        _, units = lyrics.load(source)
        aligned = [
            [align.Word(text, start, end, 0.9)]
            for text, start, end in [
                ("가나다" if normalized else "가", 10.0, 10.03 if normalized else 11.0),
                ("나", 12.0, 13.0),
                ("다", 14.0, 15.0 if case.get("kind") == "reset" else 17.0),
            ]
        ]
        path = tmp_path / "timing.json"
        path.unlink(missing_ok=True)
        updates: list[TimingUpdate]
        if case.get("kind") == "reset":
            original, _, initial_problems = timing_batch.prepare_batch(
                path,
                units,
                aligned,
                [
                    {"index": 0, "span": [14.2, 15.6], "chars": [[14.2, 15.6]]},
                    {"index": 2, "span": [15.5, 16.5], "chars": [[15.5, 16.5]]},
                ],
            )
            assert not any(p["level"] == "error" for p in initial_problems)
            timing._write(path, original, timing.count_texts([unit.text for unit in units]))
            rows = timing.blocks(units, aligned, path)
            assert rows[2]["output_end"] == 16.5 and rows[2]["auto_end"] == 15.0
            updates = [{"index": 2}]
        elif normalized:
            rows = timing.blocks(units, aligned, path)
            assert rows[0]["chars"][-1]["end"] == pytest.approx(10.06)
            assert rows[0]["output_end"] == rows[0]["auto_end"] == pytest.approx(10.03)
            updates = [{"index": 2, "span": [case["start"], case["end"]]}]
        else:
            updates = [
                {"index": 0, "span": [case.get("prevStart", 10.0), case.get("prevEnd", 11.0)]},
                {"index": 2, "span": [case["start"], case["end"]]},
            ]
        data, preview, problems = timing_batch.prepare_batch(
            path,
            units,
            aligned,
            updates,
        )
        same_slot = [
            p for p in problems if p["code"] in ("unplaceable", "hide_shortened", "late_show")
        ]
        levels = {str(p["index"]): p["level"] for p in same_slot}
        assert levels == case["levels"], case["name"]
        if all(p["level"] != "error" for p in problems):
            timing._write(path, data, timing.count_texts([unit.text for unit in units]))
            export_rows = timing.blocks(units, aligned, path)
            rendered = place_blocks(units, aligned, timing.overrides(export_rows))
            assert subtitles.generate(units, aligned, overrides=timing.overrides(export_rows))
            assert [(r["output_start"], r["output_end"]) for r in preview] == [
                (b.chars[0][1], b.chars[-1][2]) for b in rendered
            ]
        if case["name"] == "늦게 표시됨":
            late = next(p for p in same_slot if p["code"] == "late_show")
            assert late["seconds"] == pytest.approx(0.2)
        if case["name"] == "같은 자리 역전":
            cause = next(p for p in same_slot if p["index"] == 0)
            assert "1번째 블록 때문에 3번째 블록" in cause["message"]


def test_adjacent_overlap_does_not_cause_batch_warning(tmp_path: Path) -> None:
    source = tmp_path / "lyrics.txt"
    source.write_text("가\n나\n다", encoding="utf-8")
    _, units = lyrics.load(source)
    aligned = [
        [align.Word(text, start, end, 0.9)]
        for text, start, end in [("가", 10.0, 11.0), ("나", 12.0, 13.0), ("다", 14.0, 17.0)]
    ]
    _, rows, problems = timing_batch.prepare_batch(
        tmp_path / "timing.json", units, aligned, [{"index": 2, "span": [12.5, 13.5]}]
    )
    assert rows[1]["chars"][0]["start"] < rows[2]["chars"][0]["start"] < rows[1]["chars"][-1]["end"]
    assert problems == []


def test_late_show_warning_reports_actual_delay(tmp_path: Path) -> None:
    source = tmp_path / "lyrics.txt"
    source.write_text("가\n나\n다", encoding="utf-8")
    _, units = lyrics.load(source)
    aligned = [
        [align.Word(text, start, end, 0.9)]
        for text, start, end in [
            ("가", 30.8, 31.77),
            ("나", 31.0, 31.3),
            ("다", 31.64, 32.5),
        ]
    ]
    _, _, problems = timing_batch.prepare_batch(
        tmp_path / "timing.json", units, aligned, [{"index": 0, "span": [30.8, 31.77]}]
    )
    late = next(problem for problem in problems if problem["code"] == "late_show")
    assert late["index"] == 2 and late["seconds"] == pytest.approx(0.13)
    assert "3번째 블록" in late["message"]


def test_warnings_exclude_distant_untouched_pairs(tmp_path: Path) -> None:
    source = tmp_path / "lyrics.txt"
    texts = list("가나다라마바사")
    source.write_text("\n".join(texts), encoding="utf-8")
    _, units = lyrics.load(source)
    times = [
        (1.0, 2.0),
        (3.0, 4.0),
        (5.0, 6.0),
        (7.0, 8.0),
        (9.0, 10.0),
        (11.0, 12.0),
        (10.6, 11.6),
    ]
    aligned = [
        [align.Word(text, start, end, 0.9)] for text, (start, end) in zip(texts, times, strict=True)
    ]
    path = tmp_path / "timing.json"
    _, _, unrelated = timing_batch.prepare_batch(
        path, units, aligned, [{"index": 0, "span": [1.1, 2.1]}]
    )
    assert unrelated == []
    _, _, related = timing_batch.prepare_batch(
        path, units, aligned, [{"index": 4, "span": [9.0, 10.0]}]
    )
    assert any(p["index"] == 4 and p["code"] == "hide_shortened" for p in related)


def test_order_warning_for_moved_previous_block_stays_on_requested_index(tmp_path: Path) -> None:
    source = tmp_path / "lyrics.txt"
    source.write_text("가\n나\n다", encoding="utf-8")
    _, units = lyrics.load(source)
    aligned = [
        [align.Word(text, start, end, 0.9)]
        for text, start, end in [("가", 1.0, 2.0), ("나", 3.0, 4.0), ("다", 8.0, 9.0)]
    ]
    _, _, problems = timing_batch.prepare_batch(
        tmp_path / "timing.json", units, aligned, [{"index": 0, "span": [4.5, 5.5]}]
    )
    order = [problem for problem in problems if problem["code"] == "out_of_order"]
    assert len(order) == 1
    assert order[0]["index"] == 0
    assert "1번째 블록" in order[0]["message"]


def test_unplaceable_automatic_alignment_can_be_inspected_and_fixed(tmp_path: Path) -> None:
    source = tmp_path / "lyrics.txt"
    source.write_text("가\n나\n다", encoding="utf-8")
    _, units = lyrics.load(source)
    aligned = [
        [align.Word(text, start, end, 0.9)]
        for text, start, end in [("가", 10.0, 11.0), ("나", 12.0, 13.0), ("다", 10.2, 10.8)]
    ]
    path = tmp_path / "timing.json"
    with pytest.raises(ValueError, match="표시 시간을 배치"):
        place_blocks(units, aligned)
    with pytest.raises(ValueError, match="표시 시간을 배치"):
        timing.blocks(units, aligned, path)
    rows = timing.blocks(units, aligned, path, allow_unplaceable=True)
    assert (rows[0]["output_end"], rows[2]["output_end"]) == (11.0, 10.8)
    _, _, errors = timing_batch.prepare_batch(
        path, units, aligned, [{"index": 1, "span": [12, 13]}]
    )
    assert {p["index"] for p in errors if p["code"] == "unplaceable"} == {0, 2}
    _, _, fixed = timing_batch.prepare_batch(
        path, units, aligned, [{"index": 2, "span": [10.5, 11.5]}]
    )
    assert all(problem["level"] != "error" for problem in fixed)


def test_get_timing_exposes_unplaceable_alignment_and_batch_can_fix_it(tmp_path: Path) -> None:
    def aligner_factory() -> tuple[align.Aligner, str]:
        def run(_vocals: audio.Audio, lines: list[str], _language: str) -> align.Alignment:
            times = [(10.0, 11.0), (12.0, 13.0), (10.2, 10.8)]
            return [
                [align.Word(text, start, end, 0.9)]
                for text, (start, end) in zip(lines, times, strict=True)
            ]

        return run, "fake"

    with song_client(
        tmp_path,
        separator_factory=FakeSeparator().factory,
        pitch_factory=FakePitch().factory,
        aligner_factory=aligner_factory,
    ) as client:
        song_id = client.post(
            "/songs", headers=HEADERS, json={"source_path": str(_long_song(tmp_path))}
        ).json()["id"]
        base = f"/songs/{song_id}"
        response = client.put(
            f"{base}/lyrics/editor",
            headers=HEADERS,
            json={
                "text": "가\n나\n다",
                "language": "ko",
                "ruby": False,
                "format": "lines",
                "blocks": [{"ruby": []}] * 3,
            },
        )
        assert response.status_code == 200
        wait_for(client, client.post(f"{base}/make", headers=HEADERS).json()["job_id"], "done")
        response = client.get(f"{base}/timing", headers=HEADERS)
        assert response.status_code == 200
        rows = response.json()["blocks"]
        assert [rows[0]["output_end"], rows[2]["output_end"]] == [11.0, 10.8]
        rejected = client.put(
            f"{base}/timing", headers=HEADERS, json={"blocks": [{"index": 1, "span": [12, 13]}]}
        )
        assert rejected.status_code == 400
        assert {p["index"] for p in rejected.json()["problems"] if p["code"] == "unplaceable"} == {
            0,
            2,
        }
        fixed = client.put(
            f"{base}/timing", headers=HEADERS, json={"blocks": [{"index": 2, "span": [10.5, 11.5]}]}
        )
        assert fixed.status_code == 200


def test_automatic_open_fixture_counts_match_output_late_show(tmp_path: Path) -> None:
    import json

    cases_path = Path(__file__).parent.parent / "app/tests/fixtures/autoOpenCases.json"
    cases = json.loads(cases_path.read_text(encoding="utf-8"))
    source = tmp_path / "lyrics.txt"
    for case in cases:
        texts = list("가나다라마")[: len(case["times"])]
        source.write_text("\n".join(texts), encoding="utf-8")
        _, units = lyrics.load(source)
        aligned = [
            [align.Word(text, start, end, 0.9)]
            for text, (start, end) in zip(texts, case["times"], strict=True)
        ]
        rows = timing.blocks(units, aligned, tmp_path / "missing.json")
        rendered = place_blocks(units, aligned, timing.overrides(rows))
        assert all(not row["modified"] for row in rows)
        assert [[row["output_start"], row["output_end"]] for row in rows] == [
            [block.chars[0][1], block.chars[-1][2]] for block in rendered
        ]
        late_count = sum(block.show - block.chars[0][1] > 1e-9 for block in rendered)
        assert late_count == case["yellow"], case["name"]


def test_legacy_chars_batch_uses_strict_export_path_atomically(tmp_path: Path) -> None:
    source = tmp_path / "lyrics.txt"
    source.write_text("가\n나\n다", encoding="utf-8")
    _, units = lyrics.load(source)
    aligned = [
        [align.Word(text, start, end, 0.9)]
        for text, start, end in [("가", 10.0, 11.0), ("나", 12.0, 13.0), ("다", 14.0, 15.0)]
    ]
    path = tmp_path / "char_timing.json"
    counts = timing.count_texts([unit.text for unit in units])
    timing._write(
        path, {timing.text_key("다"): [{"occurrence": 0, "chars": [[15.8, 16.6]]}]}, counts
    )
    before = path.read_bytes()
    assert timing.blocks(units, aligned, path)[2]["modified"]
    _, _, problems = timing_batch.prepare_batch(
        path, units, aligned, [{"index": 0, "span": [15.5, 16.5], "chars": [[15.5, 16.5]]}]
    )
    assert {p["index"] for p in problems if p["code"] == "unplaceable"} == {0, 2}
    assert path.read_bytes() == before
    data, rows, problems = timing_batch.prepare_batch(
        path, units, aligned, [{"index": 0, "span": [10.5, 11.5], "chars": [[10.5, 11.5]]}]
    )
    assert all(p["level"] != "error" for p in problems)
    timing._write(path, data, counts)
    export_rows = timing.blocks(units, aligned, path)
    assert export_rows[2]["span"] is None and export_rows[2]["modified"]
    assert subtitles.generate(units, aligned, overrides=timing.overrides(export_rows))
    assert [(r["output_start"], r["output_end"]) for r in rows] == [
        (b.chars[0][1], b.chars[-1][2])
        for b in place_blocks(units, aligned, timing.overrides(export_rows))
    ]


def test_legacy_chars_http_rejection_preserves_file_and_valid_save_exports(tmp_path: Path) -> None:
    with song_client(
        tmp_path,
        separator_factory=FakeSeparator().factory,
        pitch_factory=FakePitch().factory,
        aligner_factory=_aligner_factory,
    ) as client:
        song_id = client.post(
            "/songs", headers=HEADERS, json={"source_path": str(_long_song(tmp_path))}
        ).json()["id"]
        base = f"/songs/{song_id}"
        response = client.put(
            f"{base}/lyrics/editor",
            headers=HEADERS,
            json={
                "text": "가\n나\n다\n라",
                "language": "ko",
                "ruby": False,
                "format": "lines",
                "blocks": [{"ruby": []}] * 4,
            },
        )
        assert response.status_code == 200
        wait_for(client, client.post(f"{base}/make", headers=HEADERS).json()["job_id"], "done")
        lib = make_library(tmp_path)
        units, aligned = song_timing.timing_alignment(lib, lib.read(song_id))
        path = lib.folder(song_id) / "char_timing.json"
        timing._write(
            path,
            {timing.text_key("다"): [{"occurrence": 0, "chars": [[15.8, 16.6]]}]},
            timing.count_texts([unit.text for unit in units]),
        )
        before = path.read_bytes()
        rejected = client.put(
            f"{base}/timing",
            headers=HEADERS,
            json={"blocks": [{"index": 0, "span": [15.5, 16.5], "chars": [[15.5, 16.5]]}]},
        )
        assert rejected.status_code == 400
        assert {p["index"] for p in rejected.json()["problems"] if p["code"] == "unplaceable"} == {
            0,
            2,
        }
        assert path.read_bytes() == before
        saved = client.put(
            f"{base}/timing",
            headers=HEADERS,
            json={"blocks": [{"index": 0, "span": [10.5, 11.5], "chars": [[10.5, 11.5]]}]},
        )
        assert saved.status_code == 200
        exported = timing.blocks(units, aligned, path)
        assert exported[2]["modified"] and exported[2]["span"] is None
        assert subtitles.generate(units, aligned, overrides=timing.overrides(exported))


def test_batch_rejects_unrequested_legacy_override_reviving(tmp_path: Path) -> None:
    source = tmp_path / "lyrics.txt"
    source.write_text("가\n나\n다\n라\n마", encoding="utf-8")
    _, units = lyrics.load(source)
    times = [(10.0, 11.0), (12.0, 13.0), (14.0, 15.0), (16.0, 17.0), (15.0, 15.5)]
    aligned = [
        [align.Word(text, start, end, 0.9)]
        for text, (start, end) in zip("가나다라마", times, strict=True)
    ]
    path = tmp_path / "char_timing.json"
    counts = timing.count_texts([unit.text for unit in units])
    timing._write(
        path, {timing.text_key("다"): [{"occurrence": 0, "chars": [[15.5, 16.3]]}]}, counts
    )
    before = path.read_bytes()
    old = timing.blocks(units, aligned, path)[2]
    assert not old["modified"] and (old["output_start"], old["output_end"]) == (14, 15)
    _, _, problems = timing_batch.prepare_batch(
        path, units, aligned, [{"index": 4, "span": [20, 20.5], "chars": [[20, 20.5]]}]
    )
    issue = next(p for p in problems if p["code"] == "override_changed")
    assert issue["index"] == 2 and "옮기거나 되돌린 뒤 저장" in issue["message"]
    assert path.read_bytes() == before


def test_batch_allows_unrequested_display_window_change_without_output_change(
    tmp_path: Path,
) -> None:
    source = tmp_path / "lyrics.txt"
    source.write_text("가\n나\n다", encoding="utf-8")
    _, units = lyrics.load(source)
    aligned = [
        [align.Word(text, start, end, 0.9)]
        for text, start, end in [("가", 10.0, 11.0), ("나", 12.0, 13.0), ("다", 14.0, 15.0)]
    ]
    path = tmp_path / "char_timing.json"
    counts = timing.count_texts([unit.text for unit in units])
    timing._write(
        path, {timing.text_key("가"): [{"occurrence": 0, "chars": [[10.1, 10.9]]}]}, counts
    )
    before = timing.blocks(units, aligned, path)[0]
    data, rows, problems = timing_batch.prepare_batch(
        path, units, aligned, [{"index": 2, "span": [11.4, 12.0]}]
    )
    assert all(p["level"] != "error" for p in problems)
    assert rows[0]["modified"] and rows[0]["hide"] != before["hide"]
    assert (rows[0]["output_start"], rows[0]["output_end"]) == (
        before["output_start"],
        before["output_end"],
    )
    timing._write(path, data, counts)
    assert subtitles.generate(
        units, aligned, overrides=timing.overrides(timing.blocks(units, aligned, path))
    )


def test_reviving_legacy_override_returns_400_without_writing(tmp_path: Path) -> None:
    def aligner_factory() -> tuple[align.Aligner, str]:
        def run(_vocals: audio.Audio, lines: list[str], _language: str) -> align.Alignment:
            times = [(10.0, 11.0), (12.0, 13.0), (14.0, 15.0), (16.0, 17.0), (15.0, 15.5)]
            return [
                [align.Word(text, start, end, 0.9)]
                for text, (start, end) in zip(lines, times, strict=True)
            ]

        return run, "fake"

    with song_client(
        tmp_path,
        separator_factory=FakeSeparator().factory,
        pitch_factory=FakePitch().factory,
        aligner_factory=aligner_factory,
    ) as client:
        song_id = client.post(
            "/songs", headers=HEADERS, json={"source_path": str(_long_song(tmp_path))}
        ).json()["id"]
        base = f"/songs/{song_id}"
        response = client.put(
            f"{base}/lyrics/editor",
            headers=HEADERS,
            json={
                "text": "가\n나\n다\n라\n마",
                "language": "ko",
                "ruby": False,
                "format": "lines",
                "blocks": [{"ruby": []}] * 5,
            },
        )
        assert response.status_code == 200
        wait_for(client, client.post(f"{base}/make", headers=HEADERS).json()["job_id"], "done")
        lib = make_library(tmp_path)
        units, _ = song_timing.timing_alignment(lib, lib.read(song_id))
        path = lib.folder(song_id) / "char_timing.json"
        timing._write(
            path,
            {timing.text_key("다"): [{"occurrence": 0, "chars": [[15.5, 16.3]]}]},
            timing.count_texts([unit.text for unit in units]),
        )
        before = path.read_bytes()
        assert not client.get(f"{base}/timing", headers=HEADERS).json()["blocks"][2]["modified"]
        rejected = client.put(
            f"{base}/timing",
            headers=HEADERS,
            json={"blocks": [{"index": 4, "span": [20, 20.5], "chars": [[20, 20.5]]}]},
        )
        assert rejected.status_code == 400
        assert any(
            p["index"] == 2 and p["code"] == "override_changed" for p in rejected.json()["problems"]
        )
        assert path.read_bytes() == before
