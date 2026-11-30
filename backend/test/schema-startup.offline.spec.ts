import 'reflect-metadata';
import { Controller, Get, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import postgres from '@prisma/orm-postgres/runtime';
import type { Contract } from '../prisma/contract.d.ts';
import contractJson from '../prisma/contract.json' with { type: 'json' };
import { PrismaService } from '../src/shared/infrastructure/prisma/prisma.service.js';
import { SchemaCapabilities } from '../src/shared/infrastructure/prisma/schema-capabilities.js';
import { completeLoanSchema } from './helpers/loan-schema.js';

vi.mock('dotenv/config', () => ({}));
const native = postgres<Contract>({ contractJson });

@Module({})
class EmptyModule {}

@Controller('schema-fixture')
class SchemaFixtureController {
  constructor(private readonly prisma: PrismaService) {}
  @Get()
  async read() {
    await this.prisma.schemaCapabilities.assert('loanEpisodes', 'request');
    return { ready: true };
  }
}

describe('Nest startup schema gate (offline)', () => {
  it.each(['compatible', 'mismatch', 'indeterminate', 'connection'] as const)(
    '%s: connect, inspect, jobs and listen in order; never run jobs on failure',
    async (scenario) => {
      const events: string[] = [];
      const metadata = completeLoanSchema();
      if (scenario === 'mismatch') metadata.constraints = metadata.constraints.filter(c => c.name !== 'incumplimientos_reservaId_key');
      const query = vi.fn(async () => {
        events.push('inspect');
        if (scenario === 'indeterminate') throw new Error('private URL');
        return [{ metadata: JSON.stringify(metadata) }];
      });
      const client = {
        raw: native.raw,
        runtime: () => ({ query }),
        connect: vi.fn(async () => {
          events.push('connect');
          if (scenario === 'connection') throw new Error('private URL');
        }),
      };
      const capabilities = new SchemaCapabilities(client as never);
      const prisma = {
        client,
        schemaCapabilities: capabilities,
        onModuleInit: PrismaService.prototype.onModuleInit,
        assertSchemaReady: PrismaService.prototype.assertSchemaReady,
      };
      const overdueJob = { onApplicationBootstrap: () => { events.push('overdue'); } };
      const expiryJob = { onApplicationBootstrap: () => { events.push('expiry'); } };
      const module = await Test.createTestingModule({ imports: [EmptyModule], controllers: [SchemaFixtureController], providers: [
        { provide: PrismaService, useValue: prisma },
        { provide: 'OVERDUE_JOB', useValue: overdueJob },
        { provide: 'EXPIRY_JOB', useValue: expiryJob },
      ] }).compile();
      const app = module.createNestApplication();
      const listen = vi.spyOn(app, 'listen');
      try {
        if (scenario !== 'compatible') {
          await expect(app.init()).rejects.toMatchObject(scenario === 'connection'
            ? { message: 'SCHEMA_PREFLIGHT_CONNECTION_UNAVAILABLE' }
            : { response: { diagnostic: scenario === 'mismatch' ? 'SCHEMA_INCOMPLETE' : 'SCHEMA_UNKNOWN' } });
          expect(events).toEqual(scenario === 'connection' ? ['connect'] : ['connect', 'inspect']);
          expect(query).toHaveBeenCalledTimes(scenario === 'connection' ? 0 : 1);
          expect(events).not.toContain('overdue');
          expect(events).not.toContain('expiry');
          expect(listen).not.toHaveBeenCalled();
        } else {
          await app.init();
          expect(events).toEqual(['connect', 'inspect', 'overdue', 'expiry']);
          await Promise.all([
            prisma.assertSchemaReady.call(prisma),
            capabilities.assert('loanEpisodes', 'request'),
            capabilities.assert('copyPhysicalState', 'transaction', { query: vi.fn() } as never),
          ]);
          await request(app.getHttpServer()).get('/schema-fixture').expect(200, { ready: true });
          expect(query).toHaveBeenCalledOnce();
        }
      } finally {
        await app.close();
      }
    },
  );
});
