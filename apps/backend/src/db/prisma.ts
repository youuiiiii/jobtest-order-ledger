import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL is not defined");
}

const connectionString = process.env.DATABASE_URL;
const isLocal = ["localhost", "127.0.0.1", "postgres"].includes(
  new URL(connectionString).hostname
);

const adapter = new PrismaPg({
  connectionString,
  // Hosted databases such as Supabase need SSL. A local one does not have it.
  ssl: isLocal ? false : { rejectUnauthorized: false }
});

export const prisma = new PrismaClient({ adapter });
