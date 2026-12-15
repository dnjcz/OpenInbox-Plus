// R2 through its S3-compatible API (aws4fetch signs requests). Uploads use UNSIGNED-PAYLOAD so a
// 25 MB message isn't hashed on the free plan's CPU budget.
import { AwsClient } from 'aws4fetch';
import type { BlobStore } from './index';

export interface R2Config {
  accountId?: string | null;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  // Custom S3-compatible endpoint URL (e.g. MinIO, Backblaze B2, or private Workers VPC origin).
  endpoint?: string;
  region?: string;
  useVpc?: boolean;
}

export class R2S3Store implements BlobStore {
  readonly kind = 'r2' as const;
  readonly maxBytes = Number.POSITIVE_INFINITY;
  private client: AwsClient;
  private base: string;

  constructor(private config: R2Config, private fetcher?: Fetcher) {
    this.client = new AwsClient({
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
      service: 's3',
      region: config.region?.trim() || 'auto',
    });
    const customEndpoint = config.endpoint?.trim();
    const defaultEndpoint = config.useVpc
      ? 'http://172.17.0.1:9010'
      : `https://${config.accountId}.r2.cloudflarestorage.com`;
    const endpoint = customEndpoint || defaultEndpoint;
    this.base = `${endpoint.replace(/\/$/, '')}/${encodeURIComponent(config.bucket)}`;
  }

  private url(key: string): string {
    return `${this.base}/${key.split('/').map(encodeURIComponent).join('/')}`;
  }

  private async send(url: string, init: RequestInit): Promise<Response> {
    if (this.config.useVpc) {
      if (!this.fetcher) throw new Error('Workers VPC S3_STORAGE binding is not configured on this Worker.');
      const signed = await this.client.sign(url, init);
      return this.fetcher.fetch(signed);
    }
    return this.client.fetch(url, init);
  }

  async put(key: string, data: Uint8Array, contentType = 'application/octet-stream'): Promise<void> {
    const res = await this.send(this.url(key), {
      method: 'PUT',
      body: data,
      headers: { 'Content-Type': contentType, 'X-Amz-Content-Sha256': 'UNSIGNED-PAYLOAD' },
    });
    if (!res.ok) throw new Error(`S3 upload failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
  }

  async get(key: string): Promise<Uint8Array | null> {
    const res = await this.send(this.url(key), { headers: { 'X-Amz-Content-Sha256': 'UNSIGNED-PAYLOAD' } });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`S3 read failed (${res.status})`);
    return new Uint8Array(await res.arrayBuffer());
  }

  async getRange(key: string, offset: number, length: number): Promise<Uint8Array | null> {
    if (length <= 0) return new Uint8Array(0);
    const res = await this.send(this.url(key), {
      headers: { Range: `bytes=${offset}-${offset + length - 1}`, 'X-Amz-Content-Sha256': 'UNSIGNED-PAYLOAD' },
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`S3 read failed (${res.status})`);
    return new Uint8Array(await res.arrayBuffer());
  }

  async delete(keys: string[]): Promise<void> {
    for (const key of keys) {
      const res = await this.send(this.url(key), { method: 'DELETE', headers: { 'X-Amz-Content-Sha256': 'UNSIGNED-PAYLOAD' } });
      if (!res.ok && res.status !== 404) throw new Error(`S3 delete failed (${res.status})`);
    }
  }

  // Put, read back and delete a test object: proves the credentials and bucket work.
  async selfTest(): Promise<void> {
    const key = `openinbox-selftest/${crypto.randomUUID()}`;
    const payload = new TextEncoder().encode(`openinbox ${new Date().toISOString()}`);
    await this.put(key, payload, 'text/plain');
    const back = await this.get(key);
    await this.delete([key]);
    if (!back || new TextDecoder().decode(back) !== new TextDecoder().decode(payload)) {
      throw new Error('R2 returned different data than was written.');
    }
  }
}
