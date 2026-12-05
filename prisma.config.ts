// Prisma 7 CLI config (migrate, generate, studio).
// Prisma no longer reads .env files itself: load .env.local then .env for
// local dev. In Docker/Coolify the variables come from the environment.
import { config } from "dotenv";
import { defineConfig } from "prisma/config";

config({ path: [".env.local", ".env"], quiet: true });

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  // process.env (not env()) so `prisma generate` works at image build
  // time, when DATABASE_URL isn't set yet.
  datasource: { url: process.env.DATABASE_URL ?? "" },
});
