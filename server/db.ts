import Database from 'better-sqlite3';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_PATH = path.join(DATA_DIR, 'mybazaario.db');

export function createDatabase(dbFilePath: string = DB_PATH): Database.Database {
  if (dbFilePath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbFilePath), { recursive: true });
  }

  const db = new Database(dbFilePath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      phone TEXT UNIQUE,
      password_hash TEXT,
      role TEXT NOT NULL CHECK (role IN ('Admin', 'Developer', 'Operations', 'Merchant Ops', 'Support', 'Leadership')),
      department TEXT NOT NULL,
      avatar_url TEXT,
      presence TEXT NOT NULL DEFAULT 'offline' CHECK (presence IN ('online', 'away', 'busy', 'offline')),
      custom_status TEXT NOT NULL DEFAULT '',
      account_status TEXT NOT NULL DEFAULT 'pending' CHECK (account_status IN ('active', 'pending', 'suspended')),
      onboarding_completed INTEGER NOT NULL DEFAULT 0,
      last_seen_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS authorized_members (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE,
      phone TEXT UNIQUE,
      name TEXT NOT NULL DEFAULT '',
      role TEXT NOT NULL CHECK (role IN ('Admin', 'Developer', 'Operations', 'Merchant Ops', 'Support', 'Leadership')),
      department TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
      added_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS otp_verifications (
      id TEXT PRIMARY KEY,
      identifier TEXT NOT NULL,
      channel TEXT NOT NULL CHECK (channel IN ('email', 'phone')),
      otp_hash TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 5,
      expires_at TEXT NOT NULL,
      consumed_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS refresh_tokens (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      revoked_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS invite_codes (
      code TEXT PRIMARY KEY,
      department TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('Admin', 'Developer', 'Operations', 'Merchant Ops', 'Support', 'Leadership')),
      created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      max_uses INTEGER NOT NULL DEFAULT 25,
      uses_count INTEGER NOT NULL DEFAULT 0,
      expires_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL CHECK (type IN ('direct', 'group', 'department')),
      name TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      department TEXT,
      created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS conversation_members (
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      member_role TEXT NOT NULL DEFAULT 'member' CHECK (member_role IN ('owner', 'admin', 'member')),
      is_pinned INTEGER NOT NULL DEFAULT 0,
      is_muted INTEGER NOT NULL DEFAULT 0,
      is_archived INTEGER NOT NULL DEFAULT 0,
      marked_unread INTEGER NOT NULL DEFAULT 0,
      last_read_message_id TEXT,
      joined_at TEXT NOT NULL,
      PRIMARY KEY (conversation_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS messages (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      id TEXT NOT NULL UNIQUE,
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      body TEXT NOT NULL DEFAULT '',
      message_type TEXT NOT NULL DEFAULT 'text' CHECK (message_type IN ('text', 'file', 'image', 'voice', 'system')),
      reply_to_id TEXT REFERENCES messages(id) ON DELETE SET NULL,
      link_preview_json TEXT NOT NULL DEFAULT '[]',
      is_pinned INTEGER NOT NULL DEFAULT 0,
      pinned_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      is_action_item INTEGER NOT NULL DEFAULT 0,
      action_completed INTEGER NOT NULL DEFAULT 0,
      edited_at TEXT,
      deleted_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS message_reads (
      message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      status TEXT NOT NULL CHECK (status IN ('delivered', 'seen')),
      updated_at TEXT NOT NULL,
      PRIMARY KEY (message_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS message_reactions (
      message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      emoji TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (message_id, user_id, emoji)
    );

    CREATE TABLE IF NOT EXISTS attachments (
      id TEXT PRIMARY KEY,
      message_id TEXT REFERENCES messages(id) ON DELETE CASCADE,
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      uploader_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      original_name TEXT NOT NULL,
      stored_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      duration_sec REAL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS saved_contacts (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      linked_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      full_name TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      company_or_hub TEXT NOT NULL DEFAULT '',
      department TEXT NOT NULL DEFAULT '',
      designation TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT 'team' CHECK (category IN ('team', 'merchant', 'vendor', 'support', 'leadership')),
      city TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      is_favorite INTEGER NOT NULL DEFAULT 0,
      visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'team')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS saved_messages (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      tag TEXT NOT NULL DEFAULT 'Important',
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(user_id, message_id)
    );

    CREATE TABLE IF NOT EXISTS saved_filter_presets (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      scope TEXT NOT NULL CHECK (scope IN ('messages', 'contacts', 'chats')),
      filter_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_messages_conv_seq ON messages(conversation_id, seq DESC);
    CREATE INDEX IF NOT EXISTS idx_conv_members_user ON conversation_members(user_id, is_archived, is_pinned);
    CREATE INDEX IF NOT EXISTS idx_message_reads_msg ON message_reads(message_id);
    CREATE INDEX IF NOT EXISTS idx_attachments_conv ON attachments(conversation_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
    CREATE INDEX IF NOT EXISTS idx_users_phone ON users(phone);
    CREATE INDEX IF NOT EXISTS idx_otp_identifier_created ON otp_verifications(identifier, channel, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_auth_members_lookup ON authorized_members(email, phone, status);
    CREATE INDEX IF NOT EXISTS idx_saved_contacts_owner ON saved_contacts(owner_id, visibility, is_favorite, full_name);
    CREATE INDEX IF NOT EXISTS idx_saved_messages_user ON saved_messages(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_saved_filter_presets_user ON saved_filter_presets(user_id, created_at DESC);
  `);

  // Safe column migration if opening a pre-existing SQLite file
  const userColumns = (
    db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>
  ).map((c) => c.name);
  if (!userColumns.includes('phone')) {
    db.exec('ALTER TABLE users ADD COLUMN phone TEXT UNIQUE');
  }
  if (!userColumns.includes('onboarding_completed')) {
    db.exec('ALTER TABLE users ADD COLUMN onboarding_completed INTEGER NOT NULL DEFAULT 1');
  }

  seedInitialWorkspace(db);
  return db;
}

function seedInitialWorkspace(db: Database.Database): void {
  const existingCount = (
    db.prepare('SELECT COUNT(*) as cnt FROM conversations').get() as { cnt: number }
  ).cnt;
  if (existingCount > 0) return;

  const now = Date.now();
  const ts = (minutesAgo: number) => new Date(now - minutesAgo * 60_000).toISOString();

  const colleagues = [
    {
      id: 'user-priya',
      name: 'Priya Sharma',
      email: 'priya.sharma@mybazaario.com',
      phone: '+919820100001',
      role: 'Operations',
      department: 'Operations',
      avatar_url: '/src/assets/images/avatar_priya_sharma_1795454151820.jpg',
      presence: 'online',
      custom_status: 'Reviewing morning dispatch SLAs',
    },
    {
      id: 'user-rohan',
      name: 'Rohan Kapoor',
      email: 'rohan.kapoor@mybazaario.com',
      phone: '+919820100002',
      role: 'Developer',
      department: 'Tech / Development',
      avatar_url: '/src/assets/images/avatar_rohan_kapoor_1795454152784.jpg',
      presence: 'online',
      custom_status: 'In Sprint · Checkout v2 API',
    },
    {
      id: 'user-neha',
      name: 'Neha Verma',
      email: 'neha.verma@mybazaario.com',
      phone: '+919820100003',
      role: 'Merchant Ops',
      department: 'Sales & Merchant Ops',
      avatar_url: '/src/assets/images/avatar_neha_verma_1795454151698.jpg',
      presence: 'away',
      custom_status: 'On Field Visit · Indiranagar',
    },
    {
      id: 'user-aarav-lead',
      name: 'Aarav Mehta',
      email: 'aarav.mehta@mybazaario.com',
      phone: '+919820100004',
      role: 'Leadership',
      department: 'Leadership',
      avatar_url: '/src/assets/images/avatar_aarav_mehta_1795454151594.jpg',
      presence: 'busy',
      custom_status: 'In a Call · Q4 Merchant Sync',
    },
    {
      id: 'user-vikram',
      name: 'Vikram Nair',
      email: 'vikram.nair@mybazaario.com',
      phone: '+919820100005',
      role: 'Support',
      department: 'Customer Support',
      avatar_url: null,
      presence: 'online',
      custom_status: 'Handling Tier-1 escalations',
    },
  ];

  const insertUser = db.prepare(`
    INSERT INTO users (id, name, email, phone, password_hash, role, department, avatar_url, presence, custom_status, account_status, onboarding_completed, last_seen_at, created_at)
    VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, 'active', 1, ?, ?)
  `);

  const insertAuthorized = db.prepare(`
    INSERT OR IGNORE INTO authorized_members (id, email, phone, name, role, department, status, added_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, 'active', NULL, ?)
  `);

  for (const c of colleagues) {
    insertUser.run(
      c.id,
      c.name,
      c.email,
      c.phone,
      c.role,
      c.department,
      c.avatar_url,
      c.presence,
      c.custom_status,
      ts(5),
      ts(1440),
    );
    insertAuthorized.run(
      `auth-${c.id}`,
      c.email,
      c.phone,
      c.name,
      c.role,
      c.department,
      ts(1440),
    );
  }

  // Pre-authorized new team member who hasn't completed first-time onboarding yet
  insertAuthorized.run(
    'auth-new-hire-ananya',
    'ananya.singh@mybazaario.com',
    '+919820100006',
    'Ananya Singh',
    'Developer',
    'Tech / Development',
    ts(1440),
  );

  const channels = [
    {
      id: 'conv-general',
      type: 'department',
      name: 'general-announcements',
      description: 'Company-wide MyBAZAARIO announcements, release notes, and leadership updates.',
      department: 'Leadership',
    },
    {
      id: 'conv-tech',
      type: 'department',
      name: 'tech-development',
      description: 'Engineering sprint coordination, API deployments, and incident triage.',
      department: 'Tech / Development',
    },
    {
      id: 'conv-ops',
      type: 'department',
      name: 'operations-hub',
      description: 'Warehouse dispatch, logistics routing, and rider SLA tracking.',
      department: 'Operations',
    },
    {
      id: 'conv-merchants',
      type: 'department',
      name: 'merchant-onboarding',
      description: 'New seller KYC approvals, catalog syncs, and field onboarding.',
      department: 'Sales & Merchant Ops',
    },
    {
      id: 'conv-support',
      type: 'department',
      name: 'customer-support',
      description: 'Live order escalations, refund approvals, and merchant ticket handoffs.',
      department: 'Customer Support',
    },
  ];

  const insertConv = db.prepare(`
    INSERT INTO conversations (id, type, name, description, department, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 'user-aarav-lead', ?, ?)
  `);
  const insertMember = db.prepare(`
    INSERT INTO conversation_members (conversation_id, user_id, member_role, is_pinned, joined_at)
    VALUES (?, ?, ?, ?, ?)
  `);

  for (const ch of channels) {
    insertConv.run(ch.id, ch.type, ch.name, ch.description, ch.department, ts(1440), ts(10));
    for (const c of colleagues) {
      insertMember.run(
        ch.id,
        c.id,
        c.id === 'user-aarav-lead' ? 'owner' : 'member',
        ch.id === 'conv-general' ? 1 : 0,
        ts(1440),
      );
    }
  }

  const insertMsg = db.prepare(`
    INSERT INTO messages (id, conversation_id, sender_id, body, message_type, reply_to_id, link_preview_json, is_pinned, pinned_by, is_action_item, action_completed, created_at)
    VALUES (?, ?, ?, ?, 'text', ?, ?, ?, ?, ?, 0, ?)
  `);

  const msgGeneral1 = crypto.randomUUID();
  insertMsg.run(
    msgGeneral1,
    'conv-general',
    'user-aarav-lead',
    'Welcome to MyBAZAARIO Connect. All department channels and direct threads are active for Q4 merchant scaling.',
    null,
    '[]',
    1,
    'user-aarav-lead',
    0,
    ts(1200),
  );

  const msgGeneral2 = crypto.randomUUID();
  insertMsg.run(
    msgGeneral2,
    'conv-general',
    'user-priya',
    'Morning team — East Hub dispatch cutover completed ahead of schedule at 08:15. Please route same-day express tickets through #operations-hub.',
    null,
    '[]',
    0,
    null,
    0,
    ts(95),
  );

  const msgTech1 = crypto.randomUUID();
  insertMsg.run(
    msgTech1,
    'conv-tech',
    'user-rohan',
    'Checkout v2 webhook retry queue is deployed on staging. Runbook docs: https://status.mybazaario.com/runbooks/checkout-v2',
    null,
    JSON.stringify([
      {
        url: 'https://status.mybazaario.com/runbooks/checkout-v2',
        hostname: 'status.mybazaario.com',
        title: 'status.mybazaario.com/runbooks/checkout-v2',
        snippet: 'Verified external link (https)',
      },
    ]),
    1,
    'user-rohan',
    1,
    ts(180),
  );

  const msgTech2 = crypto.randomUUID();
  insertMsg.run(
    msgTech2,
    'conv-tech',
    'user-aarav-lead',
    'Confirmed latency dropped by 38% in staging. @rohan let us finalize the production canary checklist before 16:00.',
    msgTech1,
    '[]',
    0,
    null,
    1,
    ts(42),
  );

  const msgMerch1 = crypto.randomUUID();
  insertMsg.run(
    msgMerch1,
    'conv-merchants',
    'user-neha',
    'Onboarded 14 fresh grocery partners in Indiranagar this morning. Need GST verification sign-off on batch #MB-408.',
    null,
    '[]',
    0,
    null,
    1,
    ts(28),
  );

  const msgOps1 = crypto.randomUUID();
  insertMsg.run(
    msgOps1,
    'conv-ops',
    'user-priya',
    'Zone-B fleet utilization is at 84%. Keep 2 reserve riders on standby for afternoon peak.',
    null,
    '[]',
    0,
    null,
    0,
    ts(65),
  );

  const msgSupport1 = crypto.randomUUID();
  insertMsg.run(
    msgSupport1,
    'conv-support',
    'user-vikram',
    'Zero P1 backlog right now. Any merchant payout queries can be tagged here with the seller ID.',
    null,
    '[]',
    0,
    null,
    0,
    ts(50),
  );

  const insertReaction = db.prepare(`
    INSERT INTO message_reactions (message_id, user_id, emoji, created_at)
    VALUES (?, ?, ?, ?)
  `);
  insertReaction.run(msgGeneral2, 'user-rohan', '🚀', ts(90));
  insertReaction.run(msgGeneral2, 'user-neha', '👍', ts(88));
  insertReaction.run(msgTech2, 'user-rohan', '✅', ts(40));

  const insertSavedContact = db.prepare(`
    INSERT INTO saved_contacts (id, owner_id, linked_user_id, full_name, phone, email, company_or_hub, department, designation, category, city, notes, is_favorite, visibility, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  insertSavedContact.run(
    'contact-priya-ops',
    'user-aarav-lead',
    'user-priya',
    'Priya Sharma',
    '+919820100001',
    'priya.sharma@mybazaario.com',
    'MyBAZAARIO East Hub',
    'Operations',
    'Head of Dispatch & SLA',
    'team',
    'Bengaluru',
    'Primary escalation point for East Hub rider cutovers and morning express SLAs.',
    1,
    'team',
    ts(600),
    ts(120),
  );

  insertSavedContact.run(
    'contact-indiranagar-merchant',
    'user-neha',
    null,
    'FreshBasket Indiranagar (Karthik Rao)',
    '+919845011223',
    'karthik@freshbasket-partner.in',
    'FreshBasket Cold-Chain',
    'Sales & Merchant Ops',
    'Key Merchant Partner',
    'merchant',
    'Bengaluru',
    'Batch #MB-408 KYC verified. Preferred morning delivery slot 06:30–08:30 IST.',
    1,
    'team',
    ts(420),
    ts(60),
  );

  insertSavedContact.run(
    'contact-rohan-tech',
    'user-aarav-lead',
    'user-rohan',
    'Rohan Kapoor',
    '+919820100002',
    'rohan.kapoor@mybazaario.com',
    'MyBAZAARIO Tech HQ',
    'Tech / Development',
    'Staff Backend Engineer',
    'team',
    'Bengaluru',
    'Owns Checkout v2 webhook retry queue and staging canary deploys.',
    0,
    'team',
    ts(360),
    ts(90),
  );
}

export function enrollUserInDefaultWorkspace(db: Database.Database, userId: string): void {
  const now = new Date().toISOString();
  const defaultChannelIds = [
    'conv-general',
    'conv-tech',
    'conv-ops',
    'conv-merchants',
    'conv-support',
  ];

  const insertMember = db.prepare(`
    INSERT OR IGNORE INTO conversation_members (conversation_id, user_id, member_role, is_pinned, joined_at)
    VALUES (?, ?, 'member', ?, ?)
  `);

  for (const convId of defaultChannelIds) {
    insertMember.run(convId, userId, convId === 'conv-general' ? 1 : 0, now);
  }

  // Create direct message threads with Priya Sharma & Rohan Kapoor if not already present
  const starterPeers = [
    {
      peerId: 'user-priya',
      welcomeText:
        'Welcome aboard! Ping me here anytime for operations handoffs or dispatch escalations.',
    },
    {
      peerId: 'user-rohan',
      welcomeText:
        'Hey! Reach out directly here whenever you need engineering environment access or API docs.',
    },
  ];

  for (const peer of starterPeers) {
    if (peer.peerId === userId) continue;
    const existingDm = db
      .prepare(
        `
      SELECT c.id FROM conversations c
      JOIN conversation_members m1 ON m1.conversation_id = c.id AND m1.user_id = ?
      JOIN conversation_members m2 ON m2.conversation_id = c.id AND m2.user_id = ?
      WHERE c.type = 'direct'
      LIMIT 1
    `,
      )
      .get(userId, peer.peerId) as { id: string } | undefined;

    if (!existingDm) {
      const dmId = `dm-${crypto.randomUUID().slice(0, 8)}`;
      db.prepare(
        `INSERT INTO conversations (id, type, name, description, department, created_by, created_at, updated_at)
         VALUES (?, 'direct', '', '', NULL, ?, ?, ?)`,
      ).run(dmId, peer.peerId, now, now);
      db.prepare(
        `INSERT INTO conversation_members (conversation_id, user_id, member_role, joined_at) VALUES (?, ?, 'member', ?)`,
      ).run(dmId, userId, now);
      db.prepare(
        `INSERT INTO conversation_members (conversation_id, user_id, member_role, joined_at) VALUES (?, ?, 'member', ?)`,
      ).run(dmId, peer.peerId, now);
      db.prepare(
        `INSERT INTO messages (id, conversation_id, sender_id, body, message_type, created_at)
         VALUES (?, ?, ?, ?, 'text', ?)`,
      ).run(crypto.randomUUID(), dmId, peer.peerId, peer.welcomeText, now);
    }
  }
}
