'use strict';

const { MessageFlags } = require('discord.js');
const { publishHouseInformationMessage, syncAllHouseMessages } = require('../src/core/houseRegistration');

describe('house information message startup synchronization', () => {
  it('awaits an asynchronous houses table and persists the posted message reference', async () => {
    const ownerId = '111111111111111111';
    const channelId = '222222222222222222';
    const guildId = '333333333333333333';
    const rows = new Map([[ownerId, {
      ownerId,
      district: 'North',
      settlementName: 'Oak Town',
      settlementNumber: 7,
      location: 'Sector 4',
      screenshot: null,
      createdAt: new Date('2026-01-01T00:00:00Z'),
    }]]);
    const table = {
      async get(key) { return rows.get(String(key)) || null; },
      async set(key, value) { rows.set(String(key), structuredClone(value)); return true; },
      async all() { return [...rows].map(([key, value]) => ({ key, value })); },
    };
    const channel = {
      id: channelId,
      guildId,
      isTextBased: () => true,
      messages: { fetch: vi.fn() },
      send: vi.fn(async payload => ({
        id: '444444444444444444',
        author: { id: '555555555555555555' },
        payload,
        delete: vi.fn(),
      })),
    };
    const client = {
      db: { table: vi.fn(async () => table) },
      config: { HOUSE_INFO_CHANNEL_ID: channelId },
      user: { id: '555555555555555555' },
      channels: { fetch: vi.fn(async () => channel) },
      logger: { warn: vi.fn() },
    };

    const result = await syncAllHouseMessages(client);

    expect(result).toEqual({ synchronized: 1, failed: 0 });
    expect(client.db.table).toHaveBeenCalledWith('houses');
    expect(channel.send).toHaveBeenCalledOnce();
    expect(channel.send.mock.calls[0][0].flags).toBe(MessageFlags.IsComponentsV2);
    expect(rows.get(ownerId).messageRef).toEqual({ guildId, channelId, messageId: '444444444444444444' });
  });

  it('edits the saved bot-owned post on house updates instead of creating duplicates', async () => {
    const ownerId = '111111111111111111';
    const channelId = '222222222222222222';
    const guildId = '333333333333333333';
    const message = {
      id: '444444444444444444',
      author: { id: '555555555555555555' },
      edit: vi.fn(async payload => { message.payload = payload; }),
    };
    const house = {
      ownerId,
      district: 'North',
      settlementName: 'Oak Town',
      settlementNumber: 7,
      location: 'Sector 4',
      screenshot: null,
      messageRef: { guildId, channelId, messageId: message.id },
    };
    const rows = new Map([[ownerId, house]]);
    const table = {
      async get(key) { return rows.get(String(key)) || null; },
      async set(key, value) { rows.set(String(key), structuredClone(value)); return true; },
      async all() { return [...rows].map(([key, value]) => ({ key, value })); },
    };
    const channel = {
      id: channelId,
      guildId,
      isTextBased: () => true,
      messages: { fetch: vi.fn(async () => message) },
      send: vi.fn(),
    };
    const client = {
      db: { table: vi.fn(async () => table) },
      config: { HOUSE_INFO_CHANNEL_ID: channelId },
      user: { id: '555555555555555555' },
      channels: { fetch: vi.fn(async () => channel) },
      logger: { warn: vi.fn() },
    };
    rows.set(ownerId, { ...house, location: 'Sector 9' });

    const updated = await publishHouseInformationMessage(client, null, { ...house, location: 'Sector 9' });

    expect(updated).toBe(message);
    expect(channel.messages.fetch).toHaveBeenCalledWith(message.id);
    expect(message.edit).toHaveBeenCalledOnce();
    expect(channel.send).not.toHaveBeenCalled();
    expect(rows.get(ownerId)).toMatchObject({ location: 'Sector 9', messageRef: house.messageRef });
  });
});
