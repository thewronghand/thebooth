import dataclasses
from pathlib import Path

import click
import numpy as np
import pytest
from pedalboard.io import AudioFile
from typer.testing import CliRunner

from tests.flat_options import make_options
from thebooth import audio, cache, cli, models, paths, pipeline
from thebooth.make_check import PathConflictError, PreparedMake
from thebooth.make_options import Separator
from thebooth.models import ModelNotInstalledError
from thebooth.separators import demucs_separator, separator_for
from thebooth.stems import Stems, make_mr

SR = audio.SAMPLE_RATE


def _write_wav(path: Path, data: audio.Audio) -> None:
    with AudioFile(str(path), "w", SR, data.shape[0]) as f:
        f.write(data)


def _song(tmp_path: Path) -> Path:
    t = np.arange(SR * 2) / SR
    tone = (0.3 * np.sin(2 * np.pi * 220 * t)).astype(np.float32)
    path = tmp_path / "song.wav"
    _write_wav(path, np.stack([tone, tone]))
    return path


class FakeSeparator:
    """보컬 = 원곡의 절반이라고 치는 가짜 분리기. 호출 횟수로 캐시 동작을 본다."""

    def __init__(self) -> None:
        self.calls = 0

    def factory(self) -> tuple[Separator, str]:
        def run(mix: audio.Audio) -> Stems:
            self.calls += 1
            half = (mix * 0.5).astype(np.float32)
            return Stems(vocals=half, accompaniment=half)

        return run, "fake"


def test_make_mr_methods() -> None:
    mix = np.ones((2, 4), dtype=np.float32)
    stems = Stems(vocals=mix * 0.25, accompaniment=mix * 0.5)
    np.testing.assert_allclose(make_mr(mix, stems, "subtract"), mix * 0.75)
    np.testing.assert_allclose(make_mr(mix, stems, "stems"), mix * 0.5)


def test_make_uses_cache_on_second_run(tmp_path: Path) -> None:
    song = _song(tmp_path)
    fake = FakeSeparator()
    m, c = tmp_path / "m", tmp_path / "c"

    first = pipeline.make(
        song,
        tmp_path / "a.mp3",
        -2,
        make_options(separator_factory=fake.factory),
        models_root=m,
        cache_root=c,
    )
    assert not first.cache_hit and first.device == "fake"
    second = pipeline.make(
        song,
        tmp_path / "b.mp3",
        3,
        make_options(separator_factory=fake.factory),
        models_root=m,
        cache_root=c,
    )
    assert second.cache_hit and second.device is None
    assert fake.calls == 1
    assert (tmp_path / "a.mp3").stat().st_size > 0
    assert (tmp_path / "b.mp3").stat().st_size > 0


def test_make_cache_keyed_by_content(tmp_path: Path) -> None:
    song = _song(tmp_path)
    other = tmp_path / "other.wav"
    _write_wav(other, audio.load_audio(song) * 0.5)
    fake = FakeSeparator()
    m, c = tmp_path / "m", tmp_path / "c"
    pipeline.make(
        song,
        tmp_path / "a.mp3",
        0,
        make_options(separator_factory=fake.factory),
        models_root=m,
        cache_root=c,
    )
    renamed = tmp_path / "renamed.wav"
    renamed.write_bytes(song.read_bytes())
    pipeline.make(
        renamed,
        tmp_path / "b.mp3",
        0,
        make_options(separator_factory=fake.factory),
        models_root=m,
        cache_root=c,
    )
    assert fake.calls == 1  # 이름만 다르고 내용이 같으면 재사용
    pipeline.make(
        other,
        tmp_path / "c.mp3",
        0,
        make_options(separator_factory=fake.factory),
        models_root=m,
        cache_root=c,
    )
    assert fake.calls == 2


def test_make_rejects_key_before_separating(tmp_path: Path) -> None:
    fake = FakeSeparator()
    with pytest.raises(ValueError):
        pipeline.make(
            _song(tmp_path),
            tmp_path / "a.mp3",
            13,
            make_options(separator_factory=fake.factory),
            models_root=tmp_path,
            cache_root=tmp_path,
        )
    assert fake.calls == 0


def test_make_without_model_explains_pull(tmp_path: Path) -> None:
    with pytest.raises(ModelNotInstalledError, match="models pull htdemucs"):
        pipeline.make(
            _song(tmp_path),
            tmp_path / "a.mp3",
            0,
            models_root=tmp_path / "empty",
            cache_root=tmp_path / "c",
        )


def test_cli_make_rejects_non_mp3(tmp_path: Path) -> None:
    result = CliRunner().invoke(cli.app, ["make", str(_song(tmp_path)), "-o", "x.wav"])
    assert result.exit_code == 2


def test_cli_make_rejects_key_out_of_range(tmp_path: Path) -> None:
    result = CliRunner().invoke(
        cli.app, ["make", str(_song(tmp_path)), "-o", "x.mp3", "--key", "13"]
    )
    assert result.exit_code == 2


def test_cli_make_shows_separation_message(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    fake = FakeSeparator()
    monkeypatch.setattr(paths, "models_dir", lambda: tmp_path / "models")
    monkeypatch.setattr(paths, "cache_dir", lambda: tmp_path / "cache")
    monkeypatch.setattr(pipeline, "separator_for", lambda *_args, **_kwargs: fake.factory())
    result = CliRunner().invoke(
        cli.app, ["make", str(_song(tmp_path)), "-o", str(tmp_path / "out.mp3")]
    )
    assert result.exit_code == 0
    assert "보컬 분리 중..." in result.stderr


# --- 실제 모델 (설치돼 있을 때만) ---

_installed = models.is_installed(models.get_spec("htdemucs"), paths.models_dir())


@pytest.mark.slow
@pytest.mark.skipif(not _installed, reason="htdemucs 미설치 — `thebooth models pull htdemucs`")
def test_real_separation_shapes(tmp_path: Path) -> None:
    separator, device = demucs_separator(paths.models_dir(), progress=False)
    mix = audio.load_audio(_song(tmp_path))
    stems = separator(mix)
    assert device in ("cuda", "mps", "cpu")
    assert stems.vocals.shape == mix.shape
    assert stems.accompaniment.shape == mix.shape
    # 4개 스템 합 ≈ 원곡 (demucs는 원곡을 남김없이 나누도록 학습됨)
    recon = stems.vocals + stems.accompaniment
    assert float(np.abs(recon - mix).mean()) < 0.05


def test_make_refuses_to_overwrite_input(tmp_path: Path) -> None:
    song = _song(tmp_path)
    before = song.read_bytes()
    fake = FakeSeparator()
    m, c = tmp_path / "m", tmp_path / "c"
    with pytest.raises(PathConflictError):
        pipeline.make(
            song, song, 0, make_options(separator_factory=fake.factory), models_root=m, cache_root=c
        )
    with pytest.raises(PathConflictError):
        pipeline.make(
            song,
            tmp_path / "a.mp3",
            0,
            make_options(
                vocals_output=tmp_path / "sub" / ".." / "a.mp3", separator_factory=fake.factory
            ),
            models_root=m,
            cache_root=c,
        )
    assert song.read_bytes() == before
    assert fake.calls == 0


def test_make_writes_vocals_and_stems_method(tmp_path: Path) -> None:
    fake = FakeSeparator()
    result = pipeline.make(
        _song(tmp_path),
        tmp_path / "mr.mp3",
        0,
        make_options(
            vocals_output=tmp_path / "voc.mp3", mr_method="stems", separator_factory=fake.factory
        ),
        models_root=tmp_path / "m",
        cache_root=tmp_path / "c",
    )
    assert result.vocals_output is not None
    for out in (result.output, result.vocals_output):
        loaded = audio.load_audio(out)
        # 가짜 분리기는 보컬·반주 모두 원곡의 절반 (0.3 → 0.15)
        assert float(np.abs(loaded).max()) == pytest.approx(0.15, abs=0.02)
    assert not list(tmp_path.glob(".*.tmp.mp3"))


class SkewedSeparator:
    """보컬 0.5배, 반주 0.2배 — subtract(0.5배)와 stems(0.2배) 결과가 달라 기본값을 구분한다."""

    def factory(self) -> tuple[Separator, str]:
        def run(mix: audio.Audio) -> Stems:
            return Stems(
                vocals=(mix * 0.5).astype(np.float32), accompaniment=(mix * 0.2).astype(np.float32)
            )

        return run, "fake"


def test_make_defaults_to_stems_method(tmp_path: Path) -> None:
    result = pipeline.make(
        _song(tmp_path),
        tmp_path / "mr.mp3",
        0,
        make_options(separator_factory=SkewedSeparator().factory),
        models_root=tmp_path / "m",
        cache_root=tmp_path / "c",
    )
    # 원곡 0.3 × 반주 0.2 = 0.06 (subtract였다면 0.15)
    assert float(np.abs(audio.load_audio(result.output)).max()) == pytest.approx(0.06, abs=0.01)


def test_cli_make_help_says_stems_is_default() -> None:
    help_text = CliRunner().invoke(cli.app, ["make", "--help"], env={"COLUMNS": "200"}).output
    out = click.unstyle(help_text)
    assert "stems(모델이 낸 반주, 기본)" in out


def test_make_reseparates_on_cache_shape_mismatch(tmp_path: Path) -> None:
    song = _song(tmp_path)
    fake = FakeSeparator()
    m, c = tmp_path / "m", tmp_path / "c"
    short = np.zeros((2, 10), dtype=np.float32)
    cache.save(c, cache.file_sha256(song), pipeline._cache_key("htdemucs"), Stems(short, short))
    result = pipeline.make(
        song,
        tmp_path / "a.mp3",
        0,
        make_options(separator_factory=fake.factory),
        models_root=m,
        cache_root=c,
    )
    assert not result.cache_hit and fake.calls == 1


def test_cache_load_ignores_corrupt_files(tmp_path: Path) -> None:
    folder = cache.entry_dir(tmp_path, "sha", "key")
    folder.mkdir(parents=True)
    (folder / "vocals.npy").write_bytes(b"not numpy")
    (folder / "accompaniment.npy").write_bytes(b"not numpy")
    assert cache.load(tmp_path, "sha", "key") is None


def test_cli_make_bad_audio_exits_cleanly(tmp_path: Path) -> None:
    bad = tmp_path / "bad.mp3"
    bad.write_bytes(b"this is not audio")
    result = CliRunner().invoke(cli.app, ["make", str(bad), "-o", str(tmp_path / "x.mp3")])
    assert result.exit_code == 1
    assert "실패" in result.output
    assert result.exception is None or isinstance(result.exception, SystemExit)


def test_cli_make_same_path_exits_2(tmp_path: Path) -> None:
    song = tmp_path / "song.mp3"
    audio.write_mp3(song, np.zeros((2, SR), dtype=np.float32))
    result = CliRunner().invoke(cli.app, ["make", str(song), "-o", str(song)])
    assert result.exit_code == 2


def test_cli_models_list_shows_manifest() -> None:
    result = CliRunner().invoke(cli.app, ["models", "list"])
    assert result.exit_code == 0
    assert "htdemucs" in result.output


def test_cache_key_differs_per_model() -> None:
    keys = {pipeline._cache_key(s.id) for s in models.load_manifest()}
    assert len(keys) == len(models.load_manifest())


def test_htdemucs_cache_key_unchanged() -> None:
    """설정 없는 모델은 예전 키 그대로 — RoFormer 추가로 기존 htdemucs 캐시가 버려지지 않는다."""
    assert pipeline._cache_key("htdemucs") == "htdemucs-22243cc6b9ee-v1"


def test_make_uses_model_specific_cache(tmp_path: Path) -> None:
    song = _song(tmp_path)
    fake = FakeSeparator()
    m, c = tmp_path / "m", tmp_path / "c"
    for model_id in ("htdemucs", "melband-roformer-karaoke", "htdemucs"):
        pipeline.make(
            song,
            tmp_path / "a.mp3",
            0,
            make_options(model_id=model_id, separator_factory=fake.factory),
            models_root=m,
            cache_root=c,
        )
    assert fake.calls == 2  # 모델이 다르면 다시 분리, 같은 모델로 돌아오면 캐시


def test_make_without_roformer_explains_pull(tmp_path: Path) -> None:
    with pytest.raises(ModelNotInstalledError, match="models pull melband-roformer-karaoke"):
        pipeline.make(
            _song(tmp_path),
            tmp_path / "a.mp3",
            0,
            make_options(model_id="melband-roformer-karaoke"),
            models_root=tmp_path / "empty",
            cache_root=tmp_path / "c",
        )


def test_cli_make_unknown_model_exits_2(tmp_path: Path) -> None:
    result = CliRunner().invoke(
        cli.app, ["make", str(_song(tmp_path)), "-o", str(tmp_path / "x.mp3"), "--model", "nope"]
    )
    assert result.exit_code == 2
    assert "melband-roformer-karaoke" in result.output  # 있는 모델 목록을 알려준다


def test_cli_models_list_shows_roformer() -> None:
    out = CliRunner().invoke(cli.app, ["models", "list"]).output
    assert "melband-roformer " in out and "melband-roformer-karaoke" in out


def test_cache_key_changes_with_roformer_config(monkeypatch: pytest.MonkeyPatch) -> None:
    """겹침 같은 추론 설정을 manifest에서 바꾸면 옛 분리 결과를 쓰지 않는다."""
    spec = models.get_spec("melband-roformer")
    before = pipeline._cache_key(spec.id)
    assert spec.config is not None
    changed = dataclasses.replace(spec, config={**spec.config, "num_overlap": 4})
    monkeypatch.setattr(models, "get_spec", lambda _id: changed)
    assert pipeline._cache_key(spec.id) != before


def test_separator_for_rejects_unknown_arch(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    odd = dataclasses.replace(models.get_spec("htdemucs"), arch="nope")
    monkeypatch.setattr(models, "get_spec", lambda _id: odd)
    with pytest.raises(ValueError, match="지원하지 않는 모델 구조"):
        separator_for("htdemucs", tmp_path)


def test_cli_reuses_single_preflight(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    from typing import Any

    song = _song(tmp_path)
    original_validate = pipeline.validate_make
    calls = 0

    def validate(*args: Any, **kwargs: Any) -> PreparedMake:
        nonlocal calls
        calls += 1
        return original_validate(*args, **kwargs)

    fake = FakeSeparator()
    monkeypatch.setattr(pipeline, "validate_make", validate)
    monkeypatch.setattr(pipeline, "separator_for", lambda _id, _root, **_kw: fake.factory())
    monkeypatch.setattr(paths, "models_dir", lambda: tmp_path / "models")
    monkeypatch.setattr(paths, "cache_dir", lambda: tmp_path / "cache")
    result = CliRunner().invoke(cli.app, ["make", str(song), "-o", str(tmp_path / "out.mp3")])
    assert result.exit_code == 0 and calls == 1 and fake.calls == 1
