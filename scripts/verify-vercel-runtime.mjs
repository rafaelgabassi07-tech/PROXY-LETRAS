import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const failures = [];
const rel = f => path.relative(root, f).split(path.sep).join('/');

const expectedApi = [
  'api/index.js','api/health.js','api/proxy/health.js','api/proxy/lyrics/search.js','api/proxy/lyrics/get.js',
  'api/proxy/lyrics/raw.js','api/proxy/config.js','api/proxy/config/reset.js','api/proxy/samples.js',
  'api/proxy/logs.js','api/proxy/logs/clear.js','api/proxy/cache/clear.js'
];
for (const f of expectedApi) if (!fs.existsSync(path.join(root, f))) failures.push(`Missing compatibility Function ${f}`);

// Valida somente o runtime realmente enviado pela Vercel. Arquivos TypeScript de edição
// permanecem no pacote-fonte, mas .vercelignore os exclui do deployment.
const runtimeFiles = [
  ...expectedApi,
  ...fs.readdirSync(path.join(root, 'server')).filter(name => name.endsWith('.js')).map(name => `server/${name}`),
  'local-server.js',
].map(file => path.join(root, file)).filter(fs.existsSync);

const staticImport = /(?:from\s*|import\s*\()\s*['"]([^'"]+)['"]/g;
for (const file of runtimeFiles) {
  const text = fs.readFileSync(file, 'utf8');
  if (/['"][^'"]+\.(?:ts|tsx|mts|cts)['"]/.test(text)) failures.push(`${rel(file)} contains TypeScript runtime specifier`);
  for (const match of text.matchAll(staticImport)) {
    const spec = match[1];
    if (!spec.startsWith('.')) continue;
    const target = path.resolve(path.dirname(file), spec);
    if (!fs.existsSync(target)) failures.push(`${rel(file)} -> missing ${spec}`);
  }
}

const ignore = fs.readFileSync(path.join(root, '.vercelignore'), 'utf8');
for (const required of ['**/*.ts', '**/*.tsx', 'source/']) {
  if (!ignore.includes(required)) failures.push(`.vercelignore must exclude ${required}`);
}

const config = JSON.parse(fs.readFileSync(path.join(root,'vercel.json'),'utf8'));
if (config.framework !== null) failures.push('framework must be null');
if (config.outputDirectory !== 'public') failures.push('outputDirectory must be public');
if (config.buildCommand !== 'echo GLX_NO_BUILD_REQUIRED') failures.push('buildCommand must be a non-destructive no-op');
const searchRewrite = Array.isArray(config.rewrites) && config.rewrites.find(item => item?.source === '/api/proxy/lyrics/search');
if (!searchRewrite) failures.push('Missing centralized /api/proxy/lyrics/search rewrite');
else if (!String(searchRewrite.destination || '').startsWith('/api/index?__glx_path=')) failures.push('Search rewrite must target /api/index with __glx_path');
if ('functions' in config) failures.push('No manual functions map');

const pkg = JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8'));
const metaVersion = fs.readFileSync(path.join(root,'server/meta.js'),'utf8').match(/PROXY_VERSION\s*=\s*['"]([^'"]+)/)?.[1];
if (pkg.version !== metaVersion) failures.push('package.json and server/meta.js versions disagree');
if (pkg.scripts?.build) failures.push('package.json must not run a destructive build script');
if (!fs.existsSync(path.join(root,'public/index.html'))) failures.push('Missing public/index.html');

const prepareText = fs.readFileSync(path.join(root, 'scripts/prepare-vercel.mjs'), 'utf8');
if (/\brm\s*\(/.test(prepareText) || prepareText.includes("rm, stat") || prepareText.includes('await rm(')) {
  failures.push('prepare-vercel must not delete API Functions or runtime files');
}
for (const route of expectedApi) if (!prepareText.includes(route)) failures.push(`prepare-vercel does not protect ${route}`);

const serviceText = fs.readFileSync(path.join(root, 'server/lyricsService.js'), 'utf8');
const routerText = fs.readFileSync(path.join(root, 'server/proxyRouter.js'), 'utf8');
for (const required of [
  'buildRemoteQueries','lyricsMatchQuality','sameSongConfidence','songMatchesRequest','mergeResultMetadata','diceSimilarity',
  'search-v12-artwork-fast', "['lrclib', 'vagalume']", 'providersUsed','providersCompleted','providersSkipped','providerErrors',
  'cacheStatus','bypass-partial','imageUrl','mediaDeferred','clientMode'
]) {
  if (!serviceText.includes(required)) failures.push(`Missing search refinement in lyricsService.js: ${required}`);
}
for (const required of ['x-lyrics-client-mode', 'interactive', 'mediaDeferred', 'proxy_request_start']) {
  if (!routerText.toLowerCase().includes(required.toLowerCase())) failures.push(`Missing APK interactive contract in proxyRouter.js: ${required}`);
}
const indexText = fs.readFileSync(path.join(root, 'api/index.js'), 'utf8');
for (const required of ['proxy_edge_entry', 'adapterPromise', 'logEdgeEntry']) {
  if (!indexText.includes(required)) failures.push(`Missing early-entry/boot resilience in api/index.js: ${required}`);
}
for (const forbidden of ['searchGenius(', 'searchGeniusWeb(', 'customSearch(', 'customGet(', 'searchLetrasMusBr(', 'letras_mus_br', 'verifyExcerptCandidates(', 'fanOutResolvedSongs(']) {
  if (serviceText.includes(forbidden)) failures.push(`Legacy provider/hydration path still active in lyricsService.js: ${forbidden}`);
}

if (failures.length) { console.error(failures.join('\n')); process.exit(1); }
console.log(`VERCEL_COMPAT_FUNCTIONS_OK: ${expectedApi.length} API handlers; /search centralizado em /api/index; log de entrada precoce ativo; contrato interativo ativo`);
