# Synthetic Providers

Base path: `/api/synthetic`

Manages connectivity and billing for external LLM API providers (OpenAI, Anthropic, Gemini, etc.).

---

### GET /api/synthetic/status

Get connectivity status and quota information for all configured providers.

**Response** `200 OK`

---

### GET /api/synthetic/provider-status/:provider

Check connectivity to a specific provider.

**URL Params:** `provider` — e.g. `openai`, `anthropic`, `gemini`

**Response** `200 OK` — `{ connected: boolean, quota?: object }`

---

### PUT /api/synthetic/api-key

Set or update a provider's API key.

**Request Body**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `provider` | string | ✓ | Provider identifier |
| `key` | string | ✓ | API key value |

**Response** `200 OK`

---

### GET /api/synthetic/usage/:provider

Get usage statistics and spending for a provider.

**URL Params:** `provider`

**Response** `200 OK` — usage and cost breakdown

---

### POST /api/synthetic/usage

Record token usage for billing tracking.

**Request Body**

| Field | Type | Description |
|-------|------|-------------|
| `provider` | string | Provider identifier |
| `model` | string | Model used |
| `inputTokens` | number | Input token count |
| `outputTokens` | number | Output token count |

**Response** `200 OK`

---

### PUT /api/synthetic/usage/:provider/budget

Update the monthly budget cap for a provider.

**URL Params:** `provider`  
**Request Body:** `{ budget: number }` (USD)

**Response** `200 OK`
