'use strict';

const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MessageFlags,
  TextDisplayBuilder,
} = require('discord.js');
const { acquireHouseLock, downloadScreenshot, removeScreenshot, replaceHouseInformationMessage } = require('../../core/houseRegistration');

function requiredValue(interaction, customId, label) {
  const value = interaction.fields.getTextInputValue(customId).trim();
  if (!value) throw new Error(`This field is required: ${label} | هذا الحقل مطلوب: ${label}.`);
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
        .setLabel('Remove Screenshot | حذف الصورة')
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
      return replyStatus(interaction, 'Your house is being updated. Please try again shortly | جارٍ تحديث بيانات المنزل. حاول مرة أخرى بعد قليل.');
    }

    let newScreenshotPath = null;
    try {
      const houses = client.table('houses');
      const existingHouse = await houses.get(ownerId);
      if (!existingHouse) {
        return replyStatus(interaction, 'Your house registration no longer exists. Register first | لم يعد تسجيل منزلك موجودًا. سجّل منزلك أولًا قبل تعديله.');
      }

      const district = requiredValue(interaction, 'house_edit_district', 'المنطقة');
      const settlementName = requiredValue(interaction, 'house_edit_settlement_name', 'اسم السيتلمنت');
      const settlementNumberInput = requiredValue(interaction, 'house_edit_settlement_number', 'رقم السيتلمنت');
      const settlementNumber = Number(settlementNumberInput);
      if (!Number.isSafeInteger(settlementNumber) || settlementNumber < 0) {
        return replyStatus(interaction, 'Settlement Number must be a non-negative integer | يجب أن يكون رقم السيتلمنت عددًا صحيحًا غير سالب.');
      }
      const location = requiredValue(interaction, 'house_edit_location', 'الموقع');
      const uploadedScreenshot = interaction.fields.getUploadedFiles('house_edit_screenshot')?.first() || null;
      newScreenshotPath = await downloadScreenshot(uploadedScreenshot, ownerId);

      // Keep the owner ID from the interaction and preserve stored fields that
      // are not part of this edit, including creation time and message context.
      const updatedHouse = {
        ...existingHouse,
        ownerId,
        district,
        settlementName,
        settlementNumber,
        location,
        screenshot: newScreenshotPath || existingHouse.screenshot || null,
      };

      const currentHouse = await houses.get(ownerId);
      if (!currentHouse) {
        await removeScreenshot(newScreenshotPath);
        newScreenshotPath = null;
        return replyStatus(interaction, 'Your house registration no longer exists. Register first | لم يعد تسجيل منزلك موجودًا. سجّل منزلك أولًا قبل تعديله.');
      }
      await replaceHouseInformationMessage(client, interaction, currentHouse, { ...currentHouse, ...updatedHouse });
      newScreenshotPath = null;

      if (uploadedScreenshot && existingHouse.screenshot && existingHouse.screenshot !== updatedHouse.screenshot) {
        await removeScreenshot(existingHouse.screenshot).catch(error => client.logger.warn('Could not remove replaced house screenshot:', error));
      }

      const successMessage = updatedHouse.screenshot
        ? '## House Updated | تم تحديث المنزل\nYour house details were saved and the old information post was replaced. To remove the current screenshot, use the button below | تم حفظ بيانات منزلك واستبدال الرسالة السابقة. لحذف الصورة الحالية، استخدم الزر أدناه.'
        : '## House Updated | تم تحديث المنزل\nYour house details were saved and the old information post was replaced | تم حفظ بيانات منزلك واستبدال الرسالة السابقة.';
      return replyStatus(interaction, successMessage, true, Boolean(updatedHouse.screenshot));
    } catch (error) {
      if (newScreenshotPath) {
        const persisted = await client.table('houses').get(ownerId).catch(() => null);
        if (persisted?.screenshot !== newScreenshotPath) {
          await removeScreenshot(newScreenshotPath).catch(cleanupError => client.logger.warn('Could not remove uncommitted house screenshot:', cleanupError));
        }
      }
      client.logger.error('House edit failed:', error);
      const message = error.message?.includes(' | ')
        ? error.message
        : 'Could not update the house. Check the information and try again | تعذر تحديث المنزل. تحقق من البيانات وحاول مرة أخرى.';
      return replyStatus(interaction, message);
    } finally {
      releaseLock();
    }
  },
};
