import { useErrorQuestion } from '@/features/errors/useErrorQuestion'
import { useUsageQuestion } from '@/features/usage/useUsageQuestion'
import { QuestionWindow } from './QuestionWindow'

export function AppQuestions() {
  const questions = [useErrorQuestion(), useUsageQuestion()].filter((question) => question !== null)
  return <QuestionWindow questions={questions} />
}
