import hashlib
import json
import subprocess
import sys
from pathlib import Path, PureWindowsPath
from typing import Literal

import click
import numpy as np
import pytest
from typer.testing import CliRunner

from tests.flat_options import make_options
from tests.test_melody import _fundamental
from tests.test_pipeline import FakeSeparator, _song, _write_wav
from thebooth import audio, cache, cli, melody, models, paths, pipeline, pitch
from thebooth.make_options import Separator
from thebooth.models import ModelNotInstalledError
from thebooth.separators import separator_for
from thebooth.stems import MrMethod, Stems, make_mr


class FakePitch:
    def __init__(self) -> None:
        self.factories = 0
        self.calls = 0

    def factory(self) -> tuple[pitch.PitchExtractor, str]:
        self.factories += 1

        def extract(vocals: audio.Audio) -> pitch.F0Track:
            self.calls += 1
            frames = vocals.shape[1] // 441 + 1
            return pitch.F0Track(np.full(frames, 220, dtype=np.float32))

        return extract, "fake"


def test_guide_off_does_not_load_pitch_and_guide_on_changes_mr(tmp_path: Path) -> None:
    song = _song(tmp_path)
    separator, extractor = FakeSeparator(), FakePitch()
    off = pipeline.make(
        song,
        tmp_path / "off.mp3",
        0,
        make_options(
            vocals_output=tmp_path / "off_voc.mp3",
            separator_factory=separator.factory,
            pitch_factory=extractor.factory,
        ),
        models_root=tmp_path / "models",
        cache_root=tmp_path / "cache",
    )
    assert not off.guide and off.note_count == 0 and not off.note_cache_hit
    assert extractor.factories == extractor.calls == 0
    on = pipeline.make(
        song,
        tmp_path / "on.mp3",
        0,
        make_options(
            vocals_output=tmp_path / "on_voc.mp3",
            guide=True,
            separator_factory=separator.factory,
            pitch_factory=extractor.factory,
        ),
        models_root=tmp_path / "models",
        cache_root=tmp_path / "cache",
    )
    assert on.guide and on.note_count == 1 and not on.note_cache_hit
    assert extractor.factories == extractor.calls == 1
    assert not np.allclose(audio.load_audio(off.output), audio.load_audio(on.output))
    np.testing.assert_array_equal(
        audio.load_audio(tmp_path / "off_voc.mp3"), audio.load_audio(tmp_path / "on_voc.mp3")
    )


@pytest.mark.parametrize("key", [0, 2])
@pytest.mark.parametrize("method", ["stems", "subtract"])
def test_guide_off_matches_original_mr(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, key: int, method: MrMethod
) -> None:
    song = _song(tmp_path)
    mix = audio.load_audio(song)
    stems = Stems(
        vocals=(mix * 0.5).astype(np.float32),
        accompaniment=(mix * 0.2).astype(np.float32),
    )
    expected = audio.shift_key(make_mr(mix, stems, method), key)
    written: list[audio.Audio] = []

    def save(_path: Path, data: audio.Audio, sample_rate: int = audio.SAMPLE_RATE) -> None:
        written.append(data.copy())

    def separator_factory() -> tuple[Separator, str]:
        def separate(data: audio.Audio) -> Stems:
            return Stems(
                vocals=(data * 0.5).astype(np.float32),
                accompaniment=(data * 0.2).astype(np.float32),
            )

        return separate, "fake"

    monkeypatch.setattr(audio, "write_mp3", save)
    pipeline.make(
        song,
        tmp_path / "out.mp3",
        key,
        make_options(separator_factory=separator_factory, mr_method=method, guide=False),
        models_root=tmp_path / "models",
        cache_root=tmp_path / "cache",
    )
    assert len(written) == 1
    np.testing.assert_array_equal(written[0], expected)


def test_guide_off_does_not_import_pitch_modules_in_fresh_process(tmp_path: Path) -> None:
    from tests.test_server import isolated_env  # 순환 import를 피해 여기서 가져온다

    song = _song(tmp_path)
    code = """
import sys
from pathlib import Path
import numpy as np
from thebooth import pipeline
from thebooth.make_options import Factories, MakeOptions
from thebooth.stems import Stems

root = Path(sys.argv[1])
song = Path(sys.argv[2])
def factory():
    def separate(mix):
        return Stems(vocals=mix, accompaniment=np.zeros_like(mix))
    return separate, "fake"

pipeline.make(
    song, root / "off.mp3", 0, MakeOptions(factories=Factories(separator=factory)),
    models_root=root / "models", cache_root=root / "cache",
)
assert not ({"thebooth.pitch", "thebooth.melody", "torchfcpe"} & sys.modules.keys())
"""
    result = subprocess.run(
        [sys.executable, "-c", code, str(tmp_path), str(song)],
        env=isolated_env(tmp_path / "env"),
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=False,
    )
    assert result.returncode == 0, result.stderr


def test_note_cache_uses_input_model_extractor_and_version(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    song = _song(tmp_path)
    separator, extractor = FakeSeparator(), FakePitch()

    def run(
        source: Path,
        key: int = 0,
        model: str = "htdemucs",
        pitch_name: Literal["fcpe", "rmvpe"] = "fcpe",
    ) -> pipeline.MakeResult:
        return pipeline.make(
            source,
            tmp_path / "out.mp3",
            key,
            make_options(
                model_id=model,
                separator_factory=separator.factory,
                guide=True,
                pitch_extractor=pitch_name,
                pitch_factory=extractor.factory,
            ),
            models_root=tmp_path / "models",
            cache_root=tmp_path / "cache",
        )

    first = run(song)
    second = run(song, key=2)
    assert not first.note_cache_hit and second.note_cache_hit
    assert second.cache_hit and second.note_count == first.note_count == 1
    assert extractor.factories == extractor.calls == 1 and separator.calls == 1

    assert not run(song, pitch_name="rmvpe").note_cache_hit
    assert not run(song, model="melband-roformer-karaoke").note_cache_hit
    other = tmp_path / "different.wav"
    _write_wav(other, audio.load_audio(song) * 0.5)
    assert not run(other).note_cache_hit
    assert extractor.calls == 4 and separator.calls == 3

    monkeypatch.setattr(melody, "MELODY_CACHE_VERSION", melody.MELODY_CACHE_VERSION + 1)
    assert not run(song).note_cache_hit
    assert extractor.calls == 5 and separator.calls == 3


def test_cached_notes_check_readiness_without_loading_model(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    song = _song(tmp_path)
    separator, fake_pitch = FakeSeparator(), FakePitch()
    pipeline.make(
        song,
        tmp_path / "first.mp3",
        0,
        make_options(
            separator_factory=separator.factory, guide=True, pitch_factory=fake_pitch.factory
        ),
        models_root=tmp_path / "models",
        cache_root=tmp_path / "cache",
    )
    ready_calls: list[str] = []

    def ready(name: str, _root: Path) -> Path:
        ready_calls.append(name)
        return tmp_path / "weights.pt"

    def fail_if_loaded(_name: str, _root: Path) -> tuple[pitch.PitchExtractor, str]:
        raise AssertionError("음표 캐시가 있으면 모델을 로드하면 안 된다")

    monkeypatch.setattr(pitch, "require_ready", ready)
    monkeypatch.setattr(pitch, "extractor_for", fail_if_loaded)
    second = pipeline.make(
        song,
        tmp_path / "second.mp3",
        0,
        make_options(separator_factory=separator.factory, guide=True),
        models_root=tmp_path / "models",
        cache_root=tmp_path / "cache",
    )
    assert second.note_cache_hit and ready_calls == ["fcpe"]
    assert separator.calls == fake_pitch.calls == 1


def test_guide_output_moves_exactly_two_semitones(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    song = _song(tmp_path)
    extractor = FakePitch()
    written: dict[Path, audio.Audio] = {}

    def save(path: Path, data: audio.Audio, sample_rate: int = audio.SAMPLE_RATE) -> None:
        written[path] = data.copy()

    def separator_factory() -> tuple[Separator, str]:
        def separate(mix: audio.Audio) -> Stems:
            return Stems(vocals=mix, accompaniment=np.zeros_like(mix))

        return separate, "fake"

    monkeypatch.setattr(audio, "write_mp3", save)
    for semitones in (0, 2):
        result = pipeline.make(
            song,
            tmp_path / f"{semitones}.mp3",
            semitones,
            make_options(
                separator_factory=separator_factory, guide=True, pitch_factory=extractor.factory
            ),
            models_root=tmp_path / "models",
            cache_root=tmp_path / "cache",
        )
        assert result.note_cache_hit == (semitones == 2)
    region = slice(audio.SAMPLE_RATE // 4, 3 * audio.SAMPLE_RATE // 2)
    first = _fundamental(written[tmp_path / "0.mp3"][0, region], 220)
    second = _fundamental(written[tmp_path / "2.mp3"][0, region], 220 * 2 ** (2 / 12))
    assert 12 * np.log2(second / first) == pytest.approx(2, abs=0.01)
    assert extractor.calls == extractor.factories == 1


@pytest.mark.parametrize(
    "corrupt",
    [
        "not json",
        "{}",
        "[[0, 1]]",
        '{"extractor_key": "extractor", "notes": [[0, NaN, 69]]}',
        '{"extractor_key": "extractor", "notes": [[0, 1, true]]}',
        '{"extractor_key": "extractor", "notes": [[1, 0, 69]]}',
    ],
)
def test_corrupt_note_cache_is_ignored(tmp_path: Path, corrupt: str) -> None:
    path = cache.melody_path(tmp_path, "sha", "model", "extractor")
    path.parent.mkdir(parents=True)
    path.write_text(corrupt, encoding="utf-8")
    assert cache.load_melody(tmp_path, "sha", "model", "extractor") is None


def test_note_cache_round_trip_including_empty(tmp_path: Path) -> None:
    for notes in ([melody.Note(0.1, 0.5, 69)], []):
        cache.save_melody(tmp_path, "sha", "model", "extractor", notes)
        assert cache.load_melody(tmp_path, "sha", "model", "extractor") == notes
    assert not list(tmp_path.rglob("*.tmp"))


@pytest.mark.parametrize("name", ["fcpe", "rmvpe"])
def test_note_cache_path_fits_windows_limit(tmp_path: Path, name: Literal["fcpe", "rmvpe"]) -> None:
    key = f"{pitch.extractor_key(name)}-v{melody.MELODY_CACHE_VERSION}"
    model_key = pipeline._cache_key("melband-roformer-karaoke")
    path = cache.melody_path(tmp_path, "a" * 64, model_key, key)
    relative = path.relative_to(tmp_path)
    assert path.parent.name == hashlib.sha256(key.encode("utf-8")).hexdigest()[:12]
    windows_root = PureWindowsPath("C:/Users", "a" * 20, "AppData/Local/thebooth/Cache")
    assert len(str(windows_root)) + 1 + len(str(PureWindowsPath(*relative.parts))) <= 240


def test_note_cache_rejects_different_key_at_same_path(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    notes = [melody.Note(0.1, 0.5, 69)]
    cache.save_melody(tmp_path, "sha", "model", "original-key", notes)
    path = cache.melody_path(tmp_path, "sha", "model", "original-key")
    assert json.loads(path.read_text(encoding="utf-8"))["extractor_key"] == "original-key"
    assert cache.load_melody(tmp_path, "sha", "model", "original-key") == notes
    # 짧은 해시가 충돌한 상황에서 JSON 원문 키가 다른 결과를 차단한다.
    monkeypatch.setattr(cache, "melody_path", lambda *_args: path)
    assert cache.load_melody(tmp_path, "sha", "model", "different-key") is None


def test_bad_note_cache_reextracts_without_reseparating(tmp_path: Path) -> None:
    song = _song(tmp_path)
    separator, extractor = FakeSeparator(), FakePitch()

    def run() -> pipeline.MakeResult:
        return pipeline.make(
            song,
            tmp_path / "out.mp3",
            0,
            make_options(
                separator_factory=separator.factory, guide=True, pitch_factory=extractor.factory
            ),
            models_root=tmp_path / "models",
            cache_root=tmp_path / "cache",
        )

    run()
    entry = cache.melody_path(
        tmp_path / "cache",
        cache.file_sha256(song),
        pipeline._cache_key("htdemucs"),
        f"{pitch.extractor_key('fcpe')}-v{melody.MELODY_CACHE_VERSION}",
    )
    entry.write_text("not json", encoding="utf-8")
    result = run()
    assert result.cache_hit and not result.note_cache_hit
    assert separator.calls == 1 and extractor.calls == 2


@pytest.mark.parametrize(
    "option", [["--pitch", "nope"], ["--model", "rmvpe"], ["--guide-level", "7"]]
)
def test_cli_rejects_invalid_guide_options(tmp_path: Path, option: list[str]) -> None:
    result = CliRunner().invoke(
        cli.app, ["make", str(_song(tmp_path)), "-o", str(tmp_path / "out.mp3"), *option]
    )
    assert result.exit_code == 2


def test_separator_rejects_pitch_model(tmp_path: Path) -> None:
    with pytest.raises(ValueError, match="보컬 분리 모델이 아닙니다"):
        separator_for("rmvpe", tmp_path)
    with pytest.raises(ValueError, match="보컬 분리 모델이 아닙니다"):
        pipeline.make(
            _song(tmp_path),
            tmp_path / "out.mp3",
            0,
            make_options(model_id="rmvpe", separator_factory=FakeSeparator().factory),
            models_root=tmp_path / "models",
            cache_root=tmp_path / "cache",
        )


def test_cli_help_recommends_karaoke_model() -> None:
    help_text = CliRunner().invoke(cli.app, ["make", "--help"], env={"COLUMNS": "200"}).output
    output = click.unstyle(help_text)
    assert "가이드는 -m melband-roformer-karaoke와 함께 쓰는 것을 권장" in output


def test_cli_reports_guide_notes(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    separator, extractor = FakeSeparator(), FakePitch()
    monkeypatch.setattr(pipeline, "separator_for", lambda _id, _root, **_kw: separator.factory())
    monkeypatch.setattr(pitch, "extractor_for", lambda _name, _root, **_kw: extractor.factory())
    monkeypatch.setattr(pitch, "require_ready", lambda _name, _root: tmp_path / "fake.pt")
    monkeypatch.setattr(paths, "models_dir", lambda: tmp_path / "models")
    monkeypatch.setattr(paths, "cache_dir", lambda: tmp_path / "cache")
    result = CliRunner().invoke(
        cli.app,
        ["make", str(_song(tmp_path)), "-o", str(tmp_path / "out.mp3"), "--guide"],
    )
    assert result.exit_code == 0
    assert "멜로디 가이드: fcpe, 음표 1개 (추출 완료)" in result.output


@pytest.mark.parametrize("level", [float("nan"), 7.0, -31.0, float("inf")])
def test_make_rejects_bad_guide_level_before_separating(tmp_path: Path, level: float) -> None:
    """NaN은 비교가 전부 False라 범위 검사를 빠져나가 출력 전체를 NaN으로 만든다."""
    separator = FakeSeparator()
    with pytest.raises(ValueError, match="가이드 음량"):
        pipeline.make(
            _song(tmp_path),
            tmp_path / "out.mp3",
            0,
            make_options(
                guide=True,
                guide_level_db=level,
                separator_factory=separator.factory,
                pitch_factory=FakePitch().factory,
            ),
            models_root=tmp_path / "models",
            cache_root=tmp_path / "cache",
        )
    assert separator.calls == 0
    assert not (tmp_path / "out.mp3").exists()


def test_guide_off_ignores_nan_guide_level(tmp_path: Path) -> None:
    result = pipeline.make(
        _song(tmp_path),
        tmp_path / "out.mp3",
        0,
        make_options(
            guide=False, guide_level_db=float("nan"), separator_factory=FakeSeparator().factory
        ),
        models_root=tmp_path / "models",
        cache_root=tmp_path / "cache",
    )
    assert result.output.is_file()


def test_missing_rmvpe_is_detected_before_audio_or_separation(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    separator = FakeSeparator()

    def fail_if_read(_path: Path) -> audio.Audio:
        raise AssertionError("오디오를 먼저 읽으면 안 된다")

    monkeypatch.setattr(audio, "load_audio", fail_if_read)
    assert ModelNotInstalledError is models.ModelNotInstalledError
    with pytest.raises(ModelNotInstalledError, match="thebooth models pull rmvpe"):
        pipeline.make(
            tmp_path / "unread.wav",
            tmp_path / "out.mp3",
            0,
            make_options(guide=True, pitch_extractor="rmvpe", separator_factory=separator.factory),
            models_root=tmp_path / "empty",
            cache_root=tmp_path / "cache",
        )
    assert separator.calls == 0


def test_bad_fcpe_hash_is_detected_before_audio_or_separation(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    separator = FakeSeparator()
    fake = tmp_path / "fake.pt"
    fake.write_bytes(b"wrong weights")
    monkeypatch.setattr(pitch, "_bundled_fcpe_path", lambda: fake)

    def fail_if_read(_path: Path) -> audio.Audio:
        raise AssertionError("오디오를 먼저 읽으면 안 된다")

    monkeypatch.setattr(audio, "load_audio", fail_if_read)
    with pytest.raises(ValueError, match="sha256"):
        pipeline.make(
            tmp_path / "unread.wav",
            tmp_path / "out.mp3",
            0,
            make_options(guide=True, separator_factory=separator.factory),
            models_root=tmp_path / "empty",
            cache_root=tmp_path / "cache",
        )
    assert separator.calls == 0


def test_cli_guide_level_nan_fails_without_output(tmp_path: Path) -> None:
    out = tmp_path / "out.mp3"
    result = CliRunner().invoke(
        cli.app, ["make", str(_song(tmp_path)), "-o", str(out), "--guide", "--guide-level", "nan"]
    )
    assert result.exit_code != 0
    assert not out.exists()


def test_cli_warns_guide_options_without_guide(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    def fake_make(*_args: object, **_kwargs: object) -> pipeline.MakeResult:
        return pipeline.MakeResult(tmp_path / "x.mp3", None, True, None)

    monkeypatch.setattr(pipeline, "make", fake_make)
    result = CliRunner().invoke(
        cli.app, ["make", str(_song(tmp_path)), "-o", str(tmp_path / "x.mp3"), "--pitch", "rmvpe"]
    )
    assert result.exit_code == 0
    assert "적용되지 않습니다" in result.output
