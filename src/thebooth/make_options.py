"""만들기(`pipeline.make`) 설정. 검사와 실행이 같은 객체를 쓴다."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING, Literal

from thebooth.audio import Audio
from thebooth.stems import MrMethod, Stems
from thebooth.subtitle_look import SubtitleExtras
from thebooth.video_options import DEFAULT_RESOLUTION, Background, Resolution

if TYPE_CHECKING:
    from thebooth.align import Aligner
    from thebooth.pitch import PitchExtractor

DEFAULT_MODEL_ID = "htdemucs"
GUIDE_LEVEL_MIN_DB = -30.0
GUIDE_LEVEL_MAX_DB = 6.0
GUIDE_LEVEL_DEFAULT_DB = -6.0

# 테스트에서 실제 모델 대신 끼울 수 있도록 분리 함수를 주입 가능하게 둔다
Separator = Callable[[Audio], Stems]
type SeparatorFactory = Callable[[], tuple[Separator, str]]
type PitchFactory = Callable[[], tuple[PitchExtractor, str]]
type AlignerFactory = Callable[[], tuple[Aligner, str]]
# (자막, 소리, 출력)을 받아 렌더 전체를 대신하는 함수
type VideoRenderer = Callable[[Path | None, Path, Path], None]


@dataclass(frozen=True)
class Factories:
    """모델을 대신 만드는 함수. 비우면 설치된 모델을 쓴다."""

    separator: SeparatorFactory | None = None
    pitch: PitchFactory | None = None
    aligner: AlignerFactory | None = None


@dataclass(frozen=True)
class SoundOptions:
    """분리와 멜로디 가이드 설정."""

    mr_method: MrMethod = "stems"
    model_id: str = DEFAULT_MODEL_ID
    guide: bool = False
    guide_level_db: float = GUIDE_LEVEL_DEFAULT_DB
    pitch_extractor: Literal["fcpe", "rmvpe"] = "fcpe"


@dataclass(frozen=True)
class VideoOptions:
    """가사 영상 설정. `output`이 없으면 영상을 만들지 않는다."""

    output: Path | None = None
    lyrics: Path | None = None
    lyrics_extra: Path | None = None
    lyrics_lang: str = "ja"
    background: Path | None = None
    video_background: Background | None = None
    resolution: Resolution = DEFAULT_RESOLUTION
    # None이면 단색이 아닌 배경에만 박스를 그린다
    box: bool | None = None
    box_opacity: int = 60
    extras: SubtitleExtras = SubtitleExtras()

    @property
    def ass_output(self) -> Path | None:
        return self.output.with_suffix(".ass") if self.output is not None else None

    @property
    def chosen_background(self) -> Background | None:
        return self.video_background or ("image" if self.background else None)


@dataclass(frozen=True)
class MakeOptions:
    vocals_output: Path | None = None
    sound: SoundOptions = SoundOptions()
    video: VideoOptions = VideoOptions()
    factories: Factories = Factories()
    video_renderer: VideoRenderer | None = None


DEFAULT_MAKE = MakeOptions()
