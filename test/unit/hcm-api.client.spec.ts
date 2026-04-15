import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { of, throwError } from 'rxjs';
import { HcmApiClient, HcmApiError } from '@hcm/hcm-api.client';

type MockFn = ReturnType<typeof jest.fn>;

interface MockHttpService {
  post: MockFn;
  get: MockFn;
}

interface MockConfigService {
  get: <T>(key: string, defaultValue: T) => T;
}

describe('HcmApiClient', () => {
  let client: HcmApiClient;
  let http: MockHttpService;
  let config: MockConfigService;

  beforeEach(() => {
    http = {
      post: jest.fn(),
      get: jest.fn(),
    };
    config = {
      get: <T>(k: string, d: T): T => {
        if (k === 'HCM_API_BASE_URL') return 'http://hcm.test/api' as unknown as T;
        if (k === 'HCM_API_KEY') return 'secret' as unknown as T;
        if (k === 'HCM_API_TIMEOUT_MS') return 2000 as unknown as T;
        return d;
      },
    };
    client = new HcmApiClient(http as unknown as HttpService, config as unknown as ConfigService);
  });

  it('submitTimeOff success returns parsed response', async () => {
    http.post.mockReturnValue(
      of({
        data: {
          reference_id: 'HCM-1',
          status: 'ACCEPTED',
          remaining_balance: 5,
        },
      }),
    );
    const res = await client.submitTimeOff({
      employee_id: 'E',
      location_id: 'L',
      leave_type: 'VACATION',
      days: 3,
      start_date: '2030-01-01',
      end_date: '2030-01-03',
    });
    expect(res.reference_id).toBe('HCM-1');
    const [, , config2] = http.post.mock.calls[0];
    expect(config2.headers['X-API-Key']).toBe('secret');
  });

  it('4xx throws non-retryable error', async () => {
    http.post.mockReturnValue(
      throwError(() => ({
        response: {
          status: 400,
          data: { error: 'INSUFFICIENT_BALANCE', message: 'no' },
        },
      })),
    );
    await expect(
      client.submitTimeOff({
        employee_id: 'E',
        location_id: 'L',
        leave_type: 'V',
        days: 1,
        start_date: '',
        end_date: '',
      }),
    ).rejects.toMatchObject({
      status: 400,
      errorCode: 'INSUFFICIENT_BALANCE',
    });
    let err: HcmApiError | undefined;
    try {
      await client.submitTimeOff({
        employee_id: 'E',
        location_id: 'L',
        leave_type: 'V',
        days: 1,
        start_date: '',
        end_date: '',
      });
    } catch (e) {
      err = e as HcmApiError;
    }
    expect(err!.isRetryable).toBe(false);
  });

  it('5xx throws retryable error', async () => {
    http.post.mockReturnValue(
      throwError(() => ({
        response: {
          status: 503,
          data: { error: 'UNAVAILABLE', message: 'down' },
        },
      })),
    );
    let err: HcmApiError | undefined;
    try {
      await client.submitTimeOff({
        employee_id: 'E',
        location_id: 'L',
        leave_type: 'V',
        days: 1,
        start_date: '',
        end_date: '',
      });
    } catch (e) {
      err = e as HcmApiError;
    }
    expect(err!.status).toBe(503);
    expect(err!.isRetryable).toBe(true);
  });

  it('network error throws retryable error (status=0)', async () => {
    http.post.mockReturnValue(throwError(() => ({ message: 'ECONNREFUSED' })));
    let err: HcmApiError | undefined;
    try {
      await client.submitTimeOff({
        employee_id: 'E',
        location_id: 'L',
        leave_type: 'V',
        days: 1,
        start_date: '',
        end_date: '',
      });
    } catch (e) {
      err = e as HcmApiError;
    }
    expect(err!.status).toBe(0);
    expect(err!.isRetryable).toBe(true);
  });

  it('getBalance returns parsed payload', async () => {
    http.get.mockReturnValue(
      of({
        data: {
          employee_id: 'E',
          balances: [{ location_id: 'L1', leave_type: 'VACATION', balance: 5 }],
        },
      }),
    );
    const res = await client.getBalance('E');
    expect(res.balances[0].balance).toBe(5);
  });
});
