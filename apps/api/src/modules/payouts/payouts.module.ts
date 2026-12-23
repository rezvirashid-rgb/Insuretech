import { Global, Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PayoutService } from './payout.service';
import { PayoutsController, WalletController } from './payouts.controller';
import { WalletService } from './wallet.service';

/** One way out for all money to people. Global, because claims, refunds, events and rewards all use it. */
@Global()
@Module({ imports: [AuthModule], controllers: [PayoutsController, WalletController], providers: [PayoutService, WalletService], exports: [PayoutService, WalletService] })
export class PayoutsModule {}
