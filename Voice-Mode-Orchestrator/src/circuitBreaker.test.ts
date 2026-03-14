/**
 * @license
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { CircuitBreaker, CircuitOpenError } from './circuitBreaker.js';
import { CircuitState } from './types.js';

describe('CircuitBreaker', () => {
  let cb: CircuitBreaker;

  beforeEach(() => {
    cb = new CircuitBreaker(3, 1000, 1); // 3 failures, 1s reset, 1 success to close
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('initial state', () => {
    it('starts CLOSED', () => {
      expect(cb.state).toBe(CircuitState.CLOSED);
    });

    it('starts with 0 failures', () => {
      expect(cb.failures).toBe(0);
    });

    it('isAllowed returns true', () => {
      expect(cb.isAllowed()).toBe(true);
    });
  });

  describe('CLOSED state', () => {
    it('executes functions normally', async () => {
      const result = await cb.execute(async () => 42);
      expect(result).toBe(42);
    });

    it('resets failure count on success', async () => {
      cb.onFailure();
      cb.onFailure();
      await cb.execute(async () => 'ok');
      expect(cb.failures).toBe(0);
    });

    it('opens after threshold failures', () => {
      cb.onFailure();
      cb.onFailure();
      cb.onFailure();
      expect(cb.state).toBe(CircuitState.OPEN);
    });

    it('does not open below threshold', () => {
      cb.onFailure();
      cb.onFailure();
      expect(cb.state).toBe(CircuitState.CLOSED);
    });

    it('tracks total failures', () => {
      cb.onFailure();
      cb.onSuccess();
      cb.onFailure();
      expect(cb.totalFailures).toBe(2);
    });
  });

  describe('OPEN state', () => {
    beforeEach(() => {
      cb.onFailure();
      cb.onFailure();
      cb.onFailure();
    });

    it('rejects requests immediately', async () => {
      await expect(cb.execute(async () => 'nope')).rejects.toThrow(CircuitOpenError);
    });

    it('isAllowed returns false', () => {
      expect(cb.isAllowed()).toBe(false);
    });

    it('provides time until retry', () => {
      const timeUntil = cb.getTimeUntilRetry();
      expect(timeUntil).toBeGreaterThan(0);
      expect(timeUntil).toBeLessThanOrEqual(1000);
    });

    it('transitions to HALF_OPEN after resetTimeout', () => {
      vi.advanceTimersByTime(1001);
      expect(cb.state).toBe(CircuitState.HALF_OPEN);
    });

    it('does not transition before resetTimeout', () => {
      vi.advanceTimersByTime(500);
      expect(cb.state).toBe(CircuitState.OPEN);
    });

    it('tracks totalRequests including rejected ones', async () => {
      try { await cb.execute(async () => 'no'); } catch {}
      try { await cb.execute(async () => 'no'); } catch {}
      expect(cb.totalRequests).toBe(2);
    });
  });

  describe('HALF_OPEN state', () => {
    beforeEach(() => {
      cb.onFailure();
      cb.onFailure();
      cb.onFailure();
      vi.advanceTimersByTime(1001);
      expect(cb.state).toBe(CircuitState.HALF_OPEN);
    });

    it('allows one request through', () => {
      expect(cb.isAllowed()).toBe(true);
    });

    it('closes circuit on success', async () => {
      await cb.execute(async () => 'recovered');
      expect(cb.state).toBe(CircuitState.CLOSED);
      expect(cb.failures).toBe(0);
    });

    it('re-opens circuit on failure', async () => {
      await expect(cb.execute(async () => { throw new Error('still broken'); }))
        .rejects.toThrow();
      expect(cb.state).toBe(CircuitState.OPEN);
    });
  });

  describe('execute() error propagation', () => {
    it('propagates errors from the function', async () => {
      await expect(cb.execute(async () => { throw new Error('boom'); }))
        .rejects.toThrow('boom');
    });

    it('records failure on error', async () => {
      try { await cb.execute(async () => { throw new Error('err'); }); } catch {}
      expect(cb.failures).toBe(1);
    });

    it('CircuitOpenError has correct name', async () => {
      cb.onFailure();
      cb.onFailure();
      cb.onFailure();
      try {
        await cb.execute(async () => 'no');
      } catch (e) {
        expect(e).toBeInstanceOf(CircuitOpenError);
        expect((e as CircuitOpenError).name).toBe('CircuitOpenError');
      }
    });
  });

  describe('reset', () => {
    it('resets to CLOSED state', () => {
      cb.onFailure();
      cb.onFailure();
      cb.onFailure();
      expect(cb.state).toBe(CircuitState.OPEN);
      cb.reset();
      expect(cb.state).toBe(CircuitState.CLOSED);
      expect(cb.failures).toBe(0);
    });
  });

  describe('custom thresholds', () => {
    it('opens after custom failure threshold', () => {
      const cb5 = new CircuitBreaker(5, 1000, 1);
      for (let i = 0; i < 4; i++) cb5.onFailure();
      expect(cb5.state).toBe(CircuitState.CLOSED);
      cb5.onFailure();
      expect(cb5.state).toBe(CircuitState.OPEN);
    });

    it('requires multiple successes to close with custom threshold', async () => {
      const cb2s = new CircuitBreaker(1, 10, 2); // needs 2 successes
      cb2s.onFailure();
      vi.advanceTimersByTime(11);
      expect(cb2s.state).toBe(CircuitState.HALF_OPEN);
      cb2s.onSuccess();
      expect(cb2s.state).toBe(CircuitState.HALF_OPEN); // needs one more
      cb2s.onSuccess();
      expect(cb2s.state).toBe(CircuitState.CLOSED);
    });
  });
});
