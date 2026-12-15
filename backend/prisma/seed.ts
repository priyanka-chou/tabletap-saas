import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client.js";

/**
 * Seed script — creates the fixed catalog of billing plans.
 *
 * Run with `npx prisma db seed` (or `npx tsx prisma/seed.ts`).
 * Idempotent: upserts by unique `key` so re-running never duplicates rows.
 */

const adapter = new PrismaPg({
  connectionString: process.env.DATABASE_URL,
});
const prisma = new PrismaClient({ adapter });

// Approved plan limits (Phase 15): FREE_TRIAL 5 tables / 20 menu items,
// BASIC 10 / 100, PRO unlimited (null). Enforced server-side in
// services/planLimits.service.ts; null means unlimited.
const PLANS = [
  {
    key: "FREE_TRIAL",
    name: "Free Trial",
    priceInr: 0,
    tagline: "Perfect for small restaurants",
    maxTables: 5,
    maxMenuItems: 20,
  },
  {
    key: "BASIC",
    name: "Basic",
    priceInr: 299,
    tagline: "For growing businesses",
    maxTables: 10,
    maxMenuItems: 100,
  },
  {
    key: "PRO",
    name: "Pro",
    priceInr: 799,
    tagline: "For large restaurants",
    maxTables: null,
    maxMenuItems: null,
  },
] as const;

async function main() {
  for (const plan of PLANS) {
    await prisma.plan.upsert({
      where: { key: plan.key },
      update: {
        name: plan.name,
        priceInr: plan.priceInr,
        tagline: plan.tagline,
        maxTables: plan.maxTables,
        maxMenuItems: plan.maxMenuItems,
      },
      create: plan,
    });
    console.log(`Seeded plan ${plan.key} (${plan.name} ₹${plan.priceInr})`);
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
