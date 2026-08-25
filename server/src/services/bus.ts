import type { Server, Socket } from 'socket.io';

/**
 * Thin typed wrapper around the Socket.IO server instance so any service
 * can broadcast realtime events without importing circular dependencies.
 * The io instance is registered once at startup (see sockets/index.ts).
 */
class Bus {
  private io: Server | null = null;

  register(io: Server) {
    this.io = io;
  }

  room(projectId: string): string {
    return `project:${projectId}`;
  }

  private emit(projectId: string, event: string, payload: unknown) {
    this.io?.to(this.room(projectId)).emit(event, payload);
  }

  conversationNewMessage(projectId: string, payload: {
    conversationId: string;
    message: any;
  }) {
    this.emit(projectId, 'conversation:new_message', payload);
  }

  messageToken(projectId: string, payload: {
    conversationId: string;
    messageId: string;
    agentId: string;
    delta: string;
    seq: number;
  }) {
    this.emit(projectId, 'message:token', payload);
  }

  agentStatusChanged(projectId: string, payload: {
    conversationId?: string;
    agentId: string;
    status: 'thinking' | 'streaming' | 'tool_running' | 'idle' | 'error';
    detail?: string;
  }) {
    this.emit(projectId, 'agent:status_changed', payload);
  }

  toolExecutionStarted(projectId: string, payload: {
    conversationId: string;
    agentId: string;
    tool: string;
    args?: unknown;
  }) {
    this.emit(projectId, 'tool:execution_started', payload);
  }

  toolExecutionCompleted(projectId: string, payload: {
    conversationId: string;
    agentId: string;
    tool: string;
    ok: boolean;
    artifactPath?: string;
  }) {
    this.emit(projectId, 'tool:execution_completed', payload);
  }

  taskUpdated(projectId: string, payload: { task: any; event: string }) {
    this.emit(projectId, 'task:updated', payload);
  }

  activity(projectId: string, payload: unknown) {
    this.emit(projectId, 'project:activity', payload);
  }

  filesUpdated(projectId: string) {
    this.emit(projectId, 'project:files_updated', {});
  }
}

export const bus = new Bus();

export function socketRoom(socket: Socket, projectId: string) {
  return socket.join(`project:${projectId}`);
}
