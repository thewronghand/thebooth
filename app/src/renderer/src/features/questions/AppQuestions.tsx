import { useErrorQuestion } from '@/features/errors/useErrorQuestion'
import { QuestionWindow } from './QuestionWindow'

export function AppQuestions() {
  const questions = [useErrorQuestion()].filter((question) => question !== null)
  return <QuestionWindow questions={questions} />
}
