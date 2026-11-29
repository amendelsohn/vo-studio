import React from 'react';
import { useStore, type Mode } from './store';

/**
 * Catches a render error in one mode so the rest of the editor keeps working.
 * The crashed mode is remembered for this browser session, so a reload opens
 * somewhere else instead of crashing again.
 */
export class ModeBoundary extends React.Component<{ mode: Mode; children: React.ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error) {
    sessionStorage.setItem('vo-studio.crashed', this.props.mode);
    console.error(error);
  }

  componentDidUpdate(prev: { mode: Mode }) {
    if (prev.mode !== this.props.mode && this.state.error) this.setState({ error: null });
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="empty" style={{ textAlign: 'left', maxWidth: 760, margin: '40px auto' }}>
        <h2 style={{ color: 'var(--bad-ink)' }}>The {this.props.mode} tab hit an error</h2>
        <p>Your work is saved up to the last change (see the top bar). Other tabs still work.</p>
        <pre style={{ whiteSpace: 'pre-wrap', fontSize: 12, color: 'var(--dim)' }}>{String(this.state.error.stack ?? this.state.error)}</pre>
        <div className="row">
          <button onClick={() => this.setState({ error: null })}>Try again</button>
          <button onClick={() => useStore.getState().setMode('script')}>Go to Script</button>
        </div>
      </div>
    );
  }
}
