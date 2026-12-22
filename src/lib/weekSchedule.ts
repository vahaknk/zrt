import { adminGet } from './directusAdmin';
import { buildMeetingBlocks, buildSessionBlocks, blockInstants, getWeekDates, type SessionBlock } from './calendar';
import { memberMeetingsBetween } from './zardipum';
import { displayName, type PlatformCloud, type PlatformWorkshop } from './platformAuth';

// One week of a member's sessions with cancellations applied, for the
// illustrated home. Same rules as PlatformCalendar.astro, without its markup.

type OverrideMember = { platform_members_id: { id: number; full_name: string; armenian_name: string | null } | null };
type Override = { date: string; note: string | null; workshop: number | null; cloud: number | null; members?: OverrideMember[] };

export interface WeekSession extends Omit<SessionBlock, 'cancelled'> {
  dayIndex: number;
  cancelled: boolean;
  note: string | null;
  // Who won't come, when a session is cancelled for some participants only.
  absent: string[];
  startIso: string;
  endIso: string;
  href: string;
}

export const ymd = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function weekFrom(param: string | null): Date[] {
  return getWeekDates(param && !Number.isNaN(Date.parse(param)) ? new Date(param) : new Date());
}

export async function weekSessions(opts: {
  workshops: PlatformWorkshop[];
  clouds: PlatformCloud[];
  weekDates: Date[];
  memberId: number;
  allMeetings: boolean;
  showAbsences: boolean;
}): Promise<WeekSession[]> {
  const { workshops, clouds, weekDates, memberId } = opts;
  const from = ymd(weekDates[0]);
  const to = ymd(weekDates[6]);
  const query = `/items/schedule_overrides?filter[active][_eq]=true&filter[date][_between]=${from},${to}&limit=-1&fields=date,note,workshop,cloud,members.platform_members_id.id,members.platform_members_id.full_name,members.platform_members_id.armenian_name`;
  const [overrides, meetings] = await Promise.all([
    adminGet(query)
      .then((r) => (r.data ?? []) as Override[])
      .catch((e) => {
        console.error('Failed to load schedule overrides:', e);
        return [] as Override[];
      }),
    memberMeetingsBetween(memberId, from, to, opts.allMeetings),
  ]);
  const people = (o: Override) => (o.members ?? []).flatMap((m) => (m.platform_members_id ? [m.platform_members_id] : []));

  return [...buildSessionBlocks(workshops, clouds, weekDates), ...buildMeetingBlocks(meetings, weekDates)]
    .map((b) => {
      const date = ymd(b.date);
      const matching = overrides.filter(
        (o) => b.kind !== 'meeting' && o.date === date && (b.kind === 'workshop' ? o.workshop : o.cloud) === b.sourceId
      );
      const override = matching.find((o) => !people(o).length) ?? matching.find((o) => people(o).some((m) => m.id === memberId));
      const { start, end } = blockInstants(b);
      return {
        ...b,
        dayIndex: weekDates.findIndex((d) => ymd(d) === date),
        cancelled: b.kind === 'meeting' ? !!b.cancelled : !!override,
        note: override?.note ?? null,
        absent: !override && opts.showAbsences ? [...new Set(matching.flatMap((o) => people(o).map(displayName)))] : [],
        startIso: start.toISOString(),
        endIso: end.toISOString(),
        href: b.kind === 'meeting' ? `/platform/facilitator#zardipum-${b.sourceId}` : `/platform/library/${b.kind}/${b.sourceId}`,
      };
    })
    .sort((a, b) => a.startIso.localeCompare(b.startIso));
}
