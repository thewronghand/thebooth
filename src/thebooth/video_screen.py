"""MP4 하나가 그리는 화면. 가로 화면과 폰을 세운 화면 중 이번 MP4의 방향에 맞는 것을 고른다."""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path

from thebooth.export_plan import Screen, portrait_look
from thebooth.portrait import PortraitScreen
from thebooth.prepared_job import PreparedJob
from thebooth.screen_layout import MediaSlot, ScreenLayout
from thebooth.slot_media import SlotFiles
from thebooth.subtitle_look import SubtitleLook
from thebooth.tone import Shade
from thebooth.video_options import Backdrop, Inset, Resolution, SlotLayer
from thebooth.visualizer.common import Scene, Slots, VisualizerStyle
from thebooth.visualizer.payload import PANEL_COLORS, LayerBox, media_boxes, tracker_boxes


@dataclass(frozen=True)
class VideoScreen:
    layout: ScreenLayout
    shade: Shade
    visualizer: Slots | None
    # 칸에 넣은 사진과 영상. 가로 화면에는 트래커 뒤에 까는 파일만 있다
    files: SlotFiles
    boxes: Mapping[MediaSlot, LayerBox]
    # 폰을 세운 화면으로 만들 때만 있다
    portrait: PortraitScreen | None = None

    def scene(self, screen: Screen) -> Scene | None:
        """그릴 비주얼라이저. 모든 칸을 끄거나 파일로 채웠으면 없다."""
        scene = screen.scene if self.portrait is None else screen.portrait_scene
        return scene if scene is not None and scene.slots.used else None

    def look(self, landscape: SubtitleLook, screen: Screen) -> SubtitleLook:
        """가로 화면의 자막 모양(`landscape`)을 이 화면에 맞춘 것."""
        if self.portrait is None:
            return landscape
        return portrait_look(landscape, self.portrait, screen.portrait_scene)

    def backdrop(
        self,
        resolution: Resolution,
        style: VisualizerStyle,
        *,
        image: Path | None,
        source_video: Path | None,
        slots: tuple[SlotLayer, ...],
    ) -> Backdrop:
        split = self.layout.split
        canvas = PANEL_COLORS[style][self.shade.first]
        return Backdrop(
            resolution,
            image=image,
            source_video=source_video,
            inset=Inset(split.picture, canvas, split.closeup, split.gray_contrast)
            if split is not None and split.picture is not None
            else None,
            slots=slots,
            upright=canvas if self.portrait is not None else None,
        )


def video_screen(prepared: PreparedJob) -> VideoScreen:
    if prepared.upright_video:
        portrait = prepared.portrait
        assert portrait is not None
        return VideoScreen(
            portrait.layout,
            portrait.shade,
            portrait.visualizer,
            portrait.media,
            media_boxes(portrait.layout, portrait.media),
            portrait,
        )
    return VideoScreen(
        prepared.layout,
        prepared.shade,
        prepared.visualizer,
        prepared.backdrops,
        tracker_boxes(prepared.layout),
    )
