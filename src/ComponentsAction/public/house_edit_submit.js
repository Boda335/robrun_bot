'use strict';

const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MessageFlags,
  TextDisplayBuilder,
} = require('discord.js');
const { acquireHouseLock, downloadScreenshot, removeScreenshot, sendHouseNotification } = require('../../core/houseRegistration');
const { getTable } = require('../../core/databaseTables');

function requiredValue(interaction, customId, label) {
  const value = interaction.fields.getTextInputValue(customId).trim();
  if (!value) throw new Error(`حقل ${label} مطلوب.`);
  return value;
}

function statusContainer(message, success = false, includeScreenshotRemoval = false) {
  const container = new ContainerBuilder()
    .setAccentColor(success ? 0x57f287 : 0xed4245)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(message));

  if (includeScreenshotRemoval) {
    container.addActionRowComponents(new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('house_remove_screenshot')
        .setLabel('حذف الصورة')
        .setStyle(ButtonStyle.Danger)
    ));
  }

  return container;
}

function replyStatus(interaction, message, success = false, includeScreenshotRemoval = false) {
  return interaction.editReply({
    components: [statusContainer(message, success, includeScreenshotRemoval)],
    flags: MessageFlags.IsComponentsV2,
  });
}

module.exports = {
  name: 'house_edit_submit',
  enabled: true,
  botPermissions: [],
  userPermissions: [],

  async action(client, interaction) {
    const ownerId = interaction.user.id;
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const releaseLock = acquireHouseLock(ownerId);
    if (!releaseLock) {
      return replyStatus(interaction, 'جارٍ تحديث بيانات المنزل. حاول مرة أخرى بعد قليل.');
    }

    let newScreenshotPath = null;
    try {
      const houses = await getTable(client, 'houses');
      const existingHouse = await houses.get(ownerId);
      if (!existingHouse) {
        return replyStatus(interaction, 'لم يعد تسجيل منزلك موجودًا. سجّل منزلك أولًا قبل تعديله.');
      }

      const district = requiredValue(interaction, 'house_edit_district', 'المنطقة');
      const settlementName = requiredValue(interaction, 'house_edit_settlement_name', 'اسم السيتلمنت');
      const settlementNumberInput = requiredValue(interaction, 'house_edit_settlement_number', 'رقم السيتلمنت');
      const settlementNumber = Number(settlementNumberInput);
      if (!Number.isSafeInteger(settlementNumber) || settlementNumber < 0) {
        return replyStatus(interaction, 'يجب أن يكون رقم السيتلمنت عددًا صحيحًا غير سالب.');
      }
      const location = requiredValue(interaction, 'house_edit_location', 'الموقع');
      const uploadedScreenshot = interaction.fields.getUploadedFiles('house_edit_screenshot')?.first() || null;
      newScreenshotPath = await downloadScreenshot(uploadedScreenshot, ownerId);

      // Keep the owner ID from the interaction and preserve all stored fields
      // that are not part of this edit, including createdAt and screenshot.
      const updatedHouse = {
        ...existingHouse,
        ownerId,
        district,
        settlementName,
        settlementNumber,
        location,
        screenshot: newScreenshotPath || existingHouse.screenshot || null,
      };

      // Re-read under the per-owner lock and only update an existing row; this
      // keeps edits from creating a record if it disappeared before submission.
      const currentHouse = await houses.get(ownerId);
      if (!currentHouse) {
        await removeScreenshot(newScreenshotPath);
        newScreenshotPath = null;
        return replyStatus(interaction, 'لم يعد تسجيل منزلك موجودًا. سجّل منزلك أولًا قبل تعديله.');
      }
      const saved = await houses.set(ownerId, { ...currentHouse, ...updatedHouse });
      if (!saved) throw new Error('تعذر تحديث بيانات المنزل. حاول مرة أخرى لاحقًا.');
      newScreenshotPath = null;

      if (uploadedScreenshot && existingHouse.screenshot && existingHouse.screenshot !== updatedHouse.screenshot) {
        await removeScreenshot(existingHouse.screenshot).catch(error => client.logger.warn('Could not remove replaced house screenshot:', error));
      }

      try { await sendHouseNotification(client, interaction, updatedHouse); }
      catch (error) { client.logger.error('House notification failed after update:', error.message); }

      const successMessage = updatedHouse.screenshot
        ? '## تم تحديث المنزل\nتم حفظ بيانات منزلك. لحذف الصورة الحالية، استخدم الزر أدناه.'
        : '## تم تحديث المنزل\nتم حفظ بيانات منزلك.';
      return replyStatus(interaction, successMessage, true, Boolean(updatedHouse.screenshot));
    } catch (error) {
      await removeScreenshot(newScreenshotPath).catch(cleanupError => client.logger.warn('Could not remove uncommitted house screenshot:', cleanupError));
      client.logger.error('House edit failed:', error);
      return replyStatus(interaction, error.message || 'تعذر تحديث المنزل الآن. حاول مرة أخرى لاحقًا.');
    } finally {
      releaseLock();
    }
  },
};
