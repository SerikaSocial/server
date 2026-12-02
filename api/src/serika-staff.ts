/**
 * Serika staff directory. Who is staff on Serika Social is decided on serika.moe
 * (Admin → Staff), not here: this module reads the list from
 * `GET https://serika.moe/api/internal/staff/social` with `SERIKA_STAFF_KEY`.
 *
 * - The list is cached in memory for 60 s.
 * - If a refresh fails, the last good list keeps being used for up to 24 h.
 * - Only when no list has ever loaded in this process (directory down, or the
 *   key isn't set) do callers fall back to the old checks, so an outage or a
 *   missing key never locks everyone out. Once a list has loaded, it is the
 *   only source.
 */

export const STAFF_PRODUCT = "social";
export const STAFF_MANAGED_URL = "https://serika.moe/admin/staff";

export type StaffAccess = { roles: string[]; permissions: string[] };
type StaffEntry = StaffAccess & { accountsId: string; email?: string; username?: string };
type Directory = { staff: Map<string, StaffAccess>; loadedAt: number };

const FRESH_MS = 60_000;
const STALE_MS = 24 * 60 * 60_000;
const TIMEOUT_MS = 5_000;

let directory: Directory | null = null;
let inflight: Promise<Directory | null> | null = null;
let lastAttempt = 0;
let warned = false;

function warnOnce(message: string) {
  if (warned) return;
  warned = true;
  console.warn(`[serika-staff] ${message}`);
}

function directoryUrl() {
  return process.env.SERIKA_STAFF_URL || `https://serika.moe/api/internal/staff/${STAFF_PRODUCT}`;
}

async function fetchDirectory(): Promise<Directory> {
  const key = process.env.SERIKA_STAFF_KEY;
  if (!key) throw new Error("SERIKA_STAFF_KEY is not set");
  const response = await fetch(directoryUrl(), {
    headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`staff directory answered ${response.status}`);
  const body = (await response.json()) as { staff?: StaffEntry[] };
  if (!Array.isArray(body.staff)) throw new Error("staff directory sent no staff list");
  const staff = new Map<string, StaffAccess>();
  for (const entry of body.staff) {
    if (!entry || typeof entry.accountsId !== "string" || !entry.accountsId) continue;
    staff.set(entry.accountsId, {
      roles: Array.isArray(entry.roles) ? entry.roles.filter((r) => typeof r === "string") : [],
      permissions: Array.isArray(entry.permissions) ? entry.permissions.filter((p) => typeof p === "string") : [],
    });
  }
  return { staff, loadedAt: Date.now() };
}

/**
 * The current list; `null` when it has never loaded and can't be reached (the
 * caller then falls back). A list that could not be refreshed for 24 h is
 * dropped: nobody counts as staff until the directory answers again, because
 * once a list has loaded the old checks never apply.
 */
export async function loadStaffDirectory(): Promise<Directory | null> {
  const now = Date.now();
  if (directory && now - directory.loadedAt < FRESH_MS) return directory;
  // While the directory is unreachable, retry at most once per fresh window
  // rather than putting a 5 s timeout in front of every request.
  if (!inflight && now - lastAttempt >= FRESH_MS) {
    lastAttempt = now;
    inflight = fetchDirectory()
      .then((loaded) => (directory = loaded))
      .catch((error: unknown) => {
        const reason = error instanceof Error ? error.message : "unknown error";
        if (directory) console.warn(`[serika-staff] refresh failed, keeping the last list: ${reason}`);
        else warnOnce(`directory unavailable (${reason}); using the old staff checks until it loads`);
        return directory;
      })
      .finally(() => {
        inflight = null;
      });
  }
  if (inflight) await inflight;
  if (!directory) return null;
  if (Date.now() - directory.loadedAt < STALE_MS) return directory;
  return { staff: new Map(), loadedAt: directory.loadedAt };
}

/**
 * The person's staff access, `null` when they are not staff, or `undefined`
 * when the directory has never loaded (fall back to the old check).
 */
export async function getStaffAccess(accountsId: string | null | undefined): Promise<StaffAccess | null | undefined> {
  const loaded = await loadStaffDirectory();
  if (!loaded) return undefined;
  if (!accountsId) return null;
  return loaded.staff.get(accountsId) ?? null;
}

/** `*` grants every permission. */
export function hasStaffPermission(access: StaffAccess | null | undefined, permission: string): boolean {
  if (!access) return false;
  return access.permissions.includes("*") || access.permissions.includes(permission);
}

/**
 * Whether the person has a staff permission. `fallback` is the old check and
 * only runs when the directory has never loaded in this process.
 */
export async function staffCan(
  accountsId: string | null | undefined,
  permission: string,
  fallback: () => boolean,
): Promise<boolean> {
  const access = await getStaffAccess(accountsId);
  if (access === undefined) return fallback();
  return hasStaffPermission(access, permission);
}

/** Test hook: forget everything this process has loaded. */
export function resetStaffDirectory() {
  directory = null;
  inflight = null;
  lastAttempt = 0;
  warned = false;
}

/**
 * Serika Social has one staff level: anyone in the directory list is an admin
 * (`users.is_admin`). `legacyIsAdmin` is the old answer (the Serika Accounts
 * admin flag copied at sign-in) and only counts while the list has never loaded.
 */
export async function isStaffAdmin(accountsId: string | null | undefined, legacyIsAdmin: boolean): Promise<boolean> {
  const access = await getStaffAccess(accountsId);
  if (access === undefined) return legacyIsAdmin;
  return access !== null;
}
