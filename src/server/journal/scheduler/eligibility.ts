/**
 * 文件作用：定义当前生成任务与刷新请求的 SQL 资格条件，使队列和 cron 使用相同口径。
 *
 * 模块调用关系：
 * - 上游调用方：scheduler/queue 查询可执行工作，scripts/journal-worker-cron.ts 计算后台唤醒条件。
 * - 下游依赖：无内部模块依赖，仅导出供查询拼接的固定 SQL 条件。
 */
import 'server-only';

/** Fixed server SQL aliases: jobs j, places p, days d, checks c, queue q.
 * Both parameters come from the trusted server clock: $1 instant, $2 Shanghai day.
 * Shared by fair claiming, short cron and local retry-timer selection. */
export const CURRENT_JOB_ELIGIBILITY_SQL = `
  (p.pinned OR p.active_until>$1)
  AND j.local_date=$2
  AND (
    (j.kind='check' AND c.sequence=d.check_sequence)
    OR (
      j.kind='generate'
      AND j.target_identity=d.desired_identity
      AND j.evidence_id=d.generation_evidence_id
      AND j.generation_version=d.generation_version
      AND EXISTS(SELECT 1 FROM site_inference_configs s WHERE s.id='site' AND s.enabled AND s.version=(j.versions->>'siteConfig')::integer)
      AND q.blocked_config_version IS DISTINCT FROM (j.versions->>'siteConfig')::integer
    )
  )`;

/** Refresh requests have their own latest-check/target CAS and no execution lease. */
export const CURRENT_REFRESH_ELIGIBILITY_SQL = `
  r.consumed_at IS NULL
  AND (p.pinned OR p.active_until>$1)
  AND r.local_date=$2
  AND r.latest_evidence_id=d.latest_evidence_id
  AND r.check_sequence=d.latest_check_sequence
  AND r.generation_version=d.generation_version
  AND r.generation_identity IS NOT DISTINCT FROM d.desired_identity
  AND r.generation_evidence_id IS NOT DISTINCT FROM d.generation_evidence_id
  AND EXISTS(SELECT 1 FROM site_inference_configs s WHERE s.id='site' AND s.enabled AND q.blocked_config_version IS DISTINCT FROM s.version)`;
