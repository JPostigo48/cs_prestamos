import { Injectable } from '@nestjs/common';
import type { Loan } from '../../domain/entities/loan.js';
import { ReservationRepository } from '../../domain/repositories/reservation.repository.js';
import type { PickupReservationInput } from '../ports/reservations.inputs.js';

@Injectable()
export class PickupReservationUseCase {
  constructor(private readonly reservations: ReservationRepository) {}

  async execute(input: PickupReservationInput): Promise<Loan> {
    const result = await this.reservations.pickup(input.reservationId, input.pickedUpAt);
    return result.loan;
  }
}
