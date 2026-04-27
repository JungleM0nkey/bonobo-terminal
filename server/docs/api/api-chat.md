# Chat & Conversations

Base paths: `/api/chat`, `/api/conversations`

---

## Chat

### POST /api/chat

Send a chat message. Returns a **Server-Sent Events** stream with completions.

**Headers:** `Content-Type: application/json`

**Request Body**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `message` | string | ✓ | The user's message |
| `conversationId` | string | | Continue an existing conversation |
| `model` | string | | Override the default model |
| `history` | array | | Conversation history context |
| `projectId` | string | | Link message to a project |
| `temperature` | number | | Sampling temperature (0.0–2.0) |
| `top_p` | number | | Nucleus sampling threshold |
| `min_p` | number | | Minimum probability threshold |
| `repeat_penalty` | number | | Repetition penalty |
| `seed` | number | | Random seed for reproducibility |
| `top_k` | number | | Top-k sampling parameter |
| `presence_penalty` | number | | Presence penalty |

**Response** → SSE stream

---

### POST /api/chat/upload

Send a chat message with a file attachment. Multipart form upload.

**Request** `multipart/form-data`

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `message` | string | ✓ | The user's message |
| `file` | file | ✓ | File attachment (image, document, etc.) |
| `conversationId` | string | | Continue an existing conversation |
| `model` | string | | Override the default model |
| `history` | array | | Conversation history context |

**Response** → SSE stream

---

### POST /api/chat/:convId/debug-dump

Save a debug dump for a conversation.

**URL Params**

| Param | Description |
|-------|-------------|
| `convId` | Conversation ID |

**Request Body**

| Field | Type | Description |
|-------|------|-------------|
| `messages` | ChatMessage[] | Messages to include in the dump |

**Response** `200 OK`

---

## Conversations

### GET /api/conversations

List all conversations. Returns metadata: ID, title, model, timestamps.

**Response** `200 OK` — array of conversation objects.

---

### POST /api/conversations

Create a new conversation.

**Request Body**

| Field | Type | Description |
|-------|------|-------------|
| `id` | string | UUID (auto-generated if omitted) |
| `title` | string | Conversation title |
| `model` | string | Model to use |
| `cwd` | string | Working directory |

**Response** `201 Created`

---

### DELETE /api/conversations/:id

Permanently delete a conversation and all its messages.

**URL Params**

| Param | Description |
|-------|-------------|
| `id` | Conversation ID |

**Response** `204 No Content`
