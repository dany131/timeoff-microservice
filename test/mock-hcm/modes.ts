export type HcmMode =
  | 'normal'
  | 'latency'
  | 'failure'
  | 'rejection'
  | 'drift'
  | 'unreliable'
  | 'malformed';

export interface ModeConfig {
  mode: HcmMode;
  delay_ms?: number;
  failure_rate?: number;
  drift_employee?: string;
  drift_location?: string;
  drift_leave_type?: string;
  drift_amount?: number;
}

export const DEFAULT_MODE: ModeConfig = { mode: 'normal' };

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
