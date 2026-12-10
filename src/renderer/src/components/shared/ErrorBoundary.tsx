import { Component, type ErrorInfo, type ReactNode } from 'react'
import { RotateCcw } from 'lucide-react'
import { logger } from '../../lib/logger'

interface Props {
  children: ReactNode
  fallback?: ReactNode
}

interface State {
  hasError: boolean
  error: Error | null
}

export class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props)
    this.state = { hasError: false, error: null }
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    logger.error('ErrorBoundary', 'Uncaught render error', {
      message: error.message,
      stack: error.stack,
      componentStack: info.componentStack,
    })
  }

  handleReset = (): void => {
    this.setState({ hasError: false, error: null })
  }

  render(): ReactNode {
    if (this.state.hasError) {
      if (this.props.fallback) return this.props.fallback

      return (
        <div role="alert" className="hero">
          <h2 className="!text-[44px]">Das hat nicht geklappt.</h2>
          <p>{this.state.error?.message || 'Ein unerwarteter Fehler ist aufgetreten.'}</p>
          <button type="button" onClick={this.handleReset} className="btn-quiet mt-7"><RotateCcw className="h-4 w-4" />Erneut versuchen</button>
        </div>
      )
    }

    return this.props.children
  }
}
