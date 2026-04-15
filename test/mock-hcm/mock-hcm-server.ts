import express, { Express, NextFunction, Request, Response } from 'express';
import { Server } from 'http';
import { HcmState } from './hcm-state';
import { DEFAULT_MODE, HcmMode, ModeConfig, sleep } from './modes';

export class MockHcmServer {
  public readonly state = new HcmState();
  private mode: ModeConfig = { ...DEFAULT_MODE };
  private server: Server | null = null;
  public readonly app: Express;
  public requestCount = 0;

  constructor(private readonly port: number = 4000) {
    this.app = express();
    this.app.use(express.json({ limit: '1mb' }));
    this.app.use((_req, _res, next) => {
      this.requestCount++;
      next();
    });
    this.setupRoutes();
  }

  setMode(mode: ModeConfig | HcmMode, config: Partial<ModeConfig> = {}): void {
    if (typeof mode === 'string') {
      this.mode = { mode, ...config };
    } else {
      this.mode = mode;
    }
  }

  getMode(): ModeConfig {
    return this.mode;
  }

  private applyMode =
    () =>
    async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      const m = this.mode;
      if (req.path.startsWith('/admin')) return next();

      if (m.mode === 'latency' && m.delay_ms) {
        await sleep(m.delay_ms);
      }
      if (m.mode === 'failure') {
        const rate = m.failure_rate ?? 1.0;
        if (Math.random() < rate) {
          res.status(500).json({ error: 'INTERNAL_ERROR', message: 'HCM unavailable' });
          return;
        }
      }
      if (m.mode === 'rejection') {
        res.status(400).json({ error: 'REJECTED', message: 'HCM in rejection mode' });
        return;
      }
      if (m.mode === 'malformed' && req.method === 'POST' && req.path.includes('/time-off')) {
        res.status(200).json({ nonsense: 'no reference_id here' });
        return;
      }
      next();
    };

  private setupRoutes(): void {
    this.app.use(this.applyMode());

    this.app.get('/api/employees/:employeeId/balances', (req, res) => {
      const balances = this.state.getBalancesFor(req.params.employeeId);
      res.json({ employee_id: req.params.employeeId, balances });
    });

    this.app.post('/api/employees/:employeeId/time-off', (req, res) => {
      const employeeId = req.params.employeeId;
      const { location_id, leave_type, days, start_date, end_date } = req.body;

      if (!location_id || !leave_type || days === undefined) {
        return res.status(400).json({ error: 'BAD_REQUEST', message: 'Missing fields' });
      }

      const existing = this.state.getBalance(employeeId, location_id, leave_type);

      if (this.mode.mode !== 'unreliable') {
        if (existing === null) {
          return res.status(422).json({
            error: 'INVALID_DIMENSION',
            message: `No balance found for employee ${employeeId} at location ${location_id}`,
          });
        }
        if (existing < days) {
          return res.status(400).json({
            error: 'INSUFFICIENT_BALANCE',
            message: `Requested ${days} days but only ${existing} available`,
            current_balance: existing,
          });
        }
      }

      const filing = this.state.fileTimeOff({
        employee_id: employeeId,
        location_id,
        leave_type,
        days,
        start_date,
        end_date,
      });

      if (this.mode.mode === 'drift' && this.mode.drift_employee && this.mode.drift_amount) {
        this.state.modifyBalance(
          this.mode.drift_employee,
          this.mode.drift_location || location_id,
          this.mode.drift_leave_type || leave_type,
          this.mode.drift_amount,
        );
      }

      return res.json({
        reference_id: filing.reference_id,
        status: 'ACCEPTED',
        remaining_balance: this.state.getBalance(employeeId, location_id, leave_type) ?? 0,
      });
    });

    this.app.post('/api/batch/balances', (_req, res) => {
      res.json({ records: this.state.getAllBalances() });
    });

    this.app.post('/admin/mode', (req, res) => {
      this.setMode(req.body.mode, req.body.config || {});
      res.json({ mode: this.mode });
    });

    this.app.post('/admin/modify-balance', (req, res) => {
      const { employee_id, location_id, leave_type, delta } = req.body;
      this.state.modifyBalance(employee_id, location_id, leave_type, delta);
      res.json({
        balance: this.state.getBalance(employee_id, location_id, leave_type),
      });
    });

    this.app.post('/admin/set-balance', (req, res) => {
      const { employee_id, location_id, leave_type, balance } = req.body;
      this.state.setBalance(employee_id, location_id, leave_type, balance);
      res.json({ ok: true });
    });

    this.app.post('/admin/reset', (_req, res) => {
      this.state.reset();
      this.mode = { ...DEFAULT_MODE };
      this.requestCount = 0;
      res.json({ ok: true });
    });

    this.app.get('/admin/filings', (_req, res) => {
      res.json({ filings: this.state.filings });
    });

    this.app.get('/admin/health', (_req, res) => {
      res.json({ healthy: true, mode: this.mode });
    });
  }

  async start(): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      this.server = this.app.listen(this.port, (err?: Error) => {
        if (err) reject(err);
        else resolve();
      });
    });
  }

  async stop(): Promise<void> {
    if (!this.server) return;
    await new Promise<void>((resolve, reject) => {
      this.server!.close((err) => (err ? reject(err) : resolve()));
    });
    this.server = null;
  }

  get url(): string {
    return `http://localhost:${this.port}`;
  }
}
