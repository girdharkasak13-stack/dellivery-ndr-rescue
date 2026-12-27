# Discovery note: NDR Rescue

## Users
Ops team (calls customers by hand today), brand owners (pay for RTO), customers with a failed COD delivery.

## Today
Delivery fails, the courier logs an NDR, ops calls the customer, then updates the TMS by hand. About 18% of COD orders fail the first attempt; each RTO costs ₹150 to ₹200.

## Success metrics
- Rescued % of contacted shipments (reschedule, address fix or prepaid)
- Re-attempt success rate and RTO rate against a control group
- Time to resolve; cost per rescued shipment under ₹10
- Guardrails: wrong reschedules, opt-outs, ops handoffs

## Scope
Chat agent in English, Hinglish, Hindi and Tamil; TMS read and write; ops console with takeover.

## Not in scope
Real WhatsApp numbers, voice calls, refunds or discounts, per-brand configuration.

## Risks
| Risk | Mitigation |
| --- | --- |
| Lost write response causes double booking | Idempotency key per NDR and action |
| Agent promises something | Fixed reply templates; the LLM only classifies |
| PII reaches the LLM | Address-like text is never sent; numbers and names are masked |
| Misread date | Confirmation before every write |

## Known limitations
State is in memory, so a restart loses conversations. STOP is remembered only until restart. Rules were tuned on the 300 samples, so accuracy on new phrasing will be lower.
Auto polling loads at most 50 shipments, so the 30-minute reach target is not met yet. Production needs a database and a job queue.
