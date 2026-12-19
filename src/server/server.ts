import 'dotenv/config';
import { createServer } from 'http'
import { Server } from "socket.io";
import { handleSocketConnection } from './network/socketHandler';
import express from 'express';
import cors from 'cors';
import bodyParser from 'body-parser';
import cookieParser from 'cookie-parser';
import { routes } from './network/routes';
import next from 'next';
import { connectToDatabase, closeDatabaseConnection, getDatabaseName } from './utils/database.util';
import { ensureAliasIndexes } from './services/api/AliasService';
import { createCsrfProtection } from './middleware/csrf';

const uri = process.env.MONGO_URL;
if (!uri) {
  throw new Error("MONGO_URL environment variable is required");
}
getDatabaseName();
const appOrigin = process.env.NEXTAUTH_URL ?? "http://localhost:3000";
// Create a MongoClient with a MongoClientOptions object to set the Stable API version
connectToDatabase().then(async () => {
  await ensureAliasIndexes();
  const port = parseInt(process.env.PORT || '3000', 10)
  const dev = process.env.NODE_ENV !== 'production'
  const nextApp = next({ dev });
  const handle = nextApp.getRequestHandler();
  nextApp.prepare().then(() => {
  
    const app = express();
    app.use((req, res, next) => {
      if (["GET", "HEAD"].includes(req.method) && req.hostname === "legions-battleground.onrender.com") {
        return res.redirect(308, `${new URL(appOrigin).origin}${req.originalUrl}`);
      }
      next();
    });
    app.use(cors({ origin: appOrigin }));
    app.use(cookieParser(dev ? process.env.NEXTAUTH_SECRET : undefined));
    app.use(createCsrfProtection(appOrigin, process.env.NEXTAUTH_SECRET));
    app.use(bodyParser.json({ limit: "10mb", type: ["application/json", "application/json-patch+json"] }));
  
    const httpServer = createServer(app);
    const io = new Server(httpServer, {
      cors: {
        origin: appOrigin,
      }
    });
    handleSocketConnection(io);
  
    routes(app);

    // Handle all other requests with Next.js (after Express routes have been processed)
    // This should only catch requests that haven't been handled by our Express routes
    app.use('/', (req, res) => {
      return handle(req, res);
    });
    
    httpServer.listen(port)
  
    console.log(
      `> Server listening at http://localhost:${port} as ${dev ? 'development' : process.env.NODE_ENV
      }`
    )

    // Graceful shutdown
    const gracefulShutdown = async (signal: string) => {
      console.log(`Received ${signal}. Graceful shutdown starting...`);
      try {
        await closeDatabaseConnection();
        httpServer.close(() => {
          console.log('HTTP server closed.');
          process.exit(0);
        });
      } catch (error) {
        console.error('Error during graceful shutdown:', error);
        process.exit(1);
      }
    };

    process.on('SIGINT', () => gracefulShutdown('SIGINT'));
    process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
  });
}).catch(console.error);
