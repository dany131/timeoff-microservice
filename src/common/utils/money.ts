export function round2(n: number): number {
  return parseFloat(Number(n).toFixed(2));
}

export function addDays(a: number, b: number): number {
  return round2((a || 0) + (b || 0));
}

export function subDays(a: number, b: number): number {
  return round2((a || 0) - (b || 0));
}
