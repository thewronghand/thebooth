"""앱이 받는 JSON 응답의 모양.

앱의 타입(`app/src/renderer/src/lib/apiTypes.ts`)은 여기서 만든다(`scripts/api_types.py`).
테스트는 서버의 모든 JSON 응답을 여기 적은 모양과 비교한다(`tests/contract_check.py`).
"""

from __future__ import annotations

from thebooth.server.contract.common import Ok
from thebooth.server.contract.editor import (
    FlattenedNotes,
    LyricsEditorState,
    LyricsText,
    ParsedLyrics,
    PlaybackKeys,
    PreviewPeak,
    PreviewSubtitles,
    PreviewVideoReady,
    SavedTiming,
    SongNotes,
    Timing,
    Waveform,
    WaveformRange,
)
from thebooth.server.contract.engine import DeletedModel, FolderProbe, Fonts, Health, Model
from thebooth.server.contract.jobs import (
    ExportEstimate,
    JobSnapshot,
    JobStarted,
    RecordedPitch,
    Tastes,
    TasteStarted,
)
from thebooth.server.contract.songs import (
    DeletedSong,
    OpenProjectResult,
    ProjectPath,
    RecentProject,
    Song,
    SongSummary,
    UnreadableSong,
)
from thebooth.visualizer.payload import VisualizerFrameSpec, VisualizerRequests, VisualizerScene

# 성공(2xx) 응답. 키는 "메서드 경로"다.
RESPONSES: dict[str, object] = {
    "GET /health": Health,
    "POST /shutdown": Ok,
    "GET /models": list[Model],
    "POST /models/{model_id}/pull": JobStarted,
    "DELETE /models/{model_id}": DeletedModel,
    "GET /fonts": Fonts,
    "GET /jobs": list[JobSnapshot],
    "GET /jobs/{job_id}": JobSnapshot,
    "GET /jobs/{job_id}/events": JobSnapshot,
    "POST /jobs/{job_id}/cancel": Ok,
    "GET /songs": list[SongSummary | UnreadableSong],
    "POST /songs": Song,
    "GET /songs/{song_id}": Song,
    "PATCH /songs/{song_id}": Song,
    "DELETE /songs/{song_id}": DeletedSong,
    "PUT /songs/{song_id}/source": Song,
    "PUT /songs/{song_id}/background": Song,
    "DELETE /songs/{song_id}/background": Song,
    "PUT /songs/{song_id}/slots/{slot}": Song,
    "DELETE /songs/{song_id}/slots/{slot}": Song,
    "PUT /songs/{song_id}/lyrics": Song,
    "DELETE /songs/{song_id}/lyrics": Song,
    "GET /songs/{song_id}/lyrics/editor": LyricsEditorState,
    "PUT /songs/{song_id}/lyrics/editor": Song,
    "POST /lyrics/parse": ParsedLyrics,
    "POST /lyrics/read": LyricsText,
    "GET /songs/{song_id}/timing": Timing,
    "PUT /songs/{song_id}/timing": SavedTiming,
    "POST /projects/save": Song,
    "POST /projects/open": OpenProjectResult,
    "GET /projects/recent": list[RecentProject],
    "POST /projects/recent/remove": list[RecentProject],
    "GET /projects/legacy": list[SongSummary],
    "POST /projects/migrate": ProjectPath,
    "POST /fs/probe": FolderProbe,
    "POST /songs/{song_id}/prepare": JobStarted,
    "POST /songs/{song_id}/make": JobStarted,
    "POST /songs/{song_id}/export": JobStarted,
    "POST /songs/{song_id}/export/estimate": ExportEstimate,
    "GET /songs/{song_id}/waveform": WaveformRange | Waveform,
    "GET /songs/{song_id}/notes": SongNotes,
    "PUT /songs/{song_id}/notes": SongNotes,
    "POST /songs/{song_id}/notes/flatten": FlattenedNotes,
    "GET /songs/{song_id}/preview/peak": PreviewPeak,
    "GET /songs/{song_id}/playback/keys": PlaybackKeys,
    "POST /songs/{song_id}/preview/subtitles": PreviewSubtitles,
    "POST /songs/{song_id}/preview/video": PreviewVideoReady | JobStarted,
    "GET /songs/{song_id}/visualizer": VisualizerScene,
    "GET /visualizer/requests": VisualizerRequests,
    "GET /visualizer/requests/{request_id}": VisualizerFrameSpec,
    "POST /visualizer/requests/{request_id}/frames": Ok,
    "POST /visualizer/requests/{request_id}/fail": Ok,
    "POST /songs/{song_id}/taste": TasteStarted,
    "GET /songs/{song_id}/taste": Tastes,
    "POST /songs/{song_id}/recordings/{recording_id}/analyze": JobStarted,
    "GET /songs/{song_id}/recordings/{recording_id}/pitch": RecordedPitch,
    "POST /songs/{song_id}/recordings/{recording_id}/export": JobStarted,
}

# 소리·그림·글꼴처럼 JSON이 아닌 응답
FILES = frozenset(
    {
        "GET /fonts/{key}",
        "GET /songs/{song_id}/audio",
        "GET /songs/{song_id}/preview/background",
        "GET /songs/{song_id}/preview/slots/{slot}",
        "GET /songs/{song_id}/preview/video",
        "POST /songs/{song_id}/preview/key",
        "GET /songs/{song_id}/taste/source",
        "GET /songs/{song_id}/taste/{taste_id}/audio",
        "GET /songs/{song_id}/recordings/{recording_id}/sound",
    }
)
