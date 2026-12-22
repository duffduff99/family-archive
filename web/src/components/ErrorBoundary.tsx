import { TriangleAlert } from 'lucide-react';
import { Component, type ReactNode } from 'react';
import { Button } from './ui';

/**
 * Shows a message instead of a blank screen when drawing a page fails. Without this, React removes
 * the whole app from the page. Pass a `resetKey` that changes on navigation to recover by itself.
 */
export class ErrorBoundary extends Component<{ children: ReactNode; resetKey?: string }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidUpdate(prev: { resetKey?: string }) {
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div role="alert" className="flex h-full min-h-dvh flex-col items-center justify-center gap-4 p-6 text-center">
        <TriangleAlert className="size-10 text-faint" />
        <div>
          <p className="font-serif text-xl font-semibold">Something went wrong on this page</p>
          <p className="mt-1 max-w-md text-sm text-muted">Nothing you saved is lost. Reloading usually fixes it.</p>
          <p className="mt-3 max-w-md break-words font-mono text-xs text-faint">{this.state.error.message}</p>
        </div>
        <Button variant="primary" onClick={() => window.location.reload()}>
          Reload
        </Button>
      </div>
    );
  }
}
