'use strict';

const { ContainerBuilder, MessageFlags, TextDisplayBuilder } = require('discord.js');
const { formatAmount } = require('./formatters');

const queues = new WeakMap();

function teamMessageView(team) {
  const penalties = (team.penaltyHistory || []).filter(item => item.status === 'UNPAID');
  const active = penalties.length
    ? penalties.slice(-12).map(item => `- ${String(item.description).slice(0, 180)} — ${formatAmount(item.fineAmount)} (Unpaid)`).join('\n') + (penalties.length > 12 ? `\n- And ${penalties.length - 12} more unpaid penalties` : '')
    : 'None';
  const members = team.members?.length ? team.members.map(id => `<@${id}>`).join(', ') : 'None';
  return new ContainerBuilder().setAccentColor(0x5865f2)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent([
      `# Team #${team.number} — ${team.name}`,
      `**Leader:** <@${team.leaderId}>`,
      `**Members:** ${members}`,
      `**XP:** ${formatAmount(team.xp)}`,
      `**Money:** ${formatAmount(team.money)}`,
      `**Laundering:** ${formatAmount(team.laundering)}`,
      `**Unpaid fines:** ${formatAmount(team.penalties)}`,
      `**Active penalties:**\n${active}`,
    ].join('\n\n')));
}

function updateQueue(client, teamNumber, task) {
  let perDatabase = queues.get(client.db);
  if (!perDatabase) queues.set(client.db, (perDatabase = new Map()));
  const key = String(teamNumber);
  const previous = perDatabase.get(key) || Promise.resolve();
  const next = previous.catch(() => {}).then(task);
  perDatabase.set(key, next);
  return next.finally(() => {
    if (perDatabase.get(key) === next) perDatabase.delete(key);
  });
}

async function syncTeamMessage(client, teamNumber) {
  return updateQueue(client, teamNumber, async () => {
    const table = client.table('teams');
    table.cacheService?.delete(String(teamNumber));
    const team = await table.get(String(teamNumber));
    if (!team) return null;

    const channelId = String(client.config?.TEAM_INFO_CHANNEL_ID || '').trim();
    if (!/^\d{15,25}$/.test(channelId)) throw new Error('TEAM_INFO_CHANNEL_ID is not configured.');
    const channel = await client.channels.fetch(channelId);
    if (!channel?.isTextBased?.() || typeof channel.send !== 'function') throw new Error('The team information channel is unavailable.');
    const expectedGuild = team.guildId || team.messageRef?.guildId;
    if (expectedGuild && channel.guildId !== expectedGuild) throw new Error('The configured team channel does not match the stored team guild.');
    const permissions = channel.permissionsFor?.(client.user);
    if (permissions && !permissions.has(['ViewChannel', 'SendMessages'])) throw new Error('The bot cannot view and send messages in the team information channel.');

    const payload = { components: [teamMessageView(team)], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [], users: [team.leaderId, ...(team.members || [])], repliedUser: false } };
    let oldMessage = null;
    const ref = team.messageRef;
    if (ref?.channelId && /^\d{15,25}$/.test(String(ref.messageId || ''))) {
      if (ref.channelId === channelId) {
        oldMessage = await channel.messages.fetch(ref.messageId).catch(error => {
          if (error?.code === 10008 || error?.code === 10003) return null;
          throw error;
        });
        if (oldMessage && oldMessage.author?.id !== client.user.id) throw new Error('The stored team message is not owned by this bot.');
      } else {
        const oldChannel = await client.channels.fetch(ref.channelId).catch(error => {
          if (error?.code === 10003) return null;
          throw error;
        });
        if (oldChannel?.messages) {
          const previous = await oldChannel.messages.fetch(ref.messageId).catch(error => {
            if (error?.code === 10008 || error?.code === 10003) return null;
            throw error;
          });
          if (previous) {
            if (previous.author?.id !== client.user.id) throw new Error('The stored team message is not owned by this bot.');
            await previous.delete();
          }
        }
      }
    }

    let message;
    if (oldMessage) {
      try {
        message = await oldMessage.edit(payload);
      } catch (error) {
        if (error?.code !== 10008 && error?.code !== 10003) throw error;
      }
    }
    if (!message) {
      message = await channel.send(payload);
      const current = await table.get(String(teamNumber));
      if (!current) {
        await message.delete().catch(() => {});
        return null;
      }
      const saved = await table.set(String(teamNumber), {
        ...current,
        messageRef: { guildId: channel.guildId, channelId, messageId: message.id },
      });
      if (!saved) {
        await message.delete().catch(() => {});
        throw new Error('Team message was posted, but its reference could not be saved.');
      }
    }
    return message;
  });
}

async function syncAllTeamMessages(client) {
  const table = client.table('teams');
  const rows = await table.all('array');
  const results = await Promise.allSettled(rows.map(row => syncTeamMessage(client, row.value?.number ?? row.key)));
  const failed = results.filter(result => result.status === 'rejected');
  for (const result of failed) client.logger.warn('Could not synchronize a team information message:', result.reason);
  return { synchronized: results.length - failed.length, failed: failed.length };
}

module.exports = { syncAllTeamMessages, syncTeamMessage, teamMessageView };
