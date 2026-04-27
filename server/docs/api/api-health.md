# Health

Base path: `/health`

---

## GET /health

Health check endpoint. No authentication required.

**Response** `200 OK`

```json
{
  "status": "ok",
  "uptime": 3600
}
```
