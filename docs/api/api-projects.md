# Projects

Base path: `/api/projects`

Full lifecycle management for projects: CRUD, file associations, script execution, and conversation linking.

---

## Project Management

### GET /api/projects/list-dirs

List contents of a directory on the server filesystem.

**Query Params**

| Param | Description |
|-------|-------------|
| `path` | Directory path to list |

**Response** `200 OK`

---

### GET /api/projects

List all projects with metadata: name, description, tags, linked conversations.

**Response** `200 OK`

---

### POST /api/projects

Create a new project.

**Request Body**

| Field | Type | Description |
|-------|------|-------------|
| `name` | string | Project name |
| `description` | string | Project description |
| `tags` | string[] | Project tags |
| `rootPath` | string | Root directory path |

**Response** `201 Created`

---

### GET /api/projects/:id

Get full project details including files, scripts, and linked conversations.

**URL Params:** `id`

**Response** `200 OK`

---

### PATCH /api/projects/:id

Update project metadata (name, description, tags).

**URL Params:** `id`  
**Request Body:** Partial project fields

**Response** `200 OK`

---

### DELETE /api/projects/:id

Delete a project record. Does **not** delete files from disk.

**URL Params:** `id`

**Response** `204 No Content`

---

### GET /api/projects/by-conversation/:convId

Find projects linked to a specific conversation.

**URL Params:** `convId`

**Response** `200 OK`

---

## Project Files

### GET /api/projects/:id/files

List all files associated with a project.

**URL Params:** `id`

**Response** `200 OK`

---

### POST /api/projects/:id/files

Add an existing file to a project.

**URL Params:** `id`  
**Request Body:** `{ path: string, label?: string }`

**Response** `201 Created`

---

### DELETE /api/projects/:id/files/:fileId

Remove a file from a project. Does **not** delete from disk.

**URL Params:** `id`, `fileId`

**Response** `204 No Content`

---

### GET /api/projects/:id/files/:fileId/content

Get the content of a project file.

**URL Params:** `id`, `fileId`

**Response** `200 OK` — file content

---

### PUT /api/projects/:id/files/:fileId/content

Save content to a project file.

**URL Params:** `id`, `fileId`  
**Request Body:** Raw file content (text/plain or JSON)

**Response** `200 OK`

---

## Project Scripts

### GET /api/projects/:id/scripts

List all scripts in a project.

**URL Params:** `id`

**Response** `200 OK`

---

### POST /api/projects/:id/scripts

Create a new script in a project.

**URL Params:** `id`  
**Request Body:** `{ name: string, content: string, language?: string }`

**Response** `201 Created`

---

### PATCH /api/projects/:id/scripts/:scriptId

Update a script's content or name.

**URL Params:** `id`, `scriptId`  
**Request Body:** `{ name?: string, content?: string }`

**Response** `200 OK`

---

### POST /api/projects/:id/scripts/:scriptId/run

Execute a script in the project's context.

**URL Params:** `id`, `scriptId`

**Response** `200 OK` — execution output

---

### DELETE /api/projects/:id/scripts/:scriptId

Delete a script from a project.

**URL Params:** `id`, `scriptId`

**Response** `204 No Content`

---

## Linked Conversations

### GET /api/projects/:id/conversations

List all conversations linked to a project.

**URL Params:** `id`

**Response** `200 OK`

---

### POST /api/projects/:id/conversations

Link a conversation to a project.

**URL Params:** `id`  
**Request Body:** `{ conversationId: string }`

**Response** `201 Created`

---

### DELETE /api/projects/:id/conversations/:convId

Unlink a conversation from a project.

**URL Params:** `id`, `convId`

**Response** `204 No Content`
