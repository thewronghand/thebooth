"""곡 제목·가수·만들기 설정·화면 설정 바꾸기."""

from __future__ import annotations

from typing import TYPE_CHECKING

from thebooth import make_check, models
from thebooth.export_settings import (
    MIXER_FIELDS,
    ExportSettings,
    ScreenSettings,
    Variant,
    with_mixer_key,
)
from thebooth.song import MakeSettings, Song

if TYPE_CHECKING:
    from thebooth.library import Library


def validate_settings(settings: MakeSettings) -> None:
    spec = models.get_spec(settings.model_id)
    if spec.purpose != "vocal-separation" or spec.arch not in ("htdemucs", "mel-band-roformer"):
        raise ValueError("보컬 분리 모델을 선택하세요.")
    if not models.supports_platform(spec):
        raise ValueError("이 플랫폼에서 지원하지 않는 모델입니다.")
    settings.lyrics_lang = make_check.validate_lyrics_language(settings.lyrics_lang)


def update(
    lib: Library,
    song_id: str,
    *,
    title: str | None = None,
    artist: str | None = None,
    update_artist: bool = False,
    settings: dict[str, object] | None = None,
    screen: dict[str, object] | None = None,
    mixer_key: Variant | None = None,
) -> Song:
    with lib.lock:
        song = lib.read(song_id)
        if mixer_key is not None:
            # 목록의 나머지는 서버가 가진 최신 값을 쓴다(앱의 곡 사본이 늦어도 지우지 않게)
            current_variants = song.export_defaults.variants if song.export_defaults else None
            screen = {
                **(screen or {}),
                "variants": [v.model_dump() for v in with_mixer_key(current_variants, mixer_key)],
            }
        if title is None and not update_artist and not settings and not screen:
            return song
        if title is not None:
            if not title.strip():
                raise ValueError("곡 제목은 비워 둘 수 없습니다.")
            song.title = title.strip()
        if update_artist:
            value = artist.strip() if artist else ""
            if len(value) > 200:
                raise ValueError("가수 이름은 200자 이하여야 합니다.")
            song.artist = value or None
        if settings is not None:
            values = {**song.make_settings.model_dump(), **settings}
            new = MakeSettings.model_validate(values)
            validate_settings(new)
            song.make_settings = new
        if screen:
            current = song.export_defaults
            values = {**(current.model_dump() if current else {}), **screen}
            if isinstance(current, ExportSettings):
                song.export_defaults = ExportSettings.model_validate(values)
            else:
                song.export_defaults = ScreenSettings.model_validate(values)
        lib.save(song)
        if screen and MIXER_FIELDS & set(screen):
            revision = lib._guide_revisions.get(song_id, 0) + 1
            lib._guide_revisions[song_id] = revision
            changed = lib._mixer_changes.setdefault(song_id, {})
            for name in MIXER_FIELDS & set(screen):
                changed[name] = revision
        return song
