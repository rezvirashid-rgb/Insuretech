/** Turns what a caller says into words. A real supplier plugs in here; no audio exists in this version. */
export abstract class SpeechPort {
  /** `confidence` 0 to 1. A supplier is weakest on dialect and noise, so the caller of this must not trust a low one. */
  abstract hear(said: string, noise: number): Promise<{ text: string; confidence: number }>;
}
