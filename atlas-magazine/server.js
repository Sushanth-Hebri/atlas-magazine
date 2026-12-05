'use strict';
require('dotenv').config({ quiet: true });

const path = require('path');
const express = require('express');
const { rateLimit } = require('express-rate-limit');
const { build } = require('./lib/magazine');

const app = express();
const PORT = process.env.PORT || 3000;
const DAILY_LIMIT = Number(process.env.DAILY_LIMIT) || 7;       // magazines per visitor per 24 h
const UNSPLASH_KEY = process.env.UNSPLASH_ACCESS_KEY || '';

app.disable('x-powered-by');

// Render (and most hosts) put one proxy in front of the app. Without this, every
// visitor would appear to have the proxy's IP and share a single limit.
// If /api/ip (see below) shows the same IP for different people, raise TRUST_PROXY to 2.
app.set('trust proxy', Number(process.env.TRUST_PROXY ?? 1));

/* ---------- rate limits ---------- */

// 1) The real quota: DAILY_LIMIT successful magazines per IP per 24 hours.
//    Failed builds (no match, upstream errors) are refunded.
const dailyLimiter = rateLimit({
  windowMs: 24 * 60 * 60 * 1000,
  limit: DAILY_LIMIT,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skipFailedRequests: true,
  requestWasSuccessful: (req, res) => !res.locals.buildFailed && res.statusCode < 400,
  handler: (req, res) => {
    const resetIn = Math.max(1, Math.ceil((req.rateLimit.resetTime - Date.now()) / 3600000));
    res.status(429).json({
      error: `You have used all ${DAILY_LIMIT} magazines for today. Please come back in about ${resetIn} hour${resetIn === 1 ? '' : 's'}.`
    });
  }
});

// 2) Safety net: counts every attempt (including failures) so nobody can hammer
//    Wikipedia / Unsplash through this server with queries that fail.
const attemptLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 20,
  standardHeaders: false,
  legacyHeaders: false,
  message: { error: 'Too many attempts from your network. Please wait a little and try again.' }
});

/* ---------- API ---------- */

// Streams newline-delimited JSON: {type:'step'} ... then {type:'done'} or {type:'error'}.
app.get('/api/magazine', attemptLimiter, dailyLimiter, async (req, res) => {
  const q = String(req.query.q || '').trim();
  if (!q || q.length > 80) {
    res.locals.buildFailed = true;
    return res.status(400).json({ error: 'Please type a place name (up to 80 characters).' });
  }

  res.status(200).set({
    'Content-Type': 'application/x-ndjson; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Accel-Buffering': 'no'
  });
  res.flushHeaders();
  const send = o => { if (!res.writableEnded) res.write(JSON.stringify(o) + '\n'); };

  try {
    const data = await build(q, msg => send({ type: 'step', msg }), UNSPLASH_KEY);
    send({ type: 'done', data, quota: { limit: req.rateLimit.limit, remaining: req.rateLimit.remaining } });
  } catch (e) {
    console.error('build failed for "%s":', q, e.message);
    res.locals.buildFailed = true;           // refunds the daily quota
    send({ type: 'error', msg: e.message || 'Something went wrong' });
  }
  res.end();
});

// Temporary helper to verify per-visitor IP detection after deploying.
// Set DEBUG_IP=1 in the environment, open /api/ip, then remove the variable.
if (process.env.DEBUG_IP === '1') {
  app.get('/api/ip', (req, res) => res.json({ ip: req.ip, xForwardedFor: req.headers['x-forwarded-for'] || null }));
}

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

/* ---------- static frontend + health check ---------- */
app.get('/healthz', (req, res) => res.type('text').send('ok'));
app.use(express.static(path.join(__dirname, 'public')));

app.listen(PORT, () => {
  console.log(`ATLAS listening on :${PORT}  (limit ${DAILY_LIMIT}/day, Unsplash ${UNSPLASH_KEY ? 'enabled' : 'DISABLED – set UNSPLASH_ACCESS_KEY'})`);
});
