import { Component, type ReactNode } from 'react'

interface Props {
  children: ReactNode
  fallback: (retry: () => void) => ReactNode
  onCrash?: () => void
}

export class ErrorBoundary extends Component<Props, { crashed: boolean }> {
  state = { crashed: false }

  static getDerivedStateFromError(): { crashed: boolean } { return { crashed: true } }

  componentDidCatch(): void { this.props.onCrash?.() }

  private readonly retry = () => { this.setState({ crashed: false }) }

  render(): ReactNode { return this.state.crashed ? this.props.fallback(this.retry) : this.props.children }
}
