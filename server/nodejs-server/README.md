# Node.js Express Server

A simple web server built with Node.js and Express.

## Prerequisites

- Node.js (>=14.0.0)
- npm

## Installation

```bash
npm install
```

## Running the Server

```bash
# Development
npm run dev

# Production
npm start
```

## API Endpoints

- `GET /` - Home page
- `GET /health` - Health check endpoint
- `POST /api/data` - Submit data (requires JSON body with `name`)
- `GET /api/data` - Get all data

## Example API Usage

```bash
# Submit data
curl -X POST http://localhost:3000/api/data \
  -H "Content-Type: application/json" \
  -d '{"name": "John", "message": "Hello World"}'

# Get health status
curl http://localhost:3000/health
```

## Configuration

- Port: Configurable via `PORT` environment variable (default: 3000)
- Host: Binds to all interfaces (0.0.0.0)