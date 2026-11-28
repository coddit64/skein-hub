import type { WebSocket } from 'ws';
import type { Envelope } from '@skein/shared';

const sockets = new Map<string, WebSocket>();

const OPEN = 1;

export function registerHost(hostId: string, socket: WebSocket): void {
  const previous = sockets.get(hostId);
  if (previous && previous !== socket) previous.close(1000, 'replaced');
  sockets.set(hostId, socket);
}

export function unregisterHost(hostId: string, socket: WebSocket): void {
  if (sockets.get(hostId) === socket) sockets.delete(hostId);
}

export function sendToHost(hostId: string, env: Envelope): boolean {
  const socket = sockets.get(hostId);
  if (!socket || socket.readyState !== OPEN) return false;
  socket.send(JSON.stringify(env));
  return true;
}

export function closeHost(hostId: string): void {
  const socket = sockets.get(hostId);
  sockets.delete(hostId);
  socket?.close(1008, 'revoked');
}

export function isHostOnline(hostId: string): boolean {
  const socket = sockets.get(hostId);
  return !!socket && socket.readyState === OPEN;
}
