import { prisma } from "./db.ts";
import { isStaffAdmin } from "./serika-staff.ts";

/// Staff are managed on serika.moe (https://serika.moe/admin/staff), so whether someone is an
/// admin here is decided by its staff directory. `users.is_admin` mirrors it: it is set on every
/// sign-in and corrected here whenever a check finds it out of date, so a person removed on
/// serika.moe loses admin within a minute rather than at their next login.
export async function resolveAdmin(user: { id: string; accountsId: string; isAdmin: boolean }): Promise<boolean> {
  const admin = await isStaffAdmin(user.accountsId, user.isAdmin);
  if (admin !== user.isAdmin) {
    await prisma.user.update({ where: { id: user.id }, data: { isAdmin: admin } }).catch((e: unknown) => {
      console.warn(`[serika-staff] could not update is_admin for ${user.id}: ${e instanceof Error ? e.message : e}`);
    });
  }
  return admin;
}

/// Is this user (our `User.id`) a Serika Social admin right now?
export async function userIsAdmin(userId: string): Promise<boolean> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, accountsId: true, isAdmin: true } });
  if (!user) return false;
  return resolveAdmin(user);
}
