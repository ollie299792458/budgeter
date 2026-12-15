import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage } from 'node:http';
import { GoogleGenAI } from '@google/genai';
import {
  captureScreenshotBase64,
  confirmSnoopJob,
  dumpUiXml,
  ensureEmulatorRunning,
  extractVisibleLabels,
  isEmulatorBooting,
  launchSnoop,
  listAvds,
  listDevices,
  prepareSnoopJob,
  resolveAdbBinary,
} from './scripts/lib/snoopAdb.mjs';
import { createSnoopBatchRunner, type SnoopBatchJobInput } from './scripts/lib/snoopBatchRunner.mjs';

function readJsonBody<T>(req: IncomingMessage): Promise<T> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf-8');
        resolve(JSON.parse(text || '{}') as T);
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

interface SuggestRequestBody {
  model?: 'gemini-4-hydrogen' | 'gemini-3.5-flash-lite';
  categories: string[];
  categoryExamples: Record<string, string[]>;
  transactions: {
    id: string;
    date: string;
    merchant: string;
    description: string;
    amount: number;
    accountProvider: string;
    currentCategory: string;
  }[];
}

/**
 * Dev-only middleware for:
 * 1. Serving local data/transactions.csv (never bundled into dist/)
 * 2. Calling the Gemini Interactions API for Snoop category inference (store: false)
 */
function budgeterLocalPlugin(envApiKey: string, envSnoopPin = ''): Plugin {
  const batchRunner = createSnoopBatchRunner();
  return {
    name: 'budgeter-local-dev-api',
    configureServer(server) {
      server.middlewares.use('/api/local-csv', (_req, res) => {
        const csvPath = path.resolve(process.cwd(), 'data/transactions.csv');
        if (!fs.existsSync(csvPath)) {
          res.statusCode = 404;
          res.end('No local data/transactions.csv found');
          return;
        }
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        fs.createReadStream(csvPath).pipe(res);
      });

      server.middlewares.use('/api/gemini-status', (_req, res) => {
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ configured: Boolean(envApiKey) }));
      });

      server.middlewares.use('/api/gemini-suggest', async (req, res) => {
        res.setHeader('Content-Type', 'application/json');
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end(JSON.stringify({ error: 'Method not allowed' }));
          return;
        }

        const headerKey =
          typeof req.headers['x-gemini-api-key'] === 'string'
            ? req.headers['x-gemini-api-key'].trim()
            : '';
        const apiKey = headerKey || envApiKey;

        if (!apiKey) {
          res.statusCode = 400;
          res.end(
            JSON.stringify({
              error:
                'No Gemini API key configured. Set GEMINI_API_KEY in .env.local or paste a key in the Fixer bar.',
            }),
          );
          return;
        }

        try {
          const body = await readJsonBody<SuggestRequestBody>(req);
          if (!Array.isArray(body.transactions) || body.transactions.length === 0) {
            res.statusCode = 400;
            res.end(JSON.stringify({ error: 'No transactions provided' }));
            return;
          }

          const allowedModels = new Set(['gemini-4-hydrogen', 'gemini-3.5-flash-lite']);
          const model =
            body.model && allowedModels.has(body.model) ? body.model : 'gemini-4-hydrogen';

          const categories = body.categories?.length
            ? body.categories
            : [
                'Groceries',
                'Shopping',
                'Transport',
                'Travel',
                'Eating Out',
                'Home & Family',
                'Health & Beauty',
                'Entertainment',
                'Finances',
                'Charity',
                'Expenses',
                'Cash',
                'Income',
                'Internal Transfers',
                'General',
              ];

          const examplesText = Object.entries(body.categoryExamples ?? {})
            .map(([cat, list]) => `- ${cat}: ${list.join(', ')}`)
            .join('\n');

          const systemInstruction = `You are a UK personal finance categorization assistant matching the user's Snoop category taxonomy.
Classify each bank/card transaction into the single best Snoop category from the allowed list.
Follow the user's own historical Snoop conventions closely:
${examplesText}

Rules:
- Only use "General" if the merchant/description is genuinely ambiguous or unidentifiable.
- Positive amounts from employers/reimbursements are usually "Income" or "Expenses" (or refunds to the original spend category).
- Transfers between the user's own accounts or credit card repayments are "Internal Transfers".
- Return a realistic confidence score from 0.0 to 1.0 and a brief (<=12 words) reason.`;

          const payload = body.transactions.map((t) => ({
            id: t.id,
            date: t.date,
            merchant: t.merchant,
            description: t.description,
            amount_gbp: t.amount,
            provider: t.accountProvider,
            current: t.currentCategory,
          }));

          const responseSchema = {
            type: 'object',
            properties: {
              suggestions: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    txId: { type: 'string', description: 'Exact transaction id from input' },
                    suggestedCategory: {
                      type: 'string',
                      enum: categories,
                      description: 'Best matching Snoop category',
                    },
                    confidence: {
                      type: 'number',
                      description: 'Confidence between 0.0 and 1.0',
                    },
                    reason: {
                      type: 'string',
                      description: 'Concise explanation (max 12 words)',
                    },
                  },
                  required: ['txId', 'suggestedCategory', 'confidence', 'reason'],
                },
              },
            },
            required: ['suggestions'],
          };

          const ai = new GoogleGenAI({ apiKey });
          const interaction = await ai.interactions.create({
            model,
            system_instruction: systemInstruction,
            input: `Categorize these ${payload.length} UK transactions into Snoop categories:\n${JSON.stringify(payload)}`,
            store: false,
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: responseSchema,
            },
          });

          const rawText = interaction.output_text ?? '{}';
          const parsed = JSON.parse(rawText) as {
            suggestions?: {
              txId: string;
              suggestedCategory: string;
              confidence: number;
              reason: string;
            }[];
          };

          res.end(
            JSON.stringify({
              model,
              suggestions: parsed.suggestions ?? [],
            }),
          );
        } catch (err) {
          res.statusCode = 500;
          res.end(
            JSON.stringify({
              error: err instanceof Error ? err.message : 'Gemini request failed',
            }),
          );
        }
      });

      // Dev-only ADB endpoints for Snoop Sync on Android emulator / device
      server.middlewares.use('/api/adb/status', async (req, res) => {
        res.setHeader('Content-Type', 'application/json');
        try {
          const url = new URL(req.url ?? '/', 'http://127.0.0.1');
          const customAdb = url.searchParams.get('adbPath') ?? undefined;
          const adbPath = resolveAdbBinary(customAdb);
          const [devices, avds] = await Promise.all([listDevices(adbPath), listAvds(adbPath)]);
          const emulatorOnline = devices.some((d) => d.state === 'device');
          res.end(
            JSON.stringify({
              adbPath,
              devices,
              avds,
              emulatorOnline,
              emulatorBooting: isEmulatorBooting(),
              hasEnvPin: Boolean(envSnoopPin),
            }),
          );
        } catch (err) {
          res.statusCode = 200;
          res.end(
            JSON.stringify({
              adbPath: resolveAdbBinary(),
              devices: [],
              avds: [],
              emulatorOnline: false,
              emulatorBooting: isEmulatorBooting(),
              hasEnvPin: Boolean(envSnoopPin),
              error: err instanceof Error ? err.message : 'Could not run adb',
            }),
          );
        }
      });

      server.middlewares.use('/api/adb/start-emulator', async (req, res) => {
        res.setHeader('Content-Type', 'application/json');
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end(JSON.stringify({ error: 'Method not allowed' }));
          return;
        }
        try {
          const body = await readJsonBody<{
            adbPath?: string;
            serial?: string;
            avdName?: string;
          }>(req);
          const adbPath = resolveAdbBinary(body.adbPath);
          const result = await ensureEmulatorRunning(adbPath, {
            serial: body.serial?.trim() || 'emulator-5554',
            avdName: body.avdName?.trim(),
          });
          res.end(JSON.stringify(result));
        } catch (err) {
          res.statusCode = 500;
          res.end(
            JSON.stringify({
              ok: false,
              serial: 'emulator-5554',
              started: false,
              avdName: '',
              error: err instanceof Error ? err.message : 'Failed to start emulator',
            }),
          );
        }
      });

      server.middlewares.use('/api/adb/inspect', async (req, res) => {
        res.setHeader('Content-Type', 'application/json');
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end(JSON.stringify({ error: 'Method not allowed' }));
          return;
        }
        try {
          const body = await readJsonBody<{ adbPath?: string; serial?: string }>(req);
          const adbPath = resolveAdbBinary(body.adbPath);
          const serial = body.serial?.trim() || 'emulator-5554';
          const nodes = await dumpUiXml(adbPath, serial);
          const screenshotBase64 = await captureScreenshotBase64(adbPath, serial);
          res.end(
            JSON.stringify({
              ok: true,
              nodeCount: nodes.length,
              visibleLabels: extractVisibleLabels(nodes, 40),
              screenshotBase64,
            }),
          );
        } catch (err) {
          res.statusCode = 500;
          res.end(
            JSON.stringify({
              ok: false,
              error: err instanceof Error ? err.message : 'Failed to inspect device screen',
            }),
          );
        }
      });

      server.middlewares.use('/api/adb/launch-snoop', async (req, res) => {
        res.setHeader('Content-Type', 'application/json');
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end(JSON.stringify({ error: 'Method not allowed' }));
          return;
        }
        try {
          const body = await readJsonBody<{
            adbPath?: string;
            serial?: string;
            pin?: string;
            avdName?: string;
            autoStartEmulator?: boolean;
          }>(req);
          const adbPath = resolveAdbBinary(body.adbPath);
          const serial = body.serial?.trim() || 'emulator-5554';
          const effectivePin = (body.pin ?? '').trim() || envSnoopPin;
          const result = await launchSnoop(adbPath, serial, effectivePin, {
            avdName: body.avdName?.trim(),
            autoStartEmulator: body.autoStartEmulator,
          });
          res.end(
            JSON.stringify({
              ok: result.ok,
              stage: result.stage,
              message: result.message,
              serial: result.serial,
              emulatorStarted: result.emulatorStarted,
              nodeCount: result.nodes.length,
              visibleLabels: extractVisibleLabels(result.nodes, 40),
              screenshotBase64: result.screenshotBase64,
            }),
          );
        } catch (err) {
          res.statusCode = 500;
          res.end(
            JSON.stringify({
              ok: false,
              stage: 'error',
              message: err instanceof Error ? err.message : 'Failed to launch Snoop',
              visibleLabels: [],
              screenshotBase64: null,
            }),
          );
        }
      });

      server.middlewares.use('/api/adb/prepare-job', async (req, res) => {
        res.setHeader('Content-Type', 'application/json');
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end(JSON.stringify({ error: 'Method not allowed' }));
          return;
        }
        try {
          const body = await readJsonBody<{
            adbPath?: string;
            serial?: string;
            mode?: string;
            pin?: string;
            avdName?: string;
            autoStartEmulator?: boolean;
            job: {
              merchant: string;
              sampleDate?: string;
              sampleAmount: number;
              accountName?: string;
              fromCategory: string;
              toCategory: string;
              scope: string;
              txIds: string[];
            };
          }>(req);
          const adbPath = resolveAdbBinary(body.adbPath);
          const serial = body.serial?.trim() || 'emulator-5554';
          const effectivePin = (body.pin ?? '').trim() || envSnoopPin;
          const result = await prepareSnoopJob(
            adbPath,
            serial,
            body.job,
            body.mode ?? 'review',
            effectivePin,
            {
              avdName: body.avdName?.trim(),
              autoStartEmulator: body.autoStartEmulator,
            },
          );
          res.end(JSON.stringify(result));
        } catch (err) {
          res.statusCode = 500;
          res.end(
            JSON.stringify({
              ok: false,
              stage: 'error',
              message: err instanceof Error ? err.message : 'Failed to prepare Snoop job',
              targetNode: null,
              screenshotBase64: null,
              visibleLabels: [],
            }),
          );
        }
      });

      server.middlewares.use('/api/adb/confirm-job', async (req, res) => {
        res.setHeader('Content-Type', 'application/json');
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end(JSON.stringify({ error: 'Method not allowed' }));
          return;
        }
        try {
          const body = await readJsonBody<{
            adbPath?: string;
            serial?: string;
            job: { merchant: string; toCategory: string; scope: string };
            targetBounds?: { cx: number; cy: number };
          }>(req);
          const adbPath = resolveAdbBinary(body.adbPath);
          const serial = body.serial?.trim() || 'emulator-5554';
          const result = await confirmSnoopJob(adbPath, serial, body.job, body.targetBounds);
          res.end(JSON.stringify(result));
        } catch (err) {
          res.statusCode = 500;
          res.end(
            JSON.stringify({
              ok: false,
              message: err instanceof Error ? err.message : 'Failed to confirm Snoop job',
              screenshotBase64: null,
            }),
          );
        }
      });

      // Server-side background batch queue endpoints (survive tab switches / browser reloads)
      server.middlewares.use('/api/adb/batch/status', (_req, res) => {
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify(batchRunner.getStatus()));
      });

      server.middlewares.use('/api/adb/batch/start', async (req, res) => {
        res.setHeader('Content-Type', 'application/json');
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end(JSON.stringify({ error: 'Method not allowed' }));
          return;
        }
        try {
          const body = await readJsonBody<{
            jobs: SnoopBatchJobInput[];
            mode?: string;
            adbPath?: string;
            serial?: string;
            avdName?: string;
            pin?: string;
          }>(req);
          const effectivePin = (body.pin ?? '').trim() || envSnoopPin;
          const result = batchRunner.start({
            jobs: body.jobs,
            mode: body.mode ?? 'review',
            adbPath: body.adbPath ?? '',
            serial: body.serial?.trim() || 'emulator-5554',
            avdName: body.avdName?.trim() || '',
            pin: effectivePin,
          });
          if (!result.ok) res.statusCode = 409;
          res.end(JSON.stringify(result));
        } catch (err) {
          res.statusCode = 500;
          res.end(
            JSON.stringify({
              ok: false,
              error: err instanceof Error ? err.message : 'Failed to start batch',
            }),
          );
        }
      });

      server.middlewares.use('/api/adb/batch/action', async (req, res) => {
        res.setHeader('Content-Type', 'application/json');
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end(JSON.stringify({ error: 'Method not allowed' }));
          return;
        }
        try {
          const body = await readJsonBody<{
            type: 'confirm' | 'mark-done' | 'skip' | 'retry';
            pin?: string;
          }>(req);
          const effectivePin = (body.pin ?? '').trim() || envSnoopPin;
          const result = batchRunner.action({
            type: body.type,
            pin: body.type === 'retry' ? effectivePin : undefined,
          });
          if (!result.ok) res.statusCode = 409;
          res.end(JSON.stringify(result));
        } catch (err) {
          res.statusCode = 500;
          res.end(
            JSON.stringify({
              ok: false,
              error: err instanceof Error ? err.message : 'Failed to apply batch action',
            }),
          );
        }
      });

      server.middlewares.use('/api/adb/batch/stop', (_req, res) => {
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify(batchRunner.stop()));
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const envApiKey = env.GEMINI_API_KEY || process.env.GEMINI_API_KEY || '';
  const envSnoopPin = (env.SNOOP_PIN || process.env.SNOOP_PIN || '').trim();

  return {
    plugins: [react(), budgeterLocalPlugin(envApiKey, envSnoopPin)],
    server: {
      port: 5173,
      host: '127.0.0.1',
      watch: {
        usePolling: true,
        interval: 500,
      },
    },
  };
});
