const { MessageFlags, MessageFlagsBitField } = require('discord.js');
const { validateTeamPanelMessage } = require('../src/core/teamPanelValidation');

const context = {
  messageId: '111111111111111111',
  channelId: '222222222222222222',
  guildId: '333333333333333333',
};

function makeMessage(overrides = {}) {
  return {
    id: context.messageId,
    channelId: context.channelId,
    guildId: context.guildId,
    author: { id: '444444444444444444' },
    flags: new MessageFlagsBitField(MessageFlags.Ephemeral | MessageFlags.IsComponentsV2),
    ...overrides,
  };
}

describe('team modal panel verification', () => {
  it('accepts the webhook-fetched panel when Discord omits channel, guild, and message flags', () => {
    const result = validateTeamPanelMessage(makeMessage({
      channelId: undefined,
      guildId: undefined,
      flags: new MessageFlagsBitField(0),
    }), context, '444444444444444444');
    expect(result.valid).toBe(true);
  });

  it('rejects a present but mismatched channel or guild', () => {
    expect(validateTeamPanelMessage(makeMessage({ channelId: '555555555555555555' }), context, '444444444444444444').valid).toBe(false);
    expect(validateTeamPanelMessage(makeMessage({ guildId: '555555555555555555' }), context, '444444444444444444').valid).toBe(false);
  });

  it('continues to verify message ID and bot authorship', () => {
    expect(validateTeamPanelMessage(makeMessage({ id: '555555555555555555' }), context, '444444444444444444').valid).toBe(false);
    expect(validateTeamPanelMessage(makeMessage({ author: { id: '555555555555555555' } }), context, '444444444444444444').valid).toBe(false);
  });
});
