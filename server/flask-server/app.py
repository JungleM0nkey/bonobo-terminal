from flask import Flask, request, jsonify, render_template_string
import os
from datetime import datetime

app = Flask(__name__)

# Configuration
PORT = int(os.environ.get('PORT', 5000))

# Health check endpoint
@app.route('/health', methods=['GET'])
def health():
    return jsonify({
        'status': 'ok',
        'service': 'flask-server',
        'timestamp': datetime.now().isoformat()
    })

# Home page
@app.route('/', methods=['GET'])
def home():
    return render_template_string('''
<!DOCTYPE html>
<html>
<head>
    <title>Flask Server</title>
    <style>
        body { font-family: Arial, sans-serif; max-width: 800px; margin: 50px auto; padding: 20px; }
        .api { background: #f0f0f0; padding: 10px; border-radius: 5px; margin: 10px 0; }
        .success { color: green; }
        .error { color: red; }
    </style>
</head>
<body>
    <h1>Flask Web Server</h1>
    <p>Server is running on <strong>http://localhost:{{ port }}</strong></p>
    
    <h2>API Endpoints:</h2>
    <div class="api">GET /health - Health check</div>
    <div class="api">POST /api/data - Submit data</div>
    <div class="api">GET /api/data - Get all data</div>
    
    <h2>Features:</h2>
    <ul>
        <li>Flask framework</li>
        <li>JSON request handling</li>
        <li>RESTful API support</li>
        <li>Simple static HTML</li>
    </ul>
</body>
</html>
''', port=PORT)

# API: Submit data
@app.route('/api/data', methods=['POST'])
def submit_data():
    data = request.get_json()
    
    if not data or 'name' not in data:
        return jsonify({
            'success': False,
            'error': 'Name is required in request body'
        }), 400
    
    name = data['name']
    message = data.get('message', 'no message')
    
    # In production, save to database
    print(f"Received: {name} - {message}")
    
    return jsonify({
        'success': True,
        'message': f'Thank you, {name}!',
        'timestamp': datetime.now().isoformat()
    })

# API: Get all data
@app.route('/api/data', methods=['GET'])
def get_data():
    # In production, fetch from database
    return jsonify({
        'success': True,
        'count': 0,
        'items': [],
        'message': 'No data stored yet'
    })

# Error handling
@app.errorhandler(404)
def not_found(error):
    return jsonify({'error': 'Not found'}), 404

@app.errorhandler(500)
def internal_error(error):
    return jsonify({'error': 'Internal server error'}), 500

if __name__ == '__main__':
    print(f"Flask server running on http://localhost:{PORT}")
    print("Press Ctrl+C to stop")
    app.run(host='0.0.0.0', port=PORT, debug=False)