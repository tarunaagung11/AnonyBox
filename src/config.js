const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

// Muat file .env secara ringan tanpa dependency tambahan
function loadEnvFile(envPath) {
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) {
      process.env[key] = value;
    }
  }
}

const ROOT_DIR = path.resolve(__dirname, '..');
loadEnvFile(path.join(ROOT_DIR, '.env'));

function getLanIPv4Addresses() {
  const interfaces = os.networkInterfaces();
  const addresses = [];
  for (const [name, entries] of Object.entries(interfaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.family === 'IPv4' && !entry.internal) {
        addresses.push({ name, address: entry.address });
      }
    }
  }
  // Prioritaskan IP jaringan lokal umum (192.168.x.x, 10.x.x.x, 172.16-31.x.x)
  addresses.sort((a, b) => {
    const score = (ip) => {
      if (ip.startsWith('192.168.')) return 0;
      if (ip.startsWith('10.')) return 1;
      if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(ip)) return 2;
      return 3;
    };
    return score(a.address) - score(b.address);
  });
  return addresses;
}

const DATA_DIR = path.join(ROOT_DIR, 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

// Pastikan session secret konsisten antar restart walau belum diset di .env
function resolveSessionSecret() {
  if (
    process.env.SESSION_SECRET &&
    process.env.SESSION_SECRET !== 'ganti-dengan-secret-acak-yang-kuat'
  ) {
    return process.env.SESSION_SECRET;
  }
  const secretFile = path.join(DATA_DIR, '.session_secret');
  if (fs.existsSync(secretFile)) {
    return fs.readFileSync(secretFile, 'utf8').trim();
  }
  const generated = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(secretFile, generated, { mode: 0o600 });
  return generated;
}

const PORT = Number(process.env.PORT || 3000);
const RATE_LIMIT_SECONDS = Math.max(0, Number(process.env.RATE_LIMIT_SECONDS ?? 10));
const PUBLIC_BASE_URL = (process.env.PUBLIC_BASE_URL || '').replace(/\/+$/, '');

function resolvePublicBaseUrl(req) {
  if (PUBLIC_BASE_URL) return PUBLIC_BASE_URL;

  const host = req?.get?.('host') || '';
  const proto = req?.headers?.['x-forwarded-proto'] || req?.protocol || 'http';
  const isLocalhost =
    !host ||
    host.startsWith('localhost') ||
    host.startsWith('127.0.0.1') ||
    host.startsWith('[::1]');

  if (!isLocalhost) {
    return `${proto}://${host}`;
  }

  const lanIps = getLanIPv4Addresses();
  if (lanIps.length > 0) {
    return `http://${lanIps[0].address}:${PORT}`;
  }

  return `http://localhost:${PORT}`;
}

const CATEGORIES = [
  'Fasilitas',
  'Operasional',
  'Komunikasi',
  'SDM & Kebijakan',
  'IT & Sistem',
  'Lainnya',
];

module.exports = {
  ROOT_DIR,
  DATA_DIR,
  DB_PATH: path.join(DATA_DIR, 'keluhan.db'),
  PORT,
  RATE_LIMIT_SECONDS,
  PUBLIC_BASE_URL,
  ADMIN_USERNAME: process.env.ADMIN_USERNAME || 'admin',
  ADMIN_PASSWORD: process.env.ADMIN_PASSWORD || 'admin123',
  SESSION_SECRET: resolveSessionSecret(),
  CATEGORIES,
  getLanIPv4Addresses,
  resolvePublicBaseUrl,
};
