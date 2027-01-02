import { Router, type Response } from 'express';
import { z } from 'zod';
import type { Env } from '../../config/env.js';
import { authenticate, currentUser, requirePermission } from '../../middleware/authenticate.js';
import { createRateLimit } from '../../middleware/browser-guards.js';
import { validate, validatedInput } from '../../middleware/validate.js';
import type { Database } from '../../shared/db/prisma.js';
import { notFound, transaction } from '../../shared/db/workflow.js';
import { paginationShape, sendPage } from '../../shared/utils/pagination.js';
import { sendSuccess } from '../../shared/utils/respond.js';
import { recordAudit } from '../audit/audit.service.js';
import { toolsFor } from './access.js';
import { answer } from './orchestrator.js';
import { unavailableError, type AiProvider } from './provider.js';

const HISTORY_MESSAGES = 10;
const SHOWN_MESSAGES = 100;
/** All rounds and retries of one question. */
const DEADLINE_MS = 60_000;

const listQuery = z.strictObject(paginationShape);
const idParams = z.strictObject({ id: z.uuid() });
const createBody = z.strictObject({ title: z.string().trim().min(1).max(100).optional() });
const messageBody = z.strictObject({ content: z.string().trim().min(1).max(2000) });

const summary = { id: true, title: true, createdAt: true, updatedAt: true } as const;
const shown = {
  id: true,
  role: true,
  content: true,
  sourceMetadata: true,
  createdAt: true,
} as const;

interface Input {
  query: z.infer<typeof listQuery>;
  params: z.infer<typeof idParams>;
  body: z.infer<typeof createBody> & z.infer<typeof messageBody>;
}

export function aiRouter(db: Database, env: Env, provider: AiProvider | undefined): Router {
  const router = Router();
  const guard = [authenticate(db, env.JWT_ACCESS_SECRET), requirePermission('ai.chat')];
  const perUser = createRateLimit(env.AI_RATE_LIMIT, { key: (res) => currentUser(res).id });
  const perUserCreate = createRateLimit(env.AI_RATE_LIMIT, { key: (res) => currentUser(res).id });
  const input = (res: Response) => validatedInput<Input>(res);

  /** Someone else's conversation is indistinguishable from a missing one. */
  async function owned(res: Response) {
    const conversation = await db.aiConversation.findFirst({
      where: { id: input(res).params.id, userId: currentUser(res).id },
      select: summary,
    });
    if (!conversation) throw notFound('Conversation');
    return conversation;
  }

  router.get('/conversations', ...guard, validate({ query: listQuery }), async (_req, res) => {
    const { page, limit } = input(res).query;
    const where = { userId: currentUser(res).id };
    const [totalRecords, data] = await Promise.all([
      db.aiConversation.count({ where }),
      db.aiConversation.findMany({
        where,
        select: summary,
        orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);
    sendPage(res, data, { page, limit, totalRecords }, 'Conversations');
  });

  router.post(
    '/conversations',
    ...guard,
    perUserCreate,
    validate({ body: createBody }),
    async (_req, res) => {
      const { title } = input(res).body;
      const created = await db.aiConversation.create({
        data: { userId: currentUser(res).id, title: title ?? null },
        select: summary,
      });
      sendSuccess(res, created, 'Conversation created', 201);
    },
  );

  router.get('/conversations/:id', ...guard, validate({ params: idParams }), async (_req, res) => {
    const conversation = await owned(res);
    const latest = await db.aiMessage.findMany({
      where: { conversationId: conversation.id },
      select: shown,
      orderBy: [{ createdAt: 'desc' }, { role: 'desc' }],
      take: SHOWN_MESSAGES,
    });
    sendSuccess(res, { ...conversation, messages: latest.reverse() }, 'Conversation');
  });

  router.post(
    '/conversations/:id/messages',
    ...guard,
    perUser,
    validate({ params: idParams, body: messageBody }),
    async (req, res) => {
      const conversation = await owned(res);
      if (!provider) throw unavailableError('The AI assistant is not configured on this server.');
      const { content } = input(res).body;
      const askedAt = new Date();
      const tools = toolsFor(currentUser(res));
      // Earlier answers may quote data the user has since lost access to.
      const past = await db.aiMessage.findMany({
        where: { conversationId: conversation.id, role: 'ASSISTANT' },
        select: { toolMetadata: true },
      });
      const names = new Set(tools.map((tool) => tool.name));
      const narrowed = past.some((message) => {
        const { access } = (message.toolMetadata ?? {}) as { access?: string[] };
        return !access || access.some((name) => !names.has(name));
      });
      const history = await db.aiMessage.findMany({
        where: { conversationId: conversation.id },
        select: { role: true, content: true },
        orderBy: [{ createdAt: 'desc' }, { role: 'desc' }],
        take: HISTORY_MESSAGES,
      });
      const result = await answer(
        db,
        provider,
        {
          content,
          tools,
          history: history.reverse().map((m) => ({
            role: m.role === 'USER' ? 'user' : 'assistant',
            content:
              narrowed && m.role === 'ASSISTANT'
                ? '(Withheld: your access has changed since this answer.)'
                : m.content,
          })),
        },
        AbortSignal.timeout(DEADLINE_MS),
      );

      // Stored only once answered, so a failure leaves no half of an exchange.
      const messages = await transaction(db, async (tx) => {
        // Also fails if the conversation was deleted while the model was answering.
        const { count } = await tx.aiConversation.updateMany({
          where: { id: conversation.id },
          data: { updatedAt: new Date(), title: conversation.title ?? content.slice(0, 60) },
        });
        if (count === 0) throw notFound('Conversation');
        const question = await tx.aiMessage.create({
          data: { conversationId: conversation.id, role: 'USER', content, createdAt: askedAt },
          select: shown,
        });
        const reply = await tx.aiMessage.create({
          data: {
            conversationId: conversation.id,
            role: 'ASSISTANT',
            content: result.text,
            toolMetadata: { calls: result.toolCalls, access: [...names] },
            sourceMetadata: result.sources as object[],
            tokenUsage: result.tokens,
          },
          select: shown,
        });
        return [question, reply];
      });
      req.log.info(
        { tools: result.toolCalls, tokens: result.tokens, ms: Date.now() - askedAt.getTime() },
        'AI question answered',
      );
      sendSuccess(res, { messages }, 'Answer', 201);
    },
  );

  router.delete(
    '/conversations/:id',
    ...guard,
    validate({ params: idParams }),
    async (req, res) => {
      const conversation = await owned(res);
      await transaction(db, async (tx) => {
        // Messages and their metadata go with it; the audit record has no content.
        const { count } = await tx.aiConversation.deleteMany({ where: { id: conversation.id } });
        if (count === 0) throw notFound('Conversation');
        await recordAudit(tx, req, {
          userId: currentUser(res).id,
          action: 'DELETE',
          module: 'ai',
          entityType: 'ai_conversation',
          entityId: conversation.id,
        });
      });
      sendSuccess(res, null, 'Conversation deleted');
    },
  );

  return router;
}
