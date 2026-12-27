import 'dotenv/config';
import argon2 from 'argon2';
import { disconnectPrisma, prisma } from '../src/db/prisma.js';
import { env } from '../src/config/env.js';

const HOME_SQUAD = [
  'R. Sharma',
  'Y. Jaiswal',
  'V. Kohli',
  'S. Yadav',
  'R. Pant',
  'H. Pandya',
  'R. Jadeja',
  'A. Patel',
  'K. Yadav',
  'J. Bumrah',
  'A. Singh',
];

const AWAY_SQUAD = [
  'T. Head',
  'M. Marsh',
  'S. Smith',
  'G. Maxwell',
  'M. Stoinis',
  'T. David',
  'M. Wade',
  'P. Cummins',
  'M. Starc',
  'A. Zampa',
  'J. Hazlewood',
];

async function main(): Promise<void> {
  const adminHash = await argon2.hash(env.ADMIN_PASSWORD, { type: argon2.argon2id });
  const fanHash = await argon2.hash('FanPass123!', { type: argon2.argon2id });

  await prisma.user.upsert({
    where: { email: env.ADMIN_EMAIL.toLowerCase() },
    update: {},
    create: {
      email: env.ADMIN_EMAIL.toLowerCase(),
      name: 'Match Admin',
      passwordHash: adminHash,
      role: 'admin',
    },
  });

  await prisma.user.upsert({
    where: { email: 'fan@krikbuzz.pulse' },
    update: { name: 'Aarav Mehta' },
    create: {
      email: 'fan@krikbuzz.pulse',
      name: 'Aarav Mehta',
      passwordHash: fanHash,
      role: 'fan',
    },
  });

  await prisma.match.upsert({
    where: { id: 'demo' },
    update: {},
    create: {
      id: 'demo',
      homeTeam: 'IND',
      awayTeam: 'AUS',
      homeSquad: HOME_SQUAD,
      awaySquad: AWAY_SQUAD,
      status: 'LIVE',
      gameNo: 1,
      innings: 1,
      runs: 0,
      wickets: 0,
      legalBalls: 0,
      lastSeq: 0,
      striker: HOME_SQUAD[0]!,
      nonStriker: HOME_SQUAD[1]!,
      bowler: AWAY_SQUAD[8]!,
      isFreeHit: false,
    },
  });

  console.log('Seeded Krikbuzz Pulse demo match, admin, and demo fan.');
}

main()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await disconnectPrisma();
  });

