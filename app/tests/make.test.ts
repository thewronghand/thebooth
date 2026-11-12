import { describe, expect, it } from 'vitest'
import type { MakeResult, Model } from '@/lib/api'
import { initialJobEventsState } from '@/lib/jobEvents'
import { cacheLabels, changeInput, changeLyricFile, clearInputOutputs, defaultOutputPaths, initialMakeForm, initialStageHistory, makeDisplayState, makeOutputPaths, makeRequest, makeStages, makeValidation, pathParts, recordMakeSnapshot, recordStage, stageDisplay, totalSemitones, transitionMakeEngine, type MakeSessionState } from '@/features/make/makeLogic'
import { snapshot } from './fixtures'

const models: Model[] = [
  { id: 'htdemucs', arch: 'test', purpose: 'vocal-separation', description: '', license: 'MIT', size: 1, installed: true, supported: true },
  { id: 'melband-roformer-karaoke', arch: 'test', purpose: 'vocal-separation', description: '', license: 'MIT', size: 1, installed: true, supported: true },
  { id: 'rmvpe', arch: 'test', purpose: 'pitch-extraction', description: '', license: 'MIT', size: 1, installed: false, supported: true }
]
const fixed = (path: string) => ({ mode: 'fixed' as const, path })

describe('만들기 요청', () => {
  it('꺼진 기능의 파일 경로는 null이고 기본 옵션을 사용한다', () => {
    const form = { ...initialMakeForm(), inputPath: '/music/input.wav', lyricsPath: '/tmp/text.txt', lyricsExtraPath: '/tmp/extra.txt', vocalsOverride: fixed('/tmp/vocal.mp3'), videoOverride: fixed('/tmp/video.mp4'), pitchExtractor: 'rmvpe' as const, guideLevelDb: 3 }
    expect(makeRequest(form)).toMatchObject({
      input_path: '/music/input.wav', output_path: '/music/input_MR.mp3', key: 0, gender: null,
      model_id: 'htdemucs', guide: false, guide_level_db: -6, pitch_extractor: 'fcpe',
      lyrics: null, lyrics_extra: null, video_output: null, vocals_output: null, mr_method: 'stems'
    })
  })
  it('가라오케 모델과 옵션을 조립하고 키는 전환량을 중복하지 않는다', () => {
    const form = { ...initialMakeForm(), inputPath: '/music/input.wav', karaoke: true, key: 2, gender: 'm2f' as const, guide: true, guideLevelDb: -10, pitchExtractor: 'rmvpe' as const, video: true, lyricsPath: '/tmp/text.txt', lyricsExtraPath: '/tmp/extra.txt', saveVocals: true, vocalsOverride: fixed('/tmp/vocal.mp3'), mrMethod: 'subtract' as const }
    expect(totalSemitones(form.key, form.gender)).toBe(7)
    expect(makeRequest(form)).toMatchObject({
      model_id: 'melband-roformer-karaoke', key: 2, gender: 'm2f', output_path: '/music/input_MR_+7.mp3',
      guide: true, guide_level_db: -10, pitch_extractor: 'rmvpe', lyrics: '/tmp/text.txt',
      lyrics_extra: '/tmp/extra.txt', video_output: '/music/input_가사.mp4', vocals_output: '/tmp/vocal.mp3', mr_method: 'subtract'
    })
  })
  it('사용자가 고른 경로는 요청에 사용하고 새 작업에서는 지운다', () => {
    const form = { ...initialMakeForm(), inputPath: '/music/other.flac', key: -2, outputOverride: fixed('/chosen/result.mp3'), video: true, videoOverride: fixed('/chosen/result.mp4') }
    expect(makeRequest(form)).toMatchObject({ output_path: '/chosen/result.mp3', video_output: '/chosen/result.mp4' })
    expect(clearInputOutputs(form)).toMatchObject({ inputPath: '', outputOverride: null, videoOverride: null, key: -2 })
  })
  it('키 합계와 설치 상태를 확인한다', () => {
    const base = { ...initialMakeForm(), inputPath: '/music/input.wav' }
    expect(makeValidation(base, models)).toBeNull()
    expect(makeValidation({ ...base, key: 8, gender: 'm2f' }, models)).toContain('-12')
    expect(makeValidation({ ...base, inputPath: '', key: 8, gender: 'm2f' }, models)).toContain('-12')
    expect(makeValidation({ ...base, guide: true, pitchExtractor: 'rmvpe' }, models)).toContain('RMVPE')
    expect(makeValidation({ ...base, video: true }, models)).toContain('가사 파일')
    expect(makeValidation({ ...base, saveVocals: true }, models)).toContain('보컬 저장')
  })
})

describe('출력 경로', () => {
  it('입력 폴더와 파일 이름 및 최종 반음을 사용한다', () => {
    expect(defaultOutputPaths('/music/demo.input.wav', 0)).toEqual({ mr: '/music/demo.input_MR.mp3', video: '/music/demo.input_가사.mp4', vocals: '/music/demo.input_보컬.mp3' })
    expect(defaultOutputPaths('/music/demo.wav', 2).mr).toBe('/music/demo_MR_+2.mp3')
    expect(defaultOutputPaths('C:\\music\\demo.flac', -2)).toEqual({ mr: 'C:\\music\\demo_MR_-2.mp3', video: 'C:\\music\\demo_가사.mp4', vocals: 'C:\\music\\demo_보컬.mp3' })
    expect(pathParts('C:\\music\\demo.flac')).toMatchObject({ folder: 'C:\\music\\', name: 'demo.flac', stem: 'demo' })
  })
  it('처음 입력하거나 같은 입력을 선택할 때 기존 선택을 그대로 둔다', () => {
    const form = { ...initialMakeForm(), lyricsPath: '/text/words.txt', lyricsExtraPath: '/text/extra.txt', outputOverride: fixed('/out/chosen.mp3') }
    const first = changeInput(form, '/music/first.wav')
    expect(first).toMatchObject({ inputPath: '/music/first.wav', lyricsPath: '/text/words.txt', lyricsExtraPath: '/text/extra.txt', outputOverride: fixed('/out/chosen.mp3'), inputChangedNotice: null })
    expect(changeInput(first, first.inputPath)).toBe(first)
  })
  it('새 입력에서는 선택한 출력 폴더와 확장자를 유지하고 가사 선택을 비운다', () => {
    const form = {
      ...initialMakeForm(), inputPath: '/music/first.wav', key: -3, gender: 'm2f' as const,
      outputOverride: fixed('/out/custom.MP3'), videoOverride: fixed('/videos/custom.MP4'), vocalsOverride: fixed('/voices/custom.flac'),
      lyricsPath: '/text/words.txt', lyricsExtraPath: '/text/extra.txt'
    }
    const changed = changeInput(form, '/different/second.flac')
    expect(changed).toMatchObject({
      inputPath: '/different/second.flac', inputChangedNotice: 'lyrics',
      outputOverride: { mode: 'folder', folder: '/out/', extension: '.MP3' },
      videoOverride: { mode: 'folder', folder: '/videos/', extension: '.MP4' },
      vocalsOverride: { mode: 'folder', folder: '/voices/', extension: '.flac' },
      lyricsPath: '', lyricsExtraPath: ''
    })
    expect(makeOutputPaths(changed)).toEqual({ mr: '/out/second_MR_+2.MP3', video: '/videos/second_가사.MP4', vocals: '/voices/second_보컬.flac' })
    expect(clearInputOutputs(changed).inputChangedNotice).toBeNull()
  })
  it('기본 출력은 새 입력 폴더에서 계산하며 Windows 출력 폴더도 유지한다', () => {
    const form = {
      ...initialMakeForm(), inputPath: 'C:\\old\\first.wav', video: true,
      videoOverride: fixed('D:\\video\\custom.mp4'), vocalsOverride: fixed('E:\\voice\\custom.mp3'), lyricsPath: 'C:\\old\\words.txt'
    }
    const changed = changeInput(form, 'C:\\new\\second.wav')
    expect(changed).toMatchObject({ outputOverride: null, lyricsPath: '', inputChangedNotice: 'lyrics' })
    expect(makeOutputPaths(changed)).toEqual({ mr: 'C:\\new\\second_MR.mp3', video: 'D:\\video\\second_가사.mp4', vocals: 'E:\\voice\\second_보컬.mp3' })
    expect(makeRequest(changed).output_path).toBe('C:\\new\\second_MR.mp3')
  })
  it('직접 선택한 경로는 고정하고 입력 변경 뒤에는 폴더에서 키에 맞는 이름을 만든다', () => {
    const form = { ...initialMakeForm(), inputPath: '/music/first.wav', key: 3, video: true, saveVocals: true,
      outputOverride: fixed('/out/chosen.MP3'), videoOverride: fixed('/video/chosen.MP4'), vocalsOverride: fixed('/voice/chosen.flac') }
    expect(makeOutputPaths({ ...form, key: 0, gender: 'm2f' })).toEqual({ mr: '/out/chosen.MP3', video: '/video/chosen.MP4', vocals: '/voice/chosen.flac' })
    const changed = changeInput(form, '/other/second.wav')
    expect(changed.inputChangedNotice).toBe('paths')
    expect(makeOutputPaths(changed)).toEqual({ mr: '/out/second_MR_+3.MP3', video: '/video/second_가사.MP4', vocals: '/voice/second_보컬.flac' })
    expect(makeOutputPaths({ ...changed, key: 0 })).toEqual({ mr: '/out/second_MR.MP3', video: '/video/second_가사.MP4', vocals: '/voice/second_보컬.flac' })
    expect(makeRequest({ ...changed, key: 0, gender: 'f2m' })).toMatchObject({ output_path: '/out/second_MR_-5.MP3', video_output: '/video/second_가사.MP4', vocals_output: '/voice/second_보컬.flac' })
    const reselected = { ...changed, outputOverride: fixed('/new/manual.mp3'), videoOverride: fixed('/new/manual.mp4'), vocalsOverride: fixed('/new/manual.flac') }
    expect(makeOutputPaths({ ...reselected, key: -2 })).toEqual({ mr: '/new/manual.mp3', video: '/new/manual.mp4', vocals: '/new/manual.flac' })
    const nextInput = changeInput(reselected, '/music/third.wav')
    expect(makeOutputPaths(nextInput)).toEqual({ mr: '/new/third_MR_+3.mp3', video: '/new/third_가사.mp4', vocals: '/new/third_보컬.flac' })
  })
  it('Windows에서 선택한 MR 폴더와 확장자를 보존하면서 반음 접미사를 갱신한다', () => {
    const form = { ...initialMakeForm(), inputPath: 'C:\\music\\first.wav', key: -2, outputOverride: fixed('D:\\output\\custom.MP3') }
    const changed = changeInput(form, 'C:\\new\\second.flac')
    expect(makeOutputPaths(changed).mr).toBe('D:\\output\\second_MR_-2.MP3')
    expect(makeOutputPaths({ ...changed, key: 0 }).mr).toBe('D:\\output\\second_MR.MP3')
    expect(makeOutputPaths({ ...changed, key: 0, gender: 'm2f' }).mr).toBe('D:\\output\\second_MR_+5.MP3')
  })
  it('비운 가사나 보조 파일이 있을 때만 함께 안내하고 파일을 다시 선택하면 안내를 지운다', () => {
    const initial = { ...initialMakeForm(), inputPath: '/music/first.wav' }
    for (const field of ['lyricsPath', 'lyricsExtraPath'] as const) {
      const changed = changeInput({ ...initial, [field]: '/text/chosen.txt' }, '/music/second.wav')
      expect(changed).toMatchObject({ inputChangedNotice: 'lyrics', lyricsPath: '', lyricsExtraPath: '' })
      expect(changeLyricFile(changed, field, '/text/next.txt').inputChangedNotice).toBeNull()
      expect(changeLyricFile(changed, field, '').inputChangedNotice).toBe('lyrics')
    }
    expect(changeInput(initial, '/music/second.wav').inputChangedNotice).toBe('paths')
  })
  it('가사 선택을 비운 뒤 음원을 연달아 바꿔도 안내를 유지한다', () => {
    const initial = { ...initialMakeForm(), inputPath: '/music/first.wav', lyricsExtraPath: '/text/extra.txt' }
    const second = changeInput(initial, '/music/second.wav')
    const third = changeInput(second, '/music/third.wav')
    expect(third.inputChangedNotice).toBe('lyrics')
    const selected = changeLyricFile(third, 'lyricsPath', '/text/new.txt')
    expect(selected.inputChangedNotice).toBeNull()
    expect(changeInput(selected, '/music/fourth.wav').inputChangedNotice).toBe('lyrics')
    expect(changeInput({ ...selected, lyricsPath: '' }, '/music/fourth.wav').inputChangedNotice).toBe('paths')
  })
})

describe('캐시 표시', () => {
  const result: MakeResult = {
    output: '/out/result.mp3', vocals_output: null, cache_hit: false, device: null, guide: false,
    note_count: 0, note_cache_hit: false, video_output: null, ass_output: null,
    alignment_cache_hit: false, ass_backup: null, subtitle_overflow_count: 0
  }
  it('선택하지 않은 기능만 미사용으로 표시한다', () => {
    expect(cacheLabels(result)).toEqual({ separation: '새로 처리', notes: '미사용', alignment: '미사용' })
    expect(cacheLabels({ ...result, note_cache_hit: true, alignment_cache_hit: true })).toEqual({ separation: '새로 처리', notes: '미사용', alignment: '미사용' })
  })
  it('사용한 기능의 캐시 적중 여부에 따라 새로 처리 또는 재사용으로 표시한다', () => {
    const used = { ...result, guide: true, video_output: '/out/result.mp4' }
    expect(cacheLabels(used)).toEqual({ separation: '새로 처리', notes: '새로 처리', alignment: '새로 처리' })
    expect(cacheLabels({ ...used, cache_hit: true, note_cache_hit: true, alignment_cache_hit: true })).toEqual({ separation: '재사용', notes: '재사용', alignment: '재사용' })
  })
})

describe('작업 단계와 화면 상태', () => {
  it('선택한 기능에 필요한 단계만 순서대로 보인다', () => {
    expect(makeStages(false, false)).toEqual(['load', 'separate', 'write'])
    expect(makeStages(true, true)).toEqual(['load', 'separate', 'pitch', 'write', 'align', 'render'])
  })
  it('저장이 먼저 나와도 미래의 영상 단계를 완료로 표시하지 않는다', () => {
    const stages = makeStages(true, true)
    let history = recordStage(initialStageHistory, 'separate', stages)
    history = recordStage(history, 'write', stages)
    expect(stageDisplay('separate', 'write', 'running', history, stages)).toBe('done')
    expect(stageDisplay('align', 'write', 'running', history, stages)).toBe('pending')
    expect(stageDisplay('write', 'write', 'running', history, stages)).toBe('current')
    history = recordStage(history, 'align', stages)
    expect(stageDisplay('write', 'align', 'running', history, stages)).toBe('done')
    expect(stageDisplay('render', 'align', 'running', history, stages)).toBe('pending')
    expect(stageDisplay('align', 'render', 'running', initialStageHistory, stages)).toBe('done')
    expect(stageDisplay('write', 'align', 'running', initialStageHistory, stages)).toBe('done')
    expect(stageDisplay('write', 'render', 'running', initialStageHistory, stages)).toBe('done')
    history = recordStage(history, 'write', stages)
    expect(stageDisplay('align', 'write', 'running', history, stages)).toBe('done')
    expect(stageDisplay('write', 'write', 'running', history, stages)).toBe('current')
    expect(stageDisplay('render', 'write', 'running', history, stages)).toBe('pending')
    expect(stageDisplay('render', 'render', 'done', history, stages)).toBe('done')
  })
  it('영상만 선택하고 정렬을 거친 뒤 저장이 다시 나와도 정렬 완료를 유지한다', () => {
    const stages = makeStages(false, true)
    expect(stages).toEqual(['load', 'separate', 'write', 'align', 'render'])
    let history = recordStage(initialStageHistory, 'write', stages)
    history = recordStage(history, 'write', stages) // 첫 저장을 나갈 때의 진행 이벤트
    expect(stageDisplay('align', 'write', 'running', history, stages)).toBe('pending')
    history = recordStage(history, 'align', stages)
    history = recordStage(history, 'align', stages) // 정렬을 나갈 때의 진행 이벤트
    history = recordStage(history, 'write', stages)
    expect(stageDisplay('align', 'write', 'running', history, stages)).toBe('done')
    expect(stageDisplay('render', 'write', 'running', history, stages)).toBe('pending')
  })
  it('분리 캐시가 적중해 분리 이벤트 없이 저장에 도달하면 앞 단계를 완료로 표시한다', () => {
    const stages = makeStages(false, true)
    const loaded = recordStage(initialStageHistory, 'load', stages)
    const writing = recordStage(loaded, 'write', stages)
    expect(stageDisplay('separate', 'write', 'running', writing, stages)).toBe('done')
    expect(stageDisplay('align', 'write', 'running', writing, stages)).toBe('pending')
  })
  it('정렬 캐시가 적중해도 저장 → 정렬 → 저장 → 렌더 순서로 처리한다', () => {
    const stages = makeStages(false, true)
    let history = recordStage(initialStageHistory, 'write', stages)
    expect(stageDisplay('align', 'write', 'running', history, stages)).toBe('pending')
    history = recordStage(history, 'write', stages)
    history = recordStage(history, 'write', stages)
    expect(stageDisplay('align', 'write', 'running', history, stages)).toBe('pending')
    history = recordStage(history, 'align', stages)
    expect(stageDisplay('align', 'align', 'running', history, stages)).toBe('current')
    history = recordStage(history, 'write', stages)
    expect(stageDisplay('align', 'write', 'running', history, stages)).toBe('done')
    expect(stageDisplay('render', 'write', 'running', history, stages)).toBe('pending')
    history = recordStage(history, 'render', stages)
    expect(stageDisplay('align', 'render', 'running', history, stages)).toBe('done')
  })
  it('저장 중 연결된 스냅샷 하나만으로는 두 저장 중 어느 쪽인지 단정하지 않는다', () => {
    const stages = makeStages(false, true)
    let history = recordStage(initialStageHistory, 'write', stages)
    history = recordStage(history, 'write', stages)
    expect(stageDisplay('align', 'write', 'running', history, stages)).toBe('pending')
    history = recordStage(history, 'render', stages)
    expect(stageDisplay('align', 'render', 'running', history, stages)).toBe('done')
  })
  it('작업과 연결 오류에 맞는 화면을 고른다', () => {
    expect(makeDisplayState(null, initialJobEventsState)).toBe('form')
    expect(makeDisplayState('job-1', initialJobEventsState)).toBe('connecting')
    expect(makeDisplayState('job-1', { ...initialJobEventsState, error: '오류' })).toBe('connection-error')
    for (const status of ['queued', 'running', 'done', 'failed', 'cancelled'] as const) {
      expect(makeDisplayState('job-1', { ...initialJobEventsState, snapshot: snapshot({ status }) })).toBe(status)
    }
  })
  it('진행 중 엔진이 바뀌면 이전 작업을 버리고 진행 상황 상실을 유지한다', () => {
    const session: MakeSessionState = { engineKey: 'old', job: { id: 'job-1', guide: true, video: false, startedAt: 0 }, lastStatus: 'running', result: null, lost: false, history: recordStage(initialStageHistory, 'load', makeStages(true, false)) }
    expect(transitionMakeEngine(session, 'old')).toBe(session)
    const starting = transitionMakeEngine(session, null)
    expect(starting).toEqual({ engineKey: null, job: null, lastStatus: null, result: null, lost: true, history: initialStageHistory })
    expect(transitionMakeEngine(starting, 'new')).toMatchObject({ job: null, lost: true })
    expect(transitionMakeEngine({ ...session, lastStatus: 'queued' }, null).lost).toBe(true)
    expect(transitionMakeEngine({ ...session, lastStatus: null }, null).lost).toBe(true)
    expect(transitionMakeEngine({ ...session, job: null, lastStatus: null }, null).lost).toBe(false)
  })
  it.each(['done', 'failed', 'cancelled'] as const)('종료 결과 %s는 엔진이 다시 시작해도 보존한다', (status) => {
    const result = snapshot({ status })
    const session: MakeSessionState = { engineKey: 'old', job: { id: 'job-1', guide: false, video: true, startedAt: 0 }, lastStatus: 'running', result: null, lost: false, history: initialStageHistory }
    expect(recordMakeSnapshot(session, snapshot({ id: 'other', status }))).toBe(session)
    const completed = recordMakeSnapshot(session, result)
    expect(completed.result).toBe(result)
    expect(completed.lastStatus).toBe(status)
    const starting = transitionMakeEngine(completed, null)
    expect(starting).toMatchObject({ engineKey: null, job: null, result, lost: false })
    expect(transitionMakeEngine(starting, 'new')).toMatchObject({ engineKey: 'new', job: null, result, lost: false })
  })
})
