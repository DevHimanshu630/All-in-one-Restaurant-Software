import type { KotStatus } from '../database/types.js';
import { deriveStatus, orderProgress } from './tickets.service.js';

const items = (...statuses: KotStatus[]) =>
  statuses.map((status) => ({ status }));

describe('deriveStatus', () => {
  it('is new until someone touches the ticket', () => {
    expect(deriveStatus(items('new', 'new'))).toBe('new');
    expect(deriveStatus([])).toBe('new');
  });

  it('is accepted once any item is accepted and none is cooking', () => {
    expect(deriveStatus(items('accepted', 'new'))).toBe('accepted');
  });

  it('is preparing while some of it is cooking or only partly ready', () => {
    expect(deriveStatus(items('preparing', 'new'))).toBe('preparing');
    expect(deriveStatus(items('ready', 'new'))).toBe('preparing');
    expect(deriveStatus(items('served', 'accepted'))).toBe('preparing');
  });

  it('is ready only when every item is ready or served', () => {
    expect(deriveStatus(items('ready', 'ready'))).toBe('ready');
    expect(deriveStatus(items('ready', 'served'))).toBe('ready');
  });

  it('is served only when every item is served', () => {
    expect(deriveStatus(items('served', 'served'))).toBe('served');
  });

  it('ignores cancelled items, and is cancelled when nothing else is left', () => {
    expect(deriveStatus(items('cancelled', 'ready'))).toBe('ready');
    expect(deriveStatus(items('cancelled', 'cancelled'))).toBe('cancelled');
  });
});

describe('orderProgress', () => {
  it('says nothing when the kitchen has nothing live for the order', () => {
    expect(orderProgress([])).toBeNull();
    expect(orderProgress(items('cancelled'))).toBeNull();
  });

  it('is confirmed until cooking starts', () => {
    expect(orderProgress(items('new', 'accepted'))).toBe('confirmed');
  });

  it('is preparing while anything on its way is cooking or part of it is ready', () => {
    expect(orderProgress(items('preparing', 'new'))).toBe('preparing');
    expect(orderProgress(items('ready', 'new'))).toBe('preparing');
  });

  it('is ready when everything still on its way is ready', () => {
    expect(orderProgress(items('ready', 'ready'))).toBe('ready');
    // The first round was served; the second is ready.
    expect(orderProgress(items('served', 'ready'))).toBe('ready');
  });

  it('does not count served food as progress on a later round', () => {
    expect(orderProgress(items('served', 'new'))).toBe('confirmed');
  });

  it('is served when everything has gone out', () => {
    expect(orderProgress(items('served', 'cancelled', 'served'))).toBe(
      'served',
    );
  });
});
