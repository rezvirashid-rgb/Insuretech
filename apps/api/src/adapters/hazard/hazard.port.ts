export type Danger = 'FLOOD' | 'EARTHQUAKE';
export interface Station { station: string; danger: Danger }
export interface NewReading { station: string; metric: 'LEVEL' | 'FLOODED' | 'SHAKING'; kind: 'MEASURED' | 'FORECAST'; source: string; value: number; at: Date; revision?: number; doubtful?: boolean }

/** River levels in centimetres, flooded land in percent, shaking in tenths. The official sources replace the stand-in. */
export abstract class HazardPort {
  /** Everything published after `from`, up to and including `to`. */
  abstract since(stations: Station[], from: Date, to: Date): Promise<NewReading[]>;
}
