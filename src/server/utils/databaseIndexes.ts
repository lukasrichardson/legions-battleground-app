import type { Db } from "mongodb";

export async function ensureDatabaseIndexes(db: Db) {
  await db.collection("users").createIndex(
    { oauthId: 1 },
    { unique: true, name: "users_oauthId_unique" }
  );
  // Legacy copies can share a Toolbox ID. Only new imports opt into uniqueness.
  await db.collection("decks").createIndex(
    { userId: 1, id: 1 },
    { unique: true, name: "decks_toolbox_import_unique", partialFilterExpression: { toolboxImport: true } }
  );
}
