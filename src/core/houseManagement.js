'use strict';

const { createHash, randomUUID } = require('node:crypto');
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  TextDisplayBuilder,
} = require('discord.js');
const { getTable } = require('./databaseTables');
const { cleanupDeletedHouseMessage, acquireHouseLock, removeScreenshot } = require('./houseRegistration');

const HOUSE_DELETE_TTL = 5 * 60_000;

function houseDeleteSessions() {
  if (!globalThis.__robRunHouseDeleteSessions) globalThis.__robRunHouseDeleteSessions = new Map();
  return globalThis.__robRunHouseDeleteSessions;
}

function houseRevision(house) {
  const values = [
    String(house?.ownerId || ''), String(house?.district || ''), String(house?.settlementName || ''),
    String(house?.settlementNumber ?? ''), String(house?.location || ''), house?.screenshot || null,
    house?.createdAt instanceof Date ? house.createdAt.toISOString() : String(house?.createdAt || ''),
    house?.messageRef?.guildId || null, house?.messageRef?.channelId || null, house?.messageRef?.messageId || null,
  ];
  return createHash('sha256').update(JSON.stringify(values)).digest('hex');
}

function houseDeleteConfirmation(house, token) {
  const panel = new ContainerBuilder().setAccentColor(0xed4245)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(
      `# حذف المنزل نهائيًا | Permanently Delete House\n\n` +
      `**المالك | Owner:** <@${house.ownerId}>\n` +
      `**المنطقة | District:** ${house.district}\n` +
      `**اسم المستوطنة | Settlement Name:** ${house.settlementName}\n` +
      `**رقم الوحدة | Unit Number:** ${house.settlementNumber}\n\n` +
      '⚠️ **هل أنت متأكد أنك تريد حذف منزلك نهائيًا؟ لا يمكن التراجع عن هذا الإجراء | Are you sure you want to permanently delete your house? This action cannot be undone.**'
    ))
    .addActionRowComponents(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`house_delete:confirm:${token}`).setLabel('تأكيد الحذف | Confirm Delete').setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId(`house_delete:cancel:${token}`).setLabel('إلغاء | Cancel').setStyle(ButtonStyle.Secondary)
    ));
  return panel;
}

async function deleteRegisteredHouse(client, ownerId, expectedRevision) {
  const key = String(ownerId);
  const releaseLock = acquireHouseLock(key);
  if (!releaseLock) throw new Error('This house is being updated. Try again shortly.');
  try {
    const table = await getTable(client, 'houses');
    table.cacheService?.delete(key);
    const house = await table.get(key);
    if (!house || String(house.ownerId || '') !== key) throw new Error('This house no longer exists or is not owned by the requesting user.');
    if (houseRevision(house) !== expectedRevision) throw new Error('This house changed after confirmation opened. Review it and confirm again.');

    if (client.db.driver?.constructor?.name === 'MongoDBDriver') {
      const collection = client.db.driver.db?.collection?.('houses');
      if (!collection) throw new Error('The houses collection is unavailable.');
      const current = await collection.findOne({ key });
      if (!current || String(current.value?.ownerId || '') !== key || houseRevision(current.value) !== expectedRevision) throw new Error('This house changed or was deleted during confirmation. Reopen the confirmation.');
      const result = await collection.deleteOne({ key, value: current.value });
      if (result.deletedCount !== 1) throw new Error('The house changed while it was being deleted. Confirm it again.');
    } else {
      const deleted = await table.delete(key);
      if (!deleted) throw new Error('The house could not be deleted. Please try again.');
    }
    table.cacheService?.delete(key);

    const messageCleanup = await cleanupDeletedHouseMessage(client, house);
    if (house.screenshot) {
      await removeScreenshot(house.screenshot).catch(error => client.logger?.warn?.(`House record was deleted, but its screenshot file could not be removed (owner=${key}):`, error));
    }
    return { house, messageCleanup };
  } finally {
    releaseLock();
  }
}

function newHouseDeleteSession(interaction, house) {
  const sessions = houseDeleteSessions();
  const now = Date.now();
  for (const [token, session] of sessions) if (session.expiresAt <= now) sessions.delete(token);
  while (sessions.size >= 300) sessions.delete(sessions.keys().next().value);
  const token = randomUUID().replace(/-/g, '');
  sessions.set(token, {
    token,
    actorId: interaction.user.id,
    ownerId: interaction.user.id,
    guildId: interaction.guildId,
    channelId: interaction.channelId,
    messageId: null,
    expectedRevision: houseRevision(house),
    confirming: true,
    processing: false,
    expiresAt: now + HOUSE_DELETE_TTL,
  });
  const timer = setTimeout(() => sessions.delete(token), HOUSE_DELETE_TTL);
  timer.unref?.();
  return sessions.get(token);
}

module.exports = {
  deleteRegisteredHouse,
  getHouseDeleteSessions: houseDeleteSessions,
  houseDeleteConfirmation,
  houseRevision,
  newHouseDeleteSession,
};
