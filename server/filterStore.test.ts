import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createDatabase } from './db';
import {
  createFilterPreset,
  createSavedContact,
  deleteFilterPreset,
  deleteSavedContact,
  listFilterPresets,
  queryFilteredContacts,
  queryFilteredConversations,
  queryFilteredMessages,
  saveMessageForUser,
  unsaveMessageForUser,
  updateSavedContact,
} from './filterStore';

test('queryFilteredMessages filters by keyword, channel, department, flags, and enforces channel membership', () => {
  const db = createDatabase(':memory:');
  try {
    // 1. Keyword + channel filter for Priya (who is in conv-merchants, conv-tech, conv-general, etc.)
    const merchRes = queryFilteredMessages(db, 'user-priya', {
      q: 'Indiranagar',
      conversationId: 'conv-merchants',
    });
    assert.equal(merchRes.totalCount, 1);
    assert.ok(merchRes.messages[0].body.includes('#MB-408'));
    assert.equal(merchRes.messages[0].conversationName, '#merchant-onboarding');

    // 2. Action items & pinned filters
    const pinnedRes = queryFilteredMessages(db, 'user-priya', { flag: 'pinned' });
    assert.ok(pinnedRes.totalCount >= 2);
    assert.ok(pinnedRes.messages.every((m) => m.isPinned));

    const openActionRes = queryFilteredMessages(db, 'user-priya', {
      flag: 'action_open',
    });
    assert.ok(openActionRes.totalCount >= 1);
    assert.ok(
      openActionRes.messages.every((m) => m.isActionItem && !m.actionCompleted),
    );

    // 3. Membership isolation: private channel created by Rohan must NEVER appear to Vikram
    const secretConvId = `conv-priv-${crypto.randomUUID().slice(0, 6)}`;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO conversations (id, type, name, description, department, created_by, created_at, updated_at)
       VALUES (?, 'group', 'secret-ops', 'Private', 'Tech / Development', 'user-rohan', ?, ?)`,
    ).run(secretConvId, now, now);
    db.prepare(
      `INSERT INTO conversation_members (conversation_id, user_id, member_role, joined_at)
       VALUES (?, 'user-rohan', 'owner', ?)`,
    ).run(secretConvId, now);
    db.prepare(
      `INSERT INTO messages (id, conversation_id, sender_id, body, message_type, created_at)
       VALUES ('msg-secret-1', ?, 'user-rohan', 'CONFIDENTIAL_SECRET_PAYLOAD_999', 'text', ?)`,
    ).run(secretConvId, now);

    const rohanCanSee = queryFilteredMessages(db, 'user-rohan', {
      q: 'CONFIDENTIAL_SECRET_PAYLOAD_999',
    });
    assert.equal(rohanCanSee.totalCount, 1);

    const vikramBlocked = queryFilteredMessages(db, 'user-vikram', {
      q: 'CONFIDENTIAL_SECRET_PAYLOAD_999',
    });
    assert.equal(vikramBlocked.totalCount, 0);
  } finally {
    db.close();
  }
});

test('saveMessageForUser and unsaveMessageForUser persist tags, notes, and filter by flag=saved', () => {
  const db = createDatabase(':memory:');
  try {
    const firstMsg = db
      .prepare("SELECT id FROM messages WHERE conversation_id = 'conv-merchants' LIMIT 1")
      .get() as { id: string };
    assert.ok(firstMsg?.id);

    const savedRes = saveMessageForUser(db, 'user-priya', firstMsg.id, {
      tag: 'Merchant Info',
      note: 'Verify GST doc before Friday payout',
    });
    assert.equal(savedRes.ok, true);
    if (savedRes.ok) {
      assert.equal(savedRes.saved, true);
      assert.equal(savedRes.message.isSavedByMe, true);
      assert.equal(savedRes.message.savedTag, 'Merchant Info');
      assert.equal(savedRes.message.savedNote, 'Verify GST doc before Friday payout');
    }

    // Filter by saved + tag
    const filtered = queryFilteredMessages(db, 'user-priya', {
      flag: 'saved',
      savedTag: 'Merchant Info',
    });
    assert.equal(filtered.totalCount, 1);
    assert.equal(filtered.messages[0].id, firstMsg.id);

    // Other user doesn't see Priya's personal bookmark
    const nehaSaved = queryFilteredMessages(db, 'user-neha', { flag: 'saved' });
    assert.equal(nehaSaved.totalCount, 0);

    // Toggle off
    const toggledOff = saveMessageForUser(db, 'user-priya', firstMsg.id, { toggle: true });
    assert.equal(toggledOff.ok, true);
    if (toggledOff.ok) {
      assert.equal(toggledOff.saved, false);
      assert.equal(toggledOff.message.isSavedByMe, false);
    }

    // Re-save and explicitly unsave
    saveMessageForUser(db, 'user-priya', firstMsg.id, { tag: 'Decision' });
    const unsaved = unsaveMessageForUser(db, 'user-priya', firstMsg.id);
    assert.equal(unsaved.ok, true);
    const afterUnsave = queryFilteredMessages(db, 'user-priya', { flag: 'saved' });
    assert.equal(afterUnsave.totalCount, 0);
  } finally {
    db.close();
  }
});

test('saved_contacts supports creation, filtering, private visibility, and strict ownership rules', () => {
  const db = createDatabase(':memory:');
  try {
    // Seeded contacts visible to Priya
    const initial = queryFilteredContacts(db, 'user-priya', {});
    assert.ok(initial.totalCount >= 3);

    // Priya creates a private merchant contact (with 10-digit Indian phone normalized to +91)
    const created = createSavedContact(db, 'user-priya', {
      fullName: 'Suresh Kirana Wholesale',
      phone: '9880012345',
      email: 'suresh@kiranawholesale.in',
      companyOrHub: 'Koramangala Dark Store #3',
      department: 'Operations',
      designation: 'Hub Vendor Lead',
      category: 'vendor',
      city: 'Bengaluru',
      notes: 'Early morning milk crate delivery contact',
      isFavorite: true,
      visibility: 'private',
    });
    assert.equal(created.ok, true);
    if (!created.ok) return;

    assert.equal(created.contact.phone, '+919880012345');
    assert.equal(created.contact.isFavorite, true);
    assert.equal(created.contact.visibility, 'private');

    // Priya finds it via category + favoritesOnly + keyword filter
    const priyaVendorSearch = queryFilteredContacts(db, 'user-priya', {
      q: 'Koramangala',
      category: 'vendor',
      favoritesOnly: true,
    });
    assert.equal(priyaVendorSearch.totalCount, 1);
    assert.equal(priyaVendorSearch.contacts[0].id, created.contact.id);

    // Rohan CANNOT see Priya's private contact
    const rohanSearch = queryFilteredContacts(db, 'user-rohan', {
      q: 'Koramangala',
    });
    assert.equal(rohanSearch.totalCount, 0);

    // Non-owner Rohan cannot edit or delete Priya's private contact
    const forbiddenEdit = updateSavedContact(db, 'user-rohan', 'Developer', created.contact.id, {
      notes: 'Unauthorized edit',
    });
    assert.equal(forbiddenEdit.ok, false);
    if (!forbiddenEdit.ok) assert.equal(forbiddenEdit.status, 403);

    const forbiddenDelete = deleteSavedContact(db, 'user-rohan', 'Developer', created.contact.id);
    assert.equal(forbiddenDelete.ok, false);
    if (!forbiddenDelete.ok) assert.equal(forbiddenDelete.status, 403);

    // Priya edits & updates visibility to team
    const edited = updateSavedContact(db, 'user-priya', 'Operations', created.contact.id, {
      visibility: 'team',
      city: 'Bengaluru South',
    });
    assert.equal(edited.ok, true);
    if (edited.ok) {
      assert.equal(edited.contact.visibility, 'team');
      assert.equal(edited.contact.city, 'Bengaluru South');
    }

    // Now Rohan can see the team-visible contact
    const rohanCanSeeNow = queryFilteredContacts(db, 'user-rohan', { q: 'Koramangala' });
    assert.equal(rohanCanSeeNow.totalCount, 1);

    // Priya deletes it cleanly
    const deleted = deleteSavedContact(db, 'user-priya', 'Operations', created.contact.id);
    assert.equal(deleted.ok, true);
    const afterDelete = queryFilteredContacts(db, 'user-priya', { q: 'Koramangala' });
    assert.equal(afterDelete.totalCount, 0);
  } finally {
    db.close();
  }
});

test('queryFilteredConversations and filter presets persist and filter accurately', () => {
  const db = createDatabase(':memory:');
  try {
    // Department filter
    const opsConvs = queryFilteredConversations(db, 'user-priya', {
      view: 'all',
      department: 'Operations',
    });
    assert.ok(opsConvs.totalCount >= 1);
    assert.ok(
      opsConvs.conversations.some((c) => c.id === 'conv-ops'),
    );

    // Pinned filter
    const pinnedConvs = queryFilteredConversations(db, 'user-priya', {
      view: 'pinned',
    });
    assert.ok(pinnedConvs.conversations.every((c) => c.isPinned));

    // Has files filter: add an attachment linked to a message in conv-tech
    const msgId = `msg-file-${crypto.randomUUID().slice(0, 6)}`;
    const attId = `att-${crypto.randomUUID().slice(0, 6)}`;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO messages (id, conversation_id, sender_id, body, message_type, created_at)
       VALUES (?, 'conv-tech', 'user-rohan', 'Q3 SLA Sheet', 'file', ?)`,
    ).run(msgId, now);
    db.prepare(
      `INSERT INTO attachments (id, message_id, conversation_id, uploader_id, original_name, stored_name, mime_type, size_bytes, created_at)
       VALUES (?, ?, 'conv-tech', 'user-rohan', 'sla-report.csv', 'sla-report.csv', 'text/csv', 2048, ?)`,
    ).run(attId, msgId, now);

    const fileConvs = queryFilteredConversations(db, 'user-priya', {
      view: 'has_files',
    });
    assert.equal(fileConvs.conversations.some((c) => c.id === 'conv-tech'), true);

    // Filter presets CRUD
    const presetRes = createFilterPreset(db, 'user-priya', 'Open Ops Tasks', 'messages', {
      department: 'Operations',
      flag: 'action_open',
    });
    assert.equal(presetRes.ok, true);
    if (!presetRes.ok) return;

    const presets = listFilterPresets(db, 'user-priya');
    assert.equal(presets.length, 1);
    assert.equal(presets[0].name, 'Open Ops Tasks');

    // Another user cannot delete Priya's preset
    assert.equal(deleteFilterPreset(db, 'user-rohan', presetRes.preset.id), false);
    assert.equal(deleteFilterPreset(db, 'user-priya', presetRes.preset.id), true);
    assert.equal(listFilterPresets(db, 'user-priya').length, 0);
  } finally {
    db.close();
  }
});
