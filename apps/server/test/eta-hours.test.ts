import { describe, expect, it } from 'vitest';
import { haversineKm } from '../src/lib/geo.js';
import { minuteOfDayInIndia } from '../src/lib/time.js';
import { isWithinOpeningHours, orderAcceptance } from '../src/safety/availability.js';
import { travelMinutes } from '../src/modules/catalog/eta.js';

describe('haversineKm and travel time', () => {
  it('matches known distances', () => {
    expect(haversineKm({ lat: 0, lng: 0 }, { lat: 0, lng: 0 })).toBe(0);
    // Bengaluru → Mumbai is about 845 km as the crow flies.
    expect(haversineKm({ lat: 12.9716, lng: 77.5946 }, { lat: 19.076, lng: 72.8777 })).toBeCloseTo(
      845,
      -1,
    );
  });

  it('rounds travel time up to whole minutes at the configured speed', () => {
    expect(travelMinutes(5, 20)).toBe(15);
    expect(travelMinutes(5.01, 20)).toBe(16);
    expect(travelMinutes(0, 20)).toBe(0);
  });
});

describe('opening hours (IST)', () => {
  it('converts UTC instants to minutes past midnight in India', () => {
    expect(minuteOfDayInIndia(new Date('2026-01-01T00:00:00Z'))).toBe(5 * 60 + 30); // 05:30 IST
    expect(minuteOfDayInIndia(new Date('2026-01-01T18:30:00Z'))).toBe(0); // midnight IST
  });

  it('handles same-day and past-midnight hours', () => {
    expect(isWithinOpeningHours(600, 1380, 600)).toBe(true); // 10:00 opens
    expect(isWithinOpeningHours(600, 1380, 1380)).toBe(false); // 23:00 closed
    expect(isWithinOpeningHours(1080, 120, 1439)).toBe(true); // 23:59 for 18:00-02:00
    expect(isWithinOpeningHours(1080, 120, 60)).toBe(true); // 01:00
    expect(isWithinOpeningHours(1080, 120, 600)).toBe(false); // 10:00
  });

  it('always respects is_open, and only checks hours when enforcement is on', () => {
    const lateNight = new Date('2026-01-01T20:30:00Z'); // 02:00 IST
    const dayRestaurant = { isOpen: true, openMinute: 600, closeMinute: 1380 };
    expect(orderAcceptance(dayRestaurant, lateNight, false)).toEqual({
      accepting: true,
      reason: null,
    });
    expect(orderAcceptance(dayRestaurant, lateNight, true)).toEqual({
      accepting: false,
      reason: 'OUTSIDE_HOURS',
    });
    expect(orderAcceptance({ ...dayRestaurant, isOpen: false }, lateNight, false)).toEqual({
      accepting: false,
      reason: 'CLOSED',
    });
  });
});
