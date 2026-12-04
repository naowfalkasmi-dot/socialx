import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = 3000;
const HOST = '0.0.0.0';

app.use((req, res, next) => {
  const blocked = [
    '/server.js',
    '/package.json',
    '/package-lock.json',
    '/metadata.json',
    '/setup-appwrite-schema.js',
    '/appwrite/sdk/server.js',
    '/appwrite/permissions.js'
  ];
  const blockedPrefixes = [
    '/.',
    '/appwrite/functions/',
    '/tests/',
    '/docs/'
  ];
  if (
    blocked.includes(req.path) ||
    blockedPrefixes.some(prefix => req.path.startsWith(prefix))
  ) {
    return res.status(404).end();
  }
  next();
});

app.use(express.static(__dirname));

app.listen(PORT, HOST, () => {
  console.log(`SocialX server running at http://${HOST}:${PORT}`);
});
