import { ServiceUnavailableException } from '@nestjs/common';
export function assertSandboxFinance(write = false) {
 let test = false; try { test = new URL(process.env.DATABASE_URL ?? '').pathname.endsWith('_test'); } catch { /* closed */ }
 if (process.env.FINANCE_SANDBOX_ENABLED !== 'true' || process.env.NODE_ENV !== 'test' || !test || (write && process.env.FINANCE_SANDBOX_WRITES_ENABLED !== 'true')) throw new ServiceUnavailableException('Sandbox finance disabled');
}
