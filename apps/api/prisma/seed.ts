import { PrismaClient } from '@prisma/client';
import { seedDemo } from '../src/seed/seed';
export * from '../src/seed/seed';

async function main() {
  const prisma = new PrismaClient({ datasourceUrl: process.env.DATABASE_URL_OWNER });
  try { await seedDemo(prisma); console.log('Seeded demo data (synthetic).'); } finally { await prisma.$disconnect(); }
}
if (require.main === module) void main();
