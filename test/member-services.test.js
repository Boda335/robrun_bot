'use strict';

const {
  createSellRequest,
  deleteSellRequest,
  deliverDmQueue,
  finalizeSellRequests,
  getMemberRequestManagementSessions,
  getPendingPanelSessions,
  getSellModalContexts,
  getState,
  prioritizeRequests,
  rejectSellRequests,
  reserveRaidCooldown,
  sellRequestSnapshot,
  updateSellRequest,
} = require('../src/core/memberServices');
const { memberServicesPanel, sellReviewPanel } = require('../src/core/memberServicesViews');
const sellComponent = require('../src/ComponentsAction/public/sell');
const { MessageFlags, WebhookClient } = require('discord.js');

function fakeClient() {
  const rows = new Map();
  const tables = new Map();
  const db = {
    driver: { constructor: { name: 'MemoryDriver' } },
    table(name) {
      if (!tables.has(name)) {
        tables.set(name, {
          cacheService: { delete() {} },
          async get(key) { return rows.get(`${name}:${key}`) ?? null; },
          async set(key, value) { rows.set(`${name}:${key}`, structuredClone(value)); return true; },
          async all() {
            return [...rows.entries()]
              .filter(([key]) => key.startsWith(`${name}:`))
              .map(([key, value]) => ({ key: key.slice(name.length + 1), value: structuredClone(value) }));
          },
        });
      }
      return tables.get(name);
    },
  };
  return {
    db,
    config: { RAID_COOLDOWN_MS: 60_000, MEMBER_DM_DELAY_MS: 250, TEAM_ADMIN_ROLE_ID: '999999999999999999' },
    user: { id: '10000000000000001', username: 'Unassigned', globalName: 'Unassigned' },
    member: { displayName: 'Unassigned' },
    application: { id: '888888888888888888' },
    users: { async fetch() { return { bot: true }; } },
    logger: { info() {}, warn() {}, error() {} },
  };
}

describe('Member Services selling priority and persistence', () => {
  it('ranks team requests by current XP and leaves unassigned requests last by time', () => {
    const teams = [
      { number: 2, name: 'Beta', xp: 50, leaderId: '10000000000000002', members: [] },
      { number: 1, name: 'Alpha', xp: 50, leaderId: '10000000000000003', members: ['10000000000000004'] },
      { number: 3, name: 'Gamma', xp: 100, leaderId: '10000000000000005', members: [] },
    ];
    const requests = [
      { id: 'unassigned-later', userId: '10000000000000001', requestedAt: '2026-01-02T00:00:00Z' },
      { id: 'beta', userId: '10000000000000002', requestedAt: '2026-01-01T00:00:00Z' },
      { id: 'gamma', userId: '10000000000000005', requestedAt: '2026-01-03T00:00:00Z' },
      { id: 'alpha', userId: '10000000000000003', requestedAt: '2026-01-04T00:00:00Z' },
      { id: 'unassigned-first', userId: '10000000000000006', requestedAt: '2026-01-01T00:00:00Z' },
    ];
    const { requests: ordered, ranks } = prioritizeRequests(requests, teams);
    expect(ordered.map(item => item.id)).toEqual(['gamma', 'alpha', 'beta', 'unassigned-first', 'unassigned-later']);
    expect(ranks.get('10000000000000003')).toMatchObject({ name: 'Alpha', rank: 2 });
  });

  it('allows unassigned users and persists only one active request per user', async () => {
    const client = fakeClient();
    const interaction = {
      user: client.user,
      member: client.member,
    };
    const created = await createSellRequest(client, interaction, 500);
    expect(created.team).toBeNull();
    expect(created.request).toMatchObject({ userId: client.user.id, teamNumber: null, amount: 500, status: 'pending' });
    await expect(createSellRequest(client, interaction, 700)).rejects.toThrow(/already have a pending selling request/i);
    expect((await getState(client)).pending).toHaveLength(1);
  });

  it('serializes concurrent duplicate submissions for the same user', async () => {
    const client = fakeClient();
    const interaction = { user: client.user, member: client.member };
    const results = await Promise.allSettled([
      createSellRequest(client, interaction, 300),
      createSellRequest(client, interaction, 400),
    ]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter(result => result.status === 'rejected')).toHaveLength(1);
    expect((await getState(client)).pending).toHaveLength(1);
  });

  it('removes accepted requests and records the session in the same persisted state', async () => {
    const client = fakeClient();
    const interaction = { user: client.user, member: client.member };
    const { request } = await createSellRequest(client, interaction, 125.5);
    const session = await finalizeSellRequests(client, [request.id], '20:30', '10000000000000009');
    expect(session.requests).toHaveLength(1);
    expect(session.requests[0]).toMatchObject({ status: 'accepted', amount: 125.5, team: null });
    const state = await getState(client);
    expect(state.pending).toHaveLength(0);
    expect(state.sessions).toHaveLength(1);
    await expect(createSellRequest(client, interaction, 200)).resolves.toMatchObject({ request: { amount: 200 } });
  });

  it('accepts a request only once during concurrent finalization attempts', async () => {
    const client = fakeClient();
    const { request } = await createSellRequest(client, { user: client.user, member: client.member }, 125);
    const results = await Promise.allSettled([
      finalizeSellRequests(client, [request.id], '20:30', '10000000000000009'),
      finalizeSellRequests(client, [request.id], '20:30', '10000000000000009'),
    ]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter(result => result.status === 'rejected')).toHaveLength(1);
    expect((await getState(client)).sessions).toHaveLength(1);
  });

  it('edits a request in place while preserving its ID and relationships', async () => {
    const client = fakeClient();
    const requester = { id: '10000000000000002', username: 'Requester', globalName: 'Requester' };
    const created = await createSellRequest(client, { user: requester, member: { displayName: 'Requester' } }, 500);
    const updated = await updateSellRequest(client, created.request.id, '750', '10000000000000009', sellRequestSnapshot(created.request));
    expect(updated).toMatchObject({
      id: created.request.id,
      userId: requester.id,
      teamNumber: null,
      amount: 750,
      requestedAt: created.request.requestedAt,
      updatedBy: '10000000000000009',
    });
  });

  it('permanently deletes only the selected pending request and rejects stale snapshots', async () => {
    const client = fakeClient();
    const first = await createSellRequest(client, { user: client.user, member: client.member }, 200);
    const second = await createSellRequest(client, {
      user: { id: '10000000000000002', username: 'Second', globalName: 'Second' },
      member: { displayName: 'Second' },
    }, 300);
    await expect(deleteSellRequest(client, first.request.id, { ...sellRequestSnapshot(first.request), amount: 999 }))
      .rejects.toThrow(/changed before deletion/);
    await deleteSellRequest(client, first.request.id, sellRequestSnapshot(first.request));
    expect((await getState(client)).pending.map(request => request.id)).toEqual([second.request.id]);
    await expect(deleteSellRequest(client, first.request.id)).rejects.toThrow(/no longer pending/);
  });

  it('rejects pending requests atomically and prevents accepting or rejecting them twice', async () => {
    const client = fakeClient();
    const first = await createSellRequest(client, { user: client.user, member: client.member }, 200);
    const second = await createSellRequest(client, {
      user: { id: '10000000000000002', username: 'Second', globalName: 'Second' },
      member: { displayName: 'Second' },
    }, 300);
    const rejected = await rejectSellRequests(client, [first.request.id, second.request.id, first.request.id], '10000000000000009');
    expect(rejected.map(request => request.id)).toEqual([first.request.id, second.request.id]);
    expect(rejected.every(request => request.status === 'rejected')).toBe(true);
    expect((await getState(client)).pending).toHaveLength(0);
    expect((await getState(client)).rejected).toHaveLength(2);
    await expect(rejectSellRequests(client, [first.request.id], '10000000000000009')).rejects.toThrow(/no longer pending/);
    await expect(finalizeSellRequests(client, [first.request.id], '20:30', '10000000000000009')).rejects.toThrow(/no longer pending/);
  });

  it('does not reject an accepted request and keeps acceptance state intact', async () => {
    const client = fakeClient();
    const { request } = await createSellRequest(client, { user: client.user, member: client.member }, 200);
    const accepted = await finalizeSellRequests(client, [request.id], '20:30', '10000000000000009');
    await expect(rejectSellRequests(client, [request.id], '10000000000000009')).rejects.toThrow(/no longer pending/);
    expect((await getState(client)).sessions[0].requests[0].status).toBe('accepted');
    expect(accepted.requests[0].id).toBe(request.id);
  });

  it('uses the asynchronous shared database resolver for Mongo-compatible rejection writes', async () => {
    const rows = new Map();
    const table = {
      cacheService: { delete() {} },
      async get(key) { return rows.get(key) || null; },
      async set(key, value) { rows.set(key, structuredClone(value)); return true; },
      async all() { return []; },
    };
    const driver = { constructor: { name: 'MongoDBDriver' }, db: { collection: () => ({ createIndex: async () => {} }) } };
    const client = { db: { driver, options: {}, async table() { return table; } } };
    await client.db.table('selling').then(table => table.set('state', {
      pending: [{ id: 'mongo-request', userId: '10000000000000002', amount: 75, status: 'pending', requestedAt: new Date().toISOString() }],
      sessions: [],
    }));
    const rejected = await rejectSellRequests(client, ['mongo-request'], '10000000000000009');
    expect(rejected[0].status).toBe('rejected');
    expect((await getState(client)).rejected).toHaveLength(1);
  });

  it('finalizes the modal selection without depending on the original webhook token', async () => {
    const client = fakeClient();
    const first = await createSellRequest(client, {
      user: client.user,
      member: client.member,
    }, 300);
    const second = await createSellRequest(client, {
      user: { id: '10000000000000002', username: 'Second', globalName: 'Second' },
      member: { displayName: 'Second' },
    }, 450);
    const panelMessageId = '777777777777777777';
    const session = {
      id: 'session-test-unique',
      messageId: panelMessageId,
      guildId: '666666666666666666',
      channelId: '555555555555555555',
      ownerId: client.user.id,
      applicationId: client.application.id,
      webhookToken: 'expired-or-unavailable-token',
      selections: new Set([first.request.id, second.request.id]),
      page: 0,
      expiresAt: Date.now() + 60_000,
    };
    const sessions = getPendingPanelSessions();
    const contexts = getSellModalContexts();
    sessions.clear();
    contexts.clear();
    sessions.set(panelMessageId, session);

    let modal;
    const buttonInteraction = {
      customId: 'sell:send',
      user: client.user,
      member: { roles: { cache: { has: id => id === client.config.TEAM_ADMIN_ROLE_ID } } },
      message: { id: panelMessageId, author: { id: client.user.id } },
      guildId: session.guildId,
      channelId: session.channelId,
      inGuild: () => true,
      isButton: () => true,
      isModalSubmit: () => false,
      async showModal(value) { modal = value; },
      async deferUpdate() {},
      async reply() {},
      async editReply() {},
    };
    await sellComponent.action(client, buttonInteraction);
    const modalCustomId = modal.toJSON().custom_id;
    const token = modalCustomId.split(':')[2];
    const context = contexts.get(token);
    expect(context.sessionId).toBe(session.id);
    expect(context.selectedRequestIds).toEqual([first.request.id, second.request.id]);

    // The session's live selection may change after opening the modal. The
    // modal uses the selection snapshot attached to its unique session token.
    session.selections.clear();
    const originalEditMessage = WebhookClient.prototype.editMessage;
    WebhookClient.prototype.editMessage = async () => {
      throw Object.assign(new Error('Interaction webhook token expired'), { code: 10015 });
    };
    const response = [];
    const modalInteraction = {
      customId: modalCustomId,
      user: client.user,
      member: buttonInteraction.member,
      guildId: session.guildId,
      channelId: session.channelId,
      inGuild: () => true,
      isModalSubmit: () => true,
      fields: { getTextInputValue: () => '2h' },
      async deferReply() {},
      async editReply(payload) { response.push(payload); },
      async reply() {},
    };
    try {
      await sellComponent.action(client, modalInteraction);
    } finally {
      WebhookClient.prototype.editMessage = originalEditMessage;
    }
    expect((await getState(client)).pending).toHaveLength(0);
    expect((await getState(client)).sessions[0].requests.map(request => request.id)).toEqual([first.request.id, second.request.id]);
    expect(response[0].components[0].toJSON().components[0].content).toContain('Selling Session Finalized');
    expect(sessions.has(panelMessageId)).toBe(false);
    expect(contexts.has(token)).toBe(false);
  });

  it('continues the deduplicated DM queue after a member has closed DMs', async () => {
    const client = fakeClient();
    const delivered = [];
    client.users = {
      async fetch(id) {
        return {
          id,
          bot: false,
          async send() {
            if (id.endsWith('01')) throw Object.assign(new Error('Closed DMs'), { code: 50007 });
            delivered.push(id);
          },
        };
      },
    };
    const result = await deliverDmQueue(client, ['10000000000000001', '10000000000000002', '10000000000000002'], () => ({}), 'Test');
    expect(result).toEqual({ sent: 1, failed: 1 });
    expect(delivered).toEqual(['10000000000000002']);
  });

  it('reserves raid cooldowns per guild and user', async () => {
    const client = fakeClient();
    const first = await reserveRaidCooldown(client, '10000000000000010', client.user.id, 1000);
    const repeated = await reserveRaidCooldown(client, '10000000000000010', client.user.id, 2000);
    const anotherGuild = await reserveRaidCooldown(client, '10000000000000011', client.user.id, 2000);
    expect(first.allowed).toBe(true);
    expect(repeated).toMatchObject({ allowed: false, expiresAt: 61_000 });
    expect(anotherGuild.allowed).toBe(true);
  });
});

describe('Member Services Components V2 views', () => {
  it('serializes the public panel and sell review panel as Components V2', () => {
    const panel = memberServicesPanel().toJSON();
    expect(panel.type).toBe(17);
    expect(panel.components.some(component => component.type === 1)).toBe(true);

    const requests = Array.from({ length: 5 }, (_, index) => ({
      id: `request-${index}`,
      userId: `1000000000000000${index}`,
      displayName: `Player ${index}`,
      amount: 100 + index,
    }));
    const rankInfo = new Map([[requests[0].userId, { number: 1, name: 'test team', rank: 1 }]]);
    const review = sellReviewPanel(requests, 0, 5, new Set(['request-0']), rankInfo).toJSON();
    expect(review.type).toBe(17);
    const actionRows = review.components.filter(component => component.type === 1);
    const sections = review.components.filter(component => component.type === 9);
    expect(sections).toHaveLength(5);
    expect(sections[0].components[0].content).toContain('Player 0');
    expect(sections[0].components[0].content).toContain('Team #1 test team · Rank 1');
    expect(sections[0].components[0].content).toContain('Requested amount: **100**');
    expect(sections[0].accessory.label).toBe('Selected');
    expect(sections[0].accessory.custom_id).toBe('sell:toggle:request-0');
    expect(actionRows).toHaveLength(1);
    expect(actionRows[0].components.map(component => component.label)).toEqual(['Previous', 'Next', 'Send', 'Reject Selected']);
    expect(review.components.find(component => component.type === 10 && component.content.includes('pending requests')).content).toContain('**1** selected');
    for (const count of [0, 5, 6, 10]) {
      const pageCount = Math.max(1, Math.ceil(count / 5));
      const allRequests = Array.from({ length: count }, (_, index) => ({
        id: `count-${count}-request-${index}`,
        userId: `2000000000000000${String(index).padStart(2, '0')}`,
        displayName: `Player ${index}`,
        amount: index + 1,
      }));
      for (let page = 0; page < pageCount; page++) {
        const items = allRequests.slice(page * 5, page * 5 + 5);
        const view = sellReviewPanel(items, page, count, new Set(), new Map()).toJSON();
        const ids = view.components.flatMap(component => [
          component.accessory?.custom_id,
          ...(component.components || []).map(child => child.custom_id),
        ]).filter(Boolean);
        expect(new Set(ids).size).toBe(ids.length);
      }
    }
  });
});

describe('selling request rejection workflow', () => {
  it('requires confirmation, rejects multiple pending requests, and continues after a DM failure', async () => {
    const client = fakeClient();
    const first = await createSellRequest(client, {
      user: { id: '10000000000000002', username: 'First', globalName: 'First' },
      member: { displayName: 'First' },
    }, 500);
    const second = await createSellRequest(client, {
      user: { id: '10000000000000003', username: 'Second', globalName: 'Second' },
      member: { displayName: 'Second' },
    }, 750);
    const panelMessageId = '777777777777777777';
    const session = {
      id: 'reject-test-session',
      messageId: panelMessageId,
      guildId: '666666666666666666',
      channelId: '555555555555555555',
      ownerId: client.user.id,
      selections: new Set([first.request.id, second.request.id]),
      page: 0,
      expiresAt: Date.now() + 60_000,
    };
    const sessions = getPendingPanelSessions();
    sessions.clear();
    sessions.set(panelMessageId, session);
    const sent = [];
    client.users = {
      async fetch(id) {
        return {
          bot: false,
          async send(payload) {
            if (id === first.request.userId) throw Object.assign(new Error('DMs are closed'), { code: 50007 });
            sent.push({ id, payload });
          },
        };
      },
    };
    const interaction = customId => {
      const recorded = {};
      return {
        recorded,
        value: {
          customId,
          user: client.user,
          member: { roles: { cache: { has: id => id === client.config.TEAM_ADMIN_ROLE_ID } } },
          message: { id: panelMessageId, author: { id: client.user.id } },
          guildId: session.guildId,
          channelId: session.channelId,
          inGuild: () => true,
          isButton: () => true,
          isModalSubmit: () => false,
          async reply(payload) { recorded.reply = payload; },
          async update(payload) { recorded.update = payload; },
          async deferUpdate() { recorded.deferredUpdate = true; },
          async editReply(payload) { recorded.editReply = payload; },
        },
      };
    };

    const start = interaction('sell:reject-selected');
    await sellComponent.action(client, start.value);
    expect(start.recorded.update.components[0].toJSON().components[0].content).toContain('Confirm Rejection');
    expect((await getState(client)).pending).toHaveLength(2);

    const confirm = interaction('sell:reject-confirm');
    await sellComponent.action(client, confirm.value);
    const state = await getState(client);
    expect(state.pending).toHaveLength(0);
    expect(state.rejected.map(request => request.status)).toEqual(['rejected', 'rejected']);
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.content).toBe('Your sell request has been rejected.');
    const summary = confirm.recorded.editReply.components[0].toJSON().components.map(component => component.content || '').join('\n');
    expect(summary).toContain('Rejected **2** request(s)');
    expect(summary).toContain('Notifications sent: **1**; failed: **1**');
    expect(sessions.has(panelMessageId)).toBe(true);
  });

  it('does not reject requests without an administrator role or after cancellation', async () => {
    const client = fakeClient();
    const { request } = await createSellRequest(client, { user: client.user, member: client.member }, 500);
    const panelMessageId = '777777777777777778';
    const sessions = getPendingPanelSessions();
    sessions.clear();
    sessions.set(panelMessageId, {
      id: 'reject-cancel-session', messageId: panelMessageId, guildId: '666666666666666666',
      channelId: '555555555555555555', ownerId: client.user.id, selections: new Set([request.id]),
      page: 0, expiresAt: Date.now() + 60_000,
    });
    const makeInteraction = (customId, authorized = true) => ({
      customId,
      user: client.user,
      member: { roles: { cache: { has: id => authorized && id === client.config.TEAM_ADMIN_ROLE_ID } } },
      message: { id: panelMessageId, author: { id: client.user.id } },
      guildId: '666666666666666666',
      channelId: '555555555555555555',
      inGuild: () => true,
      isButton: () => true,
      isModalSubmit: () => false,
      async reply(payload) { this.replyPayload = payload; },
      async update(payload) { this.updatedPayload = payload; },
      async deferUpdate() { this.deferred = true; },
      async editReply(payload) { this.updatedPayload = payload; },
    });
    const unauthorized = makeInteraction('sell:reject-selected', false);
    await sellComponent.action(client, unauthorized);
    expect(unauthorized.replyPayload.flags & MessageFlags.Ephemeral).toBeTruthy();

    const open = makeInteraction('sell:reject-selected');
    await sellComponent.action(client, open);
    const cancel = makeInteraction('sell:reject-cancel');
    await sellComponent.action(client, cancel);
    expect((await getState(client)).pending).toHaveLength(1);
    expect((await getState(client)).rejected || []).toHaveLength(0);
  });
});

