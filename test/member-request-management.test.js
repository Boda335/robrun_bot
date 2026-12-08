'use strict';

const { MessageFlags, WebhookClient } = require('discord.js');
const memberHandler = require('../src/ComponentsAction/public/member');
const { createSellRequest, getMemberRequestManagementSessions, getState, saveMemberPanel } = require('../src/core/memberServices');
const { memberRequestManagementPanel, memberServicesPanel } = require('../src/core/memberServicesViews');

const GUILD_ID = '666666666666666666';
const CHANNEL_ID = '555555555555555555';
const PANEL_ID = '444444444444444444';
const MANAGE_MESSAGE_ID = '333333333333333333';

function makeClient() {
  const rows = new Map();
  const tables = new Map();
  const db = {
    driver: { constructor: { name: 'MemoryDriver' } },
    options: {},
    async table(name) {
      if (!tables.has(name)) {
        const prefix = `${name}:`;
        tables.set(name, {
          cacheService: { delete() {} },
          async get(key) { return rows.get(`${prefix}${key}`) || null; },
          async set(key, value) { rows.set(`${prefix}${key}`, structuredClone(value)); return true; },
          async all() {
            return [...rows.entries()].filter(([key]) => key.startsWith(prefix))
              .map(([key, value]) => ({ key: key.slice(prefix.length), value: structuredClone(value) }));
          },
        });
      }
      return tables.get(name);
    },
  };
  return {
    db,
    config: { TEAM_ADMIN_ROLE_ID: '999999999999999999', MEMBER_SERVICES_GUILD_ID: GUILD_ID, MEMBER_SERVICES_CHANNEL_ID: CHANNEL_ID },
    user: { id: '10000000000000001', username: 'Admin', globalName: 'Admin' },
    application: { id: '888888888888888888' },
    logger: { info() {}, warn() {}, error() {} },
  };
}

function makeInteraction(client, customId, options = {}) {
  const recorded = {};
  let deferred = false;
  const interaction = {
    customId,
    user: options.user || client.user,
    member: options.unauthorized ? { roles: { cache: { has: () => false } } } : { roles: { cache: { has: id => id === client.config.TEAM_ADMIN_ROLE_ID } } },
    guildId: options.guildId || GUILD_ID,
    channelId: options.channelId || CHANNEL_ID,
    message: options.messageId === null ? null : {
      id: options.messageId || PANEL_ID,
      author: { id: client.user.id },
    },
    token: 'test-interaction-webhook-token',
    fields: options.fields || { getTextInputValue: () => '' },
    values: options.values || [],
    inGuild: () => true,
    isButton: () => options.kind !== 'select' && options.kind !== 'modal',
    isStringSelectMenu: () => options.kind === 'select',
    isModalSubmit: () => options.kind === 'modal',
    get deferred() { return deferred; },
    replied: false,
    async reply(payload) { recorded.reply = payload; this.replied = true; },
    async deferReply() { deferred = true; },
    async followUp(payload) {
      recorded.followUp = payload;
      return { id: MANAGE_MESSAGE_ID, channelId: CHANNEL_ID, author: { id: client.user.id } };
    },
    async editReply(payload) { recorded.editReply = payload; },
    async update(payload) { recorded.update = payload; },
    async deferUpdate() { recorded.deferredUpdate = true; },
    async showModal(modal) { recorded.modal = modal.toJSON(); },
  };
  return { interaction, recorded };
}

async function createRequest(client, userId, username, amount) {
  return createSellRequest(client, {
    user: { id: userId, username, globalName: username },
    member: { displayName: username },
  }, amount);
}

async function openManager(client, owner = client.user, sessions = getMemberRequestManagementSessions()) {
  const panel = memberServicesPanel().toJSON();
  expect(panel.components.find(component => component.type === 1).components[2].label).toBe('Manage My Request');
  await saveMemberPanel(client, GUILD_ID, CHANNEL_ID, PANEL_ID);
  const { interaction, recorded } = makeInteraction(client, 'member:manage-requests', { messageId: PANEL_ID, user: owner });
  await memberHandler.action(client, interaction);
  const payload = recorded.followUp;
  expect(payload.flags & MessageFlags.IsComponentsV2).toBeTruthy();
  const menu = payload.components[0].toJSON().components.find(component => component.type === 1);
  const token = menu.components[0].custom_id.split(':')[2];
  const session = sessions.get(token);
  expect(session.messageId).toBe(MANAGE_MESSAGE_ID);
  return { token, session, panel: payload.components[0].toJSON() };
}

function managementInteraction(client, token, customId, options = {}) {
  return makeInteraction(client, customId, { ...options, messageId: MANAGE_MESSAGE_ID });
}

describe('Member Services request management', () => {
  beforeEach(() => getMemberRequestManagementSessions().clear());

  it('keeps the request selector within Discord option limits and paginates cleanly', () => {
    const requests = Array.from({ length: 26 }, (_, index) => ({
      id: `request-${index}`,
      userId: `1000000000000000${String(index).padStart(2, '0')}`,
      username: `Player ${index}`,
      amount: 100 + index,
      requestedAt: new Date(2026, 0, index + 1).toISOString(),
    }));
    const view = memberRequestManagementPanel(requests, 0, requests.length, new Map(), 'session-token').toJSON();
    const menu = view.components.flatMap(component => component.components || []).find(component => component.type === 3);
    expect(menu.options).toHaveLength(25);
    expect(view.components.map(component => component.components || []).flat().map(component => component.custom_id).filter(Boolean).length)
      .toBe(new Set(view.components.map(component => component.components || []).flat().map(component => component.custom_id).filter(Boolean)).size);
  });

  it('opens a member-only Components V2 request list and excludes every other member request', async () => {
    const client = makeClient();
    const owner = { id: '10000000000000002', username: 'PlayerOne', globalName: 'PlayerOne' };
    const { request } = await createRequest(client, owner.id, owner.username, 500);
    await createRequest(client, '10000000000000003', 'PlayerTwo', 700);
    const { token, panel } = await openManager(client, owner);
    const menu = panel.components.find(component => component.type === 1).components[0];
    expect(menu.options[0].value).toBe(request.id);
    expect(menu.options).toHaveLength(1);

    const { interaction, recorded } = managementInteraction(client, token, menu.custom_id, {
      kind: 'select', values: [request.id], user: owner,
    });
    await memberHandler.action(client, interaction);
    const updated = recorded.update.components[0].toJSON();
    expect(updated.components.some(component => component.type === 10 && component.content.includes('Requested amount: **500**'))).toBe(true);
    expect(updated.components.flatMap(component => component.components || []).map(button => button.label)).toContain('Edit Request');
  });

  it('edits the selected request in place and preserves its ID and user/team relationships', async () => {
    const client = makeClient();
    const owner = { id: '10000000000000002', username: 'PlayerOne', globalName: 'PlayerOne' };
    const { request } = await createRequest(client, owner.id, owner.username, 500);
    const { token, panel } = await openManager(client, owner);
    const menu = panel.components.find(component => component.type === 1).components[0];
    const select = managementInteraction(client, token, menu.custom_id, { kind: 'select', values: [request.id], user: owner });
    await memberHandler.action(client, select.interaction);
    const selectedPanel = select.recorded.update.components[0].toJSON();
    const editButton = selectedPanel.components.flatMap(component => component.components || []).find(button => button.custom_id.startsWith('member:manage-edit:'));
    const edit = managementInteraction(client, token, editButton.custom_id, { user: owner });
    await memberHandler.action(client, edit.interaction);
    expect(edit.recorded.modal.components[0].component.value).toBe('500');

    const webhookEdit = WebhookClient.prototype.editMessage;
    let refreshed;
    WebhookClient.prototype.editMessage = async (messageId, payload) => {
      refreshed = { messageId, payload };
      return { id: messageId, channelId: CHANNEL_ID, author: { id: client.user.id }, guildId: GUILD_ID };
    };
    try {
      const modal = managementInteraction(client, token, edit.recorded.modal.custom_id, {
        kind: 'modal', messageId: null, user: owner, fields: { getTextInputValue: () => '750' },
      });
      await memberHandler.action(client, modal.interaction);
      const saved = (await getState(client)).pending[0];
      expect(saved).toMatchObject({ id: request.id, userId: request.userId, teamNumber: null, amount: 750 });
      expect(refreshed.messageId).toBe(MANAGE_MESSAGE_ID);
      const refreshedText = refreshed.payload.components[0].toJSON().components.map(component => component.content || '').join('\n');
      expect(refreshedText).toContain('Requested amount: **750**');
      expect(modal.recorded.editReply.components[0].toJSON().components[0].content).toContain('Request Updated');
    } finally {
      WebhookClient.prototype.editMessage = webhookEdit;
    }
  });

  it('requires delete confirmation, supports cancellation, and deletes only the selected request', async () => {
    const client = makeClient();
    const first = await createRequest(client, '10000000000000002', 'PlayerOne', 500);
    const second = await createRequest(client, '10000000000000003', 'PlayerTwo', 700);
    const owner = { id: first.request.userId, username: 'PlayerOne', globalName: 'PlayerOne' };
    const { token, panel } = await openManager(client, owner);
    const menu = panel.components.find(component => component.type === 1).components[0];
    const select = managementInteraction(client, token, menu.custom_id, { kind: 'select', values: [first.request.id], user: owner });
    await memberHandler.action(client, select.interaction);
    const selectedPanel = select.recorded.update.components[0].toJSON();
    const deleteButton = selectedPanel.components.flatMap(component => component.components || []).find(button => button.custom_id.startsWith('member:manage-delete:'));

    const cancelFlow = managementInteraction(client, token, deleteButton.custom_id, { user: owner });
    await memberHandler.action(client, cancelFlow.interaction);
    const confirmation = cancelFlow.recorded.update.components[0].toJSON();
    expect(confirmation.components[0].content).toContain('Permanently delete');
    const cancelButton = confirmation.components.flatMap(component => component.components || []).find(button => button.label === 'Cancel');
    const cancel = managementInteraction(client, token, cancelButton.custom_id, { user: owner });
    await memberHandler.action(client, cancel.interaction);
    expect((await getState(client)).pending).toHaveLength(2);

    const deleteAgain = managementInteraction(client, token, deleteButton.custom_id, { user: owner });
    await memberHandler.action(client, deleteAgain.interaction);
    const confirmPayload = deleteAgain.recorded.update.components[0].toJSON();
    const confirmButton = confirmPayload.components.flatMap(component => component.components || []).find(button => button.label === 'Confirm Delete');
    const confirm = managementInteraction(client, token, confirmButton.custom_id, { user: owner });
    await memberHandler.action(client, confirm.interaction);
    expect((await getState(client)).pending.map(item => item.id)).toEqual([second.request.id]);
    expect(confirm.recorded.editReply.components[0].toJSON().components.map(component => component.content || '').join('\n')).toContain('Deleted the request');
  });

  it('allows members to open their own request and prevents another member from using that session', async () => {
    const client = makeClient();
    const owner = { id: '10000000000000002', username: 'PlayerOne', globalName: 'PlayerOne' };
    const { request } = await createRequest(client, owner.id, owner.username, 500);
    await createRequest(client, '10000000000000003', 'PlayerTwo', 700);
    await saveMemberPanel(client, GUILD_ID, CHANNEL_ID, PANEL_ID);
    const opened = makeInteraction(client, 'member:manage-requests', { messageId: PANEL_ID, user: owner });
    await memberHandler.action(client, opened.interaction);
    const menu = opened.recorded.followUp.components[0].toJSON().components.find(component => component.type === 1).components[0];
    const [token] = [...getMemberRequestManagementSessions().entries()].find(([, session]) => session.ownerId === owner.id);
    expect(menu.options.map(option => option.value)).toEqual([request.id]);

    const other = { id: '10000000000000003', username: 'PlayerTwo', globalName: 'PlayerTwo' };
    const denied = managementInteraction(client, token, menu.custom_id, { kind: 'select', values: [request.id], user: other });
    await memberHandler.action(client, denied.interaction);
    expect(denied.recorded.reply.flags & MessageFlags.Ephemeral).toBeTruthy();
    expect((await getState(client)).pending).toHaveLength(2);
  });
});
