import { hostPorts } from '@dela-agent/platform/ports';
import type { SkillUsageStats } from '../contracts';
import { normalizeSkillKey } from '../token-estimate';

const dayMs = 24 * 60 * 60 * 1000;

// 排序统计是可选信息，存储不可用时仍允许列出和加载技能。
export function syncSeenSkills(skillKeys: readonly string[], nowMs = Date.now()): void {
  if (skillKeys.length === 0) return;
  try {
    const db = hostPorts().database();
    const insert = db.prepare(
      'INSERT OR IGNORE INTO skill_usage (skill_key, first_seen_at_ms) VALUES (?, ?)',
    );
    db.transaction(() => {
      for (const key of skillKeys) insert.run(normalizeSkillKey(key), nowMs);
    })();
  } catch {
    return;
  }
}

export function readSkillUsageMap(skillKeys?: readonly string[]): Map<string, SkillUsageStats> {
  if (skillKeys?.length === 0) return new Map();
  try {
    const keys = skillKeys?.map(normalizeSkillKey);
    const filter = keys ? `WHERE skill_key IN (${keys.map(() => '?').join(',')})` : '';
    const rows = hostPorts()
      .database()
      .prepare(
        `SELECT skill_key AS skillKey, use_count AS useCount,
                last_used_at_ms AS lastUsedAtMs, first_seen_at_ms AS firstSeenAtMs
           FROM skill_usage ${filter}`,
      )
      .all(...(keys ?? [])) as SkillUsageStats[];
    return new Map(rows.map((row) => [row.skillKey, row]));
  } catch {
    return new Map();
  }
}

export function recordSkillUsed(skillKey: string, nowMs = Date.now()): void {
  try {
    hostPorts()
      .database()
      .prepare(
        `INSERT INTO skill_usage (skill_key, use_count, last_used_at_ms, first_seen_at_ms)
         VALUES (?, 1, ?, ?)
         ON CONFLICT(skill_key) DO UPDATE SET
           use_count = use_count + 1, last_used_at_ms = excluded.last_used_at_ms`,
      )
      .run(normalizeSkillKey(skillKey), nowMs, nowMs);
  } catch {
    return;
  }
}

export function computeDecayedSkillScore(
  usage: SkillUsageStats | undefined,
  nowMs = Date.now(),
): number {
  if (!usage || usage.useCount <= 0) return 0;
  if (usage.lastUsedAtMs <= 0) return usage.useCount;
  const ageMs = Math.max(0, nowMs - usage.lastUsedAtMs);
  return usage.useCount * Math.pow(0.5, ageMs / (30 * dayMs));
}

export function isFreshSkill(usage: SkillUsageStats | undefined, nowMs = Date.now()): boolean {
  return (
    usage !== undefined &&
    usage.useCount === 0 &&
    usage.firstSeenAtMs > 0 &&
    nowMs - usage.firstSeenAtMs <= 7 * dayMs
  );
}
