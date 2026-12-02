import { ApiHttpErrors } from '../../../../shared/presentation/openapi/api-http-errors.decorator.js';
import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Param,
  Post,
  Delete,
  Query,
  ParseUUIDPipe,
  UseGuards,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import {
  ApiExtension,
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiTags,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiParam,
  ApiQuery,
  ApiBearerAuth,
} from '@nestjs/swagger';
import {
  LoanStatus,
} from '../../domain/entities/loan.js';
import { ReservationStatus } from '../../domain/entities/reservation.js';
import {
  LoanResponseDto,
  LoanEvidenceResponseDto,
  ReservationResponseDto,
} from '../dto/loans-response.dto.js';
import { GetLoanUseCase } from '../../application/use-cases/get-loan.use-case.js';
import { ListActiveLoansUseCase } from '../../application/use-cases/list-active-loans.use-case.js';
import { ListOverdueLoansUseCase } from '../../application/use-cases/list-overdue-loans.use-case.js';
import { ListUserLoanHistoryUseCase } from '../../application/use-cases/list-user-loan-history.use-case.js';
import { ReturnLoanUseCase } from '../../application/use-cases/return-loan.use-case.js';
import { ReturnLoanDto, CloseIncidentDto } from '../dto/return-loan.dto.js';
import { ReturnPolicyResponseDto } from '../dto/loan-closure-response.dto.js';
import { AuthGuard } from '../../../auth/presentation/guards/auth.guard.js';
import { RolesGuard } from '../../../auth/presentation/guards/roles.guard.js';
import { CurrentUser } from '../../../auth/presentation/decorators/current-user.decorator.js';
import type { AuthenticatedIdentity } from '../../../auth/application/ports/auth.inputs.js';
import { AccessRole } from '../../../auth/domain/entities/access-account.js';
import { Roles } from '../../../auth/presentation/decorators/roles.decorator.js';
import { CreateReservationUseCase } from '../../application/use-cases/create-reservation.use-case.js';
import { PickupReservationUseCase } from '../../application/use-cases/pickup-reservation.use-case.js';
import { CancelReservationUseCase } from '../../application/use-cases/cancel-reservation.use-case.js';
import { CreateReservationDto } from '../dto/create-reservation.dto.js';
import { CancelReservationDto } from '../dto/cancel-reservation.dto.js';
import { UploadLoanEvidenceDto } from '../dto/upload-loan-evidence.dto.js';
import { UploadLoanEvidenceUseCase } from '../../application/use-cases/upload-loan-evidence.use-case.js';
import {
  ListReservationsUseCase,
  ListCopyHistoryUseCase,
  ListResourceHistoryUseCase,
  SaveReturnChecklistUseCase,
} from '../../application/use-cases/loan-contracts.use-cases.js';
import {
  ReservationsQueryDto,
  ResourceHistoryQueryDto,
  CopyHistoryQueryDto,
  SaveReturnChecklistDto,
} from '../dto/loan-contracts.dto.js';
import {
  LoanHistoryPageResponseDto,
  CopyHistoryPageResponseDto,
  ReservationsPageResponseDto,
  ReturnChecklistResponseDto,
} from '../dto/loans-response.dto.js';

@ApiTags('Préstamos')
@ApiBearerAuth()
@Controller('loans')
@UseGuards(AuthGuard)
export class LoansController {
  constructor(
    private readonly returnLoan: ReturnLoanUseCase,
    private readonly getLoan: GetLoanUseCase,
    private readonly listActiveLoans: ListActiveLoansUseCase,
    private readonly listUserHistory: ListUserLoanHistoryUseCase,
    private readonly listOverdueLoans: ListOverdueLoansUseCase,
    private readonly createReservation: CreateReservationUseCase,
    private readonly pickupReservation: PickupReservationUseCase,
    private readonly cancelReservationUseCase: CancelReservationUseCase,
    private readonly uploadLoanEvidence: UploadLoanEvidenceUseCase,
    private readonly listReservations: ListReservationsUseCase,
    private readonly listResourceHistory: ListResourceHistoryUseCase,
    private readonly listCopyHistory: ListCopyHistoryUseCase,
    private readonly saveChecklist: SaveReturnChecklistUseCase,
  ) {}

  @Get('reservations')
  @ApiQuery({ name: 'page', required: false, schema: { type: 'integer', minimum: 1, maximum: 21474836, default: 1 } })
  @ApiQuery({ name: 'limit', required: false, schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 } })
  @ApiQuery({ name: 'status', required: false, enum: ReservationStatus })
  @ApiQuery({ name: 'userId', required: false, type: String, format: 'uuid', description: 'USUARIO solo propio; personal puede filtrar cualquier titular.' })
  @ApiQuery({ name: 'copyId', required: false, type: String, format: 'uuid', description: 'ID del ejemplar, no del artículo.' })
  @ApiExtension('x-access-constraints', 'USUARIO: solo reservas propias. OPERADOR y ADMINISTRADOR: consulta operativa, filtrable por titular.')
  @ApiHttpErrors(400, 401, 403, 503)
  @ApiOkResponse({ type: ReservationsPageResponseDto })
  @ApiOperation({
    summary: 'Listar reservas',
    description:
      'USUARIO: solo propias. OPERADOR/ADMINISTRADOR: listado operativo filtrable. CONFIRMADA corresponde a activas; sin estado conserva historial, incluida VENCIDA. Antes de consultar procesa vencimientos con sanción LEVE única; fallo de política/persistencia devuelve 503. Orden fecha solicitada descendente e ID ascendente; paginación aplicada en persistencia.',
  })
  @ApiExtension('x-implementation-status', 'implemented')
  reservations(
    @Query() query: ReservationsQueryDto,
    @CurrentUser() user: AuthenticatedIdentity,
  ) {
    return this.listReservations.execute(query, user);
  }

  @Get('resource/:resourceId/history')
  @ApiQuery({ name: 'page', required: false, schema: { type: 'integer', minimum: 1, maximum: 21474836, default: 1 } })
  @ApiQuery({ name: 'limit', required: false, schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 } })
  @ApiQuery({ name: 'status', required: false, enum: LoanStatus })
  @ApiQuery({ name: 'copyId', required: false, schema: { type: 'string', format: 'uuid' } })
  @UseGuards(RolesGuard)
  @Roles(AccessRole.OPERATOR, AccessRole.ADMINISTRATOR)
  @ApiParam({
    name: 'resourceId',
    type: String,
    format: 'uuid',
    description:
      'ID del artículo del catálogo. Incluye todos sus ejemplares, también no disponibles.',
  })
  @ApiHttpErrors(400, 401, 403, 404)
  @ApiOkResponse({ type: LoanHistoryPageResponseDto })
  @ApiOperation({
    summary: 'Historial de préstamos del artículo',
    description:
      'Solo personal operativo. Proyecta titular, CUI, código de ejemplar y actor conocido exclusivamente aquí. copyId debe pertenecer al recurso. Orden inicio descendente e ID ascendente.',
  })
  @ApiExtension('x-implementation-status', 'implemented')
  resourceHistory(
    @Param('resourceId', new ParseUUIDPipe()) id: string,
    @Query() query: ResourceHistoryQueryDto,
  ) {
    return this.listResourceHistory.execute(id, query);
  }

  @Get('resource/:resourceId/copy-history')
  @UseGuards(RolesGuard)
  @Roles(AccessRole.OPERATOR, AccessRole.ADMINISTRATOR)
  @ApiParam({ name: 'resourceId', type: String, format: 'uuid' })
  @ApiQuery({ name: 'page', required: false, schema: { type: 'integer', minimum: 1, default: 1 } })
  @ApiQuery({ name: 'limit', required: false, schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 } })
  @ApiQuery({ name: 'copyId', required: false, schema: { type: 'string', format: 'uuid' } })
  @ApiHttpErrors(400, 401, 403, 404)
  @ApiOkResponse({ type: CopyHistoryPageResponseDto })
  @ApiOperation({ summary: 'Transiciones auditadas de ejemplares', description: 'Solo personal. Transiciones registradas, no estado inferido; orden fecha descendente, ID y ejemplar ascendentes.' })
  @ApiExtension('x-implementation-status', 'implemented')
  copyHistory(@Param('resourceId', new ParseUUIDPipe()) id: string, @Query() query: CopyHistoryQueryDto) {
    return this.listCopyHistory.execute(id, query);
  }

  @Post(':loanId/return-checklist')
  @UseGuards(RolesGuard)
  @Roles(AccessRole.OPERATOR, AccessRole.ADMINISTRATOR)
  @ApiParam({ name: 'loanId', type: String, format: 'uuid' })
  @ApiBody({ type: SaveReturnChecklistDto })
  @ApiCreatedResponse({ type: ReturnChecklistResponseDto })
  @ApiHttpErrors(400, 401, 403, 404, 409)
  @ApiOperation({
    summary: 'Guardar checklist antecedente de devolución',
    description:
      'Captura antecedente única e inmutable de un préstamo ACTIVO, auditada con actor JWT y snapshot original. No devuelve el préstamo, no aplica sanciones ni determina condición física final. Reintentos con iguales partes recuperan la captura original, incluso tras devolver; diferencias devuelven 409. Sin snapshot histórico solo admite parts vacío. El cierre exige una inspección FINAL nueva e independiente y no sustituye este antecedente.',
  })
  @ApiExtension('x-implementation-status', 'implemented')
  returnChecklist(
    @Param('loanId', new ParseUUIDPipe()) loanId: string,
    @Body() input: SaveReturnChecklistDto,
    @CurrentUser() user: AuthenticatedIdentity,
  ) {
    return this.saveChecklist.execute({
      loanId,
      actorId: user.userId,
      checkedAt: new Date(input.checkedAt),
      parts: input.parts,
    });
  }

  @ApiHttpErrors(400, 404, 409, 503)
  @Post('reservations')
  @ApiCreatedResponse({ type: ReservationResponseDto })
  @ApiBody({ type: CreateReservationDto })
  @ApiOperation({ summary: 'Confirmar una reserva de ejemplar' })
  @ApiExtension('x-implementation-status', 'implemented')
  createReservationEndpoint(
    @Body() input: CreateReservationDto,
    @CurrentUser() user: AuthenticatedIdentity,
  ) {
    return this.createReservation.execute({
      copyId: input.copyId,
      requestedAt: new Date(input.requestedAt),
      userId: user.userId,
    });
  }

  @ApiHttpErrors(404, 409, 503)
  @Post('reservations/:reservationId/pickup')
  @ApiCreatedResponse({ type: LoanResponseDto })
  @UseGuards(RolesGuard)
  @Roles(AccessRole.OPERATOR, AccessRole.ADMINISTRATOR)
  @ApiOperation({ summary: 'Registrar recogida y crear el préstamo' })
  @ApiExtension('x-implementation-status', 'implemented')
  pickup(@Param('reservationId', new ParseUUIDPipe()) reservationId: string) {
    return this.pickupReservation.execute({
      reservationId,
      pickedUpAt: new Date(),
    });
  }

  @ApiHttpErrors(400, 409, 503)
  @Delete('reservations/:reservationId')
  @ApiOkResponse({
    type: ReservationResponseDto,
    description: 'Solo puede cancelar el propietario de la reserva.',
  })
  @ApiBody({ type: CancelReservationDto })
  @ApiOperation({ summary: 'Cancelar una reserva confirmada' })
  @ApiExtension('x-implementation-status', 'implemented')
  cancelReservation(
    @Param('reservationId', new ParseUUIDPipe()) reservationId: string,
    @Body() input: CancelReservationDto,
    @CurrentUser() user: AuthenticatedIdentity,
  ) {
    return this.cancelReservationUseCase.execute({
      reservationId,
      reason: input.reason,
      userId: user.userId,
    });
  }

  @Get('active')
  @ApiOkResponse({ type: [LoanResponseDto] })
  @UseGuards(RolesGuard)
  @Roles(AccessRole.OPERATOR, AccessRole.ADMINISTRATOR)
  @ApiOperation({ summary: 'Consultar préstamos activos' })
  @ApiExtension('x-implementation-status', 'implemented')
  listActive() {
    return this.listActiveLoans.execute();
  }

  @Get('overdue')
  @ApiOkResponse({ type: [LoanResponseDto] })
  @ApiOperation({ summary: 'Consultar préstamos vencidos' })
  @UseGuards(RolesGuard)
  @Roles(AccessRole.OPERATOR, AccessRole.ADMINISTRATOR)
  @ApiExtension('x-implementation-status', 'implemented')
  listOverdue() {
    return this.listOverdueLoans.execute({ at: new Date() });
  }

  @ApiHttpErrors(403)
  @Get('user/:userId/history')
  @ApiOkResponse({
    type: [LoanResponseDto],
    description: 'Historial propio o consultado por personal operativo.',
  })
  @ApiOperation({ summary: 'Consultar historial de préstamos de un usuario' })
  @ApiExtension('x-implementation-status', 'implemented')
  listHistory(
    @Param('userId', new ParseUUIDPipe()) userId: string,
    @CurrentUser() user: AuthenticatedIdentity,
  ) {
    if (user.userId !== userId && user.role === AccessRole.USER) {
      throw new ForbiddenException(
        'No tiene permisos para consultar este historial.',
      );
    }
    return this.listUserHistory.execute({ userId });
  }

  @ApiHttpErrors(403, 404)
  @Get(':loanId')
  @ApiOkResponse({
    type: LoanResponseDto,
    description: 'Préstamo propio o consultado por personal operativo.',
  })
  @ApiOperation({ summary: 'Consultar préstamo' })
  @ApiExtension('x-implementation-status', 'implemented')
  async getById(
    @Param('loanId', new ParseUUIDPipe()) loanId: string,
    @CurrentUser() user: AuthenticatedIdentity,
  ) {
    const loan = await this.getLoan.execute({ loanId });
    if (loan.userId !== user.userId && user.role === AccessRole.USER) {
      throw new ForbiddenException(
        'No tiene permisos para consultar este préstamo.',
      );
    }
    return loan;
  }

  @Get(':loanId/return-policy')
  @UseGuards(RolesGuard)
  @Roles(AccessRole.OPERATOR, AccessRole.ADMINISTRATOR)
  @ApiParam({ name: 'loanId', type: String, format: 'uuid' })
  @ApiOkResponse({ type: ReturnPolicyResponseDto })
  @ApiHttpErrors(400, 401, 403, 404, 503)
  @ApiOperation({ summary: 'Consultar política histórica de devolución, sin escrituras' })
  @ApiExtension('x-implementation-status', 'implemented')
  returnPolicy(@Param('loanId', new ParseUUIDPipe()) loanId: string) {
    return this.returnLoan.readPolicy(loanId);
  }

  @Post(':loanId/close-incident')
  @HttpCode(201)
  @UseGuards(RolesGuard)
  @Roles(AccessRole.OPERATOR, AccessRole.ADMINISTRATOR)
  @ApiParam({ name: 'loanId', type: String, format: 'uuid' })
  @ApiBody({ type: CloseIncidentDto })
  @ApiCreatedResponse({ type: LoanResponseDto })
  @ApiHttpErrors(400, 401, 403, 404, 409, 503)
  @ApiOperation({ summary: 'Cerrar por pérdida o robo confirmado, sin devolución ficticia' })
  @ApiExtension('x-implementation-status', 'implemented')
  closeIncident(
    @Param('loanId', new ParseUUIDPipe()) loanId: string,
    @Body() input: CloseIncidentDto,
    @CurrentUser() user: AuthenticatedIdentity,
  ) {
    return this.returnLoan.closeIncident({
      loanId, requestId: input.requestId, kind: input.kind, confirmed: input.confirmed,
      description: input.description, evidenceIds: input.evidenceIds,
      actor: { accountId: user.accountId, userId: user.userId },
    });
  }

  @ApiHttpErrors(400, 401, 403, 404, 409, 503)
  @Post(':loanId/return')
  @HttpCode(201)
  @ApiCreatedResponse({ type: LoanResponseDto })
  @UseGuards(RolesGuard)
  @Roles(AccessRole.OPERATOR, AccessRole.ADMINISTRATOR)
  @ApiBody({ type: ReturnLoanDto })
  @ApiOperation({ summary: 'Registrar devolución' })
  @ApiExtension('x-implementation-status', 'implemented')
  registerReturn(
    @Param('loanId', new ParseUUIDPipe()) loanId: string,
    @Body() input: ReturnLoanDto,
    @CurrentUser() user: AuthenticatedIdentity,
  ) {
    return this.returnLoan.execute({
      loanId,
      requestId: input.requestId,
      inspection: input.inspection,
      observation: input.observation,
      actor: { accountId: user.accountId, userId: user.userId },
    });
  }

  @Post(':loanId/evidence')
  @HttpCode(200)
  @UseGuards(RolesGuard)
  @Roles(AccessRole.OPERATOR, AccessRole.ADMINISTRATOR)
  @UseInterceptors(
    FilesInterceptor('files', 10, {
      limits: { fileSize: 5 * 1024 * 1024, files: 10 },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['type', 'files'],
      properties: {
        type: {
          type: 'string',
          enum: ['ENTREGA', 'DEVOLUCION', 'DANO', 'PERDIDA'],
        },
        description: { type: 'string', maxLength: 1000 },
        files: {
          type: 'array',
          items: { type: 'string', format: 'binary' },
        },
      },
    },
  })
  @ApiOkResponse({ type: [LoanEvidenceResponseDto] })
  @ApiOperation({ summary: 'Adjuntar evidencias fotográficas al préstamo' })
  @ApiExtension('x-implementation-status', 'implemented')
  uploadEvidence(
    @Param('loanId', new ParseUUIDPipe()) loanId: string,
    @Body() input: UploadLoanEvidenceDto,
    @UploadedFiles() files: Express.Multer.File[],
    @CurrentUser() user: AuthenticatedIdentity,
  ) {
    return this.uploadLoanEvidence.execute({
      loanId,
      type: input.type,
      description: input.description,
      files,
      accountId: user.accountId,
    });
  }

  @Get(':loanId/evidence')
  @ApiOkResponse({ type: [LoanEvidenceResponseDto] })
  @ApiOperation({ summary: 'Consultar evidencias del préstamo' })
  @ApiExtension('x-implementation-status', 'implemented')
  listEvidence(
    @Param('loanId', new ParseUUIDPipe()) loanId: string,
    @CurrentUser() user: AuthenticatedIdentity,
  ) {
    return this.getLoan.execute({ loanId }).then((loan) => {
      if (loan.userId !== user.userId && user.role === AccessRole.USER) {
        throw new ForbiddenException('No tiene permisos para consultar este préstamo.');
      }
      return this.uploadLoanEvidence.list(loanId);
    });
  }
}
