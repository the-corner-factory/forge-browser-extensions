const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text = (value, max = 250) => typeof value === "string" && value.length <= max;
export function validFields(value) {
  return (
    !!value &&
    (value.projectId === null || (text(value.projectId) && value.projectId.length > 0)) &&
    text(value.taskName) &&
    typeof value.billable === "boolean" &&
    Array.isArray(value.categoryIds) &&
    value.categoryIds.length <= 100 &&
    value.categoryIds.every((id) => typeof id === "string" && uuid.test(id))
  );
}
export function validDraft(value) {
  return (
    !!value &&
    value.version === 1 &&
    validFields(value.fields) &&
    (value.entryId === null || text(value.entryId)) &&
    (value.baseVersion === null || text(value.baseVersion, 8192)) &&
    (value.pausedMs === null || (Number.isFinite(value.pausedMs) && value.pausedMs >= 0)) &&
    text(value.projectName) &&
    text(value.categoryName) &&
    [null, "start", "update", "stop", "pause"].includes(value.pendingAction)
  );
}
export const draftKey = (endpoint, actorId) => "draft:" + JSON.stringify([endpoint, actorId]);
