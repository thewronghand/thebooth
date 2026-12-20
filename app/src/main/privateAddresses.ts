import type { NetworkInterfaceInfo } from 'node:os'

type Interfaces = NodeJS.Dict<NetworkInterfaceInfo[]>

const MAX_ADDRESSES = 6
const VIRTUAL = /^(utun|tun|tap|ppp|ipsec|wg|zt|bridge|vmnet|vmenet|vnic|docker|br-|veth|virbr|vboxnet|feth)|vethernet|virtual|vmware|hyper-v|wsl|tailscale|zerotier|wireguard|openvpn|vpn/i

export function isPrivateIPv4(address: string): boolean {
  const [first, second] = address.split('.').map(Number)
  return first === 10 || (first === 172 && second >= 16 && second <= 31) || (first === 192 && second === 168)
}

function candidates(interfaces: Interfaces): { address: string; virtual: boolean }[] {
  const found = Object.entries(interfaces).flatMap(([name, infos]) => (infos ?? [])
    .filter((info) => info.family === 'IPv4' && !info.internal && isPrivateIPv4(info.address))
    .map((info) => ({ address: info.address, virtual: VIRTUAL.test(name) })))
  const ordered = [...found.filter((item) => !item.virtual), ...found.filter((item) => item.virtual)]
  return ordered.filter((item, index) => ordered.findIndex((other) => other.address === item.address) === index)
}

export function privateAddresses(interfaces: Interfaces): string[] {
  return candidates(interfaces).map((item) => item.address).slice(0, MAX_ADDRESSES)
}

export function physicalPrivateAddresses(interfaces: Interfaces): string[] {
  const found = candidates(interfaces)
  const physical = found.filter((item) => !item.virtual)
  return (physical.length ? physical : found.slice(0, 1)).map((item) => item.address).slice(0, MAX_ADDRESSES)
}
