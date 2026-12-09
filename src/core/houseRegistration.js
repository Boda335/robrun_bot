'use strict';

const fs = require('fs/promises');
const path = require('path');
const {
  ContainerBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
  TextDisplayBuilder,
} = require('discord.js');
const { ROOT_DIR } = require('../core/paths');
const { getTable } = require('./databaseTables');

const MAX_SCREENSHOT_SIZE = 8 * 1024 * 1024;
const SCREENSHOT_DIR = path.join(ROOT_DIR, 'data', 'house-screenshots');
const ownersInProgress = new Set();
const houseMessageQueues = new Map();
const IMAGE_TYPES = new Map([
  ['image/png', { extension: 'png', signature: bytes => bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) }],
  ['image/jpeg', { extension: 'jpg', signature: bytes => bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff }],
  ['image/gif', { extension: 'gif', signature: bytes => bytes.length >= 6 && ['GIF87a', 'GIF89a'].includes(bytes.toString('ascii', 0, 6)) }],
  ['image/webp', { extension: 'webp', signature: bytes => bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP' }],
]);

async function downloadScreenshot(attachment, ownerId) {
  if (!attachment) return null;
  if (!IMAGE_TYPES.has(attachment.contentType)) {
    throw new Error('ارفع صورة بصيغة PNG أو JPG أو GIF أو WebP | Upload a PNG, JPG, GIF, or WebP image.');
  }
  if (!Number.isFinite(attachment.size) || attachment.size <= 0 || attachment.size > MAX_SCREENSHOT_SIZE) {
    throw new Error('يجب ألا يتجاوز حجم الصورة 8 ميجابايت | Image size must not exceed 8 MB.');
  }

  const response = await fetch(attachment.url, { signal: AbortSignal.timeout(15000) });
  if (!response.ok || !response.body) throw new Error('تعذر تنزيل الصورة. حاول مرة أخرى | Could not download the image. Please try again.');

  const declaredType = response.headers.get('content-type')?.split(';')[0].toLowerCase();
  if (declaredType !== attachment.contentType) throw new Error('نوع الصورة المرفوعة غير صالح | The uploaded image type is invalid.');

  const reader = response.body.getReader();
  const chunks = [];
  let totalSize = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalSize += value.byteLength;
      if (totalSize > MAX_SCREENSHOT_SIZE) {
        await reader.cancel();
        throw new Error('يجب ألا يتجاوز حجم الصورة 8 ميجابايت | Image size must not exceed 8 MB.');
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }

  const image = Buffer.concat(chunks, totalSize);
  const type = IMAGE_TYPES.get(attachment.contentType);
  if (!type.signature(image)) throw new Error('الملف المرفوع ليس صورة صالحة | The uploaded file is not a valid image.');

  await fs.mkdir(SCREENSHOT_DIR, { recursive: true });
  const filename = `${ownerId}-${attachment.id}.${type.extension}`;
  const absolutePath = path.join(SCREENSHOT_DIR, filename);
  await fs.writeFile(absolutePath, image, { flag: 'wx' }).catch(async error => {
    if (error.code !== 'EEXIST') throw error;
  });

  return path.relative(ROOT_DIR, absolutePath).split(path.sep).join('/');
}

async function removeScreenshot(relativePath) {
  if (!relativePath) return;
  const absolutePath = path.resolve(ROOT_DIR, relativePath);
  if (!absolutePath.startsWith(`${SCREENSHOT_DIR}${path.sep}`)) return;
  await fs.rm(absolutePath, { force: true });
}

function withHouseMessageQueue(ownerId, task) {
  const key = String(ownerId);
  const previous = houseMessageQueues.get(key) || Promise.resolve();
  const next = previous.catch(() => {}).then(task);
  houseMessageQueues.set(key, next);
  return next.finally(() => { if (houseMessageQueues.get(key) === next) houseMessageQueues.delete(key); });
}

function houseMessageView(house, image) {
  const panel = new ContainerBuilder().setAccentColor(0x5865f2).addTextDisplayComponents(new TextDisplayBuilder().setContent(
    `# معلومات المنزل | House Information\n\n` +
    `**المالك | Owner:** <@${house.ownerId}>\n` +
    `**المنطقة | District:** ${house.district}\n` +
    `**اسم الكومباوند | Settlement Name:** ${house.settlementName}\n` +
    `**رقم الوحدة | Settlement Number:** ${house.settlementNumber}\n` +
    `**الموقع | Location:** ${house.location}` +
    (image ? '\n\n**صورة المنزل | House Screenshot:**' : '')
  ));
  if (image) panel.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(
    new MediaGalleryItemBuilder().setURL(`attachment://${image.name}`).setDescription('صورة المنزل | House screenshot')
  ));
  return panel;
}

function isMissingMessage(error) {
  return error?.code === 10008 || error?.code === 10003;
}

async function cleanupDeletedHouseMessage(client, house) {
  const ref = house?.messageRef;
  if (!ref?.channelId || !ref?.messageId) return { deleted: false, skipped: true };
  try {
    const channel = await client.channels.fetch(ref.channelId);
    if (!channel?.messages?.fetch) {
      client.logger?.warn?.(`House information message cleanup skipped for owner ${house.ownerId}: channel is unavailable.`);
      return { deleted: false, failed: true };
    }
    if (ref.guildId && channel.guildId !== ref.guildId) {
      client.logger?.warn?.(`House information message cleanup skipped for owner ${house.ownerId}: channel is not in the recorded server.`);
      return { deleted: false, failed: true };
    }
    const message = await channel.messages.fetch(ref.messageId);
    if (message.author?.id !== client.user?.id) {
      client.logger?.warn?.(`House information message cleanup skipped for owner ${house.ownerId}: message is not bot-owned.`);
      return { deleted: false, failed: true };
    }
    await message.delete();
    return { deleted: true };
  } catch (error) {
    if (isMissingMessage(error)) return { deleted: false, skipped: true };
    client.logger?.warn?.(`House record was deleted, but its public information message could not be removed (owner=${house.ownerId}):`, error);
    return { deleted: false, failed: true };
  }
}

async function resolveHouseChannel(client, house, interaction = null) {
  const channelId = String(client.config?.HOUSE_INFO_CHANNEL_ID || client.config?.HOUSE_NOTIFICATION_CHANNEL_ID || '').trim();
  if (!/^\d{15,25}$/.test(channelId)) throw new Error('HOUSE_INFO_CHANNEL_ID or HOUSE_NOTIFICATION_CHANNEL_ID is not configured.');
  const channel = await client.channels.fetch(channelId);
  if (!channel?.isTextBased?.() || typeof channel.send !== 'function') {
    throw new Error('The configured house information channel is unavailable.');
  }
  const expectedGuild = interaction?.guildId || house.guildId || house.messageRef?.guildId;
  if (expectedGuild && channel.guildId !== expectedGuild) throw new Error('The house information channel is not in the expected server.');
  return channel;
}

async function houseImage(house) {
  if (!house.screenshot) return null;
  const base = path.resolve(ROOT_DIR, 'data', 'house-screenshots');
  const absolute = path.resolve(ROOT_DIR, house.screenshot);
  if (!absolute.startsWith(`${base}${path.sep}`)) return null;
  try {
    const stat = await fs.stat(absolute);
    return stat.isFile() && stat.size > 0 && stat.size <= MAX_SCREENSHOT_SIZE
      ? { absolute, name: path.basename(absolute) }
      : null;
  } catch { return null; }
}

async function sendHouseInformationMessage(client, house, interaction = null) {
  const channel = await resolveHouseChannel(client, house, interaction);
  const image = await houseImage(house);
  const message = await channel.send({
    components: [houseMessageView(house, image)],
    flags: MessageFlags.IsComponentsV2,
    ...(image ? { files: [{ attachment: image.absolute, name: image.name }] } : {}),
    allowedMentions: { parse: [], users: [house.ownerId], repliedUser: false },
  });
  return { message, messageRef: { guildId: channel.guildId, channelId: channel.id, messageId: message.id } };
}

async function publishHouseInformationMessage(client, interaction, house) {
  const ownerId = String(house?.ownerId || interaction?.user?.id || '');
  if (!ownerId) throw new Error('House owner is required before publishing the house message.');
  return withHouseMessageQueue(ownerId, async () => {
    const houses = await getTable(client, 'houses');
    const latest = await houses.get(ownerId);
    if (!latest) throw new Error('The house registration no longer exists.');
    const currentHouse = { ...latest, ...house, ownerId };
    const channel = await resolveHouseChannel(client, currentHouse, interaction);
    const image = await houseImage(currentHouse);
    const ref = latest.messageRef;
    let message = null;

    if (ref?.channelId === channel.id && typeof channel.messages?.fetch === 'function' && /^\d{15,25}$/.test(String(ref.messageId || ''))) {
      message = await channel.messages.fetch(ref.messageId).catch(error => {
        if (isMissingMessage(error)) return null;
        throw error;
      });
      if (message && message.author?.id !== client.user.id) {
        throw new Error('The saved house message is not owned by this bot.');
      }
    }

    if (message) {
      await message.edit({
        components: [houseMessageView(currentHouse, image)],
        flags: MessageFlags.IsComponentsV2,
        ...(image ? { files: [{ attachment: image.absolute, name: image.name }] } : { attachments: [] }),
        allowedMentions: { parse: [], users: [ownerId], repliedUser: false },
      });
    } else {
      const sent = await sendHouseInformationMessage(client, currentHouse, interaction);
      message = sent.message;
    }

    const messageRef = { guildId: channel.guildId, channelId: channel.id, messageId: message.id };
    const current = await houses.get(ownerId);
    if (!current) {
      if (message.author?.id === client.user.id && !ref?.messageId) await message.delete().catch(() => {});
      throw new Error('The house registration disappeared before its message reference was saved.');
    }
    if (!await houses.set(ownerId, { ...current, messageRef })) {
      if (!ref?.messageId) await message.delete().catch(() => {});
      throw new Error('The house message was posted, but its reference could not be saved.');
    }

    if (ref?.channelId && ref.channelId !== channel.id) {
      const oldChannel = await client.channels.fetch(ref.channelId).catch(error => isMissingMessage(error) ? null : Promise.reject(error));
      const oldMessage = oldChannel?.messages
        ? await oldChannel.messages.fetch(ref.messageId).catch(error => isMissingMessage(error) ? null : Promise.reject(error))
        : null;
      if (oldMessage?.author?.id === client.user.id) {
        await oldMessage.delete().catch(error => {
          if (!isMissingMessage(error)) client.logger?.warn?.('Could not remove the previous house information message:', error);
        });
      }
    }
    return message;
  });
}

async function sendHouseNotification(client, interaction, house) {
  if (typeof client?.db?.table !== 'function') {
    return sendHouseInformationMessage(client, house, interaction).then(result => result.message);
  }
  return publishHouseInformationMessage(client, interaction, house);
}

async function syncHouseInformationMessage(client, ownerId) {
  return withHouseMessageQueue(ownerId, async () => {
    const houses = await getTable(client, 'houses');
    const house = await houses.get(String(ownerId));
    if (!house) return null;
    const channel = await resolveHouseChannel(client, house);
    const ref = house.messageRef;
    if (ref?.channelId === channel.id && typeof channel.messages?.fetch === 'function' && /^\d{15,25}$/.test(String(ref.messageId || ''))) {
      const message = await channel.messages.fetch(ref.messageId).catch(error => {
        if (isMissingMessage(error)) return null;
        throw error;
      });
      if (message && message.author?.id !== client.user.id) throw new Error('The saved house message is not owned by this bot.');
      if (message) {
        const image = await houseImage(house);
        return message.edit({
          components: [houseMessageView(house, image)],
          flags: MessageFlags.IsComponentsV2,
          ...(image ? { files: [{ attachment: image.absolute, name: image.name }] } : { attachments: [] }),
          allowedMentions: { parse: [], users: [house.ownerId], repliedUser: false },
        });
      }
    }
    const posted = await sendHouseInformationMessage(client, house);
    const latest = await houses.get(String(ownerId));
    if (!latest) {
      await posted.message.delete().catch(() => {});
      return null;
    }
    const saved = await houses.set(String(ownerId), { ...latest, messageRef: posted.messageRef });
    if (!saved) throw new Error('The house message was posted, but its reference could not be saved.');
    if (ref?.channelId && ref.channelId !== channel.id) {
      const oldChannel = await client.channels.fetch(ref.channelId).catch(error => isMissingMessage(error) ? null : Promise.reject(error));
      const oldMessage = oldChannel?.messages
        ? await oldChannel.messages.fetch(ref.messageId).catch(error => isMissingMessage(error) ? null : Promise.reject(error))
        : null;
      if (oldMessage?.author?.id === client.user.id) {
        await oldMessage.delete().catch(error => {
          if (!isMissingMessage(error)) client.logger?.warn?.('Could not remove the previous house information message:', error);
        });
      }
    }
    return posted.message;
  });
}

async function syncAllHouseMessages(client) {
  const houses = await getTable(client, 'houses');
  const rows = await houses.all('array');
  const results = await Promise.allSettled(rows.map(row => syncHouseInformationMessage(client, row.value?.ownerId ?? row.key)));
  const failed = results.filter(result => result.status === 'rejected');
  for (const result of failed) client.logger.warn('Could not synchronize a house information message:', result.reason);
  return { synchronized: results.length - failed.length, failed: failed.length };
}

function acquireHouseLock(ownerId) {
  if (ownersInProgress.has(ownerId)) return null;
  ownersInProgress.add(ownerId);
  return () => ownersInProgress.delete(ownerId);
}

module.exports = {
  MAX_SCREENSHOT_SIZE,
  acquireHouseLock,
  cleanupDeletedHouseMessage,
  downloadScreenshot,
  houseMessageView,
  publishHouseInformationMessage,
  removeScreenshot,
  sendHouseNotification,
  sendHouseInformationMessage,
  syncAllHouseMessages,
  syncHouseInformationMessage,
};
