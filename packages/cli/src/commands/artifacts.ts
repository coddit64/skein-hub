import { readConfig } from '../config.js';
import {
  downloadArtifact,
  listArtifacts,
  uploadArtifact,
} from '../artifacts.js';

export async function runArtifactUpload(opts: {
  path: string;
  shareTo?: string | null;
  json?: boolean;
}): Promise<string> {
  const cfg = readConfig();
  const result = await uploadArtifact(cfg, opts.path, { shareTo: opts.shareTo ?? null });
  if (opts.json) return JSON.stringify(result);
  return [
    `uploaded ${result.artifact.name} (${result.artifact.size} bytes)`,
    `id: ${result.artifact.id}`,
    `sha256: ${result.artifact.sha256}`,
    `expires: ${result.artifact.expiresAt}`,
  ].join('\n');
}

export async function runArtifactPull(opts: {
  id: string;
  to?: string;
  json?: boolean;
}): Promise<string> {
  const cfg = readConfig();
  const path = await downloadArtifact(cfg, opts.id, opts.to);
  return opts.json ? JSON.stringify({ path }) : path;
}

export async function runArtifactList(opts: { json?: boolean } = {}): Promise<string> {
  const artifacts = await listArtifacts(readConfig());
  if (opts.json) return JSON.stringify(artifacts);
  if (artifacts.length === 0) return 'no artifacts';
  return artifacts
    .map((a) => `${a.id}\t${a.name}\t${a.size}\t${a.expiresAt}`)
    .join('\n');
}
