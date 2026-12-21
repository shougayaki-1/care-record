# #241: synthetic overtime interval comparison (not a calculation switch)

This step preserves V1, including the known mixed daily/weekly overcount. #258
already grouped each independent day or week once, and #271 published the daily
and weekly reference displays separately. This pull request does not change
any application output, CSV, API, Edge Function, database, rules, or UI.

`scripts/testing/overtime-v2-synthetic.ts` is callable only by the validation
tests in this repository; it is not wired to deployment, a feature flag,
reporting or payroll. The output is a **comparison candidate**, not payroll
advice or an official result. Synthetic thresholds and pre-normalized inputs
are explicit; no defaults, Date timezone math or minute rounding are used.
The helper assumes one synthetic worker, one explicitly complete seven-day
week whose day boundaries are supplied as whole seconds, and work spans
already classified as eligible for ordinary time. Inputs are half-open;
overlaps, missing coverage/boundaries, invalid timestamps or invalid thresholds
return an incomplete result without totals. A genuinely complete empty week
returns zero. Cross-day/overlap normalization and rest/holiday identification
are intentionally outside the helper.

For each input, the helper reports the exact intervals and elapsed seconds
for daily excess (D), independent weekly excess (W), intersection and reference
union (D∪W), additional weekly excess after excluding D (U), and the ordinary
comparison candidate (D∪U). It never adds both D and W directly.

| #281 fixtures | Evidence in the comparison tests |
| --- | --- |
| T01–05, R10 | Exact threshold, interval attribution, split/break-normalized and unordered intervals. T03 pins V1 combined 240 min vs V1 daily-only 120 min and V2 candidate 120 min. T04 starts after break normalization, not from raw input. |
| T13–18 | All six boundary fixtures compare interval timestamps, not only totals. T15 independent union 360 min vs candidate 240 min; T16 union and candidate both 240 min, with different daily/weekly attribution. |
| T47, T52 (partial) | Plans and actuals each contain 600 worked minutes; their distinct overtime intervals are checked separately. Recomputing an unchanged fixture preserves the exact result. No resend, persistence, or storage deduplication is tested. |
| Safety edges | Sub-minute case is exact to the supplied second. Missing days, incomplete coverage, overlaps, invalid spans and thresholds do not return totals. |

Run the focused suite with
`npm run test:unit -- src/utils/laborPremiumV2Comparison.test.ts src/utils/laborPremium.test.ts src/utils/overtimeReferenceDisplay.test.ts`.
The new suite is included in the existing CI unit job. No runtime job or
separate CI workflow is added.

## Before any integration

- #278 must identify workers and distinguish verified assignments, aliases and
  unresolved identities; this helper never infers identity.
- #279 must define and resolve office-local dates, workdays and cross-boundary
  continuous shifts; a complete seven-day comparison fixture cannot prove them.
- #280 must retrieve the whole relevant week and prove data completeness
  before allocating excess to months. The fixture coverage marker is
  caller-supplied test data, not a production completeness check.
- #293 and #295 cover actual work normalization and other working-time
  systems. Those, other institution rules, and the #283 V1/V2 output comparison
  remain separate. No #241 closure or launch is implied by this PR.
- There is no production switch or migration to roll back. Removing this
  test-only change would leave V1 and ongoing calculations unchanged.
