import { Module } from '@nestjs/common';
import { ReinsuranceModule } from '../reinsurance/reinsurance.module';
import { AccountsService } from './accounts.service';
import { BankService } from './bank.service';
import { CloseService } from './close.service';
import { FinanceController } from './finance.controller';
import { JournalService } from './journal.service';
import { SettingsService } from './settings.service';

/** Month close, bank, journals, management accounts and dated rules (ADR-019). */
@Module({ imports: [ReinsuranceModule], controllers: [FinanceController], providers: [CloseService, AccountsService, JournalService, BankService, SettingsService], exports: [CloseService, AccountsService, BankService, SettingsService] })
export class FinanceModule {}
