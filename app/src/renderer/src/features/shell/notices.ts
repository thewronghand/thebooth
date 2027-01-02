import { NOT_BOOTH_FILE_MESSAGE } from '@shared/ipc'
import { projectFileName } from '@/features/editor/projectSave'

export const ENGINE_NOT_READY = '처리 엔진이 준비되면 프로젝트를 만들거나 열 수 있습니다.'
export const MIGRATING = '이전 곡을 옮기는 중이라 지금은 할 수 없어요. 옮기기가 끝난 뒤 다시 시도해 주세요.'
export const MIGRATING_OPEN = '이전 곡을 옮기는 중이에요. 옮기기가 끝나면 파일을 엽니다.'
export const FOLDER_SETUP_FIRST = '먼저 저장 폴더를 정해 주세요. [이 위치로 시작]을 누른 뒤에 할 수 있어요.'
export const FOLDER_SETUP_QUEUED = '먼저 저장 폴더를 정해 주세요. 폴더를 정하면 파일을 엽니다.'
export const FOLDER_SETUP_RESUME = '먼저 저장 폴더를 정해 주세요. 폴더를 정하면 놓은 음원으로 새 프로젝트를 만듭니다.'
export const FOLDER_SETUP_QUEUED_WITH_SOURCE = '먼저 저장 폴더를 정해 주세요. 폴더를 정하면 파일을 엽니다. 함께 놓은 음원은 쓰지 않으니 필요하면 다시 놓아 주세요.'
export const MODEL_SETUP_FIRST = '[시작하기]를 누른 뒤에 할 수 있어요.'
export const MODEL_SETUP_QUEUED = '[시작하기]를 누르면 파일을 엽니다.'
export const MODEL_SETUP_RESUME = '[시작하기]를 누르면 놓은 음원으로 새 프로젝트를 만듭니다.'
export const SETUP_FIRST = { setup: FOLDER_SETUP_FIRST, models: MODEL_SETUP_FIRST }
export const SETUP_QUEUED = { setup: FOLDER_SETUP_QUEUED, models: MODEL_SETUP_QUEUED }
export const RUNTIME_PENDING_OPEN = '실행 환경이 준비되면 파일을 엽니다.'
export const RUNTIME_PENDING_NEW = '실행 환경이 준비되면 다시 시도해 주세요.'
export const PROJECT_SAVING = '프로젝트를 저장하는 중이라 지금은 이동할 수 없어요. 저장이 끝난 뒤 다시 시도해 주세요.'
export const LEAVE_FAILED = '닫기 확인 중 문제가 생겼어요. 다시 시도해 주세요.'

export function droppedSourceNotice(path: string): string {
  return `다른 파일을 열어서 끌어다 놓은 음원(${projectFileName(path)})은 쓰지 않았어요. 필요하면 다시 놓아 주세요.`
}

export function openDialogFailure(reason: unknown): string {
  return reason instanceof Error && reason.message.includes(NOT_BOOTH_FILE_MESSAGE)
    ? '.booth 프로젝트 파일만 열 수 있습니다. 프로젝트 파일을 골라 주세요.'
    : '열기 대화상자를 띄우지 못했습니다. 다시 시도해 주세요.'
}
