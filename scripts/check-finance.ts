// Self-check for the LTGP gross margin. Run: npx jiti scripts/check-finance.ts
import assert from 'node:assert/strict';
import { ltgpMarginPct } from '../src/lib/finance.ts';
import type { XeroFinanceData } from '../src/types/index.ts';

const d = (f: Partial<XeroFinanceData>) => f as XeroFinanceData;

// Candidate ads + job boards and 60% of recruiter pay are added back,
// because LTGP deducts them per placement as candidate CAC.
const fy = d({ ausRevenue: 1000, ausGrossProfit: 700, ausCandidateAdsCogs: 100, ausRecruiterPayCogs: 100 });
assert.equal(ltgpMarginPct(fy), 86); // (700 + 100 + 100 * 0.6) / 1000

// Older webhook payload without the new fields: plain AUS gross margin.
assert.equal(ltgpMarginPct(d({ ausRevenue: 1000, ausGrossProfit: 700 })), 70);

// No revenue or no data: no margin, rather than 0% or Infinity.
assert.equal(ltgpMarginPct(d({ ausRevenue: 0, ausGrossProfit: 0 })), undefined);
assert.equal(ltgpMarginPct(undefined), undefined);

console.log('finance checks passed');
