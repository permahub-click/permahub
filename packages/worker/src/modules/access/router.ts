import { Hono } from 'hono';
import { ContractError, opaqueId, type CommandResult } from '@permahub/shared/contracts/v2';
import type { Env } from '../../core';
import { authenticateRequest, ControlError, type ControlContext } from '../control-plane/commands';
import * as D from './domain';
export const accessRouter = new Hono<{ Bindings: Env }>();
accessRouter.onError((error, c) => {
  const request_id = crypto.randomUUID();
  if (error instanceof ContractError)
    return c.json(
      {
        error: {
          code: 'INVALID_ARGUMENT',
          message: error.message,
          retryable: false,
          request_id,
          field_errors: { [error.field]: error.message },
        },
      },
      400,
    );
  if (error instanceof SyntaxError)
    return c.json(
      { error: { code: 'INVALID_ARGUMENT', message: 'Malformed JSON', retryable: false, request_id } },
      400,
    );
  if (error instanceof ControlError)
    return c.json(
      { error: { code: error.code, message: error.message, retryable: error.retryable, request_id } },
      error.status as 400,
    );
  console.error('Access request failed', request_id);
  return c.json(
    { error: { code: 'INTERNAL_ERROR', message: 'Internal access error', retryable: false, request_id } },
    500,
  );
});
function route(
  path: string,
  action: string,
  handler: (ctx: ControlContext, id: string) => Promise<unknown>,
  command = false,
) {
  accessRouter.post(path, async (c) => {
    c.header('Cache-Control', 'no-store');
    if (new URL(c.req.url).search) throw new ContractError('path', 'Query strings are not allowed on signed routes');
    const ctx = await authenticateRequest(c.env, await c.req.json(), new URL(c.req.url).pathname, action),
      id = c.req.param('id');
    if (id) opaqueId(id, 'path.id');
    const result = await handler(ctx, id ?? '');
    const bookmark = ctx.db.getBookmark();
    if (bookmark) c.header('X-D1-Bookmark', bookmark);
    return c.json(
      result as Record<string, unknown>,
      command ? ((result as CommandResult).status === 'accepted' ? 202 : 201) : 200,
    );
  });
}
route('/access/query', 'access.query', D.queryAccess);
route('/access/invitations/query', 'access.invitations.query', D.queryInvitations);
route('/access/invitations', 'access.invitations.create', D.createInvitation, true);
route('/access/invitations/:id/accept', 'access.invitations.accept', D.acceptInvitation, true);
route('/access/members/role', 'access.members.role', D.changeRole, true);
route('/access/members/remove', 'access.members.remove', D.removeMember, true);
route('/access/promotions/:id/approve', 'access.promotions.approve', D.approvePromotion, true);
route('/access/trash/query', 'access.trash.query', D.queryTrash);
route('/workspaces/:id/transfer', 'workspaces.transfer', D.transferWorkspace, true);
route('/workspaces/:id/delete', 'workspaces.delete', D.deleteWorkspace, true);
route('/workspaces/:id/restore', 'workspaces.restore', (ctx, id) => D.restoreResource(ctx, 'workspace', id), true);
route('/bucket/standalone', 'bucket.standalone.create', D.createStandalone, true);
route('/bucket/delete', 'bucket.delete', D.deleteBuckets, true);
route('/bucket/:id/restore', 'bucket.restore', (ctx, id) => D.restoreResource(ctx, 'bucket', id), true);
