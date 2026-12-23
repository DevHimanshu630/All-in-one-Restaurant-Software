import { stateOf } from './announcements.service.js';
import { safeError } from './monitoring.service.js';
import { csvCell, withoutSecrets } from './platform-audit.service.js';
import { PLATFORM_ROLE_PERMISSIONS } from './platform.permissions.js';
import { SETTING_SHAPES } from './platform.schemas.js';
import { placeholderProblems } from './templates.service.js';
import { indiaDay } from './usage.service.js';

describe('platform audit log', () => {
  it('drops anything that looks like a secret before it is stored', () => {
    expect(
      JSON.parse(
        withoutSecrets({
          role: 'support',
          password: 'x',
          passwordHash: 'x',
          resetToken: 'x',
          loginCode: '123456',
          apiSecret: 'x',
        })!,
      ),
    ).toEqual({ role: 'support' });
    expect(withoutSecrets(null)).toBeNull();
  });

  it('writes CSV cells a spreadsheet will not run as a formula', () => {
    expect(csvCell('Asha "the boss" Verma')).toBe('"Asha ""the boss"" Verma"');
    expect(csvCell('=HYPERLINK("http://evil")')).toBe(
      '"\'=HYPERLINK(""http://evil"")"',
    );
    expect(csvCell('+91 98')).toBe('"\'+91 98"');
  });
});

describe('health record', () => {
  it('removes addresses, email addresses and secrets from an error', () => {
    const text = safeError(
      new Error(
        'connect smtp://user:pw@mail.example:587 failed for asha@example.com, token=abc123',
      ),
    );
    expect(text).toBe('connect [address] failed for [email], token=[hidden]');
    expect(safeError('x'.repeat(1000))).toHaveLength(300);
  });
});

describe('platform roles', () => {
  it('only the owner manages the team, the settings and reads the audit log', () => {
    for (const permission of [
      'team.manage',
      'settings.manage',
      'audit.view',
    ] as const) {
      expect(PLATFORM_ROLE_PERMISSIONS.owner).toContain(permission);
      expect(PLATFORM_ROLE_PERMISSIONS.support).not.toContain(permission);
      expect(PLATFORM_ROLE_PERMISSIONS.finance).not.toContain(permission);
    }
  });

  it('finance can look but not act on a restaurant', () => {
    expect(PLATFORM_ROLE_PERMISSIONS.finance).toContain('restaurants.view');
    expect(PLATFORM_ROLE_PERMISSIONS.finance).not.toContain(
      'restaurants.suspend',
    );
    expect(PLATFORM_ROLE_PERMISSIONS.finance).not.toContain(
      'restaurants.activate',
    );
  });
});

describe('platform settings', () => {
  it('have safe defaults when nothing is stored', () => {
    expect(SETTING_SHAPES.subscription.parse({})).toEqual({
      trialDays: 14,
      graceDays: 7,
      trialPlanCode: 'pro',
      gstRateBps: 1800,
      sac: '997331',
      pricesIncludeGst: false,
    });
    expect(SETTING_SHAPES.maintenance.parse({})).toEqual({
      on: false,
      message: '',
    });
  });

  it('accept a real GSTIN in any case and refuse a mistyped one', () => {
    expect(
      SETTING_SHAPES.billing.parse({ gstin: '27aapfu0939f1zv' }).gstin,
    ).toBe('27AAPFU0939F1ZV');
    expect(
      SETTING_SHAPES.billing.safeParse({ gstin: '27AAPFU0939F1ZX' }).success,
    ).toBe(false);
  });
});

describe('message placeholders', () => {
  const body =
    'Dear {{ownerName}}, {{ restaurantName }} is suspended: {{reason}}';

  it('accepts the known ones, with or without spaces inside the braces', () => {
    expect(
      placeholderProblems('account_suspended', { subject: 'Hi', body }),
    ).toEqual([]);
  });

  it('names an unknown one, a missing required one and an unclosed one', () => {
    expect(
      placeholderProblems('account_suspended', {
        subject: 'About {{plan}}',
        body,
      }),
    ).toEqual([
      {
        field: 'subject',
        message: '{{plan}} is not a placeholder of this message.',
      },
    ]);
    expect(
      placeholderProblems('account_suspended', {
        subject: 'Hi',
        body: '{{restaurantName}} is suspended.',
      }),
    ).toEqual([
      { field: 'body', message: 'The message must contain {{reason}}.' },
    ]);
    expect(
      placeholderProblems('account_activated', {
        subject: 'Hi',
        body: '{{restaurantName}} is back, {{ownerName',
      })[0].message,
    ).toContain('not closed');
  });
});

describe('announcement state', () => {
  const at = (minutes: number) => new Date(Date.UTC(2026, 11, 23, 10, minutes));
  const now = at(30);

  it('follows its times', () => {
    const row = (start: number, end: number, cancelled = false) => ({
      starts_at: at(start),
      ends_at: at(end),
      cancelled_at: cancelled ? at(0) : null,
    });
    expect(stateOf(row(40, 50), now)).toBe('scheduled');
    expect(stateOf(row(30, 50), now)).toBe('live');
    expect(stateOf(row(10, 30), now)).toBe('ended');
    expect(stateOf(row(10, 50, true), now)).toBe('cancelled');
  });
});

describe('usage days', () => {
  it('are days in India, which start at 18:30 UTC', () => {
    expect(indiaDay(new Date('2026-12-23T18:29:59Z'))).toBe('2026-12-23');
    expect(indiaDay(new Date('2026-12-23T18:30:00Z'))).toBe('2026-12-24');
  });
});
