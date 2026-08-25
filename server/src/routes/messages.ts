import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.js';
import { requireAuth, type AuthedRequest } from '../middleware/auth.js';
import { AppError } from '../errors.js';
import { aiLimiter } from '../middleware/rateLimit.js';
import { serializeMessage } from '../services/agentRunner.js';
import { createMessage } from '../services/messageService.js';
import { orchestrateUserMessage, orchestrateAgentFollowUp } from '../services/orchestrator.js';

export const messagesRouter = Router();

async function findConversation(req: AuthedRequest, id: string) {
  const conv = await prisma.conversation.findFirst({
    where: { id, project: { userId: req.user!.id } },
  });
  if (!conv) throw new AppError(404, 'Conversation not found');
  return conv;
}

messagesRouter.get(
  '/conversations/:id/messages',
  requireAuth,
  async (req: AuthedRequest, res, next) => {
    try {
      const conv = await findConversation(req, req.params.id);
      const limit = Math.min(parseInt(String(req.query.limit ?? '200'), 10) || 200, 500);
      const beforeSeq = req.query.before ? parseInt(String(req.query.before), 10) : null;
      const messages = await prisma.message.findMany({
        where: {
          conversationId: conv.id,
          ...(beforeSeq ? { seq: { lt: beforeSeq } } : {}),
        },
        orderBy: { seq: 'desc' },
        take: limit,
      });
      res.json({
        messages: [...messages].reverse().map(serializeMessage),
        hasMore: messages.length === limit,
      });
    } catch (e) {
      next(e);
    }
  }
);

const sendBody = z.object({ content: z.string().min(1).max(16_000) });

/**
 * User sends a message. Persists it, then triggers the orchestrator
 * asynchronously (the response streams back over Socket.IO).
 */
messagesRouter.post(
  '/conversations/:id/messages',
  requireAuth,
  aiLimiter,
  async (req: AuthedRequest, res, next) => {
    try {
      const body = sendBody.parse(req.body);
      const conv = await findConversation(req, req.params.id);
      const msg = await createMessage({
        conversationId: conv.id,
        senderType: 'user',
        senderId: req.user!.id,
        senderName: (req as any).userName ?? 'User',
        content: body.content,
        metadata: '{}',
      });
      const serialized = serializeMessage(msg);
      const { bus } = await import('../services/bus.js');
      bus.conversationNewMessage(conv.projectId, {
        conversationId: conv.id,
        message: serialized,
      });
      // Orchestration runs in background; HTTP returns immediately.
      void orchestrateUserMessage(conv.id).catch((e) =>
        console.error('[orchestrator] user message failed:', e)
      );
      res.status(201).json(serialized);
    } catch (e) {
      next(e);
    }
  }
);

/** Internal-style endpoint: persist a message on behalf of an agent and trigger follow-ups. */
const agentMsgBody = z.object({
  agentId: z.string().uuid(),
  content: z.string().min(1).max(16_000),
});

messagesRouter.post(
  '/conversations/:id/agent-message',
  requireAuth,
  async (req: AuthedRequest, res, next) => {
    try {
      const body = agentMsgBody.parse(req.body);
      const conv = await findConversation(req, req.params.id);
      const agent = await prisma.agent.findFirst({
        where: { id: body.agentId, projectId: conv.projectId },
      });
      if (!agent) throw new AppError(422, 'Agent does not belong to this conversation’s project');
      const msg = await createMessage({
        conversationId: conv.id,
        senderType: 'agent',
        senderId: agent.id,
        senderName: agent.name,
        content: body.content,
        metadata: JSON.stringify({ manual: true }),
      });
      res.status(201).json(serializeMessage(msg));
      void orchestrateAgentFollowUp(conv.id, agent.id).catch((e) =>
        console.error('[orchestrator] agent follow-up failed:', e)
      );
    } catch (e) {
      next(e);
    }
  }
);
