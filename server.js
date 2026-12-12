import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = 3000;
const HOST = '0.0.0.0';

// مسارات ثابتة وآمنة لتنزيل ملفات التصدير فقط من المجلد الرئيسي
app.get('/socialx-github-pages.zip', (req, res) => {
  res.sendFile(path.join(__dirname, 'socialx-github-pages.zip'), err => {
    if (err) res.status(404).end();
  });
});

app.get('/socialx-github-pages.txt', (req, res) => {
  res.sendFile(path.join(__dirname, 'socialx-github-pages.txt'), err => {
    if (err) res.status(404).end();
  });
});

app.use((req, res, next) => {
  const blocked = [
    '/server.js',
    '/server-config.js',
    '/permissions.js',
    '/main.js',
    '/package.json',
    '/package-lock.json',
    '/appwrite.json',
    '/metadata.json',
    '/setup-appwrite-schema.js',
    '/walkthrough.md',
    '/appwrite/server-config.js',
    '/appwrite/sdk/server.js',
    '/appwrite/permissions.js'
  ];
  const blockedPrefixes = [
    '/.',
    '/appwrite/functions/',
    '/tests/',
    '/docs/',
    '/scripts/',
    '/dist/'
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
