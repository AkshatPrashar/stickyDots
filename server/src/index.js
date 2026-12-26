import 'dotenv/config';
import { createApp } from './app.js';
import { connectDb } from './config/db.js';

const PORT = Number(process.env.PORT) || 5000;
const MONGO_URI = process.env.MONGO_URI;
const JWT_SECRET = process.env.JWT_SECRET;
const CLIENT_URL = process.env.CLIENT_URL || 'http://localhost:5173';

if (!JWT_SECRET) {
  console.error('Missing JWT_SECRET in server/.env.');
  process.exit(1);
}

const app = createApp({
  clientUrl: CLIENT_URL,
  jwtSecret: JWT_SECRET,
});

async function start() {
  try {
    await connectDb(MONGO_URI);
    app.listen(PORT, () => {
      console.log(`StickyDot server listening on http://localhost:${PORT}`);
    });
  } catch (err) {
    console.error('Failed to start server:', err.message);
    process.exit(1);
  }
}

start();
