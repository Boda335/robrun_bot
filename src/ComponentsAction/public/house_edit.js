'use strict';

const {
  FileUploadBuilder,
  LabelBuilder,
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');
const { getTable } = require('../../core/databaseTables');

function textField(label, customId, value, maxLength = 100) {
  return new LabelBuilder()
    .setLabel(label)
    .setTextInputComponent(new TextInputBuilder()
      .setCustomId(customId)
      .setStyle(TextInputStyle.Short)
      .setRequired(true)
      .setMaxLength(maxLength)
      .setValue(String(value ?? '')));
}

module.exports = {
  name: 'house_edit',
  enabled: true,
  botPermissions: [],
  userPermissions: [],

  async action(client, interaction) {
    try {
      const houses = await getTable(client, 'houses');
      const house = await houses.get(interaction.user.id);
      if (!house) {
        return interaction.reply({
          content: 'يجب تسجيل منزلك أولًا قبل تعديله | Register your house before editing it.',
          flags: MessageFlags.Ephemeral,
        });
      }

      const screenshotDescription = house.screenshot
        ? 'ارفع صورة بديلة أو اترك الحقل فارغًا للاحتفاظ بالصورة الحالية | Upload a replacement image or leave this field empty to keep the current image.'
        : 'اختياري. ارفع صورة PNG أو JPG أو GIF أو WebP (بحد أقصى 8 ميجابايت) | Optional. Upload a PNG, JPG, GIF, or WebP image (up to 8 MB).';

      const modal = new ModalBuilder()
        .setCustomId('house_edit_submit')
        .setTitle('تعديل منزلك | Edit Your House')
        .addLabelComponents(
          textField('المنطقة | District', 'house_edit_district', house.district),
          textField('اسم الكومباوند | Settlement Name', 'house_edit_settlement_name', house.settlementName),
          textField('رقم الوحدة | Settlement Number', 'house_edit_settlement_number', house.settlementNumber, 20),
          textField('الموقع | Location', 'house_edit_location', house.location, 200),
          new LabelBuilder()
            .setLabel('رفع صورة (اختياري) | Screenshot (Optional)')
            .setDescription(screenshotDescription)
            .setFileUploadComponent(new FileUploadBuilder()
              .setCustomId('house_edit_screenshot')
              .setMinValues(0)
              .setMaxValues(1)
              .setRequired(false)
              .setFileTypes('image'))
        );

      await interaction.showModal(modal);
    } catch (error) {
      client.logger.error('Could not open house edit modal:', error);
      if (!interaction.replied && !interaction.deferred) {
        await interaction.reply({
          content: 'تعذر تحميل بيانات منزلك. حاول مرة أخرى لاحقًا | Could not load your house information. Please try again later.',
          flags: MessageFlags.Ephemeral,
        });
      }
    }
  },
};
