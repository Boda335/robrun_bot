'use strict';

const { FileUploadBuilder, LabelBuilder, MessageFlags, ModalBuilder, TextInputBuilder, TextInputStyle } = require('discord.js');

function textField(label, customId, value, maxLength = 100) {
  return new LabelBuilder().setLabel(label).setTextInputComponent(
    new TextInputBuilder()
      .setCustomId(customId)
      .setStyle(TextInputStyle.Short)
      .setRequired(true)
      .setMaxLength(maxLength)
      .setPlaceholder(label)
      .setValue(String(value ?? ''))
  );
}

module.exports = {
  name: 'house_edit',
  enabled: true,
  botPermissions: [],
  userPermissions: [],

  async action(client, interaction) {
    try {
      const house = await client.table('houses').get(interaction.user.id);
      if (!house) {
        return interaction.reply({
          content: 'Register your house before editing it | يجب تسجيل منزلك أولًا قبل تعديله.',
          flags: MessageFlags.Ephemeral,
        });
      }

      const screenshotDescription = house.screenshot ? 'Replace image or leave empty to keep current | استبدل الصورة أو اتركه فارغًا للاحتفاظ بالحالية.' : 'Optional: PNG, JPG, GIF, WebP (8 MB max) | اختياري: PNG أو JPG أو GIF أو WebP (8 ميجابايت كحد أقصى).';

      const modal = new ModalBuilder()
        .setCustomId('house_edit_submit')
        .setTitle('Edit House | تعديل المنزل')
        .addLabelComponents(textField('District | المنطقة', 'house_edit_district', house.district), textField('Settlement Name | اسم السيتلمنت', 'house_edit_settlement_name', house.settlementName), textField('Settlement Number | رقم السيتلمنت', 'house_edit_settlement_number', house.settlementNumber, 20), textField('House Location | موقع البيت', 'house_edit_location', house.location, 200), new LabelBuilder().setLabel('Screenshot (Optional) | صورة (اختيارية)').setDescription(screenshotDescription).setFileUploadComponent(new FileUploadBuilder().setCustomId('house_edit_screenshot').setMinValues(0).setMaxValues(1).setRequired(false).setFileTypes('image')));

      await interaction.showModal(modal);
    } catch (error) {
      client.logger.error('Could not open house edit modal:', error);
      if (!interaction.replied && !interaction.deferred) {
        await interaction.reply({
          content: 'Could not load your house information. Please try again later | تعذر تحميل بيانات منزلك. حاول مرة أخرى لاحقًا.',
          flags: MessageFlags.Ephemeral,
        });
      }
    }
  },
};
