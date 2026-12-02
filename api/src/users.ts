import { prisma } from "./db.ts";
import type { AccountsProfile } from "./accounts.ts";
import { isStaffAdmin } from "./serika-staff.ts";

/// Mirror a serika-accounts profile into our users table. Idempotent: called on every
/// login, so it both creates first-time users and refreshes changed display fields.
///
/// `is_admin` comes from the serika.moe staff directory (Staff are managed on serika.moe —
/// https://serika.moe/admin/staff). The serika-accounts admin flag only counts while the
/// directory has never loaded, so a missing key or an outage never locks everyone out.
export async function upsertUser(profile: AccountsProfile) {
  const isAdmin = await isStaffAdmin(profile.id, profile.isAdmin);
  const user = await prisma.user.upsert({
    where: { accountsId: profile.id },
    create: {
      accountsId: profile.id,
      username: profile.username,
      displayName: profile.username,
      avatarUrl: profile.avatar ?? null,
      isPremium: profile.isPremium,
      isAdmin,
      lastSeen: new Date(),
    },
    update: {
      // username can change upstream; keep it in sync but don't clobber a locally chosen
      // displayName.
      username: profile.username,
      avatarUrl: profile.avatar ?? null,
      isPremium: profile.isPremium,
      isAdmin,
      lastSeen: new Date(),
    },
  });

  // Trust level mirrors standing: admins are fully trusted (top rank 8), premium members get
  // a bump to Member (2). Never lower a manually-granted level — only raise the floor implied
  // by their status. See TrustRank in trust.ts.
  const floor = user.isAdmin ? 8 : user.isPremium ? 2 : 0;
  if (user.trustLevel < floor) {
    await prisma.user.update({ where: { id: user.id }, data: { trustLevel: floor } });
    user.trustLevel = floor;
  }

  // Give brand-new accounts the built-in default avatar so they're never avatar-less.
  if (!user.currentAvatarId) {
    const dflt = await prisma.avatar.findFirst({ where: { isBuiltin: true }, orderBy: { createdAt: "asc" } });
    if (dflt) {
      return prisma.user.update({ where: { id: user.id }, data: { currentAvatarId: dflt.id } });
    }
  }
  return user;
}
