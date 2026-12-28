import type { KVNamespace } from '@cloudflare/workers-types';

export interface GatewayEnv {
  GITHUB_CLIENT_ID: string;
  GITHUB_CLIENT_SECRET: string;
  GITHUB_VAULT_TOKEN: string;
  OWNER_ID: string;
  DATA_REPO: string;
  DATA_REPO_ID?: string;
  DATA_BRANCH?: string;
  ALLOWED_ORIGINS?: string;
  ALLOW_LOCAL_HTTP?: string;
  AGT_KV: KVNamespace;
}

export interface RouteContext {
  request: Request;
  url: URL;
  env: GatewayEnv;
  fetchImpl: typeof fetch;
  allowOrigin: string | null;
  allowOrigins: string[];
  send: (status: number, body: unknown) => Response;
  fail: (status: number, message: string) => Response;
}
