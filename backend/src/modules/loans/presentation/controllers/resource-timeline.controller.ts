import { Controller, Get, Param, ParseUUIDPipe, Query, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiParam, ApiQuery, ApiTags } from '@nestjs/swagger';
import { AuthGuard } from '../../../auth/presentation/guards/auth.guard.js';
import { RolesGuard } from '../../../auth/presentation/guards/roles.guard.js';
import { Roles } from '../../../auth/presentation/decorators/roles.decorator.js';
import { ApiHttpErrors } from '../../../../shared/presentation/openapi/api-http-errors.decorator.js';
import { AccessRole } from '../../../auth/domain/entities/access-account.js';
import { ResourceTimelineReader, TimelineType } from '../../domain/repositories/resource-timeline.js';
import { ResourceTimelineQueryDto, TimelinePageDto } from '../dto/resource-timeline.dto.js';

@ApiTags('loans')
@Controller('loans/resource')
@UseGuards(AuthGuard, RolesGuard)
@Roles(AccessRole.OPERATOR, AccessRole.ADMINISTRATOR)
export class ResourceTimelineController {
  constructor(private readonly timeline: ResourceTimelineReader) {}

  @Get(':resourceId/timeline')
  @ApiParam({ name: 'resourceId', type: String, format: 'uuid' })
  @ApiQuery({ name: 'page', required: false, schema: { type: 'integer', minimum: 1, maximum: 21474836, default: 1 } })
  @ApiQuery({ name: 'limit', required: false, schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 } })
  @ApiQuery({ name: 'copyId', required: false, schema: { type: 'string', format: 'uuid' }, description: 'Ejemplar perteneciente al recurso.' })
  @ApiQuery({ name: 'type', required: false, enum: TimelineType, description: 'INCIDENCIA incluye devoluciones con daño o faltantes, sin duplicarlas.' })
  @ApiHttpErrors(400, 401, 403, 404, 503)
  @ApiOkResponse({ type: TimelinePageDto })
  @ApiOperation({
    summary: 'Historial operativo unificado del recurso',
    description: 'Solo OPERADOR y ADMINISTRADOR. Incluye el detalle operativo de cada hecho de la página. Orden por fecha efectiva descendente, tipo, origen, ID de origen y ordinal ascendentes. Total exacto del conjunto filtrado; no incluye evidencia ni identificadores personales. Requiere PostgreSQL 16 o superior para validar texto de auditoría histórico.',
  })
  list(@Param('resourceId', new ParseUUIDPipe()) resourceId: string, @Query() query: ResourceTimelineQueryDto): Promise<TimelinePageDto> {
    return this.timeline.list(resourceId, query);
  }
}
