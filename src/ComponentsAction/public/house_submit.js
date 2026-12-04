'use strict';

const { MessageFlags } = require('discord.js');
const { acquireHouseLock, downloadScreenshot, removeScreenshot, sendHouseNotification } = require('../../core/houseRegistration');

function requiredValue(interaction, customId, label) {
  const value = interaction.fields.getTextInputValue(customId).trim();
  if (!value) throw new Error(`This field is required: ${label} | هذا الحقل مطلوب: ${label}.`);
  return value;
}

module.exports = {
  name: 'house_submit',
  enabled: true,
  botPermissions: [],
  userPermissions: [],

  async action(client, interaction) {
    const ownerId = interaction.user.id;
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const releaseLock = acquireHouseLock(ownerId);
    if (!releaseLock) {
      return interaction.editReply({ content: 'Your house registration is already being processed | جارٍ معالجة تسجيل منزلك. Please wait | يرجى الانتظار.' });
    }

    let screenshotPath = null;
    try {
      const houses = client.table('houses');
      if (await houses.has(ownerId)) {
        return interaction.editReply({ content: 'You already have a registered house. Each member may register one house | لديك منزل مسجل بالفعل. يُسمح لكل عضو بتسجيل منزل واحد.' });
      }

      const district = requiredValue(interaction, 'house_district', 'المنطقة');
      const settlementName = requiredValue(interaction, 'house_settlement_name', 'اسم السيتلمنت');
      const settlementNumberInput = requiredValue(interaction, 'house_settlement_number', 'رقم السيتلمنت');
      const settlementNumber = Number(settlementNumberInput);
      if (!Number.isSafeInteger(settlementNumber) || settlementNumber < 0) {
        return interaction.editReply({ content: 'Settlement Number must be a non-negative integer | يجب أن يكون رقم السيتلمنت عددًا صحيحًا غير سالب.' });
      }
      const location = requiredValue(interaction, 'house_location', 'الموقع');
      const uploads = interaction.fields.getUploadedFiles('house_screenshot');
      const screenshot = uploads?.first() || null;

      screenshotPath = await downloadScreenshot(screenshot, ownerId);
      const house = {
        ownerId,
        guildId: interaction.guildId,
        district,
        settlementName,
        settlementNumber,
        location,
        screenshot: screenshotPath,
        createdAt: new Date(),
      };

      // The key is the owner ID, so all supported database drivers enforce one
      // house record per user using the project's existing key/value model.
      if (await houses.has(ownerId)) {
        await removeScreenshot(screenshotPath);
        screenshotPath = null;
        return interaction.editReply({ content: 'You already have a registered house. Each member may register one house | لديك منزل مسجل بالفعل. يُسمح لكل عضو بتسجيل منزل واحد.' });
      }
      const saved = await houses.set(ownerId, house);
      if (!saved) throw new Error('Could not save the house information | تعذر حفظ بيانات المنزل. حاول مرة أخرى لاحقًا.');
      screenshotPath = null;

      let notice = 'Your house was registered successfully | تم تسجيل منزلك بنجاح.';
      try { await sendHouseNotification(client, interaction, house); }
      catch (error) {
        client.logger.error('House information message failed after registration:', error);
        notice += '\n\nThe house record was saved, but its public information message could not be posted. It will be retried after restart | تم حفظ سجل المنزل، لكن تعذر نشر رسالة معلوماته. ستتم إعادة المحاولة بعد إعادة التشغيل.';
      }
      return interaction.editReply({ content: notice });
    } catch (error) {
      await removeScreenshot(screenshotPath).catch(cleanupError => client.logger.warn('Could not remove uncommitted house screenshot:', cleanupError));
      client.logger.error('House registration failed:', error);
      const message = error.message?.includes(' | ')
        ? error.message
        : 'House registration failed. Check the information and try again | تعذر تسجيل المنزل. تحقق من البيانات وحاول مرة أخرى.';
      return interaction.editReply({ content: message });
    } finally {
      releaseLock();
    }
  },
};
