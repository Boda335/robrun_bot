'use strict';

const { MessageFlags } = require('discord.js');
const { sendHouseNotification } = require('../src/core/houseRegistration');

describe('house registration notification', () => {
  it('sends a V2 notification only to the configured channel and owner mention', async () => {
    let payload;
    const channel = {
      id: '100000000000000001', guildId: '100000000000000002', isTextBased: () => true,
      permissionsFor: () => ({ has: () => true }),
      send: async value => { payload = value; return { id: 'message' }; },
    };
    const client = { config: { HOUSE_NOTIFICATION_CHANNEL_ID: channel.id }, channels: { fetch: vi.fn(async () => channel) } };
    const interaction = { guildId: channel.guildId, guild: { members: { me: {} } } };
    const house = { ownerId: '100000000000000003', district: 'North District', settlementName: 'Test Settlement', settlementNumber: 7, location: '12, 20', screenshot: null };
    await sendHouseNotification(client, interaction, house);
    expect(payload.flags).toBe(MessageFlags.IsComponentsV2);
    expect(payload.components[0].toJSON().components[0].content).toContain(`<@${house.ownerId}>`);
    expect(payload.components[0].toJSON().components[0].content).toContain('Test Settlement');
    expect(payload.components[0].toJSON().components[0].content).toContain('المنطقة | District');
    expect(payload.allowedMentions).toEqual({ parse: [], users: [house.ownerId], repliedUser: false });
  });
});
