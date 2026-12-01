// Self-check for the LTGP gross margin. Run: npx jiti scripts/check-finance.ts
import assert from 'node:assert/strict';
import { ltgpMarginPct } from '../src/lib/finance.ts';
import type { XeroFinanceData } from '../src/types/index.ts';

const d = (f: Partial<XeroFinanceData>) => f as XeroFinanceData;

// AUS gross profit ÷ AUS revenue: every AUS Cost of Sales account comes off once, in the margin.
assert.equal(ltgpMarginPct(d({ ausRevenue: 1000, ausGrossProfit: 700 })), 70);

// No revenue or no data: no margin, rather than 0% or Infinity.
assert.equal(ltgpMarginPct(d({ ausRevenue: 0, ausGrossProfit: 0 })), undefined);
assert.equal(ltgpMarginPct(undefined), undefined);

console.log('finance checks passed');
