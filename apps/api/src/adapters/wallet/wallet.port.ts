export const WALLET_COMPANIES = ['BKASH', 'NAGAD', 'ROCKET'] as const;
export type WalletCompany = (typeof WALLET_COMPANIES)[number];
export interface TransferIn { reference: string; provider: string; account: string; amountPaisa: number }
/** UNCLEAR: we do not know whether the money left. Never send again on UNCLEAR; ask first. */
export type SendResult = { status: 'PAID' } | { status: 'FAILED'; reason: string } | { status: 'UNCLEAR' };
/** NOT_FOUND: the company is sure that it never received the order, so a new one is safe. */
export type AskResult = SendResult | { status: 'NOT_FOUND' };

/** Port (ADR-007, ADR-023). A real wallet company or bank implements the same contract. The reference makes a repeated order harmless. */
export abstract class WalletPort {
  abstract checkName(provider: string, account: string, name: string): Promise<'MATCH' | 'DIFFERENT' | 'NO_WALLET'>;
  abstract send(t: TransferIn): Promise<SendResult>;
  abstract ask(reference: string): Promise<AskResult>;
  /** What is left in our own account with that company. */
  abstract balance(provider: string): Promise<number>;
}
