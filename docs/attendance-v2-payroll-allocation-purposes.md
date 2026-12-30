# #303: protected allocation evidence purpose prerequisites (440)

This migration supplies only four separate protected grants for actor-scoped evidence: no allocations, computation, salary amount, formal output, direct data read API, or new runtime ACL. Existing V1 UI and requirement counts unchanged; attendance V2 remains default OFF.

| Purpose | Relation | Worker binding |
|---|---|---|
| payroll-allocation-submit-own | own | genuine current #330 non-payroll independent worker scope |
| payroll-allocation-view-own | own | same type, separately issued |
| payroll-allocation-confirm | other | same subject scope, independent holder canonical person |
| payroll-allocation-read | other | confirmed evidence only, independent separate purpose |

All four follow the same 400 protected intake and F1/F2 review/application contract. Employer, organization, target office/worker, exact canonical assignment, employment and current holder/issuer proofs remain required. Own operations are restricted to the same staff and canonical person (also separate case storage constraint), other operations require distinct canonical person even if a different account is presented. Invalid, expired, replaced or withdrawn grants do not authorize a product read/write. A grant may be explicitly revoked using its original exact purpose and version via distinct protected custody; no generic prefix permission or automatic privileged role creation. The existing purpose classifier for payroll contracts is not changed; the new four enter only the independent non-payroll #330 branch.

The subsequent #303 allocation-specific source service (450+ separately owned) must use the exact purpose and worker scope on every operation, independently check the relevant current #231 payroll binding/contract and #361 master for matching employer/worker and period, distinguish confirmed visit count from submitted distance/expense evidence, preserve original values and independent current head, and never take the new purpose as approval to calculate a legal entitlement, run payroll, retrieve/export formal amounts, view unrelated personnel, or query an external party. Other scope or missing source remains held. No changes to 340/362 or existing formally approved workflows.

The prior migration 400 stays byte-identical. The 440 replacement definitions are exactly 400 plus four purpose literals and classifier branches, the inherited 389 own-subject constraint receives the additional two own purposes, and a new allocation-only other-person storage check is added. Existing owner grants, table/function RLS/ACL switches, public signatures and protected records are untouched. Existing formal export/retrieval only-revoke rules remain untouched.

Acceptance: verify additive upgrade and empty database, validated constraints, internal function ACL, all four relation choices and explicit missing/expired binding denial, target TypeScript tests. Then on a separate authorized synthetic clone: genuinely establish #330 scope, four protected grants with distinct F1/F2, allocation-specific true user operations and independent confirmations, history/ownership/revocation/no data leak; retain older operational/audit histories. No execution or formal-payroll permission is implied by source-only tests.

## Worker binding at grant issuance

The privilege transition also checks each allocation grant at insertion. The four operations above must match a protected, independently confirmed ordinary issue case. The target, subject, worker binding, period, issuer, mode, reviewer and active custody are checked at the time of issuance. A worker binding with a payroll version is ineligible. The exemption from the payroll-version requirement does not cover delegation, other payroll operations or any monetary decision.

For the local acceptance test, start with an independently approved worker scope. Issue all four grants, then check a changed holder, period, binding, amount operation, inactive event and expired intake against each original decision. Each mismatch must be denied. A past intake expires independently of its already-issued grant. For each authorized visit, submit and confirm exactly one claim against an approved report. Reject a duplicate source or an altered count. The worker's receipt must omit wage amounts.
