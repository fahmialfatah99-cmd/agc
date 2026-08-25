import { io, type Socket } from 'socket.io-client';
import { getToken } from '../stores/auth';

let socket: Socket | null = null;

/** Singleton socket connection, authenticated via JWT in the handshake. */
export function getSocket(): Socket {
  if (socket?.connected) return socket;
  const token = getToken();
  socket = io('/', {
    auth: { token },
    transports: ['websocket', 'polling'],
    reconnection: true,
    reconnectionDelay: 800,
  });
  return socket;
}

export function reconnectSocket(): Socket {
  if (socket) {
    socket.disconnect();
    socket = null;
  }
  return getSocket();
}

export function disconnectSocket() {
  socket?.disconnect();
  socket = null;
}
