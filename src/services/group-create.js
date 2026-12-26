import { CATEGORIES } from '../../shared/finance.js';
import { db, tx } from '../db/index.js';
import { rand } from '../lib/crypto.js';
import { parse, z, text, currency } from '../lib/validate.js';
import { linkMemberToCommunity, myPerson, loadCommunity } from './communities.js';

// The total and each category limit are independent, in group minor units.
export const budgets = z.object(Object.fromEntries(['total', ...CATEGORIES].map(key =>
  [key, z.number().int().positive().max(999999999).optional()]))).strict();

export const groupInput = (u) => z.object({ budgets: budgets.default({}), name: text(80, { min: 1 }), description: text(300).default(''), currency: currency.default(u.currency), pool_enabled: z.boolean().default(true), community_id: z.number().int().positive().nullable().optional() });

/** Creates a group owned by `u`; inside a community the creator joins it as a person automatically. */
export function createGroup(u, input) {
  const b = parse(groupInput(u), input);
  if (b.community_id) { loadCommunity(b.community_id); myPerson(b.community_id, u); }
  return tx(() => {
    const r = db.prepare('INSERT INTO groups(name,description,currency,pool_enabled,invite_code,owner_id,community_id,budgets) VALUES(?,?,?,?,?,?,?,?)').run(b.name, b.description, b.currency, b.pool_enabled ? 1 : 0, rand(12), u.id, b.community_id ?? null, JSON.stringify(b.budgets));
    const mid = Number(db.prepare("INSERT INTO members(group_id,user_id,name,role) VALUES(?,?,?,'owner')").run(r.lastInsertRowid, u.id, u.display_name).lastInsertRowid);
    if (b.community_id) linkMemberToCommunity({ id: mid, user_id: u.id, name: u.display_name }, b.community_id);
    return { id: Number(r.lastInsertRowid) };
  });
}
