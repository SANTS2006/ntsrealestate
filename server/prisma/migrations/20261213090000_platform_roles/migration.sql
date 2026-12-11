-- Roles for platform admins. Every existing admin becomes a super administrator, so nobody loses access.
CREATE TYPE "PlatformRole" AS ENUM ('super_admin', 'admin', 'support', 'finance');
ALTER TABLE "platform_admins" ADD COLUMN "role" "PlatformRole" NOT NULL DEFAULT 'super_admin';
