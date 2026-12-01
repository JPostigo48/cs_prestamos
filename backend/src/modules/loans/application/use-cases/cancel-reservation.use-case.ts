import { Injectable } from '@nestjs/common';
import type { Reservation } from '../../domain/entities/reservation.js';
import { ReservationRepository } from '../../domain/repositories/reservation.repository.js';
import type { CancelReservationInput } from '../ports/reservations.inputs.js';

@Injectable()
export class CancelReservationUseCase {
  constructor(private readonly reservations: ReservationRepository) {}

  async execute(input: CancelReservationInput & { userId: string }): Promise<Reservation> {
    const cancelledAt = new Date();
    return this.reservations.cancel({
      reservationId: input.reservationId,
      userId: input.userId,
      cancelledAt,
      reason: input.reason,
    });
  }
}
