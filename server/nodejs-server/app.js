const express = require('express');
const path = require('path');
const fs = require('fs');

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Static files
app.use(express.static('public'));

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({ status: 'ok', service: 'nodejs-server', timestamp: new Date().toISOString() });
});

// Home page
app.get('/', (req, res) => {
  res.send(`
    <!DOCTYPE html>
    <html>
    <head>
      <title>Node.js Server</title>
      <style>
        body { font-family: Arial, sans-serif; max-width: 800px; margin: 50px auto; padding: 20px; }
        .api { background: #f0f0f0; padding: 10px; border-radius: 5px; margin: 10px 0; }
        .success { color: green; }
        .error { color: red; }
      </style>
    </head>
    <body>
      <h1>Node.js Express Server</h1>
      <p>Server is running on <strong>http://localhost:${PORT}</strong></p>
      
      <h2>API Endpoints:</h2>
      <div class="api">GET /health - Health check</div>
      <div class="api">POST /api/data - Submit data</div>
      <div class="api">GET /api/data - Get all data</div>
      
      <h2>Features:</h2>
      <ul>
        <li>Express.js framework</li>
        <li>JSON body parsing</li>
        <li>Static file serving</li>
        <li>RESTful API support</li>
      </ul>
    </body>
    </html>
  `);
});

// API: Submit data
app.post('/api/data', (req, res) => {
  const { name, message } = req.body;
  
  if (!name) {
    return res.status(400).json({ error: 'Name is required' });
  }
  
  // In production, save to database
  console.log(`Received: ${name} - ${message || 'no message'}`);
  
  res.json({
    success: true,
    message: `Thank you, ${name}!`,
    timestamp: new Date().toISOString()
  });
});

// API: Get all data
app.get('/api/data', (req, res) => {
  // In production, fetch from database
  res.json({
    success: true,
    count: 0,
    items: [],
    message: 'No data stored yet'
  });
});

// Error handling
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(500).json({ error: 'Something went wrong!' });
});

// Start server
app.listen(PORT, '0.0.0.0', () => {
  console.log(`Node.js server running on http://localhost:${PORT}`);
  console.log(`Press Ctrl+C to stop`);
});