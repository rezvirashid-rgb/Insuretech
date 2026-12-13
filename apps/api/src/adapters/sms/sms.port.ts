export interface SmsMessageInput { to: string; body: string; kind?: string }
/** Port (ADR-007). Real gateway adapters implement the same contract. */
export abstract class SmsPort {
  abstract send(msg: SmsMessageInput): Promise<void>;
}
