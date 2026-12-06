import type { LtbAppPassword, LtbUserDocument } from "../../shared/interfaces/LtbUser";
import { getDatabase } from "./database.util";

const CONNECT_COOLDOWN_MS = 60_000;

function users() {
  return getDatabase().collection<LtbUserDocument>("users");
}

export async function getLtbUser(oauthId: string): Promise<LtbUserDocument | null> {
  return users().findOne({ oauthId });
}

export async function savePendingLtbLogin(
  oauthId: string,
  login: string
): Promise<{ throttled: boolean }> {
  const existing = await getLtbUser(oauthId);
  if (existing?.ltbPasswordRequestedAt) {
    const elapsed = Date.now() - new Date(existing.ltbPasswordRequestedAt).getTime();
    if (elapsed < CONNECT_COOLDOWN_MS) {
      return { throttled: true };
    }
  }

  const now = new Date();
  await users().updateOne(
    { oauthId },
    {
      $set: {
        oauthId,
        ltbLogin: login,
        ltbStatus: "pending",
        ltbAppPassword: null,
        ltbPasswordRequestedAt: now,
        ltbConnectedAt: null,
        updatedAt: now,
      },
    },
    { upsert: true }
  );
  return { throttled: false };
}

export async function saveConnectedLtbPassword(oauthId: string, ltbAppPassword: LtbAppPassword) {
  const now = new Date();
  await users().updateOne(
    { oauthId },
    {
      $set: {
        ltbAppPassword,
        ltbStatus: "connected",
        ltbConnectedAt: now,
        updatedAt: now,
      },
    }
  );
}

export async function markLtbCredentialsInvalid(oauthId: string) {
  await users().updateOne(
    { oauthId },
    { $set: { ltbStatus: "invalid", updatedAt: new Date() } }
  );
}

export async function clearLtbLink(oauthId: string) {
  const now = new Date();
  await users().updateOne(
    { oauthId },
    {
      $set: {
        ltbLogin: null,
        ltbStatus: null,
        ltbAppPassword: null,
        ltbPasswordRequestedAt: null,
        ltbConnectedAt: null,
        updatedAt: now,
      },
    }
  );
}
