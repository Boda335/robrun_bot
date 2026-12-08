'use strict';

const { ContainerBuilder, MessageFlags, TextDisplayBuilder } = require('discord.js');
const { formatAmount } = require('./formatters');
const { getTable } = require('./databaseTables');

const notificationsInFlight = new Map();

function penaltyNotificationView(team, penalty) {
  return new ContainerBuilder().setAccentColor(0xe74c3c)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(
      `# New Team Penalty\n\n` +
      `**Team:** #${team.number} ${team.name}\n` +
      `**Team Leader:** <@${team.leaderId}>\n` +
      `**Violation:** ${penalty.description}\n` +
      `**Fine:** ${formatAmount(penalty.fineAmount)}\n` +
      '**Status:** Unpaid\n\n' +
      'Please contact the administration if you have questions about this penalty.'
    ));
}

async function notifyTeamLeaderOfPenalty(client, team, penalty) {
  if (!team?.leaderId || !penalty?.id) throw new Error('Penalty notification is missing its team or penalty reference.');
  const inFlight = notificationsInFlight.get(penalty.id);
  if (inFlight) return inFlight;
  const task = (async () => {
    const table = await getTable(client, 'teams');
    table.cacheService?.delete(String(team.number));
    const latest = await table.get(String(team.number));
    const existingPenalty = latest?.penaltyHistory?.find(item => item.id === penalty.id);
    if (existingPenalty?.notificationMessageRef) return null;
    if (!latest || !existingPenalty || existingPenalty.status !== 'UNPAID') throw new Error('The penalty is no longer active.');
    const channelId = String(client.config?.PENALTY_NOTIFICATION_CHANNEL_ID || client.config?.TEAM_INFO_CHANNEL_ID || '').trim();
    if (!/^\d{15,25}$/.test(channelId)) throw new Error('Set PENALTY_NOTIFICATION_CHANNEL_ID or TEAM_INFO_CHANNEL_ID.');
    const channel = await client.channels.fetch(channelId);
    if (!channel?.isTextBased?.() || typeof channel.send !== 'function' || ((latest.guildId || latest.messageRef?.guildId) && channel.guildId !== (latest.guildId || latest.messageRef.guildId))) {
      throw new Error('The configured penalty notification channel is unavailable in the team server.');
    }
    const message = await channel.send({
      components: [penaltyNotificationView(team, penalty)],
      flags: MessageFlags.IsComponentsV2,
      allowedMentions: { parse: [], users: [team.leaderId], repliedUser: false },
    });
    const current = await table.get(String(team.number));
    if (current) {
      const records = Array.isArray(current.penaltyHistory) ? current.penaltyHistory : [];
      const record = records.find(item => item.id === penalty.id);
      // if (record) {
      //   record.notificationMessageRef = { guildId: channel.guildId, channelId: channel.id, messageId: message.id };
      //   const saved = await table.set(String(team.number), current);
      //   if (!saved) client.logger?.warn?.(`Penalty notification was sent but its reference could not be saved (team=${team.number}, penalty=${penalty.id}).`);
      // }
    }
    return message;
  })();
  notificationsInFlight.set(penalty.id, task);
  try { return await task; }
  finally { notificationsInFlight.delete(penalty.id); }
}

module.exports = { notifyTeamLeaderOfPenalty, penaltyNotificationView };
