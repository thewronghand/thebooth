"""미리보기는 합성 글꼴과 임시 곡으로만 검증한다."""

from __future__ import annotations

import os
import shutil
import subprocess
import threading
from pathlib import Path
from typing import Any

import pytest
from fontTools.fontBuilder import FontBuilder  # type: ignore[import-untyped]
from fontTools.pens.ttGlyphPen import TTGlyphPen  # type: ignore[import-untyped]
from fontTools.ttLib import TTCollection, TTFont  # type: ignore[import-untyped]

from tests.fake_ffmpeg import FakeProcess
from tests.test_editor_batch import _aligner_factory
from tests.test_guide_pipeline import FakePitch
from tests.test_pipeline import FakeSeparator
from tests.test_server import HEADERS, TOKEN, wait_for
from tests.test_song_library import make_library, song_client
from tests.test_timing_editor import _long_song
from thebooth import cache, fonts, song_status, song_timing, tools
from thebooth.song import Background


def make_face(family: str, weight: int) -> Any:
    builder = FontBuilder(1000, isTTF=True)
    builder.setupGlyphOrder([".notdef", "A"])
    pen = TTGlyphPen(None)
    glyph = pen.glyph()
    builder.setupGlyf({".notdef": glyph, "A": glyph})
    builder.setupHorizontalMetrics({".notdef": (500, 0), "A": (500, 0)})
    builder.setupHorizontalHeader(ascent=800, descent=-200)
    builder.setupCharacterMap({65: "A"})
    builder.setupNameTable(
        {"familyName": family, "styleName": "Bold" if weight == 700 else "Regular"}
    )
    builder.setupOS2(
        usWeightClass=weight,
        sTypoAscender=800,
        sTypoDescender=-200,
        usWinAscent=800,
        usWinDescent=200,
    )
    builder.setupPost()
    builder.setupMaxp()
    return builder.font


def test_font_face_selection_cache_and_auth(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    source = tmp_path / "font.ttc"
    collection = TTCollection()
    collection.fonts = [
        make_face(".Synthetic NeoI", 700),
        make_face("Synthetic Neo", 400),
        make_face("Synthetic Neo", 700),
    ]
    collection.save(str(source))
    collection.close()
    monkeypatch.setattr(
        fonts,
        "candidates",
        lambda: [
            fonts.FontFace("regular", "Synthetic Neo", 400, (source,)),
            fonts.FontFace("bold", "Synthetic Neo", 700, (source,)),
        ],
    )
    with song_client(tmp_path) as client:
        assert client.get("/fonts").status_code == 401
        assert client.get(f"/fonts/bold?token={TOKEN}").status_code == 401
        assert client.get("/fonts/missing", headers=HEADERS).status_code == 404
        listing = client.get("/fonts", headers=HEADERS).json()
        assert [item["key"] for item in listing["fonts"] if "style" not in item] == [
            "regular",
            "bold",
        ]
        for key, weight in [("regular", 400), ("bold", 700)]:
            response = client.get(f"/fonts/{key}", headers=HEADERS)
            assert response.status_code == 200
            output = tmp_path / f"{key}.ttf"
            output.write_bytes(response.content)
            with TTFont(str(output)) as face:
                assert fonts._family(face) == "Synthetic Neo"
                assert face["OS/2"].usWeightClass == weight

        def no_read(*_args: object, **_kwargs: object) -> None:
            raise AssertionError("캐시가 재사용되지 않았습니다")

        monkeypatch.setattr(fonts, "TTCollection", no_read)
        assert client.get("/fonts/bold", headers=HEADERS).status_code == 200


def ready_song(tmp_path: Path) -> tuple[str, Any, Any]:
    context = song_client(
        tmp_path,
        separator_factory=FakeSeparator().factory,
        pitch_factory=FakePitch().factory,
        aligner_factory=_aligner_factory,
        video_renderer=lambda ass, sound, output: output.write_bytes(b"video"),
    )
    client = context.__enter__()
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
    return song_id, context, client


@pytest.mark.parametrize(
    ("saved", "resolution", "box"),
    [
        (False, "1280x720", False),
        (True, "1280x720", True),
        (True, "1920x1080", False),
        (False, "1920x1080", True),
    ],
)
def test_preview_ass_matches_export(
    tmp_path: Path, saved: bool, resolution: str, box: bool
) -> None:
    song_id, context, client = ready_song(tmp_path)
    # ready_song keeps the context open so the queue can process the export.
    try:
        base = f"/songs/{song_id}"
        if saved:
            assert (
                client.put(
                    f"{base}/timing",
                    headers=HEADERS,
                    json={"blocks": [{"index": 2, "span": [12.5, 13.5]}]},
                ).status_code
                == 200
            )
        body = {"resolution": resolution, "box": box, "box_opacity": 70, "draft": []}
        response = client.post(f"{base}/preview/subtitles", headers=HEADERS, json=body)
        assert response.status_code == 200
        payload = {
            "formats": ["mp4"],
            "variants": [{"key": 0}],
            "output_dir": str(tmp_path),
            "background": "solid",
            "resolution": resolution,
            "box": box,
            "box_opacity": 70,
        }
        job = client.post(f"{base}/export", headers=HEADERS, json=payload)
        assert job.status_code == 202
        result = wait_for(client, job.json()["job_id"], "done")
        assert (
            response.json()["ass"].encode()
            == Path(result["result"]["variants"][0]["paths"]["ass"]).read_bytes()
        )
        themed = client.post(
            f"{base}/preview/subtitles", headers=HEADERS, json={**body, "visualizer_style": "rpg"}
        )
        assert r"\fnBooth Dot" in themed.json()["ass"] and r"\fn" not in response.json()["ass"]
        path = tmp_path / "songs" / song_id / "char_timing.json"
        before = path.read_bytes() if path.exists() else None
        body["draft"] = [{"index": 2, "span": [12.8, 13.8]}]
        changed = client.post(f"{base}/preview/subtitles", headers=HEADERS, json=body)
        assert changed.status_code == 200 and changed.json()["ass"] != response.json()["ass"]
        assert (path.read_bytes() if path.exists() else None) == before
        body["draft"] = [{"index": 2, "span": [9.0, 9.5]}]
        invalid = client.post(f"{base}/preview/subtitles", headers=HEADERS, json=body)
        assert invalid.status_code == 400 and any(
            item["index"] == 2 for item in invalid.json()["problems"]
        )
    finally:
        context.__exit__(None, None, None)


def test_proxy_job_edits_freshness_range_and_command(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    song_id, context, client = ready_song(tmp_path)
    lib = make_library(tmp_path)
    song = lib.read(song_id)
    _, alignment = song_timing.timing_alignment(lib, song)
    folder = lib.folder(song_id)
    audio = folder / "source-audio.wav"
    assert song.source is not None
    shutil.copyfile(folder / song.source.filename, audio)
    stat = audio.stat()
    song.source.video = True
    song.source.audio_size = stat.st_size
    song.source.audio_mtime_ns = stat.st_mtime_ns
    song.source.audio_sha256 = cache.file_sha256(audio)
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
    started, release = threading.Event(), threading.Event()
    commands: list[list[str]] = []
    monkeypatch.setattr(tools, "ffmpeg_path", lambda _root: tmp_path / "ffmpeg")

    def popen(command: list[str], **kwargs: Any) -> FakeProcess:
        commands.append(command)
        started.set()
        assert release.wait(5)
        return FakeProcess(command, stderr=kwargs["stderr"], progress="out_time_us=1000000\n")

    monkeypatch.setattr(subprocess, "Popen", popen)
    try:
        base = f"/songs/{song_id}"
        response = client.post(f"{base}/preview/video", headers=HEADERS)
        assert response.status_code == 202
        assert started.wait(5)
        assert (
            client.put(
                f"{base}/timing",
                headers=HEADERS,
                json={"blocks": [{"index": 1, "span": [12.1, 13.1]}]},
            ).status_code
            == 200
        )
        preview = client.post(
            f"{base}/preview/subtitles",
            headers=HEADERS,
            json={"resolution": "1280x720", "box": False, "box_opacity": 60, "draft": []},
        )
        assert preview.status_code == 200
        deletion = client.delete(base, headers=HEADERS)
        assert deletion.status_code == 409
        assert "미리보기 영상" in deletion.json()["error"]
        release.set()
        wait_for(client, response.json()["job_id"], "done")
        command = commands[0]
        filters = command[command.index("-filter_complex") + 1]
        assert "fps=30:start_time=0,scale=iw*sar:ih,setsar=1,scale=-2:540" in filters
        assert "tpad=stop_mode=clone:stop=-1,trim=end_frame=" in filters
        assert "-an" in command and command[command.index("-g") + 1] == "30"
        assert "-format_whitelist" in command and "-protocol_whitelist" in command
        assert client.post(f"{base}/preview/video", headers=HEADERS).json() == {"ready": True}
        assert client.get(f"{base}", headers=HEADERS).json()["preview_video"] == "ready"
        streamed = client.get(f"{base}/preview/video?token={TOKEN}", headers={"Range": "bytes=0-3"})
        assert streamed.status_code == 206 and streamed.content == b"fake"
        assert song.source is not None
        source = folder / song.source.filename
        os.utime(source, None)
        assert client.get(f"{base}", headers=HEADERS).json()["preview_video"] == "stale"
        rebuilt = client.post(f"{base}/preview/video", headers=HEADERS)
        assert rebuilt.status_code == 202
        wait_for(client, rebuilt.json()["job_id"], "done")
        assert len(commands) == 2
    finally:
        release.set()
        context.__exit__(None, None, None)


def test_non_video_and_background_token(tmp_path: Path) -> None:

    lib = make_library(tmp_path)
    song = lib.create(_long_song(tmp_path))
    with song_client(tmp_path) as client:
        base = f"/songs/{song.id}"
        assert client.post(f"{base}/preview/video", headers=HEADERS).status_code == 400
        assert client.get(f"{base}/preview/background", headers=HEADERS).status_code == 404
        image = lib.folder(song.id) / "background.png"
        image.write_bytes(b"synthetic-image")
        song.background = Background(filename=image.name, original_name="synthetic.png")
        lib.save(song)
        response = client.get(f"{base}/preview/background?token={TOKEN}")
        assert response.status_code == 200 and response.content == b"synthetic-image"
        assert response.headers["cache-control"] == "private, no-store"
        assert client.post(f"{base}/preview/video?token={TOKEN}").status_code == 401


def test_real_proxy_frames_and_make_failure_warning(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    import json
    import math

    from tests.test_lyrics_pipeline import FakeAligner
    from tests.test_song_library import make_song
    from thebooth import preview_video, video
    from thebooth.progress import NullProgress

    ffmpeg = Path.home() / "Library/Application Support/thebooth/models/ffmpeg-macos-arm64/ffmpeg"
    ffprobe = shutil.which("ffprobe")
    if not ffmpeg.is_file() or ffprobe is None:
        pytest.skip("실제 ffmpeg 또는 ffprobe 미설치")
    source = tmp_path / "synthetic.mp4"
    subprocess.run(
        [
            str(ffmpeg),
            "-nostdin",
            "-hide_banner",
            "-loglevel",
            "error",
            "-f",
            "lavfi",
            "-i",
            "testsrc2=size=96x64:rate=30:duration=0.6",
            "-f",
            "lavfi",
            "-i",
            "sine=frequency=440:duration=1.2",
            "-vf",
            "setsar=2",
            "-c:v",
            "libx264",
            "-c:a",
            "aac",
            str(source),
        ],
        check=True,
        capture_output=True,
    )
    monkeypatch.setenv("THEBOOTH_FFMPEG", str(ffmpeg))
    lib = make_library(tmp_path)
    song = lib.create(source)
    assert song.source is not None
    assert song.source.video
    original_create = preview_video.create

    def fail(*_args: object, **_kwargs: object) -> None:
        raise ValueError("synthetic proxy failure")

    monkeypatch.setattr(preview_video, "create", fail)
    result = make_song(lib, song.id, FakeSeparator(), FakePitch(), FakeAligner())
    assert "미리보기" in result["warning"]
    assert result["status"]["separation"] == "ready"
    # 실패 원인은 예외 종류만 stderr에 남기고 메시지(사용자 내용 가능)는 남기지 않는다.
    err = capsys.readouterr().err
    assert "ValueError" in err and "synthetic proxy failure" not in err
    monkeypatch.setattr(preview_video, "create", original_create)
    preview_video.create(lib, lib.read(song.id), NullProgress())
    target = lib.folder(song.id) / "preview" / "video.mp4"
    probe = subprocess.run(
        [
            ffprobe,
            "-v",
            "error",
            "-count_frames",
            "-show_streams",
            "-show_frames",
            "-show_entries",
            "stream=codec_type,width,height,avg_frame_rate,nb_read_frames:frame=key_frame",
            "-of",
            "json",
            str(target),
        ],
        check=True,
        capture_output=True,
        text=True,
        encoding="utf-8",
    )
    data = json.loads(probe.stdout)
    assert len(data["streams"]) == 1
    stream = data["streams"][0]
    assert (stream["width"], stream["height"]) == (1620, 540)
    assert stream["avg_frame_rate"] == "30/1"
    duration = video.audio_duration(lib.source_audio_path(lib.read(song.id)))
    assert int(stream["nb_read_frames"]) == math.ceil(math.nextafter(duration * 30, -math.inf))
    keyframes = [index for index, frame in enumerate(data["frames"]) if frame["key_frame"] == 1]
    assert keyframes == list(range(0, int(stream["nb_read_frames"]), 30))
