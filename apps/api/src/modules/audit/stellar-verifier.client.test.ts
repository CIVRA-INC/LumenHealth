import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  StellarServiceError,
  StellarServiceUnavailableError,
  StellarVerifierClient,
} from './stellar-verifier.client';

const client = new StellarVerifierClient({ baseUrl: 'http://stellar', token: 't', timeoutMs: 20 });

describe('StellarVerifierClient errors', () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    [401, 'UNAUTHORIZED'],
    [413, 'UNKNOWN'],
    [500, 'SIGNING_ERROR'],
    [502, 'HORIZON_ERROR'],
  ])('exposes the upstream status and code for %i', async (status, code) => {
    const body = code === 'UNKNOWN' ? '<html>' : JSON.stringify({ error: code, message: 'no' });
    vi.stubGlobal('fetch', async () => new Response(body, { status }));
    await expect(client.signExportManifest('p')).rejects.toMatchObject({ status, code });
    await expect(client.signExportManifest('p')).rejects.toBeInstanceOf(StellarServiceError);
  });

  it('reports a network failure', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('fetch failed');
    });
    await expect(client.fetchAnchoringHealth()).rejects.toMatchObject({ timedOut: false });
  });

  it('times out', async () => {
    vi.stubGlobal(
      'fetch',
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(init.signal?.reason));
        }),
    );
    const call = client.fetchAnchoringHealth();
    await expect(call).rejects.toBeInstanceOf(StellarServiceUnavailableError);
    await expect(call).rejects.toMatchObject({ timedOut: true });
  });
});
