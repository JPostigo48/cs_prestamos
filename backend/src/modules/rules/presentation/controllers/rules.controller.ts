import { ApiHttpErrors } from '../../../../shared/presentation/openapi/api-http-errors.decorator.js';
import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import {
  ApiExtension,
  ApiOperation,
  ApiBody,
  ApiTags,
  ApiCreatedResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import {
  UsageRuleResponseDto,
  RuleVersionResponseDto,
} from '../dto/rules-response.dto.js';
import { CreateRuleUseCase } from '../../application/use-cases/create-rule.use-case.js';
import { ListActiveRulesUseCase } from '../../application/use-cases/list-active-rules.use-case.js';
import { SetRuleStatusUseCase } from '../../application/use-cases/set-rule-status.use-case.js';
import { UpdateRuleUseCase } from '../../application/use-cases/update-rule.use-case.js';
import {
  CreateRuleDto,
  SetRuleStatusDto,
  UpdateRuleDto,
} from '../dto/rule.dto.js';
import { AuthGuard } from '../../../auth/presentation/guards/auth.guard.js';
import { RolesGuard } from '../../../auth/presentation/guards/roles.guard.js';
import { Roles } from '../../../auth/presentation/decorators/roles.decorator.js';
import { AccessRole } from '../../../auth/domain/entities/access-account.js';
import { readOfficialPolicyEffect } from '../../domain/official-policy.catalog.js';
import { TermsRepository } from '../../domain/repositories/terms.repository.js';

@ApiTags('Reglas y términos')
@Controller('rules')
@UseGuards(AuthGuard, RolesGuard)
@Roles(AccessRole.ADMINISTRATOR)
export class RulesController {
  constructor(
    private readonly createRule: CreateRuleUseCase,
    private readonly updateRule: UpdateRuleUseCase,
    private readonly setRuleStatus: SetRuleStatusUseCase,
    private readonly listActiveRules: ListActiveRulesUseCase,
    private readonly terms: TermsRepository,
  ) {}

  @ApiHttpErrors(400)
  @Post()
  @ApiCreatedResponse({ type: UsageRuleResponseDto })
  @ApiBody({ type: CreateRuleDto })
  @ApiOperation({ summary: 'Registrar regla de uso' })
  @ApiExtension('x-implementation-status', 'implemented')
  create(@Body() input: CreateRuleDto) {
    return this.createRule.execute(input);
  }

  @ApiHttpErrors(400)
  @Put(':ruleId')
  @ApiOkResponse({ type: RuleVersionResponseDto })
  @ApiBody({ type: UpdateRuleDto })
  @ApiOperation({ summary: 'Modificar regla de uso' })
  @ApiExtension('x-implementation-status', 'implemented')
  update(@Param('ruleId') ruleId: string, @Body() input: UpdateRuleDto) {
    return this.updateRule.execute({
      ruleId,
      title: input.title,
      description: input.description,
      penaltyPercentage: input.penaltyPercentage,
      consequence: input.consequence,
      suspensionType: input.suspensionType,
      suspensionDays: input.suspensionDays,
    });
  }

  @ApiHttpErrors(400)
  @Patch(':ruleId/status')
  @ApiOkResponse({ type: RuleVersionResponseDto })
  @ApiBody({ type: SetRuleStatusDto })
  @ApiOperation({ summary: 'Cambiar estado de una regla' })
  @ApiExtension('x-implementation-status', 'implemented')
  setStatus(@Param('ruleId') ruleId: string, @Body() input: SetRuleStatusDto) {
    return this.setRuleStatus.execute({ ruleId, status: input.status });
  }

  @Get('active')
  @ApiOkResponse({ type: [RuleVersionResponseDto] })
  @ApiOperation({ summary: 'Consultar reglas vigentes' })
  @ApiExtension('x-implementation-status', 'implemented')
  listActive() {
    return this.listActiveRules.execute();
  }

  @Get('direct')
  @ApiOkResponse({ type: [RuleVersionResponseDto] })
  @ApiOperation({ summary: 'Listar únicamente políticas vigentes de aplicación directa' })
  @ApiExtension('x-implementation-status', 'implemented')
  async listDirect() {
    const publication = await this.terms.readPublicVersion();
    if (!publication || publication.policiesStatus !== 'COMPLETE' || !publication.publishedAt ||
      Date.parse(publication.publishedAt) > Date.now()) return [];
    const published = new Set(publication.policies.filter(p => p.kind === 'DIRECT').map(p => p.id));
    const versions = await this.listActiveRules.execute();
    return versions.filter((version) => published.has(version.id) &&
      readOfficialPolicyEffect(version.description)?.kind === 'DIRECT');
  }
}
