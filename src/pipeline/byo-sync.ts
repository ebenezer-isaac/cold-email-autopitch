/**
 * BYO Key Sync
 *
 * At pipeline start, checks if a local GEMINI_API_KEY exists.
 * If yes, ensures LLMC's BYO key is set to it (so LLMC routes through the user's own key).
 * If no local key, leaves BYO unchanged.
 *
 * This means users only configure GEMINI_API_KEY once — it's used for both
 * Gemini grounding verification AND LLMC generation (via BYO).
 */

import { LLMConveyors } from 'llmconveyors';
import { config } from '../config.js';

export async function syncByoKey(): Promise<void> {
  if (!config.geminiApiKey) {
    console.log('[byo] No GEMINI_API_KEY set — skipping BYO sync');
    return;
  }

  const client = new LLMConveyors({ apiKey: config.llmcApiKey });

  try {
    const current = await client.settings.getByoKey();

    if (current.hasKey && current.provider === 'google') {
      console.log('[byo] LLMC BYO key already set (provider: google)');
      return;
    }

    console.log(`[byo] ${current.hasKey ? 'Updating' : 'Setting'} LLMC BYO key to local Gemini key...`);
    await client.settings.setByoKey({
      apiKey: config.geminiApiKey,
      provider: 'google',
    });
    console.log('[byo] BYO key synced to LLMC');
  } catch (err) {
    console.error(`[byo] Failed to sync BYO key: ${(err as Error).message}`);
    console.error('[byo] Generation will use LLMC platform credits instead');
  }
}
