import { afterEach, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import { getStaffAccess, hasStaffPermission, isStaffAdmin, resetStaffDirectory, staffCan } from "./serika-staff.ts";

/// The serika.moe staff directory client: no network, no real clock.

const previous = { key: process.env.SERIKA_STAFF_KEY, url: process.env.SERIKA_STAFF_URL, fetch: globalThis.fetch, warn: console.warn };
let calls: { url: string; auth?: string }[] = [];
let reply: () => Response = () => Response.json({ staff: [] });
const t0 = new Date("2026-12-02T10:00:00Z").getTime();
const list = (...staff: { accountsId: string; roles: string[]; permissions: string[] }[]) => () =>
  Response.json({ product: "social", roles: { admin: ["*"] }, staff, generatedAt: new Date().toISOString() });

beforeEach(() => {
  resetStaffDirectory();
  calls = [];
  process.env.SERIKA_STAFF_KEY = "test-key";
  delete process.env.SERIKA_STAFF_URL;
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), auth: (init?.headers as Record<string, string> | undefined)?.Authorization });
    return reply();
  }) as typeof fetch;
  console.warn = () => {};
  setSystemTime(new Date(t0));
});

afterEach(() => {
  if (previous.key === undefined) delete process.env.SERIKA_STAFF_KEY;
  else process.env.SERIKA_STAFF_KEY = previous.key;
  if (previous.url === undefined) delete process.env.SERIKA_STAFF_URL;
  else process.env.SERIKA_STAFF_URL = previous.url;
  globalThis.fetch = previous.fetch;
  console.warn = previous.warn;
  setSystemTime();
  resetStaffDirectory();
});

describe("staff directory client", () => {
  test("asks serika.moe for the social list with the bearer key", async () => {
    reply = list({ accountsId: "a1", roles: ["admin"], permissions: ["*"] });
    expect(await getStaffAccess("a1")).toEqual({ roles: ["admin"], permissions: ["*"] });
    expect(await getStaffAccess("nobody")).toBeNull();
    expect(calls).toEqual([{ url: "https://serika.moe/api/internal/staff/social", auth: "Bearer test-key" }]);
  });

  test("caches the list for 60 seconds", async () => {
    reply = list({ accountsId: "a1", roles: ["admin"], permissions: ["*"] });
    await getStaffAccess("a1");
    setSystemTime(new Date(t0 + 59_000));
    await getStaffAccess("a1");
    expect(calls.length).toBe(1);
    reply = list();
    setSystemTime(new Date(t0 + 61_000));
    expect(await getStaffAccess("a1")).toBeNull();
    expect(calls.length).toBe(2);
  });

  test("keeps the last good list for up to 24 hours when a refresh fails, then nobody is staff", async () => {
    reply = list({ accountsId: "a1", roles: ["admin"], permissions: ["*"] });
    await getStaffAccess("a1");
    reply = () => new Response("down", { status: 503 });
    setSystemTime(new Date(t0 + 23 * 3600_000));
    expect(await isStaffAdmin("a1", false)).toBe(true);
    setSystemTime(new Date(t0 + 25 * 3600_000));
    expect(await isStaffAdmin("a1", true)).toBe(false);
  });

  test("falls back to the old flag only while the list has never loaded", async () => {
    reply = () => new Response("unauthorised", { status: 401 });
    expect(await getStaffAccess("a1")).toBeUndefined();
    expect(await isStaffAdmin("a1", true)).toBe(true);
    expect(await isStaffAdmin("a1", false)).toBe(false);
    delete process.env.SERIKA_STAFF_KEY;
    resetStaffDirectory();
    expect(await staffCan("a1", "*", () => true)).toBe(true);
    expect(calls.length).toBe(1);
    process.env.SERIKA_STAFF_KEY = "test-key";
    resetStaffDirectory();
    reply = list();
    expect(await isStaffAdmin("a1", true)).toBe(false);
  });

  test("* grants every permission", () => {
    expect(hasStaffPermission({ roles: ["admin"], permissions: ["*"] }, "anything")).toBe(true);
    expect(hasStaffPermission({ roles: [], permissions: [] }, "anything")).toBe(false);
    expect(hasStaffPermission(null, "anything")).toBe(false);
  });
});

describe("admin check", () => {
  test("anyone in the list is an admin; the serika-accounts flag no longer is", async () => {
    reply = list({ accountsId: "admin", roles: ["admin"], permissions: ["*"] });
    expect(await isStaffAdmin("admin", false)).toBe(true);
    expect(await isStaffAdmin("accounts-admin", true)).toBe(false);
  });
});
