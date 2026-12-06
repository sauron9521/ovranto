export function programAssignmentHref(
  programId: string,
  versionId: string,
  page = 1,
  relationId?: string,
) {
  const path =
    '/workspace/programs/' +
    encodeURIComponent(programId) +
    '/versions/' +
    encodeURIComponent(versionId) +
    '/assign';
  const query = new URLSearchParams();
  if (page > 1) query.set('page', String(page));
  if (relationId) query.set('relationId', relationId);
  return query.size ? path + '?' + query.toString() : path;
}
