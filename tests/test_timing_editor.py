"""글자 보정과 오디오 미리보기는 임시 데이터만 사용한다."""

import threading
from pathlib import Path
from typing import Any

import numpy as np
import pytest

from tests.test_guide_pipeline import FakePitch
from tests.test_lyrics_pipeline import FakeAligner
from tests.test_pipeline import SR, FakeSeparator, _song, _write_wav
from tests.test_server import HEADERS, TOKEN, wait_for
from tests.test_song_library import make_library, make_song, song_client
from thebooth import align, audio, lyrics, song_status, subtitles, timing, timing_batch
from thebooth.library import Library
from thebooth.song_timing import TimingBlock
from thebooth.subtitles.blocks import place_blocks
from thebooth.subtitles.karaoke import pronunciation_times


def prepared(tmp_path: Path) -> tuple[Library, str, FakeSeparator, FakePitch, FakeAligner]:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    lib.save_editor(song.id, "星ほしが\n호시가\n\n空そらへ\n소라에", "ja", [[2], [2]], ruby=True)
    separator, pitch, aligner = FakeSeparator(), FakePitch(), FakeAligner()
    make_song(lib, song.id, separator, pitch, aligner)
    return lib, song.id, separator, pitch, aligner


def _long_song(tmp_path: Path) -> Path:
    """정렬 시각(10~17초)이 곡 길이 안에 들도록 20초짜리 무음 곡을 만든다."""
    path = tmp_path / "long.wav"
    _write_wav(path, np.zeros((2, SR * 20), dtype=np.float32))
    return path


def changed(row: TimingBlock) -> list[list[float]]:
    chars = row["chars"]
    return [[char["start"] + 0.05, char["end"] + 0.05] for char in chars]


def save_batch(
    lib: Library, song_id: str, index: int, chars: list[list[float]] | None
) -> list[TimingBlock]:
    rows, problems = lib.save_timing_blocks(song_id, [{"index": index, "chars": chars}])
    errors = [problem["message"] for problem in problems if problem["level"] == "error"]
    if errors:
        raise ValueError(errors[0])
    return rows


def test_timing_validation_reset_realign_and_prune(tmp_path: Path) -> None:
    lib, song_id, separator, pitch, aligner = prepared(tmp_path)
    rows = lib.timing_blocks(song_id)
    assert len(rows) == 2 and all(not row["modified"] for row in rows)
    updates = [changed(row) for row in rows]
    for invalid in (
        updates[0][:-1],
        [[0, 0.01], [0.2, 0.5]],
        [[1, 1.4], [1.3, 1.8]],
        [[-1, 1.3], [1.3, 1.8]],
    ):
        with pytest.raises(ValueError):
            save_batch(lib, song_id, 0, invalid)
    save_batch(lib, song_id, 0, updates[0])
    save_batch(lib, song_id, 1, updates[1])
    assert lib.detail(lib.read(song_id))["timing_modified_blocks"] == 2
    lib.save_editor(
        song_id, "星ほしが\n호시가\n별\n\n空そらへ\n소라에", "ja", [[2], [2]], ruby=True
    )
    assert lib.status(lib.read(song_id))["alignment"] == "stale"
    with pytest.raises(ValueError, match="먼저 만들기"):
        lib.timing_blocks(song_id)
    make_song(lib, song_id, separator, pitch, aligner)
    rows = lib.timing_blocks(song_id)
    assert [row["modified"] for row in rows] == [True, True]
    assert [[c["start"], c["end"]] for c in rows[0]["chars"]] == updates[0]
    lib.save_editor(song_id, "星ほしを\n호시오\n\n空そらへ\n소라에", "ja", [[2], [2]], ruby=True)
    make_song(lib, song_id, separator, pitch, aligner)
    rows = lib.timing_blocks(song_id)
    assert [row["modified"] for row in rows] == [False, True]
    reset = save_batch(lib, song_id, 1, None)
    assert not reset[1]["modified"] and lib.detail(lib.read(song_id))["timing_modified_blocks"] == 0


def test_ass_uses_modified_characters_and_pronunciation(tmp_path: Path) -> None:
    lib, song_id, _, _, _ = prepared(tmp_path)
    song = lib.read(song_id)
    lines, units = lib._load_lyrics(song)
    key = song_status.result_keys(lib, song)[2]
    assert key is not None
    from thebooth import cache

    aligned = cache.load_alignment_file(
        lib.folder(song_id) / "alignment.json",
        {k: v for k, v in key.items() if k not in ("lyrics_file_sha", "lyrics_extra_sha")},
        len(lines),
    )
    assert aligned is not None
    original = subtitles.generate(units, aligned)
    assert original == subtitles.generate(units, aligned, overrides={})
    row = lib.timing_blocks(song_id)[0]
    save_batch(lib, song_id, 0, changed(row))
    rows = lib.timing_blocks(song_id)
    modified = subtitles.generate(units, aligned, overrides=timing.overrides(rows))
    assert modified != original
    before_pron = pronunciation_times(units[0], place_blocks(units, aligned)[0].chars)
    after_pron = pronunciation_times(
        units[0], place_blocks(units, aligned, timing.overrides(rows))[0].chars
    )
    assert before_pron != after_pron


def test_short_automatic_characters_remain_editable_by_batch(tmp_path: Path) -> None:
    source = tmp_path / "lyrics.txt"
    source.write_text("가나다라", encoding="utf-8")
    _, units = lyrics.load(source)
    aligned = [[align.Word("가나다라", 1.0, 1.01, 0.9)]]
    path = tmp_path / "char_timing.json"
    rows = timing.blocks(units, aligned, path)
    pairs = [[char["start"], char["end"]] for char in rows[0]["chars"]]
    assert all(end - start >= timing.MIN_CHAR - 1e-9 for start, end in pairs)
    assert subtitles.generate(
        units, aligned, overrides=timing.overrides(rows)
    ) == subtitles.generate(units, aligned)
    data, _, problems = timing_batch.prepare_batch(
        path, units, aligned, [{"index": 0, "chars": pairs}]
    )
    assert not [problem for problem in problems if problem["level"] == "error"]
    timing._write(path, data, timing.count_texts([unit.text for unit in units]))
    assert timing.blocks(units, aligned, path)[0]["modified"]


def test_editor_api_format_selection_and_roundtrip(tmp_path: Path) -> None:
    with song_client(tmp_path) as client:
        source = _song(tmp_path)
        song_id = client.post("/songs", headers=HEADERS, json={"source_path": str(source)}).json()[
            "id"
        ]
        base = f"/songs/{song_id}/lyrics/editor"
        text = "星\n호시\n별"
        body = {"text": text, "language": "ja", "ruby": False}
        assert (
            client.post("/lyrics/parse", headers=HEADERS, json=body).json()["format"]
            == "three_line"
        )
        line_body = {**body, "format": "lines"}
        parsed = client.post("/lyrics/parse", headers=HEADERS, json=line_body).json()
        assert parsed["format"] == "lines" and len(parsed["blocks"]) == 3
        assert (
            client.put(
                base, headers=HEADERS, json={**line_body, "blocks": [{"ruby": []}] * 3}
            ).status_code
            == 200
        )
        assert client.get(base, headers=HEADERS).json()["format"] == "lines"

        three_body = {"text": "星\nhoshi\nstar", "language": "ja", "format": "three_line"}
        parsed = client.post("/lyrics/parse", headers=HEADERS, json=three_body).json()
        assert parsed["format"] == "three_line" and len(parsed["blocks"]) == 1
        assert (
            client.put(
                base, headers=HEADERS, json={**three_body, "blocks": [{"ruby": []}]}
            ).status_code
            == 200
        )
        restored = client.get(base, headers=HEADERS).json()
        assert restored["format"] == "three_line" and restored["text"] == three_body["text"]
        invalid = {**body, "format": "wrong"}
        assert client.post("/lyrics/parse", headers=HEADERS, json=invalid).status_code == 400
        assert client.put(base, headers=HEADERS, json={**invalid, "blocks": []}).status_code == 400


def test_api_parse_auth_audio_range_waveform_cache_and_timing(tmp_path: Path) -> None:
    separator, pitch, aligner = FakeSeparator(), FakePitch(), FakeAligner()
    with song_client(
        tmp_path,
        separator_factory=separator.factory,
        pitch_factory=pitch.factory,
        aligner_factory=aligner.factory,
    ) as client:
        source = _song(tmp_path)
        created = client.post("/songs", headers=HEADERS, json={"source_path": str(source)})
        song_id = created.json()["id"]
        base = f"/songs/{song_id}"
        text = "星ほしが\n호시가"
        assert (
            client.post(
                "/lyrics/parse",
                headers=HEADERS,
                json={"text": text, "language": "ja", "ruby": True},
            ).json()["blocks"][0]["ruby"][0]["selected"]
            == 2
        )
        payload = {"text": text, "language": "ja", "ruby": True, "blocks": [{"ruby": [2]}]}
        assert client.put(f"{base}/lyrics/editor", headers=HEADERS, json=payload).status_code == 200
        assert client.get(f"{base}/lyrics/editor", headers=HEADERS).json()["text"] == text
        assert client.get(f"{base}/timing", headers=HEADERS).status_code == 400
        job = client.post(f"{base}/make", headers=HEADERS).json()["job_id"]
        wait_for(client, job, "done")
        rows = client.get(f"{base}/timing", headers=HEADERS).json()["blocks"]
        response = client.put(
            f"{base}/timing",
            headers=HEADERS,
            json={"blocks": [{"index": 0, "chars": changed(rows[0])}]},
        )
        assert response.status_code == 200 and response.json()["blocks"][0]["modified"]
        assert client.get(base, headers=HEADERS).json()["timing_modified_blocks"] == 1
        assert (
            client.put(
                f"{base}/timing", headers=HEADERS, json={"blocks": [{"index": 0}]}
            ).status_code
            == 200
        )
        assert (
            client.put(
                f"{base}/timing/0", headers=HEADERS, json={"chars": changed(rows[0])}
            ).status_code
            == 404
        )
        assert client.delete(f"{base}/timing/0", headers=HEADERS).status_code == 404
        assert not client.get(f"{base}/timing", headers=HEADERS).json()["blocks"][0]["modified"]
        cache_path = tmp_path / "songs" / song_id / "waveform.json"
        wave = client.get(f"{base}/waveform?points=37", headers=HEADERS)
        assert wave.status_code == 200 and len(wave.json()["values"]) == 37
        assert cache_path.exists()
        assert max(abs(value) for pair in wave.json()["values"] for value in pair) <= 1
        before = cache_path.stat().st_mtime_ns
        assert client.get(f"{base}/waveform?points=37", headers=HEADERS).json() == wave.json()
        assert cache_path.stat().st_mtime_ns == before
        assert client.get(f"{base}/waveform?points=0", headers=HEADERS).status_code == 400
        assert (
            client.get(
                f"{base}/audio?kind=mix&token={TOKEN}", headers={"Range": "bytes=0-15"}
            ).status_code
            == 206
        )
        vocals = client.get(
            f"{base}/audio?kind=vocals&token={TOKEN}", headers={"Range": "bytes=0-15"}
        )
        assert vocals.status_code == 206 and vocals.content.startswith(b"RIFF")
        assert client.get(f"{base}/timing?token={TOKEN}").status_code == 401
        assert client.get(f"{base}/waveform?token={TOKEN}").status_code == 401
        assert client.get(f"{base}/audio").status_code == 401
        assert client.get(f"/jobs/{job}/events?token={TOKEN}").status_code == 200
        assert client.get(f"/songs/{song_id}/fake/events?token={TOKEN}").status_code == 401


def test_short_automatic_characters_fit_before_next_display_block(tmp_path: Path) -> None:
    source = tmp_path / "lyrics.txt"
    source.write_text("가나다라\n마\n바", encoding="utf-8")
    _, units = lyrics.load(source)
    aligned = [
        [align.Word("가나다라", 1.0, 1.01, 0.9)],
        [align.Word("마", 1.02, 1.03, 0.9)],
        [align.Word("바", 1.04, 1.05, 0.9)],
    ]
    rows = timing.blocks(units, aligned, tmp_path / "char_timing.json")
    assert rows[0]["chars"][-1]["end"] <= 1.01 + 1e-9
    assert subtitles.generate(
        units, aligned, overrides=timing.overrides(rows)
    ) == subtitles.generate(units, aligned)


def test_active_work_blocks_editor_and_timing_mutations(tmp_path: Path) -> None:
    source = _song(tmp_path)
    started, release = threading.Event(), threading.Event()
    separator, pitch = FakeSeparator(), FakePitch()

    def factory() -> tuple[Any, str]:
        run, device = separator.factory()

        def slow(mix: audio.Audio) -> Any:
            started.set()
            assert release.wait(5)
            return run(mix)

        return slow, device

    with song_client(tmp_path, separator_factory=factory, pitch_factory=pitch.factory) as client:
        song_id = client.post("/songs", headers=HEADERS, json={"source_path": str(source)}).json()[
            "id"
        ]
        base = f"/songs/{song_id}"
        job = client.post(f"{base}/make", headers=HEADERS).json()["job_id"]
        try:
            assert started.wait(5)
            assert (
                client.put(
                    f"{base}/lyrics/editor",
                    headers=HEADERS,
                    json={
                        "text": "空そら\n소라",
                        "language": "ja",
                        "ruby": True,
                        "blocks": [{"ruby": [2]}],
                    },
                ).status_code
                == 409
            )
            assert (
                client.put(
                    f"{base}/timing",
                    headers=HEADERS,
                    json={"blocks": [{"index": 0, "chars": [[0.0, 0.2]]}]},
                ).status_code
                == 409
            )
            assert client.delete(f"{base}/timing/0", headers=HEADERS).status_code == 404
        finally:
            release.set()
        wait_for(client, job, "done")


def test_removing_a_repeated_block_does_not_move_edits_to_another_block(tmp_path: Path) -> None:
    # 같은 텍스트 블록(A)이 두 번 나오는 곡에서 앞의 A를 지우면 순번이 밀린다.
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    a, b, c = "星ほしが\n호시가", "空そらへ\n소라에", "夜よるに\n요루니"
    lib.save_editor(song.id, "\n\n".join([a, b, c, a]), "ja", [[2], [2], [2], [2]], ruby=True)
    parts = FakeSeparator(), FakePitch(), FakeAligner()
    make_song(lib, song.id, *parts)
    first = lib.timing_blocks(song.id)[0]
    save_batch(lib, song.id, 0, [[x["start"] + 0.01, x["end"]] for x in first["chars"]])
    lib.save_editor(song.id, "\n\n".join([b, c, a]), "ja", [[2], [2], [2]], ruby=True)
    make_song(lib, song.id, *parts)
    rows = lib.timing_blocks(song.id)
    assert [row["modified"] for row in rows] == [False, False, False]
    assert lib.detail(lib.read(song.id))["timing_modified_blocks"] == 0


def test_saved_edit_far_outside_new_window_is_ignored(tmp_path: Path) -> None:
    lib, song_id, *_ = prepared(tmp_path)
    row = lib.timing_blocks(song_id)[1]
    save_batch(lib, song_id, 1, [[x["start"], x["end"]] for x in row["chars"]])
    path = lib.folder(song_id) / "char_timing.json"
    data = timing._load(path)
    entry = data.blocks[row["key"]][0]
    entry.pop("span", None)  # 옛 chars 전용 수정본은 자동 위치 기준으로 판정한다.
    entry["chars"] = [[s + 30, e + 30] for s, e in entry["chars"]]
    assert data.counts is not None
    timing._write(path, data.blocks, data.counts)
    assert lib.timing_blocks(song_id)[1]["modified"] is False
