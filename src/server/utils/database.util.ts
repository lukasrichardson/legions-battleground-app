import { MongoClient, ServerApiVersion } from 'mongodb';

let client: MongoClient | null = null;

export const getMongoClient = (): MongoClient => {
  if (!client) {
    const uri = process.env.MONGO_URL;
    if (!uri) {
      throw new Error("MONGO_URL environment variable is required");
    }
    
    // Local E2E services can be Mongo-compatible emulators that implement the
    // operations the app needs but not the Stable API handshake. Production
    // retains the stricter Stable API contract.
    client = new MongoClient(uri, process.env.E2E_TEST_MODE === "true" ? {} : {
      serverApi: {
        version: ServerApiVersion.v1,
        deprecationErrors: true,
      }
    });
  }
  return client;
};

export const connectToDatabase = async (): Promise<MongoClient> => {
  const client = getMongoClient();
  try {
    await client.connect();
    await client.db("admin").command({ ping: 1 });
    await client.db(getDatabaseName()).collection("users").createIndex(
      { oauthId: 1 },
      { unique: true, name: "users_oauthId_unique" }
    );
    console.log("Connected to MongoDB for game utilities");
    return client;
  } catch (error) {
    console.error("Failed to connect to MongoDB:", error);
    throw error;
  }
};

export const getDatabaseName = (
  environment: { MONGO_DB_NAME?: string } = { MONGO_DB_NAME: process.env.MONGO_DB_NAME },
): string => {
  const databaseName = environment.MONGO_DB_NAME?.trim();
  if (!databaseName) throw new Error("MONGO_DB_NAME environment variable is required");
  return databaseName;
};

export const getDatabase = () => {
  return getMongoClient().db(getDatabaseName());
};

// Graceful shutdown function
export const closeDatabaseConnection = async (): Promise<void> => {
  if (client) {
    try {
      await client.close();
      client = null;
      console.log("MongoDB connection closed");
    } catch (error) {
      console.error("Error closing MongoDB connection:", error);
    }
  }
};

// Handle process termination
if (typeof process !== 'undefined') {
  process.on('SIGINT', async () => {
    await closeDatabaseConnection();
    process.exit(0);
  });

  process.on('SIGTERM', async () => {
    await closeDatabaseConnection();
    process.exit(0);
  });
}
