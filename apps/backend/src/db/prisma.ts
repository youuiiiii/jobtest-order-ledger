import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { databaseSsl } from "./ssl";

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error("DATABASE_URL is not defined");
}

const adapter = new PrismaPg({
  connectionString,
  ssl: databaseSsl(connectionString, process.env.DATABASE_CA)
});

export const prisma = new PrismaClient({ adapter });
