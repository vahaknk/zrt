import type { APIRoute } from 'astro';
import { randomUUID } from 'crypto';
import { requireMember, canManageWorkshopOrCloud } from '../../../../lib/platformAuth';
import type { FilePurpose } from '../../../../lib/platformFiles';
import { adminPost, adminPatch, adminDelete } from '../../../../lib/directusAdmin';
import { MAX_FILE_BYTES, fileKind, storageKey, startMultipartUpload } from '../../../../lib/platformFiles';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

// Starts an upload: records the file and returns presigned part URLs the
// browser PUTs to directly. POST { filename, size, mime, purpose }.
// purpose: "library" (a material's file, with the { workshop } or { cloud }
// it is for, by that group's facilitator), "submission" (participants in a
// workshop/cloud) or "reply" (anyone; checked when attached to a thread).
export const POST: APIRoute = async ({ request }) => {
  const member = await requireMember(request);
  if (!member) return json({ error: 'Unauthorized' }, 401);

  const body = await request.json().catch(() => ({}));
  const purpose = (['library', 'submission', 'reply'].includes(body.purpose) ? body.purpose : 'library') as FilePurpose;
  if (purpose === 'library' && !canManageWorkshopOrCloud(member, Number(body.workshop) || null, Number(body.cloud) || null)) return json({ error: 'Forbidden' }, 403);
  if (purpose === 'submission' && !member.workshop && member.clouds.length === 0) return json({ error: 'Forbidden' }, 403);
  const filename = String(body.filename ?? '').trim();
  const size = Number(body.size);
  const mime = String(body.mime ?? '').slice(0, 120);
  const kind = fileKind(filename);
  if (!filename || !Number.isFinite(size) || size <= 0) return json({ error: 'Missing file' }, 400);
  if (size > MAX_FILE_BYTES) return json({ error: 'too_large' }, 400);
  if (!kind) return json({ error: 'type_not_allowed' }, 400);

  const id = randomUUID();
  const key = storageKey(id, filename);
  await adminPost('/items/platform_files', {
    id,
    filename: filename.slice(0, 200),
    kind,
    size,
    mime,
    status: 'uploading',
    purpose,
    owner: member.id,
    // Worksheets etc. can be saved; videos, images and audio are view-only
    // unless the facilitator switches it on.
    allow_download: kind === 'document' || kind === 'other',
    storage_key: key,
  });
  try {
    const { uploadId, partSize, urls } = await startMultipartUpload(key, mime, size);
    await adminPatch(`/items/platform_files/${id}`, { upload_id: uploadId });
    return json({ id, partSize, urls });
  } catch (e: any) {
    await adminDelete(`/items/platform_files/${id}`).catch(() => {});
    console.error('Upload start failed:', e);
    return json({ error: 'upload_failed' }, 500);
  }
};
