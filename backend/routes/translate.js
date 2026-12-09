const express = require('express');
const multer = require('multer');
const axios = require('axios');
const FormData = require('form-data');
const crypto = require('crypto');

const router = express.Router();

const SPEECH_SERVICE_URL = process.env.SPEECH_SERVICE_URL || 'http://localhost:8000';
const MAX_TEXT_LENGTH = 10000;
const MAX_PAGE_SIZE = 100;

const upload = multer({ 
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }
});

function getCacheKey(prefix, identifier) {
  const digest = crypto.createHash('sha256').update(identifier).digest('hex');
  return `langbridge:${prefix}:${digest}`;
}

async function checkCache(redis, key) {
  try {
    const cached = await redis.get(key);
    return cached === null ? null : JSON.parse(cached);
  } catch (error) {
    console.error('Cache read error:', error.message);
    return null;
  }
}

async function setCache(redis, key, value, ttlSeconds = 86400) {
  try {
    await redis.set(key, JSON.stringify(value), 'EX', ttlSeconds);
  } catch (error) {
    console.error('Cache write error:', error.message);
  }
}

async function logUnresolvedTerm(pgPool, sourceText, translatedText, confidence, srcLang, tgtLang) {
  if (!Number.isFinite(confidence) || confidence >= 0.7 || !pgPool) return;
  
  try {
    await pgPool.query(
      `INSERT INTO unresolved_terms (source_text, translated_text, confidence, src_lang, tgt_lang)
       VALUES ($1, $2, $3, $4, $5)`,
      [sourceText, translatedText, confidence, srcLang, tgtLang]
    );
  } catch (error) {
    console.error('Failed to log unresolved term:', error.message);
  }
}

router.get('/unresolved-terms', async (req, res) => {
  const pgPool = req.app.locals.pgPool;
  const limit = req.query.limit === undefined ? 100 : Number(req.query.limit);
  const offset = req.query.offset === undefined ? 0 : Number(req.query.offset);

  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE_SIZE ||
      !Number.isInteger(offset) || offset < 0) {
    return res.status(400).json({
      error: `limit must be an integer from 1 to ${MAX_PAGE_SIZE} and offset must be a non-negative integer`
    });
  }
  
  try {
    const result = await pgPool.query(
      `SELECT id, source_text, translated_text, confidence, src_lang, tgt_lang, created_at
       FROM unresolved_terms
       ORDER BY created_at DESC
       LIMIT $1 OFFSET $2`,
      [limit, offset]
    );
    
    const countResult = await pgPool.query(
      `SELECT COUNT(*) FROM unresolved_terms`
    );
    
    res.json({
      terms: result.rows,
      total: Number(countResult.rows[0].count),
      limit,
      offset
    });
  } catch (error) {
    console.error('Unresolved terms fetch error:', error.message);
    res.status(500).json({ error: 'Failed to fetch unresolved terms' });
  }
});

router.post('/text', async (req, res) => {
  const { text, src_lang = 'hin_Deva', tgt_lang = 'sat_Olck' } = req.body || {};

  if (typeof text !== 'string' || !text.trim()) {
    return res.status(400).json({ error: 'Text is required' });
  }
  if (text.length > MAX_TEXT_LENGTH) {
    return res.status(400).json({ error: `Text must be ${MAX_TEXT_LENGTH} characters or fewer` });
  }
  if (typeof src_lang !== 'string' || !src_lang.trim() || src_lang.length > 20 ||
      typeof tgt_lang !== 'string' || !tgt_lang.trim() || tgt_lang.length > 20) {
    return res.status(400).json({ error: 'Language codes must be strings of 20 characters or fewer' });
  }
  
  const redis = req.app.locals.redis;
  const pgPool = req.app.locals.pgPool;
  const cacheKey = getCacheKey('translate', `${src_lang}:${tgt_lang}:${text}`);
  
  const cached = await checkCache(redis, cacheKey);
  if (cached !== null) {
    return res.json({ ...cached, cached: true });
  }
  
  try {
    const response = await axios.post(`${SPEECH_SERVICE_URL}/translate`, {
      text: text.trim(),
      src_lang,
      tgt_lang
    }, { timeout: 60000 });
    
    const { translated, confidence } = response.data || {};
    if (typeof translated !== 'string' ||
        (confidence !== undefined &&
          (typeof confidence !== 'number' || !Number.isFinite(confidence) ||
            confidence < 0 || confidence > 1))) {
      return res.status(502).json({ error: 'Translation service returned an invalid response' });
    }

    const result = { translated };
    if (confidence !== undefined) {
      result.confidence = confidence;
      await logUnresolvedTerm(pgPool, text.trim(), translated, confidence, src_lang, tgt_lang);
    }

    await setCache(redis, cacheKey, result);
    res.json({ ...result, cached: false });
  } catch (error) {
    console.error('Translation error:', error.message);
    res.status(502).json({ error: 'Translation service unavailable' });
  }
});

router.post('/ocr', upload.single('image'), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: 'Image file is required' });
  }
  
  try {
    const formData = new FormData();
    formData.append('file', req.file.buffer, {
      filename: req.file.originalname,
      contentType: req.file.mimetype
    });
    
    const response = await axios.post(`${SPEECH_SERVICE_URL}/ocr`, formData, {
      headers: formData.getHeaders(),
      timeout: 60000
    });
    if (!response.data || typeof response.data.text !== 'string') {
      return res.status(502).json({ error: 'OCR service returned an invalid response' });
    }

    res.json({ text: response.data.text });
  } catch (error) {
    console.error('OCR error:', error.message);
    res.status(502).json({ error: 'OCR service unavailable. Ensure speech-service is running with tesseract installed.' });
  }
});

router.post('/voice', upload.single('audio'), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: 'Audio file is required' });
  }
  
  const redis = req.app.locals.redis;
  const pgPool = req.app.locals.pgPool;
  
  const audioHash = crypto.createHash('sha256').update(req.file.buffer).digest('hex');
  const cacheKey = getCacheKey('pipeline', audioHash);
  
  const cached = await checkCache(redis, cacheKey);
  if (cached !== null) {
    return res.json({ ...cached, cached: true });
  }
  
  try {
    const formData = new FormData();
    formData.append('file', req.file.buffer, {
      filename: req.file.originalname,
      contentType: req.file.mimetype
    });
    
    const response = await axios.post(`${SPEECH_SERVICE_URL}/pipeline/voice`, formData, {
      headers: formData.getHeaders(),
      timeout: 120000,
      responseType: 'json'
    });
    
    const { transcribed, translated, confidence, audio_base64 } = response.data || {};
    if (typeof transcribed !== 'string' || typeof translated !== 'string' ||
        (confidence !== undefined &&
          (typeof confidence !== 'number' || !Number.isFinite(confidence) ||
            confidence < 0 || confidence > 1)) ||
        (audio_base64 !== undefined && typeof audio_base64 !== 'string')) {
      return res.status(502).json({ error: 'Voice service returned an invalid response' });
    }

    const result = { transcribed, translated };
    if (confidence !== undefined) result.confidence = confidence;
    if (audio_base64 !== undefined) result.audio_base64 = audio_base64;
    await setCache(redis, cacheKey, result);
    if (confidence !== undefined) {
      await logUnresolvedTerm(pgPool, transcribed, translated, confidence, 'hin_Deva', 'sat_Olck');
    }
    
    res.json({ ...result, cached: false });
  } catch (error) {
    console.error('Voice pipeline error:', error.message);
    res.status(502).json({ error: 'Voice pipeline service unavailable' });
  }
});

module.exports = router;