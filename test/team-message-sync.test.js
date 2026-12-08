'use strict';

const { MessageFlags } = require('discord.js');
const { syncTeamMessage } = require('../src/core/teamMessages');

describe('persistent team information messages', () => {
  it('posts once, saves the message reference, and edits the same message with fresh team data', async () => {
    const team = {
      number: 1,
      name: 'Wolves',
      leaderId: '111111111111111111',
      members: ['222222222222222222'],
      money: 0,
      laundering: 0,
      penalties: 0,
      penaltyHistory: [],
      xp: 10,
      createdBy: '333333333333333333',
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      guildId: '444444444444444444',
    };
    const rows = new Map([['1', team]]);
    const table = {
      cacheService: { delete() {} },
      async get(key) { return rows.get(String(key)) || null; },
      async set(key, value) { rows.set(String(key), structuredClone(value)); return true; },
      async all() { return [...rows].map(([key, value]) => ({ key, value })); },
    };
    const messages = new Map();
    const channel = {
      id: '555555555555555555',
      guildId: team.guildId,
      isTextBased: () => true,
      permissionsFor: () => ({ has: () => true }),
      messages: { async fetch(id) { return messages.get(id) || null; } },
      send: vi.fn(async payload => {
        const message = {
          id: '666666666666666666',
          channelId: channel.id,
          guildId: channel.guildId,
          author: { id: '777777777777777777' },
          edit: vi.fn(async updated => Object.assign(message, updated)),
        };
        messages.set(message.id, message);
        message.payload = payload;
        return message;
      }),
    };
    const client = {
      db: { table: async () => table },
      config: { TEAM_INFO_CHANNEL_ID: channel.id },
      user: { id: '777777777777777777' },
      channels: { fetch: vi.fn(async () => channel) },
      table: () => table,
      logger: { warn: vi.fn() },
    };

    const first = await syncTeamMessage(client, 1);
    expect(first.payload.flags).toBe(MessageFlags.IsComponentsV2);
    expect(rows.get('1').messageRef).toEqual({ guildId: channel.guildId, channelId: channel.id, messageId: first.id });

    rows.get('1').money = 500;
    await table.set('1', rows.get('1'));
    const refreshed = await syncTeamMessage(client, 1);

    expect(refreshed.id).toBe(first.id);
    expect(refreshed.edit).toHaveBeenCalledOnce();
    expect(refreshed.edit.mock.calls[0][0].components[0].toJSON().components[0].content).toContain('Money:** 500');
    expect(channel.send).toHaveBeenCalledOnce();
  });
});
