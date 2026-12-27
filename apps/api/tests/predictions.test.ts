import { describe, expect, it } from 'vitest';
import { getNextUnstartedOver, getOpenPredictionWindow } from '../src/routes/predictions.js';

describe('getNextUnstartedOver', () => {
  it('opens over 1 before any ball is bowled', () => {
    expect(getNextUnstartedOver(0)).toBe(1);
  });

  it('locks over 1 as soon as ball 0.1 is bowled and opens over 2', () => {
    expect(getNextUnstartedOver(1)).toBe(2);
    expect(getNextUnstartedOver(5)).toBe(2);
  });

  it('keeps over 2 open right after over 1 finishes (0.6 / 1.0)', () => {
    expect(getNextUnstartedOver(6)).toBe(2);
  });

  it('locks over 2 as soon as ball 1.1 is bowled and opens over 3', () => {
    expect(getNextUnstartedOver(7)).toBe(3);
  });
});

describe('getOpenPredictionWindow', () => {
  it('opens innings 2 over 1 during INNINGS_BREAK', () => {
    expect(getOpenPredictionWindow('INNINGS_BREAK', 1, 120)).toEqual({
      innings: 2,
      over: 1,
    });
  });

  it('returns null when match is COMPLETED or no overs remain', () => {
    expect(getOpenPredictionWindow('COMPLETED', 2, 120)).toBeNull();
    expect(getOpenPredictionWindow('LIVE', 1, 119)).toBeNull();
  });
});
