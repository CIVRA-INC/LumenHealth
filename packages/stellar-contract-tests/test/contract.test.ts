// Runs the API's client against the real stellar-service Express app. No network beyond loopback.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  AnchoringNotConfiguredError,
  InvalidExportBundleError,
  StellarVerifierClient,
} from '../../../apps/api/src/modules/audit/stellar-verifier.client';
import { createInternalApp } from '../../../apps/stellar-service/src/internal-app';

const token = 'test-internal-service-token';
const servers: Server[] = [];

async function serve(app: ReturnType<typeof createInternalApp>): Promise<string> {
  const server = createServer(app);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

const lookup = async (tx: string) => (tx === 'known' ? 'root' : null);
const sign = (payload: string) => ({ signature: `sig-${payload}`, publicKey: 'GFAKE' });
const bundle = {
  manifest: { clinicId: 'c1', entriesDigest: 'd', generatedAt: '2026-01-01T00:00:00.000Z' },
  signature: 'c2ln',
  signingPublicKey: 'GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H',
  entries: [],
} as never;
const entries = [{ auditId: 'a1', sha256Hash: 'h', createdAt: '2026-01-01T00:00:00.000Z' }];

let full: StellarVerifierClient;
let bare: StellarVerifierClient;
let fullUrl: string;

beforeAll(async () => {
  fullUrl = await serve(
    createInternalApp(
      lookup,
      sign,
      async (batch) => ({ anchored: batch.length }) as never,
      async () => ({ status: 'ok' }) as never,
    ),
  );
  full = new StellarVerifierClient({ baseUrl: fullUrl, token });
  bare = new StellarVerifierClient({ baseUrl: await serve(createInternalApp(lookup, sign)), token });
});

afterAll(() => {
  servers.forEach((server) => server.close());
});

describe('StellarVerifierClient against createInternalApp', () => {
  it('runs every method', async () => {
    await expect(full.fetchAnchoredMerkleRoot('known')).resolves.toBe('root');
    await expect(full.signExportManifest('p')).resolves.toEqual(sign('p'));
    await expect(full.verifyExportBundleRemote(bundle)).resolves.toMatchObject({ clinicId: 'c1' });
    await expect(full.fetchAnchoringHealth()).resolves.toEqual({ status: 'ok' });
    await expect(full.anchorEntriesImmediately(entries)).resolves.toEqual({ anchored: 1 });
  });

  it('handles 404', async () => {
    await expect(full.fetchAnchoredMerkleRoot('missing')).resolves.toBeNull();
  });

  it('handles 400', async () => {
    await expect(full.verifyExportBundleRemote({} as never)).rejects.toBeInstanceOf(
      InvalidExportBundleError,
    );
    await expect(full.anchorEntriesImmediately([])).rejects.toMatchObject({
      status: 400,
      code: 'INVALID_BODY',
    });
  });

  it('handles 401', async () => {
    const wrong = new StellarVerifierClient({ baseUrl: fullUrl, token: 'wrong' });
    await expect(wrong.signExportManifest('p')).rejects.toMatchObject({ status: 401 });
  });

  it('handles 501', async () => {
    await expect(bare.fetchAnchoringHealth()).rejects.toBeInstanceOf(AnchoringNotConfiguredError);
    await expect(bare.anchorEntriesImmediately(entries)).rejects.toMatchObject({ status: 501 });
  });
});
