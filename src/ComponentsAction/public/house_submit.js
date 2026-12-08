'use strict';

const { MessageFlags } = require('discord.js');
const { getTable } = require('../../core/databaseTables');
const { acquireHouseLock, downloadScreenshot, removeScreenshot, sendHouseNotification } = require('../../core/houseRegistration');

function requiredValue(interaction, customId, label) {
  const value = interaction.fields.getTextInputValue(customId).trim();
  if (!value) throw new Error(`حقل ${label} مطلوب.`);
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
      return interaction.editReply({ content: 'جارٍ معالجة تسجيل منزلك بالفعل. انتظر قليلًا.' });
    }

    let screenshotPath = null;
    try {
      const houses = await getTable(client, 'houses');
      if (await houses.has(ownerId)) {
        return interaction.editReply({ content: 'لديك منزل مسجل بالفعل. يُسمح بتسجيل منزل واحد لكل عضو.' });
      }

      const district = requiredValue(interaction, 'house_district', 'المنطقة');
      const settlementName = requiredValue(interaction, 'house_settlement_name', 'اسم السيتلمنت');
      const settlementNumberInput = requiredValue(interaction, 'house_settlement_number', 'رقم السيتلمنت');
      const settlementNumber = Number(settlementNumberInput);
      if (!Number.isSafeInteger(settlementNumber) || settlementNumber < 0) {
        return interaction.editReply({ content: 'يجب أن يكون رقم السيتلمنت عددًا صحيحًا غير سالب.' });
      }
      const location = requiredValue(interaction, 'house_location', 'الموقع');
      const uploads = interaction.fields.getUploadedFiles('house_screenshot');
      const screenshot = uploads?.first() || null;

      screenshotPath = await downloadScreenshot(screenshot, ownerId);
      const house = {
        ownerId,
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
        return interaction.editReply({ content: 'لديك منزل مسجل بالفعل. يُسمح بتسجيل منزل واحد لكل عضو.' });
      }
      const saved = await houses.set(ownerId, house);
      if (!saved) throw new Error('تعذر حفظ بيانات المنزل. حاول مرة أخرى لاحقًا.');
      screenshotPath = null;

      let notice = 'تم تسجيل منزلك بنجاح.';
      try { await sendHouseNotification(client, interaction, house); }
      catch (error) { client.logger.error('House notification failed after registration:', error.message); notice += ' تعذر إرسال إشعار التسجيل للمشرفين.'; }
      return interaction.editReply({ content: notice });
    } catch (error) {
      await removeScreenshot(screenshotPath).catch(cleanupError => client.logger.warn('Could not remove uncommitted house screenshot:', cleanupError));
      client.logger.error('House registration failed:', error);
      return interaction.editReply({ content: error.message || 'تعذر تسجيل المنزل الآن. حاول مرة أخرى لاحقًا.' });
    } finally {
      releaseLock();
    }
  },
};
