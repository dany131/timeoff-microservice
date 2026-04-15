import { HttpService } from '@nestjs/axios';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { firstValueFrom } from 'rxjs';
import { CORRELATION_ID_HEADER, getCorrelationId } from '@common/context/correlation-context';

export interface HcmTimeOffPayload {
  employee_id: string;
  location_id: string;
  leave_type: string;
  days: number;
  start_date: string;
  end_date: string;
}

export interface HcmTimeOffResponse {
  reference_id: string;
  status: string;
  remaining_balance: number;
}

export interface HcmBalanceRecord {
  location_id: string;
  leave_type: string;
  balance: number;
}

export interface HcmBalanceResponse {
  employee_id: string;
  balances: HcmBalanceRecord[];
}

export class HcmApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly errorCode: string,
    message: string,
  ) {
    super(message);
    this.name = 'HcmApiError';
  }

  get isRetryable(): boolean {
    return this.status === 0 || this.status >= 500;
  }
}

interface AxiosLikeError {
  message?: string;
  response?: {
    status: number;
    data?: { error?: string; message?: string };
  };
}

function toHcmApiError(error: unknown): HcmApiError {
  if (error instanceof HcmApiError) return error;
  const e = error as AxiosLikeError;
  if (e && e.response) {
    return new HcmApiError(
      e.response.status,
      e.response.data?.error || 'UNKNOWN',
      e.response.data?.message || 'HCM error',
    );
  }
  return new HcmApiError(0, 'NETWORK_ERROR', e?.message || 'network');
}

@Injectable()
export class HcmApiClient {
  private readonly logger = new Logger(HcmApiClient.name);

  constructor(
    private readonly http: HttpService,
    private readonly config: ConfigService,
  ) {}

  private get baseUrl(): string {
    return this.config.get<string>('HCM_API_BASE_URL', 'http://localhost:4000/api');
  }
  private get apiKey(): string {
    return this.config.get<string>('HCM_API_KEY', 'test-api-key');
  }
  private get timeout(): number {
    return this.config.get<number>('HCM_API_TIMEOUT_MS', 5000);
  }

  private buildHeaders(): Record<string, string> {
    const headers: Record<string, string> = { 'X-API-Key': this.apiKey };
    const correlationId = getCorrelationId();
    if (correlationId) headers[CORRELATION_ID_HEADER] = correlationId;
    return headers;
  }

  /** Submits a time-off filing to HCM. Throws HcmApiError on network, HTTP, or malformed-body failures. */
  async submitTimeOff(payload: HcmTimeOffPayload): Promise<HcmTimeOffResponse> {
    try {
      const response = await firstValueFrom(
        this.http.post<HcmTimeOffResponse>(
          `${this.baseUrl}/employees/${payload.employee_id}/time-off`,
          payload,
          {
            headers: this.buildHeaders(),
            timeout: this.timeout,
          },
        ),
      );
      const body = response.data;
      if (!body || typeof body !== 'object' || !body.reference_id) {
        throw new HcmApiError(
          200,
          'MALFORMED_RESPONSE',
          `HCM returned 200 with missing reference_id in response body: ${JSON.stringify(body)}`,
        );
      }
      return body;
    } catch (error: unknown) {
      const apiError = toHcmApiError(error);
      this.logger.warn(
        `submitTimeOff failed for ${payload.employee_id}: ${apiError.status} ${apiError.errorCode} — ${apiError.message}`,
      );
      throw apiError;
    }
  }

  /** Real-time balance query against HCM. Throws HcmApiError on failure. */
  async getBalance(employeeId: string): Promise<HcmBalanceResponse> {
    try {
      const response = await firstValueFrom(
        this.http.get<HcmBalanceResponse>(`${this.baseUrl}/employees/${employeeId}/balances`, {
          headers: this.buildHeaders(),
          timeout: this.timeout,
        }),
      );
      return response.data;
    } catch (error: unknown) {
      const apiError = toHcmApiError(error);
      this.logger.warn(
        `getBalance failed for ${employeeId}: ${apiError.status} ${apiError.errorCode} — ${apiError.message}`,
      );
      throw apiError;
    }
  }
}
