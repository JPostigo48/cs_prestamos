import { describe, expect, it, vi } from 'vitest';
import { ReservationExpiryService } from './reservation-expiry.service.js';

describe('Reservation expiry', () => {
  it('no programa intervalos; solo ejecuta la unidad manualmente', async () => {
    vi.useFakeTimers();
    const expire = vi.fn().mockResolvedValue([]);
    const service = new ReservationExpiryService({ expire } as any);
    await service.expire();
    expect(expire).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(expire).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
    vi.useRealTimers();
  });

  it('does not start another expiration while one is pending', async () => {
    let complete!: () => void;
    const expire = vi.fn().mockReturnValue(new Promise<void>((resolve) => { complete = resolve; }));
    const service = new ReservationExpiryService({ expire } as any);
    const first = service.expire();
    await service.expire();
    expect(expire).toHaveBeenCalledTimes(1);
    complete();
    await first;
    await service.expire();
    expect(expire).toHaveBeenCalledTimes(2);
  });
});
