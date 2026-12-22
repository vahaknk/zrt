import { adminGet } from './directusAdmin';
import { memberGroups, type Member, type PlatformCloud, type PlatformWorkshop } from './platformAuth';
import { enrolledInGroup, facilitatesGroup, ownSubmissions, type Submission } from './submissions';
import { viewsFor, percentReached, materialApproved } from './materialViews';
import { formatScheduleLabel, formatWorkshopScheduleLabel, groupTimezone, parseDays, scheduleEntryInstant } from './calendar';
import { asset } from './asset';

// What the illustrated library pages show of a workshop or cloud, the same
// way for both. Same rules as library/workshop/[id] and library/cloud/[id].

export type GroupKind = 'workshop' | 'cloud';

export interface GroupCard {
  kind: GroupKind;
  id: number;
  name: string;
  image: string | null;
  // The untouched drawing, should Directus fail to make the small one.
  original: string | null;
  zoom: string;
  // Paris-time text, until the browser rewrites it from `times`.
  schedule: string | null;
  times: Array<{ start: string; end: string }>;
}

// The drawings have wide transparent margins of different sizes: Directus trims them.
function drawing(id: string | null, width: number, height: number): string | null {
  const url = asset(import.meta.env.DIRECTUS_URL, id);
  if (!url) return null;
  const transforms = JSON.stringify([['trim'], ['resize', { width, height, fit: 'inside' }]]);
  return `${url}?${new URLSearchParams({ transforms, format: 'webp' })}`;
}

function card(kind: GroupKind, g: PlatformWorkshop | PlatformCloud, size: [number, number]): GroupCard {
  const tz = groupTimezone(g);
  const entries =
    'bundle' in g
      ? parseDays(g.day_of_week).map((day) => ({ day: day as string, start_time: g.start_time, end_time: g.end_time }))
      : g.schedule ?? [];
  return {
    kind,
    id: g.id,
    name: g.name,
    image: drawing(g.image, ...size),
    original: asset(import.meta.env.DIRECTUS_URL, g.image),
    zoom: 'bundle' in g ? g.bundle.zoom_link : g.zoom_link,
    schedule: 'bundle' in g ? formatScheduleLabel(g.day_of_week, g.start_time, g.end_time, tz) : formatWorkshopScheduleLabel(g.schedule, tz),
    times: entries.flatMap((e) => {
      const start = scheduleEntryInstant(e.day, e.start_time, undefined, tz);
      const end = scheduleEntryInstant(e.day, e.end_time, undefined, tz);
      return start && end ? [{ start: start.toISOString(), end: end.toISOString() }] : [];
    }),
  };
}

export async function groupCards(member: Member) {
  const { workshops, clouds } = await memberGroups(member);
  return {
    workshops: workshops.map((w) => card('workshop', w, [420, 420])),
    clouds: clouds.map((c) => card('cloud', c, [460, 380])),
  };
}

export interface GroupMaterial {
  id: number;
  type: 'video' | 'audio' | 'reading' | 'reminder';
  label: string;
  url: string | null;
  text: string | null;
  review_status: string | null;
  file: { id: string; kind: string; purpose: string; review_status: string | null } | null;
  week_start: string;
}
interface Person { id: number; full_name: string; armenian_name: string | null }

export interface GroupPage extends GroupCard {
  subtitle: string | null;
  about: string | null;
  materials: GroupMaterial[];
  // The participant's own use of a material: percent, 'opened' or 'completed'.
  progress: Map<number, number | 'opened' | 'completed'>;
  facilitators: Array<Person & { image: string | null }>;
  participants: Array<Person & { role: string | null }>;
  canMessage: boolean;
  canSubmit: boolean;
  submissions: Submission[];
}

const orEmpty = async (what: string, path: string) => {
  try {
    return (await adminGet(path)).data ?? [];
  } catch (e) {
    console.error(`Failed to load ${what}:`, e);
    return [];
  }
};

/** Null when the member has no access to that group. */
export async function loadGroup(member: Member, kind: GroupKind, id: number): Promise<GroupPage | null> {
  const { workshops, clouds } = await memberGroups(member);
  const group = (kind === 'workshop' ? workshops : clouds).find((g: { id: number }) => g.id === id);
  if (!group) return null;
  const ids = [kind === 'workshop' ? id : null, kind === 'cloud' ? id : null] as const;
  const facilitates = facilitatesGroup(member, ...ids);
  const canSubmit = enrolledInGroup(member, ...ids);

  const plural = `${kind}s`;
  const [own, allMaterials, facilitators, participants, submissions] = await Promise.all([
    // `subtitle` and `about` are optional fields: with "*" the page also works before they exist.
    orEmpty(kind, `/items/${plural}/${id}?fields=*`) as Promise<{ subtitle?: string | null; about?: string | null }>,
    orEmpty(
      `${kind} materials`,
      `/items/materials?filter[${kind}][_eq]=${id}&sort=-week_start,sort,label&fields=id,type,label,url,text,review_status,file.id,file.kind,file.purpose,file.review_status,week_start&limit=-1`
    ) as Promise<GroupMaterial[]>,
    orEmpty(
      `${kind} facilitators`,
      `/items/platform_members?filter[facilitates_${plural}][${plural}_id][_eq]=${id}&sort=full_name&fields=id,full_name,armenian_name,image&limit=-1`
    ),
    orEmpty(
      `${kind} participants`,
      `/items/platform_members?filter${kind === 'workshop' ? '[workshop]' : '[clouds][clouds_id]'}[_eq]=${id}&sort=full_name&fields=id,full_name,armenian_name,role&limit=-1`
    ),
    canSubmit ? ownSubmissions(member.id, kind, id) : [],
  ]);

  // Files still waiting for (or refused by) the moderator: only the group's
  // facilitators and the team see those materials.
  const materials = facilitates || member.role === 'team' ? allMaterials : allMaterials.filter((m) => materialApproved(m));

  const progress: GroupPage['progress'] = new Map();
  if (canSubmit) {
    for (const v of await viewsFor(materials.map((m) => m.id), member.id)) {
      const m = materials.find((x) => x.id === v.material);
      const pct = m?.file && (m.file.kind === 'video' || m.file.kind === 'audio') ? percentReached(v) : null;
      progress.set(v.material, v.completed_at ? 'completed' : pct ?? 'opened');
    }
  }

  return {
    ...card(kind, group, [860, 700]),
    subtitle: own.subtitle?.trim() || null,
    about: own.about?.trim() || null,
    materials,
    progress,
    facilitators,
    participants,
    canMessage: member.role === 'team' || facilitates,
    canSubmit,
    submissions,
  };
}
