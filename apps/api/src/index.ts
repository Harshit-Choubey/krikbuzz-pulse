import 'dotenv/config';
import { createServer } from 'node:http';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { env } from './config/env.js';
import { logger, requestLogger } from './config/logger.js';
import { metricsRouter } from './config/metrics.js';
import { swaggerRouter } from './config/swagger.js';
import { disconnectPrisma, prisma } from './db/prisma.js';
import { redis } from './db/redis.js';
import { errorHandler } from './middleware/errorHandler.js';
import { askRouter } from './routes/ask.js';
import { authRouter } from './routes/auth.js';
import { chatRouter } from './routes/chat.js';
import { healthRouter } from './routes/health.js';
import { matchesRouter } from './routes/matches.js';
import { predictionsRouter } from './routes/predictions.js';
import { pushRouter } from './routes/push.js';
import { demoSimulator } from './services/simulator.js';
import { wsHub } from './ws/hub.js';

export const app = express();

app.use(helmet());
app.use(cors({ origin: env.CORS_ORIGIN, credentials: true }));
app.use(express.json({ limit: '64kb' }));
app.use(requestLogger);

app.use('/', metricsRouter);
app.use('/api', healthRouter);
app.use('/api', swaggerRouter);
app.use('/api', authRouter);
app.use('/api', matchesRouter);
app.use('/api', predictionsRouter);
app.use('/api', chatRouter);
app.use('/api', askRouter);
app.use('/api', pushRouter);

app.use(errorHandler);

async function start(): Promise<void> {
  await redis.connect();
  await prisma.$connect();

  const server = createServer(app);
  await wsHub.attach(server);

  demoSimulator.start();

  server.listen(env.PORT, () => {
    logger.info({ port: env.PORT, env: env.NODE_ENV }, 'Krikbuzz Pulse API listening');
  });

  const shutdown = async (signal: string): Promise<void> => {
    logger.info({ signal }, 'Shutting down gracefully');
    await demoSimulator.stop();
    await wsHub.close();
    server.close(async () => {
      await Promise.allSettled([redis.quit(), disconnectPrisma()]);
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

if (env.NODE_ENV !== 'test') {
  start().catch((err) => {
    logger.fatal({ err }, 'Failed to start server');
    process.exit(1);
  });
}

