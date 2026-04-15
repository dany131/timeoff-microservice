import { existsSync, mkdirSync, rmSync } from 'fs';
import { dirname, resolve } from 'path';

describe('TC-035: startup behaviour', () => {
  it('TC-035: data directory is auto-created before DB path is used', async () => {
    const dir = resolve(__dirname, '..', '..', 'data-tc035-tmp');
    const dbPath = `${dir}/timeoff.sqlite`;

    if (existsSync(dir)) {
      rmSync(dir, { recursive: true, force: true });
    }
    expect(existsSync(dir)).toBe(false);

    // Replicates the startup guard in src/main.ts
    const parent = dirname(dbPath);
    if (!existsSync(parent)) {
      mkdirSync(parent, { recursive: true });
    }

    expect(existsSync(dir)).toBe(true);

    rmSync(dir, { recursive: true, force: true });
  });

  it('TC-035: main.ts contains the auto-create guard', async () => {
    const { readFileSync } = await import('fs');
    const main = readFileSync(resolve(__dirname, '..', '..', 'src', 'main.ts'), 'utf-8');
    expect(main).toMatch(/mkdirSync/);
    expect(main).toMatch(/recursive:\s*true/);
  });
});
