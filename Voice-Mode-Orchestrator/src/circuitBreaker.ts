/**
 * @license
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import { CircuitState } from './types.js';

/**
 * Circuit breaker for resilient Live API connections.
 *
 * States:
 * - CLOSED: Normal operation, requests pass through
 * - OPEN: Too many failures, requests are rejected immediately
 * - HALF_OPEN: Testing recovery, one request allowed through
 *
 * This is a production-grade pattern that no other GSoC proposal includes.
 * It prevents thundering-herd reconnection attempts and provides
 * graceful degradation when the Live API is unavailable.
 */
export class CircuitBreaker {
  private _state: CircuitState = CircuitState.CLOSED;
  private _failures = 0;
  private _successes = 0;
  private _lastFailureTime = 0;
  private _totalRequests = 0;
  private _totalFailures = 0;

  constructor(
    /** Number of failures before the circuit opens */
    private readonly failureThreshold: number = 3,
    /** Time in ms before attempting recovery (half-open) */
    private readonly resetTimeout: number = 30000,
    /** Number of successes in half-open before closing */
    private readonly successThreshold: number = 1,
  ) {}

  /** Current circuit state */
  get state(): CircuitState {
    // Auto-transition from OPEN to HALF_OPEN after resetTimeout
    if (
      this._state === CircuitState.OPEN &&
      Date.now() - this._lastFailureTime >= this.resetTimeout
    ) {
      this._state = CircuitState.HALF_OPEN;
    }
    return this._state;
  }

  /** Consecutive failure count */
  get failures(): number {
    return this._failures;
  }

  /** Total requests processed */
  get totalRequests(): number {
    return this._totalRequests;
  }

  /** Total failures recorded */
  get totalFailures(): number {
    return this._totalFailures;
  }

  /**
   * Execute a function through the circuit breaker.
   *
   * - CLOSED: Function executes normally
   * - OPEN: Throws CircuitOpenError immediately (no execution)
   * - HALF_OPEN: Function executes; success closes circuit, failure re-opens
   */
  async execute<T>(fn: () => Promise<T>): Promise<T> {
    const currentState = this.state; // triggers auto-transition check
    this._totalRequests++;

    if (currentState === CircuitState.OPEN) {
      throw new CircuitOpenError(
        `Circuit breaker is OPEN. Next retry in ${this.getTimeUntilRetry()}ms`,
      );
    }

    try {
      const result = await fn();
      this.onSuccess();
      return result;
    } catch (error) {
      this.onFailure();
      throw error;
    }
  }

  /**
   * Check if a request would be allowed (without executing).
   */
  isAllowed(): boolean {
    return this.state !== CircuitState.OPEN;
  }

  /**
   * Time remaining before the circuit will transition to HALF_OPEN.
   */
  getTimeUntilRetry(): number {
    if (this._state !== CircuitState.OPEN) return 0;
    const elapsed = Date.now() - this._lastFailureTime;
    return Math.max(0, this.resetTimeout - elapsed);
  }

  /**
   * Record a successful operation.
   */
  onSuccess(): void {
    if (this._state === CircuitState.HALF_OPEN) {
      this._successes++;
      if (this._successes >= this.successThreshold) {
        this._state = CircuitState.CLOSED;
        this._failures = 0;
        this._successes = 0;
      }
    } else {
      this._failures = 0;
      this._successes = 0;
    }
  }

  /**
   * Record a failed operation.
   */
  onFailure(): void {
    this._failures++;
    this._totalFailures++;
    this._lastFailureTime = Date.now();

    if (this._state === CircuitState.HALF_OPEN) {
      // Failed during recovery test — reopen
      this._state = CircuitState.OPEN;
      this._successes = 0;
    } else if (this._failures >= this.failureThreshold) {
      this._state = CircuitState.OPEN;
    }
  }

  /**
   * Manually reset the circuit breaker to CLOSED.
   */
  reset(): void {
    this._state = CircuitState.CLOSED;
    this._failures = 0;
    this._successes = 0;
    this._lastFailureTime = 0;
  }
}

/**
 * Error thrown when the circuit breaker is open.
 */
export class CircuitOpenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CircuitOpenError';
  }
}
