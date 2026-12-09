require('dotenv').config();

const express = require('express');
const cors = require('cors');
const Redis = require('ioredis');
const { Pool } = require('pg');

const translateRoutes = require('./routes/translate');
const worksheetRoutes = require('./routes/worksheet');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: false, limit: '1mb' }));

const redis = new Redis(process.env.REDIS_URL || 'redis://localhost:6379', {
  maxRetriesPerRequest: 1
});

const pgPool = new Pool({
  connectionString: process.env.DATABASE_URL
});

pgPool.on('error', (error) => console.error('Postgres error:', error.message));

async function initDb(pool = pgPool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS unresolved_terms (
      id SERIAL PRIMARY KEY,
      source_text TEXT NOT NULL,
      translated_text TEXT NOT NULL,
      confidence REAL NOT NULL,
      src_lang VARCHAR(20) DEFAULT 'hin_Deva',
      tgt_lang VARCHAR(20) DEFAULT 'sat_Olck',
      created_at TIMESTAMP DEFAULT NOW()
    );
    
    CREATE TABLE IF NOT EXISTS teachers (
      id SERIAL PRIMARY KEY,
      name VARCHAR(100) NOT NULL,
      email VARCHAR(100) UNIQUE,
      created_at TIMESTAMP DEFAULT NOW()
    );
  `);
  console.log('Database tables initialized');
}

app.locals.redis = redis;
app.locals.pgPool = pgPool;

app.use('/api/translate', translateRoutes);
app.use('/api/worksheet', worksheetRoutes);

app.get('/health', (req, res) => {
  res.json({ status: 'ok', service: 'langbridge-backend' });
});

async function start() {
  await initDb();
  return new Promise((resolve, reject) => {
    const server = app.listen(PORT);
    server.once('listening', () => {
      console.log(`Backend running on http://localhost:${PORT}`);
      resolve(server);
    });
    server.once('error', reject);
  });
}

if (require.main === module) {
  start().catch((error) => {
    console.error('Backend startup failed:', error.message);
    redis.disconnect();
    pgPool.end().finally(() => {
      process.exitCode = 1;
    });
  });
}

module.exports = { app, initDb, start };