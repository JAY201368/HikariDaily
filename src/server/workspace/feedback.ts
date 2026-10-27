import "server-only";
import { saveFeedbackSchema, deleteFeedbackSchema, type Feedback } from "../../domain/workspace/library";
import { query, withOwnerLock } from "./db";
import { findReceipt, requestHash, saveReceipt } from "./receipts";
import { getPlan, notFound, parse, parseId } from "./plans";
import { WorkspaceError } from "./errors";
import { checkPrivateVersion, feedbackView, privateRow, replacePrivatePhotos, retractDependents, revokePrivateReceipts, type PrivateRow } from "./private-records";

export async function listFeedback(ownerId: string, planId: string): Promise<Feedback[]> {
  await getPlan(ownerId, parseId(planId));
  return (await query<PrivateRow>("SELECT * FROM records WHERE owner_id=$1 AND kind='feedback' AND plan_id=$2 ORDER BY updated_at DESC,id", [ownerId, planId])).rows.map(feedbackView);
}
export async function saveFeedback(ownerId: string, planId: string, raw: unknown): Promise<Feedback> {
  parseId(planId); const input = parse(saveFeedbackSchema, raw), hash = requestHash({ planId, input });
  return withOwnerLock(ownerId, async client => {
    const replay = await findReceipt<Feedback>(client, ownerId, input.operationId, "feedback:save", input.id, hash); if (replay) return replay;
    if (!(await client.query("SELECT 1 FROM plan_revisions WHERE owner_id=$1 AND plan_id=$2 AND version=$3", [ownerId, planId, input.feedback.planVersion])).rowCount) throw notFound();
    if (input.feedback.assessmentId) {
      if (!(await client.query("SELECT 1 FROM records WHERE owner_id=$1 AND kind='assessment' AND id=$2 AND version=$3 AND plan_id=$4", [ownerId, input.feedback.assessmentId, input.feedback.assessmentVersion, planId])).rowCount) throw notFound();
    }
    const old = (await client.query("SELECT * FROM records WHERE owner_id=$1 AND kind='feedback' AND id=$2", [ownerId, input.id])).rows[0] as PrivateRow | undefined;
    if (old) {
      if (old.plan_id !== planId) throw notFound(); checkPrivateVersion(old, input.baseVersion, input);
      await retractDependents(client, ownerId, "feedback", input.id);
      await revokePrivateReceipts(client, ownerId, input.id);
    } else {
      if (input.baseVersion !== 0) throw new WorkspaceError("VERSION_CONFLICT", 409, "反馈不存在或已删除");
      if ((await client.query("SELECT 1 FROM receipts WHERE owner_id=$1 AND resource_id=$2 AND kind LIKE 'feedback:%'", [ownerId, input.id])).rowCount) throw new WorkspaceError("ID_RETIRED", 409, "已删除资料的编号不能重用");
    }
    const row = (await client.query(`INSERT INTO records(owner_id,kind,id,version,data,plan_id) VALUES($1,'feedback',$2,$3,$4,$5)
      ON CONFLICT(owner_id,kind,id) DO UPDATE SET version=$3,data=$4,updated_at=now() RETURNING *`, [ownerId, input.id, input.baseVersion + 1, JSON.stringify(input.feedback), planId])).rows[0];
    await replacePrivatePhotos(client, ownerId, "feedback", input.id, input.feedback.photos);
    const result = feedbackView(row); await saveReceipt(client, ownerId, input.operationId, "feedback:save", input.id, hash, result, planId); return result;
  });
}
export async function deleteFeedback(ownerId: string, planId: string, raw: unknown) {
  parseId(planId); const input = parse(deleteFeedbackSchema, raw), hash = requestHash({ planId, input });
  return withOwnerLock(ownerId, async client => {
    const replay = await findReceipt(client, ownerId, input.operationId, "feedback:delete", input.id, hash); if (replay) return replay;
    const old = await privateRow(client, ownerId, "feedback", input.id); if (old.plan_id !== planId) throw notFound(); checkPrivateVersion(old, input.baseVersion, input);
    await client.query("DELETE FROM records WHERE owner_id=$1 AND kind='feedback' AND id=$2", [ownerId, input.id]);
    const result = { id: input.id, deleted: true }; await saveReceipt(client, ownerId, input.operationId, "feedback:delete", input.id, hash, result, planId); return result;
  });
}
