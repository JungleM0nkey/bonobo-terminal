# Flask Web Server

Flask web server with RESTful API

## Prerequisites

- Python (>=3.7)
- pip

## Installation

```bash
pip install flask
```

## Running the Server

```bash
python app.py
```

## API Endpoints

- `GET /` - Home page
- `GET /health` - Health check endpoint
- `POST /api/data` - Submit data (requires JSON body with `name`)
- `GET /api/data` - Get all data

## Example API Usage

```bash
# Submit data
curl -X POST http://localhost:5000/api/data \
  -H "Content-Type: application/json" \
  -d '{"name": "John", "message": "Hello World"}'

# Get health status
curl http://localhost:5000/health
```

## Configuration

- Port: Configurable via `PORT` environment variable (default: 5000)
- Host: Binds to all interfaces (0.0.0.0)