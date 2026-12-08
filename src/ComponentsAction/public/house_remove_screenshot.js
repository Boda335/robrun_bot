'use strict';

const { MessageFlags } = require('discord.js');
const { acquireHouseLock, removeScreenshot } = require('../../core/houseRegistration');
const { getTable } = require('../../core/databaseTables');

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
      return interaction.editReply({ content: 'جارٍ تحديث بيانات المنزل. حاول مرة أخرى بعد قليل | House information is being updated. Please try again shortly.' });
    }

    try {
      const houses = await getTable(client, 'houses');
      const house = await houses.get(ownerId);
      if (!house) return interaction.editReply({ content: 'لم يتم العثور على تسجيل منزلك | Your house registration could not be found.' });
      if (!house.screenshot) return interaction.editReply({ content: 'لا توجد صورة في تسجيل منزلك لحذفها | Your house registration has no image to remove.' });

      const saved = await houses.set(ownerId, { ...house, ownerId, screenshot: null });
      if (!saved) throw new Error('تعذر حذف الصورة. حاول مرة أخرى لاحقًا | Could not remove the image. Please try again later.');
      await removeScreenshot(house.screenshot).catch(error => client.logger.warn('Could not delete house screenshot file:', error));
      return interaction.editReply({ content: 'تم حذف الصورة من تسجيل منزلك | The image was removed from your house registration.' });
    } catch (error) {
      client.logger.error('House screenshot removal failed:', error);
      const message = error.message?.includes(' | ')
        ? error.message
        : 'تعذر حذف الصورة الآن. حاول مرة أخرى لاحقًا | Could not remove the image right now. Please try again later.';
      return interaction.editReply({ content: message });
    } finally {
      releaseLock();
    }
  },
};
