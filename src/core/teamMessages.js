'use strict';

const { ContainerBuilder, MessageFlags, TextDisplayBuilder } = require('discord.js');
const { getTable } = require('./databaseTables');

const TEAM_TABLE = 'teams';
const CLEANUP_TABLE = 'teamMessageCleanup';
const syncQueues = new WeakMap();

function messageView(team) {
  const members = team.members?.length ? team.members.map(id => `<@${id}>`).join(', ') : 'None';
  const penalties = (team.penaltyHistory || []).slice(-10).reverse();
  const penaltyLines = penalties.length
    ? penalties.map(item => `• ${String(item.description || 'Penalty').slice(0, 200)}`).join('\n')
    : 'None recorded';
  const text = [
    `# Team #${team.number} — ${team.name}`,
    `**Leader:** <@${team.leaderId}>`,
    `**Members:** ${members}`,
    `**Money:** ${team.money || 0}`,
    `**Laundering:** ${team.laundering || 0}`,
    `**Unpaid penalties:** ${team.penalties || 0}`,
    `**Penalty history:**\n${penaltyLines}`,
    `**XP:** ${team.xp || 0}`,
  ].join('\n\n');
  return new ContainerBuilder().setAccentColor(0x5865f2)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(text.slice(0, 3900)));
}

function queueFor(client, teamNumber, callback) {
  const db = client.db;
  let queues = syncQueues.get(db);
  if (!queues) syncQueues.set(db, (queues = new Map()));
  const key = String(teamNumber);
  const previous = queues.get(key) || Promise.resolve();
  const next = previous.catch(() => {}).then(callback);
  queues.set(key, next);
  return next.finally(() => { if (queues.get(key) === next) queues.delete(key); });
}

function missingDiscordResource(error) {
  return [10003, 10008].includes(Number(error?.code));
}

async function fetchSavedMessage(client, ref) {
  if (!ref?.channelId || !ref?.messageId) return null;
  const channel = await client.channels.fetch(ref.channelId).catch(error => {
    if (missingDiscordResource(error)) return null;
    throw error;
  });
  if (!channel?.messages?.fetch) return null;
  const message = await channel.messages.fetch(ref.messageId).catch(error => {
    if (missingDiscordResource(error)) return null;
    throw error;
  });
  return { channel, message };
}

async function deleteSavedMessage(client, ref) {
  if (!ref?.channelId || !ref?.messageId) return;
  const found = await fetchSavedMessage(client, ref);
  if (!found?.message) return;
  if (found.message.author?.id !== client.user.id) throw new Error('Stored team message is not authored by this bot.');
  await found.message.delete().catch(error => {
    if (!missingDiscordResource(error)) throw error;
  });
}

async function syncTeamMessage(client, teamNumber) {
  return queueFor(client, teamNumber, async () => {
    const table = await getTable(client, TEAM_TABLE);
    table.cacheService?.delete(String(teamNumber));
    const team = await table.get(String(teamNumber));
    if (!team) return null;
    const channelId = String(client.config?.TEAM_INFO_CHANNEL_ID || '').trim();
    if (!/^\d{15,25}$/.test(channelId)) throw new Error('TEAM_INFO_CHANNEL_ID is not configured.');
    const channel = await client.channels.fetch(channelId);
    if (!channel?.isTextBased?.() || !channel.messages || typeof channel.send !== 'function') throw new Error('The configured team information channel is unavailable.');
    const expectedGuildId = team.guildId || team.messageRef?.guildId;
    if (expectedGuildId && channel.guildId !== expectedGuildId) throw new Error('The team information channel is in a different server.');
    const permissions = channel.permissionsFor?.(client.user);
    if (permissions && !permissions.has(['ViewChannel', 'SendMessages'])) throw new Error('The bot cannot view and send messages in the team information channel.');

    const payload = {
      components: [messageView(team)],
      flags: MessageFlags.IsComponentsV2,
      allowedMentions: { parse: [], users: [team.leaderId, ...(team.members || [])], repliedUser: false },
    };
    let existing = null;
    const ref = team.messageRef;
    if (ref?.channelId === channel.id && ref.messageId) {
      const fetched = await fetchSavedMessage(client, ref);
      existing = fetched?.message || null;
      if (existing && existing.author?.id !== client.user.id) throw new Error('Stored team message is not authored by this bot.');
    } else if (ref?.channelId && ref.messageId) {
      // Remove the previous post if configuration moved. If fetching or
      // deleting fails unexpectedly, stop before posting a duplicate.
      await deleteSavedMessage(client, ref);
    }

    if (existing) {
      try {
        return await existing.edit(payload);
      } catch (error) {
        if (!missingDiscordResource(error)) throw error;
      }
    }

    const posted = await channel.send(payload);
    table.cacheService?.delete(String(teamNumber));
    const latest = await table.get(String(teamNumber));
    if (!latest) {
      await posted.delete().catch(() => {});
      return null;
    }
    const saved = await table.set(String(teamNumber), {
      ...latest,
      ...(channel.guildId ? { guildId: channel.guildId } : {}),
      messageRef: { guildId: channel.guildId, channelId: channel.id, messageId: posted.id },
    });
    if (!saved) {
      await posted.delete().catch(() => {});
      throw new Error('Team message was posted, but its reference could not be saved.');
    }
    return posted;
  });
}

async function cleanupDeletedTeamMessage(client, teamNumber, ref) {
  const cleanup = await getTable(client, CLEANUP_TABLE);
  const key = String(teamNumber);
  try {
    await deleteSavedMessage(client, ref);
    await cleanup.delete(key);
    return true;
  } catch (error) {
    client.logger?.error?.(`Could not remove public information message for deleted team #${teamNumber}:`, error);
    return false;
  }
}

async function syncAllTeamMessages(client) {
  const teams = await getTable(client, TEAM_TABLE);
  const cleanup = await getTable(client, CLEANUP_TABLE);
  const pending = await cleanup.all('array');
  let cleaned = 0;
  for (const row of pending) {
    const key = String(row.key);
    const teamTable = await getTable(client, TEAM_TABLE);
    teamTable.cacheService?.delete(key);
    if (await teamTable.get(key)) {
      await cleanup.delete(key);
      continue;
    }
    if (await cleanupDeletedTeamMessage(client, key, row.value?.messageRef)) cleaned++;
  }

  const rows = await teams.all('array');
  const results = await Promise.allSettled(rows.map(row => syncTeamMessage(client, row.value?.number ?? row.key)));
  const failed = results.filter(result => result.status === 'rejected');
  for (const result of failed) client.logger?.error?.('Could not synchronize a public team message:', result.reason);
  return { synchronized: results.length - failed.length, cleaned, failed: failed.length };
}

module.exports = { cleanupDeletedTeamMessage, messageView, syncAllTeamMessages, syncTeamMessage };
