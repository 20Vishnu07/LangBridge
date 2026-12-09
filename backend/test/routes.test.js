const assert = require('node:assert/strict');
const http = require('node:http');
const test = require('node:test');
const express = require('express');
const axios = require('axios');
const translateRoutes = require('../routes/translate');
const worksheetRoutes = require('../routes/worksheet');

async function withServer(locals, run) {
  const app = express();
  app.use(express.json());
  app.locals.redis = locals.redis;
  app.locals.pgPool = locals.pgPool;
  app.use('/api/translate', translateRoutes);
  app.use('/api/worksheet', worksheetRoutes);

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();

  try {
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
}

function fakeLocals(overrides = {}) {
  return {
    redis: {
      get: async () => null,
      set: async () => {}
    },
    pgPool: {
      query: async () => ({ rows: [] })
    },
    ...overrides
  };
}

test('translation rejects invalid text without calling the upstream service', async (t) => {
  const originalPost = axios.post;
  let upstreamCalls = 0;
  axios.post = async () => {
    upstreamCalls += 1;
    throw new Error('unexpected upstream call');
  };
  t.after(() => { axios.post = originalPost; });

  await withServer(fakeLocals(), async (baseUrl) => {
    const emptyResponse = await fetch(`${baseUrl}/api/translate/text`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: '   ' })
    });
    const tooLongResponse = await fetch(`${baseUrl}/api/translate/text`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'a'.repeat(10001) })
    });

    assert.equal(emptyResponse.status, 400);
    assert.equal(tooLongResponse.status, 400);
    assert.equal(upstreamCalls, 0);
  });
});

test('translation caches with the ioredis command format and logs low confidence', async (t) => {
  const originalPost = axios.post;
  const redisCalls = [];
  const databaseCalls = [];
  const locals = fakeLocals({
    redis: {
      get: async (key) => {
        redisCalls.push({ command: 'get', key });
        return null;
      },
      set: async (...args) => redisCalls.push({ command: 'set', args })
    },
    pgPool: {
      query: async (...args) => {
        databaseCalls.push(args);
        return { rows: [] };
      }
    }
  });

  axios.post = async () => ({
    data: { translated: 'ᱦᱚᱲ', confidence: 0.4 }
  });
  t.after(() => { axios.post = originalPost; });

  await withServer(locals, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/translate/text`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: '  नमस्ते  ' })
    });
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.deepEqual(body, { translated: 'ᱦᱚᱲ', confidence: 0.4, cached: false });
    assert.match(redisCalls[0].key, /^langbridge:translate:[a-f0-9]{64}$/);
    assert.equal(redisCalls.some(({ key }) => key && key.includes('नमस्ते')), false);
    assert.equal(redisCalls[1].command, 'set');
    assert.deepEqual(redisCalls[1].args.slice(1), [
      JSON.stringify({ translated: 'ᱦᱚᱲ', confidence: 0.4 }),
      'EX',
      86400
    ]);
    assert.deepEqual(databaseCalls[0][1], [
      'नमस्ते',
      'ᱦᱚᱲ',
      0.4,
      'hin_Deva',
      'sat_Olck'
    ]);
  });
});

test('translation serves a cache hit without calling the upstream service', async (t) => {
  const originalPost = axios.post;
  axios.post = async () => {
    throw new Error('cache should prevent upstream call');
  };
  t.after(() => { axios.post = originalPost; });

  const locals = fakeLocals({
    redis: {
      get: async () => JSON.stringify({ translated: 'ᱦᱚᱲ', confidence: 0.9 }),
      set: async () => {}
    }
  });

  await withServer(locals, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/translate/text`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'नमस्ते' })
    });

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      translated: 'ᱦᱚᱲ',
      confidence: 0.9,
      cached: true
    });
  });
});

test('translation accepts the speech-service response when confidence is omitted', async (t) => {
  const originalPost = axios.post;
  const databaseCalls = [];
  const locals = fakeLocals({
    pgPool: {
      query: async (...args) => {
        databaseCalls.push(args);
        return { rows: [] };
      }
    }
  });
  axios.post = async () => ({ data: { translated: 'ᱦᱚᱲ' } });
  t.after(() => { axios.post = originalPost; });

  await withServer(locals, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/translate/text`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'नमस्ते' })
    });

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      translated: 'ᱦᱚᱲ',
      cached: false
    });
    assert.equal(databaseCalls.length, 0);
  });
});

test('voice pipeline accepts the speech-service response without confidence', async (t) => {
  const originalPost = axios.post;
  const databaseCalls = [];
  const locals = fakeLocals({
    pgPool: {
      query: async (...args) => {
        databaseCalls.push(args);
        return { rows: [] };
      }
    }
  });
  axios.post = async () => ({
    data: {
      transcribed: 'नमस्ते',
      translated: 'ᱦᱚᱲ',
      audio_base64: 'encoded-audio'
    }
  });
  t.after(() => { axios.post = originalPost; });

  await withServer(locals, async (baseUrl) => {
    const audio = new FormData();
    audio.append('audio', new Blob(['test audio'], { type: 'audio/wav' }), 'sample.wav');
    const response = await fetch(`${baseUrl}/api/translate/voice`, {
      method: 'POST',
      body: audio
    });

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      transcribed: 'नमस्ते',
      translated: 'ᱦᱚᱲ',
      audio_base64: 'encoded-audio',
      cached: false
    });
    assert.equal(databaseCalls.length, 0);
  });
});

test('unresolved-term pagination rejects unbounded or malformed values', async () => {
  const locals = fakeLocals();
  await withServer(locals, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/translate/unresolved-terms?limit=101`);
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), {
      error: 'limit must be an integer from 1 to 100 and offset must be a non-negative integer'
    });
  });
});

test('worksheet route reports missing API configuration instead of crashing startup', async (t) => {
  const originalApiKey = process.env.GROQ_API_KEY;
  delete process.env.GROQ_API_KEY;
  t.after(() => {
    if (originalApiKey === undefined) {
      delete process.env.GROQ_API_KEY;
    } else {
      process.env.GROQ_API_KEY = originalApiKey;
    }
  });

  await withServer(fakeLocals(), async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/worksheet/generate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ hindi_text: 'एक वाक्य' })
    });

    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), {
      error: 'Worksheet generation is not configured'
    });
  });
});
