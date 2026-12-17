export const dropQuestion = (question: string, action: string) => ({ title: '녹음 버리기', message: `내보내지 않은 녹음을 버리고 ${question}`, action })
export const LEAVE_QUESTION = dropQuestion('곡 목록으로 돌아갈까요?', '버리고 나가기')
