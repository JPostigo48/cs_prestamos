import { Injectable, Logger } from '@nestjs/common';
import { ReservationRepository } from '../domain/repositories/reservation.repository.js';
import { LoanJobMonitor } from './loan-job-monitor.js';

@Injectable()
/** Procesador manual heredado para pruebas de dominio; no programa vencimientos. */
export class ReservationExpiryService {
  private readonly logger = new Logger(ReservationExpiryService.name);
  private readonly monitor: LoanJobMonitor;
  private running = false;

  constructor(private readonly reservations: ReservationRepository) {
    this.monitor = LoanJobMonitor.forOwner(reservations, this.logger);
  }

  async expire(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.reservations.expire(new Date());
      // Only the repository knows whether a full, clean traversal completed.
    } catch (error) {
      this.monitor.failed(error);
    } finally {
      this.running = false;
    }
  }
}
