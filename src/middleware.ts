import { defineMiddleware } from 'astro:middleware';
import { requireMember, memberById, canViewAs } from './lib/platformAuth';
import { runViewing, VIEW_AS_COOKIE } from './lib/viewAs';

// Only "view as" lives here (see lib/viewAs.ts). Everyone else passes straight through.
const OWN = new Set(['/api/platform/view-as', '/api/platform/login', '/api/platform/logout']);

export const onRequest = defineMiddleware(async (context, next) => {
  const path = context.url.pathname.replace(/\/+$/, '');
  const chosen = context.cookies.get(VIEW_AS_COOKIE)?.value;
  if (!chosen || OWN.has(path) || !/^\/(api\/)?platform(\/|$)/.test(path)) return next();

  // The right is checked again on every request, so taking it away works at once.
  const viewer = await requireMember(context.request);
  const member = viewer && (await canViewAs(viewer)) ? await memberById(Number(chosen)) : null;
  if (!viewer || !member) {
    context.cookies.delete(VIEW_AS_COOKIE, { path: '/' });
    return next();
  }
  if (context.request.method !== 'GET' && context.request.method !== 'HEAD') {
    return new Response(JSON.stringify({ error: 'view_only' }), { status: 403, headers: { 'Content-Type': 'application/json' } });
  }
  context.locals.viewing = true;
  return runViewing(member, async () => {
    const res = await next();
    // The browser must never show the viewer's own page in place of the member's, or the reverse.
    if (res.headers.get('content-type')?.includes('text/html')) res.headers.set('Cache-Control', 'private, no-store');
    return res;
  });
});
