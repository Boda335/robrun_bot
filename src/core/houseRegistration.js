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

const MAX_SCREENSHOT_SIZE = 8 * 1024 * 1024;
const SCREENSHOT_DIR = path.join(ROOT_DIR, 'data', 'house-screenshots');
const ownersInProgress = new Set();
const houseMessageQueues = new Map();

function withHouseMessageQueue(ownerId, task) {
  const key = String(ownerId);
  const previous = houseMessageQueues.get(key) || Promise.resolve();
  const next = previous.catch(() => {}).then(task);
  houseMessageQueues.set(key, next);
  return next.finally(() => { if (houseMessageQueues.get(key) === next) houseMessageQueues.delete(key); });
}
const IMAGE_TYPES = new Map([
  ['image/png', { extension: 'png', signature: bytes => bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) }],
  ['image/jpeg', { extension: 'jpg', signature: bytes => bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff }],
  ['image/gif', { extension: 'gif', signature: bytes => bytes.length >= 6 && ['GIF87a', 'GIF89a'].includes(bytes.toString('ascii', 0, 6)) }],
  ['image/webp', { extension: 'webp', signature: bytes => bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP' }],
]);

async function downloadScreenshot(attachment, ownerId) {
  if (!attachment) return null;
  if (!IMAGE_TYPES.has(attachment.contentType)) {
    throw new Error('Upload a PNG, JPG, GIF, or WebP image | ارفع صورة بصيغة PNG أو JPG أو GIF أو WebP.');
  }
  if (!Number.isFinite(attachment.size) || attachment.size <= 0 || attachment.size > MAX_SCREENSHOT_SIZE) {
    throw new Error('The image must be 8 MB or smaller | يجب ألا يتجاوز حجم الصورة 8 ميجابايت.');
  }

  const response = await fetch(attachment.url, { signal: AbortSignal.timeout(15000) });
  if (!response.ok || !response.body) throw new Error('Could not download the image. Please try again | تعذر تنزيل الصورة. حاول مرة أخرى.');

  const declaredType = response.headers.get('content-type')?.split(';')[0].toLowerCase();
  if (declaredType !== attachment.contentType) throw new Error('The uploaded image type is invalid | نوع الصورة المرفوعة غير صالح.');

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
        throw new Error('The image must be 8 MB or smaller | يجب ألا يتجاوز حجم الصورة 8 ميجابايت.');
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }

  const image = Buffer.concat(chunks, totalSize);
  const type = IMAGE_TYPES.get(attachment.contentType);
  if (!type.signature(image)) throw new Error('The uploaded file is not a valid image | الملف المرفوع ليس صورة صالحة.');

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

function houseMessageView(house, image) {
  const panel = new ContainerBuilder().setAccentColor(0x5865f2).addTextDisplayComponents(new TextDisplayBuilder().setContent(
    `# House Information | معلومات المنزل\n\n` +
    `**Owner | المالك:** <@${house.ownerId}>\n` +
    `**District | المنطقة:** ${house.district}\n` +
    `**Settlement Name | اسم السيتلمنت:** ${house.settlementName}\n` +
    `**Settlement Number | رقم السيتلمنت:** ${house.settlementNumber}\n` +
    `**Location | الموقع:** ${house.location}` +
    (image ? '\n\n**House Screenshot | صورة المنزل:**' : '')
  ));
  if (image) panel.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(
    new MediaGalleryItemBuilder().setURL(`attachment://${image.name}`).setDescription('House screenshot | صورة المنزل')
  ));
  return panel;
}

function isMissingMessage(error) {
  return error?.code === 10008 || error?.code === 10003;
}

async function resolveHouseChannel(client, interaction, house) {
  const channelId = String(client.config?.HOUSE_INFO_CHANNEL_ID || client.config?.HOUSE_NOTIFICATION_CHANNEL_ID || '').trim();
  if (!/^\d{15,25}$/.test(channelId)) throw new Error('HOUSE_INFO_CHANNEL_ID is not configured.');
  const channel = await client.channels.fetch(channelId);
  if (!channel?.isTextBased?.() || typeof channel.send !== 'function' || !channel.messages) {
    throw new Error('The configured house information channel is unavailable.');
  }
  const expectedGuild = interaction?.guildId || house.guildId || house.messageRef?.guildId;
  if (expectedGuild && channel.guildId !== expectedGuild) throw new Error('The house information channel is not in the expected server.');
  const member = interaction?.guild?.members?.me;
  const permissions = channel.permissionsFor?.(member);
  if (permissions && !permissions.has(['ViewChannel', 'SendMessages'])) throw new Error('The bot cannot view and send messages in the house information channel.');
  return channel;
}

async function houseImage(house) {
  let image = null;
  if (house.screenshot) {
    const base = path.resolve(ROOT_DIR, 'data', 'house-screenshots');
    const absolute = path.resolve(ROOT_DIR, house.screenshot);
    if (absolute.startsWith(`${base}${path.sep}`)) {
      try {
        const stat = await fs.stat(absolute);
        if (stat.isFile() && stat.size > 0 && stat.size <= MAX_SCREENSHOT_SIZE) image = { absolute, name: path.basename(absolute) };
      } catch {}
    }
  }
  return image;
}

async function sendHouseInformationMessage(client, interaction, house) {
  const channel = await resolveHouseChannel(client, interaction, house);
  const image = await houseImage(house);
  const permissions = channel.permissionsFor?.(client.user);
  if (image && permissions && !permissions.has('AttachFiles')) throw new Error('The bot cannot attach files in the house information channel.');
  const message = await channel.send({
    components: [houseMessageView(house, image)],
    flags: MessageFlags.IsComponentsV2,
    ...(image ? { files: [{ attachment: image.absolute, name: image.name }] } : {}),
    allowedMentions: { parse: [], users: [house.ownerId], repliedUser: false },
  });
  return { message, messageRef: { guildId: channel.guildId, channelId: channel.id, messageId: message.id } };
}

async function replaceHouseInformationMessageInternal(client, interaction, previousHouse, updatedHouse) {
  const channel = await resolveHouseChannel(client, interaction, previousHouse);
  const ref = previousHouse.messageRef;
  if (ref?.channelId && /^\d{15,25}$/.test(String(ref.messageId || ''))) {
    const oldChannel = ref.channelId === channel.id
      ? channel
      : await client.channels.fetch(ref.channelId).catch(error => {
        if (isMissingMessage(error)) return null;
        throw error;
      });
    const oldMessage = oldChannel?.messages ? await oldChannel.messages.fetch(ref.messageId).catch(error => {
      if (isMissingMessage(error)) return null;
      throw error;
    }) : null;
    if (oldMessage && oldMessage.author?.id !== client.user.id) throw new Error('The saved house message is not owned by this bot.');
    if (oldMessage) await oldMessage.delete();
  }

  const houses = client.table('houses');
  const savedHouse = { ...updatedHouse, ownerId: interaction.user.id, messageRef: ref || null };
  if (!await houses.set(interaction.user.id, savedHouse)) throw new Error('The house information could not be saved.');

  try {
    const sent = await sendHouseInformationMessage(client, interaction, savedHouse);
    const latest = await houses.get(interaction.user.id);
    if (!latest) {
      await sent.message.delete().catch(() => {});
      throw new Error('The house registration disappeared before its message reference was saved.');
    }
    const finalHouse = { ...latest, messageRef: sent.messageRef };
    if (!await houses.set(interaction.user.id, finalHouse)) {
      await sent.message.delete().catch(() => {});
      throw new Error('The new house message was posted, but its reference could not be saved.');
    }
    return { ...finalHouse, message: sent.message };
  } catch (error) {
    // Keep the updated house data and old reference for startup recovery. The
    // old message may already have been deleted, so never erase its reference.
    throw error;
  }
}

async function replaceHouseInformationMessage(client, interaction, previousHouse, updatedHouse) {
  return withHouseMessageQueue(interaction.user.id, () => replaceHouseInformationMessageInternal(client, interaction, previousHouse, updatedHouse));
}

async function publishHouseInformationMessageInternal(client, interaction, house) {
  const ownerId = String(house.ownerId || interaction.user.id);
  const channel = await resolveHouseChannel(client, interaction, house);
  const image = await houseImage(house);
  const permissions = channel.permissionsFor?.(client.user);
  if (image && permissions && !permissions.has('AttachFiles')) throw new Error('The bot cannot attach files in the house information channel.');
  const message = await channel.send({
    components: [houseMessageView(house, image)],
    flags: MessageFlags.IsComponentsV2,
    ...(image ? { files: [{ attachment: image.absolute, name: image.name }] } : {}),
    allowedMentions: { parse: [], users: [ownerId], repliedUser: false },
  });
  const messageRef = { guildId: channel.guildId, channelId: channel.id, messageId: message.id };
  const houses = client.table('houses');
  const latest = await houses.get(ownerId);
  if (!latest) {
    await message.delete().catch(() => {});
    throw new Error('The house registration disappeared before its message reference was saved.');
  }
  if (!await houses.set(ownerId, { ...latest, messageRef })) {
    await message.delete().catch(() => {});
    throw new Error('The house message was posted, but its reference could not be saved.');
  }
  return { message, messageRef };
}

async function publishHouseInformationMessage(client, interaction, house) {
  const ownerId = String(house.ownerId || interaction?.user?.id || '');
  if (!ownerId) throw new Error('House owner is required before publishing the house message.');
  return withHouseMessageQueue(ownerId, () => publishHouseInformationMessageInternal(client, interaction, house));
}

const sendHouseNotification = publishHouseInformationMessage;

async function syncHouseInformationMessage(client, ownerId) {
  return withHouseMessageQueue(ownerId, async () => {
    const houses = client.table('houses');
    const house = await houses.get(String(ownerId));
    if (!house) return null;
    const channel = await resolveHouseChannel(client, null, house);
    const ref = house.messageRef;
    if (ref?.channelId === channel.id && /^\d{15,25}$/.test(String(ref.messageId || ''))) {
      const message = await channel.messages.fetch(ref.messageId).catch(error => {
        if (isMissingMessage(error)) return null;
        throw error;
      });
      if (message && message.author?.id !== client.user.id) throw new Error('The saved house message is not owned by this bot.');
      if (message) {
        const image = await houseImage(house);
        const permissions = channel.permissionsFor?.(client.user);
        if (image && permissions && !permissions.has('AttachFiles')) throw new Error('The bot cannot attach files in the house information channel.');
        return message.edit({
          components: [houseMessageView(house, image)],
          flags: MessageFlags.IsComponentsV2,
          ...(image ? { files: [{ attachment: image.absolute, name: image.name }] } : { attachments: [] }),
          allowedMentions: { parse: [], users: [house.ownerId], repliedUser: false },
        });
      }
    }
    const published = await publishHouseInformationMessageInternal(client, null, house);
    if (ref?.channelId && ref.channelId !== channel.id) {
      const oldChannel = await client.channels.fetch(ref.channelId).catch(error => isMissingMessage(error) ? null : Promise.reject(error));
      const oldMessage = oldChannel?.messages
        ? await oldChannel.messages.fetch(ref.messageId).catch(error => isMissingMessage(error) ? null : Promise.reject(error))
        : null;
      if (oldMessage?.author?.id === client.user.id) await oldMessage.delete().catch(error => {
        if (!isMissingMessage(error)) client.logger.warn('Could not remove the previous house information message:', error);
      });
    }
    return published;
  });
}

async function syncAllHouseMessages(client) {
  const houses = client.table('houses');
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
  downloadScreenshot,
  houseMessageView,
  publishHouseInformationMessage,
  removeScreenshot,
  sendHouseNotification,
  replaceHouseInformationMessage,
  sendHouseInformationMessage,
  syncAllHouseMessages,
  syncHouseInformationMessage,
};
