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
const IMAGE_TYPES = new Map([
  ['image/png', { extension: 'png', signature: bytes => bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) }],
  ['image/jpeg', { extension: 'jpg', signature: bytes => bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff }],
  ['image/gif', { extension: 'gif', signature: bytes => bytes.length >= 6 && ['GIF87a', 'GIF89a'].includes(bytes.toString('ascii', 0, 6)) }],
  ['image/webp', { extension: 'webp', signature: bytes => bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP' }],
]);

async function downloadScreenshot(attachment, ownerId) {
  if (!attachment) return null;
  if (!IMAGE_TYPES.has(attachment.contentType)) {
    throw new Error('ارفع صورة بصيغة PNG أو JPG أو GIF أو WebP.');
  }
  if (!Number.isFinite(attachment.size) || attachment.size <= 0 || attachment.size > MAX_SCREENSHOT_SIZE) {
    throw new Error('يجب ألا يتجاوز حجم الصورة 8 ميجابايت.');
  }

  const response = await fetch(attachment.url, { signal: AbortSignal.timeout(15000) });
  if (!response.ok || !response.body) throw new Error('تعذر تنزيل الصورة. حاول مرة أخرى.');

  const declaredType = response.headers.get('content-type')?.split(';')[0].toLowerCase();
  if (declaredType !== attachment.contentType) throw new Error('نوع الصورة المرفوعة غير صالح.');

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
        throw new Error('يجب ألا يتجاوز حجم الصورة 8 ميجابايت.');
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }

  const image = Buffer.concat(chunks, totalSize);
  const type = IMAGE_TYPES.get(attachment.contentType);
  if (!type.signature(image)) throw new Error('الملف المرفوع ليس صورة صالحة.');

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

async function sendHouseNotification(client, interaction, house) {
  const channelId = String(client.config?.HOUSE_NOTIFICATION_CHANNEL_ID || '').trim();
  if (!/^\d{15,25}$/.test(channelId)) throw new Error('قناة إشعارات تسجيل المنازل غير مُعدّة.');
  const channel = await client.channels.fetch(channelId);
  if (!channel?.isTextBased?.() || channel.guildId !== interaction.guildId || typeof channel.send !== 'function') {
    throw new Error('قناة إشعارات المنازل غير متاحة في هذا الخادم.');
  }
  const member = interaction.guild?.members?.me;
  const permissions = channel.permissionsFor?.(member);
  if (!permissions || !permissions.has(['ViewChannel', 'SendMessages'])) throw new Error('لا يملك البوت صلاحية عرض قناة إشعارات المنازل وإرسال الرسائل فيها.');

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
  if (image && permissions && !permissions.has('AttachFiles')) throw new Error('لا يملك البوت صلاحية إرفاق صورة في قناة إشعارات المنازل.');

  const panel = new ContainerBuilder().setAccentColor(0x5865f2).addTextDisplayComponents(new TextDisplayBuilder().setContent(
    `# تسجيل بيت جديد\n\n**صاحب البيت:** <@${house.ownerId}>\n**المنطقة:** ${house.district}\n**اسم السيتلمنت:** ${house.settlementName}\n**رقم السيتلمنت:** ${house.settlementNumber}\n**الموقع:** ${house.location}${image ? '\n\n**صورة البيت:**' : ''}`
  ));
  if (image) panel.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(
    new MediaGalleryItemBuilder().setURL(`attachment://${image.name}`).setDescription('صورة البيت المسجل')
  ));
  await channel.send({
    components: [panel],
    flags: MessageFlags.IsComponentsV2,
    ...(image ? { files: [{ attachment: image.absolute, name: image.name }] } : {}),
    allowedMentions: { parse: [], users: [house.ownerId], repliedUser: false },
  });
}

function acquireHouseLock(ownerId) {
  if (ownersInProgress.has(ownerId)) return null;
  ownersInProgress.add(ownerId);
  return () => ownersInProgress.delete(ownerId);
}

module.exports = { MAX_SCREENSHOT_SIZE, acquireHouseLock, downloadScreenshot, removeScreenshot, sendHouseNotification };
