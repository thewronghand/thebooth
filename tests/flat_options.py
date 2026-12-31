"""테스트에서 만들기·자막 설정을 이름 인자로 짧게 적는 도우미."""

from dataclasses import replace
from typing import Any

from thebooth.make_options import AlignerFactory, Factories, MakeOptions, SoundOptions, VideoOptions
from thebooth.subtitle_look import SubtitleExtras, SubtitleLook

_EXTRAS = ("ruby", "title", "artist", "title_card", "countdown")
_LOOK = (
    *("resolution", "box", "box_opacity", "shade", "theme", "dots"),
    *("layout", "lyric_scale", "outlines_off", "duration"),
)
_SOUND = ("mr_method", "model_id", "guide", "guide_level_db", "pitch_extractor")
_VIDEO = (
    "lyrics",
    "lyrics_extra",
    "lyrics_lang",
    "background",
    "video_background",
    "resolution",
    "box",
    "box_opacity",
)
_FACTORIES = ("separator", "pitch", "aligner")


def _take(values: dict[str, Any], names: tuple[str, ...]) -> dict[str, Any]:
    return {name: values.pop(name) for name in names if name in values}


def _done(values: dict[str, Any]) -> None:
    if values:
        raise TypeError(f"모르는 설정: {sorted(values)}")


def subtitle_look(**values: Any) -> SubtitleLook:
    extras = SubtitleExtras(**_take(values, _EXTRAS))
    look = SubtitleLook(**_take(values, _LOOK), extras=extras)
    _done(values)
    return look


def make_options(**values: Any) -> MakeOptions:
    factories = {
        name: values.pop(f"{name}_factory") for name in _FACTORIES if f"{name}_factory" in values
    }
    video = _take(values, _VIDEO)
    if "video_output" in values:
        video["output"] = values.pop("video_output")
    options = MakeOptions(
        sound=SoundOptions(**_take(values, _SOUND)),
        video=VideoOptions(**video, extras=SubtitleExtras(**_take(values, _EXTRAS))),
        factories=Factories(**factories),
        **_take(values, ("vocals_output", "video_renderer")),
    )
    _done(values)
    return options


def flat(options: MakeOptions, **others: Any) -> dict[str, Any]:
    """`make_options`에 넘긴 모양으로 되돌린다. 자막 추가 설정은 하나라도 정했을 때만 넣는다."""
    video, extras = options.video, options.video.extras
    values = {name: getattr(options.sound, name) for name in _SOUND}
    values |= {name: getattr(video, name) for name in _VIDEO} | {"video_output": video.output}
    if extras != SubtitleExtras():
        values |= {name: getattr(extras, name) for name in _EXTRAS}
    return values | {"vocals_output": options.vocals_output} | others


def without_models(options: MakeOptions, aligner: AlignerFactory) -> MakeOptions:
    """정렬 모델과 ffmpeg 없이 검사를 통과하게 한다."""
    factories = replace(options.factories, aligner=aligner)
    return replace(options, factories=factories, video_renderer=lambda *_args: None)
