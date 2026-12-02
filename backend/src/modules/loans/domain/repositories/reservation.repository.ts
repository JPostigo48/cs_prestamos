import type { Loan } from '../entities/loan.js';
import type { Reservation } from '../entities/reservation.js';
import type { Page, ReservationsQuery } from './loan-queries.js';

export interface CreateReservationData {
  userId: string;
  copyId: string;
  /** Compatibilidad de llamadores antiguos; el repositorio decide desde la fila bloqueada. */
  enforceSingleOpenOperation?: boolean;
  requestedAt: Date;
  /** No reemplaza la duración capturada de la política vigente. */
  loanDurationHours?: number;
}

export interface CancelReservationData {
  reservationId: string;
  userId: string;
  cancelledAt: Date;
  reason?: string;
}

export abstract class ReservationRepository {
  abstract findMany(query: ReservationsQuery, staff?: boolean): Promise<Page<Reservation>>;
  abstract hasOpenReservationOrLoan(userId: string): Promise<boolean>;
  abstract create(data: CreateReservationData): Promise<Reservation>;
  abstract findById(reservationId: string): Promise<Reservation | null>;
  abstract pickup(
    reservationId: string,
    pickedUpAt: Date,
  ): Promise<{ reservation: Reservation; loan: Loan }>;
  abstract cancel(data: CancelReservationData): Promise<Reservation>;
  abstract expire(at: Date): Promise<Reservation[]>;
  /** Reconciliación de una sola reserva; no recorre el inventario. */
  abstract expireById(reservationId: string, at: Date): Promise<Reservation | null>;
}
