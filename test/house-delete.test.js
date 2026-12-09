'use strict';

const { MessageFlags } = require('discord.js');
const houseDelete = require('../src/ComponentsAction/public/house_delete');
const { deleteRegisteredHouse, getHouseDeleteSessions, houseRevision } = require('../src/core/houseManagement');
const houseSubmit = require('../src/ComponentsAction/public/house_submit');

const OWNER_ID = '111111111111111111';
const OTHER_ID = '222222222222222222';
const BOT_ID = '333333333333333333';
const GUILD_ID = '444444444444444444';
const CHANNEL_ID = '555555555555555555';
const PANEL_ID = '666666666666666666';
const MANAGER_ID = '777777777777777777';

function makeClient(options = {}) {
  const rows = new Map(options.house ? [[options.house.ownerId, structuredClone(options.house)]] : []);
  const cacheDelete = vi.fn();
  const table = {
    cacheService: { delete: cacheDelete },
    async get(key) { return rows.has(key) ? structuredClone(rows.get(key)) : undefined; },
    async set(key, value) { rows.set(key, structuredClone(value)); return true; },
    async delete(key) { return rows.delete(key); },
    async all() { return [...rows].map(([key, value]) => ({ key, value: structuredClone(value) })); },
  };
  const deletedMessage = vi.fn(async () => {});
  const publicMessage = { author: { id: BOT_ID }, delete: deletedMessage };
  const channel = {
    guildId: GUILD_ID,
    messages: { fetch: options.fetchMessage || vi.fn(async () => publicMessage) },
  };
  const client = {
    user: { id: BOT_ID },
    config: { TEAM_ADMIN_ROLE_ID: '888888888888888888' },
    db: { driver: { constructor: { name: 'MemoryDriver' } }, options: {}, table: async () => table },
    channels: { fetch: vi.fn(async () => channel) },
    logger: { info() {}, warn: vi.fn(), error: vi.fn() },
  };
  return { client, rows, table, cacheDelete, deletedMessage, channel };
}

function house(ownerId = OWNER_ID) {
  return {
    ownerId,
    district: 'North District',
    settlementName: 'Cedar Settlement',
    settlementNumber: 12,
    location: 'Sector 4, Lot 8',
    screenshot: null,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    messageRef: { guildId: GUILD_ID, channelId: CHANNEL_ID, messageId: '999999999999999999' },
  };
}

function makeInteraction(client, customId, options = {}) {
  const recorded = {};
  let deferred = false;
  const originalPanel = {
    id: PANEL_ID,
    author: { id: BOT_ID },
    flags: { bitfield: MessageFlags.IsComponentsV2 },
    components: [{ components: [{ customId: 'house_register' }, { customId: 'house_edit' }, { customId: 'house_delete' }] }],
  };
  const managerMessage = { id: MANAGER_ID, author: { id: BOT_ID } };
  const interaction = {
    id: 'interaction-id',
    customId,
    user: { id: options.userId || OWNER_ID },
    member: { roles: { cache: { has: role => options.admin === true && role === client.config.TEAM_ADMIN_ROLE_ID } } },
    guildId: GUILD_ID,
    channelId: CHANNEL_ID,
    message: options.panel ? originalPanel : managerMessage,
    inGuild: () => true,
    isButton: () => true,
    async reply(payload) { recorded.reply = payload; },
    async deferReply(payload) { recorded.deferReply = payload; deferred = true; },
    async editReply(payload) { recorded.editReply = payload; },
    async deferUpdate() { recorded.deferUpdate = true; },
    async update(payload) { recorded.update = payload; },
    async followUp(payload) {
      recorded.followUp = payload;
      return { id: MANAGER_ID, channelId: CHANNEL_ID, author: { id: BOT_ID } };
    },
    get deferred() { return deferred; },
    replied: false,
  };
  return { interaction, recorded };
}

async function openDeleteConfirmation(client, userId = OWNER_ID, options = {}) {
  const start = makeInteraction(client, 'house_delete', { panel: true, userId, ...options });
  await houseDelete.action(client, start.interaction);
  return { ...start, token: start.recorded.followUp?.components?.[0]?.toJSON().components[1]?.components?.[0]?.custom_id?.split(':')[2] };
}

describe('owner-authorized House deletion', () => {
  beforeEach(() => getHouseDeleteSessions().clear());

  it('shows the owner their details and requires explicit confirmation; cancel preserves everything', async () => {
    const { client, rows, deletedMessage } = makeClient({ house: house() });
    const opened = await openDeleteConfirmation(client);
    const confirmation = opened.recorded.followUp.components[0].toJSON();
    const text = confirmation.components.find(component => component.type === 10).content;
    expect(opened.recorded.followUp.flags & MessageFlags.IsComponentsV2).toBeTruthy();
    expect(text).toContain(`<@${OWNER_ID}>`);
    expect(text).toContain('North District');
    expect(text).toContain('Cedar Settlement');
    expect(text).toContain('12');
    expect(text).toContain('cannot be undone');
    const [token, session] = [...getHouseDeleteSessions().entries()][0];
    expect(session.ownerId).toBe(OWNER_ID);

    const cancel = makeInteraction(client, `house_delete:cancel:${token}`);
    await houseDelete.action(client, cancel.interaction);
    expect(cancel.recorded.update.flags & MessageFlags.IsComponentsV2).toBeTruthy();
    expect(rows.has(OWNER_ID)).toBe(true);
    expect(deletedMessage).not.toHaveBeenCalled();
    expect(getHouseDeleteSessions().has(token)).toBe(false);
  });

  it('lets an ordinary registered owner open and confirm deletion without an admin role', async () => {
    const { client, rows, cacheDelete, deletedMessage } = makeClient({ house: house() });
    const opened = await openDeleteConfirmation(client, OWNER_ID);
    const token = opened.token;
    expect(token).toBeTruthy();

    const confirm = makeInteraction(client, `house_delete:confirm:${token}`, { userId: OWNER_ID });
    await houseDelete.action(client, confirm.interaction);
    expect(rows.has(OWNER_ID)).toBe(false);
    expect(deletedMessage).toHaveBeenCalledOnce();
    expect(cacheDelete).toHaveBeenCalledWith(OWNER_ID);
    expect(confirm.recorded.editReply.flags & MessageFlags.IsComponentsV2).toBeTruthy();
    expect(confirm.recorded.editReply.components[0].toJSON().components[0].content).toContain('House Deleted');
    const replay = makeInteraction(client, `house_delete:confirm:${token}`, { userId: OWNER_ID });
    await houseDelete.action(client, replay.interaction);
    expect(rows.has(OWNER_ID)).toBe(false);
    expect(deletedMessage).toHaveBeenCalledOnce();
    expect(replay.recorded.reply.flags & MessageFlags.Ephemeral).toBeTruthy();
  });

  it('does not let an unrelated user or administrator delete another owner’s house', async () => {
    const { client, rows } = makeClient({ house: house() });
    const ownerPanel = await openDeleteConfirmation(client, OWNER_ID);
    const token = ownerPanel.token;
    const unauthorizedConfirm = makeInteraction(client, `house_delete:confirm:${token}`, { userId: OTHER_ID });
    await houseDelete.action(client, unauthorizedConfirm.interaction);
    expect(unauthorizedConfirm.recorded.reply.flags & MessageFlags.Ephemeral).toBeTruthy();
    expect(rows.has(OWNER_ID)).toBe(true);

    const adminWithoutHouse = await openDeleteConfirmation(client, OTHER_ID, { admin: true });
    expect(adminWithoutHouse.recorded.reply.flags & MessageFlags.IsComponentsV2).toBeTruthy();
    expect(rows.has(OWNER_ID)).toBe(true);
  });

  it('shows an appropriate response if the clicking user has no registered house', async () => {
    const { client } = makeClient();
    const result = await openDeleteConfirmation(client, OWNER_ID);
    expect(result.recorded.reply.flags & MessageFlags.IsComponentsV2).toBeTruthy();
    expect(result.recorded.reply.components[0].toJSON().components[0].content).toContain('You do not have a registered house');
  });

  it('rejects expired confirmations and prevents replay after a completed deletion', async () => {
    const { client, rows } = makeClient({ house: house() });
    const opened = await openDeleteConfirmation(client);
    const token = opened.token;
    getHouseDeleteSessions().get(token).expiresAt = Date.now() - 1;
    const expired = makeInteraction(client, `house_delete:confirm:${token}`);
    await houseDelete.action(client, expired.interaction);
    expect(rows.has(OWNER_ID)).toBe(true);
    expect(expired.recorded.reply.flags & MessageFlags.Ephemeral).toBeTruthy();

    getHouseDeleteSessions().delete(token);
    const replay = makeInteraction(client, `house_delete:confirm:${token}`);
    await houseDelete.action(client, replay.interaction);
    expect(rows.has(OWNER_ID)).toBe(true);
    expect(replay.recorded.reply.flags & MessageFlags.Ephemeral).toBeTruthy();
  });

  it('does not treat an already missing public message as a database deletion failure', async () => {
    const missing = Object.assign(new Error('Unknown Message'), { code: 10008 });
    const { client, rows } = makeClient({ house: house(), fetchMessage: vi.fn(async () => { throw missing; }) });
    const result = await deleteRegisteredHouse(client, OWNER_ID, houseRevision(house()));
    expect(rows.has(OWNER_ID)).toBe(false);
    expect(result.messageCleanup).toMatchObject({ skipped: true, deleted: false });
  });

  it('continues deleting the record when the configured house channel no longer exists', async () => {
    const missingChannel = Object.assign(new Error('Unknown Channel'), { code: 10003 });
    const { client, rows } = makeClient({ house: house() });
    client.channels.fetch = vi.fn(async () => { throw missingChannel; });
    const result = await deleteRegisteredHouse(client, OWNER_ID, houseRevision(house()));
    expect(rows.has(OWNER_ID)).toBe(false);
    expect(result.messageCleanup).toMatchObject({ skipped: true, deleted: false });
  });

  it('rejects deletion if the house disappeared before confirmation', async () => {
    const { client, rows, deletedMessage } = makeClient({ house: house() });
    const opened = await openDeleteConfirmation(client);
    rows.delete(OWNER_ID);
    const confirm = makeInteraction(client, `house_delete:confirm:${opened.token}`);
    await houseDelete.action(client, confirm.interaction);
    expect(confirm.recorded.editReply.flags & MessageFlags.IsComponentsV2).toBeTruthy();
    expect(confirm.recorded.editReply.components[0].toJSON().components[0].content).toContain('House Not Deleted');
    expect(rows.has(OWNER_ID)).toBe(false);
    expect(deletedMessage).not.toHaveBeenCalled();
  });

  it('registers the house record and public message in the configured house channel, separate from Member Services', async () => {
    const records = new Map();
    const table = {
      cacheService: { delete() {} },
      async get(key) { return records.get(key); },
      async has(key) { return records.has(key); },
      async set(key, value) { records.set(key, value); return true; },
      async all() { return [...records].map(([key, value]) => ({ key, value })); },
    };
    const posted = vi.fn(async () => ({ id: '999999999999999998', author: { id: BOT_ID } }));
    const houseChannel = { id: CHANNEL_ID, guildId: GUILD_ID, isTextBased: () => true, send: posted };
    const client = {
      user: { id: BOT_ID },
      config: { HOUSE_NOTIFICATION_CHANNEL_ID: CHANNEL_ID, MEMBER_SERVICES_CHANNEL_ID: '101010101010101010' },
      db: { driver: { constructor: { name: 'MemoryDriver' } }, table: async () => table },
      channels: { fetch: vi.fn(async id => id === CHANNEL_ID ? houseChannel : null) },
      logger: { warn() {}, error() {} },
    };
    const interaction = {
      user: { id: OWNER_ID },
      guildId: GUILD_ID,
      deferReply: async () => {},
      editReply: async () => {},
      fields: {
        getTextInputValue: id => ({ house_district: 'West', house_settlement_name: 'Cedar', house_settlement_number: '9', house_location: 'Sector 3' })[id],
        getUploadedFiles: () => null,
      },
    };

    await houseSubmit.action(client, interaction);
    expect(records.get(OWNER_ID)).toMatchObject({
      ownerId: OWNER_ID, district: 'West', settlementName: 'Cedar', settlementNumber: 9, location: 'Sector 3', screenshot: null,
      messageRef: { guildId: GUILD_ID, channelId: CHANNEL_ID, messageId: '999999999999999998' },
    });
    expect(posted).toHaveBeenCalledOnce();
    expect(client.channels.fetch).toHaveBeenCalledWith(CHANNEL_ID);
    expect(client.channels.fetch).not.toHaveBeenCalledWith(client.config.MEMBER_SERVICES_CHANNEL_ID);
  });

  it('deletes houses through the shared async resolver and conditional MongoDB delete', async () => {
    const original = house();
    let document = { key: OWNER_ID, value: structuredClone(original) };
    const cacheDelete = vi.fn();
    const collection = {
      async createIndex() {},
      async findOne(filter) { return document?.key === filter.key ? structuredClone(document) : null; },
      async deleteOne(filter) {
        if (!document || document.key !== filter.key || JSON.stringify(document.value) !== JSON.stringify(filter.value)) return { deletedCount: 0 };
        document = null;
        return { deletedCount: 1 };
      },
    };
    const driver = { constructor: { name: 'MongoDBDriver' }, db: { collection: () => collection } };
    const client = {
      db: {
        driver,
        options: {},
        async table() {
          return {
            cacheService: { delete: cacheDelete },
            async get(key) { return document?.key === key ? structuredClone(document.value) : undefined; },
            async set() { return true; },
            async all() { return document ? [{ key: document.key, value: structuredClone(document.value) }] : []; },
          };
        },
      },
      channels: { fetch: async () => { throw Object.assign(new Error('Unknown Channel'), { code: 10003 }); } },
      logger: { warn() {} },
    };
    const result = await deleteRegisteredHouse(client, OWNER_ID, houseRevision(original));
    expect(document).toBeNull();
    expect(result.house.ownerId).toBe(OWNER_ID);
    expect(cacheDelete).toHaveBeenCalledWith(OWNER_ID);
  });
});
