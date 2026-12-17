import {
  businessDate,
  businessDayEnd,
  instantOf,
  withinHours,
  dayOf,
  isTimeZone,
  localTime,
  openStatus,
  shiftDate,
  slotsOverlap,
  type WeeklyHours,
  weeklyProblem,
} from './business-time.js';

const IST = 'Asia/Kolkata';
const week = (slots: WeeklyHours['monday']): WeeklyHours => ({
  monday: slots,
  tuesday: slots,
  wednesday: slots,
  thursday: slots,
  friday: slots,
  saturday: slots,
  sunday: slots,
});
const none = new Map<string, WeeklyHours['monday']>();

describe('business time', () => {
  it('reads the outlet clock from a UTC instant', () => {
    // 20:15 UTC on the 16th is 01:45 on the 17th in India.
    expect(localTime(new Date('2026-12-16T20:15:00Z'), IST)).toEqual({
      date: '2026-12-17',
      time: '01:45',
      minutes: 105,
    });
  });

  it('knows weekdays and shifts dates across months', () => {
    expect(dayOf('2026-12-17')).toBe('thursday');
    expect(dayOf('2026-12-20')).toBe('sunday');
    expect(shiftDate('2026-12-31', 1)).toBe('2027-01-01');
    expect(shiftDate('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('accepts real timezones only', () => {
    expect(isTimeZone('Asia/Kolkata')).toBe(true);
    expect(isTimeZone('Asia/Bombay-ish')).toBe(false);
  });

  it('counts a bill after midnight for the previous business day', () => {
    const lateNight = new Date('2026-12-16T20:15:00Z'); // 01:45 IST on the 17th
    expect(businessDate(lateNight, IST, '04:00')).toBe('2026-12-16');
    expect(businessDate(lateNight, IST, '00:00')).toBe('2026-12-17');
    const morning = new Date('2026-12-16T23:00:00Z'); // 04:30 IST on the 17th
    expect(businessDate(morning, IST, '04:00')).toBe('2026-12-17');
  });

  it('finds overlapping slots, including ones past midnight', () => {
    const lunch = { opens: '11:00', closes: '15:00' };
    expect(slotsOverlap([lunch, { opens: '18:00', closes: '23:00' }])).toBe(
      false,
    );
    expect(slotsOverlap([lunch, { opens: '14:59', closes: '18:00' }])).toBe(
      true,
    );
    // Back to back is fine.
    expect(slotsOverlap([lunch, { opens: '15:00', closes: '18:00' }])).toBe(
      false,
    );
    // 18:00–12:00 next day runs into the same day's 11:00 slot.
    expect(slotsOverlap([lunch, { opens: '18:00', closes: '12:00' }])).toBe(
      true,
    );
  });

  it('checks a late slot against the next day', () => {
    const weekly = week([{ opens: '18:00', closes: '02:00' }]);
    expect(weeklyProblem(weekly)).toBeUndefined();
    weekly.wednesday = [{ opens: '01:00', closes: '05:00' }];
    expect(weeklyProblem(weekly)?.day).toBe('tuesday');
  });

  it('says open or closed, and when that changes', () => {
    const weekly = week([
      { opens: '11:00', closes: '15:00' },
      { opens: '18:00', closes: '01:00' },
    ]);
    const at = (utc: string) => openStatus(new Date(utc), IST, weekly, none);
    // 12:30 IST
    expect(at('2026-12-17T07:00:00Z')).toMatchObject({
      open: true,
      closesAt: '15:00',
    });
    // 16:00 IST, between lunch and dinner
    expect(at('2026-12-17T10:30:00Z')).toEqual({
      hoursSet: true,
      open: false,
      closesAt: null,
      opensAt: { date: '2026-12-17', time: '18:00' },
    });
    // 00:30 IST on the 18th: still the dinner slot of the 17th.
    expect(at('2026-12-17T19:00:00Z')).toMatchObject({
      open: true,
      closesAt: '01:00',
    });
    // 02:00 IST on the 18th
    expect(at('2026-12-17T20:30:00Z')).toMatchObject({
      open: false,
      opensAt: { date: '2026-12-18', time: '11:00' },
    });
  });

  it('lets a special day replace the weekly hours', () => {
    const weekly = week([{ opens: '11:00', closes: '23:00' }]);
    const holiday = new Map([['2026-12-25', []]]);
    const status = openStatus(
      new Date('2026-12-25T07:00:00Z'),
      IST,
      weekly,
      holiday,
    );
    expect(status).toMatchObject({
      open: false,
      opensAt: { date: '2026-12-26', time: '11:00' },
    });
  });

  it('treats an outlet with no hours as always open', () => {
    expect(openStatus(new Date(), IST, null, none)).toEqual({
      hoursSet: false,
      open: true,
      closesAt: null,
      opensAt: null,
    });
  });

  it('finds the instant of an outlet clock time', () => {
    expect(instantOf('2026-12-18', '04:00', IST).toISOString()).toBe(
      '2026-12-17T22:30:00.000Z',
    );
    expect(instantOf('2026-12-18', '00:00', 'UTC').toISOString()).toBe(
      '2026-12-18T00:00:00.000Z',
    );
    // New York is on summer time in July and winter time in January.
    expect(
      instantOf('2026-07-01', '09:00', 'America/New_York').toISOString(),
    ).toBe('2026-07-01T13:00:00.000Z');
    expect(
      instantOf('2026-01-15', '09:00', 'America/New_York').toISOString(),
    ).toBe('2026-01-15T14:00:00.000Z');
  });

  it('knows when the running business day ends', () => {
    // 22:00 IST on the 17th, day starting at 04:00: it ends at 04:00 on the 18th.
    expect(
      businessDayEnd(
        new Date('2026-12-17T16:30:00Z'),
        IST,
        '04:00',
      ).toISOString(),
    ).toBe('2026-12-17T22:30:00.000Z');
    // 01:45 IST on the 18th still belongs to the 17th, ending the same moment.
    expect(
      businessDayEnd(
        new Date('2026-12-17T20:15:00Z'),
        IST,
        '04:00',
      ).toISOString(),
    ).toBe('2026-12-17T22:30:00.000Z');
    // With a midnight start the day ends at the next midnight.
    expect(
      businessDayEnd(
        new Date('2026-12-17T16:30:00Z'),
        IST,
        '00:00',
      ).toISOString(),
    ).toBe('2026-12-17T18:30:00.000Z');
  });

  it('checks serving hours, including ones past midnight', () => {
    expect(withinHours('08:30', '07:00', '11:00')).toBe(true);
    expect(withinHours('11:00', '07:00', '11:00')).toBe(false);
    expect(withinHours('23:30', '22:00', '02:00')).toBe(true);
    expect(withinHours('01:59', '22:00', '02:00')).toBe(true);
    expect(withinHours('12:00', '22:00', '02:00')).toBe(false);
  });
});
