import type { DeletionStep } from "./registry";

// Identity's own deletion steps (#81). Prisma models: prisma/schema/identity.prisma. The avatar files
// live outside the database and are removed by deleteUser after commit (`AvatarStore.delete`).

export const IDENTITY_DELETION_STEPS: readonly DeletionStep[] = [
  {
    model: "Preference",
    run: async (tx, userId) => (await tx.preference.deleteMany({ where: { userId } })).count,
  },
  {
    model: "RecoveryCode",
    run: async (tx, userId) => (await tx.recoveryCode.deleteMany({ where: { userId } })).count,
  },
  {
    model: "OAuthAccount",
    run: async (tx, userId) => (await tx.oAuthAccount.deleteMany({ where: { userId } })).count,
  },
  {
    // The user's own reset codes go; codes the user issued to others (a teacher, #788) stay theirs
    // and only lose the issuer.
    model: "PasswordReset",
    run: async (tx, userId) => {
      const own = await tx.passwordReset.deleteMany({ where: { userId } });
      const issued = await tx.passwordReset.updateMany({
        where: { issuedByUserId: userId },
        data: { issuedByUserId: null },
      });
      return own.count + issued.count;
    },
  },
];
