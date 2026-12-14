import { Module } from '@nestjs/common';
import { LegacyController } from './integration.controller';
import { LegacyCoreAdapter } from './legacy-core.adapter';
import { LegacySyncService } from './legacy-sync.service';

@Module({ controllers: [LegacyController], providers: [LegacyCoreAdapter, LegacySyncService], exports: [LegacySyncService] })
export class IntegrationModule {}
