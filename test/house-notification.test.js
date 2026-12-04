'use strict';

const { MessageFlags } = require('discord.js');
const { sendHouseNotification } = require('../src/core/houseRegistration');

describe('house registration notification', () => {
  it('sends a V2 notification only to the configured channel and owner mention', async () => {
    let payload;
    const channel = {
      id: '100000000000000001', guildId: '100000000000000002', isTextBased: () => true,
      permissionsFor: () => ({ has: () => true }),
      messages: { fetch: async () => null },
      send: async value => { payload = value; return { id: '100000000000000004', channelId: channel.id, guildId: channel.guildId, delete: async () => {} }; },
    };
    const table = {
      async get() { return house; },
      async set(_key, value) { Object.assign(house, value); return true; },
    };
    const client = { config: { HOUSE_NOTIFICATION_CHANNEL_ID: channel.id }, user: { id: '100000000000000005' }, channels: { fetch: vi.fn(async () => channel) }, table: () => table };
    const interaction = { guildId: channel.guildId, guild: { members: { me: {} } } };
    const house = { ownerId: '100000000000000003', district: 'المنطقة', settlementName: 'السيتلمنت', settlementNumber: 7, location: '12, 20', screenshot: null };
    await sendHouseNotification(client, interaction, house);
    expect(payload.flags).toBe(MessageFlags.IsComponentsV2);
    expect(payload.components[0].toJSON().components[0].content).toContain(`<@${house.ownerId}>`);
    expect(payload.components[0].toJSON().components[0].content).toContain('السيتلمنت');
    expect(payload.allowedMentions).toEqual({ parse: [], users: [house.ownerId], repliedUser: false });
    expect(house.messageRef).toEqual({ guildId: channel.guildId, channelId: channel.id, messageId: '100000000000000004' });
  });
});
