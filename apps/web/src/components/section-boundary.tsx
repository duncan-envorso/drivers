'use client';

import { Component, type ReactNode } from 'react';

/** Keeps one broken part of a page from taking down the rest of it. */
export class SectionBoundary extends Component<{ label: string; children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error) {
    console.error(`${this.props.label} crashed`, error);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="error" role="alert">
        {this.props.label} hit a problem and stopped.{' '}
        <button type="button" className="link" onClick={() => this.setState({ error: null })}>
          Try again
        </button>{' '}
        or{' '}
        <button type="button" className="link" onClick={() => window.location.reload()}>
          reload the page
        </button>
        .
      </div>
    );
  }
}
