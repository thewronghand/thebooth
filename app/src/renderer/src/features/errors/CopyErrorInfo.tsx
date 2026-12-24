import { IconAction } from '@/features/songs/IconAction'
import { useCopyErrorInfo } from './useCopyErrorInfo'

export function CopyErrorInfo({ dense = false }: { dense?: boolean }) {
  const { label, copied, copy } = useCopyErrorInfo()
  return <><IconAction label={label} icon={copied ? 'check' : 'copy'} dense={dense} quiet={!dense} onClick={copy} /><span role="status" className="sr-only">{copied ? label : ''}</span></>
}
