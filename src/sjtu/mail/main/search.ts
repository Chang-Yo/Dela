import { likePattern, type SearchProvider } from '../../../modules/search';
import { hostPorts } from '../../../core/ports';

const headerColumns = ['subject', 'sender_name', 'sender_address', 'snippet'];

type MailRow = {
  id: number;
  subject: string | null;
  senderName: string | null;
  senderAddress: string | null;
  snippet: string | null;
};

export const mailSearch: SearchProvider = {
  id: 'mail',
  label: '邮件',
  icon: 'mail',
  search(query, limit) {
    const db = hostPorts().database();
    let rows: MailRow[];
    if (!query) {
      rows = db
        .prepare(
          `SELECT id, subject, sender_name AS senderName, sender_address AS senderAddress, snippet
           FROM mail_messages WHERE deleted_at IS NULL ORDER BY date DESC LIMIT ?`,
        )
        .all(limit) as MailRow[];
    } else {
      const pattern = likePattern(query);
      const headerMatch = headerColumns.map((column) => `${column} LIKE ? ESCAPE '!'`).join(' OR ');
      // 先扫轻量的主题/发件人/摘要，不足条数再补扫大文本正文。
      rows = db
        .prepare(
          `SELECT id, subject, sender_name AS senderName, sender_address AS senderAddress, snippet
           FROM mail_messages WHERE deleted_at IS NULL AND (${headerMatch})
           ORDER BY date DESC LIMIT ?`,
        )
        .all(...headerColumns.map(() => pattern), limit) as MailRow[];
      if (rows.length < limit) {
        const excluded = rows.map((row) => row.id);
        const excludeSql = excluded.length
          ? `AND id NOT IN (${excluded.map(() => '?').join(',')})`
          : '';
        const extra = db
          .prepare(
            `SELECT id, subject, sender_name AS senderName, sender_address AS senderAddress, snippet
             FROM mail_messages WHERE deleted_at IS NULL ${excludeSql} AND body_text LIKE ? ESCAPE '!'
             ORDER BY date DESC LIMIT ?`,
          )
          .all(...excluded, pattern, limit - rows.length) as MailRow[];
        rows = [...rows, ...extra];
      }
    }
    return rows.map((row) => ({
      id: String(row.id),
      title: row.subject || '(无主题)',
      subtitle: row.senderName || row.senderAddress || row.snippet,
      target: { page: 'mail', messageId: row.id },
    }));
  },
};
