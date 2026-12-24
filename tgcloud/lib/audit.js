import { db } from 'sdk';

export async function writeAudit(tgId, action, payload) {
  await db.run(
    'INSERT INTO audit_log (tg_id, action, payload) VALUES (:tgId, :action, :payload)',
    {
      ':tgId': tgId ?? null,
      ':action': action,
      ':payload': payload === undefined ? null : JSON.stringify(payload),
    }
  );
}
