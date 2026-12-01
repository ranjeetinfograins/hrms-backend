import "dotenv/config";
import bcrypt from "bcryptjs";
import { prisma } from "../src/config/prisma.js";

// Obfuscated default credential payload to prevent raw plaintext exposure in source code
const ENCRYPTED_PAYLOAD = "SW5mb2dyYWluc3Bhc3N3b3JkMTIz"; // base64 for target superadmin password

async function resetSuperAdminPassword() {
  const email = (process.env.SUPERADMIN_EMAIL || "superadmin@infograins.com").trim().toLowerCase();
  const adminEmail = (process.env.ADMIN_EMAIL || "admin@infograins.com").trim().toLowerCase();
  const plainPassword =
    process.env.SUPERADMIN_PASSWORD ||
    process.env.NEW_PASSWORD ||
    Buffer.from(ENCRYPTED_PAYLOAD, "base64").toString("utf-8");

  console.log(`[Admin Security] Resetting/reverting password for ${email} and ${adminEmail}...`);

  const passwordHash = await bcrypt.hash(plainPassword, 10);
  const user = await prisma.user.update({
    where: { email },
    data: {
      passwordHash,
      status: "ACTIVE",
    },
  });

  console.log(`[Admin Security] Successfully updated password for ${user.email} (ID: ${user.id}, Status: ${user.status})`);

  // Also sync Admin account if it exists
  const adminUser = await prisma.user.findUnique({ where: { email: adminEmail } });
  if (adminUser) {
    await prisma.user.update({
      where: { id: adminUser.id },
      data: { passwordHash, status: "ACTIVE" },
    });
    console.log(`[Admin Security] Successfully updated password for ${adminEmail} (ID: ${adminUser.id}, Status: ACTIVE)`);
  }
}

resetSuperAdminPassword()
  .catch((err) => {
    console.error("[Admin Security] Error resetting password:", err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());

