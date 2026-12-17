import { Button } from '@thewrong/ui'
import { DOWNLOAD_PROBLEMS, megabytes } from './library'
import type { LinkedTicket } from './native'
import { PhoneModal } from './PhoneModal'
import { useBackButton } from './useBackButton'

interface Props { linked: LinkedTicket | null; replacing: boolean; onAccept: (ticket: string) => void; onClose: () => void }

function Question({ hosts, size, replacing }: { hosts: readonly string[]; size: number; replacing: boolean }) {
  return <>
    <p>연습 파일({megabytes(size)})을 받아 곡 목록에 넣습니다. 직접 찍은 QR이 아니면 취소해 주세요.</p>
    <p className="text-slate-600 [overflow-wrap:anywhere]">PC 주소: {hosts.join(', ')}</p>
    {replacing && <p className="text-rose-700">지금 받고 있는 곡은 취소됩니다.</p>}
  </>
}

export function LinkedTicketModal({ linked, replacing, onAccept, onClose }: Props) {
  useBackButton(linked !== null, onClose)
  const ticket = linked && 'ticket' in linked ? linked : null
  return <PhoneModal isOpen={linked !== null} onClose={onClose} title={ticket ? '이 PC에서 곡을 받을까요?' : 'QR로 받지 못했습니다'}
    footer={<div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-4">
      <Button type="button" variant={ticket ? 'secondary' : 'primary'} onClick={onClose}>{ticket ? '취소' : '확인'}</Button>
      {ticket && <Button type="button" onClick={() => onAccept(ticket.ticket)}>받기</Button>}
    </div>}>
    <div className="flex flex-col gap-2 px-4 pb-5 text-sm break-keep text-slate-900">
      {ticket && <Question hosts={ticket.hosts} size={ticket.size} replacing={replacing} />}
      {linked && 'problem' in linked && <p role="alert">{DOWNLOAD_PROBLEMS[linked.problem]}</p>}
    </div>
  </PhoneModal>
}
