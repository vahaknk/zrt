import type { APIRoute } from 'astro';
import { requireMember, memberById, canViewAs } from '../../../lib/platformAuth';
import { adminPost } from '../../../lib/directusAdmin';
import { VIEW_AS_COOKIE, VIEW_AS_MAX_AGE_SECONDS } from '../../../lib/viewAs';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

// Starts looking at the platform as a member. POST { member: id }
export const POST: APIRoute = async ({ request, cookies }) => {
  const viewer = await requireMember(request);
  if (!viewer) return json({ error: 'Unauthorized' }, 401);
  if (!(await canViewAs(viewer))) return json({ error: 'Forbidden' }, 403);
  const id = Number((await request.json().catch(() => ({})))?.member);
  const member = id !== viewer.id ? await memberById(id) : null;
  if (!member) return json({ error: 'Not found' }, 404);
  try {
    // Written down first: without a record there is no viewing.
    await adminPost('/items/platform_view_log', { viewer: viewer.id, member: member.id, started_at: new Date().toISOString() });
  } catch (e) {
    console.error('View-as could not be recorded:', e);
    return json({ error: 'not_recorded' }, 500);
  }
  cookies.set(VIEW_AS_COOKIE, String(member.id), {
    path: '/', maxAge: VIEW_AS_MAX_AGE_SECONDS, httpOnly: true, secure: import.meta.env.PROD, sameSite: 'strict',
  });
  return json({ success: true });
};

// Back to one's own account.
export const DELETE: APIRoute = async ({ cookies }) => {
  cookies.delete(VIEW_AS_COOKIE, { path: '/' });
  return json({ success: true });
};
