export interface HcmFiling {
  reference_id: string;
  employee_id: string;
  location_id: string;
  leave_type: string;
  days: number;
  start_date: string;
  end_date: string;
}

export interface HcmBatchRecord {
  employee_id: string;
  location_id: string;
  leave_type: string;
  balance: number;
}

export class HcmState {
  private balances = new Map<string, number>();
  public filings: HcmFiling[] = [];
  private refCounter = 1000;

  private key(e: string, l: string, t: string): string {
    return `${e}|${l}|${t}`;
  }

  setBalance(employee_id: string, location_id: string, leave_type: string, balance: number): void {
    this.balances.set(this.key(employee_id, location_id, leave_type), balance);
  }

  getBalance(employee_id: string, location_id: string, leave_type: string): number | null {
    const k = this.key(employee_id, location_id, leave_type);
    return this.balances.has(k) ? this.balances.get(k)! : null;
  }

  getBalancesFor(employee_id: string): HcmBatchRecord[] {
    const out: HcmBatchRecord[] = [];
    for (const [k, balance] of this.balances) {
      const [eid, lid, lt] = k.split('|');
      if (eid === employee_id) {
        out.push({
          employee_id: eid,
          location_id: lid,
          leave_type: lt,
          balance,
        });
      }
    }
    return out;
  }

  getAllBalances(): HcmBatchRecord[] {
    const out: HcmBatchRecord[] = [];
    for (const [k, balance] of this.balances) {
      const [eid, lid, lt] = k.split('|');
      out.push({
        employee_id: eid,
        location_id: lid,
        leave_type: lt,
        balance,
      });
    }
    return out;
  }

  fileTimeOff(filing: Omit<HcmFiling, 'reference_id'>): HcmFiling {
    const k = this.key(filing.employee_id, filing.location_id, filing.leave_type);
    const current = this.balances.get(k) ?? 0;
    this.balances.set(k, parseFloat((current - filing.days).toFixed(2)));
    const ref: HcmFiling = {
      reference_id: `HCM-${++this.refCounter}`,
      ...filing,
    };
    this.filings.push(ref);
    return ref;
  }

  modifyBalance(employee_id: string, location_id: string, leave_type: string, delta: number): void {
    const k = this.key(employee_id, location_id, leave_type);
    const cur = this.balances.get(k) ?? 0;
    this.balances.set(k, parseFloat((cur + delta).toFixed(2)));
  }

  reset(): void {
    this.balances.clear();
    this.filings = [];
    this.refCounter = 1000;
  }
}
