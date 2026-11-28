export type ArtifactMeta = {
  id: string;
  hostId: string;
  taskId: string | null;
  name: string;
  size: number;
  sha256: string;
  mime: string;
  createdAt: string;
  expiresAt: string;
};

export type ArtifactShareMeta = {
  artifactId: string;
  targetHostId: string;
  createdAt: string;
  expiresAt: string;
  state: 'available' | 'revoked';
};

export type ArtifactAvailablePayload = {
  artifactId: string;
  name: string;
  size: number;
  sha256: string;
  expiresAt: string;
  fromHost: string;
};
