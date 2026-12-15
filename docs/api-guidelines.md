# API guidelines

The rules every endpoint follows, so the backend and frontend are built the same way. Jira: RMS-11.

Interactive documentation is at http://localhost:4000/api/docs when the API runs locally. It is not served in production.

## Routes

- Every route starts with `/api/v1`. A breaking change gets a new prefix (`/api/v2`); the old one keeps working until clients have moved.
- Resource names are plural nouns in kebab-case: `/api/v1/menu-items`, `/api/v1/outlets/{outletId}/tables`.
- Nest at most one level deep. Past that, use a query filter: `/api/v1/orders?tableId=...`.
- JSON field names are camelCase.

## Methods and status codes

| Action | Method | Success status |
| --- | --- | --- |
| List | `GET /menu-items` | 200 |
| Read one | `GET /menu-items/{id}` | 200 |
| Create | `POST /menu-items` | 201 |
| Change some fields | `PATCH /menu-items/{id}` | 200 |
| Delete or archive | `DELETE /menu-items/{id}` | 204 |
| An action that is not create/read/update/delete | `POST /orders/{id}/cancel` | 200 |

| Problem | Status | `error.code` |
| --- | --- | --- |
| Invalid input | 400 | `VALIDATION_FAILED` |
| Not signed in | 401 | `UNAUTHENTICATED` |
| Signed in but not allowed | 403 | `FORBIDDEN` |
| Not found, or belongs to another tenant | 404 | `NOT_FOUND` |
| Conflicts with current state (duplicate, already paid) | 409 | `CONFLICT` |
| Too many requests | 429 | `RATE_LIMITED` |
| Unexpected failure | 500 | `INTERNAL_ERROR` |

A record that belongs to another tenant returns 404, never 403: a 403 would confirm that the record exists.

## Errors

Every error, from every endpoint, has this shape:

```json
{
  "error": {
    "code": "VALIDATION_FAILED",
    "message": "Request validation failed",
    "details": [{ "field": "name", "message": "Too small: expected string to have >=1 characters" }],
    "requestId": "93e7b91e-7f02-447d-98d9-69d68ac214f1"
  }
}
```

- `code` is stable and meant for programs. The frontend branches on `code`, never on `message`.
- `message` is for people and may change.
- `details` appears only for validation errors, with one entry per invalid field.
- `requestId` matches the `x-request-id` response header and the server logs. Show it to the user on unexpected errors so support can find the request.
- A 500 never includes internal error text.

## Validation

Every request body, query and path parameter is validated with a Zod schema attached to the parameter:

```ts
@Post()
create(@Body({ schema: createItemSchema }) body: CreateItem) {}
```

Unknown or invalid input is rejected with 400 before the handler runs. The same schema feeds the API documentation.

## Lists: pagination, sorting, filtering

Every list endpoint accepts the same query parameters, built with `paginationQuery()` from `apps/api/src/common/pagination.ts`.

| Parameter | Meaning | Default | Limit |
| --- | --- | --- | --- |
| `page` | Page number, starting at 1 | 1 | |
| `pageSize` | Rows per page | 20 | 100 |
| `sort` | `field:asc` or `field:desc` | Set per endpoint | Only fields the endpoint allows |

Filters are plain query parameters named after the field: `?status=active&outletId=...`.

Every list response has this shape:

```json
{
  "data": [],
  "meta": { "page": 1, "pageSize": 20, "total": 45, "totalPages": 3 }
}
```

A page past the end returns an empty `data` array with status 200.

## Data formats

| Kind | Format | Example |
| --- | --- | --- |
| IDs | UUID string | `"3f0c2a1e-9b7d-4c6a-8e5f-1a2b3c4d5e6f"` |
| Date and time | ISO 8601 in UTC | `"2026-12-15T08:30:00.000Z"` |
| Date only | `YYYY-MM-DD` | `"2026-12-15"` |
| Money | Whole number of paise; field name ends in `Paise` | `"totalPaise": 12550` for ₹125.50 |
| Quantity with decimals | String | `"1.250"` |
| Enum | lower_snake_case string | `"dine_in"` |

Money is never a decimal number. `125.5` cannot be stored exactly in floating point, and totals drift by a paisa. Helpers are in `apps/api/src/common/money.ts`. The frontend converts paise to rupees only for display. The server stores times in UTC and the frontend shows them in the outlet's timezone.

## Documenting an endpoint

Each endpoint declares a summary and its responses, with an example:

```ts
@ApiOperation({ summary: 'List menu items' })
@ApiResponse({ status: 200, standardSchema: listSchema, example: LIST_EXAMPLE })
```

See `apps/api/src/health/health.controller.ts` for a complete example.
