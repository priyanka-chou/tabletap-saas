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

const PLANS = [
  {
    key: "FREE_TRIAL",
    name: "Free Trial",
    priceInr: 0,
    tagline: "Perfect for small restaurants",
  },
  {
    key: "BASIC",
    name: "Basic",
    priceInr: 299,
    tagline: "For growing businesses",
  },
  {
    key: "PRO",
    name: "Pro",
    priceInr: 799,
    tagline: "For large restaurants",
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
