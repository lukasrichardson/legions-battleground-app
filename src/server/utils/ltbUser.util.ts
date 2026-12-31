import { MongoServerError } from "mongodb";
import type { LtbAppPassword, LtbUserDocument } from "../../shared/interfaces/LtbUser";
import { getDatabase } from "./database.util";

const CONNECT_COOLDOWN_MS = 60_000;

function users() {
  return getDatabase().collection<LtbUserDocument>("users");
}

export async function getLtbUser(oauthId: string): Promise<LtbUserDocument | null> {
  return users().findOne({ oauthId });
}

// Reserve the email slot without changing the currently usable credentials.
export async function reserveLtbRequest(oauthId: string): Promise<Date | null> {
  const now = new Date();
  try {
    await users().updateOne(
      {
        oauthId,
        $or: [
          { ltbPasswordRequestedAt: null },
          { ltbPasswordRequestedAt: { $lte: new Date(now.getTime() - CONNECT_COOLDOWN_MS) } },
        ],
      },
      {
        $set: { ltbPasswordRequestedAt: now, pendingRequestAt: now, updatedAt: now },
        $setOnInsert: { ltbLogin: null, ltbStatus: null, ltbConnectedAt: null, ltbAppPassword: null },
      },
      { upsert: true },
    );
    return now;
  } catch (error) {
    // A competing request or a user still on cooldown already owns this unique oauthId.
    if (error instanceof MongoServerError && error.code === 11000 && error.keyPattern?.oauthId) return null;
    throw error;
  }
}

export async function savePendingLtbLogin(oauthId: string, login: string, requestedAt: Date) {
  const result = await users().updateOne(
    { oauthId, pendingRequestAt: requestedAt },
    {
      $set: { ltbLogin: login, ltbStatus: "pending", ltbAppPassword: null, ltbConnectedAt: null, updatedAt: new Date() },
      $unset: { pendingRequestAt: "" },
    },
  );
  return result.matchedCount === 1;
}

export async function saveConnectedLtbPassword(user: LtbUserDocument, ltbAppPassword: LtbAppPassword) {
  const now = new Date();
  const result = await users().updateOne(
    { oauthId: user.oauthId, ltbLogin: user.ltbLogin, updatedAt: user.updatedAt },
    {
      $set: {
        ltbAppPassword,
        ltbStatus: "connected",
        ltbConnectedAt: now,
        updatedAt: now,
      },
    }
  );
  return result.matchedCount === 1;
}

export async function markLtbCredentialsInvalid(user: LtbUserDocument) {
  await users().updateOne(
    { oauthId: user.oauthId, ltbAppPassword: user.ltbAppPassword },
    { $set: { ltbStatus: "invalid", updatedAt: new Date() } }
  );
}

export async function clearLtbLink(oauthId: string) {
  const now = new Date();
  await users().updateOne(
    { oauthId },
    {
      $unset: { pendingRequestAt: "" },
      $set: {
        ltbLogin: null,
        ltbStatus: null,
        ltbAppPassword: null,
        ltbConnectedAt: null,
        updatedAt: now,
      },
    }
  );
}
