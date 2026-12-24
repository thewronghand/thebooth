import { dismissActionToast, isActionToastActive, showActionToast } from '@thewrong/ui'

type ToastArgs = Parameters<typeof showActionToast>[0]

let activeOwner: symbol | null = null

export function showOwnedToast(args: ToastArgs): symbol {
  const owner = Symbol('action-toast')
  activeOwner = owner
  showActionToast({ ...args, actions: args.actions.map((action) => ({ ...action, onClick: (value: string) => { if (activeOwner === owner) activeOwner = null; action.onClick(value) } })) })
  return owner
}

export function toastState(owner: symbol): 'shown' | 'closed' | 'replaced' {
  if (activeOwner !== owner) return 'replaced'
  return isActionToastActive() ? 'shown' : 'closed'
}

export function isToastBusy(): boolean {
  return isActionToastActive()
}

export function dismissOwnedToast(owner: symbol | null): void {
  if (owner === null || activeOwner !== owner) return
  activeOwner = null
  if (isActionToastActive()) dismissActionToast()
}
