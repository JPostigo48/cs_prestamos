import { ConflictException, BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { CreateReservationUseCase } from './create-reservation.use-case.js';
import { PickupReservationUseCase } from './pickup-reservation.use-case.js';
import { CancelReservationUseCase } from './cancel-reservation.use-case.js';

const requestedAt = new Date(Date.now() + 60 * 60 * 1000);

const reservation = {
  id: 'reservation-1',
  userId: 'user-1',
  copyId: 'copy-1',
  requestedAt,
  pickupDeadline: new Date(requestedAt.getTime() + 30 * 60 * 1000),
  pickedUpAt: null,
  cancelledAt: null,
  status: 'CONFIRMADA' as const,
  cancellationReason: null,
  loanId: null,
};

describe('Reservation use cases', () => {
  it('propagates the inventory reason from the transactional repository', async () => {
    const unavailableReason = 'La categoría no tiene una política de préstamo completa y vigente.';
    const create = vi.fn().mockRejectedValue(new ConflictException(unavailableReason));
    const useCase = new CreateReservationUseCase({ create } as any);
    await expect(useCase.execute({ userId: 'user-1', copyId: 'copy-1', requestedAt }))
      .rejects.toThrow(unavailableReason);
    expect(create).toHaveBeenCalledOnce();
  });

  it('creates a reservation for an available copy', async () => {
    const reservations = {
      hasOpenReservationOrLoan: vi.fn().mockResolvedValue(false),
      create: vi.fn().mockResolvedValue(reservation),
    };
    const useCase = new CreateReservationUseCase(reservations as any);

    await expect(useCase.execute({
      userId: 'user-1',
      copyId: 'copy-1',
      requestedAt,
    })).resolves.toEqual(reservation);
    expect(reservations.create).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'user-1',
      copyId: 'copy-1',
      requestedAt: reservation.requestedAt,
    }));
    // El caso de uso no puede imponer un plazo desactualizado al repositorio.
    expect(reservations.create.mock.calls[0][0]).not.toHaveProperty('pickupDeadline');
  });

  it('rejects past reservations and a second open operation for students', async () => {
    const reservations = {
      hasOpenReservationOrLoan: vi.fn().mockResolvedValue(true),
      create: vi.fn().mockRejectedValue(new ConflictException('El estudiante ya tiene una operación abierta.')),
    };
    const useCase = new CreateReservationUseCase(reservations as any);

    await expect(useCase.execute({
      userId: 'user-1',
      copyId: 'copy-1',
      requestedAt,
    })).rejects.toThrow(ConflictException);

    const noOpenOperation = new CreateReservationUseCase({ create: vi.fn() } as any);
    await expect(noOpenOperation.execute({
      userId: 'user-1',
      copyId: 'copy-1',
      requestedAt: new Date(Date.now() - 1),
    })).rejects.toThrow(BadRequestException);
  });

  it('allows multiple open operations for docentes', async () => {
    const reservations = {
      hasOpenReservationOrLoan: vi.fn(),
      create: vi.fn().mockResolvedValue(reservation),
    };
    const useCase = new CreateReservationUseCase(reservations as any);

    await expect(useCase.execute({ userId: 'user-1', copyId: 'copy-1', requestedAt })).resolves.toEqual(reservation);
    expect(reservations.hasOpenReservationOrLoan).not.toHaveBeenCalled();
    expect(reservations.create).toHaveBeenCalledOnce();
  });

  it('delegates pickup window checks to the transaction', async () => {
    const reservations = {
      findById: vi.fn().mockResolvedValue(reservation),
      pickup: vi.fn().mockRejectedValueOnce(new ConflictException('La ventana de recogida venció.'))
        .mockResolvedValue({ reservation, loan: { id: 'loan-1' } }),
    };
    const useCase = new PickupReservationUseCase(reservations as any);

    await expect(useCase.execute({
      reservationId: reservation.id,
      pickedUpAt: new Date(reservation.pickupDeadline.getTime() + 1),
    })).rejects.toThrow(ConflictException);

    await expect(useCase.execute({
      reservationId: reservation.id,
      pickedUpAt: reservation.pickupDeadline,
    })).resolves.toEqual({ id: 'loan-1' });
  });

  it('propagates eligibility and current terms rejections from pickup', async () => {
    const reservations = {
      findById: vi.fn().mockResolvedValue(reservation),
      pickup: vi.fn().mockRejectedValueOnce(new ConflictException('El usuario no es elegible para préstamos.'))
        .mockRejectedValueOnce(new ConflictException('Debe aceptar los términos vigentes.')),
    };
    const useCase = new PickupReservationUseCase(reservations as any);

    await expect(useCase.execute({
      reservationId: reservation.id,
      pickedUpAt: requestedAt,
    })).rejects.toThrow(ConflictException);
    expect(reservations.pickup).toHaveBeenCalledOnce();

    await expect(useCase.execute({
      reservationId: reservation.id,
      pickedUpAt: requestedAt,
    })).rejects.toThrow(ConflictException);
    expect(reservations.pickup).toHaveBeenCalledTimes(2);
  });

  it('rejects cancellation after the pickup deadline', async () => {
    const reservations = {
      findById: vi.fn().mockResolvedValue({
        ...reservation,
        pickupDeadline: new Date(Date.now() - 1),
      }),
      cancel: vi.fn().mockRejectedValue(new ConflictException('La ventana de recogida venció.')),
    };
    const useCase = new CancelReservationUseCase(reservations as any);
    await expect(useCase.execute({
      reservationId: reservation.id,
      userId: reservation.userId,
    })).rejects.toThrow(ConflictException);
    expect(reservations.cancel).toHaveBeenCalledOnce();
  });

  it('only allows the owner to cancel a confirmed reservation', async () => {
    const reservations = {
      cancel: vi.fn().mockRejectedValueOnce(new ConflictException('La reserva no pertenece al usuario autenticado.'))
        .mockResolvedValue({ ...reservation, status: 'CANCELADA' }),
    };
    const useCase = new CancelReservationUseCase(reservations as any);

    await expect(useCase.execute({
      reservationId: reservation.id,
      userId: 'other-user',
    })).rejects.toThrow(ConflictException);

    await expect(useCase.execute({
      reservationId: reservation.id,
      userId: reservation.userId,
      reason: 'Ya no necesito el ejemplar',
    })).resolves.toMatchObject({ status: 'CANCELADA' });
    expect(reservations.cancel).toHaveBeenLastCalledWith(expect.objectContaining({ userId: reservation.userId }));
  });
});
