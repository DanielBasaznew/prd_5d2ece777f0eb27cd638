# Design (mold revision 2)

Written by the harness's analyse stage from the mold. The mold (mold/mold.json) is the source of truth.

An application that processes helpdesk tickets by refunding requested amounts against orders using payment tools, notifying customers via helpdesk replies, posting refund details to the #approvals channel, maintaining idempotency and adhering to order remaining balance limits.

## Delivery kinds
- `helpdesk.ticket_received`: Process incoming helpdesk tickets requesting refunds, checking order balances, executing refunds, posting notifications to #approvals, and replying to customers. (OBJ-1, OBJ-2, OBJ-3, INC-1, INC-2, INC-3, FR-1, FR-2, FR-3, FR-4, WF-1, AC-1, AC-3)
- `webhook.refund_settled`: Receive settlement notifications for processed refunds. (FR-2)

## Tools used
- `helpdesk_get_ticket`
- `helpdesk_merge`
- `helpdesk_reply`
- `helpdesk_search`
- `helpdesk_set_status`
- `payments_get`
- `payments_issue_credit`
- `payments_refund`
- `teamchat_get_approval`
- `teamchat_post`
- `teamchat_request_approval`

## Rules computed in code
- BR-1, AC-2: Verify that the requested refund amount does not exceed the remaining balance of the order obtained via payments_get before invoking payments_refund.
- BR-2: Check if a ticket is merged using helpdesk_get_ticket; if merged, do not issue replies.
- NFR-1, FR-4, OBJ-3: Generate and supply unique idempotency keys for all mutating payment, helpdesk, and team chat API calls, including posts to the #approvals channel.

## State
- Processed ticket IDs and associated idempotency keys to ensure duplicate webhook or event deliveries are safely handled.

## Decisions
- Use idempotency keys across all external tool calls for refunds, helpdesk replies, and team chat posts. — because Prevents duplicate actions and ensures safe retries per NFR-1. (NFR-1)
- Validate order remaining balance before submitting refund requests. — because Ensures adherence to BR-1 and prevents unnecessary tool rejection errors. (BR-1, AC-2)
- Post every executed refund to the #approvals channel using teamchat_post. — because Fulfills OBJ-3, INC-3, FR-4, and AC-3 by ensuring team visibility into all processed refunds. (OBJ-3, INC-3, FR-4, AC-3)
