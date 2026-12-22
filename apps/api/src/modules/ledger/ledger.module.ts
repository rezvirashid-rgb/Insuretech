import { Global, Module } from '@nestjs/common';
import { FingerprintService } from './fingerprint.service';
import { BooksController, LedgerController } from './ledger.controller';
import { LedgerService } from './ledger.service';
import { PolicyVersionService } from './policy-version.service';
import { RecordsService } from './records.service';

/** The kernel: contract versions, money, decisions and evidence. Global, because every line of business uses it. */
@Global()
@Module({ controllers: [LedgerController, BooksController], providers: [LedgerService, PolicyVersionService, RecordsService, FingerprintService], exports: [LedgerService, PolicyVersionService, RecordsService, FingerprintService] })
export class LedgerModule {}
