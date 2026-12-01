import { Injectable } from '@nestjs/common';
import type { Reservation } from '../../domain/entities/reservation.js';
import { ReservationRepository } from '../../domain/repositories/reservation.repository.js';
import type { CreateReservationInput } from '../ports/reservations.inputs.js';
import { assertFuturePickup } from '../../../system/domain/reservation-settings.js';

@Injectable()
export class CreateReservationUseCase {
  constructor(private readonly reservations: ReservationRepository) {}

  async execute(input: CreateReservationInput): Promise<Reservation> {
    assertFuturePickup(input.requestedAt);
    // El repositorio calcula el plazo con la configuración bloqueada en la tx.
    return this.reservations.create({
      userId: input.userId,
      copyId: input.copyId,
      requestedAt: input.requestedAt,
    });
  }
}
