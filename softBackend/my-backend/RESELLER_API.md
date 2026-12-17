# Fuzz Reseller API

All amounts are USD. The backend stores balances and prices as integer cents.

## Reseller dashboard

These routes require the reseller owner's authenticated Fuzz session:

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/fuzz/api/reseller/dashboard` | Account, services, key metadata, orders, transactions, and statistics |
| `POST` | `/fuzz/api/reseller/apply` | Apply for an account or reapply after rejection |
| `POST` | `/fuzz/api/reseller/fund` | Move funds from the owner's Fuzz wallet |
| `POST` | `/fuzz/api/reseller/api-keys` | Create and rotate the API key; the raw key is returned once |
| `DELETE` | `/fuzz/api/reseller/api-keys/{keyId}` | Revoke the owner's active key |
| `PUT` | `/fuzz/api/reseller/services/{serviceId}/price` | Set a reseller retail unit price |
| `POST` | `/fuzz/api/reseller/orders` | Submit a dashboard order |
| `GET` | `/fuzz/api/reseller/orders/{orderId}` | Read an order and refresh its provider status |

Funding and order requests require an `X-Idempotency-Key` header (8–128 characters). The same
key can be retried safely without a second debit.

## Reseller API-key endpoints

Use the `X-API-Key` header. Keys are shown only once at creation and only their hash and prefix are
stored. Keys are rate-limited to 60 requests per minute and require an approved reseller account.

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/fuzz/api/v1/reseller/services` | List active services and this reseller's retail prices |
| `POST` | `/fuzz/api/v1/reseller/orders` | Create an order |
| `GET` | `/fuzz/api/v1/reseller/orders` | List up to 100 recent orders |
| `GET` | `/fuzz/api/v1/reseller/orders/{orderId}` | Read order status and refresh it from the provider |

Example order body:

```json
{
  "service_id": "service-id",
  "quantity": 1,
  "target": "provider-specific-account"
}
```

Send a unique `X-Idempotency-Key` with each new order. Reusing the same key returns the existing
order. Order statuses are `pending`, `processing`, `completed`, `failed`, and `refunded`.

## Provider behavior

Orders require the Worker variables `RESELLER_PROVIDER_URL` and `RESELLER_PROVIDER_API_KEY`.
The URL must use HTTPS; keep the API key in Cloudflare Worker secrets. Until both are configured,
order creation returns HTTP `503` with `provider_unavailable`, creates no order, and debits no
reseller balance. A provider timeout after submission leaves the order `processing` until its
status can be confirmed; a provider-reported failure triggers an idempotent refund.

The provider implements:

- `POST {RESELLER_PROVIDER_URL}/orders` with an `Idempotency-Key` and JSON fields `order_id`,
  `service_id`, `quantity`, and `target`.
- `GET {RESELLER_PROVIDER_URL}/orders/{providerOrderId}`.

Both responses must contain a string `id` and a `status` of `pending`, `processing`, `completed`,
or `failed`. A provider response is never treated as successful unless it matches this contract.

## Admin API

Admin dashboard routes are mounted under `/fuzz/api/admin/resellers`. They require the existing
`manage_api` permission and record status changes, balance adjustments, service changes, key
revocations, and refunds in the reseller audit log. Admins can approve/reject/suspend accounts,
adjust balances with a reason, manage services, revoke keys, and refund orders.
