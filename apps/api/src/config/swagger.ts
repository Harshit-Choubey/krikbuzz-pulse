import { Router } from 'express';

const openApiSpec = {
  openapi: '3.0.3',
  info: {
    title: 'Krikbuzz Pulse API',
    version: '1.0.0',
    description:
      'Real-time cricket match centre API with WebSocket replay, atomic over predictions, moderated chat, and grounded AI.',
  },
  servers: [{ url: '/api' }],
  components: {
    securitySchemes: {
      bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
    },
  },
  paths: {
    '/health': { get: { summary: 'Liveness probe', responses: { '200': { description: 'OK' } } } },
    '/ready': { get: { summary: 'Readiness probe (Postgres + Redis)', responses: { '200': { description: 'Ready' } } } },
    '/auth/signup': { post: { summary: 'Register fan account', responses: { '201': { description: 'Created' }, '409': { description: 'Duplicate email' } } } },
    '/auth/login': { post: { summary: 'Authenticate user', responses: { '200': { description: 'JWT token' }, '401': { description: 'Invalid credentials' } } } },
    '/matches': { get: { summary: 'List matches', responses: { '200': { description: 'Match list' } } } },
    '/matches/{id}': { get: { summary: 'Match snapshot & scorecard', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], responses: { '200': { description: 'Details' } } } },
    '/matches/{id}/balls': { get: { summary: 'Get balls after seq', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }, { name: 'since', in: 'query', schema: { type: 'integer' } }], responses: { '200': { description: 'Balls array' } } } },
    '/matches/{id}/predictions': { post: { summary: 'Submit over prediction (0-5, 6-10, 11+)', security: [{ bearerAuth: [] }], responses: { '201': { description: 'Created' }, '409': { description: 'Locked or duplicate' } } } },
    '/matches/{id}/leaderboard': { get: { summary: 'Match prediction leaderboard', responses: { '200': { description: 'Leaderboard' } } } },
    '/matches/{id}/chat': {
      get: { summary: 'Recent fan chat', responses: { '200': { description: 'Messages' } } },
      post: { summary: 'Send moderated chat message', security: [{ bearerAuth: [] }], responses: { '201': { description: 'Sent' }, '422': { description: 'Moderation block' }, '429': { description: 'Rate limit' } } },
    },
    '/matches/{id}/ask': { post: { summary: 'Grounded Match Q&A', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Answer' } } } },
    '/matches/{id}/simulate': { post: { summary: 'Admin: bowl next ball', security: [{ bearerAuth: [] }], responses: { '201': { description: 'Ball committed' }, '403': { description: 'Admin only' } } } },
  },
};

export const swaggerRouter = Router();

swaggerRouter.get('/docs/openapi.json', (_req, res) => {
  res.json(openApiSpec);
});

swaggerRouter.get('/docs', (_req, res) => {
  res.type('html').send(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Krikbuzz Pulse API Docs</title>
  <link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5/swagger-ui.css" />
</head>
<body>
  <div id="swagger-ui"></div>
  <script src="https://unpkg.com/swagger-ui-dist@5/swagger-ui-bundle.js"></script>
  <script>
    SwaggerUIBundle({ url: '/api/docs/openapi.json', dom_id: '#swagger-ui' });
  </script>
</body>
</html>`);
});
