import { createHash } from 'node:crypto';
import { SpeechPort } from './speech.port';

/** Text stand-in for speech recognition. On a noisy line it loses words on purpose, the same words every time. */
export class MockSpeechAdapter extends SpeechPort {
  async hear(said: string, noise: number) {
    const words = said.trim().split(/\s+/).filter(Boolean);
    let lost = 0;
    const text = words.map((w, i) => (createHash('sha256').update(`${i}:${w}`).digest()[0] / 255 < noise ? (lost++, '…') : w)).join(' ');
    return { text, confidence: words.length ? 1 - lost / words.length : 0 };
  }
}
