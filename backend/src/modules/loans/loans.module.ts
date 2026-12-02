import { Module } from '@nestjs/common';
import { ResourceTimelineController } from './presentation/controllers/resource-timeline.controller.js';
import { PrismaResourceTimeline } from './infrastructure/persistence/prisma/prisma-resource-timeline.js';
import { ResourceTimelineReader } from './domain/repositories/resource-timeline.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { UsersModule } from '../users/users.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { RulesModule } from '../rules/rules.module.js';
import { LoanInventoryPort } from './application/ports/loan-inventory.port.js';
import { UserLoanEligibilityPort } from './application/ports/user-loan-eligibility.port.js';
import { GetLoanUseCase } from './application/use-cases/get-loan.use-case.js';
import { ListActiveLoansUseCase } from './application/use-cases/list-active-loans.use-case.js';
import { ListOverdueLoansUseCase } from './application/use-cases/list-overdue-loans.use-case.js';
import { ListUserLoanHistoryUseCase } from './application/use-cases/list-user-loan-history.use-case.js';
import { ReturnLoanUseCase } from './application/use-cases/return-loan.use-case.js';
import { LoanRepository } from './domain/repositories/loan.repository.js';
import { InventoryLoansAdapter } from './infrastructure/integration/inventory-loans.adapter.js';
import { UsersLoanEligibilityAdapter } from './infrastructure/integration/users-loan-eligibility.adapter.js';
import { PrismaLoanRepository } from './infrastructure/persistence/prisma/prisma-loan.repository.js';
import { LoansController } from './presentation/controllers/loans.controller.js';
import { ReservationRepository } from './domain/repositories/reservation.repository.js';
import { PrismaReservationRepository } from './infrastructure/persistence/prisma/prisma-reservation.repository.js';
import { LoanOverdueSynchronizer } from './infrastructure/loan-overdue-synchronizer.js';
import { DeadlineScheduler } from './infrastructure/deadline-scheduler.service.js';
import { CreateReservationUseCase } from './application/use-cases/create-reservation.use-case.js';
import { PickupReservationUseCase } from './application/use-cases/pickup-reservation.use-case.js';
import { CancelReservationUseCase } from './application/use-cases/cancel-reservation.use-case.js';
import { UploadLoanEvidenceUseCase } from './application/use-cases/upload-loan-evidence.use-case.js';
import { SupabaseStorageService } from '../../shared/infrastructure/storage/supabase-storage.service.js';
import {
  ListReservationsUseCase,
  ListCopyHistoryUseCase,
  ListResourceHistoryUseCase,
  SaveReturnChecklistUseCase,
} from './application/use-cases/loan-contracts.use-cases.js';

const useCases = [
  ListReservationsUseCase,
  ListCopyHistoryUseCase,
  ListResourceHistoryUseCase,
  SaveReturnChecklistUseCase,
  ReturnLoanUseCase,
  GetLoanUseCase,
  ListActiveLoansUseCase,
  ListUserLoanHistoryUseCase,
  ListOverdueLoansUseCase,
  CreateReservationUseCase,
  PickupReservationUseCase,
  CancelReservationUseCase,
  UploadLoanEvidenceUseCase,
];

@Module({
  imports: [UsersModule, InventoryModule, AuthModule, RulesModule],
  controllers: [LoansController, ResourceTimelineController],
  providers: [
    { provide: ResourceTimelineReader, useClass: PrismaResourceTimeline },
    ...useCases,
    DeadlineScheduler,
    LoanOverdueSynchronizer,
    SupabaseStorageService,
    {
      provide: LoanRepository,
      useClass: PrismaLoanRepository,
    },
    {
      provide: ReservationRepository,
      useClass: PrismaReservationRepository,
    },
    {
      provide: UserLoanEligibilityPort,
      useClass: UsersLoanEligibilityAdapter,
    },
    {
      provide: LoanInventoryPort,
      useClass: InventoryLoansAdapter,
    },
  ],
  exports: [GetLoanUseCase, ListUserLoanHistoryUseCase, DeadlineScheduler],
})
export class LoansModule {}
