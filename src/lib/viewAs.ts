import { AsyncLocalStorage } from 'node:async_hooks';
import type { Member } from './platformAuth';

// "View as": Sarin (or whoever has `can_view_as` in Directus) looks at the
// platform exactly as a member sees it, without that member's password.
//
// The middleware checks the right to do so and runs the whole request inside
// this store. There, requireMember() answers with the viewed member, and
// directusAdmin refuses every write, so no page or endpoint has to remember
// that it is only being looked at.

export const VIEW_AS_COOKIE = 'zrt_view_as';
export const VIEW_AS_MAX_AGE_SECONDS = 60 * 60; // then it ends by itself

const store = new AsyncLocalStorage<{ member: Member }>();

export const viewedMember = (): Member | null => store.getStore()?.member ?? null;
export const runViewing = <T>(member: Member, fn: () => T): T => store.run({ member }, fn);

export class ViewOnlyError extends Error {
  constructor() {
    super('view_only: nothing is saved while viewing as another member');
  }
}
export function assertMayWrite(): void {
  if (store.getStore()) throw new ViewOnlyError();
}
