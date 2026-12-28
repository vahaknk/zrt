import { randomBytes } from 'crypto';
import { adminGet } from './directusAdmin';
import { TIMEZONE_GROUPS } from './minorFormContent';
import { viewedMember } from './viewAs';

const SESSION_COOKIE = 'zrt_platform_session';
const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 30; // 30 days

// True only for http(s) addresses — used to keep material links from being
// javascript:/data: URLs that would run code when a student clicks them.
export function isWebUrl(value: unknown): value is string {
  try {
    const u = new URL(String(value));
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

export function generateRandomPassword(): string {
  return randomBytes(8).toString('base64').replace(/[^a-zA-Z0-9]/g, '').slice(0, 10);
}

// First name + first letter of last name, e.g. "Ani Petrosyan" -> "anip".
// No transliteration — a non-Latin name just produces a non-Latin username,
// which the member can still type fine on their own keyboard/layout.
export function baseUsername(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'user';
  const first = parts[0];
  const lastInitial = parts.length > 1 ? parts[parts.length - 1][0] : '';
  const raw = (first + lastInitial).toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  return raw || 'user';
}

// Appends 2, 3, ... to the base until it finds one nobody else has yet.
export async function generateUniqueUsername(fullName: string): Promise<string> {
  const base = baseUsername(fullName);
  const existing = await adminGet(
    `/items/platform_members?filter[username][_starts_with]=${encodeURIComponent(base)}&fields=username&limit=-1`
  );
  const taken = new Set(((existing.data ?? []) as Array<{ username: string | null }>).map((m) => (m.username ?? '').toLowerCase()));
  if (!taken.has(base)) return base;
  let i = 2;
  while (taken.has(`${base}${i}`)) i++;
  return `${base}${i}`;
}

export function generateSessionToken(): string {
  return randomBytes(32).toString('hex');
}

export function sessionCookieOptions() {
  return {
    path: '/',
    maxAge: SESSION_MAX_AGE_SECONDS,
    httpOnly: true,
    secure: import.meta.env.PROD,
    sameSite: 'lax' as const,
  };
}

export { SESSION_COOKIE };

export interface PlatformWorkshop {
  id: number;
  name: string;
  age_group: string;
  schedule_note: string | null;
  zoom_link: string;
  image: string | null;
  timezone: string | null;
  schedule: Array<{ day: string; start_time: string; end_time: string }> | null;
}

export interface PlatformCloud {
  id: number;
  name: string;
  age_groups: string;
  schedule_note: string | null;
  bundle: { id: number; name: string; zoom_link: string };
  day_of_week: string | null;
  start_time: string | null;
  end_time: string | null;
  image: string | null;
  timezone: string | null;
}

export interface Member {
  id: number;
  email: string;
  full_name: string;
  armenian_name: string | null;
  role: 'student' | 'facilitator' | 'team' | null;
  // Reviews facilitators' library uploads before participants can see them.
  moderator: boolean | null;
  workshop: PlatformWorkshop | null;
  clouds: Array<{ clouds_id: PlatformCloud }>;
  facilitates_workshops: Array<{ workshops_id: PlatformWorkshop }>;
  facilitates_clouds: Array<{ clouds_id: PlatformCloud }>;
  timezone: string | null;
  registration_request: { timezone: string | null } | null;
}

// The IANA zone used to show every platform time in the member's own timezone
// rather than the browser's: the one set on their platform_members record
// (editable in Directus, and the only option for staff, who have no
// registration), else the one they picked in the questionnaire. Null when
// neither is on file or it isn't a zone this runtime recognises — callers
// then fall back to the browser's timezone.
export function memberTimezone(member: {
  timezone?: string | null;
  registration_request?: { timezone: string | null } | null;
}): string | null {
  const tz = member.timezone?.trim() || member.registration_request?.timezone?.trim();
  if (!tz) return null;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return tz;
  } catch {
    return null;
  }
}

// The Armenian name of a zone as the questionnaire's timezone selector shows
// it (e.g. "Թուրքիա, Իրաք, Յորդանան"), shown next to converted schedule
// times. Zones outside that list fall back to their city ("Los Angeles").
export function timezoneLabel(tz: string): string {
  return TIMEZONE_GROUPS.find((g) => g.tz === tz)?.label.hyw ?? tz.split('/').pop()!.replace(/_/g, ' ');
}

// The name to show on the platform — the admin-filled Armenian name when
// there is one, otherwise whatever name the person registered/was created
// with (which is already Armenian script for members who don't have a
// separate Latin registration on file).
export function displayName(person: { full_name: string; armenian_name?: string | null }): string {
  return person.armenian_name?.trim() || person.full_name;
}

// A facilitator is any member assigned to run at least one workshop or
// cloud — derived from the assignment itself rather than a separate flag,
// so the two can never drift out of sync.
export function isFacilitator(member: Pick<Member, 'facilitates_workshops' | 'facilitates_clouds'>): boolean {
  return member.facilitates_workshops.length > 0 || member.facilitates_clouds.length > 0;
}

// Every workshop a member should see on their calendar: the one they're
// enrolled in as a participant (if any) plus any they facilitate —
// deduplicated in case both happen to be the same workshop.
export function calendarWorkshops(member: Pick<Member, 'workshop' | 'facilitates_workshops'>) {
  const all = [member.workshop, ...member.facilitates_workshops.map((w) => w.workshops_id)].filter(
    (w): w is NonNullable<typeof w> => w !== null
  );
  const seen = new Set<number>();
  return all.filter((w) => (seen.has(w.id) ? false : (seen.add(w.id), true)));
}

// Same idea for clouds: enrolled-in plus facilitated, deduplicated.
export function calendarClouds(member: Pick<Member, 'clouds' | 'facilitates_clouds'>) {
  const all = [
    ...member.clouds.map((c) => c.clouds_id),
    ...member.facilitates_clouds.map((c) => c.clouds_id),
  ].filter((c): c is NonNullable<typeof c> => c !== null);
  const seen = new Set<number>();
  return all.filter((c) => (seen.has(c.id) ? false : (seen.add(c.id), true)));
}

// Who gets the Փեթակ page: anyone assigned to run a workshop/cloud, plus
// everyone whose role makes them a զարդիպում participant (facilitators and
// team), even before an admin assigns them anything.
export function hasFacilitatorPage(member: {
  facilitates_workshops?: unknown[];
  facilitates_clouds?: unknown[];
  role?: Member['role'];
}): boolean {
  return (
    (member.facilitates_workshops?.length ?? 0) > 0 ||
    (member.facilitates_clouds?.length ?? 0) > 0 ||
    member.role === 'facilitator' ||
    member.role === 'team'
  );
}

// Used by the materials endpoint: only a facilitator actually assigned to
// the workshop/cloud in question may manage it.
export function canManageWorkshopOrCloud(
  member: Pick<Member, 'facilitates_workshops' | 'facilitates_clouds'>,
  workshop: number | null,
  cloud: number | null
): boolean {
  if (workshop && member.facilitates_workshops.some((w) => w.workshops_id.id === workshop)) return true;
  if (cloud && member.facilitates_clouds.some((c) => c.clouds_id.id === cloud)) return true;
  return false;
}

function getCookie(request: Request, name: string): string | null {
  const cookie = request.headers.get('cookie') ?? '';
  const match = cookie.match(new RegExp(`${name}=([^;]+)`));
  return match ? match[1] : null;
}

// Whoever the page is for: the signed-in member, or, while an administrator is
// using "view as", the member being viewed (see lib/viewAs.ts).
export async function requireMember(request: Request): Promise<Member | null> {
  const viewed = viewedMember();
  if (viewed) return viewed;
  const token = getCookie(request, SESSION_COOKIE);
  if (!token) return null;

  const nowIso = new Date().toISOString().replace(/\.\d{3}Z$/, '');
  return loadMember({
    _and: [
      { session_token: { _eq: token } },
      { status: { _eq: 'active' } },
      { session_expires_at: { _gt: nowIso } },
    ],
  });
}

export async function memberById(id: number): Promise<Member | null> {
  if (!Number.isInteger(id) || id <= 0) return null;
  return loadMember({ _and: [{ id: { _eq: id } }, { status: { _eq: 'active' } }] });
}

// Asked for separately from the member, so that a problem with this one field
// can never keep anybody from signing in: no answer simply means no.
export async function canViewAs(member: Pick<Member, 'id' | 'role' | 'moderator'>): Promise<boolean> {
  if (!member.moderator && member.role !== 'team') return false;
  try {
    const res = await adminGet(`/items/platform_members/${member.id}?fields=can_view_as`);
    return res.data?.can_view_as === true;
  } catch {
    return false;
  }
}

async function loadMember(filter: object): Promise<Member | null> {
  try {
    const res = await adminGet(
      `/items/platform_members?filter=${encodeURIComponent(JSON.stringify(filter))}` +
        `&fields=id,email,full_name,armenian_name,role,moderator,timezone,registration_request.timezone,workshop.id,workshop.name,workshop.age_group,workshop.schedule_note,workshop.zoom_link,` +
        `workshop.image,workshop.schedule,workshop.timezone,` +
        `clouds.clouds_id.id,clouds.clouds_id.name,clouds.clouds_id.age_groups,clouds.clouds_id.schedule_note,clouds.clouds_id.image,` +
        `clouds.clouds_id.bundle.id,clouds.clouds_id.bundle.name,clouds.clouds_id.bundle.zoom_link,` +
        `clouds.clouds_id.day_of_week,clouds.clouds_id.start_time,clouds.clouds_id.end_time,clouds.clouds_id.timezone,` +
        `facilitates_workshops.workshops_id.id,facilitates_workshops.workshops_id.name,facilitates_workshops.workshops_id.age_group,` +
        `facilitates_workshops.workshops_id.schedule_note,facilitates_workshops.workshops_id.zoom_link,` +
        `facilitates_workshops.workshops_id.image,facilitates_workshops.workshops_id.schedule,facilitates_workshops.workshops_id.timezone,` +
        `facilitates_clouds.clouds_id.id,facilitates_clouds.clouds_id.name,facilitates_clouds.clouds_id.age_groups,` +
        `facilitates_clouds.clouds_id.schedule_note,facilitates_clouds.clouds_id.image,` +
        `facilitates_clouds.clouds_id.bundle.id,facilitates_clouds.clouds_id.bundle.name,facilitates_clouds.clouds_id.bundle.zoom_link,` +
        `facilitates_clouds.clouds_id.day_of_week,facilitates_clouds.clouds_id.start_time,facilitates_clouds.clouds_id.end_time,facilitates_clouds.clouds_id.timezone&limit=1`
    );
    const member: Member | null = res.data?.[0] ?? null;
    if (!member) return null;
    // A deleted workshop/cloud leaves its junction row behind with a null link;
    // drop those so pages can rely on clouds_id / workshops_id being set.
    member.clouds = (member.clouds ?? []).filter((c) => c.clouds_id);
    member.facilitates_workshops = (member.facilitates_workshops ?? []).filter((w) => w.workshops_id);
    member.facilitates_clouds = (member.facilitates_clouds ?? []).filter((c) => c.clouds_id);
    return member;
  } catch {
    return null;
  }
}

// The workshops and clouds a member's calendar and library show: their own
// (enrolled + facilitated), or — for the team — every one of them.
export async function memberGroups(
  member: Pick<Member, 'role' | 'workshop' | 'clouds' | 'facilitates_workshops' | 'facilitates_clouds'>
): Promise<{ workshops: PlatformWorkshop[]; clouds: PlatformCloud[] }> {
  if (member.role !== 'team') return { workshops: calendarWorkshops(member), clouds: calendarClouds(member) };
  try {
    const [w, c] = await Promise.all([
      adminGet(`/items/workshops?sort=name&fields=id,name,age_group,schedule_note,zoom_link,image,schedule,timezone&limit=-1`),
      adminGet(
        `/items/clouds?sort=name&fields=id,name,age_groups,schedule_note,image,bundle.id,bundle.name,bundle.zoom_link,day_of_week,start_time,end_time,timezone&limit=-1`
      ),
    ]);
    return { workshops: w.data ?? [], clouds: c.data ?? [] };
  } catch (e) {
    console.error('Failed to load all groups:', e);
    return { workshops: calendarWorkshops(member), clouds: calendarClouds(member) };
  }
}
