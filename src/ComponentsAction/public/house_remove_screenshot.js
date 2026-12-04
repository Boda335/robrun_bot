'use strict';

const { MessageFlags } = require('discord.js');
const { acquireHouseLock, removeScreenshot, replaceHouseInformationMessage } = require('../../core/houseRegistration');

module.exports = {
  name: 'house_remove_screenshot',
  enabled: true,
  botPermissions: [],
  userPermissions: [],

  async action(client, interaction) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const ownerId = interaction.user.id;
    const releaseLock = acquireHouseLock(ownerId);
    if (!releaseLock) {
      return interaction.editReply({ content: 'Your house is being updated. Please try again shortly | جارٍ تحديث بيانات المنزل. حاول مرة أخرى بعد قليل.' });
    }

    try {
      const houses = client.table('houses');
      const house = await houses.get(ownerId);
      if (!house) return interaction.editReply({ content: 'No house registration was found | لم يتم العثور على تسجيل منزلك.' });
      if (!house.screenshot) return interaction.editReply({ content: 'Your house record has no screenshot to remove | لا توجد صورة في تسجيل منزلك لحذفها.' });

      await replaceHouseInformationMessage(client, interaction, house, { ...house, ownerId, screenshot: null });
      await removeScreenshot(house.screenshot).catch(error => client.logger.warn('Could not delete house screenshot file:', error));
      return interaction.editReply({ content: 'The screenshot was removed and the house information post was replaced | تم حذف الصورة واستبدال رسالة معلومات المنزل.' });
    } catch (error) {
      client.logger.error('House screenshot removal failed:', error);
      const message = error.message?.includes(' | ')
        ? error.message
        : 'Could not remove the screenshot. Please try again | تعذر حذف الصورة. حاول مرة أخرى.';
      return interaction.editReply({ content: message });
    } finally {
      releaseLock();
    }
  },
};
