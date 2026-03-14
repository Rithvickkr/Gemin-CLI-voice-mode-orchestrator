/**
 * @license
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import type { TranscriptSegment } from './types.js';

/**
 * Two-tier transcript manager: partial (streaming) and committed (final).
 *
 * Design:
 * - Partial segments are mutable — updated in-place as audio streams in
 * - On turn completion, partials are committed (frozen)
 * - On barge-in, the partial is committed with wasInterrupted=true and
 *   a ✂ marker appended to indicate truncation
 * - Full transcript is queryable for SessionBridge sync-back
 */
export class TranscriptManager {
  private _committed: TranscriptSegment[] = [];
  private _partial: TranscriptSegment | null = null;

  /** Get all committed segments */
  get committed(): readonly TranscriptSegment[] {
    return this._committed;
  }

  /** Get the current partial segment, if any */
  get partial(): TranscriptSegment | null {
    return this._partial ? { ...this._partial } : null;
  }

  /** Get full transcript (committed + current partial) */
  get full(): readonly TranscriptSegment[] {
    if (this._partial) {
      return [...this._committed, { ...this._partial }];
    }
    return [...this._committed];
  }

  /** Total number of committed segments */
  get length(): number {
    return this._committed.length;
  }

  /** Number of completed turns (user+model pairs) */
  get turnCount(): number {
    let turns = 0;
    let lastRole: string | null = null;
    for (const seg of this._committed) {
      if (seg.role === 'model' && lastRole === 'user') {
        turns++;
      }
      lastRole = seg.role;
    }
    return turns;
  }

  /** Number of interrupted segments */
  get interruptionCount(): number {
    return this._committed.filter((s) => s.wasInterrupted).length;
  }

  /**
   * Start a new partial segment (user starts speaking or model starts responding).
   */
  startPartial(role: 'user' | 'model'): void {
    // Commit any existing partial first
    if (this._partial) {
      this.commitPartial();
    }
    this._partial = {
      role,
      text: '',
      timestamp: Date.now(),
      isPartial: true,
      wasInterrupted: false,
    };
  }

  /**
   * Append text to the current partial segment.
   * If no partial exists, creates one.
   */
  appendToPartial(text: string, role?: 'user' | 'model'): void {
    if (!this._partial) {
      this.startPartial(role ?? 'user');
    }
    this._partial!.text += text;
  }

  /**
   * Update the entire partial text (for cases where the API
   * sends complete transcripts rather than deltas).
   */
  updatePartial(text: string): void {
    if (this._partial) {
      this._partial.text = text;
    }
  }

  /**
   * Commit the current partial as a completed segment.
   */
  commitPartial(): TranscriptSegment | null {
    if (!this._partial) return null;
    const committed: TranscriptSegment = {
      ...this._partial,
      isPartial: false,
    };
    this._committed.push(committed);
    this._partial = null;
    return committed;
  }

  /**
   * Commit the current partial as interrupted (barge-in).
   * Appends ✂ marker to indicate truncation.
   */
  commitAsInterrupted(): TranscriptSegment | null {
    if (!this._partial) return null;
    const committed: TranscriptSegment = {
      ...this._partial,
      text: this._partial.text + ' ✂',
      isPartial: false,
      wasInterrupted: true,
    };
    this._committed.push(committed);
    this._partial = null;
    return committed;
  }

  /**
   * Discard the current partial without committing.
   */
  discardPartial(): void {
    this._partial = null;
  }

  /**
   * Add a pre-built segment directly to committed history.
   * Useful for tool execution summaries.
   */
  addCommitted(segment: Omit<TranscriptSegment, 'isPartial'>): void {
    this._committed.push({
      ...segment,
      isPartial: false,
    });
  }

  /**
   * Get the last N committed segments.
   */
  getRecent(count: number): TranscriptSegment[] {
    return this._committed.slice(-count);
  }

  /**
   * Generate a condensed text summary of the transcript.
   * Used by SessionBridge to sync back to text mode.
   */
  toSummary(maxSegments: number = 20): string {
    const segments = this._committed.slice(-maxSegments);
    return segments
      .map((s) => {
        const prefix = s.role === 'user' ? 'User' : 'Assistant';
        const suffix = s.wasInterrupted ? ' (interrupted)' : '';
        return `${prefix}: ${s.text}${suffix}`;
      })
      .join('\n');
  }

  /**
   * Reset the transcript manager.
   */
  reset(): void {
    this._committed = [];
    this._partial = null;
  }
}
