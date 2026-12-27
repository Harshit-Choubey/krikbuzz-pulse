#!/usr/bin/env bash
set -euo pipefail

echo "Deploying Krikbuzz Pulse (2 API replicas + Nginx + Web + Postgres + Redis)..."
docker compose -f docker-compose.prod.yml up -d --build

echo "Waiting for Postgres & API replica..."
sleep 5

echo "Pushing Prisma schema and seeding demo match..."
docker compose -f docker-compose.prod.yml exec -T api-1 npx --workspace=@krikbuzz-pulse/api prisma db push
docker compose -f docker-compose.prod.yml exec -T api-1 npx --workspace=@krikbuzz-pulse/api prisma db seed

echo "Verifying readiness via Nginx..."
curl -sf http://localhost/api/ready
echo ""
echo "Deployment complete!"

