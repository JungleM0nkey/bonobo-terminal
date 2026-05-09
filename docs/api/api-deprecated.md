# Deprecated Endpoints

These endpoints are kept for backward compatibility and issue **308 Permanent Redirect** to their new locations.

Do not use in new code.

---

| Method | Old URL | Redirects to |
|--------|---------|--------------|
| `GET` | `/api/huggingface/search` | `/api/models/search` |
| `GET` | `/api/huggingface/models/*` | `/api/models/repo/*` |
| `GET` | `/api/hf-presets` | `/api/models/installed` |
