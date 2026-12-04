'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { GoodDB } = require('good.db');
const { ROOT_DIR } = require('./paths');
const { withTeamWriteLock, listTeams } = require('./teamManagement');
const { parseAmount } = require('./formatters');

const tablesByDb = new WeakMap();

async function getTable(client, name) {
  let cache = tablesByDb.get(client.db);
  if (!cache) tablesByDb.set(client.db, (cache = new Map()));
  if (cache.has(name)) return cache.get(name);
  const promise = Promise.resolve().then(() => client.db.table(name)).catch(error => {
    const exists = error?.code === 48 || /NamespaceExists|already exists/i.test(error?.message || '');
    if (client.db.driver?.constructor?.name === 'MongoDBDriver' && exists) {
      return new GoodDB(client.db.driver, { ...client.db.options, table: name });
    }
    throw error;
  });
  cache.set(name, promise);
  try { return await promise; } catch (error) { cache.delete(name); throw error; }
}

async function getState(client) {
  const table = await getTable(client, 'selling');
  table.cacheService?.delete('state');
  const state = await table.get('state');
  if (!state || typeof state !== 'object') return { pending: [], sessions: [] };
  return {
    pending: Array.isArray(state.pending) ? state.pending : [],
    sessions: Array.isArray(state.sessions) ? state.sessions : [],
  };
}

async function saveState(client, state) {
  const table = await getTable(client, 'selling');
  const saved = await table.set('state', state);
  table.cacheService?.delete('state');
  if (!saved) throw new Error('The selling queue could not be saved.');
}

function getPendingPanelSessions() {
  if (!globalThis.__memberServicesPanelSessions) globalThis.__memberServicesPanelSessions = new Map();
  return globalThis.__memberServicesPanelSessions;
}

function getPendingPanelSession(sessionId) {
  if (!sessionId) return null;
  for (const session of getPendingPanelSessions().values()) {
    if (session.id === sessionId) return session;
  }
  return null;
}

function getSellModalContexts() {
  if (!globalThis.__memberServicesSellContexts) globalThis.__memberServicesSellContexts = new Map();
  return globalThis.__memberServicesSellContexts;
}

async function saveMemberPanel(client, guildId, channelId, messageId) {
  const table = await getTable(client, 'memberServiceSettings');
  const value = { guildId, channelId, messageId, updatedAt: new Date().toISOString() };
  const saved = await table.set('panel', value);
  if (!saved) throw new Error('The Member Services panel reference could not be saved.');
  return value;
}

async function getMemberPanel(client) {
  const table = await getTable(client, 'memberServiceSettings');
  table.cacheService?.delete('panel');
  return await table.get('panel') || null;
}

function assertMemberContext(interaction, client) {
  const config = client.config || {};
  const guildId = String(config.MEMBER_SERVICES_GUILD_ID || '').trim();
  const channelId = String(config.MEMBER_SERVICES_CHANNEL_ID || '').trim();
  if (!/^\d{15,25}$/.test(guildId) || !/^\d{15,25}$/.test(channelId)) {
    throw new Error('Member Services is not configured. Set MEMBER_SERVICES_GUILD_ID and MEMBER_SERVICES_CHANNEL_ID.');
  }
  if (!interaction.inGuild?.() || interaction.guildId !== guildId || interaction.channelId !== channelId) {
    throw new Error('This service is only available from the configured Member Services panel.');
  }
  return { guildId, channelId };
}

async function isMemberPanelMessage(interaction, client) {
  const context = assertMemberContext(interaction, client);
  const panel = await getMemberPanel(client);
  if (!panel || panel.guildId !== context.guildId || panel.channelId !== context.channelId || panel.messageId !== interaction.message?.id) return false;
  return interaction.message?.author?.id === client.user?.id;
}

async function reserveRaidCooldown(client, guildId, userId, now = Date.now()) {
  const duration = Number(client.config?.RAID_COOLDOWN_MS);
  if (!Number.isSafeInteger(duration) || duration <= 0) throw new Error('Raid cooldown is not configured with a positive duration.');
  return withTeamWriteLock(client, async () => {
    const table = await getTable(client, 'raidCooldowns');
    const key = `${guildId}:${userId}`;
    table.cacheService?.delete(key);
    const row = await table.get(key);
    const expiresAt = Number(row?.expiresAt) || 0;
    if (expiresAt > now) return { allowed: false, expiresAt };
    await table.set(key, { guildId, userId, expiresAt: now + duration });
    return { allowed: true, expiresAt: now + duration };
  });
}

function teamRanks(teams) {
  const ranked = [...teams].sort((a, b) => b.xp - a.xp || a.number - b.number);
  const users = new Map();
  ranked.forEach((team, index) => {
    const info = { number: team.number, name: team.name, rank: index + 1, xp: team.xp };
    for (const userId of [team.leaderId, ...team.members]) {
      if (userId && !users.has(userId)) users.set(userId, info);
    }
  });
  return { ranked, users };
}

function prioritizeRequests(requests, teams) {
  const { users } = teamRanks(teams);
  const sorted = [...requests].sort((a, b) => {
    const rankA = users.get(a.userId)?.rank ?? Number.POSITIVE_INFINITY;
    const rankB = users.get(b.userId)?.rank ?? Number.POSITIVE_INFINITY;
    if (rankA !== rankB) return rankA - rankB;
    const time = new Date(a.requestedAt).getTime() - new Date(b.requestedAt).getTime();
    return time || String(a.userId).localeCompare(String(b.userId)) || String(a.id).localeCompare(String(b.id));
  });
  return { requests: sorted, ranks: users };
}

async function prioritizedPendingRequests(client) {
  const [state, teams] = await Promise.all([getState(client), listTeams(client)]);
  const { requests, ranks } = prioritizeRequests(state.pending, teams);
  return { requests, ranks, teams };
}

async function findUserTeam(client, userId) {
  const teams = await listTeams(client);
  const { users } = teamRanks(teams);
  return users.get(userId) || null;
}

async function createSellRequest(client, interaction, amount) {
  const numericAmount = parseAmount(amount);
  if (!Number.isFinite(numericAmount) || numericAmount <= 0 || numericAmount > Number.MAX_SAFE_INTEGER) {
      throw new Error('Enter a valid amount greater than zero.');
  }
  return withTeamWriteLock(client, async () => {
    const state = await getState(client);
    if (state.pending.some(request => request.userId === interaction.user.id)) {
      throw new Error('You already have a pending selling request. Wait for an administrator to review it.');
    }
    const team = await findUserTeam(client, interaction.user.id);
    const request = {
      id: randomUUID(),
      userId: interaction.user.id,
      username: interaction.user.username,
      displayName: interaction.member?.displayName || interaction.user.globalName || interaction.user.username,
      teamNumber: team?.number ?? null,
      amount: numericAmount,
      status: 'pending',
      requestedAt: new Date().toISOString(),
    };
    state.pending.push(request);
    await saveState(client, state);
    return { request, team };
  });
}

async function finalizeSellRequests(client, selectedIds, sellingTime, administratorId) {
  if (!Array.isArray(selectedIds) || selectedIds.length === 0) throw new Error('Select at least one request that is still pending.');
  const uniqueIds = [...new Set(selectedIds.map(String))];
  return withTeamWriteLock(client, async () => {
    const state = await getState(client);
    const selected = state.pending.filter(request => uniqueIds.includes(request.id) && request.status === 'pending');
    if (selected.length !== uniqueIds.length) throw new Error('Some selected requests are no longer pending. Refresh the panel and try again.');
    const teams = await listTeams(client);
    const { requests: ordered, ranks } = prioritizeRequests(selected, teams);
    const processedAt = new Date().toISOString();
    const schedule = sellingTime && typeof sellingTime === 'object'
      ? sellingTime
      : { input: String(sellingTime), unixSeconds: null, epochMs: null, timeZone: null, relative: false };
    const session = {
      id: randomUUID(),
      administratorId,
      sellingTime: schedule.input,
      sellingAt: schedule.epochMs ? new Date(schedule.epochMs).toISOString() : null,
      sellingTimezone: schedule.timeZone || null,
      sellingInputWasRelative: Boolean(schedule.relative),
      processedAt,
      requests: ordered.map(request => ({
        ...request,
        status: 'accepted',
        team: ranks.get(request.userId) || null,
        acceptedAt: processedAt,
      })),
    };
    // Pending queue removal and accepted-session history are committed in one
    // persisted GoodDB row, so accepted entries cannot remain active or be
    // accepted twice.
    state.pending = state.pending.filter(request => !uniqueIds.includes(request.id));
    state.sessions.push(session);
    await saveState(client, state);
    return session;
  });
}

async function readHouseScreenshot(house) {
  if (!house?.screenshot) return null;
  const base = path.resolve(ROOT_DIR, 'data', 'house-screenshots');
  const absolute = path.resolve(ROOT_DIR, house.screenshot);
  if (!absolute.startsWith(`${base}${path.sep}`)) return null;
  try {
    const stat = await fs.stat(absolute);
    if (!stat.isFile() || stat.size <= 0 || stat.size > 8 * 1024 * 1024) return null;
    return { absolute, name: path.basename(absolute) };
  } catch {}
  return null;
}

function safeDelay(client) {
  const delay = Number(client.config?.MEMBER_DM_DELAY_MS);
  return Number.isFinite(delay) ? Math.max(250, Math.min(delay, 30_000)) : 1000;
}

async function deliverDmQueue(client, userIds, makePayload, label) {
  const unique = [...new Set(userIds)].filter(id => /^\d{15,25}$/.test(id));
  let sent = 0;
  let failed = 0;
  for (const userId of unique) {
    try {
      const user = await client.users.fetch(userId);
      if (!user.bot) {
        await user.send(makePayload(user));
        sent++;
      }
    } catch (error) {
      failed++;
      if (error?.code !== 50007) client.logger.warn(`${label} DM delivery failed for one recipient (${error?.code || 'unknown'}).`);
    }
    if (userId !== unique[unique.length - 1]) await new Promise(resolve => setTimeout(resolve, safeDelay(client)));
  }
  client.logger.info(`${label} DM queue finished: ${sent} sent, ${failed} failed.`);
  return { sent, failed };
}

module.exports = {
  createSellRequest,
  deliverDmQueue,
  finalizeSellRequests,
  findUserTeam,
  getMemberPanel,
  getPendingPanelSessions,
  getPendingPanelSession,
  getSellModalContexts,
  getTable,
  getState,
  isMemberPanelMessage,
  prioritizeRequests,
  prioritizedPendingRequests,
  readHouseScreenshot,
  reserveRaidCooldown,
  saveMemberPanel,
  saveState,
  teamRanks,
};
