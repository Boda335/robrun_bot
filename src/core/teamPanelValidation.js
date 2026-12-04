'use strict';

function validateTeamPanelMessage(message, context, botUserId) {
  const checks = {
    id: message?.id === context.messageId,
    channel: !message?.channelId || message.channelId === context.channelId,
    guild: !message?.guildId || message.guildId === context.guildId,
    author: message?.author?.id === botUserId,
  };
  return { valid: Object.values(checks).every(Boolean), checks };
}

module.exports = { validateTeamPanelMessage };
